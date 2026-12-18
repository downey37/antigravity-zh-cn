'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const SUPPORTED_SCHEMA_VERSION = 1;
const DEFAULT_INITIAL_DELAY_MS = 3000;
const DEFAULT_POLL_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const DEFAULT_FETCH_TIMEOUT_MS = 5000;
const UPGRADE_FETCH_TIMEOUT_MS = 60 * 1000;
const MAX_PACK_BYTES = 4 * 1024 * 1024;
const MAX_PORTABLE_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;
const DEFAULT_REPO_URL = 'https://github.com/downey37/antigravity-zh-cn';
const DEFAULT_BASE_URLS = [
  'https://raw.githubusercontent.com/downey37/antigravity-zh-cn/ota-dist',
  'https://cdn.jsdelivr.net/gh/downey37/antigravity-zh-cn@ota-dist'
];
const DEFAULT_MT_URL = 'https://translate.googleapis.com/translate_a/single';
const MT_CACHE_SCHEMA_VERSION = 1;
const MAX_MT_CACHE_ENTRIES = 500;
const MAX_MT_TEXT_LENGTH = 600;
const MIN_MT_TEXT_LENGTH = 4;
const MT_FAIL_COOLDOWN_MS = 60 * 1000;
const MT_RATE_WINDOW_MS = 60 * 1000;
const MT_MAX_REQ_PER_MIN = 20;

function safeRequireElectron() {
  try {
    return require('electron');
  } catch (_) {
    return null;
  }
}

function parseSemver(v) {
  const m = String(v || '').trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return [0, 0, 0];
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function isNewerPack(candidate, baseline) {
  if (!candidate || typeof candidate !== 'object') return false;
  if (!baseline || typeof baseline !== 'object') return true;
  const cTime = candidate.builtAt ? Date.parse(candidate.builtAt) : NaN;
  const bTime = baseline.builtAt ? Date.parse(baseline.builtAt) : NaN;
  if (!Number.isNaN(cTime) && !Number.isNaN(bTime)) {
    if (cTime !== bTime) return cTime > bTime;
  }
  const cVer = String(candidate.packVersion || '').trim();
  const bVer = String(baseline.packVersion || '').trim();
  if (cVer && bVer && cVer !== bVer) {
    return cVer > bVer;
  }
  return false;
}

function atomicWriteFileSync(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
    throw err;
  }
}

function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function validatePackObject(pack, options = {}) {
  const minDictCount = typeof options.minDictCount === 'number' ? options.minDictCount : 1000;
  const minAttrCount = typeof options.minAttrCount === 'number' ? options.minAttrCount : 100;
  if (!isPlainObject(pack)) return { ok: false, reason: 'pack is not an object' };
  if (pack.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return { ok: false, reason: `unsupported schemaVersion: ${pack.schemaVersion}` };
  }
  if (typeof pack.packVersion !== 'string' || !pack.packVersion.trim()) {
    return { ok: false, reason: 'missing packVersion' };
  }
  if (!isPlainObject(pack.dictionary) || !isPlainObject(pack.attrDict)) {
    return { ok: false, reason: 'missing dictionary or attrDict' };
  }
  if (!Array.isArray(pack.preserveList)) {
    return { ok: false, reason: 'missing preserveList array' };
  }
  const dictEntries = Object.entries(pack.dictionary);
  const attrEntries = Object.entries(pack.attrDict);
  if (dictEntries.length < minDictCount || attrEntries.length < minAttrCount) {
    return { ok: false, reason: `entry count below safety threshold (dict=${dictEntries.length}, attr=${attrEntries.length})` };
  }
  for (let i = 0; i < dictEntries.length; i++) {
    if (typeof dictEntries[i][1] !== 'string') {
      return { ok: false, reason: `non-string dictionary value at key ${dictEntries[i][0]}` };
    }
  }
  for (let i = 0; i < attrEntries.length; i++) {
    if (typeof attrEntries[i][1] !== 'string') {
      return { ok: false, reason: `non-string attrDict value at key ${attrEntries[i][0]}` };
    }
  }
  if (pack.rules !== undefined) {
    if (!Array.isArray(pack.rules) || pack.rules.length > 200) {
      return { ok: false, reason: 'invalid rules array' };
    }
  }
  return { ok: true, dictCount: dictEntries.length, attrCount: attrEntries.length };
}

function buildNativeContextDictFromPack(pack) {
  if (!pack || !isPlainObject(pack.dictionary)) return null;
  const preserveSet = new Set(Array.isArray(pack.preserveList) ? pack.preserveList : []);
  const exactMap = new Map();
  const lowerMap = new Map();
  for (const [k, v] of Object.entries(pack.dictionary)) {
    if (typeof v !== 'string' || preserveSet.has(k) || k.length > 80 || k.includes('\n')) continue;
    exactMap.set(k, v);
    const lk = k.toLowerCase().trim();
    if (!lowerMap.has(lk)) lowerMap.set(lk, v);
  }
  return { exactMap, lowerMap };
}

function isEligibleSubframeUrl(frameUrl, mainOrigin) {
  if (!frameUrl || typeof frameUrl !== 'string') return false;
  if (frameUrl.startsWith('plugin://') || frameUrl.startsWith('vscode-webview://')) return true;
  if (!mainOrigin || mainOrigin === 'null') return false;
  try {
    return new URL(frameUrl).origin === mainOrigin;
  } catch (_) {
    return false;
  }
}

function normalizeMtText(raw) {
  return String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isEligibleMtText(text) {
  const norm = normalizeMtText(text);
  if (!norm || norm.length < MIN_MT_TEXT_LENGTH || norm.length > MAX_MT_TEXT_LENGTH) {
    return false;
  }
  if (/[\u4e00-\u9fff]/.test(norm)) {
    return false;
  }
  if (!/[A-Za-z]{2,}[\s/-]+[A-Za-z]{2,}/.test(norm)) {
    return false;
  }
  if (/^(?:https?:\/\/|[A-Za-z]:\\|\/[\w.-]+\/|\{[\s\S]*\}|\[[\s\S]*\])/.test(norm)) {
    return false;
  }
  return true;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const _PROTECT_TERM_CACHE = typeof WeakMap === 'function' ? new WeakMap() : null;

function getCompiledPreserveMatchers(preserveList) {
  if (!Array.isArray(preserveList) || preserveList.length === 0) return [];
  if (_PROTECT_TERM_CACHE && _PROTECT_TERM_CACHE.has(preserveList)) {
    return _PROTECT_TERM_CACHE.get(preserveList);
  }
  const compiled = [];
  const sorted = preserveList
    .filter((item) => typeof item === 'string' && item.trim().length > 0)
    .slice()
    .sort((a, b) => b.length - a.length);
  for (let i = 0; i < sorted.length; i++) {
    const term = sorted[i].trim();
    if (!term) continue;
    const flags = term.toLowerCase() === 'antigravity' ? 'gi' : 'g';
    compiled.push(new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(term)}(?![A-Za-z0-9])`, flags));
  }
  if (_PROTECT_TERM_CACHE) {
    _PROTECT_TERM_CACHE.set(preserveList, compiled);
  }
  return compiled;
}

function protectDynamicMtTerms(text, preserveList = []) {
  const input = String(text || '');
  const spans = [];
  const collectMatches = (re) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(input)) !== null) {
      if (!m[0]) {
        re.lastIndex += 1;
        continue;
      }
      spans.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
  };

  collectMatches(/\b(?:Gemini|Claude|GPT(?:-OSS)?|DeepSeek)\s+\d+(?:\.\d+)?(?:\s+(?:Pro|Ultra|Flash|Nano|Neon|Carbon|Argon|Hydrogen|Opus|Sonnet|Haiku|Mini|Preview|Thinking|Exp|Lite|Fast|\d+[BM]))*\b/gi);
  collectMatches(/\b(?:Claude\s+(?:Opus|Sonnet|Haiku)|GPT-OSS|Google\s+AI\s+(?:Pro|Ultra|Plus)|Google\s+(?:Workspace|Cloud|Drive|Docs|Sheets|Slides|Chat|Chrome)|AI\s+Credits)\b/gi);

  const preserveMatchers = getCompiledPreserveMatchers(preserveList);
  for (let i = 0; i < preserveMatchers.length; i++) {
    collectMatches(preserveMatchers[i]);
  }

  collectMatches(/\b(?:Antigravity|Orchestrator|Gemini|Claude|Carbon|Argon|Hydrogen|Neon|Opus|Sonnet|Haiku|Flash|Swarm|Cascade|MCP|WSL|SSH|API|CLI|IDE|Tokens?)\b/g);

  spans.sort((a, b) => (a.start - b.start) || (b.end - a.end));
  const chosen = [];
  let cursor = 0;
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    if (sp.start >= cursor) {
      chosen.push(sp);
      cursor = sp.end;
    }
  }

  if (chosen.length === 0) {
    return { masked: input, placeholders: [] };
  }

  let masked = '';
  let pos = 0;
  const placeholders = [];
  for (let i = 0; i < chosen.length; i++) {
    const sp = chosen[i];
    masked += input.slice(pos, sp.start);
    masked += `AGYTERM${i}X`;
    placeholders.push(sp.text);
    pos = sp.end;
  }
  masked += input.slice(pos);
  return { masked, placeholders };
}

function restoreDynamicMtTerms(translated, placeholders = []) {
  if (typeof translated !== 'string' || !translated.trim()) return null;
  let out = translated;
  if (Array.isArray(placeholders) && placeholders.length > 0) {
    const seen = new Set();
    const tokenRe = /AGYTERM(\d+)X/gi;
    let m;
    while ((m = tokenRe.exec(out)) !== null) {
      const idx = Number(m[1]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= placeholders.length) {
        return null;
      }
      seen.add(idx);
    }
    if (seen.size !== placeholders.length) {
      return null;
    }
    out = out.replace(/AGYTERM(\d+)X/gi, (_, rawIdx) => placeholders[Number(rawIdx)]);
  }
  out = out
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2')
    .replace(/\s+([，。！？；：、）》」』】])/g, '$1')
    .replace(/([（《「『【])\s+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  if (!/[\u4e00-\u9fff]/.test(out)) return null;
  return out;
}

function parseGoogleGtxResponse(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed) || !Array.isArray(parsed[0])) return null;
    let joined = '';
    for (let i = 0; i < parsed[0].length; i++) {
      const seg = parsed[0][i];
      if (Array.isArray(seg) && typeof seg[0] === 'string') {
        joined += seg[0];
      }
    }
    const trimmed = joined.trim();
    return trimmed || null;
  } catch (_) {
    return null;
  }
}

function parseOpenAiMtResponse(rawText) {
  try {
    const parsed = JSON.parse(rawText);
    const content = parsed && Array.isArray(parsed.choices) && parsed.choices[0] &&
      parsed.choices[0].message && typeof parsed.choices[0].message.content === 'string'
      ? parsed.choices[0].message.content
      : null;
    if (!content) return null;
    const cleaned = content
      .trim()
      .replace(/^```(?:text|markdown)?\s*/i, '')
      .replace(/\s*```$/, '')
      .replace(/^["“]|["”]$/g, '')
      .trim();
    return cleaned || null;
  } catch (_) {
    return null;
  }
}

function nodeHttpFetchText(urlStr, headers, timeoutMs, reqOptions = {}, redirectDepth = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      return reject(err);
    }
    const method = String((reqOptions && reqOptions.method) || 'GET').toUpperCase();
    const body = reqOptions && reqOptions.body != null ? String(reqOptions.body) : null;
    const reqHeaders = {
      'Accept-Encoding': 'identity',
      'User-Agent': 'antigravity-zh-cn-ota/1',
      ...(headers || {})
    };
    if (body !== null && reqHeaders['Content-Length'] === undefined && reqHeaders['content-length'] === undefined) {
      reqHeaders['Content-Length'] = Buffer.byteLength(body, 'utf8');
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      parsed,
      {
        method,
        headers: reqHeaders,
        timeout: timeoutMs
      },
      (res) => {
        if (method === 'GET' && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectDepth < 3) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return nodeHttpFetchText(nextUrl, headers, timeoutMs, reqOptions, redirectDepth + 1).then(resolve, reject);
        }
        const chunks = [];
        let total = 0;
        res.on('error', reject);
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_PACK_BYTES) {
            req.destroy(new Error('Response exceeds max allowed size'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            etag: res.headers.etag || '',
            text: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    if (body !== null) {
      req.write(body, 'utf8');
    }
    req.end();
  });
}

let _crc32Table = null;
function computeCrc32(buf) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buf) >>> 0;
  }
  if (!_crc32Table) {
    _crc32Table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      _crc32Table[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = _crc32Table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseSha256File(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([a-fA-F0-9]{64})(?:[\s*]+.+)?$/);
    if (m) return m[1].toLowerCase();
  }
  return null;
}

function resolvePortableAssetUrls(info) {
  if (!info || typeof info !== 'object') return null;
  const rawVer = String(info.engineVersion || info.minEngineVersion || '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+$/.test(rawVer)) return null;
  let repoBase = DEFAULT_REPO_URL;
  const rawRel = typeof info.releaseUrl === 'string' ? info.releaseUrl.trim() : '';
  if (rawRel) {
    try {
      const u = new URL(rawRel);
      const repoMatch = u.pathname.match(/^(\/[^/]+\/[^/]+)(?:\/|$)/);
      if (repoMatch) {
        repoBase = `${u.origin}${repoMatch[1]}`;
      }
    } catch (_) {}
  }
  const zipName = `antigravity-zh-cn-v${rawVer}-portable.zip`;
  const zipUrl = (typeof info.portableUrl === 'string' && info.portableUrl.trim())
    ? info.portableUrl.trim()
    : `${repoBase}/releases/download/v${rawVer}/${zipName}`;
  const shaUrl = (typeof info.portableSha256Url === 'string' && info.portableSha256Url.trim())
    ? info.portableSha256Url.trim()
    : `${zipUrl}.sha256`;
  const expectedSha = (typeof info.portableSha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(info.portableSha256.trim()))
    ? info.portableSha256.trim().toLowerCase()
    : '';
  return { version: rawVer, zipName, zipUrl, shaUrl, expectedSha };
}

function isSafeUpgradeUrl(urlStr, allowInsecureLocal = false) {
  try {
    const u = new URL(String(urlStr || '').trim());
    if (u.protocol === 'https:') return true;
    if (allowInsecureLocal && u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function extractZipSafely(zipBuffer, destDir, opts = {}) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error('Invalid ZIP archive (too small)');
  }
  const maxEntries = typeof opts.maxEntries === 'number' ? opts.maxEntries : MAX_ZIP_ENTRIES;
  const maxTotalBytes = typeof opts.maxTotalBytes === 'number' ? opts.maxTotalBytes : MAX_ZIP_UNCOMPRESSED_BYTES;
  const minEocd = Math.max(0, zipBuffer.length - 22 - 65535);
  let eocdPos = -1;
  for (let pos = zipBuffer.length - 22; pos >= minEocd; pos--) {
    if (zipBuffer.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = zipBuffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === zipBuffer.length) {
        eocdPos = pos;
        break;
      }
    }
  }
  if (eocdPos === -1) {
    throw new Error('Invalid ZIP archive (missing EOCD header)');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdPos + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdPos + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdPos + 16);
  if (totalEntries === 0 || totalEntries > maxEntries || totalEntries === 0xffff) {
    throw new Error(`Invalid ZIP entry count: ${totalEntries}`);
  }
  if (cdOffset + cdSize > eocdPos) {
    throw new Error('Invalid ZIP central directory bounds');
  }

  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });
  const destPrefix = resolvedDest.endsWith(path.sep) ? resolvedDest : `${resolvedDest}${path.sep}`;

  let offset = cdOffset;
  let totalUncompressed = 0;
  const extracted = [];

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Corrupt ZIP central directory entry at index ${i}`);
    }
    const flags = zipBuffer.readUInt16LE(offset + 8);
    const method = zipBuffer.readUInt16LE(offset + 10);
    const crcExpected = zipBuffer.readUInt32LE(offset + 16);
    const compSize = zipBuffer.readUInt32LE(offset + 20);
    const uncompSize = zipBuffer.readUInt32LE(offset + 24);
    const nameLen = zipBuffer.readUInt16LE(offset + 28);
    const extraLen = zipBuffer.readUInt16LE(offset + 30);
    const commentLen = zipBuffer.readUInt16LE(offset + 32);
    const extAttr = zipBuffer.readUInt32LE(offset + 38);
    const lfhOffset = zipBuffer.readUInt32LE(offset + 42);

    if ((flags & 1) !== 0) {
      throw new Error('Encrypted ZIP entries are not supported');
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method: ${method}`);
    }
    const unixMode = (extAttr >>> 16) & 0xffff;
    if ((unixMode & 0o170000) === 0o120000) {
      throw new Error('Symlinks inside ZIP archives are rejected for security');
    }

    const rawName = zipBuffer.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    const normName = rawName.replace(/\\/g, '/');
    if (!normName || normName.includes('\0') || normName.startsWith('/') || /^[A-Za-z]:/.test(normName)) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }
    const segments = normName.split('/').filter((s) => s.length > 0);
    if (segments.some((s) => s === '.' || s === '..')) {
      throw new Error(`Path traversal detected in ZIP entry: ${rawName}`);
    }
    if (segments.length === 0) continue;

    const targetPath = path.resolve(resolvedDest, ...segments);
    if (targetPath !== resolvedDest && !targetPath.startsWith(destPrefix)) {
      throw new Error(`ZIP entry escapes destination directory: ${rawName}`);
    }

    const isDir = normName.endsWith('/') || ((unixMode & 0o170000) === 0o040000);
    if (isDir) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    totalUncompressed += uncompSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error('ZIP uncompressed size exceeds safety limit');
    }

    if (lfhOffset + 30 > zipBuffer.length || zipBuffer.readUInt32LE(lfhOffset) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local file header for ${rawName}`);
    }
    const lfhNameLen = zipBuffer.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error(`Truncated ZIP entry data for ${rawName}`);
    }

    const compData = zipBuffer.subarray(dataStart, dataEnd);
    const outBuf = method === 0
      ? compData
      : zlib.inflateRawSync(compData, { maxOutputLength: Math.max(uncompSize + 1024, 16 * 1024 * 1024) });
    if (outBuf.length !== uncompSize) {
      throw new Error(`ZIP uncompressed size mismatch for ${rawName}`);
    }
    const actualCrc = computeCrc32(outBuf);
    if (actualCrc !== crcExpected) {
      throw new Error(`ZIP CRC-32 mismatch for ${rawName}`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, outBuf);
    if (process.platform !== 'win32' && (unixMode & 0o111) !== 0) {
      try { fs.chmodSync(targetPath, unixMode & 0o777); } catch (_) {}
    }
    extracted.push(segments.join('/'));
  }

  return extracted;
}

function nodeHttpFetchBuffer(urlStr, headers, timeoutMs, maxBytes, allowInsecureLocal = false, redirectDepth = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      return reject(err);
    }
    if (!isSafeUpgradeUrl(urlStr, allowInsecureLocal)) {
      return reject(new Error(`Refused insecure redirect/download URL: ${urlStr}`));
    }
    const reqHeaders = {
      'Accept-Encoding': 'identity',
      'User-Agent': 'antigravity-zh-cn-ota/1',
      ...(headers || {})
    };
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.request(
      parsed,
      {
        method: 'GET',
        headers: reqHeaders,
        timeout: timeoutMs
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectDepth < 6) {
          res.resume();
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return nodeHttpFetchBuffer(nextUrl, headers, timeoutMs, maxBytes, allowInsecureLocal, redirectDepth + 1).then(resolve, reject);
        }
        const chunks = [];
        let total = 0;
        res.on('error', reject);
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy(new Error('Response exceeds max allowed size'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            etag: res.headers.etag || '',
            buffer: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

function createOtaController(options = {}) {
  const electronMod = options.electron !== undefined ? options.electron : safeRequireElectron();
  const env = options.env || process.env;
  const minDictCount = typeof options.minDictCount === 'number' ? options.minDictCount : 1000;
  const minAttrCount = typeof options.minAttrCount === 'number' ? options.minAttrCount : 100;
  const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : DEFAULT_FETCH_TIMEOUT_MS;
  const initialDelayMs = typeof options.initialDelayMs === 'number' ? options.initialDelayMs : DEFAULT_INITIAL_DELAY_MS;
  const pollIntervalMs = typeof options.pollIntervalMs === 'number'
    ? options.pollIntervalMs
    : (Number(env.ANTIGRAVITY_I18N_OTA_INTERVAL_MS) > 0 ? Number(env.ANTIGRAVITY_I18N_OTA_INTERVAL_MS) : DEFAULT_POLL_INTERVAL_MS);

  const metaPath = options.metaPath || path.join(__dirname, 'i18n_meta.json');
  let builtinMeta = options.builtinMeta || {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    engineVersion: '0.3.0',
    packVersion: '0.0.0',
    builtAt: '1970-01-01T00:00:00.000Z'
  };
  if (!options.builtinMeta) {
    try {
      if (fs.existsSync(metaPath)) {
        builtinMeta = { ...builtinMeta, ...JSON.parse(fs.readFileSync(metaPath, 'utf8')) };
      }
    } catch (_) {}
  }

  function resolveCacheDir() {
    if (options.cacheDir) return options.cacheDir;
    if (electronMod && electronMod.app && typeof electronMod.app.getPath === 'function') {
      try {
        return path.join(electronMod.app.getPath('userData'), 'i18n-cache');
      } catch (_) {}
    }
    return path.join(os.tmpdir(), 'antigravity-i18n-cache');
  }

  function resolveBaseUrls() {
    if (Array.isArray(options.baseUrls) && options.baseUrls.length > 0) {
      return options.baseUrls.map((u) => String(u).replace(/\/+$/, ''));
    }
    const override = String(env.ANTIGRAVITY_I18N_OTA_URL || '').trim();
    if (override) {
      return override
        .split(',')
        .map((s) => s.trim().replace(/\/+$/, ''))
        .filter(Boolean);
    }
    return DEFAULT_BASE_URLS.slice();
  }

  function isOtaDisabled() {
    const flag = String(env.ANTIGRAVITY_I18N_NO_OTA || '').trim().toLowerCase();
    return flag === '1' || flag === 'true' || flag === 'yes';
  }

  function isI18nInitiallyDisabled() {
    const flag = String(env.ANTIGRAVITY_I18N_DISABLED || '').trim().toLowerCase();
    return flag === '1' || flag === 'true' || flag === 'yes';
  }

  function getAutoMtEnvOverride() {
    const raw = env.ANTIGRAVITY_I18N_AUTO_MT;
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const flag = String(raw).trim().toLowerCase();
    if (flag === '0' || flag === 'false' || flag === 'no' || flag === 'off') return false;
    if (flag === '1' || flag === 'true' || flag === 'yes' || flag === 'on') return true;
    return null;
  }

  const cacheDir = resolveCacheDir();
  const packCachePath = path.join(cacheDir, 'dict-pack.json');
  const stateCachePath = path.join(cacheDir, 'state.json');
  const mtCachePath = path.join(cacheDir, 'dynamic-mt-cache.json');
  const upgradeStatusPath = path.join(cacheDir, 'upgrade-status.json');
  const patchRuntimeRoot = path.join(cacheDir, 'patch-runtime');
  const upgradeTimeoutMs = typeof options.upgradeTimeoutMs === 'number' ? options.upgradeTimeoutMs : UPGRADE_FETCH_TIMEOUT_MS;
  const allowInsecureUpgradeUrls = Boolean(options.allowInsecureUpgradeUrls);

  let state = {
    etag: '',
    packVersion: '',
    builtAt: '',
    lastCheckedAt: '',
    lastSource: '',
    notifiedEngineVersion: '',
    i18nEnabled: true,
    autoMtEnabled: true,
    badgeSchemaVersion: 0,
    dismissedEngineVersion: '',
    availableEngineUpdate: null,
    stagedEngineUpdate: null,
    unreadPackUpdate: null
  };
  let activePack = null;
  let activeApplyScript = null;
  let activeNativeContextDict = null;
  let initializedCache = false;
  let stateLoaded = false;
  let mtCacheLoaded = false;
  const mtCacheMap = new Map();
  const mtInFlight = new Map();
  const mtFailCooldown = new Map();
  const mtReqTimestamps = [];
  let backgroundStarted = false;
  let initialTimer = null;
  let pollTimer = null;
  let inFlightCheck = null;
  let inFlightManual = false;
  let inFlightStage = null;
  let inFlightUpgrade = null;
  let upgradeInProgress = null;
  const trackedWebContents = new Set();
  const languageChangeListeners = new Set();
  const autoMtChangeListeners = new Set();
  const updateBadgeChangeListeners = new Set();
  let lastBroadcastBadgeJson = '';

  function normalizeAvailableEngineUpdate(raw) {
    if (!isPlainObject(raw)) return null;
    const engineVersion = typeof raw.engineVersion === 'string' ? raw.engineVersion.trim() : '';
    const minEngineVersion = typeof raw.minEngineVersion === 'string' ? raw.minEngineVersion.trim() : '';
    const schemaVersion = typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)
      ? raw.schemaVersion
      : SUPPORTED_SCHEMA_VERSION;
    const required = Boolean(raw.required);
    const releaseUrl = typeof raw.releaseUrl === 'string' ? raw.releaseUrl.trim() : '';
    const portableUrl = typeof raw.portableUrl === 'string' ? raw.portableUrl.trim() : '';
    const portableSha256Url = typeof raw.portableSha256Url === 'string' ? raw.portableSha256Url.trim() : '';
    const portableSha256 = typeof raw.portableSha256 === 'string' ? raw.portableSha256.trim().toLowerCase() : '';
    const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';
    if (!engineVersion && !minEngineVersion && schemaVersion <= SUPPORTED_SCHEMA_VERSION) {
      return null;
    }
    const out = {
      engineVersion,
      minEngineVersion,
      schemaVersion,
      required,
      releaseUrl,
      notes
    };
    if (portableUrl) out.portableUrl = portableUrl;
    if (portableSha256Url) out.portableSha256Url = portableSha256Url;
    if (/^[a-f0-9]{64}$/.test(portableSha256)) out.portableSha256 = portableSha256;
    return out;
  }

  function normalizeUnreadPackUpdate(raw) {
    if (!isPlainObject(raw)) return null;
    const packVersion = typeof raw.packVersion === 'string' ? raw.packVersion.trim() : '';
    if (!packVersion) return null;
    return {
      packVersion,
      builtAt: typeof raw.builtAt === 'string' ? raw.builtAt.trim() : '',
      dictCount: typeof raw.dictCount === 'number' && Number.isFinite(raw.dictCount) ? raw.dictCount : 0,
      attrCount: typeof raw.attrCount === 'number' && Number.isFinite(raw.attrCount) ? raw.attrCount : 0,
      notes: typeof raw.notes === 'string' ? raw.notes.trim() : ''
    };
  }

  function getEngineUpdateTargetVersion(info) {
    if (!info || typeof info !== 'object') return '';
    const v = String(info.engineVersion || info.minEngineVersion || '').trim();
    if (v) return v;
    if (typeof info.schemaVersion === 'number' && info.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
      return `schema-${info.schemaVersion}`;
    }
    return '';
  }

  function isEngineUpdateStillActive(info) {
    if (!info) return false;
    if (typeof info.schemaVersion === 'number' && info.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
      return true;
    }
    if (info.minEngineVersion && compareSemver(builtinMeta.engineVersion, info.minEngineVersion) < 0) {
      return true;
    }
    if (info.engineVersion && compareSemver(info.engineVersion, builtinMeta.engineVersion) > 0) {
      return true;
    }
    return false;
  }

  function isEngineUpdateDismissed(info) {
    const targetVer = getEngineUpdateTargetVersion(info);
    const dismissed = String(state.dismissedEngineVersion || '').trim();
    if (!targetVer || !dismissed) return false;
    if (dismissed === targetVer) return true;
    const targetHasSemver = /^v?\d+\.\d+\.\d+/.test(targetVer);
    const dismissedHasSemver = /^v?\d+\.\d+\.\d+/.test(dismissed);
    if (targetHasSemver && dismissedHasSemver) {
      return compareSemver(targetVer, dismissed) <= 0;
    }
    return false;
  }

  function cleanupStaleUpdateState() {
    let changed = false;
    const normEngine = normalizeAvailableEngineUpdate(state.availableEngineUpdate);
    if (normEngine) {
      if (!isEngineUpdateStillActive(normEngine)) {
        state.availableEngineUpdate = null;
        changed = true;
      } else {
        state.availableEngineUpdate = normEngine;
      }
    } else if (state.availableEngineUpdate !== null) {
      state.availableEngineUpdate = null;
      changed = true;
    }

    const normPack = normalizeUnreadPackUpdate(state.unreadPackUpdate);
    if (normPack) {
      if (!isNewerPack(normPack, builtinMeta)) {
        state.unreadPackUpdate = null;
        changed = true;
      } else {
        state.unreadPackUpdate = normPack;
      }
    } else if (state.unreadPackUpdate !== null) {
      state.unreadPackUpdate = null;
      changed = true;
    }

    if (isPlainObject(state.stagedEngineUpdate)) {
      const sv = typeof state.stagedEngineUpdate.version === 'string' ? state.stagedEngineUpdate.version.trim() : '';
      const sSha = typeof state.stagedEngineUpdate.sha256 === 'string' ? state.stagedEngineUpdate.sha256.trim().toLowerCase() : '';
      if (!sv || compareSemver(sv, builtinMeta.engineVersion) <= 0 || !/^[a-f0-9]{64}$/.test(sSha)) {
        state.stagedEngineUpdate = null;
        changed = true;
      }
    } else if (state.stagedEngineUpdate !== null) {
      state.stagedEngineUpdate = null;
      changed = true;
    }
    return changed;
  }

  function loadStateSync() {
    if (stateLoaded) return;
    stateLoaded = true;
    let existed = false;
    try {
      if (fs.existsSync(stateCachePath)) {
        existed = true;
        const parsed = JSON.parse(fs.readFileSync(stateCachePath, 'utf8'));
        if (isPlainObject(parsed)) {
          state = { ...state, ...parsed };
        }
      }
    } catch (_) {}
    if (cleanupStaleUpdateState() && existed) {
      saveStateSync();
    }
  }

  function saveStateSync() {
    try {
      atomicWriteFileSync(stateCachePath, JSON.stringify(state, null, 2) + '\n');
    } catch (_) {}
  }

  loadStateSync();
  let i18nEnabled = isI18nInitiallyDisabled()
    ? false
    : (typeof state.i18nEnabled === 'boolean' ? state.i18nEnabled : true);
  const autoMtEnvOverride = getAutoMtEnvOverride();
  let autoMtEnabled = autoMtEnvOverride !== null
    ? autoMtEnvOverride
    : (typeof state.autoMtEnabled === 'boolean' ? state.autoMtEnabled : true);
  lastBroadcastBadgeJson = JSON.stringify(getUpdateBadgeState());

  function setActivePack(pack) {
    activePack = pack;
    activeApplyScript = pack
      ? `if (window.__antigravityApplyOtaPack) { window.__antigravityApplyOtaPack(${JSON.stringify(pack)}); }`
      : null;
    activeNativeContextDict = pack ? buildNativeContextDictFromPack(pack) : null;
  }

  function loadCachedPackSync() {
    if (initializedCache) return activePack;
    initializedCache = true;
    loadStateSync();
    try {
      if (!fs.existsSync(packCachePath)) return null;
      const raw = fs.readFileSync(packCachePath, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > MAX_PACK_BYTES) return null;
      const parsed = JSON.parse(raw);
      const valid = validatePackObject(parsed, { minDictCount, minAttrCount });
      if (!valid.ok) return null;
      if (parsed.minEngineVersion && compareSemver(builtinMeta.engineVersion, parsed.minEngineVersion) < 0) {
        return null;
      }
      if (!isNewerPack(parsed, builtinMeta)) {
        return null;
      }
      setActivePack(parsed);
      return activePack;
    } catch (_) {
      return null;
    }
  }

  function getActiveVersion() {
    loadCachedPackSync();
    return (activePack && activePack.packVersion) || builtinMeta.packVersion || 'builtin';
  }

  function getActiveMeta() {
    loadCachedPackSync();
    if (activePack) {
      return {
        packVersion: activePack.packVersion,
        builtAt: activePack.builtAt || '',
        engineVersion: builtinMeta.engineVersion
      };
    }
    return builtinMeta;
  }

  function getApplyScript() {
    loadCachedPackSync();
    return activeApplyScript;
  }

  function getNativeContextDict() {
    loadCachedPackSync();
    return activeNativeContextDict;
  }

  async function defaultFetchText(urlStr, reqHeaders, reqOptions = {}) {
    const netFetch = electronMod && electronMod.net && typeof electronMod.net.fetch === 'function'
      ? electronMod.net.fetch.bind(electronMod.net)
      : (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

    const method = String((reqOptions && reqOptions.method) || 'GET').toUpperCase();
    const body = reqOptions && reqOptions.body != null ? String(reqOptions.body) : undefined;

    if (netFetch && typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const fetchOpts = {
          method,
          headers: reqHeaders || {},
          signal: controller.signal
        };
        if (body !== undefined) {
          fetchOpts.body = body;
        }
        const res = await netFetch(urlStr, fetchOpts);
        const status = res.status;
        const etag = res.headers && typeof res.headers.get === 'function' ? (res.headers.get('etag') || '') : '';
        if (status === 304) {
          return { status: 304, etag, text: '' };
        }
        const contentLenRaw = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : '';
        const contentLen = contentLenRaw ? Number(contentLenRaw) : NaN;
        if (!Number.isNaN(contentLen) && contentLen > MAX_PACK_BYTES) {
          throw new Error('Response exceeds max allowed size');
        }
        let text;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks = [];
          let totalBytes = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                totalBytes += value.byteLength || value.length || 0;
                if (totalBytes > MAX_PACK_BYTES) {
                  try { await reader.cancel(); } catch (_) {}
                  throw new Error('Response exceeds max allowed size');
                }
                chunks.push(Buffer.from(value));
              }
            }
          } finally {
            if (typeof reader.releaseLock === 'function') {
              try { reader.releaseLock(); } catch (_) {}
            }
          }
          text = Buffer.concat(chunks).toString('utf8');
        } else {
          text = await res.text();
          if (Buffer.byteLength(text, 'utf8') > MAX_PACK_BYTES) {
            throw new Error('Response exceeds max allowed size');
          }
        }
        return { status, etag, text };
      } finally {
        clearTimeout(timer);
      }
    }
    return nodeHttpFetchText(urlStr, reqHeaders, timeoutMs, reqOptions);
  }

  const fetchText = typeof options.fetchText === 'function' ? options.fetchText : defaultFetchText;

  async function defaultFetchBuffer(urlStr, reqHeaders, reqOpts = {}) {
    const reqTimeout = typeof reqOpts.timeoutMs === 'number' ? reqOpts.timeoutMs : upgradeTimeoutMs;
    const maxBytes = typeof reqOpts.maxBytes === 'number' ? reqOpts.maxBytes : MAX_PORTABLE_ZIP_BYTES;
    const netFetch = electronMod && electronMod.net && typeof electronMod.net.fetch === 'function'
      ? electronMod.net.fetch.bind(electronMod.net)
      : (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);

    if (netFetch && typeof AbortController !== 'undefined') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), reqTimeout);
      try {
        const res = await netFetch(urlStr, {
          method: 'GET',
          headers: reqHeaders || {},
          signal: controller.signal
        });
        const status = res.status;
        const etag = res.headers && typeof res.headers.get === 'function' ? (res.headers.get('etag') || '') : '';
        const contentLenRaw = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : '';
        const contentLen = contentLenRaw ? Number(contentLenRaw) : NaN;
        if (!Number.isNaN(contentLen) && contentLen > maxBytes) {
          throw new Error('Response exceeds max allowed size');
        }
        let buffer;
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks = [];
          let totalBytes = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                totalBytes += value.byteLength || value.length || 0;
                if (totalBytes > maxBytes) {
                  try { await reader.cancel(); } catch (_) {}
                  throw new Error('Response exceeds max allowed size');
                }
                chunks.push(Buffer.from(value));
              }
            }
          } finally {
            if (typeof reader.releaseLock === 'function') {
              try { reader.releaseLock(); } catch (_) {}
            }
          }
          buffer = Buffer.concat(chunks);
        } else {
          const ab = await res.arrayBuffer();
          if (ab.byteLength > maxBytes) {
            throw new Error('Response exceeds max allowed size');
          }
          buffer = Buffer.from(ab);
        }
        return { status, etag, buffer };
      } finally {
        clearTimeout(timer);
      }
    }
    return nodeHttpFetchBuffer(urlStr, reqHeaders, reqTimeout, maxBytes, allowInsecureUpgradeUrls);
  }

  const fetchBuffer = typeof options.fetchBuffer === 'function' ? options.fetchBuffer : defaultFetchBuffer;

  function applyPackToWebContents(wc, scriptStr) {
    if (!wc || !scriptStr) return;
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return;
    try {
      if (typeof wc.executeJavaScript === 'function') {
        Promise.resolve(wc.executeJavaScript(scriptStr)).catch(() => {});
      }
      const mainFrame = wc.mainFrame;
      if (mainFrame && Array.isArray(mainFrame.framesInSubtree)) {
        let mainOrigin = '';
        try {
          if (typeof wc.getURL === 'function') mainOrigin = new URL(wc.getURL()).origin;
        } catch (_) {}
        for (let i = 0; i < mainFrame.framesInSubtree.length; i++) {
          const frame = mainFrame.framesInSubtree[i];
          if (!frame || frame === mainFrame) continue;
          if (isEligibleSubframeUrl(frame.url, mainOrigin) && typeof frame.executeJavaScript === 'function') {
            Promise.resolve(frame.executeJavaScript(scriptStr)).catch(() => {});
          }
        }
      }
    } catch (_) {}
  }

  function applyCachedPackToFrame(frame) {
    const scriptStr = getApplyScript();
    if (!scriptStr || !frame || typeof frame.executeJavaScript !== 'function') return;
    Promise.resolve(frame.executeJavaScript(scriptStr)).catch(() => {});
  }

  function applyCachedPackToWebContents(wc) {
    const scriptStr = getApplyScript();
    if (!scriptStr) return;
    applyPackToWebContents(wc, scriptStr);
  }

  function broadcastActivePack() {
    if (!activeApplyScript) return;
    for (const wc of trackedWebContents) {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        trackedWebContents.delete(wc);
        continue;
      }
      applyPackToWebContents(wc, activeApplyScript);
    }
  }

  function isI18nEnabled() {
    return i18nEnabled;
  }

  function t(zh, en) {
    return i18nEnabled ? zh : en;
  }

  function getUpdateBadgeState() {
    loadStateSync();
    cleanupStaleUpdateState();
    if (isOtaDisabled()) {
      return {
        hasUpdate: false,
        kind: '',
        engineUpdate: null,
        packUpdate: null
      };
    }
    const engineCandidate = state.availableEngineUpdate;
    const activeEngine = engineCandidate && isEngineUpdateStillActive(engineCandidate) && !isEngineUpdateDismissed(engineCandidate)
      ? {
          engineVersion: engineCandidate.engineVersion,
          minEngineVersion: engineCandidate.minEngineVersion,
          required: Boolean(engineCandidate.required),
          releaseUrl: engineCandidate.releaseUrl,
          notes: engineCandidate.notes,
          ready: Boolean(getStagedEngineUpdate(engineCandidate))
        }
      : null;
    const activePackUpdate = state.unreadPackUpdate
      ? {
          packVersion: state.unreadPackUpdate.packVersion,
          builtAt: state.unreadPackUpdate.builtAt,
          dictCount: state.unreadPackUpdate.dictCount,
          attrCount: state.unreadPackUpdate.attrCount,
          notes: state.unreadPackUpdate.notes
        }
      : null;
    const kind = activeEngine
      ? (activeEngine.required ? 'engine_required' : 'engine')
      : (activePackUpdate ? 'pack' : '');
    const installingVersion = upgradeInProgress && upgradeInProgress.version ? upgradeInProgress.version : '';
    return {
      hasUpdate: Boolean(activeEngine || activePackUpdate),
      kind,
      engineUpdate: activeEngine,
      packUpdate: activePackUpdate,
      ...(installingVersion ? { installingVersion } : {})
    };
  }

  function broadcastUpdateBadgeState(force = false) {
    const badgeState = getUpdateBadgeState();
    const serialized = JSON.stringify(badgeState);
    if (!force && serialized === lastBroadcastBadgeJson) {
      return badgeState;
    }
    lastBroadcastBadgeJson = serialized;
    const scriptStr = `if (window.__antigravitySetUpdateBadgeState) { window.__antigravitySetUpdateBadgeState(${serialized}); }`;
    for (const wc of trackedWebContents) {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        trackedWebContents.delete(wc);
        continue;
      }
      try {
        if (typeof wc.executeJavaScript === 'function') {
          Promise.resolve(wc.executeJavaScript(scriptStr)).catch(() => {});
        }
      } catch (_) {}
    }
    for (const listener of updateBadgeChangeListeners) {
      try {
        listener(badgeState);
      } catch (_) {}
    }
    return badgeState;
  }

  function onUpdateBadgeChange(fn) {
    if (typeof fn !== 'function') return () => {};
    updateBadgeChangeListeners.add(fn);
    return () => updateBadgeChangeListeners.delete(fn);
  }

  function dismissEngineUpdate(version) {
    const targetVer = String(version || getEngineUpdateTargetVersion(state.availableEngineUpdate) || '').trim();
    if (!targetVer) return getUpdateBadgeState();
    if (state.dismissedEngineVersion !== targetVer) {
      state.dismissedEngineVersion = targetVer;
      saveStateSync();
    }
    return broadcastUpdateBadgeState();
  }

  function clearUnreadPackUpdate() {
    if (!state.unreadPackUpdate) return getUpdateBadgeState();
    state.unreadPackUpdate = null;
    saveStateSync();
    return broadcastUpdateBadgeState();
  }

  function getInitialStateScript() {
    const badgeState = getUpdateBadgeState();
    return (
      `window.__ANTIGRAVITY_I18N_INITIAL_ENABLED__ = ${i18nEnabled ? 'true' : 'false'};\n` +
      `window.__ANTIGRAVITY_I18N_AUTO_MT_ENABLED__ = ${autoMtEnabled ? 'true' : 'false'};\n` +
      `window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ = ${JSON.stringify(badgeState)};`
    );
  }

  function broadcastAutoMtState(enabled) {
    const scriptStr = `if (window.__antigravitySetAutoMtEnabled) { window.__antigravitySetAutoMtEnabled(${enabled ? 'true' : 'false'}); }`;
    for (const wc of trackedWebContents) {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        trackedWebContents.delete(wc);
        continue;
      }
      applyPackToWebContents(wc, scriptStr);
    }
  }

  function isAutoMtEnabled() {
    return autoMtEnabled;
  }

  function setAutoMtEnabled(nextEnabled) {
    const normalized = Boolean(nextEnabled);
    if (normalized === autoMtEnabled) return autoMtEnabled;
    autoMtEnabled = normalized;
    state.autoMtEnabled = normalized;
    saveStateSync();
    broadcastAutoMtState(autoMtEnabled);
    for (const listener of autoMtChangeListeners) {
      try {
        listener(autoMtEnabled);
      } catch (_) {}
    }
    return autoMtEnabled;
  }

  function toggleAutoMtEnabled() {
    return setAutoMtEnabled(!autoMtEnabled);
  }

  function onAutoMtChange(fn) {
    if (typeof fn !== 'function') return () => {};
    autoMtChangeListeners.add(fn);
    return () => autoMtChangeListeners.delete(fn);
  }

  const mtCacheDebounceMs = typeof options.mtCacheDebounceMs === 'number'
    ? Math.max(0, options.mtCacheDebounceMs)
    : (electronMod && electronMod.app ? 800 : 0);
  let mtSaveTimer = null;
  let mtCacheDirty = false;
  let beforeQuitBound = false;

  function recordMtFailCooldown(norm) {
    const now = Date.now();
    if (mtFailCooldown.size >= MAX_MT_CACHE_ENTRIES) {
      for (const [k, until] of mtFailCooldown.entries()) {
        if (until <= now) mtFailCooldown.delete(k);
      }
      while (mtFailCooldown.size >= MAX_MT_CACHE_ENTRIES) {
        const oldestKey = mtFailCooldown.keys().next().value;
        if (oldestKey === undefined) break;
        mtFailCooldown.delete(oldestKey);
      }
    }
    mtFailCooldown.set(norm, now + MT_FAIL_COOLDOWN_MS);
  }

  function loadMtCacheSync() {
    if (mtCacheLoaded) return;
    mtCacheLoaded = true;
    try {
      if (!fs.existsSync(mtCachePath)) return;
      const raw = fs.readFileSync(mtCachePath, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > MAX_PACK_BYTES) return;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed) || parsed.schemaVersion !== MT_CACHE_SCHEMA_VERSION || !isPlainObject(parsed.entries)) {
        return;
      }
      for (const [k, v] of Object.entries(parsed.entries)) {
        if (!k || !isPlainObject(v) || typeof v.zh !== 'string' || !v.zh.trim()) continue;
        mtCacheMap.set(k, {
          zh: v.zh,
          ts: typeof v.ts === 'number' ? v.ts : 0,
          provider: typeof v.provider === 'string' ? v.provider : ''
        });
      }
    } catch (_) {}
  }

  function saveMtCacheSync() {
    try {
      if (mtCacheMap.size > MAX_MT_CACHE_ENTRIES) {
        const sorted = Array.from(mtCacheMap.entries()).sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0));
        const toRemove = mtCacheMap.size - MAX_MT_CACHE_ENTRIES;
        for (let i = 0; i < toRemove; i++) {
          mtCacheMap.delete(sorted[i][0]);
        }
      }
      const entries = {};
      for (const [k, v] of mtCacheMap.entries()) {
        entries[k] = v;
      }
      atomicWriteFileSync(
        mtCachePath,
        JSON.stringify({ schemaVersion: MT_CACHE_SCHEMA_VERSION, entries })
      );
      mtCacheDirty = false;
    } catch (_) {}
  }

  function flushMtCacheSync() {
    if (mtSaveTimer) {
      clearTimeout(mtSaveTimer);
      mtSaveTimer = null;
    }
    if (mtCacheDirty) {
      saveMtCacheSync();
    }
  }

  function scheduleMtCacheSave() {
    mtCacheDirty = true;
    if (mtCacheDebounceMs <= 0) {
      saveMtCacheSync();
      return;
    }
    if (!beforeQuitBound && electronMod && electronMod.app && typeof electronMod.app.once === 'function') {
      beforeQuitBound = true;
      electronMod.app.once('before-quit', flushMtCacheSync);
    }
    if (mtSaveTimer) {
      clearTimeout(mtSaveTimer);
    }
    mtSaveTimer = setTimeout(() => {
      mtSaveTimer = null;
      if (mtCacheDirty) saveMtCacheSync();
    }, mtCacheDebounceMs);
    if (mtSaveTimer && typeof mtSaveTimer.unref === 'function') {
      mtSaveTimer.unref();
    }
  }

  function getEffectivePreserveList() {
    loadCachedPackSync();
    if (activePack && Array.isArray(activePack.preserveList) && activePack.preserveList.length > 0) {
      return activePack.preserveList;
    }
    if (Array.isArray(builtinMeta.preserveList) && builtinMeta.preserveList.length > 0) {
      return builtinMeta.preserveList;
    }
    if (Array.isArray(options.preserveList)) {
      return options.preserveList;
    }
    return [];
  }

  function isWithinMtRateLimit() {
    const now = Date.now();
    while (mtReqTimestamps.length > 0 && now - mtReqTimestamps[0] > MT_RATE_WINDOW_MS) {
      mtReqTimestamps.shift();
    }
    if (mtReqTimestamps.length >= MT_MAX_REQ_PER_MIN) {
      return false;
    }
    mtReqTimestamps.push(now);
    return true;
  }

  async function translateDynamicText(rawText) {
    if (!autoMtEnabled) {
      return { status: 'disabled', translated: '' };
    }
    const norm = normalizeMtText(rawText);
    if (!isEligibleMtText(norm)) {
      return { status: 'ineligible', translated: '' };
    }
    loadMtCacheSync();
    if (mtCacheMap.has(norm)) {
      const hit = mtCacheMap.get(norm);
      if (hit && hit.zh) {
        return { status: 'ok', translated: hit.zh, cached: true, provider: hit.provider || '' };
      }
    }
    if (isOtaDisabled()) {
      return { status: 'disabled', translated: '' };
    }
    const failUntil = mtFailCooldown.get(norm) || 0;
    if (failUntil > Date.now()) {
      return { status: 'cooldown', translated: '' };
    }
    if (mtInFlight.has(norm)) {
      return mtInFlight.get(norm);
    }
    if (!isWithinMtRateLimit()) {
      return { status: 'rate_limited', translated: '' };
    }

    const work = (async () => {
      try {
        const preserveList = getEffectivePreserveList();
        const { masked, placeholders } = protectDynamicMtTerms(norm, preserveList);
        const provider = String(options.mtProvider || env.ANTIGRAVITY_I18N_MT_PROVIDER || 'google-gtx').trim().toLowerCase();
        let rawTranslated = null;

        if (provider === 'openai') {
          const mtUrl = String(options.mtUrl || env.ANTIGRAVITY_I18N_MT_URL || '').trim();
          if (!mtUrl) {
            return { status: 'error', translated: '', error: 'Missing ANTIGRAVITY_I18N_MT_URL for openai provider' };
          }
          const apiKey = String(options.mtApiKey || env.ANTIGRAVITY_I18N_MT_API_KEY || '').trim();
          const model = String(options.mtModel || env.ANTIGRAVITY_I18N_MT_MODEL || 'gpt-4o-mini').trim();
          const headers = { 'Content-Type': 'application/json' };
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
          const payload = JSON.stringify({
            model,
            temperature: 0,
            messages: [
              {
                role: 'system',
                content: 'Translate the English desktop UI announcement into concise, natural Simplified Chinese. Preserve all tokens matching AGYTERM<digits>X verbatim without altering or translating them. Output only the translated text.'
              },
              { role: 'user', content: masked }
            ]
          });
          const res = await fetchText(mtUrl, headers, { method: 'POST', body: payload });
          if (res.status < 200 || res.status >= 300) {
            throw new Error(`HTTP ${res.status} from openai MT endpoint`);
          }
          rawTranslated = parseOpenAiMtResponse(res.text);
        } else {
          const baseMtUrl = String(options.mtUrl || env.ANTIGRAVITY_I18N_MT_URL || DEFAULT_MT_URL).trim();
          const sep = baseMtUrl.includes('?') ? '&' : '?';
          const reqUrl = `${baseMtUrl}${sep}client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(masked)}`;
          const res = await fetchText(reqUrl, { Accept: 'application/json' });
          if (res.status < 200 || res.status >= 300) {
            throw new Error(`HTTP ${res.status} from google-gtx MT endpoint`);
          }
          rawTranslated = parseGoogleGtxResponse(res.text);
        }

        const restored = restoreDynamicMtTerms(rawTranslated, placeholders);
        if (!restored || restored === norm) {
          recordMtFailCooldown(norm);
          return { status: 'error', translated: '' };
        }
        mtCacheMap.set(norm, { zh: restored, ts: Date.now(), provider });
        scheduleMtCacheSave();
        return { status: 'ok', translated: restored, cached: false, provider };
      } catch (err) {
        recordMtFailCooldown(norm);
        return {
          status: 'error',
          translated: '',
          error: err && err.message ? err.message : String(err)
        };
      } finally {
        mtInFlight.delete(norm);
      }
    })();

    mtInFlight.set(norm, work);
    return work;
  }

  function broadcastLanguageState(enabled) {
    const scriptStr = `if (window.__antigravitySetI18nEnabled) { window.__antigravitySetI18nEnabled(${enabled ? 'true' : 'false'}); }`;
    for (const wc of trackedWebContents) {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) {
        trackedWebContents.delete(wc);
        continue;
      }
      applyPackToWebContents(wc, scriptStr);
    }
  }

  function setI18nEnabled(nextEnabled) {
    const normalized = Boolean(nextEnabled);
    if (normalized === i18nEnabled) return i18nEnabled;
    i18nEnabled = normalized;
    state.i18nEnabled = normalized;
    saveStateSync();
    broadcastLanguageState(i18nEnabled);
    for (const listener of languageChangeListeners) {
      try {
        listener(i18nEnabled);
      } catch (_) {}
    }
    return i18nEnabled;
  }

  function toggleI18nEnabled() {
    return setI18nEnabled(!i18nEnabled);
  }

  function onLanguageChange(fn) {
    if (typeof fn !== 'function') return () => {};
    languageChangeListeners.add(fn);
    return () => languageChangeListeners.delete(fn);
  }

  function registerWebContents(wc) {
    if (!wc || trackedWebContents.has(wc)) return;
    trackedWebContents.add(wc);
    if (typeof wc.once === 'function') {
      wc.once('destroyed', () => {
        trackedWebContents.delete(wc);
      });
    }
  }

  function notifyEngineUpgradeBackground(manifest) {
    const targetVer = String(manifest.engineVersion || manifest.minEngineVersion || '').trim();
    if (!targetVer || state.notifiedEngineVersion === targetVer) return;
    state.notifiedEngineVersion = targetVer;
    saveStateSync();
    try {
      if (electronMod && electronMod.Notification && electronMod.Notification.isSupported && electronMod.Notification.isSupported()) {
        const minVer = manifest.minEngineVersion || targetVer;
        const n = new electronMod.Notification({
          title: t('Antigravity 汉化引擎有新版本', 'Antigravity i18n Engine Update Available'),
          body: t(
            `最新云端词库需要汉化引擎 v${minVer} 及以上（当前 v${builtinMeta.engineVersion}），点击左上角“Antigravity → 检查汉化更新”或托盘菜单“检查汉化更新”可前往更新。`,
            `The latest Cloud OTA pack requires i18n engine v${minVer}+ (current: v${builtinMeta.engineVersion}). Use "Help → Check i18n Updates" or the tray menu to update.`
          )
        });
        n.show();
      }
    } catch (_) {}
  }

  function buildEngineUpdateFromManifest(manifest, required) {
    return normalizeAvailableEngineUpdate({
      engineVersion: manifest && typeof manifest.engineVersion === 'string' ? manifest.engineVersion : '',
      minEngineVersion: manifest && typeof manifest.minEngineVersion === 'string' ? manifest.minEngineVersion : '',
      schemaVersion: manifest && typeof manifest.schemaVersion === 'number' ? manifest.schemaVersion : SUPPORTED_SCHEMA_VERSION,
      required: Boolean(required),
      releaseUrl: manifest && typeof manifest.releaseUrl === 'string' ? manifest.releaseUrl : '',
      portableUrl: manifest && typeof manifest.portableUrl === 'string' ? manifest.portableUrl : '',
      portableSha256Url: manifest && typeof manifest.portableSha256Url === 'string' ? manifest.portableSha256Url : '',
      portableSha256: manifest && typeof manifest.portableSha256 === 'string' ? manifest.portableSha256 : '',
      notes: manifest && typeof manifest.notes === 'string' ? manifest.notes : ''
    });
  }

  function resolveExtractedPortableRoot(stagingDir, targetVer) {
    let candidateRoot = null;
    if (fs.existsSync(path.join(stagingDir, 'package.json'))) {
      candidateRoot = stagingDir;
    } else {
      const entries = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== '__MACOSX');
      if (entries.length === 1 && fs.existsSync(path.join(stagingDir, entries[0].name, 'package.json'))) {
        candidateRoot = path.join(stagingDir, entries[0].name);
      }
    }
    if (!candidateRoot) {
      throw new Error('Extracted portable package is missing package.json');
    }

    const requiredFiles = [
      'package.json',
      path.join('scripts', 'auto_patch_on_update.js'),
      path.join('scripts', 'i18n_core.js'),
      path.join('scripts', 'patch_antigravity.js'),
      path.join('assets', 'dictionary.json'),
      path.join('assets', 'attr_dict.json'),
      path.join('assets', 'preserve_list.json'),
      path.join('node_modules', '@electron', 'asar', 'package.json')
    ];
    for (let i = 0; i < requiredFiles.length; i++) {
      if (!fs.existsSync(path.join(candidateRoot, requiredFiles[i]))) {
        throw new Error(`Extracted portable package is missing required file: ${requiredFiles[i]}`);
      }
    }

    const pkg = JSON.parse(fs.readFileSync(path.join(candidateRoot, 'package.json'), 'utf8'));
    if (!pkg || pkg.name !== 'antigravity-zh-cn') {
      throw new Error(`Unexpected package name in portable archive: ${pkg && pkg.name}`);
    }
    const pkgVer = String(pkg.version || '').trim();
    if (!/^\d+\.\d+\.\d+$/.test(pkgVer)) {
      throw new Error(`Invalid package version in portable archive: ${pkgVer}`);
    }
    if (targetVer && pkgVer !== targetVer && compareSemver(pkgVer, targetVer) < 0) {
      throw new Error(`Portable archive version (${pkgVer}) is older than expected (${targetVer})`);
    }
    if (compareSemver(pkgVer, builtinMeta.engineVersion) <= 0) {
      throw new Error(`Portable archive version (${pkgVer}) is not newer than current engine (${builtinMeta.engineVersion})`);
    }

    const watcherSrc = fs.readFileSync(path.join(candidateRoot, 'scripts', 'auto_patch_on_update.js'), 'utf8');
    if (!watcherSrc.includes('--apply-upgrade')) {
      throw new Error(`Portable archive v${pkgVer} does not support in-app --apply-upgrade mode`);
    }

    return { rootDir: candidateRoot, version: pkgVer };
  }

  function spawnDetachedUpgradeWatcher(watcherScript, args) {
    if (typeof options.spawnUpgradeWatcher === 'function') {
      return Promise.resolve(options.spawnUpgradeWatcher(watcherScript, args));
    }
    return new Promise((resolve, reject) => {
      const candidates = [];
      if (process.versions && process.versions.electron) {
        candidates.push({ cmd: process.execPath, extraEnv: { ELECTRON_RUN_AS_NODE: '1' } });
        candidates.push({ cmd: 'node', extraEnv: null });
      } else {
        candidates.push({ cmd: process.execPath, extraEnv: null });
        candidates.push({ cmd: 'node', extraEnv: null });
      }

      const trySpawn = (index, lastErr) => {
        if (index >= candidates.length) {
          return reject(lastErr || new Error('Failed to spawn upgrade watcher process'));
        }
        const { cmd, extraEnv } = candidates[index];
        try {
          const spawnOpts = {
            detached: true,
            stdio: 'ignore',
            windowsHide: true
          };
          if (extraEnv) {
            spawnOpts.env = { ...process.env, ...extraEnv };
          }
          const child = spawn(cmd, [watcherScript, ...args], spawnOpts);
          let settled = false;
          child.once('error', (err) => {
            if (settled) return;
            settled = true;
            trySpawn(index + 1, err);
          });
          child.once('spawn', () => {
            if (settled) return;
            settled = true;
            try { child.unref(); } catch (_) {}
            resolve({ pid: child.pid, cmd });
          });
        } catch (err) {
          trySpawn(index + 1, err);
        }
      };

      trySpawn(0, null);
    });
  }

  function prepareGracefulUpgradeQuit() {
    flushMtCacheSync();
    saveStateSync();
    if (typeof options.prepareQuit === 'function') {
      try { options.prepareQuit(); } catch (_) {}
      return;
    }
    try {
      const utilsMod = require('./utils');
      if (utilsMod && typeof utilsMod.setShowQuitConfirmation === 'function') {
        utilsMod.setShowQuitConfirmation(false);
      }
    } catch (_) {}
    if (electronMod && electronMod.app && typeof electronMod.app.quit === 'function') {
      electronMod.app.quit();
    }
  }

  function consumePreviousUpgradeStatus() {
    try {
      if (!fs.existsSync(upgradeStatusPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(upgradeStatusPath, 'utf8'));
      if (!isPlainObject(parsed)) {
        try { fs.unlinkSync(upgradeStatusPath); } catch (_) {}
        return null;
      }
      if (parsed.status === 'succeeded' || (parsed.toVersion && compareSemver(builtinMeta.engineVersion, parsed.toVersion) >= 0)) {
        try { fs.unlinkSync(upgradeStatusPath); } catch (_) {}
        if (cleanupStaleUpdateState()) {
          saveStateSync();
          broadcastUpdateBadgeState();
        }
        return { ...parsed, status: 'succeeded' };
      }
      if (parsed.status === 'failed') {
        try { fs.unlinkSync(upgradeStatusPath); } catch (_) {}
        try {
          if (electronMod && electronMod.Notification && electronMod.Notification.isSupported && electronMod.Notification.isSupported()) {
            const n = new electronMod.Notification({
              title: t('汉化补丁自动更新未完成', 'i18n Patch Auto-Update Failed'),
              body: t(
                `升级至 v${parsed.toVersion || ''} 时未能写入核心文件，当前汉化不受影响。可点击“检查汉化更新”重试或手动下载。`,
                `Could not update to v${parsed.toVersion || ''}. Your existing localization is unchanged; retry from "Check i18n Updates" or download manually.`
              )
            });
            n.show();
          }
        } catch (_) {}
        return parsed;
      }
      const startedMs = parsed.startedAt ? Date.parse(parsed.startedAt) : NaN;
      if (!Number.isNaN(startedMs) && Date.now() - startedMs > 10 * 60 * 1000) {
        try { fs.unlinkSync(upgradeStatusPath); } catch (_) {}
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function getStagedEngineUpdate(engineInfo) {
    const info = normalizeAvailableEngineUpdate(engineInfo || state.availableEngineUpdate);
    const asset = resolvePortableAssetUrls(info);
    if (!info || !asset) return null;
    if (!isPlainObject(state.stagedEngineUpdate)) return null;
    const stagedVer = typeof state.stagedEngineUpdate.version === 'string' ? state.stagedEngineUpdate.version.trim() : '';
    const stagedSha = typeof state.stagedEngineUpdate.sha256 === 'string' ? state.stagedEngineUpdate.sha256.trim().toLowerCase() : '';
    if (!stagedVer || stagedVer !== asset.version || !/^[a-f0-9]{64}$/.test(stagedSha)) {
      return null;
    }
    if (asset.expectedSha && stagedSha !== asset.expectedSha) {
      return null;
    }
    const finalRuntimeDir = path.join(patchRuntimeRoot, `v${stagedVer}`);
    if (!fs.existsSync(finalRuntimeDir)) return null;
    try {
      const checked = resolveExtractedPortableRoot(finalRuntimeDir, stagedVer);
      return {
        version: checked.version,
        runtimeDir: checked.rootDir,
        sha256: stagedSha
      };
    } catch (_) {
      return null;
    }
  }

  async function stageEngineUpdate(engineInfo, opts = {}) {
    const background = Boolean(opts && opts.background);
    const info = normalizeAvailableEngineUpdate(engineInfo || state.availableEngineUpdate);
    const asset = resolvePortableAssetUrls(info);
    if (!info || !asset) {
      return { status: 'error', error: 'Invalid engine update metadata' };
    }
    const existing = getStagedEngineUpdate(info);
    if (existing) {
      return { status: 'staged', ...existing, cached: true };
    }
    if (inFlightStage) {
      if (inFlightStage.version === asset.version) {
        return inFlightStage.promise;
      }
      try { await inFlightStage.promise; } catch (_) {}
      const rechecked = getStagedEngineUpdate(info);
      if (rechecked) {
        return { status: 'staged', ...rechecked, cached: true };
      }
    }
    if (!isSafeUpgradeUrl(asset.zipUrl, allowInsecureUpgradeUrls)) {
      return { status: 'error', version: asset.version, error: `Refused insecure download URL: ${asset.zipUrl}` };
    }
    if (!asset.expectedSha && !isSafeUpgradeUrl(asset.shaUrl, allowInsecureUpgradeUrls)) {
      return { status: 'error', version: asset.version, error: `Refused insecure SHA-256 URL: ${asset.shaUrl}` };
    }

    const work = (async () => {
      const stagingDir = path.join(patchRuntimeRoot, `.staging-${asset.version}-${process.pid}-${Date.now()}`);
      if (!background) {
        upgradeInProgress = { version: asset.version, stage: 'downloading' };
        broadcastUpdateBadgeState(true);
      }

      try {
        let expectedSha = asset.expectedSha;
        if (!expectedSha) {
          const shaRes = await fetchText(asset.shaUrl, {});
          if (shaRes.status === 404) {
            throw new Error(t(
              `v${asset.version} 更新包仍在构建发布中（HTTP 404），请稍候 1 分钟后重试。`,
              `Update archive for v${asset.version} is not published yet (HTTP 404). Please retry in a moment.`
            ));
          }
          if (shaRes.status < 200 || shaRes.status >= 300) {
            throw new Error(`HTTP ${shaRes.status} while fetching ${asset.zipName}.sha256`);
          }
          expectedSha = parseSha256File(shaRes.text);
          if (!expectedSha) {
            throw new Error(`Malformed SHA-256 checksum file for ${asset.zipName}`);
          }
        }

        const zipRes = await fetchBuffer(asset.zipUrl, {}, { timeoutMs: upgradeTimeoutMs, maxBytes: MAX_PORTABLE_ZIP_BYTES });
        if (zipRes.status === 404) {
          throw new Error(t(
            `v${asset.version} 更新包仍在构建发布中（HTTP 404），请稍候 1 分钟后重试。`,
            `Update archive for v${asset.version} is not published yet (HTTP 404). Please retry in a moment.`
          ));
        }
        if (zipRes.status < 200 || zipRes.status >= 300 || !Buffer.isBuffer(zipRes.buffer)) {
          throw new Error(`HTTP ${zipRes.status} while downloading ${asset.zipName}`);
        }

        if (!background) {
          upgradeInProgress = { version: asset.version, stage: 'verifying' };
        }
        const actualSha = crypto.createHash('sha256').update(zipRes.buffer).digest('hex');
        if (actualSha !== expectedSha) {
          throw new Error(`SHA-256 mismatch (expected ${expectedSha.slice(0, 12)}, got ${actualSha.slice(0, 12)})`);
        }

        if (!background) {
          upgradeInProgress = { version: asset.version, stage: 'extracting' };
        }
        extractZipSafely(zipRes.buffer, stagingDir);
        const { rootDir: extractedRoot, version: verifiedVer } = resolveExtractedPortableRoot(stagingDir, asset.version);

        const finalRuntimeDir = path.join(patchRuntimeRoot, `v${verifiedVer}`);
        fs.mkdirSync(patchRuntimeRoot, { recursive: true });
        if (fs.existsSync(finalRuntimeDir)) {
          fs.rmSync(finalRuntimeDir, { recursive: true, force: true });
        }
        if (extractedRoot === stagingDir) {
          fs.renameSync(stagingDir, finalRuntimeDir);
        } else {
          fs.renameSync(extractedRoot, finalRuntimeDir);
          try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch (_) {}
        }

        state.stagedEngineUpdate = {
          version: verifiedVer,
          sha256: expectedSha,
          stagedAt: new Date().toISOString()
        };
        saveStateSync();
        broadcastUpdateBadgeState(true);

        return {
          status: 'staged',
          version: verifiedVer,
          runtimeDir: finalRuntimeDir,
          sha256: expectedSha,
          cached: false
        };
      } catch (err) {
        try {
          if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true });
        } catch (_) {}
        if (!background) {
          upgradeInProgress = null;
          broadcastUpdateBadgeState(true);
        }
        return {
          status: 'error',
          version: asset.version,
          error: err && err.message ? err.message : String(err)
        };
      }
    })().finally(() => {
      inFlightStage = null;
    });

    inFlightStage = { version: asset.version, promise: work };
    return work;
  }

  async function installEngineUpdate(engineInfo, opts = {}) {
    if (inFlightUpgrade) {
      return inFlightUpgrade;
    }
    const work = (async () => {
      const staged = await stageEngineUpdate(engineInfo, { background: false });
      if (!staged || staged.status !== 'staged') {
        upgradeInProgress = null;
        broadcastUpdateBadgeState(true);
        return staged || { status: 'error', error: 'Failed to prepare engine update' };
      }

      const finalRuntimeDir = staged.runtimeDir;
      const verifiedVer = staged.version;
      const watcherScript = path.join(finalRuntimeDir, 'scripts', 'auto_patch_on_update.js');
      const watcherArgs = ['--apply-upgrade', '--watch-after-quit', String(process.pid), '--cache-dir', cacheDir];

      try {
        atomicWriteFileSync(
          upgradeStatusPath,
          JSON.stringify({
            status: 'pending',
            fromVersion: builtinMeta.engineVersion,
            toVersion: verifiedVer,
            runtimeDir: finalRuntimeDir,
            startedAt: new Date().toISOString()
          }, null, 2) + '\n'
        );

        upgradeInProgress = { version: verifiedVer, stage: 'restarting' };
        broadcastUpdateBadgeState(true);
        await spawnDetachedUpgradeWatcher(watcherScript, watcherArgs);

        if (!opts.skipQuit) {
          prepareGracefulUpgradeQuit();
        }
        return {
          status: 'restarting',
          version: verifiedVer,
          runtimeDir: finalRuntimeDir,
          sha256: staged.sha256,
          fromStagedCache: Boolean(staged.cached)
        };
      } catch (err) {
        try {
          if (fs.existsSync(upgradeStatusPath)) {
            const cur = JSON.parse(fs.readFileSync(upgradeStatusPath, 'utf8'));
            if (cur && cur.status === 'pending') fs.unlinkSync(upgradeStatusPath);
          }
        } catch (_) {}
        upgradeInProgress = null;
        broadcastUpdateBadgeState(true);
        return {
          status: 'error',
          version: verifiedVer,
          error: err && err.message ? err.message : String(err)
        };
      }
    })().finally(() => {
      inFlightUpgrade = null;
      if (upgradeInProgress && upgradeInProgress.stage !== 'restarting') {
        upgradeInProgress = null;
        broadcastUpdateBadgeState(true);
      }
    });

    inFlightUpgrade = work;
    return work;
  }

  async function runInAppUpgradeWithRetryDialog(showBox, dlgTitle, info, displayVer) {
    let upgRes = await installEngineUpdate(info);
    while (upgRes && upgRes.status !== 'restarting') {
      const failResp = await showBox({
        type: 'warning',
        title: dlgTitle,
        message: t('自动更新汉化补丁失败', 'Automatic i18n Patch Update Failed'),
        detail: t(
          `下载或校验 v${displayVer} 失败，当前汉化不受影响。\n\n错误详情：${upgRes.error || '未知错误'}`,
          `Failed to download or verify v${displayVer}. Your current localization is unaffected.\n\nDetails: ${upgRes.error || 'Unknown error'}`
        ),
        buttons: [t('重试', 'Retry'), t('关闭', 'Close')],
        defaultId: 0,
        cancelId: 1
      });
      if (failResp && failResp.response === 0) {
        upgRes = await installEngineUpdate(info);
        continue;
      }
      break;
    }
    return upgRes;
  }

  async function showEngineUpdateBox(showBox, dlgTitle, info, opts = {}) {
    const targetVer = getEngineUpdateTargetVersion(info);
    const displayVer = info.engineVersion || info.minEngineVersion || targetVer;
    const minVer = info.minEngineVersion || displayVer;
    const isRequired = Boolean(info.required);
    const alreadyDismissed = isEngineUpdateDismissed(info);
    const syncedPack = opts.syncedPack || null;
    const offlineCached = Boolean(opts.offlineCached);
    const isStagedReady = Boolean(getStagedEngineUpdate(info));

    const notesLine = info.notes
      ? t(`\n更新说明：${info.notes}`, `\nRelease notes: ${info.notes}`)
      : '';
    const syncedLine = syncedPack
      ? t(
          `\n\n此外，词库已同步至 v${syncedPack.packVersion}（主词条 ${syncedPack.dictCount} 条，属性词条 ${syncedPack.attrCount} 条）并实时生效。`,
          `\n\nIn addition, the dictionary pack has been synced to v${syncedPack.packVersion} (${syncedPack.dictCount} dict entries, ${syncedPack.attrCount} attr entries) and applied live.`
        )
      : '';
    const offlineLine = offlineCached
      ? t(
          '\n\n（本次联网复查失败，以上为上次检测到的更新信息。）',
          '\n\n(Unable to reach the server just now; showing the previously detected update.)'
        )
      : '';

    const message = isStagedReady
      ? t(
          `新版汉化补丁 (v${displayVer}) 已下载就绪`,
          `i18n Patch (v${displayVer}) Ready to Install`
        )
      : isRequired
        ? t(
            `发现新版汉化引擎 (v${displayVer})`,
            `New i18n Engine Available (v${displayVer})`
          )
        : syncedPack
          ? t(
              `已同步最新汉化词库，同时发现新版汉化补丁 (v${displayVer})`,
              `Dictionary Updated & New i18n Patch Available (v${displayVer})`
            )
          : t(
              `发现新版汉化补丁 (v${displayVer})`,
              `New i18n Patch Available (v${displayVer})`
            );

    const baseDetail = isStagedReady
      ? t(
          `当前版本：v${builtinMeta.engineVersion} → 最新版本：v${displayVer}\n更新包已完成后台下载与 SHA-256 校验，点击“立即重启并更新”即可自动完成安装并重开客户端。`,
          `Current: v${builtinMeta.engineVersion} → Latest: v${displayVer}\nThe update has been downloaded and SHA-256 verified. Click "Restart to Update" to apply it automatically.`
        )
      : isRequired
        ? t(
            `最新云端词库需要汉化引擎 v${minVer} 及以上（当前本地版本为 v${builtinMeta.engineVersion}）。\n点击“立即更新并重启”将在应用内自动下载校验并重启完成升级；在此之前本地现有汉化不受影响。`,
            `The latest Cloud OTA pack requires i18n engine v${minVer}+ (current: v${builtinMeta.engineVersion}).\nClick "Update & Restart" to download, verify, and apply automatically; your current localization remains active in the meantime.`
          )
        : t(
            `当前汉化补丁版本：v${builtinMeta.engineVersion}\n最新汉化补丁版本：v${displayVer}\n点击“立即更新并重启”将在应用内自动下载、校验并重启完成升级。`,
            `Current i18n patch: v${builtinMeta.engineVersion}\nLatest i18n patch: v${displayVer}\nClick "Update & Restart" to download, verify, and apply automatically inside the app.`
          );

    const primaryBtn = isStagedReady
      ? t('立即重启并更新', 'Restart to Update')
      : t('立即更新并重启', 'Update & Restart');
    const buttons = alreadyDismissed
      ? [primaryBtn, t('关闭', 'Close')]
      : [primaryBtn, t('忽略此版本', 'Skip This Version'), t('稍后再说', 'Later')];

    const resp = await showBox({
      type: 'info',
      title: dlgTitle,
      message,
      detail: `${baseDetail}${notesLine}${syncedLine}${offlineLine}`,
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1
    });
    if (!resp) return;
    if (resp.response === 0) {
      await runInAppUpgradeWithRetryDialog(showBox, dlgTitle, info, displayVer);
    } else if (!alreadyDismissed && resp.response === 1 && targetVer) {
      dismissEngineUpdate(targetVer);
    }
  }

  function enrichUpdateResultForUi(res) {
    if (!res || typeof res !== 'object') return res;
    const out = {
      ...res,
      currentEngineVersion: builtinMeta.engineVersion,
      packVersion: res.packVersion || getActiveVersion()
    };
    if (out.engineUpdate && typeof out.engineUpdate === 'object') {
      out.engineUpdate = {
        ...out.engineUpdate,
        ready: Boolean(getStagedEngineUpdate(out.engineUpdate)),
        dismissed: isEngineUpdateDismissed(out.engineUpdate)
      };
    }
    return out;
  }

  async function tryOpenInAppModal(result) {
    const payload = enrichUpdateResultForUi(result);
    const candidates = [];
    if (electronMod && electronMod.BrowserWindow && typeof electronMod.BrowserWindow.getFocusedWindow === 'function') {
      const fw = electronMod.BrowserWindow.getFocusedWindow();
      if (fw && fw.webContents && trackedWebContents.has(fw.webContents)) {
        candidates.push(fw.webContents);
      }
    }
    for (const wc of trackedWebContents) {
      if (!candidates.includes(wc)) candidates.push(wc);
    }
    const script = `typeof window.__antigravityOpenUpdateModal === 'function' ? Boolean(window.__antigravityOpenUpdateModal(${JSON.stringify(payload)})) : false`;
    for (let i = 0; i < candidates.length; i++) {
      const wc = candidates[i];
      if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) {
        trackedWebContents.delete(wc);
        continue;
      }
      if (typeof wc.executeJavaScript !== 'function') continue;
      try {
        const opened = await Promise.resolve(wc.executeJavaScript(script));
        if (opened === true) {
          try {
            if (electronMod && electronMod.BrowserWindow && typeof electronMod.BrowserWindow.fromWebContents === 'function') {
              const win = electronMod.BrowserWindow.fromWebContents(wc);
              if (win && typeof win.show === 'function') win.show();
              if (win && typeof win.focus === 'function') win.focus();
            }
          } catch (_) {}
          return true;
        }
      } catch (_) {}
    }
    return false;
  }

  async function showManualDialog(result) {
    const dlgTitle = t('检查汉化更新', 'Check i18n Updates');
    const okBtn = t('确定', 'OK');
    if (options.onManualDialog) {
      try { await options.onManualDialog(result, { title: dlgTitle, okBtn }); } catch (_) {}
    }
    if (await tryOpenInAppModal(result)) {
      return;
    }
    if (!electronMod || !electronMod.dialog || typeof electronMod.dialog.showMessageBox !== 'function') return;
    const focusedWin = electronMod.BrowserWindow && typeof electronMod.BrowserWindow.getFocusedWindow === 'function'
      ? electronMod.BrowserWindow.getFocusedWindow()
      : null;
    const showBox = (opts) => (focusedWin
      ? electronMod.dialog.showMessageBox(focusedWin, opts)
      : electronMod.dialog.showMessageBox(opts));
    try {
      if (result.status === 'upgrading') {
        await showBox({
          type: 'info',
          title: dlgTitle,
          message: t(
            `正在下载并准备汉化补丁 (v${result.version || ''})`,
            `Downloading i18n Patch (v${result.version || ''})`
          ),
          detail: t(
            '正在下载并校验便携更新包，完成后将自动重启 Antigravity 以应用更新，请稍候。',
            'Downloading and verifying the portable update package. Antigravity will restart automatically once ready.'
          ),
          buttons: [okBtn]
        });
        return;
      }
      if (result.status === 'disabled') {
        await showBox({
          type: 'info',
          title: dlgTitle,
          message: t('已禁用在线词库热更新', 'Cloud OTA Updates Disabled'),
          detail: t(
            '检测到环境变量 ANTIGRAVITY_I18N_NO_OTA 已启用，当前仅使用本地内置汉化词库。',
            'ANTIGRAVITY_I18N_NO_OTA is enabled; only the built-in local dictionary is active.'
          ),
          buttons: [okBtn]
        });
        return;
      }
      if (result.status === 'updated') {
        if (result.engineUpdate) {
          await showEngineUpdateBox(showBox, dlgTitle, result.engineUpdate, {
            syncedPack: {
              packVersion: result.packVersion,
              dictCount: result.dictCount,
              attrCount: result.attrCount
            }
          });
          return;
        }
        const notesLine = result.manifest && result.manifest.notes
          ? t(`\n更新说明：${result.manifest.notes}`, `\nRelease notes: ${result.manifest.notes}`)
          : '';
        await showBox({
          type: 'info',
          title: dlgTitle,
          message: t('已同步最新汉化词库', 'Localization Pack Updated'),
          detail: t(
            `版本：v${result.packVersion}（主词条 ${result.dictCount} 条，属性词条 ${result.attrCount} 条）\n当前窗口界面已实时刷新，无需重启。${notesLine}`,
            `Version: v${result.packVersion} (${result.dictCount} dict entries, ${result.attrCount} attr entries)\nApplied live without restarting.${notesLine}`
          ),
          buttons: [okBtn]
        });
        return;
      }
      if (result.status === 'pack_auto_synced') {
        const synced = result.autoSyncedPack || {};
        const notesLine = synced.notes
          ? t(`\n更新说明：${synced.notes}`, `\nRelease notes: ${synced.notes}`)
          : '';
        const offlineLine = result.offlineCached
          ? t('\n\n（本次联网复查失败，以上为近期后台同步记录。）', '\n\n(Unable to reach the server just now; showing the latest background sync.)')
          : '';
        await showBox({
          type: 'info',
          title: dlgTitle,
          message: t('后台已自动同步最新汉化词库', 'Latest Localization Pack Auto-Synced'),
          detail: t(
            `已于后台自动热更新至：v${synced.packVersion || result.packVersion}（主词条 ${synced.dictCount || 0} 条，属性词条 ${synced.attrCount || 0} 条）\n当前窗口界面已实时生效，无需重启。\n引擎版本：v${builtinMeta.engineVersion}${notesLine}${offlineLine}`,
            `Auto-updated in the background to v${synced.packVersion || result.packVersion} (${synced.dictCount || 0} dict entries, ${synced.attrCount || 0} attr entries).\nAlready active in this window without restarting.\nEngine version: v${builtinMeta.engineVersion}${notesLine}${offlineLine}`
          ),
          buttons: [okBtn]
        });
        return;
      }
      if (result.status === 'engine_upgrade_required' || result.status === 'engine_update_available') {
        const info = result.engineUpdate || buildEngineUpdateFromManifest(result.manifest, result.status === 'engine_upgrade_required');
        if (info) {
          await showEngineUpdateBox(showBox, dlgTitle, info, {
            syncedPack: result.autoSyncedPack || null,
            offlineCached: Boolean(result.offlineCached)
          });
          return;
        }
      }
      if (result.status === 'up_to_date') {
        await showBox({
          type: 'info',
          title: dlgTitle,
          message: t('当前已是最新汉化词库', 'Localization Pack Is Up to Date'),
          detail: t(
            `当前词库版本：v${result.packVersion}\n引擎版本：v${builtinMeta.engineVersion}`,
            `Pack version: v${result.packVersion}\nEngine version: v${builtinMeta.engineVersion}`
          ),
          buttons: [okBtn]
        });
        return;
      }
      await showBox({
        type: 'warning',
        title: dlgTitle,
        message: t('检查汉化更新失败', 'Failed to Check for i18n Updates'),
        detail: t(
          `无法从云端拉取词库清单，请确认网络或代理连接正常后重试。\n\n错误详情：${result.error || '未知网络错误'}`,
          `Unable to fetch the OTA manifest. Please check your network or proxy settings and try again.\n\nDetails: ${result.error || 'Unknown network error'}`
        ),
        buttons: [okBtn]
      });
    } catch (_) {}
  }

  async function runCheckInternal(opts = {}) {
    const manual = Boolean(opts.manual);
    const suppressDialog = Boolean(opts.suppressDialog);
    const finish = async (rawRes) => {
      const enriched = enrichUpdateResultForUi(rawRes);
      if (manual && !suppressDialog) {
        await showManualDialog(enriched);
      }
      return enriched;
    };
    loadCachedPackSync();

    if (isOtaDisabled()) {
      return finish({ status: 'disabled', packVersion: getActiveVersion() });
    }

    const baseUrls = resolveBaseUrls();
    const currentMeta = getActiveMeta();
    const errors = [];

    for (let i = 0; i < baseUrls.length; i++) {
      const baseUrl = baseUrls[i];
      const cacheBust = manual ? `?t=${Date.now()}` : '';
      const manifestUrl = `${baseUrl}/manifest.json${cacheBust}`;
      const headers = {};
      if (!manual && state.etag && state.lastSource === baseUrl && state.badgeSchemaVersion >= 1) {
        headers['If-None-Match'] = state.etag;
      }

      try {
        const mRes = await fetchText(manifestUrl, headers);
        if (mRes.status === 304) {
          state.lastCheckedAt = new Date().toISOString();
          const consumedPack = manual && state.unreadPackUpdate ? { ...state.unreadPackUpdate } : null;
          if (consumedPack) {
            state.unreadPackUpdate = null;
          }
          saveStateSync();
          broadcastUpdateBadgeState();
          const cachedEngine = state.availableEngineUpdate && isEngineUpdateStillActive(state.availableEngineUpdate)
            ? { ...state.availableEngineUpdate }
            : null;
          let res;
          if (cachedEngine) {
            res = {
              status: cachedEngine.required ? 'engine_upgrade_required' : 'engine_update_available',
              source: baseUrl,
              packVersion: getActiveVersion(),
              engineUpdate: cachedEngine,
              ...(consumedPack ? { autoSyncedPack: consumedPack } : {})
            };
          } else if (consumedPack) {
            res = {
              status: 'pack_auto_synced',
              source: baseUrl,
              packVersion: getActiveVersion(),
              autoSyncedPack: consumedPack
            };
          } else {
            res = { status: 'up_to_date', source: baseUrl, packVersion: getActiveVersion() };
          }
          return finish(res);
        }
        if (mRes.status < 200 || mRes.status >= 300) {
          throw new Error(`HTTP ${mRes.status} for manifest`);
        }

        const manifest = JSON.parse(mRes.text);
        if (!isPlainObject(manifest) || typeof manifest.packVersion !== 'string') {
          throw new Error('Malformed manifest.json');
        }

        state.badgeSchemaVersion = 1;
        const schemaMismatch = typeof manifest.schemaVersion === 'number' && manifest.schemaVersion > SUPPORTED_SCHEMA_VERSION;
        const engineTooOld = Boolean(manifest.minEngineVersion && compareSemver(builtinMeta.engineVersion, manifest.minEngineVersion) < 0);
        const remoteEngineVer = typeof manifest.engineVersion === 'string' ? manifest.engineVersion.trim() : '';
        const hasOptionalEngineUpdate = Boolean(
          !schemaMismatch &&
          !engineTooOld &&
          remoteEngineVer &&
          compareSemver(remoteEngineVer, builtinMeta.engineVersion) > 0
        );

        if (schemaMismatch || engineTooOld) {
          const engineUpdate = buildEngineUpdateFromManifest(manifest, true);
          state.availableEngineUpdate = engineUpdate;
          const consumedPack = manual && state.unreadPackUpdate ? { ...state.unreadPackUpdate } : null;
          if (consumedPack) state.unreadPackUpdate = null;
          state.lastCheckedAt = new Date().toISOString();
          saveStateSync();
          broadcastUpdateBadgeState();
          const res = {
            status: 'engine_upgrade_required',
            source: baseUrl,
            manifest,
            engineUpdate,
            packVersion: getActiveVersion(),
            ...(consumedPack ? { autoSyncedPack: consumedPack } : {})
          };
          if (!manual) {
            notifyEngineUpgradeBackground(manifest);
          }
          return finish(res);
        }

        const optionalEngineUpdate = hasOptionalEngineUpdate
          ? buildEngineUpdateFromManifest(manifest, false)
          : null;

        if (!isNewerPack(manifest, currentMeta)) {
          state.availableEngineUpdate = optionalEngineUpdate;
          if (mRes.etag) state.etag = mRes.etag;
          state.lastSource = baseUrl;
          state.lastCheckedAt = new Date().toISOString();
          const consumedPack = manual && state.unreadPackUpdate ? { ...state.unreadPackUpdate } : null;
          if (consumedPack) {
            state.unreadPackUpdate = null;
          }
          saveStateSync();
          broadcastUpdateBadgeState();
          let res;
          if (optionalEngineUpdate) {
            res = {
              status: 'engine_update_available',
              source: baseUrl,
              packVersion: getActiveVersion(),
              manifest,
              engineUpdate: optionalEngineUpdate,
              ...(consumedPack ? { autoSyncedPack: consumedPack } : {})
            };
          } else if (consumedPack) {
            res = {
              status: 'pack_auto_synced',
              source: baseUrl,
              packVersion: getActiveVersion(),
              manifest,
              autoSyncedPack: consumedPack
            };
          } else {
            res = { status: 'up_to_date', source: baseUrl, packVersion: getActiveVersion(), manifest };
          }
          return finish(res);
        }

        const expectedSha = String(manifest.sha256 || '').trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
          throw new Error('Missing or invalid sha256 in manifest');
        }

        const safePackFile = path.basename(String(manifest.packFile || 'dict-pack.json'));
        const packUrl = `${baseUrl}/${safePackFile}${cacheBust}`;
        const pRes = await fetchText(packUrl, {});
        if (pRes.status < 200 || pRes.status >= 300) {
          throw new Error(`HTTP ${pRes.status} for ${safePackFile}`);
        }

        const actualSha = crypto.createHash('sha256').update(pRes.text, 'utf8').digest('hex');
        if (actualSha !== expectedSha) {
          throw new Error(`SHA-256 mismatch (expected ${expectedSha.slice(0, 12)}, got ${actualSha.slice(0, 12)})`);
        }

        const parsedPack = JSON.parse(pRes.text);
        const valid = validatePackObject(parsedPack, { minDictCount, minAttrCount });
        if (!valid.ok) {
          throw new Error(`Invalid dict-pack: ${valid.reason}`);
        }
        if (parsedPack.minEngineVersion && compareSemver(builtinMeta.engineVersion, parsedPack.minEngineVersion) < 0) {
          throw new Error(`Pack requires engine >= ${parsedPack.minEngineVersion}`);
        }

        atomicWriteFileSync(packCachePath, pRes.text);
        setActivePack(parsedPack);
        state.availableEngineUpdate = optionalEngineUpdate;
        state.etag = mRes.etag || '';
        state.packVersion = parsedPack.packVersion;
        state.builtAt = parsedPack.builtAt || manifest.builtAt || '';
        state.lastSource = baseUrl;
        state.lastCheckedAt = new Date().toISOString();
        if (manual) {
          state.unreadPackUpdate = null;
        } else {
          state.unreadPackUpdate = {
            packVersion: parsedPack.packVersion,
            builtAt: state.builtAt,
            dictCount: valid.dictCount,
            attrCount: valid.attrCount,
            notes: typeof manifest.notes === 'string' ? manifest.notes.trim() : ''
          };
        }
        saveStateSync();

        broadcastActivePack();
        broadcastUpdateBadgeState();

        const res = {
          status: 'updated',
          source: baseUrl,
          packVersion: parsedPack.packVersion,
          dictCount: valid.dictCount,
          attrCount: valid.attrCount,
          manifest,
          ...(optionalEngineUpdate ? { engineUpdate: optionalEngineUpdate } : {})
        };
        return finish(res);
      } catch (err) {
        errors.push(`${baseUrl}: ${err && err.message ? err.message : String(err)}`);
      }
    }

    if (manual) {
      cleanupStaleUpdateState();
      const cachedEngine = state.availableEngineUpdate && isEngineUpdateStillActive(state.availableEngineUpdate)
        ? { ...state.availableEngineUpdate }
        : null;
      const consumedPack = state.unreadPackUpdate ? { ...state.unreadPackUpdate } : null;
      if (cachedEngine || consumedPack) {
        if (consumedPack) {
          state.unreadPackUpdate = null;
          saveStateSync();
          broadcastUpdateBadgeState();
        }
        const fallbackRes = cachedEngine
          ? {
              status: cachedEngine.required ? 'engine_upgrade_required' : 'engine_update_available',
              packVersion: getActiveVersion(),
              engineUpdate: cachedEngine,
              ...(consumedPack ? { autoSyncedPack: consumedPack } : {}),
              offlineCached: true,
              error: errors.join('; ')
            }
          : {
              status: 'pack_auto_synced',
              packVersion: getActiveVersion(),
              autoSyncedPack: consumedPack,
              offlineCached: true,
              error: errors.join('; ')
            };
        return finish(fallbackRes);
      }
    }

    return finish({
      status: 'error',
      packVersion: getActiveVersion(),
      error: errors.join('; ')
    });
  }

  function checkForUpdates(opts = {}) {
    const manual = Boolean(opts && opts.manual);
    const suppressDialog = Boolean(opts && opts.suppressDialog);
    if (upgradeInProgress) {
      const res = enrichUpdateResultForUi({ status: 'upgrading', version: upgradeInProgress.version, packVersion: getActiveVersion() });
      if (manual && !suppressDialog) {
        return showManualDialog(res).then(() => res);
      }
      return Promise.resolve(res);
    }
    if (inFlightCheck) {
      if (manual && !inFlightManual) {
        inFlightManual = true;
        return inFlightCheck.then((res) => {
          let dialogRes = res;
          if (state.unreadPackUpdate) {
            const consumed = { ...state.unreadPackUpdate };
            clearUnreadPackUpdate();
            if (dialogRes && dialogRes.status === 'up_to_date') {
              dialogRes = { ...dialogRes, status: 'pack_auto_synced', autoSyncedPack: consumed };
            } else if (dialogRes && (dialogRes.status === 'engine_update_available' || dialogRes.status === 'engine_upgrade_required')) {
              dialogRes = { ...dialogRes, autoSyncedPack: consumed };
            }
          }
          dialogRes = enrichUpdateResultForUi(dialogRes);
          if (suppressDialog) return dialogRes;
          return showManualDialog(dialogRes).then(() => dialogRes);
        }).finally(() => {
          inFlightManual = false;
        });
      }
      return inFlightCheck;
    }
    inFlightManual = manual;
    inFlightCheck = runCheckInternal(opts).finally(() => {
      inFlightCheck = null;
      inFlightManual = false;
    });
    return inFlightCheck;
  }

  function runBackgroundCycle() {
    return checkForUpdates({ manual: false })
      .then((res) => {
        if (
          res &&
          (res.status === 'engine_update_available' || res.status === 'engine_upgrade_required' || res.engineUpdate) &&
          res.engineUpdate &&
          !isEngineUpdateDismissed(res.engineUpdate)
        ) {
          return stageEngineUpdate(res.engineUpdate, { background: true }).catch(() => {});
        }
        return undefined;
      })
      .catch(() => {});
  }

  function startBackgroundSync() {
    loadCachedPackSync();
    consumePreviousUpgradeStatus();
    if (backgroundStarted || isOtaDisabled()) return;
    backgroundStarted = true;
    initialTimer = setTimeout(() => {
      initialTimer = null;
      runBackgroundCycle();
    }, initialDelayMs);
    if (initialTimer && typeof initialTimer.unref === 'function') initialTimer.unref();

    pollTimer = setInterval(() => {
      runBackgroundCycle();
    }, pollIntervalMs);
    if (pollTimer && typeof pollTimer.unref === 'function') pollTimer.unref();
  }

  function stopBackgroundSync() {
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    flushMtCacheSync();
    backgroundStarted = false;
  }

  return {
    SUPPORTED_SCHEMA_VERSION,
    builtinMeta,
    cacheDir,
    loadCachedPackSync,
    getActiveVersion,
    getApplyScript,
    getNativeContextDict,
    registerWebContents,
    applyCachedPackToWebContents,
    applyCachedPackToFrame,
    checkForUpdates,
    startBackgroundSync,
    stopBackgroundSync,
    flushMtCacheSync,
    isI18nEnabled,
    setI18nEnabled,
    toggleI18nEnabled,
    onLanguageChange,
    isAutoMtEnabled,
    setAutoMtEnabled,
    toggleAutoMtEnabled,
    onAutoMtChange,
    translateDynamicText,
    getUpdateBadgeState,
    onUpdateBadgeChange,
    dismissEngineUpdate,
    clearUnreadPackUpdate,
    getStagedEngineUpdate,
    stageEngineUpdate,
    installEngineUpdate,
    consumePreviousUpgradeStatus,
    getInitialStateScript,
    t
  };
}

let defaultController = null;
function getDefaultController() {
  if (!defaultController) {
    defaultController = createOtaController();
  }
  return defaultController;
}

module.exports = {
  SUPPORTED_SCHEMA_VERSION,
  DEFAULT_BASE_URLS,
  DEFAULT_MT_URL,
  compareSemver,
  isNewerPack,
  validatePackObject,
  normalizeMtText,
  isEligibleMtText,
  protectDynamicMtTerms,
  restoreDynamicMtTerms,
  parseGoogleGtxResponse,
  parseOpenAiMtResponse,
  computeCrc32,
  parseSha256File,
  resolvePortableAssetUrls,
  isSafeUpgradeUrl,
  extractZipSafely,
  createOtaController,
  getDefaultController,
  registerWebContents: (wc) => getDefaultController().registerWebContents(wc),
  applyCachedPackToWebContents: (wc) => getDefaultController().applyCachedPackToWebContents(wc),
  applyCachedPackToFrame: (frame) => getDefaultController().applyCachedPackToFrame(frame),
  getNativeContextDict: () => getDefaultController().getNativeContextDict(),
  checkForUpdates: (opts) => getDefaultController().checkForUpdates(opts),
  startBackgroundSync: () => getDefaultController().startBackgroundSync(),
  isI18nEnabled: () => getDefaultController().isI18nEnabled(),
  setI18nEnabled: (enabled) => getDefaultController().setI18nEnabled(enabled),
  toggleI18nEnabled: () => getDefaultController().toggleI18nEnabled(),
  onLanguageChange: (fn) => getDefaultController().onLanguageChange(fn),
  isAutoMtEnabled: () => getDefaultController().isAutoMtEnabled(),
  setAutoMtEnabled: (enabled) => getDefaultController().setAutoMtEnabled(enabled),
  toggleAutoMtEnabled: () => getDefaultController().toggleAutoMtEnabled(),
  onAutoMtChange: (fn) => getDefaultController().onAutoMtChange(fn),
  translateDynamicText: (text) => getDefaultController().translateDynamicText(text),
  getUpdateBadgeState: () => getDefaultController().getUpdateBadgeState(),
  onUpdateBadgeChange: (fn) => getDefaultController().onUpdateBadgeChange(fn),
  dismissEngineUpdate: (version) => getDefaultController().dismissEngineUpdate(version),
  clearUnreadPackUpdate: () => getDefaultController().clearUnreadPackUpdate(),
  getStagedEngineUpdate: (info) => getDefaultController().getStagedEngineUpdate(info),
  stageEngineUpdate: (info, opts) => getDefaultController().stageEngineUpdate(info, opts),
  installEngineUpdate: (info, opts) => getDefaultController().installEngineUpdate(info, opts),
  consumePreviousUpgradeStatus: () => getDefaultController().consumePreviousUpgradeStatus(),
  getInitialStateScript: () => getDefaultController().getInitialStateScript(),
  t: (zh, en) => getDefaultController().t(zh, en)
};
