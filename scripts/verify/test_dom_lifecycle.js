const vm = require('vm');
const assert = require('assert');
const { createMockDomEnv } = require('./mock_dom');

function runDomLifecycleVerification(i18nCode) {
  const { DomNode, DomElement, makeText } = createMockDomEnv();

  const html = new DomElement('HTML');
  html.isConnected = true;
  const body = new DomElement('BODY');
  html.appendChild(body);
  const rootDiv = new DomElement('DIV');
  rootDiv.id = 'root';
  body.appendChild(rootDiv);
  for (let i = 0; i < 35; i++) {
    rootDiv.appendChild(new DomElement('DIV'));
  }

  let observerCb = null;
  const observedTargets = [];
  const docListeners = {};
  let otaMenuClickedCount = 0;
  const dispatchedDocEvents = [];
  const sandbox = {
    console, setTimeout, clearTimeout,
    Node: DomNode,
    Element: DomElement,
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class {
      constructor(cb) { observerCb = cb; }
      observe(target) { observedTargets.push(target); }
    },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    window: {
      location: { protocol: 'app:' },
      history: {},
      addEventListener() {},
      antigravityI18nOta: {
        checkForUpdates: () => { otaMenuClickedCount++; return Promise.resolve({ status: 'up_to_date' }); },
        toggleLanguage: () => {
          const next = sandbox.window.__antigravitySetI18nEnabled(!sandbox.window.__antigravityIsI18nEnabled());
          return Promise.resolve({ enabled: next });
        }
      }
    },
    location: { protocol: 'app:' },
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: html,
      body,
      createElement: (tag) => new DomElement(String(tag).toUpperCase()),
      createTextNode: (val) => makeText(val),
      dispatchEvent: (ev) => { dispatchedDocEvents.push(ev); },
      querySelectorAll: () => [],
      addEventListener: (ev, fn) => { docListeners[ev] = fn; }
    }
  };
  sandbox.window.document = sandbox.document;
  vm.runInNewContext(i18nCode, sandbox);

  // 1. appendChild with DocumentFragment translates inserted nodes immediately
  const frag = new DomNode(11);
  const fragSpan = new DomElement('SPAN');
  const fragText = makeText('New Project');
  fragSpan.appendChild(fragText);
  frag.appendChild(fragSpan);
  rootDiv.appendChild(frag);
  assert.strictEqual(fragText.nodeValue, '新建项目');

  // 2. Element.prototype.append translates raw string argument immediately
  const strSpan = new DomElement('SPAN');
  rootDiv.appendChild(strSpan);
  strSpan.append('Settings');
  assert.strictEqual(strSpan.firstChild.nodeValue, '设置');

  // 3. attachShadow observes & translates shadowRoot contents
  const hostEl = new DomElement('DIV');
  rootDiv.appendChild(hostEl);
  const shadow = hostEl.attachShadow({ mode: 'open' });
  assert(observedTargets.includes(shadow), 'attachShadow must register MutationObserver on shadowRoot');
  const shadowSpan = new DomElement('SPAN');
  const shadowText = makeText('Add Resource');
  shadowSpan.appendChild(shadowText);
  shadow.appendChild(shadowSpan);
  assert.strictEqual(shadowText.nodeValue, '添加资源');

  // 4. MutationObserver characterData & attributes handling
  const mutText = makeText('Close downloads');
  const mutEl = new DomElement('BUTTON');
  mutEl.setAttribute('title', 'Copy Link');
  mutEl.appendChild(mutText);
  observerCb([
    { type: 'characterData', target: mutText },
    { type: 'attributes', attributeName: 'title', target: mutEl }
  ]);
  assert.strictEqual(mutText.nodeValue, '关闭下载');
  assert.strictEqual(mutEl.getAttribute('title'), '复制链接');

  // 5. Hot-path guard: aria-hidden removal / pointerenter / click / Enter on #root must NOT walk #root
  let rootWalks = 0;
  const origDesc = Object.getOwnPropertyDescriptor(DomNode.prototype, 'firstChild');
  Object.defineProperty(rootDiv, 'firstChild', {
    get() {
      rootWalks++;
      return origDesc.get.call(this);
    }
  });
  observerCb([{ type: 'attributes', attributeName: 'aria-hidden', target: rootDiv }]);
  docListeners.pointerenter({ target: rootDiv });
  docListeners.click({ target: rootDiv });
  docListeners.keydown({ key: 'Enter', target: rootDiv });
  assert.strictEqual(rootWalks, 0, 'Shell #root must not be traversed on aria-hidden removal, pointerenter, click, or Enter');

  // 6. data-state="open" on a popover still translates its subtree
  const pop = new DomElement('DIV');
  pop.setAttribute('data-state', 'open');
  const popText = makeText('Archived Only');
  pop.appendChild(popText);
  observerCb([{ type: 'attributes', attributeName: 'data-state', target: pop }]);
  assert.strictEqual(popText.nodeValue, '仅已归档');

  // 7. Sidebar volatile relative timestamp appends & live characterData updates translate seamlessly
  const timeSpan = new DomElement('SPAN');
  timeSpan.className = 'text-sm text-foreground opacity-60 min-w-4 shrink-0 text-right tabular-nums';
  timeSpan.setAttribute('data-screenshot-volatile', 'true');
  const timeText = makeText('47m');
  timeSpan.appendChild(timeText);
  rootDiv.appendChild(timeSpan);
  assert.strictEqual(timeText.nodeValue, '47 分钟前');
  timeText.nodeValue = '2mo';
  observerCb([{ type: 'characterData', target: timeText }]);
  assert.strictEqual(timeText.nodeValue, '2 个月前');

  // 8. Orchestrator model selector combined "Model + Effort" appends & characterData updates translate seamlessly
  const orchModelSpan = new DomElement('SPAN');
  orchModelSpan.setAttribute('data-testid', 'model-selector-orchestrator-model');
  const orchModelText = makeText('Gemini 4 Neon Extra High');
  orchModelSpan.appendChild(orchModelText);
  rootDiv.appendChild(orchModelSpan);
  assert.strictEqual(orchModelText.nodeValue, 'Gemini 4 Neon 超高');
  orchModelText.nodeValue = 'Claude Opus 5.5 High';
  observerCb([{ type: 'characterData', target: orchModelText }]);
  assert.strictEqual(orchModelText.nodeValue, 'Claude Opus 5.5 高');

  // 8b. Automation model selector trigger & dropdown options translate on mount and live selection change
  const autoTrigger = new DomElement('DIV');
  autoTrigger.setAttribute('data-testid', 'new-sidecar-model');
  autoTrigger.setAttribute('data-model', 'neon-high');
  const autoTriggerSpan = new DomElement('SPAN');
  const autoTriggerText = makeText('Gemini 4 Neon (High)');
  autoTriggerSpan.appendChild(autoTriggerText);
  autoTrigger.appendChild(autoTriggerSpan);
  rootDiv.appendChild(autoTrigger);
  assert.strictEqual(autoTriggerText.nodeValue, 'Gemini 4 Neon (高)');

  const autoOpt1 = new DomElement('DIV');
  autoOpt1.setAttribute('data-testid', 'sidecar-model-option');
  autoOpt1.setAttribute('data-model', 'neon-xhigh');
  const autoOpt1Text = makeText('Gemini 4 Neon (XHigh)');
  autoOpt1.appendChild(autoOpt1Text);
  const autoOpt2 = new DomElement('DIV');
  autoOpt2.setAttribute('data-testid', 'sidecar-model-option');
  autoOpt2.setAttribute('data-model', 'carbon-medium');
  const autoOpt2Text = makeText('Gemini 4 Carbon (Medium)');
  autoOpt2.appendChild(autoOpt2Text);
  body.appendChild(autoOpt1);
  body.appendChild(autoOpt2);
  assert.strictEqual(autoOpt1Text.nodeValue, 'Gemini 4 Neon (超高)');
  assert.strictEqual(autoOpt2Text.nodeValue, 'Gemini 4 Carbon (中)');

  autoTriggerText.nodeValue = 'Gemini 4 Argon (Medium)';
  observerCb([{ type: 'characterData', target: autoTriggerText }]);
  assert.strictEqual(autoTriggerText.nodeValue, 'Gemini 4 Argon (中)');

  // 8c. Automation custom schedule editor live mount & EN/ZH round-trip
  const liveSchedCustom = new DomElement('DIV');
  liveSchedCustom.setAttribute('data-testid', 'schedule-custom');
  const liveOnText = makeText('on');
  const liveUnitBtn = new DomElement('BUTTON');
  liveUnitBtn.setAttribute('data-testid', 'schedule-custom-unit');
  const liveUnitText = makeText('week');
  liveUnitBtn.appendChild(liveUnitText);
  const liveAtText = makeText('at');
  const liveTimeBtn = new DomElement('BUTTON');
  liveTimeBtn.setAttribute('data-testid', 'schedule-time');
  const liveTimeText = makeText('9:00 AM');
  liveTimeBtn.appendChild(liveTimeText);
  const liveTueBtn = new DomElement('BUTTON');
  liveTueBtn.setAttribute('aria-label', 'Tuesday');
  const liveTueText = makeText('T');
  liveTueBtn.appendChild(liveTueText);
  const liveThuBtn = new DomElement('BUTTON');
  liveThuBtn.setAttribute('aria-label', 'Thursday');
  const liveThuText = makeText('T');
  liveThuBtn.appendChild(liveThuText);
  liveSchedCustom.appendChild(liveOnText);
  liveSchedCustom.appendChild(liveUnitBtn);
  liveSchedCustom.appendChild(liveAtText);
  liveSchedCustom.appendChild(liveTimeBtn);
  liveSchedCustom.appendChild(liveTueBtn);
  liveSchedCustom.appendChild(liveThuBtn);
  rootDiv.appendChild(liveSchedCustom);
  assert.strictEqual(liveOnText.nodeValue, '星期');
  assert.strictEqual(liveUnitText.nodeValue, '周');
  assert.strictEqual(liveAtText.nodeValue, '时间');
  assert.strictEqual(liveTimeText.nodeValue, '上午 9:00');
  assert.strictEqual(liveTueBtn.getAttribute('aria-label'), '星期二');
  assert.strictEqual(liveTueText.nodeValue, '二');
  assert.strictEqual(liveThuBtn.getAttribute('aria-label'), '星期四');
  assert.strictEqual(liveThuText.nodeValue, '四');
  sandbox.window.__antigravitySetI18nEnabled(false);
  assert.strictEqual(liveOnText.nodeValue, 'on');
  assert.strictEqual(liveUnitText.nodeValue, 'week');
  assert.strictEqual(liveTimeText.nodeValue, '9:00 AM');
  assert.strictEqual(liveTueText.nodeValue, 'T');
  assert.strictEqual(liveThuText.nodeValue, 'T');
  sandbox.window.__antigravitySetI18nEnabled(true);
  assert.strictEqual(liveOnText.nodeValue, '星期');
  assert.strictEqual(liveUnitText.nodeValue, '周');
  assert.strictEqual(liveTimeText.nodeValue, '上午 9:00');
  assert.strictEqual(liveTueText.nodeValue, '二');
  assert.strictEqual(liveThuText.nodeValue, '四');

  // 9. Model selector compact-tooltip portal mount & live tooltip switch translate seamlessly
  const tipBox = new DomElement('DIV');
  tipBox.setAttribute('role', 'tooltip');
  tipBox.className = 'compact-tooltip surface-glass';
  const tipInner = new DomElement('DIV');
  tipInner.className = 'max-w-[200px]';
  const tipText = makeText('Sonnet 5.5 is now available on paid Pro and Ultra plans. Third-party model access will no longer be available on your current plan starting on November 30, 2026.');
  tipInner.appendChild(tipText);
  tipBox.appendChild(tipInner);
  body.appendChild(tipBox);
  assert.strictEqual(
    tipText.nodeValue,
    'Sonnet 5.5 现已面向付费 Pro 和 Ultra 套餐开放。自 2026年11月30日起，你当前的套餐将不再提供第三方模型访问权限。'
  );
  tipText.nodeValue = 'Gemini 4 Hydrogen is currently available to paid Pro and Ultra subscribers.';
  observerCb([{ type: 'characterData', target: tipText }]);
  assert.strictEqual(
    tipText.nodeValue,
    'Gemini 4 Hydrogen 目前仅面向付费 Pro 和 Ultra 订阅用户开放。'
  );
  tipText.nodeValue = 'The original Gemini 4 model for advanced workflows. Leaving on Nov 30.';
  observerCb([{ type: 'characterData', target: tipText }]);
  assert.strictEqual(
    tipText.nodeValue,
    '原版 Gemini 4 模型，适用于高级工作流。将于 11月30日下线。'
  );
  tipText.nodeValue = 'Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.';
  observerCb([{ type: 'characterData', target: tipText }]);
  assert.strictEqual(
    tipText.nodeValue,
    '请使用 Hydrogen 以获得更高质量与更低配额消耗。将于 11月30日下线。'
  );

  // 10. Live OTA hot-reload (__antigravityApplyOtaPack): adds/overrides dict, applies declarative rules, ignores bad regexes, idempotent per version
  const otaSpan = new DomElement('SPAN');
  otaSpan.setAttribute('title', 'Brand New OTA Tooltip');
  const otaText = makeText('Brand New Server Label');
  otaSpan.appendChild(otaText);
  const otaRuleSpan = new DomElement('SPAN');
  const otaRuleText = makeText('Gemini 5 Ultra will launch on Dec 25.');
  otaRuleSpan.appendChild(otaRuleText);
  const otaPreserveSpan = new DomElement('SPAN');
  const otaPreserveText = makeText('CustomBrandX');
  otaPreserveSpan.appendChild(otaPreserveText);
  rootDiv.appendChild(otaSpan);
  rootDiv.appendChild(otaRuleSpan);
  rootDiv.appendChild(otaPreserveSpan);
  assert.strictEqual(otaText.nodeValue, 'Brand New Server Label');
  assert.strictEqual(otaSpan.getAttribute('title'), 'Brand New OTA Tooltip');
  assert.strictEqual(otaRuleText.nodeValue, 'Gemini 5 Ultra will launch on Dec 25.');

  const otaPack = {
    schemaVersion: 1,
    packVersion: '2099.01.01.000001',
    builtAt: '2099-01-01T00:00:01.000Z',
    dictionary: {
      'Brand New Server Label': '全新服务端标签',
      'Settings': '系统设置（热更测试）',
      'CustomBrandX': '不应翻译的品牌',
      'New Project': '新建项目',
      'Add Resource': '添加资源',
      'Check for Updates': '检查更新'
    },
    attrDict: {
      'Brand New OTA Tooltip': '全新热更提示'
    },
    preserveList: ['Antigravity', 'CustomBrandX'],
    rules: [
      {
        id: 'ota-launch-test',
        pattern: '^(.+?)\\s+will\\s+launch\\s+on\\s+(.+?)\\.$',
        flags: 'i',
        replace: '$1 将于 $2 发布。',
        requireAscii: true
      },
      { id: 'bad-regex', pattern: '[invalid(', flags: 'i', replace: 'x' },
      { id: 'unsafe-flag', pattern: '^foo$', flags: 'g', replace: 'bar' }
    ]
  };
  assert.strictEqual(sandbox.window.__antigravityApplyOtaPack(otaPack), true);
  assert.strictEqual(otaText.nodeValue, '全新服务端标签');
  assert.strictEqual(otaSpan.getAttribute('title'), '全新热更提示');
  assert.strictEqual(otaRuleText.nodeValue, 'Gemini 5 Ultra 将于 Dec 25 发布。');
  assert.strictEqual(otaPreserveText.nodeValue, 'CustomBrandX');
  assert.strictEqual(sandbox.window.__antigravityTranslateString('Settings'), '系统设置（热更测试）');
  assert.strictEqual(sandbox.window.__antigravityTranslateString('foo'), 'foo');
  assert.strictEqual(sandbox.window.__antigravityApplyOtaPack(otaPack), false, 'Re-applying same OTA packVersion must be idempotent no-op');

  // 11. Windows custom title-menu-bar ("Antigravity" dropdown) injects "检查汉化更新" right below "检查更新" (no redundant toggle item)
  const titleBar = new DomElement('DIV');
  titleBar.setAttribute('data-testid', 'title-menu-bar');
  const menuWrap = new DomElement('DIV');
  titleBar.appendChild(menuWrap);
  rootDiv.appendChild(titleBar);

  const popup = new DomElement('DIV');
  popup.setAttribute('data-browser-occluder', 'true');
  const verDiv = new DomElement('DIV');
  const verBtn = new DomElement('BUTTON');
  verBtn.setAttribute('data-testid', 'title-menu-bar-option');
  const verSpan = new DomElement('SPAN');
  verSpan.appendChild(makeText('Version 2.34.0'));
  verBtn.appendChild(verSpan);
  verDiv.appendChild(verBtn);
  const updDiv = new DomElement('DIV');
  const updBtn = new DomElement('BUTTON');
  updBtn.setAttribute('data-testid', 'title-menu-bar-option');
  updBtn.className = 'w-full px-3 py-1.5 hover:bg-secondary';
  const updSpan = new DomElement('SPAN');
  updSpan.appendChild(makeText('Check for Updates'));
  updBtn.appendChild(updSpan);
  updDiv.appendChild(updBtn);
  popup.appendChild(verDiv);
  popup.appendChild(updDiv);
  menuWrap.appendChild(popup);

  const injectedBtns = popup.querySelectorAll('[data-antigravity-i18n-ota-item="true"]');
  assert.strictEqual(injectedBtns.length, 1, 'Windows Antigravity title menu must inject exactly one 检查汉化更新 item');
  assert.strictEqual(injectedBtns[0].textContent, '检查汉化更新');
  assert.strictEqual(injectedBtns[0].className, updBtn.className);
  const injectedToggleBtns = popup.querySelectorAll('[data-antigravity-i18n-toggle-item="true"]');
  assert.strictEqual(injectedToggleBtns.length, 0, 'Windows Antigravity title menu must not inject redundant toggle item when top [中 | EN] pill exists');
  assert.strictEqual(popup.children.length, 3);
  const titleBarToggleBtns = titleBar.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
  assert.strictEqual(titleBarToggleBtns.length, 1, 'Top title bar must inject permanent [中 | EN] toggle pill');
  const titleToggleStyles = html.querySelectorAll('[data-antigravity-i18n-titlebar-style="true"]');
  assert.strictEqual(titleToggleStyles.length, 1, 'Top title bar toggle must inject shared stylesheet once');
  const toggleCss = titleToggleStyles[0].textContent;
  assert(
    toggleCss.includes('var(--primary') &&
    toggleCss.includes('var(--primary-foreground') &&
    toggleCss.includes('var(--background') &&
    toggleCss.includes('var(--onyx-raised') &&
    toggleCss.includes('var(--card-border') &&
    toggleCss.includes('var(--border') &&
    toggleCss.includes('height:24px') &&
    toggleCss.includes('border-radius:8px') &&
    toggleCss.includes('border-radius:6px') &&
    toggleCss.includes('cursor:pointer') &&
    !toggleCss.includes('cursor:grab') &&
    toggleCss.includes('appearance:none') &&
    toggleCss.includes('box-shadow:none') &&
    toggleCss.includes('cubic-bezier(0.34,1.56,0.64,1)') &&
    toggleCss.includes('ag-i18n-jelly-zh') &&
    toggleCss.includes('ag-i18n-jelly-en'),
    'Toggle stylesheet must sync with Settings accent CSS vars, native rounded-lg/md geometry, pointer cursor, CSS resets, and spring/jelly animations'
  );
  const titleToggleBtn = titleBarToggleBtns[0];
  assert.strictEqual(titleToggleBtn.getAttribute('role'), null, 'Titlebar toggle must not use role="switch" to avoid colliding with Antigravity light-theme [role="switch"] CSS');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'zh');
  assert.strictEqual(titleToggleBtn.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(titleToggleBtn.getAttribute('data-bounce'), null, 'Initial render must not trigger bounce animation');
  assert.strictEqual(titleToggleBtn.getAttribute('title'), '当前：简体中文（点击或拖动切换为英文原文）');
  const thumbPill = titleToggleBtn.querySelector('[data-antigravity-i18n-pill-thumb="true"]');
  const thumbFillPill = titleToggleBtn.querySelector('[data-antigravity-i18n-pill-thumb-fill="true"]');
  assert(thumbPill && thumbFillPill, 'Title bar toggle must include sliding capsule thumb and inner fill');
  const zhPill = titleToggleBtn.querySelector('[data-antigravity-i18n-pill-zh="true"]');
  const enPill = titleToggleBtn.querySelector('[data-antigravity-i18n-pill-en="true"]');
  assert.strictEqual(zhPill.textContent, '中');
  assert.strictEqual(enPill.textContent, 'EN');
  assert.strictEqual(zhPill.getAttribute('data-active'), 'true');
  assert.strictEqual(enPill.getAttribute('data-active'), 'false');

  // Click dispatches Escape to close React menu & triggers IPC checkForUpdates
  injectedBtns[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(otaMenuClickedCount, 1);
  assert.strictEqual(dispatchedDocEvents.some((e) => e.key === 'Escape'), true);

  // 12. Clicking top title-bar [中 | EN] pill restores original English nodes/attrs losslessly & skips new mutations while disabled
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), true);
  titleToggleBtn._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), false);
  assert.strictEqual(fragText.nodeValue, 'New Project');
  assert.strictEqual(strSpan.firstChild.nodeValue, 'Settings');
  assert.strictEqual(shadowText.nodeValue, 'Add Resource');
  assert.strictEqual(timeText.nodeValue, '2mo');
  assert.strictEqual(orchModelText.nodeValue, 'Claude Opus 5.5 High');
  assert.strictEqual(tipText.nodeValue, 'Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.');
  assert.strictEqual(otaText.nodeValue, 'Brand New Server Label');
  assert.strictEqual(otaSpan.getAttribute('title'), 'Brand New OTA Tooltip');
  assert.strictEqual(verSpan.firstChild.nodeValue, 'Version 2.34.0');
  assert.strictEqual(updSpan.firstChild.nodeValue, 'Check for Updates');
  assert.strictEqual(injectedBtns[0].textContent, 'Check i18n Updates');
  assert.strictEqual(titleToggleBtn.getAttribute('title'), 'Current: English (Click or drag to switch to 简体中文)');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'en');
  assert.strictEqual(titleToggleBtn.getAttribute('data-bounce'), 'en');
  assert.strictEqual(titleToggleBtn.getAttribute('aria-pressed'), 'false');
  assert.strictEqual(enPill.getAttribute('data-active'), 'true');
  assert.strictEqual(zhPill.getAttribute('data-active'), 'false');
  assert.strictEqual(zhPill.textContent, '中');
  assert.strictEqual(enPill.textContent, 'EN');

  const whileEnglishSpan = new DomElement('SPAN');
  const whileEnglishText = makeText('Add Resource');
  whileEnglishSpan.appendChild(whileEnglishText);
  rootDiv.appendChild(whileEnglishSpan);
  assert.strictEqual(whileEnglishText.nodeValue, 'Add Resource', 'New nodes added in English mode must remain English');

  // Click top title-bar [中 | EN] pill again to switch back to Simplified Chinese
  titleToggleBtn._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), true);
  assert.strictEqual(fragText.nodeValue, '新建项目');
  assert.strictEqual(strSpan.firstChild.nodeValue, '系统设置（热更测试）');
  assert.strictEqual(shadowText.nodeValue, '添加资源');
  assert.strictEqual(timeText.nodeValue, '2 个月前');
  assert.strictEqual(orchModelText.nodeValue, 'Claude Opus 5.5 高');
  assert.strictEqual(otaText.nodeValue, '全新服务端标签');
  assert.strictEqual(otaSpan.getAttribute('title'), '全新热更提示');
  assert.strictEqual(whileEnglishText.nodeValue, '添加资源');
  assert.strictEqual(updSpan.firstChild.nodeValue, '检查更新');
  assert.strictEqual(injectedBtns[0].textContent, '检查汉化更新');
  assert.strictEqual(titleToggleBtn.getAttribute('title'), '当前：简体中文（点击或拖动切换为英文原文）');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'zh');
  assert.strictEqual(titleToggleBtn.getAttribute('data-bounce'), 'zh');
  assert.strictEqual(titleToggleBtn.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(zhPill.getAttribute('data-active'), 'true');
  assert.strictEqual(enPill.getAttribute('data-active'), 'false');

  // 12b. Pointer drag interaction on title-bar toggle (drag past midpoint toggles & suppresses trailing click; short drag snaps back)
  titleToggleBtn.getBoundingClientRect = () => ({ width: 58 });
  thumbPill.style = {};
  const emitPtr = (type, clientX, pointerId = 1) => {
    for (const fn of (titleToggleBtn._listeners[type] || [])) {
      fn({ type, button: 0, pointerId, clientX, stopPropagation() {} });
    }
  };
  // Drag right past midpoint: 中 -> EN
  emitPtr('pointerdown', 10);
  emitPtr('pointermove', 30);
  assert.strictEqual(titleToggleBtn.getAttribute('data-dragging'), 'true');
  assert.strictEqual(titleToggleBtn.getAttribute('data-drag-target'), 'en');
  assert(thumbPill.style.transform && thumbPill.style.transform.includes('translate3d('));
  emitPtr('pointerup', 30);
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), false, 'Dragging past midpoint right must switch to English');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'en');
  assert.strictEqual(titleToggleBtn.getAttribute('data-dragging'), null);
  assert.strictEqual(titleToggleBtn.getAttribute('data-drag-target'), null);
  assert.strictEqual(thumbPill.style.transform, '');
  // Trailing synthetic click right after drag must be suppressed (must stay in English)
  titleToggleBtn._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), false, 'Trailing click after drag must not double-toggle');

  // Short drag left (< midpoint) snaps back and keeps English
  emitPtr('pointerdown', 30);
  emitPtr('pointermove', 24);
  emitPtr('pointerup', 24);
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), false, 'Short drag not crossing midpoint must snap back without toggling');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'en');
  assert.strictEqual(thumbPill.style.transform, '');

  // Drag left past midpoint: EN -> 中
  emitPtr('pointerdown', 30);
  emitPtr('pointermove', 10);
  assert.strictEqual(titleToggleBtn.getAttribute('data-drag-target'), 'zh');
  emitPtr('pointerup', 10);
  assert.strictEqual(sandbox.window.__antigravityIsI18nEnabled(), true, 'Dragging past midpoint left must switch back to Simplified Chinese');
  assert.strictEqual(titleToggleBtn.getAttribute('data-lang'), 'zh');
  assert.strictEqual(thumbPill.style.transform, '');

  // 13. Startup in persisted English mode (__ANTIGRAVITY_I18N_INITIAL_ENABLED__ = false) keeps UI English while injecting clickable [中 | EN] pill
  const { DomNode: DomNodeEn, DomElement: DomElementEn, makeText: makeTextEn } = createMockDomEnv();
  const htmlEn = new DomElementEn('HTML');
  htmlEn.isConnected = true;
  const bodyEn = new DomElementEn('BODY');
  htmlEn.appendChild(bodyEn);
  const rootEn = new DomElementEn('DIV');
  rootEn.id = 'root';
  bodyEn.appendChild(rootEn);
  const sandboxEn = {
    console, setTimeout, clearTimeout,
    Node: DomNodeEn,
    Element: DomElementEn,
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    window: {
      __ANTIGRAVITY_I18N_INITIAL_ENABLED__: false,
      location: { protocol: 'app:' },
      history: {},
      addEventListener() {},
      antigravityI18nOta: {
        checkForUpdates: () => Promise.resolve({ status: 'up_to_date' }),
        toggleLanguage: () => {
          const next = sandboxEn.window.__antigravitySetI18nEnabled(!sandboxEn.window.__antigravityIsI18nEnabled());
          return Promise.resolve({ enabled: next });
        }
      }
    },
    location: { protocol: 'app:' },
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: htmlEn,
      body: bodyEn,
      createElement: (tag) => new DomElementEn(String(tag).toUpperCase()),
      createTextNode: (val) => makeTextEn(val),
      dispatchEvent: () => {},
      querySelectorAll: () => [],
      addEventListener: () => {}
    }
  };
  sandboxEn.window.document = sandboxEn.document;
  vm.runInNewContext(i18nCode, sandboxEn);
  assert.strictEqual(sandboxEn.window.__antigravityIsI18nEnabled(), false);
  const headerWrapEn = new DomElementEn('DIV');
  const barEn = new DomElementEn('DIV');
  barEn.setAttribute('data-testid', 'title-menu-bar');
  const labelSpanEn = new DomElementEn('SPAN');
  const labelTextEn = makeTextEn('Settings');
  labelSpanEn.appendChild(labelTextEn);
  headerWrapEn.appendChild(barEn);
  headerWrapEn.appendChild(labelSpanEn);
  rootEn.appendChild(headerWrapEn);
  assert.strictEqual(labelTextEn.nodeValue, 'Settings', 'Persisted English startup must keep UI in English');
  const enBarToggles = barEn.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
  assert.strictEqual(enBarToggles.length, 1, 'Title bar toggle pill must still be injected when starting in English mode');
  assert.strictEqual(enBarToggles[0].getAttribute('data-lang'), 'en');
  assert.strictEqual(enBarToggles[0].querySelector('[data-antigravity-i18n-pill-en="true"]').getAttribute('data-active'), 'true');
  enBarToggles[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(sandboxEn.window.__antigravityIsI18nEnabled(), true);
  assert.strictEqual(labelTextEn.nodeValue, '设置', 'Clicking [中 | EN] from English startup must translate UI immediately');

  // 14. v2.37.0 windows-titlebar-redesign (app-logo-menu-trigger + Base UI portal app-logo-menu)
  const buildRedesignSandbox = (initialEnabled) => {
    const { DomNode: DN, DomElement: DE, makeText: MT } = createMockDomEnv();
    const hEl = new DE('HTML');
    hEl.isConnected = true;
    const bEl = new DE('BODY');
    hEl.appendChild(bEl);
    const rEl = new DE('DIV');
    rEl.id = 'root';
    bEl.appendChild(rEl);
    let otaCalls = 0;
    const escEvents = [];
    const sb = {
      console, setTimeout, clearTimeout,
      Node: DN,
      Element: DE,
      KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
      NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
      MutationObserver: class { observe() {} },
      requestAnimationFrame: (cb) => { cb(); return 1; },
      window: {
        ...(typeof initialEnabled === 'boolean' ? { __ANTIGRAVITY_I18N_INITIAL_ENABLED__: initialEnabled } : {}),
        location: { protocol: 'app:' },
        history: {},
        addEventListener() {},
        antigravityI18nOta: {
          checkForUpdates: () => { otaCalls++; return Promise.resolve({ status: 'up_to_date' }); },
          toggleLanguage: () => {
            const next = sb.window.__antigravitySetI18nEnabled(!sb.window.__antigravityIsI18nEnabled());
            return Promise.resolve({ enabled: next });
          }
        }
      },
      location: { protocol: 'app:' },
      document: {
        readyState: 'complete',
        title: 'Antigravity',
        documentElement: hEl,
        body: bEl,
        createElement: (tag) => new DE(String(tag).toUpperCase()),
        createTextNode: (val) => MT(val),
        dispatchEvent: (ev) => { escEvents.push(ev); },
        querySelectorAll: (sel) => hEl.querySelectorAll(sel),
        addEventListener: () => {}
      }
    };
    sb.window.document = sb.document;
    vm.runInNewContext(i18nCode, sb);
    return { sb, hEl, bEl, rEl, DE, MT, getOtaCalls: () => otaCalls, escEvents };
  };

  const rZh = buildRedesignSandbox();
  const maHost = new rZh.DE('DIV');
  maHost.className = 'absolute left-0 top-0 flex items-center shrink-0 z-50';
  const logoWrap = new rZh.DE('DIV');
  logoWrap.className = 'flex items-center pl-2';
  const logoTrigger = new rZh.DE('BUTTON');
  logoTrigger.setAttribute('data-testid', 'app-logo-menu-trigger');
  logoTrigger.setAttribute('aria-label', 'Application Menu');
  logoWrap.appendChild(logoTrigger);
  const navCluster = new rZh.DE('DIV');
  navCluster.className = 'flex items-center gap-1';
  const searchBtn = new rZh.DE('BUTTON');
  searchBtn.setAttribute('data-testid', 'sidebar-search-button');
  navCluster.appendChild(searchBtn);
  maHost.appendChild(logoWrap);
  maHost.appendChild(navCluster);
  rZh.rEl.appendChild(maHost);

  const redesignToggles = maHost.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
  assert.strictEqual(redesignToggles.length, 1, 'v2.37.0 header ma container must inject [中 | EN] toggle pill');
  assert.strictEqual(maHost.children.length, 3, 'Toggle wrap must be appended after navCluster inside maHost');
  assert.strictEqual(redesignToggles[0].getAttribute('data-lang'), 'zh');
  assert.strictEqual(rZh.hEl.querySelectorAll('[data-antigravity-i18n-titlebar-style="true"]').length, 1);

  const basePortal = new rZh.DE('DIV');
  basePortal.setAttribute('data-base-ui-portal', 'true');
  const logoMenu = new rZh.DE('DIV');
  logoMenu.setAttribute('data-testid', 'app-logo-menu');
  logoMenu.setAttribute('role', 'menu');
  const menuGroup = new rZh.DE('DIV');
  menuGroup.setAttribute('role', 'group');
  const verPres = new rZh.DE('DIV');
  verPres.setAttribute('role', 'presentation');
  const verPresText = rZh.MT('Version 2.37.0');
  verPres.appendChild(verPresText);
  const checkItem = new rZh.DE('DIV');
  checkItem.setAttribute('role', 'menuitem');
  checkItem.className = 'agy-overlay-item group w-full pr-2 pl-2 cursor-pointer data-[highlighted]:bg-secondary data-[highlighted]:text-foreground';
  const checkItemText = rZh.MT('Check for Updates');
  checkItem.appendChild(checkItemText);
  menuGroup.appendChild(verPres);
  menuGroup.appendChild(checkItem);
  logoMenu.appendChild(menuGroup);
  basePortal.appendChild(logoMenu);
  rZh.bEl.appendChild(basePortal);

  assert.strictEqual(verPresText.nodeValue, '版本 2.37.0');
  assert.strictEqual(checkItemText.nodeValue, '检查更新');
  const injectedLogoOta = logoMenu.querySelectorAll('[data-antigravity-i18n-ota-item="true"]');
  assert.strictEqual(injectedLogoOta.length, 1, 'app-logo-menu must inject exactly one 检查汉化更新 menuitem');
  const otaMenuItem = injectedLogoOta[0];
  assert.strictEqual(otaMenuItem.getAttribute('role'), 'menuitem');
  assert.strictEqual(otaMenuItem.textContent, '检查汉化更新');
  assert.strictEqual(menuGroup.children.length, 3);
  assert.strictEqual(menuGroup.children[2], otaMenuItem);

  otaMenuItem._listeners.pointerenter[0]({});
  assert.strictEqual(otaMenuItem.getAttribute('data-highlighted'), '');
  otaMenuItem._listeners.pointerleave[0]({});
  assert.strictEqual(otaMenuItem.getAttribute('data-highlighted'), null);

  otaMenuItem._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(rZh.getOtaCalls(), 1);
  assert.strictEqual(rZh.escEvents.some((e) => e.key === 'Escape'), true);

  let enterPrevented = false;
  otaMenuItem._listeners.keydown[0]({ key: 'Enter', preventDefault() { enterPrevented = true; }, stopPropagation() {} });
  assert.strictEqual(enterPrevented, true);
  assert.strictEqual(rZh.getOtaCalls(), 2);

  redesignToggles[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(rZh.sb.window.__antigravityIsI18nEnabled(), false);
  assert.strictEqual(verPresText.nodeValue, 'Version 2.37.0');
  assert.strictEqual(checkItemText.nodeValue, 'Check for Updates');
  assert.strictEqual(otaMenuItem.textContent, 'Check i18n Updates');

  redesignToggles[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(rZh.sb.window.__antigravityIsI18nEnabled(), true);
  assert.strictEqual(verPresText.nodeValue, '版本 2.37.0');
  assert.strictEqual(checkItemText.nodeValue, '检查更新');
  assert.strictEqual(otaMenuItem.textContent, '检查汉化更新');

  // Persisted English startup with v2.37.0 redesign header & app-logo-menu
  const rEn = buildRedesignSandbox(false);
  const maHostEn = new rEn.DE('DIV');
  maHostEn.className = 'absolute left-0 top-0 flex items-center shrink-0 z-50';
  const logoWrapEn = new rEn.DE('DIV');
  const logoTriggerEn = new rEn.DE('BUTTON');
  logoTriggerEn.setAttribute('data-testid', 'app-logo-menu-trigger');
  logoWrapEn.appendChild(logoTriggerEn);
  const navEn = new rEn.DE('DIV');
  maHostEn.appendChild(logoWrapEn);
  maHostEn.appendChild(navEn);
  rEn.rEl.appendChild(maHostEn);
  const enRedesignToggles = maHostEn.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
  assert.strictEqual(enRedesignToggles.length, 1, 'v2.37.0 English startup must still inject [中 | EN] toggle');
  assert.strictEqual(enRedesignToggles[0].getAttribute('data-lang'), 'en');

  const basePortalEn = new rEn.DE('DIV');
  basePortalEn.setAttribute('data-base-ui-portal', 'true');
  const logoMenuEn = new rEn.DE('DIV');
  logoMenuEn.setAttribute('data-testid', 'app-logo-menu');
  logoMenuEn.setAttribute('role', 'menu');
  const menuGroupEn = new rEn.DE('DIV');
  menuGroupEn.setAttribute('role', 'group');
  const checkItemEn = new rEn.DE('DIV');
  checkItemEn.setAttribute('role', 'menuitem');
  checkItemEn.appendChild(rEn.MT('Check for Updates'));
  menuGroupEn.appendChild(checkItemEn);
  logoMenuEn.appendChild(menuGroupEn);
  basePortalEn.appendChild(logoMenuEn);
  rEn.bEl.appendChild(basePortalEn);
  const enLogoOta = logoMenuEn.querySelectorAll('[data-antigravity-i18n-ota-item="true"]');
  assert.strictEqual(enLogoOta.length, 1, 'v2.37.0 English startup must inject Check i18n Updates into app-logo-menu');
  assert.strictEqual(enLogoOta[0].textContent, 'Check i18n Updates');

  // 15. Update reminder badge dots on top-left Antigravity logo trigger + right end of 检查汉化更新 (theme accent var(--primary), live sync, EN/ZH tooltip, remote isolation)
  const logoBadgeCss = rZh.hEl.querySelector('[data-antigravity-i18n-titlebar-style="true"]').textContent;
  assert(
    logoBadgeCss.includes('[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]::after') &&
    logoBadgeCss.includes('[data-antigravity-i18n-ota-item="true"][data-antigravity-i18n-update-badge="true"] [data-antigravity-i18n-update-dot="true"]') &&
    logoBadgeCss.includes('background:var(--primary,var(--accent,#2F71E3))') &&
    logoBadgeCss.includes('margin-left:auto'),
    'Update reminder CSS must render accent-colored dots on both app-logo-menu-trigger and right end of 检查汉化更新 using var(--primary)'
  );
  assert.strictEqual(logoTrigger.getAttribute('data-antigravity-i18n-update-badge'), null);
  assert.strictEqual(otaMenuItem.getAttribute('data-antigravity-i18n-update-badge'), null);
  const otaDot = otaMenuItem.querySelector('[data-antigravity-i18n-update-dot="true"]');
  assert(otaDot, '检查汉化更新 item must include update dot span');
  assert.strictEqual(otaMenuItem.textContent, '检查汉化更新', 'Update dot span must not alter menu item textContent');

  // Live broadcast: background silent pack sync lights both dots with Chinese tooltip
  rZh.sb.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'pack',
    engineUpdate: null,
    packUpdate: { packVersion: '2026.12.18.120000', dictCount: 5713, attrCount: 585, notes: 'test' }
  });
  assert.strictEqual(logoTrigger.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert.strictEqual(otaMenuItem.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert(otaMenuItem.getAttribute('title').includes('2026.12.18.120000'));

  // Live broadcast: newer engine version updates tooltip & survives ZH <-> EN toggle
  rZh.sb.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'engine',
    engineUpdate: { engineVersion: '1.1.0', minEngineVersion: '0.3.0', required: false, releaseUrl: 'https://example.com', notes: '' },
    packUpdate: null
  });
  assert.strictEqual(logoTrigger.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert.strictEqual(otaMenuItem.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert(otaMenuItem.getAttribute('title').includes('1.1.0'));

  redesignToggles[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(rZh.sb.window.__antigravityIsI18nEnabled(), false);
  assert.strictEqual(logoTrigger.getAttribute('data-antigravity-i18n-update-badge'), 'true', 'Switching to English must keep update badge lit');
  assert.strictEqual(otaMenuItem.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert(otaMenuItem.getAttribute('title').includes('New i18n patch v1.1.0'), 'English mode must show English badge tooltip');

  // Clearing update badge removes attributes & tooltip immediately from both trigger and menu item
  rZh.sb.window.__antigravitySetUpdateBadgeState({ hasUpdate: false, kind: '', engineUpdate: null, packUpdate: null });
  assert.strictEqual(logoTrigger.getAttribute('data-antigravity-i18n-update-badge'), null);
  assert.strictEqual(otaMenuItem.getAttribute('data-antigravity-i18n-update-badge'), null);
  assert.strictEqual(otaMenuItem.getAttribute('title'), null);

  // Installing state shows localized downloading text & tooltip on menu item, then restores cleanly
  rZh.sb.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'engine',
    engineUpdate: { engineVersion: '1.1.0', minEngineVersion: '0.3.0', required: false, releaseUrl: '', notes: '' },
    packUpdate: null,
    installingVersion: '1.1.0'
  });
  assert.strictEqual(otaMenuItem.textContent, 'Updating i18n Patch...');
  assert(otaMenuItem.getAttribute('title').includes('1.1.0'));
  redesignToggles[0]._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(rZh.sb.window.__antigravityIsI18nEnabled(), true);
  assert.strictEqual(otaMenuItem.textContent, '正在更新汉化补丁…');
  rZh.sb.window.__antigravitySetUpdateBadgeState({ hasUpdate: false, kind: '', engineUpdate: null, packUpdate: null, installingVersion: '' });
  assert.strictEqual(otaMenuItem.textContent, '检查汉化更新');

  // Classic title-menu-bar first item & popup also sync update badge cleanly
  const classicFirstItem = new DomElement('BUTTON');
  classicFirstItem.setAttribute('data-testid', 'title-menu-bar-item');
  classicFirstItem.appendChild(makeText('Antigravity'));
  titleBar.insertBefore(classicFirstItem, titleBar.firstChild);
  sandbox.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'engine',
    engineUpdate: { engineVersion: '1.1.0', minEngineVersion: '0.3.0', required: false, releaseUrl: '', notes: '' },
    packUpdate: null
  });
  assert.strictEqual(classicFirstItem.getAttribute('data-antigravity-i18n-update-badge'), 'true');
  assert.strictEqual(injectedBtns[0].getAttribute('data-antigravity-i18n-update-badge'), 'true');
  sandbox.window.__antigravitySetUpdateBadgeState({ hasUpdate: false, kind: '', engineUpdate: null, packUpdate: null });
  assert.strictEqual(classicFirstItem.getAttribute('data-antigravity-i18n-update-badge'), null);
  assert.strictEqual(injectedBtns[0].getAttribute('data-antigravity-i18n-update-badge'), null);

  // 16. Plugin Detail Modal (#plugin-detail-tabpanel without data-testid="plugin-detail") Overview Markdown + inline templates + EN/ZH toggle + negative guards
  const pluginModal = new DomElement('DIV');
  pluginModal.setAttribute('role', 'dialog');
  const tabPanel = new DomElement('DIV');
  tabPanel.setAttribute('id', 'plugin-detail-tabpanel');
  tabPanel.setAttribute('role', 'tabpanel');
  const mdSection = new DomElement('SECTION');
  const pluginMdRoot = new DomElement('DIV');
  pluginMdRoot.setAttribute('data-markdown-root', '');
  mdSection.appendChild(pluginMdRoot);
  tabPanel.appendChild(mdSection);
  pluginModal.appendChild(tabPanel);
  rootDiv.appendChild(pluginModal);

  assert.strictEqual(
    sandbox.window.__antigravityApplyOtaPack({
      schemaVersion: 1,
      packVersion: '2026.12.20.090001',
      builtAt: '2026-12-20T09:00:01.000Z',
      dictionary: {
        'Plugin overview plain summary.': '插件概览纯文本简介。',
        'Configure {{c0}} with key {{c1}}.': '在 {{c0}} 中配置键 {{c1}}。',
        'See the official {{0}}Developer Guide{{/0}} for details.': '详情请参阅官方{{0}}开发者指南{{/0}}。',
        '{{0}}styling-guide{{/0}}: Style components safely.': '{{0}}styling-guide{{/0}}：安全地编写组件样式。',
        'Bold overview callout.': '粗体概览提示。'
      },
      attrDict: {},
      preserveList: ['Antigravity'],
      rules: []
    }),
    true
  );

  // 16a. Plain paragraph inside modal overview markdown
  const pPlain = new DomElement('P');
  const tPlain = makeText('Plugin overview plain summary.');
  pPlain.appendChild(tPlain);
  pluginMdRoot.appendChild(pPlain);
  assert.strictEqual(tPlain.nodeValue, '插件概览纯文本简介。', 'Plain paragraph in plugin modal overview must translate');

  // 16b. Paragraph with inline <code> elements (must preserve <code> untouched!)
  const pCode = new DomElement('P');
  const tCode0 = makeText('Configure ');
  const elCode0 = new DomElement('CODE');
  elCode0.appendChild(makeText('mcp_config.json'));
  const tCode1 = makeText(' with key ');
  const elCode1 = new DomElement('CODE');
  elCode1.appendChild(makeText('"home"'));
  const tCode2 = makeText('.');
  pCode.appendChild(tCode0);
  pCode.appendChild(elCode0);
  pCode.appendChild(tCode1);
  pCode.appendChild(elCode1);
  pCode.appendChild(tCode2);
  pluginMdRoot.appendChild(pCode);
  assert.strictEqual(pCode.textContent, '在 mcp_config.json 中配置键 "home"。', 'Inline <code> template in plugin overview must translate while preserving code');
  assert.strictEqual(elCode0.textContent, 'mcp_config.json');
  assert.strictEqual(elCode1.textContent, '"home"');

  // 16c. External link rendered with l7b whitespace-nowrap tail + aria-hidden icon + data-find-ignore sr-only
  const pLink = new DomElement('P');
  const tL0 = makeText('See the official ');
  const aLink = new DomElement('A');
  aLink.setAttribute('href', 'https://example.com');
  const tL1a = makeText('Developer ');
  const nowrapSpan = new DomElement('SPAN');
  nowrapSpan.className = 'whitespace-nowrap';
  const tL1b = makeText('Guide');
  const iconWrap = new DomElement('SPAN');
  iconWrap.setAttribute('aria-hidden', 'true');
  iconWrap.appendChild(makeText('open_in_new'));
  nowrapSpan.appendChild(tL1b);
  nowrapSpan.appendChild(iconWrap);
  const srOnlySpan = new DomElement('SPAN');
  srOnlySpan.className = 'sr-only select-none';
  srOnlySpan.setAttribute('data-find-ignore', 'true');
  srOnlySpan.appendChild(makeText(' (opens in external browser)'));
  aLink.appendChild(tL1a);
  aLink.appendChild(nowrapSpan);
  aLink.appendChild(srOnlySpan);
  const tL2 = makeText(' for details.');
  pLink.appendChild(tL0);
  pLink.appendChild(aLink);
  pLink.appendChild(tL2);
  pluginMdRoot.appendChild(pLink);
  assert.strictEqual(tL0.nodeValue, '详情请参阅官方');
  assert.strictEqual(tL1a.nodeValue + tL1b.nodeValue, '开发者指南');
  assert.strictEqual(tL1b.nodeValue, '南', 'l7b whitespace-nowrap span must retain trailing character next to external link icon');
  assert.strictEqual(iconWrap.textContent, 'open_in_new', 'aria-hidden icon text must remain untouched');
  assert.strictEqual(tL2.nodeValue, '。');

  // 16d. Nested <strong><a>slug</a></strong> inside <li> with nested <ul> sublist
  const liNested = new DomElement('LI');
  const strongWrap = new DomElement('STRONG');
  const nestedA = new DomElement('A');
  const nestedAText = makeText('styling-guide');
  nestedA.appendChild(nestedAText);
  strongWrap.appendChild(nestedA);
  const liDescText = makeText(': Style components safely.');
  const subUl = new DomElement('UL');
  const subLi = new DomElement('LI');
  const subLiText = makeText('Plugin overview plain summary.');
  subLi.appendChild(subLiText);
  subUl.appendChild(subLi);
  liNested.appendChild(strongWrap);
  liNested.appendChild(liDescText);
  liNested.appendChild(subUl);
  pluginMdRoot.appendChild(liNested);
  assert.strictEqual(nestedAText.nodeValue, 'styling-guide');
  assert.strictEqual(liDescText.nodeValue, '：安全地编写组件样式。');
  assert.strictEqual(subLiText.nodeValue, '插件概览纯文本简介。', 'Nested <ul> inside template-translated <li> must still be translated');

  // 16e. Whole-block <strong> paragraph unwraps to plain dictionary match
  const pBoldOnly = new DomElement('P');
  const boldOnlyEl = new DomElement('STRONG');
  const boldOnlyText = makeText('Bold overview callout.');
  boldOnlyEl.appendChild(boldOnlyText);
  pBoldOnly.appendChild(boldOnlyEl);
  pluginMdRoot.appendChild(pBoldOnly);
  assert.strictEqual(boldOnlyText.nodeValue, '粗体概览提示。');

  // 16f. EN/ZH toggle must restore EVERY template-translated TextNode cleanly and re-translate on re-enable
  sandbox.window.__antigravitySetI18nEnabled(false);
  assert.strictEqual(tPlain.nodeValue, 'Plugin overview plain summary.');
  assert.strictEqual(pCode.textContent, 'Configure mcp_config.json with key "home".');
  assert.strictEqual(tL0.nodeValue, 'See the official ');
  assert.strictEqual(tL1a.nodeValue, 'Developer ');
  assert.strictEqual(tL1b.nodeValue, 'Guide');
  assert.strictEqual(tL2.nodeValue, ' for details.');
  assert.strictEqual(liDescText.nodeValue, ': Style components safely.');
  sandbox.window.__antigravitySetI18nEnabled(true);
  assert.strictEqual(pCode.textContent, '在 mcp_config.json 中配置键 "home"。');
  assert.strictEqual(tL0.nodeValue + tL1a.nodeValue + tL1b.nodeValue + tL2.nodeValue, '详情请参阅官方开发者指南。');

  // 16g. Negative guard: ordinary chat [data-markdown-root] outside plugin detail must remain untouched
  const chatMdRoot = new DomElement('DIV');
  chatMdRoot.setAttribute('data-markdown-root', '');
  const chatP = new DomElement('P');
  const chatPText = makeText('Plugin overview plain summary.');
  chatP.appendChild(chatPText);
  chatMdRoot.appendChild(chatP);
  rootDiv.appendChild(chatMdRoot);
  assert.strictEqual(chatPText.nodeValue, 'Plugin overview plain summary.', 'Ordinary chat markdown root must NOT be translated');

  // 16h. Built-in Skill Detail Modal (data-testid="doc-row-modal") Markdown + inline template + EN/ZH toggle restore
  const docModal = new DomElement('DIV');
  docModal.setAttribute('data-testid', 'doc-row-modal');
  const docMdRoot = new DomElement('DIV');
  docMdRoot.setAttribute('data-markdown-root', '');
  const docP = new DomElement('P');
  const docT0 = makeText('Configure ');
  const docCode0 = new DomElement('CODE');
  const docCodeText0 = makeText('mcp_config.json');
  docCode0.appendChild(docCodeText0);
  const docT1 = makeText(' with key ');
  const docCode1 = new DomElement('CODE');
  const docCodeText1 = makeText('"home"');
  docCode1.appendChild(docCodeText1);
  const docT2 = makeText('.');
  docP.appendChild(docT0);
  docP.appendChild(docCode0);
  docP.appendChild(docT1);
  docP.appendChild(docCode1);
  docP.appendChild(docT2);
  docMdRoot.appendChild(docP);
  docModal.appendChild(docMdRoot);
  rootDiv.appendChild(docModal);
  assert.strictEqual(docP.textContent, '在 mcp_config.json 中配置键 "home"。', 'doc-row-modal [data-markdown-root] must translate inline templates');
  assert.strictEqual(docCodeText0.nodeValue, 'mcp_config.json', 'Inline <code> inside doc-row-modal must stay verbatim');
  assert.strictEqual(docCodeText1.nodeValue, '"home"', 'Second inline <code> inside doc-row-modal must stay verbatim');
  sandbox.window.__antigravitySetI18nEnabled(false);
  assert.strictEqual(docP.textContent, 'Configure mcp_config.json with key "home".', 'Disabling i18n must restore doc-row-modal Markdown losslessly');
  sandbox.window.__antigravitySetI18nEnabled(true);
  assert.strictEqual(docP.textContent, '在 mcp_config.json 中配置键 "home"。', 'Re-enabling i18n must re-translate doc-row-modal Markdown');

  // Remote window without checkForUpdates must never show an unactionable update badge
  const { DomNode: DNR, DomElement: DER, makeText: MTR } = createMockDomEnv();
  const hRemote = new DER('HTML');
  hRemote.isConnected = true;
  const bRemote = new DER('BODY');
  hRemote.appendChild(bRemote);
  const rRemote = new DER('DIV');
  rRemote.id = 'root';
  bRemote.appendChild(rRemote);
  const sbRemote = {
    console, setTimeout, clearTimeout,
    Node: DNR,
    Element: DER,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    window: {
      __ANTIGRAVITY_I18N_UPDATE_BADGE__: { hasUpdate: true, kind: 'engine', engineUpdate: { engineVersion: '1.1.0' }, packUpdate: null },
      location: { protocol: 'app:' },
      history: {},
      addEventListener() {},
      antigravityI18nOta: {
        toggleLanguage: () => Promise.resolve({ enabled: true })
      }
    },
    location: { protocol: 'app:' },
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: hRemote,
      body: bRemote,
      createElement: (tag) => new DER(String(tag).toUpperCase()),
      createTextNode: (val) => MTR(val),
      querySelectorAll: (sel) => hRemote.querySelectorAll(sel),
      addEventListener: () => {}
    }
  };
  sbRemote.window.document = sbRemote.document;
  vm.runInNewContext(i18nCode, sbRemote);
  const remoteTrigger = new DER('BUTTON');
  remoteTrigger.setAttribute('data-testid', 'app-logo-menu-trigger');
  rRemote.appendChild(remoteTrigger);
  assert.strictEqual(remoteTrigger.getAttribute('data-antigravity-i18n-update-badge'), null, 'Remote window without checkForUpdates must not display update badge');
}

function runMutationConvergenceVerification(i18nCode) {
  const { DomNode, DomElement, makeText } = createMockDomEnv();
  const activeObservers = [];

  function isSubtreeOf(node, root) {
    let cur = node;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function enqueueMutation(record) {
    for (const obs of activeObservers) {
      if (!obs.root || !isSubtreeOf(record.target, obs.root)) continue;
      if (record.type === 'attributes' && obs.opts && Array.isArray(obs.opts.attributeFilter)) {
        if (!obs.opts.attributeFilter.includes(record.attributeName)) continue;
      }
      obs.queue.push(record);
    }
  }

  function flushMutations(maxTicks = 25) {
    let ticks = 0;
    while (ticks < maxTicks) {
      const batch = [];
      for (const obs of activeObservers) {
        if (obs.queue.length > 0) {
          batch.push({ obs, records: obs.queue.splice(0, obs.queue.length) });
        }
      }
      if (batch.length === 0) return ticks;
      ticks += 1;
      for (const item of batch) {
        item.obs.cb(item.records, item.obs.instance);
      }
    }
    throw new Error(`MutationObserver failed to converge within ${maxTicks} ticks (infinite loop detected)`);
  }

  function createLiveText(val) {
    const tn = makeText(val);
    let internalVal = String(val);
    Object.defineProperty(tn, 'nodeValue', {
      configurable: true,
      enumerable: true,
      get() { return internalVal; },
      set(next) {
        const nextStr = next === null || next === undefined ? '' : String(next);
        if (nextStr === internalVal) return;
        const oldVal = internalVal;
        internalVal = nextStr;
        if (this.isConnected) {
          enqueueMutation({ type: 'characterData', target: this, oldValue: oldVal });
        }
      }
    });
    return tn;
  }

  const origAppendChild = DomNode.prototype.appendChild;
  DomNode.prototype.appendChild = function (child) {
    const inserted = child.nodeType === 11 ? [...child.childNodes] : [child];
    const res = origAppendChild.call(this, child);
    if (this.isConnected && inserted.length > 0) {
      enqueueMutation({ type: 'childList', target: this, addedNodes: inserted, removedNodes: [] });
    }
    return res;
  };
  const origInsertBefore = DomNode.prototype.insertBefore;
  DomNode.prototype.insertBefore = function (newNode, refNode) {
    const inserted = newNode.nodeType === 11 ? [...newNode.childNodes] : [newNode];
    const res = origInsertBefore.call(this, newNode, refNode);
    if (this.isConnected && inserted.length > 0) {
      enqueueMutation({ type: 'childList', target: this, addedNodes: inserted, removedNodes: [] });
    }
    return res;
  };
  const origSetAttribute = DomNode.prototype.setAttribute;
  DomNode.prototype.setAttribute = function (k, v) {
    const oldVal = this.getAttribute(k);
    origSetAttribute.call(this, k, v);
    if (this.isConnected && this.nodeType === 1) {
      enqueueMutation({ type: 'attributes', target: this, attributeName: k, oldValue: oldVal });
    }
  };
  const origRemoveAttribute = DomNode.prototype.removeAttribute;
  DomNode.prototype.removeAttribute = function (k) {
    const had = this.hasAttribute(k);
    const oldVal = this.getAttribute(k);
    origRemoveAttribute.call(this, k);
    if (this.isConnected && this.nodeType === 1 && had) {
      enqueueMutation({ type: 'attributes', target: this, attributeName: k, oldValue: oldVal });
    }
  };

  class LiveMutationObserver {
    constructor(cb) {
      this._rec = { cb, root: null, opts: null, queue: [], instance: this };
      activeObservers.push(this._rec);
    }
    observe(target, opts) {
      this._rec.root = target;
      this._rec.opts = opts || {};
    }
    takeRecords() {
      return this._rec.queue.splice(0, this._rec.queue.length);
    }
    disconnect() {
      this._rec.root = null;
      this._rec.queue.length = 0;
    }
  }

  const html = new DomElement('HTML');
  html.isConnected = true;
  const body = new DomElement('BODY');
  html.appendChild(body);
  const rootDiv = new DomElement('DIV');
  rootDiv.id = 'root';
  body.appendChild(rootDiv);

  const findById = (node, id) => {
    if (!node || !id) return null;
    if (node.nodeType === 1 && (node.id === id || (node._attrs && node._attrs.id === id))) return node;
    for (const c of node.childNodes) {
      const hit = findById(c, id);
      if (hit) return hit;
    }
    return null;
  };

  const docListeners = {};
  const sandbox = {
    console, setTimeout, clearTimeout,
    Node: DomNode,
    Element: DomElement,
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: LiveMutationObserver,
    requestAnimationFrame: (cb) => { cb(); return 1; },
    window: {
      location: { protocol: 'app:' },
      history: {},
      addEventListener() {},
      antigravityI18nOta: {
        checkForUpdates: () => Promise.resolve({ status: 'up_to_date' }),
        toggleLanguage: () => {
          const next = sandbox.window.__antigravitySetI18nEnabled(!sandbox.window.__antigravityIsI18nEnabled());
          return Promise.resolve({ enabled: next });
        }
      }
    },
    location: { protocol: 'app:' },
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: html,
      body,
      createElement: (tag) => new DomElement(String(tag).toUpperCase()),
      createTextNode: (val) => createLiveText(val),
      dispatchEvent: () => {},
      getElementById: (id) => findById(html, id),
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      addEventListener: (ev, fn) => {
        docListeners[ev] = docListeners[ev] || [];
        docListeners[ev].push(fn);
      }
    }
  };
  sandbox.window.document = sandbox.document;
  vm.runInNewContext(i18nCode, sandbox);
  flushMutations();

  const assertNoOscillationAfterSyntheticMutations = (nodes) => {
    for (const n of nodes) {
      if (n.nodeType === 3) {
        enqueueMutation({ type: 'characterData', target: n, oldValue: n.nodeValue });
      } else if (n.nodeType === 1) {
        for (const attr of ['title', 'aria-label']) {
          if (n.hasAttribute(attr)) {
            enqueueMutation({ type: 'attributes', target: n, attributeName: attr, oldValue: n.getAttribute(attr) });
          }
        }
      }
    }
    const extraTicks = flushMutations();
    assert(extraTicks <= 2, `Expected synthetic re-check to converge in <= 2 ticks, took ${extraTicks}`);
  };

  // 1. Settings -> General permission preset (DWb / yWb lowercase labels + case variants + attributes)
  const portalWrap = new DomElement('DIV');
  portalWrap.setAttribute('data-base-ui-portal', 'true');
  const backdrop = new DomElement('DIV');
  backdrop.className = 'settings-modal-backdrop';
  const modalContainer = new DomElement('DIV');
  modalContainer.className = 'settings-modal-container';
  portalWrap.appendChild(backdrop);
  backdrop.appendChild(modalContainer);

  const pcLabel = new DomElement('SPAN');
  pcLabel.id = 'pc-label';
  const pcLabelText = createLiveText('This computer');
  pcLabel.appendChild(pcLabelText);

  const pcDesc = new DomElement('SPAN');
  pcDesc.id = 'pc-desc';
  const pcDescText = createLiveText('Controls the actions the agent can take');
  pcDesc.appendChild(pcDescText);

  const triggerBtn = new DomElement('BUTTON');
  triggerBtn.className = 'agy-select-trigger';
  triggerBtn.setAttribute('aria-labelledby', 'pc-label');
  triggerBtn.setAttribute('aria-describedby', 'pc-desc');
  triggerBtn.setAttribute('title', 'Require Review');
  const triggerText = createLiveText('Request Review');
  triggerBtn.appendChild(triggerText);

  modalContainer.appendChild(pcLabel);
  modalContainer.appendChild(pcDesc);
  modalContainer.appendChild(triggerBtn);

  const presetVariants = [
    ['Request Review', 'Every command requires approval', '请求审核 (Request Review)'],
    ['Request review', 'Every command requires approval', '请求审核 (Request Review)'],
    ['Require Review', 'Every command requires approval', '请求审核 (Request Review)'],
    ['Auto', 'Automatically decide if commands run', '自动 (Auto)'],
    ['auto', 'Automatically decide if commands run', '自动 (Auto)'],
    ['Turbo', 'Run all commands without restrictions', '极速 (Turbo)'],
    ['turbo', 'Run all commands without restrictions', '极速 (Turbo)']
  ];
  const presetTextNodes = [triggerText];
  const presetBtns = [triggerBtn];
  const expectedPresetNodes = [[triggerText, '请求审核 (Request Review)']];

  for (const [label, desc, expected] of presetVariants) {
    const opt = new DomElement('DIV');
    opt.className = 'agy-overlay-item';
    opt.setAttribute('role', 'option');
    opt.setAttribute('aria-label', label);
    const titleSpan = new DomElement('SPAN');
    const titleText = createLiveText(label);
    titleSpan.appendChild(titleText);
    const descSpan = new DomElement('SPAN');
    descSpan.appendChild(createLiveText(desc));
    opt.appendChild(titleSpan);
    opt.appendChild(descSpan);
    modalContainer.appendChild(opt);
    presetTextNodes.push(titleText);
    presetBtns.push(opt);
    expectedPresetNodes.push([titleText, expected], [opt, expected]);
  }

  body.appendChild(portalWrap);
  assert(flushMutations() <= 2);
  assert.strictEqual(pcLabelText.nodeValue, '此电脑');
  assert.strictEqual(triggerBtn.getAttribute('title'), '请求审核 (Request Review)');
  for (const [target, expected] of expectedPresetNodes) {
    if (target.nodeType === 3) {
      assert.strictEqual(target.nodeValue, expected, `Permission preset text must stabilize at ${expected}`);
    } else {
      assert.strictEqual(target.getAttribute('aria-label'), expected, `Permission preset attr must stabilize at ${expected}`);
    }
  }
  assertNoOscillationAfterSyntheticMutations([...presetTextNodes, ...presetBtns]);
  for (const [target, expected] of expectedPresetNodes) {
    if (target.nodeType === 3) assert.strictEqual(target.nodeValue, expected);
    else assert.strictEqual(target.getAttribute('aria-label'), expected);
  }

  // 2. Delayed permission preset context upgrade (mount button first -> 请求审核, then mount label -> 请求审核 (Request Review))
  const delayedWrap = new DomElement('DIV');
  const delayedBtn = new DomElement('BUTTON');
  delayedBtn.className = 'agy-select-trigger';
  delayedBtn.setAttribute('aria-labelledby', 'delayed-pp-label');
  delayedBtn.setAttribute('title', 'Request Review');
  const delayedSpan = new DomElement('SPAN');
  const delayedText = createLiveText('Request Review');
  delayedSpan.appendChild(delayedText);
  delayedBtn.appendChild(delayedSpan);
  delayedWrap.appendChild(delayedBtn);
  body.appendChild(delayedWrap);
  flushMutations();
  assert.strictEqual(delayedText.nodeValue, '请求审核');
  assert.strictEqual(delayedBtn.getAttribute('title'), '请求审核');

  const delayedLabel = new DomElement('SPAN');
  delayedLabel.id = 'delayed-pp-label';
  delayedLabel.appendChild(createLiveText('Permission preset'));
  delayedWrap.appendChild(delayedLabel);
  assertNoOscillationAfterSyntheticMutations([delayedText, delayedBtn]);
  assert.strictEqual(delayedText.nodeValue, '请求审核 (Request Review)');
  assert.strictEqual(delayedBtn.getAttribute('title'), '请求审核 (Request Review)');
  assertNoOscillationAfterSyntheticMutations([delayedText, delayedBtn]);
  assert.strictEqual(delayedText.nodeValue, '请求审核 (Request Review)');

  // 2b. Bottom chat-footer permission selector trigger + SSH host search input
  const footerPermBtn = new DomElement('BUTTON');
  footerPermBtn.setAttribute('data-testid', 'permissions-selector-trigger');
  footerPermBtn.setAttribute('aria-label', 'Agent permissions preset selector, current: Turbo');
  const footerPermSpan = new DomElement('SPAN');
  const footerPermText = createLiveText('Turbo');
  footerPermSpan.appendChild(footerPermText);
  footerPermBtn.appendChild(footerPermSpan);

  const sshSearchInput = new DomElement('INPUT');
  sshSearchInput.setAttribute('data-testid', 'project-selector-ssh-host-search');
  sshSearchInput.setAttribute('placeholder', 'Search Hosts\u2026');

  body.appendChild(footerPermBtn);
  body.appendChild(sshSearchInput);
  flushMutations();
  assert.strictEqual(footerPermText.nodeValue, '极速 (Turbo)');
  assert.strictEqual(footerPermBtn.getAttribute('aria-label'), '智能体权限预设选择器，当前：极速');
  assert.strictEqual(sshSearchInput.getAttribute('placeholder'), '搜索主机…');
  assertNoOscillationAfterSyntheticMutations([footerPermText, footerPermBtn, sshSearchInput]);
  assert.strictEqual(footerPermText.nodeValue, '极速 (Turbo)');

  // 3. New badge context ("NEW", "New", "new", "Create New") + attr
  const modelPanel = new DomElement('DIV');
  modelPanel.setAttribute('data-testid', 'model-selector-panel');
  const newUpperText = createLiveText('NEW');
  const newLowerText = createLiveText('new');
  const createNewText = createLiveText('Create New');
  const badgeEl = new DomElement('SPAN');
  badgeEl.setAttribute('title', 'NEW');
  badgeEl.appendChild(newUpperText);
  badgeEl.appendChild(newLowerText);
  badgeEl.appendChild(createNewText);
  modelPanel.appendChild(badgeEl);
  body.appendChild(modelPanel);
  flushMutations();
  assert.strictEqual(newUpperText.nodeValue, '新');
  assert.strictEqual(newLowerText.nodeValue, '新');
  assert.strictEqual(badgeEl.getAttribute('title'), '新');
  // Create New first hits EXACT_DICT -> '新建', then upgrades on subsequent check -> '新' without looping
  assertNoOscillationAfterSyntheticMutations([newUpperText, newLowerText, createNewText, badgeEl]);
  assert.strictEqual(createNewText.nodeValue, '新');
  assertNoOscillationAfterSyntheticMutations([createNewText]);
  assert.strictEqual(createNewText.nodeValue, '新');

  // 4. Group-by "NONE" and Thinking "NONE" context sensitivity
  const groupNoneEl = new DomElement('DIV');
  groupNoneEl.setAttribute('data-testid', 'group-by-option-none');
  groupNoneEl.setAttribute('aria-label', 'NONE');
  const groupNoneText = createLiveText('NONE');
  groupNoneEl.appendChild(groupNoneText);
  const thinkingEl = new DomElement('DIV');
  thinkingEl.setAttribute('data-testid', 'thinking-level-select');
  thinkingEl.setAttribute('title', 'NONE');
  const thinkingNoneText = createLiveText('NONE');
  thinkingEl.appendChild(thinkingNoneText);
  body.appendChild(groupNoneEl);
  body.appendChild(thinkingEl);
  flushMutations();
  assert.strictEqual(groupNoneText.nodeValue, '不分组');
  assert.strictEqual(groupNoneEl.getAttribute('aria-label'), '不分组');
  assert.strictEqual(thinkingNoneText.nodeValue, '关闭思考');
  assert.strictEqual(thinkingEl.getAttribute('title'), '关闭思考');
  assertNoOscillationAfterSyntheticMutations([groupNoneText, groupNoneEl, thinkingNoneText, thinkingEl]);
  assert.strictEqual(groupNoneText.nodeValue, '不分组');
  assert.strictEqual(thinkingNoneText.nodeValue, '关闭思考');

  // 5. Split-node rules under live characterData MO ("Type ", " (still loading…)", "No ... yet")
  const typeWrap = new DomElement('SPAN');
  const typeText = createLiveText('Type ');
  const slashCode = new DomElement('CODE');
  slashCode.appendChild(createLiveText('/'));
  const typeTail = createLiveText(' and select plan');
  typeWrap.appendChild(typeText);
  typeWrap.appendChild(slashCode);
  typeWrap.appendChild(typeTail);

  const devExtWrap = new DomElement('SPAN');
  const devExtName = new DomElement('SPAN');
  devExtName.appendChild(createLiveText('ext-host'));
  const devLoadingWrap = new DomElement('SPAN');
  const devLoadingText = createLiveText(' (still loading\u2026)');
  devLoadingWrap.appendChild(devLoadingText);
  devExtWrap.appendChild(devExtName);
  devExtWrap.appendChild(devLoadingWrap);

  const customEmptyWrap = new DomElement('SPAN');
  const noPrefixText = createLiveText('No ');
  const midSkillsSpan = new DomElement('SPAN');
  midSkillsSpan.appendChild(createLiveText('skills'));
  const yetSuffixText = createLiveText(' yet');
  customEmptyWrap.appendChild(noPrefixText);
  customEmptyWrap.appendChild(midSkillsSpan);
  customEmptyWrap.appendChild(yetSuffixText);

  modalContainer.appendChild(typeWrap);
  modalContainer.appendChild(devExtWrap);
  modalContainer.appendChild(customEmptyWrap);
  flushMutations();
  assert.strictEqual(typeText.nodeValue, '输入 ');
  assert.strictEqual(devLoadingText.nodeValue, '（仍在加载…）');
  assert.strictEqual(noPrefixText.nodeValue, '暂无 ');
  assert.strictEqual(yetSuffixText.nodeValue, '');
  assertNoOscillationAfterSyntheticMutations([typeText, devLoadingText, noPrefixText, yetSuffixText]);
  sandbox.window.__antigravityTranslateAll();
  assert.strictEqual(typeText.nodeValue, '输入 ', 'Split Type node must stay 输入 , not loop to 类型 ');
  assert.strictEqual(devLoadingText.nodeValue, '（仍在加载…）', 'Developer split loading text must stay intact');
  assert.strictEqual(noPrefixText.nodeValue, '暂无 ', 'Customizations split No prefix must stay 暂无 , not 否 ');

  // 5b. Official GK & $START_*$ split-node rules under live MO (attachment badge, card deck, automation overview, delete confirm, account switch)
  const attachBadge = new DomElement('SPAN');
  attachBadge.setAttribute('data-testid', 'aux-pane-floating-composer-attachment-badge');
  const attachInner = new DomElement('SPAN');
  attachInner.appendChild(createLiveText('3'));
  const attachLabelText = createLiveText(' Attached');
  attachInner.appendChild(attachLabelText);
  attachBadge.appendChild(attachInner);

  const cardDeck = new DomElement('SPAN');
  cardDeck.setAttribute('data-testid', 'card-deck-counter');
  const cardHiddenSpan = new DomElement('SPAN');
  cardHiddenSpan.appendChild(createLiveText('Card '));
  const cardRatioText = createLiveText('2 of 5');
  cardDeck.appendChild(cardHiddenSpan);
  cardDeck.appendChild(cardRatioText);

  const gkAutoP = new DomElement('P');
  const gkRunsText = createLiveText('Runs ');
  const gkSchedBtn = new DomElement('BUTTON');
  gkSchedBtn.setAttribute('data-testid', 'automation-schedule-value');
  gkSchedBtn.appendChild(createLiveText('Daily'));
  const gkInText = createLiveText(' in ');
  const gkProjBtn = new DomElement('BUTTON');
  gkProjBtn.appendChild(createLiveText('my-repo'));
  const gkWithText = createLiveText(' with ');
  const gkModelBtn = new DomElement('BUTTON');
  gkModelBtn.appendChild(createLiveText('Gemini 3.1 Pro'));
  const gkLocalText = createLiveText(' on this computer, ');
  const gkSameSpan = new DomElement('SPAN');
  gkSameSpan.appendChild(createLiveText('in the same conversation'));
  gkAutoP.appendChild(gkRunsText);
  gkAutoP.appendChild(gkSchedBtn);
  gkAutoP.appendChild(gkInText);
  gkAutoP.appendChild(gkProjBtn);
  gkAutoP.appendChild(gkWithText);
  gkAutoP.appendChild(gkModelBtn);
  gkAutoP.appendChild(gkLocalText);
  gkAutoP.appendChild(gkSameSpan);

  const switchAccP = new DomElement('P');
  const switchLead = createLiveText('To switch accounts, sign out in the ');
  const switchBtn = new DomElement('BUTTON');
  switchBtn.appendChild(createLiveText('Accounts tab'));
  const switchTail = createLiveText(' and sign in again.');
  switchAccP.appendChild(switchLead);
  switchAccP.appendChild(switchBtn);
  switchAccP.appendChild(switchTail);

  const delWithinP = new DomElement('P');
  delWithinP.appendChild(createLiveText('This will permanently delete '));
  const delStrong = new DomElement('STRONG');
  delStrong.appendChild(createLiveText('3 active conversations'));
  const delWithinTail = createLiveText(' within it.');
  delWithinP.appendChild(delStrong);
  delWithinP.appendChild(delWithinTail);

  modalContainer.appendChild(attachBadge);
  modalContainer.appendChild(cardDeck);
  modalContainer.appendChild(gkAutoP);
  modalContainer.appendChild(switchAccP);
  modalContainer.appendChild(delWithinP);
  flushMutations();
  assert.strictEqual(attachLabelText.nodeValue, ' 个附件');
  assert.strictEqual(cardRatioText.nodeValue, '第 2 / 5 张');
  assert.strictEqual(gkRunsText.nodeValue, '运行计划：');
  assert.strictEqual(gkInText.nodeValue, '，位于 ');
  assert.strictEqual(gkWithText.nodeValue, '，使用 ');
  assert.strictEqual(gkLocalText.nodeValue, '（本机运行），');
  assert.strictEqual(switchLead.nodeValue, '如需切换账号，请在 ');
  assert.strictEqual(switchTail.nodeValue, ' 中退出登录，然后重新登录。');
  assert.strictEqual(delWithinTail.nodeValue, '。');
  assertNoOscillationAfterSyntheticMutations([attachLabelText, cardRatioText, gkRunsText, gkInText, gkWithText, gkLocalText, switchLead, switchTail, delWithinTail]);

  // 6. Nested Settings modal portal dedup (3 nested portal selectors -> visited once per schedulePortalTranslate)
  const appText = createLiveText('Appearance');
  const appHeading = new DomElement('H3');
  appHeading.appendChild(appText);
  modalContainer.appendChild(appHeading);
  flushMutations();
  assert.strictEqual(appText.nodeValue, '外观');

  let containerVisitCount = 0;
  const origModalHasAttr = modalContainer.hasAttribute;
  modalContainer.hasAttribute = function (k) {
    if (k === 'title') containerVisitCount += 1;
    return origModalHasAttr.call(this, k);
  };
  if (docListeners.focusin && docListeners.focusin[0]) {
    docListeners.focusin[0]({ target: triggerBtn });
  }
  flushMutations();
  assert.strictEqual(containerVisitCount, 1, 'Nested Settings portals must be visited once per translatePortals pass, not 3x');

  // 7. Zero redundant titlebar toggle setAttribute spam on repeated scans
  const titleBar = new DomElement('DIV');
  titleBar.setAttribute('data-testid', 'title-menu-bar');
  const titleMenuChild = new DomElement('DIV');
  const titleSpan = new DomElement('SPAN');
  titleSpan.appendChild(createLiveText('Help'));
  titleMenuChild.appendChild(titleSpan);
  titleBar.appendChild(titleMenuChild);
  rootDiv.appendChild(titleBar);
  flushMutations();

  const toggleBtn = titleBar.querySelector('[data-antigravity-i18n-titlebar-toggle="true"]');
  const thumbPill = toggleBtn.querySelector('[data-antigravity-i18n-pill-thumb="true"]');
  const zhPill = toggleBtn.querySelector('[data-antigravity-i18n-pill-zh="true"]');
  const enPill = toggleBtn.querySelector('[data-antigravity-i18n-pill-en="true"]');
  let titlebarAttrWrites = 0;
  for (const el of [toggleBtn, thumbPill, zhPill, enPill]) {
    const origSet = el.setAttribute;
    el.setAttribute = function (k, v) {
      titlebarAttrWrites += 1;
      return origSet.call(this, k, v);
    };
  }
  sandbox.window.__antigravityTranslateAll();
  assert.strictEqual(titlebarAttrWrites, 0, 'Repeated full scan must emit 0 setAttribute writes on already up-to-date titlebar toggle');

  // 8. Shell container (#root > div without >30 children) & Base UI data-open removal guards
  const appShell = new DomElement('DIV');
  appShell.id = 'app-shell';
  const shellProbe = new DomElement('SPAN');
  let shellProbeChecks = 0;
  const origShellHasAttr = shellProbe.hasAttribute;
  shellProbe.hasAttribute = function (k) {
    if (k === 'title') shellProbeChecks += 1;
    return origShellHasAttr.call(this, k);
  };
  shellProbe.appendChild(createLiveText('General'));
  appShell.appendChild(shellProbe);
  rootDiv.appendChild(appShell);
  appShell.setAttribute('aria-hidden', 'true');
  flushMutations();
  shellProbeChecks = 0;
  appShell.removeAttribute('aria-hidden');
  flushMutations();
  assert.strictEqual(shellProbeChecks, 0, 'Removing aria-hidden from #root direct non-portal shell child must not re-walk app shell');

  const closePopup = new DomElement('DIV');
  closePopup.className = 'agy-dialog';
  closePopup.setAttribute('data-open', 'true');
  const popupProbe = new DomElement('SPAN');
  let popupProbeChecks = 0;
  const origPopupHasAttr = popupProbe.hasAttribute;
  popupProbe.hasAttribute = function (k) {
    if (k === 'title') popupProbeChecks += 1;
    return origPopupHasAttr.call(this, k);
  };
  popupProbe.appendChild(createLiveText('Cancel'));
  closePopup.appendChild(popupProbe);
  body.appendChild(closePopup);
  flushMutations();
  popupProbeChecks = 0;
  closePopup.removeAttribute('data-open');
  flushMutations();
  assert.strictEqual(popupProbeChecks, 0, 'Removing data-open on dialog close must treat element as hidden and not re-walk subtree');

  // 8.5 v2.37.0 app-logo-menu portal converges under live MutationObserver without duplicate injection
  const liveLogoPortal = new DomElement('DIV');
  liveLogoPortal.setAttribute('data-base-ui-portal', 'true');
  const liveLogoMenu = new DomElement('DIV');
  liveLogoMenu.setAttribute('data-testid', 'app-logo-menu');
  liveLogoMenu.setAttribute('role', 'menu');
  const liveLogoGroup = new DomElement('DIV');
  liveLogoGroup.setAttribute('role', 'group');
  const liveLogoVer = new DomElement('DIV');
  liveLogoVer.setAttribute('role', 'presentation');
  const liveLogoVerText = createLiveText('Version 2.37.0');
  liveLogoVer.appendChild(liveLogoVerText);
  const liveLogoUpd = new DomElement('DIV');
  liveLogoUpd.setAttribute('role', 'menuitem');
  const liveLogoUpdText = createLiveText('Check for Updates');
  liveLogoUpd.appendChild(liveLogoUpdText);
  liveLogoGroup.appendChild(liveLogoVer);
  liveLogoGroup.appendChild(liveLogoUpd);
  liveLogoMenu.appendChild(liveLogoGroup);
  liveLogoPortal.appendChild(liveLogoMenu);
  body.appendChild(liveLogoPortal);
  assert(flushMutations() <= 2, 'app-logo-menu portal must converge within <= 2 ticks');
  assert.strictEqual(liveLogoVerText.nodeValue, '版本 2.37.0');
  assert.strictEqual(liveLogoUpdText.nodeValue, '检查更新');
  assert.strictEqual(liveLogoMenu.querySelectorAll('[data-antigravity-i18n-ota-item="true"]').length, 1);

  // Update badge toggling & in-app update modal under live MutationObserver must converge cleanly with zero loop & full i18n isolation
  sandbox.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'pack',
    engineUpdate: null,
    packUpdate: { packVersion: '2026.12.18.120000', dictCount: 5713, attrCount: 585, notes: '' }
  });
  assert(flushMutations() <= 2, 'Lighting update badge must converge cleanly under live MutationObserver');
  assert.strictEqual(liveLogoMenu.querySelector('[data-antigravity-i18n-ota-item="true"]').getAttribute('data-antigravity-i18n-update-badge'), 'true');
  sandbox.window.__antigravitySetUpdateBadgeState({ hasUpdate: false, kind: '', engineUpdate: null, packUpdate: null });
  assert(flushMutations() <= 2, 'Clearing update badge must converge cleanly under live MutationObserver');
  assert.strictEqual(liveLogoMenu.querySelector('[data-antigravity-i18n-ota-item="true"]').getAttribute('data-antigravity-i18n-update-badge'), null);

  assert.strictEqual(
    sandbox.window.__antigravityOpenUpdateModal({
      status: 'engine_update_available',
      currentEngineVersion: '1.0.0',
      packVersion: '2026.12.18.093508',
      engineUpdate: {
        engineVersion: '1.2.0',
        minEngineVersion: '0.3.0',
        required: false,
        ready: true,
        dismissed: false,
        notes: 'Settings UI release note preserved untouched'
      }
    }),
    true
  );
  assert(flushMutations() <= 2, 'Opening in-app update modal must converge within <= 2 ticks under live MutationObserver');
  const liveModalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  assert(liveModalRoot, 'In-app update modal root must mount in body');
  assert.strictEqual(liveModalRoot.getAttribute('data-browser-occluder'), 'true');
  assert.strictEqual(
    liveModalRoot.querySelector('[data-antigravity-i18n-modal-notes="true"]').textContent,
    'Settings UI release note preserved untouched',
    'In-app update modal subtree must be isolated from i18n text rewriting'
  );
  assert.strictEqual(sandbox.window.__antigravityCloseUpdateModal(true), true);
  assert.strictEqual(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), null);

  // 9. Live MO + OTA hot-reload + [中 | EN] toggle preserves split nodes & converges
  const otaSettingsSpan = new DomElement('SPAN');
  const otaSettingsText = createLiveText('Settings');
  otaSettingsSpan.appendChild(otaSettingsText);
  rootDiv.appendChild(otaSettingsSpan);
  flushMutations();
  assert.strictEqual(otaSettingsText.nodeValue, '设置');

  assert.strictEqual(
    sandbox.window.__antigravityApplyOtaPack({
      schemaVersion: 1,
      packVersion: '2099.02.01.000001',
      builtAt: '2099-02-01T00:00:00.000Z',
      dictionary: {
        'Settings': '系统设置（热更测试）',
        'Type': '类型'
      },
      attrDict: {},
      preserveList: ['Antigravity'],
      rules: []
    }),
    true
  );
  assert(flushMutations() <= 2);
  assert.strictEqual(otaSettingsText.nodeValue, '系统设置（热更测试）');
  assert.strictEqual(typeText.nodeValue, '输入 ', 'Split node must remain protected across OTA hot-reload');

  toggleBtn._listeners.click[0]({ stopPropagation() {} });
  flushMutations();
  assert.strictEqual(otaSettingsText.nodeValue, 'Settings');
  assert.strictEqual(typeText.nodeValue, 'Type ');

  toggleBtn._listeners.click[0]({ stopPropagation() {} });
  flushMutations();
  assert.strictEqual(otaSettingsText.nodeValue, '系统设置（热更测试）');
  assert.strictEqual(typeText.nodeValue, '输入 ');

  // 10. English mode cachedTitleBarToggle skips unrelated subtree querySelector + appendChild skips duplicate MO walk
  toggleBtn._listeners.click[0]({ stopPropagation() {} });
  flushMutations();
  const enUnrelated = new DomElement('DIV');
  let enQueryCalls = 0;
  enUnrelated.querySelector = () => { enQueryCalls += 1; return null; };
  enUnrelated.appendChild(createLiveText('Unrelated panel'));
  rootDiv.appendChild(enUnrelated);
  flushMutations();
  assert.strictEqual(enQueryCalls, 0, 'English mode with mounted toggle must not scan unrelated subtrees for title-menu-bar');

  toggleBtn._listeners.click[0]({ stopPropagation() {} });
  flushMutations();
  const dedupNode = new DomElement('SPAN');
  let dedupAttrWalks = 0;
  const origDedupHasAttr = dedupNode.hasAttribute;
  dedupNode.hasAttribute = function (k) {
    if (k === 'title') dedupAttrWalks += 1;
    return origDedupHasAttr.call(this, k);
  };
  dedupNode.appendChild(createLiveText('Save'));
  rootDiv.appendChild(dedupNode);
  assert.strictEqual(dedupAttrWalks, 1, 'appendChild must translate inserted node once');
  flushMutations();
  assert.strictEqual(dedupAttrWalks, 1, 'Immediate childList MO must skip node already translated by appendChild');
}

async function runUpdateModalAsyncVerification(i18nCode) {
  const { DomNode, DomElement, makeText } = createMockDomEnv();
  const html = new DomElement('HTML');
  html.isConnected = true;
  const body = new DomElement('BODY');
  html.appendChild(body);
  const rootDiv = new DomElement('DIV');
  rootDiv.id = 'root';
  body.appendChild(rootDiv);

  const keyListeners = [];
  const checkCalls = [];
  const installCalls = [];
  const dismissCalls = [];
  let nextCheckResult = {
    status: 'engine_update_available',
    currentEngineVersion: '1.0.0',
    packVersion: '2026.12.18.093508',
    autoSyncedPack: { packVersion: '2026.12.18.093508', dictCount: 5713, attrCount: 585 },
    engineUpdate: {
      engineVersion: '1.2.0',
      minEngineVersion: '0.3.0',
      required: false,
      ready: true,
      dismissed: false,
      notes: '支持应用内一键下载校验与 Antigravity 原生风格更新弹窗'
    }
  };
  let nextInstallResult = { status: 'error', error: 'HTTP 404' };

  const sandbox = {
    console, setTimeout, clearTimeout,
    Node: DomNode,
    Element: DomElement,
    KeyboardEvent: function (type, init) { this.type = type; Object.assign(this, init || {}); },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1 },
    MutationObserver: class { observe() {} },
    requestAnimationFrame: (cb) => { cb(); return 1; },
    window: {
      location: { protocol: 'app:' },
      history: {},
      addEventListener() {},
      antigravityI18nOta: {
        checkForUpdates: (opts) => {
          checkCalls.push(opts);
          return Promise.resolve(nextCheckResult);
        },
        installEngineUpdate: (info) => {
          installCalls.push(info);
          return Promise.resolve(nextInstallResult);
        },
        dismissEngineUpdate: (ver) => {
          dismissCalls.push(ver);
          return Promise.resolve({ dismissedEngineVersion: ver });
        },
        toggleLanguage: () => {
          const next = sandbox.window.__antigravitySetI18nEnabled(!sandbox.window.__antigravityIsI18nEnabled());
          return Promise.resolve({ enabled: next });
        }
      }
    },
    location: { protocol: 'app:' },
    document: {
      readyState: 'complete',
      title: 'Antigravity',
      documentElement: html,
      body,
      createElement: (tag) => new DomElement(String(tag).toUpperCase()),
      createElementNS: (_ns, tag) => new DomElement(String(tag).toUpperCase()),
      createTextNode: (val) => makeText(val),
      dispatchEvent: () => {},
      querySelectorAll: (sel) => html.querySelectorAll(sel),
      addEventListener: (ev, fn) => {
        if (ev === 'keydown') keyListeners.push(fn);
      },
      removeEventListener: (ev, fn) => {
        if (ev === 'keydown') {
          const idx = keyListeners.indexOf(fn);
          if (idx >= 0) keyListeners.splice(idx, 1);
        }
      }
    }
  };
  sandbox.window.document = sandbox.document;
  vm.runInNewContext(i18nCode, sandbox);
  const baseKeyListeners = keyListeners.length;

  // Mount app-logo-menu with Check for Updates item so 检查汉化更新 is injected
  const portal = new DomElement('DIV');
  portal.setAttribute('data-base-ui-portal', 'true');
  const menu = new DomElement('DIV');
  menu.setAttribute('data-testid', 'app-logo-menu');
  menu.setAttribute('role', 'menu');
  const group = new DomElement('DIV');
  group.setAttribute('role', 'group');
  const upd = new DomElement('DIV');
  upd.setAttribute('role', 'menuitem');
  upd.appendChild(makeText('Check for Updates'));
  group.appendChild(upd);
  menu.appendChild(group);
  portal.appendChild(menu);
  body.appendChild(portal);

  const otaItem = menu.querySelector('[data-antigravity-i18n-ota-item="true"]');
  assert(otaItem, '检查汉化更新 must be injected into app-logo-menu');

  // Verify ready-badge tooltip in ZH & EN
  sandbox.window.__antigravitySetUpdateBadgeState({
    hasUpdate: true,
    kind: 'engine',
    engineUpdate: { engineVersion: '1.2.0', ready: true },
    packUpdate: null
  });
  assert(otaItem.getAttribute('title').includes('已下载就绪'));
  sandbox.window.__antigravitySetI18nEnabled(false);
  assert(otaItem.getAttribute('title').includes('ready'));
  sandbox.window.__antigravitySetI18nEnabled(true);

  // Verify modal CSS uses Antigravity theme tokens
  const cssText = html.querySelector('[data-antigravity-i18n-titlebar-style="true"]').textContent;
  assert(
    cssText.includes('[data-antigravity-i18n-modal-root="true"]') &&
    cssText.includes('[data-antigravity-i18n-modal-card="true"]') &&
    cssText.includes('var(--card') &&
    cssText.includes('var(--primary') &&
    cssText.includes('var(--border') &&
    cssText.includes('var(--secondary'),
    'In-app update modal CSS must synchronize with Antigravity native theme CSS variables'
  );

  // 1. Clicking 检查汉化更新 opens modal in loading state & invokes checkForUpdates({ ui: 'modal' })
  otaItem._listeners.click[0]({ stopPropagation() {} });
  let modalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  assert(modalRoot, 'Clicking 检查汉化更新 must open in-app modal immediately');
  assert.strictEqual(modalRoot.getAttribute('data-status'), 'loading');
  assert.strictEqual(checkCalls[0] && checkCalls[0].ui, 'modal');

  // Wait for checkForUpdates promise microtask to render engine update result
  await new Promise((resolve) => setImmediate(resolve));
  modalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  assert.strictEqual(modalRoot.getAttribute('data-status'), 'engine_update_available');
  assert(!modalRoot.textContent.includes('前往下载'), 'Modal must never display a manual browser download button');
  assert(modalRoot.querySelector('[data-antigravity-i18n-modal-pill="true"]').textContent.includes('已下载就绪'));
  assert(modalRoot.querySelector('[data-antigravity-i18n-modal-syncbar="true"]').textContent.includes('2026.12.18.093508'));
  const primaryBtn = modalRoot.querySelector('[data-antigravity-i18n-modal-primary="true"]');
  const skipBtn = modalRoot.querySelector('[data-antigravity-i18n-modal-skip="true"]');
  const laterBtn = modalRoot.querySelector('[data-antigravity-i18n-modal-later="true"]');
  assert.strictEqual(primaryBtn.textContent, '立即重启并更新');
  assert.strictEqual(skipBtn.textContent, '忽略此版本');
  assert.strictEqual(laterBtn.textContent, '稍后再说');

  // 2. Clicking primary CTA handles download/verify error inline and switches CTA to 重试更新
  primaryBtn._listeners.click[0]({ stopPropagation() {} });
  assert.strictEqual(primaryBtn.disabled, true);
  assert(primaryBtn.querySelector('[data-antigravity-i18n-modal-spinner="true"]'));
  assert.strictEqual(installCalls.length, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(primaryBtn.disabled, false);
  assert.strictEqual(primaryBtn.textContent, '重试更新');
  const errEl = modalRoot.querySelector('[data-antigravity-i18n-modal-error="true"]');
  assert(errEl && errEl.textContent.includes('HTTP 404'));

  // 3. Clicking retry with { status: 'restarting' } locks modal against Escape & shows restarting message
  nextInstallResult = { status: 'restarting', version: '1.2.0' };
  primaryBtn._listeners.click[0]({ stopPropagation() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(primaryBtn.disabled, true);
  assert(primaryBtn.textContent.includes('准备完成，正在重启'));
  for (const fn of [...keyListeners]) fn({ key: 'Escape', stopPropagation() {} });
  assert(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), 'Escape must not close modal while restarting');

  // 4. Force close & open non-ready modal -> click 忽略此版本 -> invokes dismissEngineUpdate & closes modal
  assert.strictEqual(sandbox.window.__antigravityCloseUpdateModal(true), true);
  assert.strictEqual(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), null);
  sandbox.window.__antigravityOpenUpdateModal({
    status: 'engine_update_available',
    currentEngineVersion: '1.0.0',
    engineUpdate: { engineVersion: '1.2.0', ready: false, dismissed: false, notes: '' }
  });
  modalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  assert.strictEqual(modalRoot.querySelector('[data-antigravity-i18n-modal-primary="true"]').textContent, '立即更新并重启');
  modalRoot.querySelector('[data-antigravity-i18n-modal-skip="true"]')._listeners.click[0]({ stopPropagation() {} });
  assert.deepStrictEqual(dismissCalls, ['1.2.0']);
  assert.strictEqual(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), null);

  // 5. Escape & backdrop click close unlocked modal cleanly + English mode renders English modal copy
  sandbox.window.__antigravitySetI18nEnabled(false);
  sandbox.window.__antigravityOpenUpdateModal({
    status: 'engine_update_available',
    currentEngineVersion: '1.0.0',
    engineUpdate: { engineVersion: '1.2.0', ready: true, dismissed: false, notes: 'English notes' }
  });
  modalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  assert.strictEqual(modalRoot.querySelector('[data-antigravity-i18n-modal-primary="true"]').textContent, 'Restart to Update');
  assert.strictEqual(modalRoot.querySelector('[data-antigravity-i18n-modal-pill="true"]').textContent, 'Ready');
  assert.strictEqual(keyListeners.length, baseKeyListeners + 1, 'Open modal must register document keydown Escape listener');
  for (const fn of [...keyListeners]) fn({ key: 'Escape', stopPropagation() {} });
  assert.strictEqual(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), null);
  assert.strictEqual(keyListeners.length, baseKeyListeners, 'Closing modal must clean up document keydown listener');

  sandbox.window.__antigravityOpenUpdateModal({ status: 'up_to_date', currentEngineVersion: '1.2.0', packVersion: '2026.12.18.093508' });
  modalRoot = body.querySelector('[data-antigravity-i18n-modal-root="true"]');
  modalRoot._listeners.click[0]({ target: modalRoot });
  assert.strictEqual(body.querySelector('[data-antigravity-i18n-modal-root="true"]'), null);
}

module.exports = { runDomLifecycleVerification, runMutationConvergenceVerification, runUpdateModalAsyncVerification };
