process.noAsar = true;

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { resolveInstallPaths } = require('./runtime_paths');
const { isAsarPatched, patchAsar, asarPath } = require('./i18n_core');
const { detectActiveProxy, buildProxyLaunchConfig } = require('./guard_launch');

const projectRoot = path.resolve(__dirname, '..');
const defaultLogPath = path.join(projectRoot, 'build', 'auto_patch.log');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseCacheDirArg(argv = process.argv) {
  const args = Array.isArray(argv) ? argv : [];
  const idx = args.indexOf('--cache-dir');
  if (idx !== -1 && idx + 1 < args.length) {
    const val = String(args[idx + 1] || '').trim();
    if (val) return path.resolve(val);
  }
  return '';
}

function readCurrentPatchVersion(root = projectRoot) {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '').trim();
  } catch (_) {
    return '';
  }
}

function writeUpgradeStatus(cacheDir, payload) {
  if (!cacheDir) return;
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    const statusPath = path.join(cacheDir, 'upgrade-status.json');
    const tmpPath = `${statusPath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, statusPath);
  } catch (_) {}
}

function cleanupStagedRuntimeArtifacts(cacheDir, activeRuntimeRoot = projectRoot) {
  const builtAsar = path.join(activeRuntimeRoot, 'build', 'app.asar');
  try {
    if (fs.existsSync(builtAsar)) fs.unlinkSync(builtAsar);
  } catch (_) {}

  if (!cacheDir) return;
  const runtimeParent = path.resolve(cacheDir, 'patch-runtime');
  const activeResolved = path.resolve(activeRuntimeRoot);
  if (!fs.existsSync(runtimeParent)) return;
  try {
    for (const entry of fs.readdirSync(runtimeParent, { withFileTypes: true })) {
      const fullPath = path.resolve(runtimeParent, entry.name);
      if (fullPath === activeResolved) continue;
      if (entry.name.startsWith('v') || entry.name.startsWith('.staging-')) {
        try {
          fs.rmSync(fullPath, { recursive: true, force: true });
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function createLogger(logFilePath) {
  return (msg) => {
    try {
      fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
      fs.appendFileSync(logFilePath, `[${new Date().toISOString()}] ${msg}\n`, 'utf8');
    } catch (_) {}
  };
}

function parseTargetPid(argv = process.argv) {
  const args = Array.isArray(argv) ? argv : [];
  const watchIdx = args.indexOf('--watch-after-quit');
  let raw = '';
  if (watchIdx !== -1 && watchIdx + 1 < args.length) {
    raw = String(args[watchIdx + 1] || '').trim();
  } else if (args.length > 3 && args[3] && !String(args[3]).startsWith('-')) {
    raw = String(args[3]).trim();
  }
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function isRunning(pid) {
  const n = Number(pid);
  if (!Number.isSafeInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

async function waitForStableFile(filePath) {
  let prevSize = -1;
  for (let i = 0; i < 20; i++) {
    try {
      const size = fs.statSync(filePath).size;
      if (size > 0 && size === prevSize) return true;
      prevSize = size;
    } catch (_) {
      prevSize = -1;
    }
    await sleep(500);
  }
  return false;
}

function relaunchApplication(resolvedPaths, launchArgs, isolatedEnv) {
  const { exePath, appBundle, platform } = resolvedPaths;
  if (platform === 'darwin' && appBundle && fs.existsSync(appBundle)) {
    const openArgs = ['-a', appBundle];
    if (launchArgs.length > 0) {
      openArgs.push('--args', ...launchArgs);
    }
    const child = spawn('open', openArgs, {
      detached: true,
      stdio: 'ignore',
      env: isolatedEnv
    });
    child.unref();
    return;
  }
  const child = spawn(exePath, launchArgs, {
    detached: true,
    stdio: 'ignore',
    env: isolatedEnv
  });
  child.unref();
}

async function runAutoPatchWatcher() {
  const resolvedPaths = resolveInstallPaths();
  const { exePath } = resolvedPaths;
  const applyUpgrade = process.argv.includes('--apply-upgrade');
  const targetPid = parseTargetPid(process.argv);
  const noRelaunch = process.argv.includes('--no-relaunch');
  const cacheDir = parseCacheDirArg(process.argv);
  const logFilePath = applyUpgrade && cacheDir ? path.join(cacheDir, 'upgrade.log') : defaultLogPath;
  const logLine = createLogger(logFilePath);
  const targetPatchVersion = readCurrentPatchVersion(projectRoot);

  try {
    fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    fs.writeFileSync(
      logFilePath,
      `[${new Date().toISOString()}] Auto-patch watcher started (mode=${applyUpgrade ? 'apply-upgrade' : 'official-update'}, targetPid=${targetPid || 'none'}, version=${targetPatchVersion || 'unknown'})\n`,
      'utf8'
    );
  } catch (_) {}

  if (targetPid) {
    let waitedExit = 0;
    while (isRunning(targetPid) && waitedExit < 30000) {
      await sleep(250);
      waitedExit += 250;
    }
    if (isRunning(targetPid)) {
      const msg = `Target PID ${targetPid} did not exit within 30s; aborting without modifying app.asar.`;
      logLine(msg);
      if (applyUpgrade) {
        writeUpgradeStatus(cacheDir, {
          status: 'failed',
          toVersion: targetPatchVersion,
          error: msg,
          logPath: logFilePath,
          failedAt: new Date().toISOString()
        });
      }
      process.exit(0);
    }
  }

  if (applyUpgrade) {
    logLine(`Applying in-app i18n patch upgrade v${targetPatchVersion} directly after app exit...`);
    await sleep(450);
  } else {
    let detectedUnpatched = !isAsarPatched();
    let waitedUpdate = 0;
    while (!detectedUnpatched && waitedUpdate < 90000) {
      await sleep(800);
      waitedUpdate += 800;
      if (!isAsarPatched()) {
        detectedUnpatched = true;
        break;
      }
    }

    if (!detectedUnpatched) {
      logLine('app.asar remained patched after 90s; update may have been cancelled or deferred. Exiting cleanly.');
      process.exit(0);
    }

    logLine(`Detected unpatched app.asar after update (noRelaunch=${noRelaunch}); waiting for installer file writes to settle...`);
    await sleep(1500);
    const asarSettled = await waitForStableFile(asarPath);
    const exeSettled = fs.existsSync(exePath) ? await waitForStableFile(exePath) : true;
    if (!asarSettled || !exeSettled) {
      logLine(`Warning: file size stability check incomplete (asar=${asarSettled}, exe=${exeSettled}); continuing with retry guard.`);
      await sleep(1500);
    }
  }

  let retries = applyUpgrade ? 10 : 8;
  let attempt = 0;
  let lastErrorMsg = '';
  while (retries-- > 0) {
    attempt += 1;
    try {
      if (process.platform === 'win32' && (!applyUpgrade || attempt > 1)) {
        try {
          execSync(`taskkill /F /IM Antigravity.exe /FI "PID ne ${process.pid}"`, { stdio: 'ignore' });
        } catch (_) {}
      }
      if (attempt > 1 || !applyUpgrade) {
        await sleep(500);
      }
      await patchAsar();

      if (!isAsarPatched()) {
        throw new Error('patchAsar completed but isAsarPatched() returned false');
      }

      if (applyUpgrade) {
        cleanupStagedRuntimeArtifacts(cacheDir, projectRoot);
        writeUpgradeStatus(cacheDir, {
          status: 'succeeded',
          toVersion: targetPatchVersion,
          completedAt: new Date().toISOString()
        });
      }

      if (noRelaunch) {
        logLine('Successfully re-patched Antigravity after quit (--no-relaunch); skipping relaunch.');
        process.exit(0);
      }

      const activeEndpoints = await detectActiveProxy('');
      const { args: launchArgs, env: isolatedEnv } = buildProxyLaunchConfig(activeEndpoints, [], process.env);

      relaunchApplication(resolvedPaths, launchArgs, isolatedEnv);
      logLine(`Successfully ${applyUpgrade ? 'upgraded' : 're-patched'} and relaunched Antigravity.`);
      process.exit(0);
    } catch (err) {
      lastErrorMsg = err && err.message ? err.message : String(err);
      logLine(`Retry failed (${retries} left): ${err && err.stack ? err.stack : err}`);
      await sleep(1200);
    }
  }
  logLine('Exhausted all retries; exiting with code 1.');
  if (applyUpgrade) {
    writeUpgradeStatus(cacheDir, {
      status: 'failed',
      toVersion: targetPatchVersion,
      error: lastErrorMsg || 'Unknown patch failure',
      logPath: logFilePath,
      failedAt: new Date().toISOString()
    });
    if (!noRelaunch) {
      try {
        const activeEndpoints = await detectActiveProxy('');
        const { args: launchArgs, env: isolatedEnv } = buildProxyLaunchConfig(activeEndpoints, [], process.env);
        relaunchApplication(resolvedPaths, launchArgs, isolatedEnv);
      } catch (_) {}
    }
  }
  process.exit(1);
}

if (require.main === module) {
  runAutoPatchWatcher().catch((err) => {
    const cacheDir = parseCacheDirArg(process.argv);
    const applyUpgrade = process.argv.includes('--apply-upgrade');
    const logFilePath = applyUpgrade && cacheDir ? path.join(cacheDir, 'upgrade.log') : defaultLogPath;
    createLogger(logFilePath)(`Fatal error: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}

module.exports = {
  parseTargetPid,
  parseCacheDirArg,
  isRunning,
  cleanupStagedRuntimeArtifacts,
  runAutoPatchWatcher
};
