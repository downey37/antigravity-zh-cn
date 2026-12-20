/**
 * 在浏览器与插件沙箱环境中运行的确定性全量汉化引擎主调度器。
 * 通过 Function.prototype.toString() 与子模块工厂组装为独立 IIFE，零外部依赖、零首帧闪烁。
 */
function antigravityI18nBootstrap(
  EXACT_DICT,
  ATTR_DICT,
  PRESERVE_LIST,
  DYNAMIC_RULES_FACTORY,
  CONTEXT_RULES_FACTORY,
  SPLIT_TEXT_TRANSLATOR,
  INITIAL_OTA_RULES,
  BUILTIN_META
) {
  'use strict';

  if (window.__ANTIGRAVITY_I18N_INITIALIZED__) {
    if (typeof window.__antigravitySetAutoMtEnabled === 'function' && typeof window.__ANTIGRAVITY_I18N_AUTO_MT_ENABLED__ === 'boolean') {
      window.__antigravitySetAutoMtEnabled(window.__ANTIGRAVITY_I18N_AUTO_MT_ENABLED__);
    }
    if (typeof window.__antigravitySetUpdateBadgeState === 'function' && window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ && typeof window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ === 'object') {
      window.__antigravitySetUpdateBadgeState(window.__ANTIGRAVITY_I18N_UPDATE_BADGE__);
    }
    if (typeof window.__antigravitySetI18nEnabled === 'function' && typeof window.__ANTIGRAVITY_I18N_INITIAL_ENABLED__ === 'boolean') {
      window.__antigravitySetI18nEnabled(window.__ANTIGRAVITY_I18N_INITIAL_ENABLED__);
    } else if (window.__antigravityTranslateAll) {
      window.__antigravityTranslateAll();
    }
    return;
  }
  window.__ANTIGRAVITY_I18N_INITIALIZED__ = true;

  let I18N_ENABLED = typeof window !== 'undefined' ? window.__ANTIGRAVITY_I18N_INITIAL_ENABLED__ !== false : true;
  let AUTO_MT_ENABLED = typeof window !== 'undefined' ? window.__ANTIGRAVITY_I18N_AUTO_MT_ENABLED__ !== false : true;
  function normalizeUpdateBadgeState(raw) {
    if (!raw || typeof raw !== 'object') {
      return { hasUpdate: false, kind: '', engineUpdate: null, packUpdate: null, installingVersion: '' };
    }
    const engineUpdate = raw.engineUpdate && typeof raw.engineUpdate === 'object'
      ? {
          engineVersion: typeof raw.engineUpdate.engineVersion === 'string' ? raw.engineUpdate.engineVersion : '',
          minEngineVersion: typeof raw.engineUpdate.minEngineVersion === 'string' ? raw.engineUpdate.minEngineVersion : '',
          required: Boolean(raw.engineUpdate.required),
          ready: Boolean(raw.engineUpdate.ready),
          releaseUrl: typeof raw.engineUpdate.releaseUrl === 'string' ? raw.engineUpdate.releaseUrl : '',
          notes: typeof raw.engineUpdate.notes === 'string' ? raw.engineUpdate.notes : ''
        }
      : null;
    const packUpdate = raw.packUpdate && typeof raw.packUpdate === 'object'
      ? {
          packVersion: typeof raw.packUpdate.packVersion === 'string' ? raw.packUpdate.packVersion : '',
          builtAt: typeof raw.packUpdate.builtAt === 'string' ? raw.packUpdate.builtAt : '',
          dictCount: typeof raw.packUpdate.dictCount === 'number' ? raw.packUpdate.dictCount : 0,
          attrCount: typeof raw.packUpdate.attrCount === 'number' ? raw.packUpdate.attrCount : 0,
          notes: typeof raw.packUpdate.notes === 'string' ? raw.packUpdate.notes : ''
        }
      : null;
    const installingVersion = typeof raw.installingVersion === 'string' ? raw.installingVersion.trim() : '';
    const hasUpdate = Boolean(raw.hasUpdate && (engineUpdate || packUpdate || raw.kind));
    const kind = hasUpdate
      ? (typeof raw.kind === 'string' && raw.kind
        ? raw.kind
        : (engineUpdate ? (engineUpdate.required ? 'engine_required' : 'engine') : (packUpdate ? 'pack' : '')))
      : '';
    return {
      hasUpdate,
      kind,
      engineUpdate: hasUpdate ? engineUpdate : null,
      packUpdate: hasUpdate ? packUpdate : null,
      installingVersion
    };
  }
  let UPDATE_BADGE_STATE = normalizeUpdateBadgeState(
    typeof window !== 'undefined' ? window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ : null
  );
  let dictGeneration = 0;
  const CONTEXT_UPGRADE_ZH_SET = new Set([
    '新建', '无', '关闭思考', '请求审核', '全自动', '极速', '自动', '下一步', '上一步',
    '全机', '独立窗口', '读取操作', '返回', '视图', '原始文本', '已读取', '完成',
    '打开', '运行中', '全局', '必填', '恢复', '正在处理', '关闭', '显示', '取消录制',
    '置顶此会话', '取消置顶此会话', '跟随系统：'
  ]);
  const ORIG_TEXT = typeof WeakMap === 'function' ? new WeakMap() : null;
  const ORIG_ATTRS = typeof WeakMap === 'function' ? new WeakMap() : null;
  const LEXICAL_PRESET_PROMPTS = [
    {
      command: 'automation',
      en: 'Guide me through creating an automated task',
      zh: '引导我创建一个自动化任务'
    },
    {
      command: 'plugin',
      en: 'Create a plugin that ...',
      zh: '创建一个插件，功能是…'
    },
    {
      command: 'migrate-workflows',
      en: 'migrate my existing workflows to skills',
      zh: '将我现有的工作流迁移为技能'
    }
  ];
  const BOUND_LEXICAL_EDITORS = typeof WeakSet === 'function' ? new WeakSet() : null;
  const SYNCING_LEXICAL_EDITORS = typeof WeakSet === 'function' ? new WeakSet() : null;
  const LEXICAL_SCHEDULED = typeof WeakSet === 'function' ? new WeakSet() : null;
  let syncingLexicalChips = false;

  const AUTO_MT_MAX_CACHE = 500;
  const CORE_CACHE_MAX = 2000;
  const CORE_TRANS_CACHE = new Map();
  let cachedTitleBarToggle = null;
  let engineBooted = false;
  let recentProtoInserted = typeof WeakSet === 'function' ? new WeakSet() : null;
  let recentProtoResetScheduled = false;

  function markProtoInserted(target) {
    if (!recentProtoInserted || !target || typeof target !== 'object') return;
    recentProtoInserted.add(target);
    if (!recentProtoResetScheduled) {
      recentProtoResetScheduled = true;
      const reset = () => {
        recentProtoResetScheduled = false;
        recentProtoInserted = new WeakSet();
      };
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(reset);
      } else if (typeof Promise === 'function') {
        Promise.resolve().then(reset);
      } else {
        setTimeout(reset, 0);
      }
    }
  }

  function setBoundedMapEntry(map, key, val, maxSize) {
    if (!map.has(key) && map.size >= maxSize) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, val);
  }
  function normalizeKey(s) {
    return String(s)
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/\u2026/g, '...')
      .replace(/[\u00A0\u2007\u202F]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const PRESERVE_SET = new Set();
  const EXACT_MAP = new Map();
  const LOWER_EXACT = new Map();
  const NORM_EXACT = new Map();
  const NORM_LOWER = new Map();
  const ATTR_MAP = new Map();
  const NORM_ATTR = new Map();
  const NORM_ATTR_LOWER = new Map();
  let OTA_DYNAMIC_RULES = [];
  let HAS_NON_ASCII_OTA_RULES = false;

  function compileOtaRules(rawRules) {
    const compiled = [];
    let hasNonAscii = false;
    if (!Array.isArray(rawRules)) return { compiled, hasNonAscii };
    const limit = Math.min(rawRules.length, 200);
    for (let i = 0; i < limit; i++) {
      const r = rawRules[i];
      if (!r || typeof r !== 'object') continue;
      if (typeof r.pattern !== 'string' || !r.pattern || r.pattern.length > 240) continue;
      if (typeof r.replace !== 'string' || r.replace.length > 240) continue;
      const flags = r.flags === undefined ? 'i' : String(r.flags);
      if (!/^[iu]*$/.test(flags)) continue;
      if (/\([^)]*[+*][^)]*\)[+*{]/.test(r.pattern)) continue;
      try {
        const re = new RegExp(r.pattern, flags);
        const requireAscii = r.requireAscii !== false;
        if (!requireAscii) hasNonAscii = true;
        compiled.push({
          re,
          replace: r.replace,
          requireAscii
        });
      } catch (_) {}
    }
    return { compiled, hasNonAscii };
  }

  function rebuildDictIndexes(nextDict, nextAttrDict, nextPreserveList, nextRules) {
    CORE_TRANS_CACHE.clear();
    PRESERVE_SET.clear();
    if (Array.isArray(nextPreserveList)) {
      for (let i = 0; i < nextPreserveList.length; i++) {
        if (typeof nextPreserveList[i] === 'string' && nextPreserveList[i]) {
          PRESERVE_SET.add(nextPreserveList[i]);
        }
      }
    }

    EXACT_MAP.clear();
    LOWER_EXACT.clear();
    NORM_EXACT.clear();
    NORM_LOWER.clear();
    if (nextDict && typeof nextDict === 'object') {
      for (const [k, v] of Object.entries(nextDict)) {
        if (typeof v !== 'string' || PRESERVE_SET.has(k)) continue;
        EXACT_MAP.set(k, v);
        const lk = k.toLowerCase().trim();
        if (!LOWER_EXACT.has(lk)) LOWER_EXACT.set(lk, v);
        const nk = normalizeKey(k);
        if (nk) {
          if (!NORM_EXACT.has(nk)) NORM_EXACT.set(nk, v);
          const nkl = nk.toLowerCase();
          if (!NORM_LOWER.has(nkl)) NORM_LOWER.set(nkl, v);
        }
      }
    }

    ATTR_MAP.clear();
    NORM_ATTR.clear();
    NORM_ATTR_LOWER.clear();
    if (nextAttrDict && typeof nextAttrDict === 'object') {
      for (const [k, v] of Object.entries(nextAttrDict)) {
        if (typeof v !== 'string' || PRESERVE_SET.has(k)) continue;
        ATTR_MAP.set(k, v);
        const nk = normalizeKey(k);
        if (nk) {
          if (!NORM_ATTR.has(nk)) NORM_ATTR.set(nk, v);
          const nkl = nk.toLowerCase();
          if (!NORM_ATTR_LOWER.has(nkl)) NORM_ATTR_LOWER.set(nkl, v);
        }
      }
    }

    const compiledOta = compileOtaRules(nextRules);
    OTA_DYNAMIC_RULES = compiledOta.compiled;
    HAS_NON_ASCII_OTA_RULES = compiledOta.hasNonAscii;
    dictGeneration += 1;
  }

  rebuildDictIndexes(EXACT_DICT, ATTR_DICT, PRESERVE_LIST, INITIAL_OTA_RULES);
  window.__ANTIGRAVITY_I18N_META__ = BUILTIN_META && typeof BUILTIN_META === 'object' ? { ...BUILTIN_META } : { schemaVersion: 1 };
  window.__ANTIGRAVITY_I18N_PACK_VERSION__ = window.__ANTIGRAVITY_I18N_META__.packVersion || 'builtin';

  function lookupExact(trimmed, norm) {
    if (EXACT_MAP.has(trimmed)) return EXACT_MAP.get(trimmed);
    const lower = trimmed.toLowerCase();
    if (LOWER_EXACT.has(lower)) return LOWER_EXACT.get(lower);
    if (norm && NORM_EXACT.has(norm)) return NORM_EXACT.get(norm);
    const normLower = norm ? norm.toLowerCase() : '';
    if (normLower && NORM_LOWER.has(normLower)) return NORM_LOWER.get(normLower);
    return null;
  }

  const {
    DYNAMIC_RULES,
    translateClockTime,
    translateCompactRelativeTime,
    translateCompactDuration,
    translateCompactExecutionDuration,
    translateRuntimeStatusText,
    translateModelWithEffort,
    translateModelParenEffort
  } = DYNAMIC_RULES_FACTORY({ normalizeKey, lookupExact });

  function buildDynamicRuleIndex(rules) {
    const wordBuckets = new Map();
    const digitRules = [];
    const fallbackRules = [];
    const addWord = (w, item) => {
      const k = w.toLowerCase();
      let arr = wordBuckets.get(k);
      if (!arr) {
        arr = [];
        wordBuckets.set(k, arr);
      }
      arr.push(item);
    };
    for (let i = 0; i < rules.length; i++) {
      const item = rules[i];
      const src = item.re.source;
      const wm = src.match(/^\^([A-Za-z][A-Za-z0-9_]*)(?:\\s| |:|\\b|\(|\/|\.|,|'|\\\.|\?|\$)/);
      if (wm && src[1 + wm[1].length] !== '?') {
        addWord(wm[1], item);
        continue;
      }
      const bm = src.match(/^\^\((?:\?:)?([A-Za-z]+(?:\|[A-Za-z]+)+)\)(?:\\s| |:|\\b|\(|\/|\.|,|\\\.)/);
      if (bm) {
        const branches = bm[1].split('|');
        for (let b = 0; b < branches.length; b++) {
          addWord(branches[b], item);
        }
        continue;
      }
      if (/^\^\(\\d|^\^\\d|^\^\\\+\(\\d/.test(src)) {
        digitRules.push(item);
        continue;
      }
      fallbackRules.push(item);
    }
    return { wordBuckets, digitRules, fallbackRules };
  }

  function matchDynamicRuleIndex(index, text) {
    let primary = null;
    const ch = text.charCodeAt(0);
    if ((ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)) {
      const m = text.match(/^[A-Za-z][A-Za-z0-9_]*/);
      if (m) primary = index.wordBuckets.get(m[0].toLowerCase()) || null;
    } else if ((ch >= 48 && ch <= 57) || (ch === 43 && text.charCodeAt(1) >= 48 && text.charCodeAt(1) <= 57)) {
      primary = index.digitRules;
    }
    const fb = index.fallbackRules;
    let i = 0;
    let j = 0;
    const pLen = primary ? primary.length : 0;
    const fLen = fb.length;
    while (i < pLen || j < fLen) {
      const item = (i < pLen && (j >= fLen || primary[i].idx <= fb[j].idx))
        ? primary[i++]
        : fb[j++];
      if (item.re.test(text)) {
        const res = text.replace(item.re, item.rep);
        if (res !== text) return res;
      }
    }
    return null;
  }

  const parenRuleItems = [];
  const nonParenRuleItems = [];
  for (let i = 0; i < DYNAMIC_RULES.length; i++) {
    const r = DYNAMIC_RULES[i];
    const item = { idx: i, re: r[0], rep: r[1] };
    if (r[0].source.indexOf('\\(') !== -1) {
      parenRuleItems.push(item);
    } else {
      nonParenRuleItems.push(item);
    }
  }
  const PAREN_RULE_INDEX = buildDynamicRuleIndex(parenRuleItems);
  const NON_PAREN_RULE_INDEX = buildDynamicRuleIndex(nonParenRuleItems);
  const {
    isNewBadgeContext,
    isGroupByNoneContext,
    isThinkingNoneContext,
    isPermissionPresetContext,
    shouldIgnoreElement,
    shouldIgnoreTextParent,
    shouldIgnoreAttrElement,
    isSwarmContext,
    isRelativeTimestampContext,
    isElapsedDurationContext,
    isExecutionElapsedContext,
    isRuntimeStatusContext,
    isModelEffortContext,
    isModelLabelContext,
    isAutomationScheduleContext,
    getAutomationWeekdayShortLabel,
    isAutomationListRowContext,
    isAutomationEnvironmentContext,
    isAutomationStandaloneContext,
    isAutomationReadsContext,
    isAutomationDetailOrListContext,
    isBrowserBackContext,
    isWizardBackContext,
    isTitleMenuBarContext,
    isActionButtonContext,
    isCarouselNavContext,
    isMediaModalNavContext,
    isCodeBlockRawContext,
    isCredentialHeaderContext,
    isPermissionActionReadContext,
    isDoneStatusContext,
    isSideQuestionOpenStatusContext,
    isPrOpenStateContext,
    isApiKeyActiveContext,
    isAgentAvailabilityActiveContext,
    isCloudRegionGlobalContext,
    getContextualToLabel,
    isSystemPermissionRequiredContext,
    isWindowControlRestoreContext,
    getWorkingContextLabel,
    isDismissIgnoreContext,
    isSideQuestionOriginShowContext,
    isVoiceCancelRecordingContext,
    isPinConversationOnlyContext,
    isSnoozeTomorrowTimeContext,
    isContextUsageFreeContext,
    isLiveTurnSpeakerContext,
    isComputerConfirmationCardContext,
    isSnoozeNowBadgeContext,
    isSidecarBuiltinBadgeContext,
    getSettingsPageSubtitleContainer,
    isAutoMtEligibleContext,
    isPluginDetailMarkdownContext
  } = CONTEXT_RULES_FACTORY();

  const TARGET_ATTRS = [
    'title',
    'aria-label',
    'placeholder',
    'data-placeholder',
    'data-tooltip',
    'data-tooltip-content',
    'data-tooltip-title',
    'data-tip',
    'data-title',
    'data-hint',
    'data-label',
    'data-description',
    'data-original-title',
    'data-slot-out',
    'tooltip',
    'alt'
  ];

  function translateContextSensitiveToken(norm, leadWs, trailWs, contextEl) {
    const normLower = norm.toLowerCase();

    // 自动化页 "+ New" 创建按钮固定译为“新建”；模型选择器 / 插件卡片新功能徽章译为“新”
    if ((normLower === 'new' || norm === '新') && contextEl && contextEl.closest && contextEl.closest('[data-testid="sidecar-new-button"]')) {
      return leadWs + '新建' + trailWs;
    }
    if ((normLower === 'new' || norm === '新建') && isNewBadgeContext(contextEl)) {
      return leadWs + '新' + trailWs;
    }

    // "None" 根据所在菜单上下文区分：“分组方式”为“不分组”，思考深度选择器为“关闭思考”，其余默认为“无”
    if (
      normLower === 'none' ||
      norm === '关闭思考' ||
      (norm === '无' && (isGroupByNoneContext(contextEl) || isThinkingNoneContext(contextEl)))
    ) {
      if (isGroupByNoneContext(contextEl)) {
        return leadWs + '不分组' + trailWs;
      }
      if (isThinkingNoneContext(contextEl)) {
        return leadWs + '关闭思考' + trailWs;
      }
      if (norm === '关闭思考') {
        return leadWs + '无' + trailWs;
      }
    }

    // 权限预设选择器中为模式标题附带括号英文原词（“默认”保持纯中文），其余位置保持纯中文
    if (
      (
        normLower === 'request review' || normLower === 'require review' || norm === '请求审核' ||
        normLower === 'turbo' || norm === '极速' || norm === '全自动' ||
        normLower === 'auto' || norm === '自动'
      ) &&
      isPermissionPresetContext(contextEl)
    ) {
      if (normLower === 'request review' || normLower === 'require review' || norm === '请求审核') {
        return leadWs + '请求审核 (Request Review)' + trailWs;
      }
      if (normLower === 'turbo' || norm === '极速' || norm === '全自动') {
        return leadWs + '极速 (Turbo)' + trailWs;
      }
      if (normLower === 'auto' || norm === '自动') {
        return leadWs + '自动 (Auto)' + trailWs;
      }
    }

    // 自动化自定义定时编辑器上下文（先按廉价字符串模式过滤，命中后再遍历 DOM）
    if (
      norm === 'M' || norm === 'T' || norm === 'W' || norm === 'F' || norm === 'S' ||
      normLower === 'hours' || normLower === 'week' || normLower === 'month' ||
      normLower === 'on' || normLower === 'on the' || normLower === 'at' ||
      /^\d{1,2}(?:st|nd|rd|th)$/i.test(norm) ||
      /^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(norm)
    ) {
      if (isAutomationScheduleContext(contextEl)) {
        if (norm === 'M' || norm === 'T' || norm === 'W' || norm === 'F' || norm === 'S') {
          const dayZh = getAutomationWeekdayShortLabel(contextEl);
          if (dayZh) return leadWs + dayZh + trailWs;
        }
        if (normLower === 'hours') return leadWs + '小时' + trailWs;
        if (normLower === 'week') return leadWs + '周' + trailWs;
        if (normLower === 'month') return leadWs + '月' + trailWs;
        if (normLower === 'on') {
          return leadWs + (contextEl && contextEl.closest && contextEl.closest('[data-testid="schedule-custom"]') ? '星期' : '的') + trailWs;
        }
        if (normLower === 'on the') return leadWs + '的' + trailWs;
        if (normLower === 'at') return leadWs + '时间' + trailWs;
        const ordMatch = norm.match(/^(\d{1,2})(?:st|nd|rd|th)$/i);
        if (ordMatch) {
          const dayNum = Number(ordMatch[1]);
          if (dayNum >= 1 && dayNum <= 31) {
            return leadWs + `${dayNum} 日` + trailWs;
          }
        }
        if (/^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(norm)) {
          return leadWs + translateClockTime(norm) + trailWs;
        }
      }
      if (/^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(norm) && isSnoozeTomorrowTimeContext(contextEl)) {
        return leadWs + translateClockTime(norm) + trailWs;
      }
    }

    // 自动化列表窄屏标签："Next" -> "下次"，"Last" -> "上次"，"builtin" -> "内置"
    if ((normLower === 'next' || norm === '下一步' || normLower === 'last' || normLower === 'builtin') && isAutomationListRowContext(contextEl)) {
      if (normLower === 'next' || norm === '下一步') {
        return leadWs + '下次' + trailWs;
      }
      if (normLower === 'builtin') {
        return leadWs + '内置' + trailWs;
      }
      return leadWs + '上次' + trailWs;
    }

    // 自动化云端环境："Machine" -> "运行云端主机"
    if ((normLower === 'machine' || norm === '全机') && isAutomationEnvironmentContext(contextEl)) {
      return leadWs + '运行云端主机' + trailWs;
    }

    // 自动化项目选择器："Standalone" -> "独立运行"
    if ((normLower === 'standalone' || norm === '独立窗口') && isAutomationStandaloneContext(contextEl)) {
      return leadWs + '独立运行' + trailWs;
    }

    // 自动化详情页读取标签："Reads" -> "可读取"
    if ((normLower === 'reads' || norm === '读取操作') && isAutomationReadsContext(contextEl)) {
      return leadWs + '可读取' + trailWs;
    }

    // 自动化详情/列表中的任务删除无障碍标签："Delete <name>" -> "删除 <name>"（静态词典已收录项优先走词典）
    if (norm.startsWith('Delete ') && !lookupExact(norm, norm) && isAutomationDetailOrListContext(contextEl)) {
      const delMatch = norm.match(/^Delete\s+(.+)$/);
      if (delMatch) {
        return leadWs + `删除 ${delMatch[1]}` + trailWs;
      }
    }

    // 1. "Back": 浏览器后退 / 向导上一步 / 其余返回
    if (normLower === 'back' || norm === '返回') {
      if (isBrowserBackContext(contextEl)) return leadWs + '后退' + trailWs;
      if (isWizardBackContext(contextEl)) return leadWs + '上一步' + trailWs;
    }

    // 2. "View": 动作按钮译为“查看”，顶部菜单栏保持“视图”
    if (normLower === 'view' || norm === '视图') {
      if (isTitleMenuBarContext(contextEl)) return leadWs + '视图' + trailWs;
      if (isActionButtonContext(contextEl)) return leadWs + '查看' + trailWs;
    }

    // 3. "Next" / "Previous": 轮播图（下一张/上一张）、媒体弹窗（下一个/上一个）
    if (normLower === 'next' || norm === '下一步') {
      if (isCarouselNavContext(contextEl)) return leadWs + '下一张' + trailWs;
      if (isMediaModalNavContext(contextEl)) return leadWs + '下一个' + trailWs;
    }
    if (normLower === 'previous' || norm === '上一步') {
      if (isCarouselNavContext(contextEl)) return leadWs + '上一张' + trailWs;
      if (isMediaModalNavContext(contextEl)) return leadWs + '上一个' + trailWs;
    }

    // 4. "Raw": 代码块预览切换译为“源码”，文件视图默认“原始文本”
    if ((normLower === 'raw' || norm === '原始文本') && isCodeBlockRawContext(contextEl)) {
      return leadWs + '源码' + trailWs;
    }

    // 5. "Header": HTTP 凭据认证方式译为“标头”（侧栏无障碍属性由 ATTR_DICT 译为“标题栏”）
    if (normLower === 'header' && isCredentialHeaderContext(contextEl)) {
      return leadWs + '标头' + trailWs;
    }

    // 6. "Read": GitHub 权限勾选框/动作下拉译为“读取”，已完成工具步骤保持“已读取”
    if ((normLower === 'read' || norm === '已读取') && isPermissionActionReadContext(contextEl)) {
      return leadWs + '读取' + trailWs;
    }

    // 7. "Done": 非按钮状态标签/步骤计划/工具组译为“已完成”，动作按钮保持“完成”
    if ((normLower === 'done' || norm === '完成') && isDoneStatusContext(contextEl)) {
      return leadWs + '已完成' + trailWs;
    }

    // 8. "Open": 临时提问列表行状态译为“已打开”，PR 审阅图标 sr-only 译为“已开启”
    if (normLower === 'open' || norm === '打开') {
      if (isSideQuestionOpenStatusContext(contextEl)) return leadWs + '已打开' + trailWs;
      if (isPrOpenStateContext(contextEl)) return leadWs + '已开启' + trailWs;
    }

    // 9. "Active": API Key 徽章译为“使用中”，智能体在线状态点译为“可用”
    if (normLower === 'active' || norm === '运行中') {
      if (isApiKeyActiveContext(contextEl)) return leadWs + '使用中' + trailWs;
      if (isAgentAvailabilityActiveContext(contextEl)) return leadWs + '可用' + trailWs;
    }

    // 10. "Global": Google Cloud 区域单选框译为“全球”，其余作用域保持“全局”
    if ((normLower === 'global' || norm === '全局') && isCloudRegionGlobalContext(contextEl)) {
      return leadWs + '全球' + trailWs;
    }

    // 11. "To"（区分大小写）: 仅在电脑操控确认卡（收件人）与上传权限详情（目标）触发，绝不误伤普通英文
    if (norm === 'To') {
      const toZh = getContextualToLabel(contextEl);
      if (toZh) return leadWs + toZh + trailWs;
    }

    // 12. "Required": macOS 系统权限状态徽章译为“必需”，表单保持“必填”
    if ((normLower === 'required' || norm === '必填') && isSystemPermissionRequiredContext(contextEl)) {
      return leadWs + '必需' + trailWs;
    }

    // 13. "Restore": 窗口控制最大化/还原按钮译为“还原”，归档会话保持“恢复”
    if ((normLower === 'restore' || norm === '恢复') && isWindowControlRestoreContext(contextEl)) {
      return leadWs + '还原' + trailWs;
    }

    // 14. "Working": 子智能体分组标题“运行中”、收件箱分区/Feed 状态胶囊“进行中”，运行态保持“正在处理”
    if (normLower === 'working' || norm === '正在处理') {
      const workZh = getWorkingContextLabel(contextEl);
      if (workZh) return leadWs + workZh + trailWs;
    }

    // 15. "Dismiss": 电脑操控确认/停止提示译为“忽略”，其余横幅/Toast 保持“关闭”
    if ((normLower === 'dismiss' || norm === '关闭') && isDismissIgnoreContext(contextEl)) {
      return leadWs + '忽略' + trailWs;
    }

    // 16. "Show": 临时提问来源跳转按钮译为“查看”
    if ((normLower === 'show' || norm === '显示') && isSideQuestionOriginShowContext(contextEl)) {
      return leadWs + '查看' + trailWs;
    }

    // 17. "Cancel recording": 语音听写条译为“取消录音”，快捷键录制保持“取消录制”
    if ((normLower === 'cancel recording' || norm === '取消录制') && isVoiceCancelRecordingContext(contextEl)) {
      return leadWs + '取消录音' + trailWs;
    }

    // 18. "Pin/Unpin This Conversation": 与“置顶整个项目/工作区”并列菜单中译为“仅置顶此会话/仅取消置顶此会话”
    if ((normLower === 'pin this conversation' || norm === '置顶此会话') && isPinConversationOnlyContext(contextEl)) {
      return leadWs + '仅置顶此会话' + trailWs;
    }
    if ((normLower === 'unpin this conversation' || norm === '取消置顶此会话') && isPinConversationOnlyContext(contextEl)) {
      return leadWs + '仅取消置顶此会话' + trailWs;
    }

    // 19. 高歧义单字安全限定消歧（上下文用量 Free、实时语音说话人 You、电脑操控确认卡 Control/In、延后徽章/Swarm Now、Swarm system:）
    if (norm === 'Free' && isContextUsageFreeContext(contextEl)) {
      return leadWs + '剩余可用' + trailWs;
    }
    if (norm === 'You' && isLiveTurnSpeakerContext(contextEl)) {
      return leadWs + '你' + trailWs;
    }
    if ((norm === 'Control' || norm === 'In') && isComputerConfirmationCardContext(contextEl)) {
      return leadWs + (norm === 'Control' ? '控件' : '所在位置') + trailWs;
    }
    if (norm === 'Now') {
      if (isSnoozeNowBadgeContext(contextEl)) return leadWs + '现在' + trailWs;
      if (isSwarmContext(contextEl)) return leadWs + '当前' + trailWs;
    }
    if ((normLower === 'system:' || norm === '跟随系统：') && isSwarmContext(contextEl)) {
      return leadWs + '系统：' + trailWs;
    }
    if (norm === 'builtin' && isSidecarBuiltinBadgeContext(contextEl)) {
      return leadWs + '内置' + trailWs;
    }

    return null;
  }

  const SHORTCUT_SUFFIX_RE =
    /^(.+?)\s*\(((?:Enter|Esc|Escape|Tab|Space|Return|Backspace|Delete|Del|\u23ce|[\u2318\u2303\u2325\u21e7]+(?:\s*[^\s()]+)?|(?:Ctrl|Alt|Shift|Cmd|Meta|Win|Opt|Option|Super)(?:\s*[+\-]\s*[^\s()]+)+|F\d{1,2}))\)$/i;
  const CONTEXT_PATTERN_RE =
    /^(?:To|From|Editing|Reading|Listing|Searching|Running|Waiting on)\s+|\b(?:Extra\s+High|XHigh|Minimal|Low|Medium|High|Extra|Max)\b|\((?:unavailable|latest)\)|\u00b7/i;
  const MODEL_EFFORT_HINT_RE = /\b(?:Extra\s+High|XHigh|Minimal|Low|Medium|High|Extra|Max)\b/i;

  function translateCoreDynamic(norm, contextEl) {
    // 1.5 显式带括号的动态规则优先匹配（分桶索引，包含可选/分支括号规则）
    const parenHit = matchDynamicRuleIndex(PAREN_RULE_INDEX, norm);
    if (parenHit !== null) return parenHit;

    const hasParen = norm.indexOf('(') !== -1;
    if (hasParen) {
      // 1.8 键盘快捷键括号后缀优先拆分
      const shortcutSuffixMatch = norm.match(SHORTCUT_SUFFIX_RE);
      if (shortcutSuffixMatch) {
        const baseRaw = shortcutSuffixMatch[1].trim();
        const keyRaw = shortcutSuffixMatch[2].trim();
        if (baseRaw && !PRESERVE_SET.has(baseRaw)) {
          const baseZh = translateString(baseRaw, contextEl);
          if (baseZh && baseZh !== baseRaw) {
            return `${baseZh} (${keyRaw})`;
          }
        }
      }
    }

    // 2. 动态模板正则匹配（非括号规则分桶索引 + 云端 OTA 声明式正则规则）
    const dynHit = matchDynamicRuleIndex(NON_PAREN_RULE_INDEX, norm);
    if (dynHit !== null) return dynHit;

    const hasCjk = /[\u4e00-\u9fff]/.test(norm);
    for (let i = 0; i < OTA_DYNAMIC_RULES.length; i++) {
      const rule = OTA_DYNAMIC_RULES[i];
      if (rule.requireAscii && hasCjk) continue;
      if (rule.re.test(norm)) {
        const res = norm.replace(rule.re, rule.replace);
        if (res !== norm) return res;
      }
    }

    // 2.5 通用括号后缀拆分匹配（要求括号前有空白、内部非中文，且避免对自带括号的译文二次叠加）
    if (hasParen && !hasCjk && norm.endsWith(')')) {
      const parenSuffixMatch = norm.match(/^(.+?)\s+\(([^()]+)\)$/);
      if (parenSuffixMatch) {
        const baseRaw = parenSuffixMatch[1].trim();
        const innerRaw = parenSuffixMatch[2].trim();
        if (baseRaw && !PRESERVE_SET.has(baseRaw) && !/[\u4e00-\u9fff]/.test(innerRaw)) {
          let baseZh = lookupExact(baseRaw, baseRaw);
          if (!baseZh && baseRaw.indexOf('(') !== -1) {
            baseZh = matchDynamicRuleIndex(PAREN_RULE_INDEX, baseRaw);
          }
          if (!baseZh) {
            baseZh = matchDynamicRuleIndex(NON_PAREN_RULE_INDEX, baseRaw);
          }
          if (baseZh && baseZh !== baseRaw && !/[()（）]/.test(baseZh)) {
            const innerZh = lookupExact(innerRaw, innerRaw) || innerRaw;
            return `${baseZh} (${innerZh})`;
          }
        }
      }
    }
    return null;
  }

  function translatePunctuationStem(norm) {
    if (norm.endsWith('...')) {
      const stem = norm.slice(0, -3).trim();
      const stemHit = stem ? lookupExact(stem, stem) : null;
      if (stemHit) {
        const hasEllipsis = stemHit.endsWith('...') || stemHit.endsWith('…');
        return stemHit + (hasEllipsis ? '' : '…');
      }
    } else if (norm.endsWith('.')) {
      const stem = norm.slice(0, -1).trim();
      const stemHit = stem ? lookupExact(stem, stem) : null;
      if (stemHit) {
        const hasEnd = /[。！？.!?]$/.test(stemHit);
        return stemHit + (hasEnd ? '' : '。');
      }
    } else if (norm.endsWith(':')) {
      const stem = norm.slice(0, -1).trim();
      const stemHit = stem ? lookupExact(stem, stem) : null;
      if (stemHit) {
        const hasColon = /[：:]$/.test(stemHit);
        return stemHit + (hasColon ? '' : '：');
      }
    }
    return null;
  }

  function translateString(str, contextEl) {
    if (!str || typeof str !== 'string') return str;
    const wsMatch = str.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const leadWs = wsMatch ? wsMatch[1] : '';
    const trimmed = wsMatch ? wsMatch[2] : str.trim();
    const trailWs = wsMatch ? wsMatch[3] : '';
    if (!trimmed) return str;

    const norm = normalizeKey(trimmed);
    if (!norm || /^[\d\s.,:%+\-*/()[\]{}<>=!@#$%^&*_~`|\\/?]+$/.test(norm)) {
      return str;
    }

    if (PRESERVE_SET.has(trimmed) || PRESERVE_SET.has(norm)) {
      return str;
    }

    const ctxHit = translateContextSensitiveToken(norm, leadWs, trailWs, contextEl);
    if (ctxHit !== null) {
      return ctxHit;
    }

    // 无英文字母的文本（如已汉化中文、纯符号等）无需进入英文词典与 450+ 正则管线
    if (!/[A-Za-z]/.test(norm) && !HAS_NON_ASCII_OTA_RULES) {
      return str;
    }

    // 紧凑耗时与相对时间仅在 "now" 或数字开头时触发上下文 DOM 检查
    const firstCh = norm.charCodeAt(0);
    if (norm === 'now' || (firstCh >= 48 && firstCh <= 57)) {
      if (isExecutionElapsedContext(contextEl)) {
        const execDurZh = translateCompactExecutionDuration(norm);
        if (execDurZh) {
          return leadWs + execDurZh + trailWs;
        }
      }
      if (isRelativeTimestampContext(contextEl)) {
        const relZh = translateCompactRelativeTime(norm);
        if (relZh) {
          return leadWs + relZh + trailWs;
        }
      }
      if (isElapsedDurationContext(contextEl)) {
        const durZh = translateCompactDuration(norm);
        if (durZh) {
          return leadWs + durZh + trailWs;
        }
      }
    }

    // 1. 精确 / 大小写不敏感 / Unicode 归一化查表
    const direct = lookupExact(trimmed, norm);
    if (direct) {
      const effectiveTrailWs = (/^[ \t]+$/.test(trailWs) && /[：。！？，、]$/.test(direct)) ? '' : trailWs;
      return leadWs + direct + effectiveTrailWs;
    }

    const mayBeContextDependent = CONTEXT_PATTERN_RE.test(norm);
    if (!mayBeContextDependent && CORE_TRANS_CACHE.has(norm)) {
      const cached = CORE_TRANS_CACHE.get(norm);
      return cached === null ? str : (leadWs + cached + trailWs);
    }

    // 1.2 模型选择器中合并展示的“模型名 + 思考深度”组合文案（Orchestrator 行与底部模型选择触发器）
    if (MODEL_EFFORT_HINT_RE.test(norm) && isModelEffortContext(contextEl)) {
      const modelEffortZh = translateModelWithEffort(norm);
      if (modelEffortZh && modelEffortZh !== norm) {
        return leadWs + modelEffortZh + trailWs;
      }
    }

    // 1.3 模型选择器中括号形式思考深度及环境后缀标签（如 "GPT-OSS 120B (Medium)" / "Gemini 4 Carbon · This computer"）
    if (
      (norm.indexOf('\u00b7') !== -1 ||
        (norm.indexOf('(') !== -1 && (MODEL_EFFORT_HINT_RE.test(norm) || /\((?:unavailable|latest)\)/i.test(norm)))) &&
      isModelLabelContext(contextEl)
    ) {
      const modelParenZh = translateModelParenEffort(norm);
      if (modelParenZh && modelParenZh !== norm) {
        return leadWs + modelParenZh + trailWs;
      }
    }

    const coreDynHit = translateCoreDynamic(norm, contextEl);
    if (coreDynHit !== null) {
      if (!mayBeContextDependent) {
        setBoundedMapEntry(CORE_TRANS_CACHE, norm, coreDynHit, CORE_CACHE_MAX);
      }
      return leadWs + coreDynHit + trailWs;
    }

    // Swarm 面板专属上下文短语
    if (/^(?:To|From)\s+/i.test(norm) && isSwarmContext(contextEl)) {
      if (/^To\s+(.+)$/i.test(norm)) {
        return leadWs + norm.replace(/^To\s+(.+)$/i, '发送给 $1') + trailWs;
      }
      if (/^From\s+(.+)$/i.test(norm)) {
        return leadWs + norm.replace(/^From\s+(.+)$/i, '来自 $1') + trailWs;
      }
    }

    // 运行时状态栏专属动态动作短语（Editing/Reading/Listing/Searching/Running/Waiting on）
    if (/^(?:Editing|Reading|Listing|Searching|Running|Waiting on)\s+/.test(norm) && isRuntimeStatusContext(contextEl)) {
      const runtimeZh = translateRuntimeStatusText(norm);
      if (runtimeZh && runtimeZh !== norm) {
        return leadWs + runtimeZh + trailWs;
      }
    }

    // 3. 标点容错匹配
    const lastCh = norm.charCodeAt(norm.length - 1);
    if (lastCh === 46 || lastCh === 58) {
      const stemOut = translatePunctuationStem(norm);
      if (stemOut !== null) {
        if (!mayBeContextDependent) {
          setBoundedMapEntry(CORE_TRANS_CACHE, norm, stemOut, CORE_CACHE_MAX);
        }
        return leadWs + stemOut + trailWs;
      }
    }

    if (!mayBeContextDependent) {
      setBoundedMapEntry(CORE_TRANS_CACHE, norm, null, CORE_CACHE_MAX);
    }
    return str;
  }

  const AUTO_MT_MEM_CACHE = new Map();
  const AUTO_MT_PENDING = new Map();
  const AUTO_MT_FAILED_UNTIL = new Map();

  function isAutoMtCandidateText(norm) {
    if (!norm || norm.length < 4 || norm.length > 600) return false;
    if (/[\u4e00-\u9fff]/.test(norm) || PRESERVE_SET.has(norm)) return false;
    if (!/[A-Za-z]{2,}[\s/-]+[A-Za-z]{2,}/.test(norm)) return false;
    if (/^(?:https?:\/\/|[A-Za-z]:\\|\/[\w.-]+\/|\{[\s\S]*\}|\[[\s\S]*\])/.test(norm)) return false;
    return true;
  }

  function applyTextTranslation(node, currentVal, nextVal, fromSplit, fromAutoMt) {
    if (nextVal === currentVal) return;
    if (ORIG_TEXT) {
      const prev = ORIG_TEXT.get(node);
      const trueOrig = prev && currentVal === prev.translated ? prev.orig : currentVal;
      ORIG_TEXT.set(node, {
        orig: trueOrig,
        translated: nextVal,
        gen: dictGeneration,
        fromSplit: Boolean(fromSplit),
        fromAutoMt: Boolean(fromAutoMt)
      });
    }
    node.nodeValue = nextVal;
  }

  function maybeTranslateDynamicAnnouncement(node, val, parent) {
    if (!I18N_ENABLED || !AUTO_MT_ENABLED) return false;
    if (!isAutoMtEligibleContext(parent)) return false;
    const wsMatch = val.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const leadWs = wsMatch ? wsMatch[1] : '';
    const trimmed = wsMatch ? wsMatch[2] : val.trim();
    const trailWs = wsMatch ? wsMatch[3] : '';
    if (!trimmed) return false;
    const norm = normalizeKey(trimmed);
    if (!isAutoMtCandidateText(norm)) return false;

    if (AUTO_MT_MEM_CACHE.has(norm)) {
      const cachedZh = AUTO_MT_MEM_CACHE.get(norm);
      if (cachedZh && cachedZh !== norm) {
        applyTextTranslation(node, val, leadWs + cachedZh + trailWs, false, true);
        return true;
      }
      return false;
    }

    const otaBridge = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
    if (!otaBridge || typeof otaBridge.translateDynamicText !== 'function') return false;
    if ((AUTO_MT_FAILED_UNTIL.get(norm) || 0) > Date.now()) return false;

    let waiters = AUTO_MT_PENDING.get(norm);
    const isNewRequest = !waiters;
    if (!waiters) {
      waiters = [];
      AUTO_MT_PENDING.set(norm, waiters);
    }
    if (!waiters.some((w) => w.node === node)) {
      waiters.push({ node, origVal: val, leadWs, trailWs });
    }

    if (isNewRequest) {
      try {
        Promise.resolve(otaBridge.translateDynamicText(norm))
          .then((res) => {
            const pendingWaiters = AUTO_MT_PENDING.get(norm) || [];
            AUTO_MT_PENDING.delete(norm);
            if (res && res.status === 'ok' && typeof res.translated === 'string') {
              const zh = res.translated.trim();
              if (zh && zh !== norm) {
                setBoundedMapEntry(AUTO_MT_MEM_CACHE, norm, zh, AUTO_MT_MAX_CACHE);
                if (I18N_ENABLED && AUTO_MT_ENABLED) {
                  for (let i = 0; i < pendingWaiters.length; i++) {
                    const w = pendingWaiters[i];
                    if (w && w.node && w.node.isConnected !== false && w.node.nodeValue === w.origVal) {
                      applyTextTranslation(w.node, w.origVal, w.leadWs + zh + w.trailWs, false, true);
                    }
                  }
                }
                return;
              }
            }
            if (!res || res.status !== 'disabled') {
              setBoundedMapEntry(AUTO_MT_FAILED_UNTIL, norm, Date.now() + 60000, AUTO_MT_MAX_CACHE);
            }
          })
          .catch(() => {
            AUTO_MT_PENDING.delete(norm);
            setBoundedMapEntry(AUTO_MT_FAILED_UNTIL, norm, Date.now() + 60000, AUTO_MT_MAX_CACHE);
          });
      } catch (_) {
        AUTO_MT_PENDING.delete(norm);
        setBoundedMapEntry(AUTO_MT_FAILED_UNTIL, norm, Date.now() + 60000, AUTO_MT_MAX_CACHE);
      }
    }
    return false;
  }

  function applyAttrTranslation(node, attr, currentVal, nextVal) {
    if (nextVal === currentVal) return;
    if (ORIG_ATTRS) {
      let attrMap = ORIG_ATTRS.get(node);
      if (!attrMap) {
        attrMap = new Map();
        ORIG_ATTRS.set(node, attrMap);
      }
      const prev = attrMap.get(attr);
      const trueOrig = prev && currentVal === prev.translated ? prev.orig : currentVal;
      attrMap.set(attr, { orig: trueOrig, translated: nextVal, gen: dictGeneration });
    }
    node.setAttribute(attr, nextVal);
  }

  function translateAttrValue(node, val) {
    const trimmed = val.trim();
    const nk = normalizeKey(val);
    if (PRESERVE_SET.has(trimmed) || (nk && PRESERVE_SET.has(nk))) return val;
    if (nk) {
      const leadWs = val.match(/^\s*/)[0];
      const trailWs = val.match(/\s*$/)[0];
      const ctxHit = translateContextSensitiveToken(nk, leadWs, trailWs, node);
      if (ctxHit !== null) return ctxHit;
    }
    const attrHit =
      (ATTR_MAP.has(val) ? ATTR_MAP.get(val) : null) ||
      (nk ? NORM_ATTR.get(nk) || NORM_ATTR_LOWER.get(nk.toLowerCase()) : null);
    if (attrHit) return attrHit;
    return translateString(val, node);
  }

  function translateElementAttrs(node) {
    if (!I18N_ENABLED || !node || node.nodeType !== 1 || isInjectedI18nControl(node) || shouldIgnoreAttrElement(node)) return;
    const prevMap = ORIG_ATTRS ? ORIG_ATTRS.get(node) : null;
    for (let i = 0; i < TARGET_ATTRS.length; i++) {
      const attr = TARGET_ATTRS[i];
      if (!node.hasAttribute || !node.hasAttribute(attr)) continue;
      const val = node.getAttribute(attr);
      if (!val) continue;
      const prev = prevMap ? prevMap.get(attr) : null;
      if (prev && val === prev.translated) {
        if (prev.gen === dictGeneration) {
          if (!CONTEXT_UPGRADE_ZH_SET.has(val.trim())) continue;
          const ctxNext = translateAttrValue(node, val);
          if (ctxNext !== val) {
            applyAttrTranslation(node, attr, val, ctxNext);
          }
          continue;
        }
        const retrans = translateAttrValue(node, prev.orig);
        if (retrans !== prev.orig && retrans !== val) {
          applyAttrTranslation(node, attr, val, retrans);
        } else {
          prev.gen = dictGeneration;
        }
        continue;
      }
      const nextVal = translateAttrValue(node, val);
      if (nextVal !== val) {
        applyAttrTranslation(node, attr, val, nextVal);
      }
    }
  }

  function isTrailingNodeInContainer(node, container) {
    let cur = node;
    while (cur && cur !== container) {
      let next = cur.nextSibling;
      while (next) {
        if (next.nodeType !== 3 || (next.nodeValue || '').trim() !== '') {
          return false;
        }
        next = next.nextSibling;
      }
      cur = cur.parentElement || cur.parentNode;
    }
    return cur === container;
  }

  function isTitleMenuRelated(node) {
    return Boolean(
      node &&
      node.nodeType === 1 &&
      node.matches &&
      (node.matches('[data-testid="title-menu-bar-option"], [data-browser-occluder="true"], [data-testid="title-menu-bar"], [data-testid="app-logo-menu"], [data-testid="app-logo-menu-trigger"], [data-base-ui-portal]') ||
        (node.closest && node.closest('[data-testid="title-menu-bar"], [data-testid="app-logo-menu"]')))
    );
  }

  function containsTitleMenuBar(node) {
    if (!node || node.nodeType !== 1) return false;
    if (isTitleMenuRelated(node)) return true;
    return Boolean(node.querySelector && node.querySelector('[data-testid="title-menu-bar"], [data-testid="app-logo-menu-trigger"], [data-testid="app-logo-menu"]'));
  }

  const INJECTED_I18N_SELECTOR =
    '[data-antigravity-i18n-titlebar-toggle-wrap="true"], [data-antigravity-i18n-titlebar-toggle="true"], [data-antigravity-i18n-titlebar-style="true"], [data-antigravity-i18n-ota-item="true"], [data-antigravity-i18n-update-dot="true"], [data-antigravity-i18n-modal-root="true"]';

  function isInjectedI18nControl(node) {
    if (!node) return false;
    const el = node.nodeType === 1 ? node : (node.parentElement || null);
    if (!el || el.nodeType !== 1) return false;
    return Boolean(
      (el.matches && el.matches(INJECTED_I18N_SELECTOR)) ||
      (el.closest && el.closest(INJECTED_I18N_SELECTOR))
    );
  }

  function getLexicalPresetZh(preset) {
    return lookupExact(preset.en, preset.en) || preset.zh;
  }

  function getLexicalSlashCommandName(node) {
    if (!node || typeof node.getType !== 'function') return null;
    const nodeType = node.getType();
    if (nodeType !== 'contextScopeItemMention' && nodeType !== 'beautifulMention') return null;
    if (typeof node.getTextContent === 'function') {
      const text = String(node.getTextContent() || '').trim();
      const match = text.match(/^\[\/?[^\]]+\]\(slashCommand;([^)?]+)/);
      if (match && match[1]) return match[1].toLowerCase();
    }
    if (typeof node.exportJSON === 'function') {
      try {
        const json = node.exportJSON();
        if (
          json &&
          json.trigger === '/' &&
          typeof json.value === 'string' &&
          json.value &&
          json.value !== 'contextScopeItemMention'
        ) {
          return json.value.toLowerCase();
        }
      } catch (_) {}
    }
    return null;
  }

  function findLexicalPresetMatch(editorState) {
    const root = editorState && editorState._nodeMap && typeof editorState._nodeMap.get === 'function'
      ? editorState._nodeMap.get('root')
      : null;
    if (!root || typeof root.getChildren !== 'function') return null;
    const rootChildren = root.getChildren();
    if (!Array.isArray(rootChildren) || rootChildren.length !== 1) return null;
    const para = rootChildren[0];
    if (!para || typeof para.getType !== 'function' || para.getType() !== 'paragraph') return null;
    if (typeof para.getChildren !== 'function') return null;
    const paraChildren = para.getChildren();
    if (!Array.isArray(paraChildren)) return null;
    const nonEmpty = [];
    for (let i = 0; i < paraChildren.length; i++) {
      const child = paraChildren[i];
      if (!child || typeof child.getType !== 'function') continue;
      if (child.getType() === 'text' && typeof child.getTextContent === 'function' && child.getTextContent() === '') {
        continue;
      }
      nonEmpty.push(child);
    }
    if (nonEmpty.length !== 2) return null;
    const cmd = getLexicalSlashCommandName(nonEmpty[0]);
    if (!cmd) return null;
    const textNode = nonEmpty[1];
    if (!textNode || textNode.getType() !== 'text' || typeof textNode.getTextContent !== 'function') return null;
    let preset = null;
    for (let i = 0; i < LEXICAL_PRESET_PROMPTS.length; i++) {
      if (LEXICAL_PRESET_PROMPTS[i].command === cmd) {
        preset = LEXICAL_PRESET_PROMPTS[i];
        break;
      }
    }
    if (!preset) return null;
    const rawText = String(textNode.getTextContent() || '');
    const wsMatch = rawText.match(/^(\s*)([\s\S]*?)(\s*)$/);
    const leadWs = wsMatch ? wsMatch[1] : '';
    const body = wsMatch ? wsMatch[2] : rawText.trim();
    const trailWs = wsMatch ? wsMatch[3] : '';
    const zhText = getLexicalPresetZh(preset);
    if (body !== preset.en && body !== zhText && body !== preset.zh) return null;
    const targetBody = I18N_ENABLED ? zhText : preset.en;
    return {
      textNode,
      currentText: rawText,
      targetText: leadWs + targetBody + trailWs
    };
  }

  function bindLexicalEditor(editorEl) {
    const editor = editorEl && editorEl.__lexicalEditor;
    if (!editor || typeof editor.registerUpdateListener !== 'function') return;
    if (BOUND_LEXICAL_EDITORS && BOUND_LEXICAL_EDITORS.has(editor)) return;
    if (BOUND_LEXICAL_EDITORS) BOUND_LEXICAL_EDITORS.add(editor);
    editor.registerUpdateListener((payload) => {
      if (SYNCING_LEXICAL_EDITORS && SYNCING_LEXICAL_EDITORS.has(editor)) return;
      const tags = payload && payload.tags;
      if (tags && typeof tags.has === 'function' && tags.has('antigravity-i18n-preset')) return;
      scheduleLexicalSync(editorEl);
    });
  }

  function translateLexicalChips(editorEl) {
    if (!I18N_ENABLED || !editorEl || !editorEl.querySelectorAll || syncingLexicalChips) return;
    syncingLexicalChips = true;
    try {
      const chips = editorEl.querySelectorAll('[contenteditable="false"]');
      for (let i = 0; i < chips.length; i++) {
        const chip = chips[i];
        if (!chip) continue;
        if (chip.parentElement && chip.parentElement.closest && chip.parentElement.closest('[contenteditable="false"]')) {
          continue;
        }
        translateNode(chip);
      }
    } finally {
      syncingLexicalChips = false;
    }
  }

  function syncLexicalEditor(editorEl) {
    if (!editorEl) return;
    bindLexicalEditor(editorEl);
    translateLexicalChips(editorEl);
    const editor = editorEl.__lexicalEditor;
    if (!editor || typeof editor.getEditorState !== 'function' || typeof editor.update !== 'function') return;
    if (typeof editor.isEditable === 'function' && !editor.isEditable()) return;
    if (typeof editor.isComposing === 'function' && editor.isComposing()) return;
    if (editor._updating) {
      scheduleLexicalSync(editorEl);
      return;
    }
    if (SYNCING_LEXICAL_EDITORS && SYNCING_LEXICAL_EDITORS.has(editor)) return;
    const state = editor.getEditorState();
    let quickMatch = null;
    try {
      quickMatch = typeof state.read === 'function'
        ? state.read(() => findLexicalPresetMatch(state))
        : findLexicalPresetMatch(state);
    } catch (_) {
      quickMatch = null;
    }
    if (!quickMatch || quickMatch.currentText === quickMatch.targetText) return;
    if (SYNCING_LEXICAL_EDITORS) SYNCING_LEXICAL_EDITORS.add(editor);
    try {
      editor.update(() => {
        const pendingState = editor._pendingEditorState || editor.getEditorState();
        const match = findLexicalPresetMatch(pendingState);
        if (!match || match.currentText === match.targetText || typeof match.textNode.setTextContent !== 'function') {
          return;
        }
        const textNode = match.textNode;
        const textKey = typeof textNode.getKey === 'function' ? textNode.getKey() : textNode.__key;
        const sel = pendingState && pendingState._selection ? pendingState._selection : null;
        const hadTextSel = Boolean(
          sel &&
          sel.anchor &&
          sel.focus &&
          sel.anchor.type === 'text' &&
          sel.focus.type === 'text' &&
          textKey !== undefined &&
          sel.anchor.key === textKey &&
          sel.focus.key === textKey
        );
        const oldLen = match.currentText.length;
        const nextLen = match.targetText.length;
        const oldAnchorOffset = hadTextSel ? sel.anchor.offset : 0;
        const oldFocusOffset = hadTextSel ? sel.focus.offset : 0;
        const writable = textNode.setTextContent(match.targetText);
        const targetNode = writable || textNode;
        if (hadTextSel && typeof targetNode.select === 'function') {
          const nextAnchor = oldAnchorOffset === oldLen ? nextLen : Math.min(oldAnchorOffset, nextLen);
          const nextFocus = oldFocusOffset === oldLen ? nextLen : Math.min(oldFocusOffset, nextLen);
          targetNode.select(nextAnchor, nextFocus);
        } else if (sel && sel.anchor && sel.focus && textKey !== undefined) {
          if (sel.anchor.key === textKey && sel.anchor.offset > nextLen) {
            sel.anchor.offset = nextLen;
          }
          if (sel.focus.key === textKey && sel.focus.offset > nextLen) {
            sel.focus.offset = nextLen;
          }
        }
      }, { tag: ['history-merge', 'antigravity-i18n-preset'], discrete: true });
    } catch (_) {
    } finally {
      if (SYNCING_LEXICAL_EDITORS) SYNCING_LEXICAL_EDITORS.delete(editor);
    }
  }

  function scheduleLexicalSync(editorEl) {
    if (!editorEl) return;
    if (LEXICAL_SCHEDULED && LEXICAL_SCHEDULED.has(editorEl)) return;
    if (LEXICAL_SCHEDULED) LEXICAL_SCHEDULED.add(editorEl);
    setTimeout(() => {
      if (LEXICAL_SCHEDULED) LEXICAL_SCHEDULED.delete(editorEl);
      syncLexicalEditor(editorEl);
    }, 0);
  }

  function syncAllLexicalEditors(rootEl) {
    if (!rootEl || rootEl.nodeType !== 1) return;
    const editors = [];
    if (rootEl.matches && rootEl.matches('[data-lexical-editor="true"]')) {
      editors.push(rootEl);
    } else if (rootEl.closest && rootEl.closest('[data-lexical-editor="true"]')) {
      editors.push(rootEl.closest('[data-lexical-editor="true"]'));
    } else if (rootEl.querySelectorAll) {
      const found = rootEl.querySelectorAll('[data-lexical-editor="true"]');
      for (let i = 0; i < found.length; i++) editors.push(found[i]);
    }
    for (let i = 0; i < editors.length; i++) {
      syncLexicalEditor(editors[i]);
    }
  }

  const PLUGIN_MD_BLOCK_TAGS = new Set([
    'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'TH', 'BLOCKQUOTE', 'SUMMARY'
  ]);
  const PLUGIN_MD_NESTED_BLOCK_TAGS = new Set([
    'P', 'UL', 'OL', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'PRE', 'BLOCKQUOTE',
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'DETAILS', 'SECTION', 'ARTICLE'
  ]);
  const PLUGIN_MD_OPAQUE_TAGS = new Set(['CODE', 'KBD', 'SAMP', 'VAR']);
  const PLUGIN_MD_SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IMG', 'WBR', 'INPUT', 'BUTTON', 'SOURCE', 'PICTURE']);
  const PLUGIN_MD_SEMANTIC_INLINE_TAGS = new Set(['A', 'STRONG', 'B', 'EM', 'I', 'DEL', 'S']);

  function isHiddenPluginMdChild(el) {
    if (!el || el.nodeType !== 1) return false;
    if (PLUGIN_MD_SKIP_TAGS.has(el.nodeName)) return true;
    if (typeof el.getAttribute === 'function') {
      if (el.getAttribute('aria-hidden') === 'true') return true;
      if (el.getAttribute('data-find-ignore') === 'true') return true;
    }
    const cn = typeof el.className === 'string' ? el.className : '';
    if (cn && (cn === 'sr-only' || cn.split(/\s+/).includes('sr-only'))) return true;
    return false;
  }

  function getOrigNodeValue(textNode) {
    const cur = textNode.nodeValue || '';
    const prev = ORIG_TEXT ? ORIG_TEXT.get(textNode) : null;
    if (prev && cur === prev.translated) return prev.orig;
    return cur;
  }

  function applyTemplateTextNode(node, nextVal) {
    const currentVal = node.nodeValue || '';
    if (ORIG_TEXT) {
      const prev = ORIG_TEXT.get(node);
      const trueOrig = prev && currentVal === prev.translated ? prev.orig : currentVal;
      ORIG_TEXT.set(node, {
        orig: trueOrig,
        translated: nextVal,
        gen: dictGeneration,
        fromSplit: true,
        fromAutoMt: false
      });
    }
    if (currentVal !== nextVal) {
      node.nodeValue = nextVal;
    }
  }

  function writePluginMdRunText(nodes, nextText) {
    if (!nodes || nodes.length === 0) return;
    if (nodes.length === 1) {
      applyTemplateTextNode(nodes[0], nextText);
      return;
    }
    const lastNode = nodes[nodes.length - 1];
    const lastParent = lastNode.parentElement || lastNode.parentNode;
    const isNowrapTail = Boolean(
      lastParent &&
      lastParent.nodeType === 1 &&
      typeof lastParent.className === 'string' &&
      lastParent.className.includes('whitespace-nowrap')
    );
    if (isNowrapTail && nextText.length >= 2) {
      const chars = Array.from(nextText);
      const tailChar = chars.pop();
      applyTemplateTextNode(nodes[0], chars.join(''));
      for (let i = 1; i < nodes.length - 1; i++) {
        applyTemplateTextNode(nodes[i], '');
      }
      applyTemplateTextNode(lastNode, tailChar);
    } else {
      applyTemplateTextNode(nodes[0], nextText);
      for (let i = 1; i < nodes.length; i++) {
        applyTemplateTextNode(nodes[i], '');
      }
    }
  }

  function collectPluginMdAst(container) {
    const out = [];
    for (let child = container.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const val = getOrigNodeValue(child);
        if (val) out.push({ type: 'text', value: val, nodes: [child] });
      } else if (child.nodeType === 1) {
        const tag = child.nodeName;
        if (PLUGIN_MD_NESTED_BLOCK_TAGS.has(tag)) continue;
        if (isHiddenPluginMdChild(child)) continue;
        if (tag === 'BR') {
          out.push({ type: 'text', value: ' ', nodes: [] });
          continue;
        }
        if (PLUGIN_MD_OPAQUE_TAGS.has(tag)) {
          out.push({ type: 'code' });
          continue;
        }
        const sub = collectPluginMdAst(child);
        if (sub.length === 0) continue;
        if (PLUGIN_MD_SEMANTIC_INLINE_TAGS.has(tag)) {
          out.push({ type: 'inline', children: sub });
        } else {
          for (let i = 0; i < sub.length; i++) out.push(sub[i]);
        }
      }
    }
    return out;
  }

  function cleanPluginMdAst(list) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.type === 'text') {
        if (!n.value) continue;
        if (out.length > 0 && out[out.length - 1].type === 'text') {
          out[out.length - 1].value += n.value;
          for (let k = 0; k < n.nodes.length; k++) out[out.length - 1].nodes.push(n.nodes[k]);
        } else {
          out.push({ type: 'text', value: n.value, nodes: n.nodes.slice() });
        }
      } else if (n.type === 'code') {
        out.push({ type: 'code' });
      } else if (n.type === 'inline') {
        const ch = cleanPluginMdAst(n.children || []);
        if (ch.length === 0) continue;
        const hasNonWsText = ch.some((c) => c.type === 'text' && c.value.trim().length > 0);
        const hasNestedInline = ch.some((c) => c.type === 'inline');
        if (!hasNonWsText && !hasNestedInline) {
          for (let j = 0; j < ch.length; j++) {
            const c = ch[j];
            if (c.type === 'text' && out.length > 0 && out[out.length - 1].type === 'text') {
              out[out.length - 1].value += c.value;
              for (let k = 0; k < c.nodes.length; k++) out[out.length - 1].nodes.push(c.nodes[k]);
            } else {
              out.push(c);
            }
          }
          continue;
        }
        if (ch.length === 1 && ch[0].type === 'inline') {
          out.push(ch[0]);
          continue;
        }
        out.push({ type: 'inline', children: ch });
      }
    }
    return out;
  }

  function translatePluginMarkdownBlock(blockEl) {
    if (!blockEl || !blockEl.firstChild) return false;
    let ast = cleanPluginMdAst(collectPluginMdAst(blockEl));
    while (ast.length > 0 && ast[0].type === 'text' && !ast[0].value.trim()) ast.shift();
    while (ast.length > 0 && ast[ast.length - 1].type === 'text' && !ast[ast.length - 1].value.trim()) ast.pop();
    if (ast.length === 0) return false;

    while (ast.length === 1 && ast[0].type === 'inline') {
      ast = ast[0].children;
    }

    if (ast.length === 1 && ast[0].type === 'text') {
      const run = ast[0];
      if (run.nodes.length === 0) return false;
      const wsM = run.value.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const leadWs = wsM ? wsM[1] : '';
      const trimmed = wsM ? wsM[2] : run.value.trim();
      const trailWs = wsM ? wsM[3] : '';
      const norm = normalizeKey(trimmed);
      if (!norm || !/[A-Za-z]/.test(norm) || PRESERVE_SET.has(trimmed) || PRESERVE_SET.has(norm)) return false;
      const hit = lookupExact(trimmed, norm);
      if (!hit) return false;
      writePluginMdRunText(run.nodes, leadWs + hit + trailWs);
      return true;
    }

    let codeIdx = 0;
    let spanIdx = 0;
    const markers = [];
    const gapSlots = [[]];
    let rawOut = '';
    let hasAlpha = false;

    function emit(list) {
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (n.type === 'text') {
          const norm = n.value
            .replace(/[\u2018\u2019]/g, "'")
            .replace(/[\u201C\u201D]/g, '"')
            .replace(/\u2026/g, '...')
            .replace(/[\u00A0\u2007\u202F]/g, ' ')
            .replace(/\s+/g, ' ');
          if (/[A-Za-z]/.test(norm)) hasAlpha = true;
          rawOut += norm;
          const curSlot = gapSlots[gapSlots.length - 1];
          for (let k = 0; k < n.nodes.length; k++) curSlot.push(n.nodes[k]);
        } else if (n.type === 'code') {
          const mk = `{{c${codeIdx++}}}`;
          markers.push(mk);
          rawOut += mk;
          gapSlots.push([]);
        } else if (n.type === 'inline') {
          const id = spanIdx++;
          const openMk = `{{${id}}}`;
          const closeMk = `{{/${id}}}`;
          markers.push(openMk);
          rawOut += openMk;
          gapSlots.push([]);
          emit(n.children);
          markers.push(closeMk);
          rawOut += closeMk;
          gapSlots.push([]);
        }
      }
    }

    emit(ast);
    const key = rawOut.trim();
    if (!key || !hasAlpha || markers.length === 0) return false;
    const hit = lookupExact(key, key);
    if (!hit) return false;

    let rest = hit;
    const zhParts = [];
    for (let i = 0; i < markers.length; i++) {
      const mk = markers[i];
      const idx = rest.indexOf(mk);
      if (idx === -1) return false;
      zhParts.push(rest.slice(0, idx));
      rest = rest.slice(idx + mk.length);
    }
    zhParts.push(rest);

    for (let i = 0; i < zhParts.length; i++) {
      if (zhParts[i] && gapSlots[i].length === 0) return false;
    }

    const firstSlotNodes = gapSlots[0];
    const lastSlotNodes = gapSlots[gapSlots.length - 1];
    let outerLeadWs = '';
    let outerTrailWs = '';
    if (firstSlotNodes.length > 0) {
      const m = getOrigNodeValue(firstSlotNodes[0]).match(/^(\s*)/);
      if (m) outerLeadWs = m[1];
    }
    if (lastSlotNodes.length > 0) {
      const m = getOrigNodeValue(lastSlotNodes[lastSlotNodes.length - 1]).match(/(\s*)$/);
      if (m) outerTrailWs = m[1];
    }

    for (let i = 0; i < zhParts.length; i++) {
      if (gapSlots[i].length === 0) continue;
      let val = zhParts[i];
      if (i === 0 && outerLeadWs) val = outerLeadWs + val;
      if (i === zhParts.length - 1 && outerTrailWs) val = val + outerTrailWs;
      writePluginMdRunText(gapSlots[i], val);
    }
    return true;
  }

  function translateNode(node) {
    if (!node) return;

    if (!I18N_ENABLED) {
      if (!cachedTitleBarToggle || cachedTitleBarToggle.isConnected === false) {
        if (containsTitleMenuBar(node)) {
          ensureTitleBarLangToggle(node);
          ensureTitleBarOtaMenuItem(node);
        }
      } else if (isTitleMenuRelated(node)) {
        ensureTitleBarOtaMenuItem(node);
      }
      return;
    }

    if (node.nodeType === 3) {
      const parent = node.parentElement || node.parentNode;
      if (isInjectedI18nControl(parent) || shouldIgnoreTextParent(parent)) {
        if (!syncingLexicalChips && parent && parent.closest && !parent.closest('[contenteditable="false"]')) {
          const lex = parent.closest('[data-lexical-editor="true"]');
          if (lex) scheduleLexicalSync(lex);
        }
        return;
      }
      const val = node.nodeValue;
      if (!val) return;
      const prev = ORIG_TEXT ? ORIG_TEXT.get(node) : null;
      if (prev && val === prev.translated) {
        if (prev.gen === dictGeneration) {
          if (prev.fromSplit || !CONTEXT_UPGRADE_ZH_SET.has(val.trim())) return;
          const ctxNext = translateString(val, parent);
          if (ctxNext !== val) {
            applyTextTranslation(node, val, ctxNext, false);
          }
          return;
        }
        const splitRetrans = SPLIT_TEXT_TRANSLATOR(node, prev.orig, parent);
        if (splitRetrans !== null) {
          if (splitRetrans !== val) {
            applyTextTranslation(node, val, splitRetrans, true);
          } else {
            prev.gen = dictGeneration;
            prev.fromSplit = true;
          }
          return;
        }
        const subtitleContainer = getSettingsPageSubtitleContainer(parent);
        const isTrailingSub = Boolean(subtitleContainer && isTrailingNodeInContainer(node, subtitleContainer));
        let retrans = translateString(prev.orig, parent);
        if (isTrailingSub) {
          retrans = retrans.replace(/。(\s*)$/, '$1');
        }
        if (retrans !== prev.orig && retrans !== val) {
          applyTextTranslation(node, val, retrans, false);
        } else {
          prev.gen = dictGeneration;
        }
        return;
      }

      const splitTrans = SPLIT_TEXT_TRANSLATOR(node, val, parent);
      if (splitTrans !== null) {
        if (splitTrans !== val) applyTextTranslation(node, val, splitTrans, true);
        return;
      }
      const subtitleContainer = getSettingsPageSubtitleContainer(parent);
      const isTrailingSub = Boolean(subtitleContainer && isTrailingNodeInContainer(node, subtitleContainer));
      let trans = translateString(val, parent);
      if (isTrailingSub) {
        trans = trans.replace(/。(\s*)$/, '$1');
      }
      if (trans !== val) {
        applyTextTranslation(node, val, trans, false, false);
      } else {
        maybeTranslateDynamicAnnouncement(node, val, parent);
      }
      return;
    }

    if (node.nodeType === 1) {
      if (isInjectedI18nControl(node)) {
        return;
      }

      translateElementAttrs(node);

      if (shouldIgnoreElement(node)) {
        if (node.matches && node.matches('[data-lexical-editor="true"]')) {
          bindLexicalEditor(node);
          translateLexicalChips(node);
          scheduleLexicalSync(node);
          return;
        }
        if (!syncingLexicalChips && node.closest && !node.closest('[contenteditable="false"]')) {
          const lex = node.closest('[data-lexical-editor="true"]');
          if (lex) {
            scheduleLexicalSync(lex);
            return;
          }
        }
        if (
          node.matches &&
          node.matches('.monaco-editor, .code-block, [data-code-block], [data-testid="user-message-content"]') &&
          node.querySelectorAll
        ) {
          const innerInteractive = node.querySelectorAll('button, [role="button"], [data-tooltip-id], [role="tooltip"], .compact-tooltip, .monaco-hover');
          for (let i = 0; i < innerInteractive.length; i++) {
            translateNode(innerInteractive[i]);
          }
        }
        return;
      }

      if (
        PLUGIN_MD_BLOCK_TAGS.has(node.nodeName) &&
        node.closest &&
        node.closest('[data-markdown-root]') &&
        isPluginDetailMarkdownContext(node)
      ) {
        translatePluginMarkdownBlock(node);
      }

      if (node.shadowRoot) {
        observeRoot(node.shadowRoot);
        translateSubtree(node.shadowRoot);
      }

      for (let child = node.firstChild; child; child = child.nextSibling) {
        translateNode(child);
      }

      if (node.matches) {
        if (node.matches('[data-testid="title-menu-bar"], [data-testid="app-logo-menu-trigger"]')) {
          ensureTitleBarLangToggle(node);
        } else if (
          node.matches('[data-testid="title-menu-bar-option"], [data-browser-occluder="true"], [data-testid="app-logo-menu"]') ||
          (node.matches('[role="menuitem"]') && node.closest && node.closest('[data-testid="app-logo-menu"]'))
        ) {
          ensureTitleBarOtaMenuItem(node);
        }
      }
    } else if (node.nodeType === 11) {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        translateNode(child);
      }
    }
  }

  function ensureMenuItemUpdateDot(itemEl) {
    if (!itemEl || typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    let dot = itemEl.querySelector ? itemEl.querySelector('[data-antigravity-i18n-update-dot="true"]') : null;
    if (!dot) {
      dot = document.createElement('span');
      dot.setAttribute('data-antigravity-i18n-update-dot', 'true');
      dot.setAttribute('aria-hidden', 'true');
      itemEl.appendChild(dot);
    }
    return dot;
  }

  function makeTitleMenuButton(optBtn, attrName, labelText, onClickFn) {
    const wrapper = document.createElement('div');
    const btn = document.createElement('button');
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-testid', 'title-menu-bar-option');
    btn.setAttribute(attrName, 'true');
    btn.className = optBtn.className || 'w-full px-3 py-1.5 text-left transition-colors flex justify-between items-center duration-100 select-none outline-none cursor-default hover:bg-secondary';
    const span = document.createElement('span');
    if (typeof document.createTextNode === 'function') {
      span.appendChild(document.createTextNode(labelText));
    } else {
      span.textContent = labelText;
    }
    btn.appendChild(span);
    if (attrName === 'data-antigravity-i18n-ota-item') {
      ensureMenuItemUpdateDot(btn);
      applyUpdateBadgeToOtaItem(btn);
    }
    if (typeof btn.addEventListener === 'function') {
      btn.addEventListener('click', (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        try {
          if (typeof KeyboardEvent === 'function' && typeof document.dispatchEvent === 'function') {
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          }
        } catch (_) {}
        onClickFn();
      });
    }
    wrapper.appendChild(btn);
    return wrapper;
  }

  const APP_LOGO_MENU_ITEM_FALLBACK_CLASS =
    'agy-overlay-item group w-full pr-2 pl-2 text-left text-compact cursor-pointer outline-none no-focus-ring transition-colors select-none flex items-center rounded-md py-1 gap-1.5 text-secondary-foreground focus:bg-secondary focus:text-foreground data-[highlighted]:bg-secondary data-[highlighted]:text-foreground';

  function dispatchEscapeToCloseMenu(el) {
    try {
      const targetDoc = (el && el.ownerDocument) || (typeof document !== 'undefined' ? document : null);
      if (typeof KeyboardEvent === 'function' && targetDoc && typeof targetDoc.dispatchEvent === 'function') {
        targetDoc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }
    } catch (_) {}
  }

  function makeAppLogoMenuItem(optEl, attrName, labelText, onClickFn) {
    const item = document.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    item.setAttribute(attrName, 'true');
    let cls = (optEl && typeof optEl.className === 'string' && optEl.className.trim())
      ? optEl.className
      : APP_LOGO_MENU_ITEM_FALLBACK_CLASS;
    if (!/\bhover:bg-secondary\b/.test(cls)) {
      cls += ' hover:bg-secondary hover:text-foreground';
    }
    item.className = cls;
    const span = document.createElement('span');
    if (typeof document.createTextNode === 'function') {
      span.appendChild(document.createTextNode(labelText));
    } else {
      span.textContent = labelText;
    }
    item.appendChild(span);
    if (attrName === 'data-antigravity-i18n-ota-item') {
      ensureMenuItemUpdateDot(item);
      applyUpdateBadgeToOtaItem(item);
    }
    if (typeof item.addEventListener === 'function') {
      item.addEventListener('pointerenter', () => {
        setAttrIfChanged(item, 'data-highlighted', '');
      });
      item.addEventListener('pointerleave', () => {
        removeAttrIfPresent(item, 'data-highlighted');
      });
      item.addEventListener('click', (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        dispatchEscapeToCloseMenu(item);
        onClickFn();
      });
      item.addEventListener('keydown', (ev) => {
        if (!ev || (ev.key !== 'Enter' && ev.key !== ' ')) return;
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        dispatchEscapeToCloseMenu(item);
        onClickFn();
      });
    }
    return item;
  }

  function setAttrIfChanged(el, attr, val) {
    if (!el || typeof el.setAttribute !== 'function') return;
    if (typeof el.getAttribute === 'function' && el.getAttribute(attr) === val) return;
    el.setAttribute(attr, val);
  }

  function setBtnLabelText(btn, label) {
    if (!btn) return;
    const span = btn.firstChild;
    if (!span) return;
    if (span.firstChild && span.firstChild.nodeType === 3) {
      if (span.firstChild.nodeValue !== label) {
        span.firstChild.nodeValue = label;
      }
    } else if (typeof document !== 'undefined' && typeof document.createTextNode === 'function') {
      while (span.firstChild) span.removeChild(span.firstChild);
      span.appendChild(document.createTextNode(label));
    }
  }

  const TITLEBAR_TOGGLE_STYLE_CSS = [
    '[data-antigravity-i18n-titlebar-toggle-wrap="true"]{margin-left:6px;display:inline-flex;align-items:center;-webkit-app-region:no-drag;}',
    '[data-antigravity-i18n-titlebar-toggle="true"]{position:relative;box-sizing:border-box;appearance:none;-webkit-appearance:none;margin:0;display:inline-grid;grid-template-columns:1fr 1fr;align-items:center;height:24px;min-width:58px;padding:2px;border-radius:8px;border:1px solid var(--border,var(--card-border,rgba(10,10,12,0.10)));background:var(--background,var(--card,#ffffff));box-shadow:0 1px 2px rgba(10,10,12,0.05);color:var(--foreground,inherit);font-size:11.5px;line-height:1;cursor:pointer;user-select:none;touch-action:none;-webkit-app-region:no-drag;overflow:visible;outline:none;transition:border-color 180ms ease,background-color 180ms ease,box-shadow 180ms ease;}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:hover{border-color:color-mix(in srgb,var(--foreground,#808080) 12%,var(--border,rgba(10,10,12,0.14)));background:var(--card,var(--background,#ffffff));box-shadow:0 1px 3px rgba(10,10,12,0.08);}',
    '.dark [data-antigravity-i18n-titlebar-toggle="true"]{background:var(--onyx-raised,var(--card,var(--sidebar-muted,#15151a)));border-color:var(--border,var(--card-border,rgba(255,255,255,0.08)));box-shadow:0 1px 2px rgba(0,0,0,0.28);}',
    '.dark [data-antigravity-i18n-titlebar-toggle="true"]:hover{background:var(--onyx-selected,var(--sidebar-secondary,var(--card,#1f1f24)));border-color:color-mix(in srgb,var(--foreground,#ffffff) 12%,var(--border,rgba(255,255,255,0.10)));box-shadow:0 1px 3px rgba(0,0,0,0.38);}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:focus-visible{box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 38%,transparent);}',
    '[data-antigravity-i18n-pill-thumb="true"]{position:absolute;top:2px;bottom:2px;left:2px;width:calc(50% - 2px);margin:0;border:none;background:transparent;box-shadow:none;pointer-events:none;z-index:0;will-change:transform;transform:translate3d(0%,0,0);transition:transform 420ms cubic-bezier(0.34,1.56,0.64,1);}',
    '[data-antigravity-i18n-titlebar-toggle="true"][data-lang="en"] [data-antigravity-i18n-pill-thumb="true"]{transform:translate3d(100%,0,0);}',
    '[data-antigravity-i18n-titlebar-toggle="true"][data-dragging="true"] [data-antigravity-i18n-pill-thumb="true"]{transition:none;}',
    '[data-antigravity-i18n-pill-thumb-fill="true"]{display:block;width:100%;height:100%;border-radius:6px;background:var(--primary,var(--accent,#2F71E3));box-shadow:0 1px 2px color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 26%,rgba(0,0,0,0.16));transform-origin:center center;transition:transform 200ms cubic-bezier(0.34,1.56,0.64,1),filter 160ms ease,box-shadow 200ms ease;}',
    '[data-antigravity-i18n-titlebar-toggle="true"][data-pressed="true"] [data-antigravity-i18n-pill-thumb-fill="true"]{transform:scale(1.07,0.91);filter:brightness(1.05);}',
    '[data-antigravity-i18n-titlebar-toggle="true"][data-dragging="true"] [data-antigravity-i18n-pill-thumb-fill="true"]{transform:scale(1.09,0.89);filter:brightness(1.07);box-shadow:0 2px 5px color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 36%,rgba(0,0,0,0.2));}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:not([data-dragging="true"])[data-bounce="zh"] [data-antigravity-i18n-pill-thumb-fill="true"]{animation:ag-i18n-jelly-zh 440ms cubic-bezier(0.22,1,0.36,1);}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:not([data-dragging="true"])[data-bounce="en"] [data-antigravity-i18n-pill-thumb-fill="true"]{animation:ag-i18n-jelly-en 440ms cubic-bezier(0.22,1,0.36,1);}',
    '[data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-pill-en="true"]{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;padding:0 6px;height:100%;margin:0;border:none;background:transparent;box-shadow:none;white-space:nowrap;pointer-events:none;transition:color 200ms ease,opacity 200ms ease,transform 240ms cubic-bezier(0.34,1.56,0.64,1);color:var(--muted-foreground,currentColor);font-weight:500;opacity:0.85;}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:hover [data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-titlebar-toggle="true"]:hover [data-antigravity-i18n-pill-en="true"]{color:var(--foreground,currentColor);opacity:1;}',
    '[data-antigravity-i18n-titlebar-toggle="true"]:not([data-drag-target])[data-lang="zh"] [data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-titlebar-toggle="true"]:not([data-drag-target])[data-lang="en"] [data-antigravity-i18n-pill-en="true"],[data-antigravity-i18n-titlebar-toggle="true"][data-drag-target="zh"] [data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-titlebar-toggle="true"][data-drag-target="en"] [data-antigravity-i18n-pill-en="true"],[data-antigravity-i18n-titlebar-toggle="true"]:hover:not([data-drag-target])[data-lang="zh"] [data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-titlebar-toggle="true"]:hover:not([data-drag-target])[data-lang="en"] [data-antigravity-i18n-pill-en="true"],[data-antigravity-i18n-titlebar-toggle="true"]:hover[data-drag-target="zh"] [data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-titlebar-toggle="true"]:hover[data-drag-target="en"] [data-antigravity-i18n-pill-en="true"]{color:var(--primary-foreground,#ffffff);font-weight:600;opacity:1;transform:scale(1.02);}',
    '@keyframes ag-i18n-jelly-zh{0%{transform:scale(1,1);}26%{transform:scale(1.20,0.84);}54%{transform:scale(0.91,1.09);}78%{transform:scale(1.04,0.97);}100%{transform:scale(1,1);}}',
    '@keyframes ag-i18n-jelly-en{0%{transform:scale(1,1);}26%{transform:scale(1.20,0.84);}54%{transform:scale(0.91,1.09);}78%{transform:scale(1.04,0.97);}100%{transform:scale(1,1);}}',
    '@keyframes ag-i18n-badge-pop{0%{transform:scale(0.4);opacity:0;}70%{transform:scale(1.12);opacity:1;}100%{transform:scale(1);opacity:1;}}',
    '[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]{position:relative;}',
    '[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]::after{content:"";position:absolute;top:calc(50% - 11px);left:20px;width:6px;height:6px;border-radius:9999px;background:var(--primary,var(--accent,#2F71E3));box-shadow:0 0 0 1.5px var(--sidebar,var(--background,#ffffff));pointer-events:none;z-index:2;animation:ag-i18n-badge-pop 240ms cubic-bezier(0.34,1.56,0.64,1);transition:box-shadow 150ms ease,background-color 150ms ease;}',
    '.dark [data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]::after{box-shadow:0 0 0 1.5px var(--sidebar,var(--background,#111114));}',
    '[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]:hover::after,[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]:focus-visible::after,[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"][data-popup-open]::after{box-shadow:0 0 0 1.5px var(--secondary,var(--sidebar,var(--background,#ffffff)));}',
    '.dark [data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]:hover::after,.dark [data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]:focus-visible::after,.dark [data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"][data-popup-open]::after{box-shadow:0 0 0 1.5px var(--secondary,var(--sidebar,var(--background,#1f1f24)));}',
    '[data-testid="title-menu-bar"] [data-testid="title-menu-bar-item"][data-antigravity-i18n-update-badge="true"]{position:relative;}',
    '[data-testid="title-menu-bar"] [data-testid="title-menu-bar-item"][data-antigravity-i18n-update-badge="true"]::after{content:"";position:absolute;top:3px;right:1px;width:6px;height:6px;border-radius:9999px;background:var(--primary,var(--accent,#2F71E3));box-shadow:0 0 0 1.5px var(--sidebar,var(--background,#ffffff));pointer-events:none;z-index:2;animation:ag-i18n-badge-pop 240ms cubic-bezier(0.34,1.56,0.64,1);}',
    '.dark [data-testid="title-menu-bar"] [data-testid="title-menu-bar-item"][data-antigravity-i18n-update-badge="true"]::after{box-shadow:0 0 0 1.5px var(--sidebar,var(--background,#111114));}',
    '[data-antigravity-i18n-ota-item="true"][data-antigravity-i18n-update-badge="true"]{display:flex;align-items:center;}',
    '[data-antigravity-i18n-ota-item="true"] [data-antigravity-i18n-update-dot="true"]{display:none;width:6px;height:6px;margin-left:auto;margin-right:3px;flex-shrink:0;border-radius:9999px;background:var(--primary,var(--accent,#2F71E3));box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 22%,transparent);pointer-events:none;}',
    '[data-antigravity-i18n-ota-item="true"][data-antigravity-i18n-update-badge="true"] [data-antigravity-i18n-update-dot="true"]{display:inline-block;animation:ag-i18n-badge-pop 240ms cubic-bezier(0.34,1.56,0.64,1);}',
    '@keyframes ag-i18n-modal-fade{0%{opacity:0;}100%{opacity:1;}}',
    '@keyframes ag-i18n-modal-in{0%{opacity:0;transform:translate3d(0,8px,0) scale(0.97);}100%{opacity:1;transform:translate3d(0,0,0) scale(1);}}',
    '@keyframes ag-i18n-spin{0%{transform:rotate(0deg);}100%{transform:rotate(360deg);}}',
    '[data-antigravity-i18n-modal-root="true"]{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;background:rgba(10,10,14,0.36);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);-webkit-app-region:no-drag;animation:ag-i18n-modal-fade 160ms ease;}',
    '.dark [data-antigravity-i18n-modal-root="true"]{background:rgba(0,0,0,0.58);}',
    '[data-antigravity-i18n-modal-card="true"]{width:min(444px,calc(100vw - 32px));max-height:calc(100vh - 48px);box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border-radius:14px;background:var(--card,var(--background,#ffffff));color:var(--foreground,#111114);border:1px solid var(--border,var(--card-border,rgba(10,10,12,0.10)));box-shadow:0 22px 54px rgba(10,10,14,0.18),0 4px 14px rgba(10,10,14,0.08);font-family:inherit;outline:none;animation:ag-i18n-modal-in 200ms cubic-bezier(0.22,1,0.36,1);}',
    '.dark [data-antigravity-i18n-modal-card="true"]{background:var(--card,var(--onyx-raised,#17171c));border-color:var(--border,var(--card-border,rgba(255,255,255,0.09)));box-shadow:0 26px 68px rgba(0,0,0,0.62),0 0 0 1px rgba(255,255,255,0.04);}',
    '[data-antigravity-i18n-modal-head="true"]{display:flex;align-items:flex-start;gap:12px;padding:18px 18px 14px;}',
    '[data-antigravity-i18n-modal-icon="true"]{width:34px;height:34px;flex-shrink:0;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 14%,transparent);color:var(--primary,var(--accent,#2F71E3));}',
    '[data-antigravity-i18n-modal-icon="true"][data-tone="warn"]{background:color-mix(in srgb,#f59e0b 14%,transparent);color:#f59e0b;}',
    '[data-antigravity-i18n-modal-title-wrap="true"]{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;}',
    '[data-antigravity-i18n-modal-title="true"]{margin:0;font-size:14.5px;font-weight:600;line-height:1.35;letter-spacing:-0.01em;color:var(--foreground,inherit);}',
    '[data-antigravity-i18n-modal-sub="true"]{margin:0;font-size:12px;line-height:1.45;color:var(--muted-foreground,rgba(128,128,136,0.9));}',
    '[data-antigravity-i18n-modal-close="true"]{appearance:none;-webkit-appearance:none;width:28px;height:28px;flex-shrink:0;margin:-2px -4px 0 0;border:none;border-radius:8px;background:transparent;color:var(--muted-foreground,currentColor);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:16px;line-height:1;transition:background-color 140ms ease,color 140ms ease;}',
    '[data-antigravity-i18n-modal-close="true"]:hover:not(:disabled){background:var(--secondary,rgba(128,128,128,0.14));color:var(--foreground,currentColor);}',
    '[data-antigravity-i18n-modal-close="true"]:disabled{opacity:0.4;cursor:not-allowed;}',
    '[data-antigravity-i18n-modal-body="true"]{display:flex;flex-direction:column;gap:10px;padding:0 18px 16px;overflow-y:auto;font-size:13px;line-height:1.55;color:var(--secondary-foreground,var(--foreground,inherit));}',
    '[data-antigravity-i18n-modal-verbox="true"]{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 14px;border-radius:10px;background:var(--secondary,rgba(128,128,128,0.08));border:1px solid var(--border,rgba(128,128,128,0.12));}',
    '[data-antigravity-i18n-modal-vercol="true"]{display:flex;flex-direction:column;gap:2px;min-width:0;}',
    '[data-antigravity-i18n-modal-verlabel="true"]{font-size:11px;line-height:1.2;color:var(--muted-foreground,rgba(128,128,136,0.9));}',
    '[data-antigravity-i18n-modal-verval="true"]{font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--foreground,inherit);display:inline-flex;align-items:center;gap:6px;}',
    '[data-antigravity-i18n-modal-verval="true"][data-accent="true"]{color:var(--primary,var(--accent,#2F71E3));}',
    '[data-antigravity-i18n-modal-verarrow="true"]{color:var(--muted-foreground,rgba(128,128,136,0.75));font-size:14px;flex-shrink:0;}',
    '[data-antigravity-i18n-modal-pill="true"]{display:inline-flex;align-items:center;padding:1px 7px;border-radius:9999px;font-size:11px;font-weight:500;background:color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 14%,transparent);color:var(--primary,var(--accent,#2F71E3));}',
    '[data-antigravity-i18n-modal-syncbar="true"]{display:flex;align-items:flex-start;gap:8px;padding:9px 12px;border-radius:9px;background:color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 9%,transparent);border:1px solid color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 22%,transparent);font-size:12px;line-height:1.45;color:var(--foreground,inherit);}',
    '[data-antigravity-i18n-modal-syncdot="true"]{width:6px;height:6px;margin-top:5px;border-radius:9999px;flex-shrink:0;background:var(--primary,var(--accent,#2F71E3));}',
    '[data-antigravity-i18n-modal-notes-label="true"]{font-size:11.5px;font-weight:500;color:var(--muted-foreground,rgba(128,128,136,0.9));margin-bottom:-4px;}',
    '[data-antigravity-i18n-modal-notes="true"]{padding:10px 12px;border-radius:9px;background:var(--secondary,rgba(128,128,128,0.06));border:1px solid var(--border,rgba(128,128,128,0.10));font-size:12.5px;line-height:1.55;color:var(--secondary-foreground,var(--foreground,inherit));white-space:pre-wrap;word-break:break-word;max-height:112px;overflow-y:auto;}',
    '[data-antigravity-i18n-modal-error="true"]{padding:9px 12px;border-radius:9px;background:color-mix(in srgb,#ef4444 10%,transparent);border:1px solid color-mix(in srgb,#ef4444 28%,transparent);font-size:12px;line-height:1.45;color:var(--foreground,inherit);word-break:break-word;}',
    '[data-antigravity-i18n-modal-loading="true"]{display:flex;align-items:center;gap:10px;padding:14px 4px 6px;font-size:13px;color:var(--muted-foreground,currentColor);}',
    '[data-antigravity-i18n-modal-spinner="true"]{width:14px;height:14px;flex-shrink:0;border-radius:9999px;border:2px solid currentColor;border-right-color:transparent;box-sizing:border-box;display:inline-block;animation:ag-i18n-spin 700ms linear infinite;}',
    '[data-antigravity-i18n-modal-foot="true"]{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 18px 16px;border-top:1px solid var(--border,rgba(128,128,128,0.12));}',
    '[data-antigravity-i18n-modal-actions="true"]{display:flex;align-items:center;gap:8px;margin-left:auto;}',
    '[data-antigravity-i18n-modal-btn="true"]{appearance:none;-webkit-appearance:none;box-sizing:border-box;height:32px;padding:0 13px;border-radius:8px;font-size:12.5px;font-weight:500;line-height:1;font-family:inherit;display:inline-flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;outline:none;user-select:none;transition:background-color 140ms ease,color 140ms ease,border-color 140ms ease,filter 140ms ease,transform 100ms ease,opacity 140ms ease;}',
    '[data-antigravity-i18n-modal-btn="true"]:active:not(:disabled){transform:scale(0.98);}',
    '[data-antigravity-i18n-modal-btn="true"]:disabled{opacity:0.62;cursor:not-allowed;}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="primary"]{border:none;background:var(--primary,var(--accent,#2F71E3));color:var(--primary-foreground,#ffffff);box-shadow:0 1px 2px color-mix(in srgb,var(--primary,var(--accent,#2F71E3)) 30%,rgba(0,0,0,0.18));}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="primary"]:hover:not(:disabled){filter:brightness(1.07);}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="secondary"]{border:1px solid var(--border,rgba(128,128,128,0.18));background:var(--secondary,rgba(128,128,128,0.08));color:var(--secondary-foreground,var(--foreground,inherit));}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="secondary"]:hover:not(:disabled){color:var(--foreground,inherit);background:color-mix(in srgb,var(--secondary,rgba(128,128,128,0.14)) 80%,var(--foreground,#808080) 8%);}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="ghost"]{border:none;background:transparent;color:var(--muted-foreground,rgba(128,128,136,0.9));padding:0 9px;}',
    '[data-antigravity-i18n-modal-btn="true"][data-variant="ghost"]:hover:not(:disabled){background:var(--secondary,rgba(128,128,128,0.12));color:var(--foreground,inherit);}',
    '@media (prefers-reduced-motion:reduce){[data-antigravity-i18n-pill-thumb="true"],[data-antigravity-i18n-pill-thumb-fill="true"],[data-antigravity-i18n-pill-zh="true"],[data-antigravity-i18n-pill-en="true"],[data-testid="app-logo-menu-trigger"][data-antigravity-i18n-update-badge="true"]::after,[data-testid="title-menu-bar"] [data-testid="title-menu-bar-item"][data-antigravity-i18n-update-badge="true"]::after,[data-antigravity-i18n-update-dot="true"],[data-antigravity-i18n-modal-root="true"],[data-antigravity-i18n-modal-card="true"],[data-antigravity-i18n-modal-spinner="true"]{transition:none!important;animation:none!important;}}'
  ].join('\n');

  function canShowUpdateBadge() {
    if (!UPDATE_BADGE_STATE || !UPDATE_BADGE_STATE.hasUpdate) return false;
    const otaBridge = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
    return Boolean(otaBridge && typeof otaBridge.checkForUpdates === 'function');
  }

  function getOtaMenuItemLabel() {
    if (UPDATE_BADGE_STATE && UPDATE_BADGE_STATE.installingVersion) {
      return I18N_ENABLED ? '正在更新汉化补丁…' : 'Updating i18n Patch...';
    }
    return I18N_ENABLED ? '检查汉化更新' : 'Check i18n Updates';
  }

  function formatUpdateBadgeTooltip() {
    if (UPDATE_BADGE_STATE && UPDATE_BADGE_STATE.installingVersion) {
      const iv = UPDATE_BADGE_STATE.installingVersion;
      return I18N_ENABLED
        ? `正在下载并校验汉化补丁 v${iv}，完成后将自动重启`
        : `Downloading & verifying i18n patch v${iv}; restarting once ready`;
    }
    if (!canShowUpdateBadge()) return '';
    const eng = UPDATE_BADGE_STATE.engineUpdate;
    const pack = UPDATE_BADGE_STATE.packUpdate;
    if (eng) {
      const ver = eng.engineVersion || eng.minEngineVersion;
      if (eng.ready) {
        if (I18N_ENABLED) {
          return ver ? `新版汉化补丁 v${ver} 已下载就绪，点击重启更新` : '新版汉化补丁已下载就绪，点击重启更新';
        }
        return ver ? `i18n patch v${ver} ready — click to restart & update` : 'i18n patch ready — click to restart & update';
      }
      if (I18N_ENABLED) {
        return ver ? `发现新版汉化补丁 v${ver}，点击一键更新` : '发现新版汉化补丁，点击一键更新';
      }
      return ver ? `New i18n patch v${ver} available — click to update` : 'New i18n patch available — click to update';
    }
    if (pack) {
      const pVer = pack.packVersion;
      if (I18N_ENABLED) {
        return pVer ? `后台已自动同步最新汉化词库 v${pVer}，点击查看详情` : '后台已自动同步最新汉化词库，点击查看详情';
      }
      return pVer ? `Auto-synced localization pack v${pVer} — click for details` : 'Auto-synced localization pack — click for details';
    }
    return I18N_ENABLED ? '有新的汉化更新，点击查看' : 'i18n update available — click to view';
  }

  function applyUpdateBadgeToOtaItem(itemEl) {
    if (!itemEl || itemEl.nodeType !== 1) return;
    ensureMenuItemUpdateDot(itemEl);
    setBtnLabelText(itemEl, getOtaMenuItemLabel());
    if (canShowUpdateBadge()) {
      setAttrIfChanged(itemEl, 'data-antigravity-i18n-update-badge', 'true');
      const tip = formatUpdateBadgeTooltip();
      if (tip) setAttrIfChanged(itemEl, 'title', tip);
    } else if (UPDATE_BADGE_STATE && UPDATE_BADGE_STATE.installingVersion) {
      removeAttrIfPresent(itemEl, 'data-antigravity-i18n-update-badge');
      const tip = formatUpdateBadgeTooltip();
      if (tip) setAttrIfChanged(itemEl, 'title', tip);
    } else {
      removeAttrIfPresent(itemEl, 'data-antigravity-i18n-update-badge');
      removeAttrIfPresent(itemEl, 'title');
    }
  }

  function syncUpdateBadgeVisuals(scopeEl) {
    if (typeof document === 'undefined') return;
    const active = canShowUpdateBadge();
    if (active) {
      ensureTitleBarToggleStyles();
    }
    const queryRoot = scopeEl && scopeEl.nodeType === 1
      ? scopeEl
      : ((document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
        ? document.documentElement
        : (typeof document.querySelectorAll === 'function' ? document : null));
    if (!queryRoot) return;

    const logoTriggers = [];
    if (queryRoot.matches && queryRoot.matches('[data-testid="app-logo-menu-trigger"]')) {
      logoTriggers.push(queryRoot);
    } else if (typeof queryRoot.querySelectorAll === 'function') {
      const found = queryRoot.querySelectorAll('[data-testid="app-logo-menu-trigger"]');
      for (let i = 0; i < found.length; i++) logoTriggers.push(found[i]);
    }
    for (let i = 0; i < logoTriggers.length; i++) {
      const trigger = logoTriggers[i];
      if (!trigger) continue;
      if (active) {
        setAttrIfChanged(trigger, 'data-antigravity-i18n-update-badge', 'true');
      } else {
        removeAttrIfPresent(trigger, 'data-antigravity-i18n-update-badge');
      }
    }

    const classicBars = [];
    if (queryRoot.matches && queryRoot.matches('[data-testid="title-menu-bar"]')) {
      classicBars.push(queryRoot);
    } else if (typeof queryRoot.querySelectorAll === 'function') {
      const foundBars = queryRoot.querySelectorAll('[data-testid="title-menu-bar"]');
      for (let i = 0; i < foundBars.length; i++) classicBars.push(foundBars[i]);
    }
    for (let i = 0; i < classicBars.length; i++) {
      const bar = classicBars[i];
      const firstItem = bar && typeof bar.querySelector === 'function'
        ? bar.querySelector('[data-testid="title-menu-bar-item"]')
        : null;
      if (!firstItem) continue;
      if (active) {
        setAttrIfChanged(firstItem, 'data-antigravity-i18n-update-badge', 'true');
      } else {
        removeAttrIfPresent(firstItem, 'data-antigravity-i18n-update-badge');
      }
    }

    const otaItems = [];
    if (queryRoot.matches && queryRoot.matches('[data-antigravity-i18n-ota-item="true"]')) {
      otaItems.push(queryRoot);
    } else if (typeof queryRoot.querySelectorAll === 'function') {
      const foundOta = queryRoot.querySelectorAll('[data-antigravity-i18n-ota-item="true"]');
      for (let i = 0; i < foundOta.length; i++) otaItems.push(foundOta[i]);
    }
    for (let i = 0; i < otaItems.length; i++) {
      applyUpdateBadgeToOtaItem(otaItems[i]);
    }
  }

  function removeAttrIfPresent(el, attr) {
    if (!el || typeof el.removeAttribute !== 'function') return;
    if (typeof el.hasAttribute === 'function' && !el.hasAttribute(attr)) return;
    el.removeAttribute(attr);
  }

  function setThumbTransform(thumb, val) {
    if (thumb && thumb.style) {
      thumb.style.transform = val;
    }
  }

  function ensureTitleBarToggleStyles() {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    const styleHost = document.head || document.documentElement;
    if (!styleHost) return;
    const queryRoot = (document.documentElement && typeof document.documentElement.querySelector === 'function')
      ? document.documentElement
      : (typeof styleHost.querySelector === 'function'
        ? styleHost
        : (typeof document.querySelector === 'function' ? document : null));
    if (queryRoot && queryRoot.querySelector('[data-antigravity-i18n-titlebar-style="true"]')) {
      return;
    }
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-antigravity-i18n-titlebar-style', 'true');
    if (typeof document.createTextNode === 'function') {
      styleEl.appendChild(document.createTextNode(TITLEBAR_TOGGLE_STYLE_CSS));
    } else {
      styleEl.textContent = TITLEBAR_TOGGLE_STYLE_CSS;
    }
    styleHost.appendChild(styleEl);
  }

  function updateTitleBarToggleVisuals(btn, forcedEnabled, allowBounce) {
    if (!btn) return;
    const enabled = typeof forcedEnabled === 'boolean' ? forcedEnabled : I18N_ENABLED;
    const nextLang = enabled ? 'zh' : 'en';
    const prevLang = typeof btn.getAttribute === 'function' ? btn.getAttribute('data-lang') : null;
    const tip = enabled
      ? '当前：简体中文（点击或拖动切换为英文原文）'
      : 'Current: English (Click or drag to switch to 简体中文)';
    setAttrIfChanged(btn, 'title', tip);
    setAttrIfChanged(btn, 'aria-label', tip);
    setAttrIfChanged(btn, 'aria-pressed', enabled ? 'true' : 'false');
    setAttrIfChanged(btn, 'data-lang', nextLang);
    if (prevLang && prevLang !== nextLang && allowBounce !== false) {
      setAttrIfChanged(btn, 'data-bounce', nextLang);
    }
    if (typeof btn.querySelector === 'function') {
      const zhSpan = btn.querySelector('[data-antigravity-i18n-pill-zh="true"]');
      const enSpan = btn.querySelector('[data-antigravity-i18n-pill-en="true"]');
      if (zhSpan) {
        setAttrIfChanged(zhSpan, 'data-active', enabled ? 'true' : 'false');
      }
      if (enSpan) {
        setAttrIfChanged(enSpan, 'data-active', enabled ? 'false' : 'true');
      }
    }
  }

  function triggerTitleBarToggle(btn) {
    try {
      const bridgeNow = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
      if (bridgeNow && typeof bridgeNow.toggleLanguage === 'function') {
        Promise.resolve(bridgeNow.toggleLanguage()).catch(() => {
          updateTitleBarToggleVisuals(btn, I18N_ENABLED, false);
        });
      } else if (typeof window.__antigravitySetI18nEnabled === 'function') {
        window.__antigravitySetI18nEnabled(!I18N_ENABLED);
      }
    } catch (_) {}
  }

  function resolveLogoMenuToggleHost(trigger) {
    if (!trigger || trigger.nodeType !== 1) return null;
    const p1 = trigger.parentElement || null;
    const p2 = p1 && p1.parentElement ? p1.parentElement : null;
    const bodyEl = typeof document !== 'undefined' ? document.body : null;
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    if (
      p2 &&
      p2.nodeType === 1 &&
      p2 !== bodyEl &&
      p2 !== docEl &&
      p2.id !== 'root' &&
      ((typeof p2.className === 'string' && p2.className.indexOf('left-0') !== -1) ||
        (p2.children && p2.children.length >= 2))
    ) {
      return p2;
    }
    return p1;
  }

  function hasConnectedClassicTitleBarToggle() {
    if (
      cachedTitleBarToggle &&
      cachedTitleBarToggle.isConnected !== false &&
      cachedTitleBarToggle.closest &&
      cachedTitleBarToggle.closest('[data-testid="title-menu-bar"]')
    ) {
      return true;
    }
    if (typeof document === 'undefined') return false;
    const queryRoot = (document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
      ? document.documentElement
      : (typeof document.querySelectorAll === 'function' ? document : null);
    if (!queryRoot) return false;
    const existing = queryRoot.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
    for (let i = 0; i < existing.length; i++) {
      const el = existing[i];
      if (el && el.isConnected !== false && el.closest && el.closest('[data-testid="title-menu-bar"]')) {
        return true;
      }
    }
    return false;
  }

  function ensureTitleBarLangToggle(rootEl) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
    const otaBridge = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
    if (
      !(otaBridge && typeof otaBridge.toggleLanguage === 'function') &&
      typeof window.__antigravitySetI18nEnabled !== 'function'
    ) {
      return;
    }

    ensureTitleBarToggleStyles();

    const bars = [];
    const seenBars = new Set();
    const pushBar = (el) => {
      if (el && el.nodeType === 1 && !seenBars.has(el)) {
        seenBars.add(el);
        bars.push(el);
      }
    };
    if (rootEl && rootEl.nodeType === 1) {
      if (rootEl.matches && rootEl.matches('[data-testid="title-menu-bar"]')) {
        pushBar(rootEl);
      } else if (rootEl.closest && rootEl.closest('[data-testid="title-menu-bar"]')) {
        pushBar(rootEl.closest('[data-testid="title-menu-bar"]'));
      } else if (rootEl.querySelectorAll) {
        const found = rootEl.querySelectorAll('[data-testid="title-menu-bar"]');
        for (let i = 0; i < found.length; i++) pushBar(found[i]);
      }

      if (bars.length === 0 && !hasConnectedClassicTitleBarToggle()) {
        const triggers = [];
        if (rootEl.matches && rootEl.matches('[data-testid="app-logo-menu-trigger"]')) {
          triggers.push(rootEl);
        } else if (rootEl.closest && rootEl.closest('[data-testid="app-logo-menu-trigger"]')) {
          triggers.push(rootEl.closest('[data-testid="app-logo-menu-trigger"]'));
        } else if (rootEl.querySelectorAll) {
          const foundTriggers = rootEl.querySelectorAll('[data-testid="app-logo-menu-trigger"]');
          for (let i = 0; i < foundTriggers.length; i++) triggers.push(foundTriggers[i]);
        }
        for (let i = 0; i < triggers.length; i++) {
          pushBar(resolveLogoMenuToggleHost(triggers[i]));
        }
      }
    }

    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (!bar) continue;
      const existingToggle = bar.querySelector ? bar.querySelector('[data-antigravity-i18n-titlebar-toggle="true"]') : null;
      if (existingToggle) {
        cachedTitleBarToggle = existingToggle;
        updateTitleBarToggleVisuals(existingToggle);
        continue;
      }

      const wrap = document.createElement('div');
      wrap.setAttribute('data-antigravity-i18n-titlebar-toggle-wrap', 'true');

      const btn = document.createElement('button');
      btn.setAttribute('type', 'button');
      btn.setAttribute('data-antigravity-i18n-titlebar-toggle', 'true');

      const thumb = document.createElement('span');
      thumb.setAttribute('data-antigravity-i18n-pill-thumb', 'true');
      thumb.setAttribute('aria-hidden', 'true');
      const thumbFill = document.createElement('span');
      thumbFill.setAttribute('data-antigravity-i18n-pill-thumb-fill', 'true');
      thumb.appendChild(thumbFill);

      const zhSpan = document.createElement('span');
      zhSpan.setAttribute('data-antigravity-i18n-pill-zh', 'true');
      if (typeof document.createTextNode === 'function') {
        zhSpan.appendChild(document.createTextNode('中'));
      } else {
        zhSpan.textContent = '中';
      }

      const enSpan = document.createElement('span');
      enSpan.setAttribute('data-antigravity-i18n-pill-en', 'true');
      if (typeof document.createTextNode === 'function') {
        enSpan.appendChild(document.createTextNode('EN'));
      } else {
        enSpan.textContent = 'EN';
      }

      btn.appendChild(thumb);
      btn.appendChild(zhSpan);
      btn.appendChild(enSpan);
      updateTitleBarToggleVisuals(btn, I18N_ENABLED, false);

      if (typeof btn.addEventListener === 'function') {
        let activePointerId = null;
        let startX = 0;
        let baseOffset = 0;
        let maxTravel = 27;
        let currentProgress = I18N_ENABLED ? 0 : 1;
        let hasDragged = false;
        let suppressNextClick = false;
        let suppressClickTimer = 0;

        const clearDragVisuals = () => {
          removeAttrIfPresent(btn, 'data-pressed');
          removeAttrIfPresent(btn, 'data-dragging');
          removeAttrIfPresent(btn, 'data-drag-target');
          setThumbTransform(thumb, '');
        };

        btn.addEventListener('pointerdown', (ev) => {
          if (ev && typeof ev.button === 'number' && ev.button !== 0) return;
          if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
          const rectWidth = typeof btn.getBoundingClientRect === 'function' ? btn.getBoundingClientRect().width : 0;
          const trackWidth = btn.clientWidth || (rectWidth ? Math.max(0, rectWidth - 2) : 0) || 56;
          maxTravel = Math.max(1, (trackWidth - 4) / 2);
          activePointerId = ev && ev.pointerId !== undefined ? ev.pointerId : 1;
          startX = ev && typeof ev.clientX === 'number' ? ev.clientX : 0;
          baseOffset = I18N_ENABLED ? 0 : maxTravel;
          currentProgress = I18N_ENABLED ? 0 : 1;
          hasDragged = false;
          setAttrIfChanged(btn, 'data-pressed', 'true');
          if (typeof btn.setPointerCapture === 'function' && ev && ev.pointerId !== undefined) {
            try { btn.setPointerCapture(ev.pointerId); } catch (_) {}
          }
        });

        btn.addEventListener('pointermove', (ev) => {
          if (activePointerId === null) return;
          if (ev && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
          const clientX = ev && typeof ev.clientX === 'number' ? ev.clientX : startX;
          const dx = clientX - startX;
          if (!hasDragged && Math.abs(dx) < 3) return;
          if (!hasDragged) {
            hasDragged = true;
            setAttrIfChanged(btn, 'data-dragging', 'true');
          }
          const rawOffset = baseOffset + dx;
          let clampedOffset = rawOffset;
          if (rawOffset < 0) {
            clampedOffset = Math.max(-3.5, rawOffset * 0.18);
          } else if (rawOffset > maxTravel) {
            clampedOffset = maxTravel + Math.min(3.5, (rawOffset - maxTravel) * 0.18);
          }
          currentProgress = Math.max(0, Math.min(1, rawOffset / maxTravel));
          setThumbTransform(thumb, `translate3d(${clampedOffset.toFixed(2)}px, 0, 0)`);
          setAttrIfChanged(btn, 'data-drag-target', currentProgress < 0.5 ? 'zh' : 'en');
        });

        const finishPointer = (ev, cancelled) => {
          if (activePointerId === null) return;
          if (ev && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
          if (typeof btn.releasePointerCapture === 'function' && ev && ev.pointerId !== undefined) {
            try { btn.releasePointerCapture(ev.pointerId); } catch (_) {}
          }
          const didDrag = hasDragged;
          activePointerId = null;
          hasDragged = false;
          removeAttrIfPresent(btn, 'data-pressed');
          removeAttrIfPresent(btn, 'data-dragging');
          removeAttrIfPresent(btn, 'data-drag-target');
          if (didDrag) {
            suppressNextClick = true;
            if (suppressClickTimer) clearTimeout(suppressClickTimer);
            suppressClickTimer = setTimeout(() => {
              suppressClickTimer = 0;
              suppressNextClick = false;
            }, 120);
            if (!cancelled) {
              const targetEnabled = currentProgress < 0.5;
              if (targetEnabled !== I18N_ENABLED) {
                updateTitleBarToggleVisuals(btn, targetEnabled, true);
                setThumbTransform(thumb, '');
                triggerTitleBarToggle(btn);
                return;
              }
            }
          }
          setThumbTransform(thumb, '');
        };

        btn.addEventListener('pointerup', (ev) => finishPointer(ev, false));
        btn.addEventListener('pointercancel', (ev) => {
          clearDragVisuals();
          finishPointer(ev, true);
        });

        btn.addEventListener('click', (ev) => {
          if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
          if (suppressNextClick) {
            suppressNextClick = false;
            if (suppressClickTimer) {
              clearTimeout(suppressClickTimer);
              suppressClickTimer = 0;
            }
            return;
          }
          updateTitleBarToggleVisuals(btn, !I18N_ENABLED, true);
          triggerTitleBarToggle(btn);
        });
      }

      wrap.appendChild(btn);
      bar.appendChild(wrap);
      cachedTitleBarToggle = btn;
    }
    syncUpdateBadgeVisuals(rootEl);
  }

  function updateInjectedTitleBarLabels() {
    if (typeof document === 'undefined') return;
    const queryRoot = (document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
      ? document.documentElement
      : (typeof document.querySelectorAll === 'function' ? document : null);
    if (!queryRoot) return;
    const otaLabel = getOtaMenuItemLabel();
    const otaBtns = queryRoot.querySelectorAll('[data-antigravity-i18n-ota-item="true"]');
    for (let i = 0; i < otaBtns.length; i++) setBtnLabelText(otaBtns[i], otaLabel);
    const titleToggles = queryRoot.querySelectorAll('[data-antigravity-i18n-titlebar-toggle="true"]');
    for (let i = 0; i < titleToggles.length; i++) updateTitleBarToggleVisuals(titleToggles[i]);
    syncUpdateBadgeVisuals();
  }

  function isUpdateMenuLabel(label) {
    return (
      label === '检查更新' ||
      label === 'Check for Updates' ||
      label === '正在检查更新...' ||
      label === '正在检查更新…' ||
      label === 'Checking for Updates...' ||
      label === 'Checking for Updates…' ||
      label === '正在下载更新...' ||
      label === '正在下载更新…' ||
      label === 'Downloading Update...' ||
      label === 'Downloading Update…' ||
      label === '重启以更新' ||
      label === 'Restart to Update'
    );
  }

  let activeUpdateModalRoot = null;
  let activeUpdateModalKeyHandler = null;
  let updateModalLocked = false;

  function modalT(zh, en) {
    return I18N_ENABLED ? zh : en;
  }

  function createModalTextEl(tag, attrName, text, extraAttrs) {
    const el = document.createElement(tag);
    if (attrName) el.setAttribute(attrName, 'true');
    if (extraAttrs && typeof extraAttrs === 'object') {
      const keys = Object.keys(extraAttrs);
      for (let i = 0; i < keys.length; i++) {
        el.setAttribute(keys[i], String(extraAttrs[keys[i]]));
      }
    }
    if (text !== undefined && text !== null && text !== '') {
      if (typeof document.createTextNode === 'function') {
        el.appendChild(document.createTextNode(String(text)));
      } else {
        el.textContent = String(text);
      }
    }
    return el;
  }

  function createModalSvgIcon(kind) {
    if (typeof document.createElementNS !== 'function') {
      return createModalTextEl('span', null, kind === 'warn' ? '!' : (kind === 'ok' ? '✓' : 'A'));
    }
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    if (kind === 'ok') {
      svg.setAttribute('viewBox', '0 0 20 20');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.setAttribute('fill', 'none');
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', 'M4.5 10.5L8.2 14.2L15.8 6.2');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '2.1');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
      return svg;
    }
    if (kind === 'warn') {
      svg.setAttribute('viewBox', '0 0 20 20');
      svg.setAttribute('width', '18');
      svg.setAttribute('height', '18');
      svg.setAttribute('fill', 'none');
      const p1 = document.createElementNS(NS, 'path');
      p1.setAttribute('d', 'M10 3.2L17.4 16H2.6L10 3.2Z');
      p1.setAttribute('stroke', 'currentColor');
      p1.setAttribute('stroke-width', '1.7');
      p1.setAttribute('stroke-linejoin', 'round');
      const p2 = document.createElementNS(NS, 'path');
      p2.setAttribute('d', 'M10 8V11.6M10 14.1H10.01');
      p2.setAttribute('stroke', 'currentColor');
      p2.setAttribute('stroke-width', '1.8');
      p2.setAttribute('stroke-linecap', 'round');
      svg.appendChild(p1);
      svg.appendChild(p2);
      return svg;
    }
    svg.setAttribute('viewBox', '0 0 180 180');
    svg.setAttribute('width', '19');
    svg.setAttribute('height', '19');
    svg.setAttribute('fill', 'currentColor');
    const logoPath = document.createElementNS(NS, 'path');
    logoPath.setAttribute('d', 'M144.248 149.062C151.748 154.688 162.998 150.938 152.685 140.625C121.748 110.625 128.31 28.125 89.8727 28.125C51.4352 28.125 57.9977 110.625 27.0602 140.625C15.8102 151.875 27.9977 154.688 35.4977 149.062C64.5602 129.375 62.6852 94.6875 89.8727 94.6875C117.06 94.6875 115.185 129.375 144.248 149.062Z');
    svg.appendChild(logoPath);
    return svg;
  }

  function closeUpdateModal(force) {
    if (updateModalLocked && !force) return false;
    if (activeUpdateModalKeyHandler && typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      try { document.removeEventListener('keydown', activeUpdateModalKeyHandler, true); } catch (_) {}
    }
    activeUpdateModalKeyHandler = null;
    if (activeUpdateModalRoot && activeUpdateModalRoot.parentNode && typeof activeUpdateModalRoot.parentNode.removeChild === 'function') {
      try { activeUpdateModalRoot.parentNode.removeChild(activeUpdateModalRoot); } catch (_) {}
    }
    activeUpdateModalRoot = null;
    updateModalLocked = false;
    return true;
  }

  function appendVersionCard(bodyEl, leftLabel, leftVal, rightLabel, rightVal, rightPillText) {
    const box = createModalTextEl('div', 'data-antigravity-i18n-modal-verbox', '');
    const leftCol = createModalTextEl('div', 'data-antigravity-i18n-modal-vercol', '');
    leftCol.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-verlabel', leftLabel));
    leftCol.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-verval', leftVal));
    box.appendChild(leftCol);
    if (rightLabel && rightVal) {
      box.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-verarrow', '→'));
      const rightCol = createModalTextEl('div', 'data-antigravity-i18n-modal-vercol', '');
      rightCol.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-verlabel', rightLabel));
      const rValEl = createModalTextEl('span', 'data-antigravity-i18n-modal-verval', rightVal, { 'data-accent': 'true' });
      if (rightPillText) {
        rValEl.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-pill', rightPillText));
      }
      rightCol.appendChild(rValEl);
      box.appendChild(rightCol);
    }
    bodyEl.appendChild(box);
  }

  function appendSyncedPackBar(bodyEl, packInfo) {
    if (!packInfo || !packInfo.packVersion) return;
    const bar = createModalTextEl('div', 'data-antigravity-i18n-modal-syncbar', '');
    bar.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-syncdot', ''));
    const countsPart = (packInfo.dictCount || packInfo.attrCount)
      ? modalT(
          `（${packInfo.dictCount || 0} 主词条 · ${packInfo.attrCount || 0} 属性词条）`,
          ` (${packInfo.dictCount || 0} entries · ${packInfo.attrCount || 0} attrs)`
        )
      : '';
    const text = modalT(
      `词库已同步至 v${packInfo.packVersion}${countsPart}，已实时生效无需重启。`,
      `Dictionary synced to v${packInfo.packVersion}${countsPart} and applied live.`
    );
    bar.appendChild(createModalTextEl('span', null, text));
    bodyEl.appendChild(bar);
  }

  function makeModalButton(label, variant, onClickFn, extraAttrs) {
    const btn = createModalTextEl('button', 'data-antigravity-i18n-modal-btn', label, {
      type: 'button',
      'data-variant': variant,
      ...(extraAttrs || {})
    });
    if (typeof btn.addEventListener === 'function' && typeof onClickFn === 'function') {
      btn.addEventListener('click', (ev) => {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        onClickFn(btn);
      });
    }
    return btn;
  }

  function setModalPrimaryLoading(btn, labelText) {
    if (!btn) return;
    btn.disabled = true;
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    btn.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-spinner', ''));
    btn.appendChild(createModalTextEl('span', null, labelText));
  }

  function setModalPrimaryIdle(btn, labelText) {
    if (!btn) return;
    btn.disabled = false;
    while (btn.firstChild) btn.removeChild(btn.firstChild);
    if (typeof document.createTextNode === 'function') {
      btn.appendChild(document.createTextNode(labelText));
    } else {
      btn.textContent = labelText;
    }
  }

  function renderUpdateModal(payload) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    const host = document.body || document.documentElement;
    if (!host || typeof host.appendChild !== 'function') return false;

    ensureTitleBarToggleStyles();
    closeUpdateModal(true);

    const stateObj = payload && typeof payload === 'object' ? payload : { status: 'loading' };
    const status = stateObj.status || 'loading';
    const otaBridge = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
    const currentEngineVer = stateObj.currentEngineVersion ||
      (window.__ANTIGRAVITY_I18N_META__ && window.__ANTIGRAVITY_I18N_META__.engineVersion) ||
      '1.0.0';
    const currentPackVer = stateObj.packVersion || window.__ANTIGRAVITY_I18N_PACK_VERSION__ || 'builtin';
    const engineInfo = stateObj.engineUpdate || null;
    const isEngineStatus = Boolean(
      status === 'engine_update_available' ||
      status === 'engine_upgrade_required' ||
      (status === 'updated' && engineInfo)
    );
    const isRequired = Boolean(status === 'engine_upgrade_required' || (engineInfo && engineInfo.required));
    const isReady = Boolean(engineInfo && engineInfo.ready);
    const isDismissed = Boolean(engineInfo && engineInfo.dismissed);
    const displayVer = engineInfo ? (engineInfo.engineVersion || engineInfo.minEngineVersion || '') : '';
    const notesText = (engineInfo && engineInfo.notes) ||
      (stateObj.autoSyncedPack && stateObj.autoSyncedPack.notes) ||
      (stateObj.manifest && stateObj.manifest.notes) ||
      '';

    const root = createModalTextEl('div', 'data-antigravity-i18n-modal-root', '', {
      role: 'dialog',
      'aria-modal': 'true',
      'data-browser-occluder': 'true',
      'data-status': status
    });
    const card = createModalTextEl('div', 'data-antigravity-i18n-modal-card', '', { tabindex: '-1' });

    const head = createModalTextEl('div', 'data-antigravity-i18n-modal-head', '');
    const iconKind = status === 'error' || status === 'disabled'
      ? 'warn'
      : (status === 'up_to_date' || status === 'updated' || status === 'pack_auto_synced') && !engineInfo
        ? 'ok'
        : 'logo';
    const iconWrap = createModalTextEl('div', 'data-antigravity-i18n-modal-icon', '', iconKind === 'warn' ? { 'data-tone': 'warn' } : null);
    iconWrap.appendChild(createModalSvgIcon(iconKind));
    head.appendChild(iconWrap);

    let titleText = modalT('检查汉化更新', 'Check i18n Updates');
    let subText = modalT('Antigravity 简体中文汉化补丁', 'Antigravity Simplified Chinese Patch');
    if (status === 'loading') {
      titleText = modalT('正在检查汉化更新…', 'Checking for i18n Updates...');
      subText = modalT('正在连接云端清单，请稍候', 'Fetching latest manifest...');
    } else if (status === 'upgrading') {
      titleText = modalT(`正在下载汉化补丁 v${stateObj.version || ''}`, `Updating i18n Patch v${stateObj.version || ''}`);
      subText = modalT('下载并校验完成后将自动重启客户端', 'Antigravity will restart automatically once verified');
    } else if (isEngineStatus) {
      if (isReady) {
        titleText = modalT(`新版汉化补丁 v${displayVer} 已就绪`, `i18n Patch v${displayVer} Ready`);
        subText = modalT('已完成后台下载与 SHA-256 校验，重启即可生效', 'Downloaded & SHA-256 verified — restart to apply');
      } else if (isRequired) {
        titleText = modalT(`发现新版汉化引擎 v${displayVer}`, `i18n Engine Update v${displayVer}`);
        subText = modalT('最新云端词库需要升级汉化引擎，应用内一键即可完成', 'Required by latest Cloud OTA dictionary — one-click update');
      } else {
        titleText = modalT(`发现新版汉化补丁 v${displayVer}`, `New i18n Patch v${displayVer}`);
        subText = modalT('支持在应用内直接下载校验并自动重启生效', 'Download, verify, and restart directly inside Antigravity');
      }
    } else if (status === 'pack_auto_synced') {
      titleText = modalT('后台已自动同步最新词库', 'Localization Pack Auto-Synced');
      subText = modalT('界面词条已静默热更新完成，无需重启', 'Applied silently in the background without restarting');
    } else if (status === 'updated') {
      titleText = modalT('已同步最新汉化词库', 'Localization Pack Updated');
      subText = modalT('当前窗口界面已实时刷新，无需重启', 'Applied live to this window without restarting');
    } else if (status === 'up_to_date') {
      titleText = modalT('当前已是最新版本', 'You Are Up to Date');
      subText = modalT('汉化补丁与云端词库均为最新状态', 'Both the patch engine and dictionary pack are current');
    } else if (status === 'disabled') {
      titleText = modalT('已禁用在线热更新', 'Cloud OTA Updates Disabled');
      subText = modalT('检测到环境变量 ANTIGRAVITY_I18N_NO_OTA 已启用', 'ANTIGRAVITY_I18N_NO_OTA is enabled');
    } else if (status === 'error') {
      titleText = modalT('检查汉化更新失败', 'Failed to Check for Updates');
      subText = modalT('无法连接到更新源，当前本地汉化不受影响', 'Could not reach update source; local localization is unaffected');
    }

    const titleWrap = createModalTextEl('div', 'data-antigravity-i18n-modal-title-wrap', '');
    titleWrap.appendChild(createModalTextEl('h3', 'data-antigravity-i18n-modal-title', titleText));
    titleWrap.appendChild(createModalTextEl('p', 'data-antigravity-i18n-modal-sub', subText));
    head.appendChild(titleWrap);

    const closeBtn = createModalTextEl('button', 'data-antigravity-i18n-modal-close', '×', {
      type: 'button',
      'aria-label': modalT('关闭', 'Close')
    });
    if (typeof closeBtn.addEventListener === 'function') {
      closeBtn.addEventListener('click', () => closeUpdateModal(false));
    }
    head.appendChild(closeBtn);
    card.appendChild(head);

    const body = createModalTextEl('div', 'data-antigravity-i18n-modal-body', '');
    let inlineErrSlot = null;

    if (status === 'loading' || status === 'upgrading') {
      const loadRow = createModalTextEl('div', 'data-antigravity-i18n-modal-loading', '');
      loadRow.appendChild(createModalTextEl('span', 'data-antigravity-i18n-modal-spinner', ''));
      loadRow.appendChild(createModalTextEl(
        'span',
        null,
        status === 'upgrading'
          ? modalT('正在下载并校验便携更新包，完成后自动重启…', 'Downloading and verifying portable update package...')
          : modalT('正在向云端检查词库与补丁版本…', 'Checking dictionary and patch versions...')
      ));
      body.appendChild(loadRow);
    } else if (isEngineStatus) {
      appendVersionCard(
        body,
        modalT('当前补丁', 'Current'),
        `v${currentEngineVer}`,
        modalT('最新版本', 'Latest'),
        `v${displayVer}`,
        isReady ? modalT('已下载就绪', 'Ready') : ''
      );
      if (status === 'updated') {
        appendSyncedPackBar(body, {
          packVersion: stateObj.packVersion,
          dictCount: stateObj.dictCount,
          attrCount: stateObj.attrCount
        });
      } else if (stateObj.autoSyncedPack) {
        appendSyncedPackBar(body, stateObj.autoSyncedPack);
      }
      if (notesText) {
        body.appendChild(createModalTextEl('div', 'data-antigravity-i18n-modal-notes-label', modalT('更新内容', "What's New")));
        body.appendChild(createModalTextEl('div', 'data-antigravity-i18n-modal-notes', notesText));
      }
      if (stateObj.offlineCached) {
        body.appendChild(createModalTextEl(
          'div',
          'data-antigravity-i18n-modal-sub',
          modalT('注：本次联网复查未通，以上为上次检测缓存的更新信息。', 'Note: Showing previously cached update details while offline.')
        ));
      }
      inlineErrSlot = createModalTextEl('div', null, '');
      body.appendChild(inlineErrSlot);
    } else if (status === 'pack_auto_synced' || status === 'updated') {
      const packMeta = status === 'pack_auto_synced'
        ? (stateObj.autoSyncedPack || { packVersion: currentPackVer })
        : { packVersion: currentPackVer, dictCount: stateObj.dictCount, attrCount: stateObj.attrCount };
      appendSyncedPackBar(body, packMeta);
      appendVersionCard(
        body,
        modalT('补丁版本', 'Patch Version'),
        `v${currentEngineVer}`,
        modalT('当前词库', 'Dictionary'),
        `v${packMeta.packVersion || currentPackVer}`
      );
      if (notesText) {
        body.appendChild(createModalTextEl('div', 'data-antigravity-i18n-modal-notes-label', modalT('更新内容', "What's New")));
        body.appendChild(createModalTextEl('div', 'data-antigravity-i18n-modal-notes', notesText));
      }
    } else if (status === 'up_to_date') {
      appendVersionCard(
        body,
        modalT('补丁版本', 'Patch Version'),
        `v${currentEngineVer}`,
        modalT('当前词库', 'Dictionary'),
        `v${currentPackVer}`
      );
    } else if (status === 'disabled') {
      body.appendChild(createModalTextEl(
        'div',
        'data-antigravity-i18n-modal-notes',
        modalT(
          '当前仅使用本地内置汉化词库。如需开启自动同步与一键更新，请移除环境变量 ANTIGRAVITY_I18N_NO_OTA 后重启。',
          'Only the built-in local dictionary is active. Remove ANTIGRAVITY_I18N_NO_OTA and restart to re-enable updates.'
        )
      ));
    } else if (status === 'error') {
      body.appendChild(createModalTextEl(
        'div',
        'data-antigravity-i18n-modal-error',
        stateObj.error || modalT('无法连接到云端清单，请检查网络或代理设置后重试。', 'Unable to fetch OTA manifest. Check your network/proxy and retry.')
      ));
    }

    card.appendChild(body);

    const foot = createModalTextEl('div', 'data-antigravity-i18n-modal-foot', '');
    const actions = createModalTextEl('div', 'data-antigravity-i18n-modal-actions', '');

    if (isEngineStatus) {
      let skipBtn = null;
      let laterBtn = null;
      if (!isDismissed && otaBridge && typeof otaBridge.dismissEngineUpdate === 'function') {
        skipBtn = makeModalButton(modalT('忽略此版本', 'Skip This Version'), 'ghost', () => {
          try {
            Promise.resolve(otaBridge.dismissEngineUpdate(displayVer)).catch(() => {});
          } catch (_) {}
          closeUpdateModal(true);
        }, { 'data-antigravity-i18n-modal-skip': 'true' });
        foot.appendChild(skipBtn);
      }

      laterBtn = makeModalButton(
        isDismissed ? modalT('关闭', 'Close') : modalT('稍后再说', 'Later'),
        'secondary',
        () => closeUpdateModal(false),
        { 'data-antigravity-i18n-modal-later': 'true' }
      );
      actions.appendChild(laterBtn);

      const idleLabel = isReady
        ? modalT('立即重启并更新', 'Restart to Update')
        : modalT('立即更新并重启', 'Update & Restart');
      const primaryBtn = makeModalButton(idleLabel, 'primary', (btn) => {
        if (!otaBridge || typeof otaBridge.installEngineUpdate !== 'function') {
          closeUpdateModal(false);
          return;
        }
        updateModalLocked = true;
        closeBtn.disabled = true;
        if (skipBtn) skipBtn.disabled = true;
        if (laterBtn) laterBtn.disabled = true;
        if (inlineErrSlot) {
          while (inlineErrSlot.firstChild) inlineErrSlot.removeChild(inlineErrSlot.firstChild);
        }
        setModalPrimaryLoading(
          btn,
          isReady
            ? modalT('正在准备重启更新…', 'Preparing restart...')
            : modalT(`正在下载并校验 v${displayVer}…`, `Downloading v${displayVer}...`)
        );
        Promise.resolve(otaBridge.installEngineUpdate(engineInfo))
          .then((upgRes) => {
            if (upgRes && upgRes.status === 'restarting') {
              setModalPrimaryLoading(btn, modalT('准备完成，正在重启…', 'Restarting Antigravity...'));
              return;
            }
            updateModalLocked = false;
            closeBtn.disabled = false;
            if (skipBtn) skipBtn.disabled = false;
            if (laterBtn) laterBtn.disabled = false;
            setModalPrimaryIdle(btn, modalT('重试更新', 'Retry Update'));
            if (inlineErrSlot) {
              inlineErrSlot.appendChild(createModalTextEl(
                'div',
                'data-antigravity-i18n-modal-error',
                modalT(
                  `更新失败：${(upgRes && upgRes.error) || '未知网络错误'}`,
                  `Update failed: ${(upgRes && upgRes.error) || 'Unknown error'}`
                )
              ));
            }
          })
          .catch((err) => {
            updateModalLocked = false;
            closeBtn.disabled = false;
            if (skipBtn) skipBtn.disabled = false;
            if (laterBtn) laterBtn.disabled = false;
            setModalPrimaryIdle(btn, modalT('重试更新', 'Retry Update'));
            if (inlineErrSlot) {
              inlineErrSlot.appendChild(createModalTextEl(
                'div',
                'data-antigravity-i18n-modal-error',
                modalT(
                  `更新失败：${(err && err.message) || String(err)}`,
                  `Update failed: ${(err && err.message) || String(err)}`
                )
              ));
            }
          });
      }, { 'data-antigravity-i18n-modal-primary': 'true' });
      actions.appendChild(primaryBtn);
    } else if (status === 'error') {
      actions.appendChild(makeModalButton(modalT('关闭', 'Close'), 'secondary', () => closeUpdateModal(false)));
      if (otaBridge && typeof otaBridge.checkForUpdates === 'function') {
        actions.appendChild(makeModalButton(modalT('重试', 'Retry'), 'primary', () => {
          openInteractiveUpdateCheck();
        }, { 'data-antigravity-i18n-modal-primary': 'true' }));
      }
    } else if (status === 'loading') {
      actions.appendChild(makeModalButton(modalT('取消', 'Cancel'), 'secondary', () => closeUpdateModal(false)));
    } else {
      actions.appendChild(makeModalButton(modalT('好的', 'Done'), 'primary', () => closeUpdateModal(false), {
        'data-antigravity-i18n-modal-primary': 'true'
      }));
    }

    foot.appendChild(actions);
    card.appendChild(foot);
    root.appendChild(card);

    if (typeof root.addEventListener === 'function') {
      root.addEventListener('click', (ev) => {
        if (ev && ev.target === root) closeUpdateModal(false);
      });
    }
    if (typeof document.addEventListener === 'function') {
      activeUpdateModalKeyHandler = (ev) => {
        if (ev && ev.key === 'Escape') {
          if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
          closeUpdateModal(false);
        }
      };
      document.addEventListener('keydown', activeUpdateModalKeyHandler, true);
    }

    host.appendChild(root);
    activeUpdateModalRoot = root;
    if (typeof card.focus === 'function') {
      try { card.focus(); } catch (_) {}
    }
    return true;
  }

  function openInteractiveUpdateCheck() {
    const otaBridge = typeof window !== 'undefined' ? window.antigravityI18nOta : null;
    if (!otaBridge || typeof otaBridge.checkForUpdates !== 'function') return;
    const supportsInAppModal = typeof otaBridge.installEngineUpdate === 'function';
    if (!supportsInAppModal) {
      try {
        Promise.resolve(otaBridge.checkForUpdates()).catch(() => {});
      } catch (_) {}
      return;
    }
    renderUpdateModal({ status: 'loading' });
    const reqToken = activeUpdateModalRoot;
    try {
      Promise.resolve(otaBridge.checkForUpdates({ ui: 'modal' }))
        .then((res) => {
          if (activeUpdateModalRoot !== reqToken) return;
          renderUpdateModal(res || { status: 'error', error: 'Empty update response' });
        })
        .catch((err) => {
          if (activeUpdateModalRoot !== reqToken) return;
          renderUpdateModal({ status: 'error', error: (err && err.message) || String(err) });
        });
    } catch (err) {
      renderUpdateModal({ status: 'error', error: (err && err.message) || String(err) });
    }
  }

  function ensureTitleBarOtaMenuItem(rootEl) {
    if (
      typeof document === 'undefined' ||
      typeof document.createElement !== 'function' ||
      !window.antigravityI18nOta
    ) {
      return;
    }
    const otaBridge = window.antigravityI18nOta;
    if (typeof otaBridge.checkForUpdates !== 'function') return;
    const triggerOtaCheck = () => {
      openInteractiveUpdateCheck();
    };
    const otaLabel = getOtaMenuItemLabel();

    const candidates = [];
    if (rootEl && rootEl.nodeType === 1) {
      if (rootEl.matches && rootEl.matches('[data-testid="title-menu-bar-option"]')) {
        candidates.push(rootEl);
      } else if (rootEl.querySelectorAll) {
        const list = rootEl.querySelectorAll('[data-testid="title-menu-bar-option"]');
        for (let i = 0; i < list.length; i++) candidates.push(list[i]);
      }
    }
    for (let i = 0; i < candidates.length; i++) {
      const optBtn = candidates[i];
      if (!optBtn || !optBtn.closest || !optBtn.closest('[data-testid="title-menu-bar"]')) continue;
      if (optBtn.getAttribute && optBtn.getAttribute('data-antigravity-i18n-ota-item') === 'true') {
        continue;
      }
      const label = (optBtn.textContent || '').trim();
      if (!isUpdateMenuLabel(label)) {
        continue;
      }
      const itemWrapper = optBtn.parentElement;
      const menuPopup = itemWrapper && itemWrapper.parentElement;
      if (!menuPopup) continue;
      if (menuPopup.querySelector && menuPopup.querySelector('[data-antigravity-i18n-ota-item="true"]')) {
        applyUpdateBadgeToOtaItem(menuPopup.querySelector('[data-antigravity-i18n-ota-item="true"]'));
        continue;
      }

      const otaWrapper = makeTitleMenuButton(
        optBtn,
        'data-antigravity-i18n-ota-item',
        otaLabel,
        triggerOtaCheck
      );
      if (itemWrapper.nextSibling) {
        menuPopup.insertBefore(otaWrapper, itemWrapper.nextSibling);
      } else {
        menuPopup.appendChild(otaWrapper);
      }
    }

    const logoMenus = [];
    const seenMenus = new Set();
    const pushLogoMenu = (el) => {
      if (el && el.nodeType === 1 && !seenMenus.has(el)) {
        seenMenus.add(el);
        logoMenus.push(el);
      }
    };
    if (rootEl && rootEl.nodeType === 1) {
      if (rootEl.matches && rootEl.matches('[data-testid="app-logo-menu"]')) {
        pushLogoMenu(rootEl);
      } else if (rootEl.closest && rootEl.closest('[data-testid="app-logo-menu"]')) {
        pushLogoMenu(rootEl.closest('[data-testid="app-logo-menu"]'));
      } else if (rootEl.querySelectorAll) {
        const foundMenus = rootEl.querySelectorAll('[data-testid="app-logo-menu"]');
        for (let i = 0; i < foundMenus.length; i++) pushLogoMenu(foundMenus[i]);
      }
    }

    for (let i = 0; i < logoMenus.length; i++) {
      const menuEl = logoMenus[i];
      if (menuEl.querySelector && menuEl.querySelector('[data-antigravity-i18n-ota-item="true"]')) {
        applyUpdateBadgeToOtaItem(menuEl.querySelector('[data-antigravity-i18n-ota-item="true"]'));
        continue;
      }
      const menuItems = menuEl.querySelectorAll ? menuEl.querySelectorAll('[role="menuitem"]') : [];
      for (let j = 0; j < menuItems.length; j++) {
        const optEl = menuItems[j];
        if (!optEl) continue;
        if (optEl.getAttribute && optEl.getAttribute('data-antigravity-i18n-ota-item') === 'true') {
          continue;
        }
        const label = (optEl.textContent || '').trim();
        if (!isUpdateMenuLabel(label)) {
          continue;
        }
        const groupEl = optEl.parentElement;
        if (!groupEl) continue;
        const otaItem = makeAppLogoMenuItem(
          optEl,
          'data-antigravity-i18n-ota-item',
          otaLabel,
          triggerOtaCheck
        );
        if (optEl.nextSibling) {
          groupEl.insertBefore(otaItem, optEl.nextSibling);
        } else {
          groupEl.appendChild(otaItem);
        }
        break;
      }
    }
    syncUpdateBadgeVisuals(rootEl);
  }

  function restoreOriginalAttrs(node) {
    if (!ORIG_ATTRS || !node || node.nodeType !== 1) return;
    const attrMap = ORIG_ATTRS.get(node);
    if (!attrMap) return;
    attrMap.forEach((rec, attr) => {
      if (node.getAttribute && node.getAttribute(attr) === rec.translated && rec.orig !== rec.translated) {
        node.setAttribute(attr, rec.orig);
      }
    });
  }

  function restoreOriginalSubtree(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      if (ORIG_TEXT) {
        const rec = ORIG_TEXT.get(root);
        if (rec && root.nodeValue === rec.translated && rec.orig !== rec.translated) {
          root.nodeValue = rec.orig;
        }
      }
      return;
    }
    if (root.nodeType === 1) {
      if (isInjectedI18nControl(root)) return;
      restoreOriginalAttrs(root);
      if (root.shadowRoot) {
        restoreOriginalSubtree(root.shadowRoot);
      }
      for (let child = root.firstChild; child; child = child.nextSibling) {
        restoreOriginalSubtree(child);
      }
    } else if (root.nodeType === 11) {
      for (let child = root.firstChild; child; child = child.nextSibling) {
        restoreOriginalSubtree(child);
      }
    }
  }

  function restoreAutoMtSubtree(root) {
    if (!root) return;
    if (root.nodeType === 3) {
      if (ORIG_TEXT) {
        const rec = ORIG_TEXT.get(root);
        if (rec && rec.fromAutoMt && root.nodeValue === rec.translated && rec.orig !== rec.translated) {
          root.nodeValue = rec.orig;
        }
      }
      return;
    }
    if (root.nodeType === 1) {
      if (isInjectedI18nControl(root)) return;
      if (root.shadowRoot) {
        restoreAutoMtSubtree(root.shadowRoot);
      }
      for (let child = root.firstChild; child; child = child.nextSibling) {
        restoreAutoMtSubtree(child);
      }
    } else if (root.nodeType === 11) {
      for (let child = root.firstChild; child; child = child.nextSibling) {
        restoreAutoMtSubtree(child);
      }
    }
  }

  function translateSubtree(root) {
    if (!root) return;
    translateNode(root);
  }

  window.__antigravityTranslateString = translateString;
  window.__antigravityTranslateAll = function () {
    if (!I18N_ENABLED) return;
    const root = typeof document !== 'undefined' ? (document.documentElement || document.body) : null;
    if (root) {
      translateSubtree(root);
    }
  };
  window.__antigravityIsI18nEnabled = function () {
    return I18N_ENABLED;
  };
  window.__antigravityIsAutoMtEnabled = function () {
    return AUTO_MT_ENABLED;
  };
  window.__antigravityGetUpdateBadgeState = function () {
    return { ...UPDATE_BADGE_STATE };
  };
  window.__antigravitySetUpdateBadgeState = function (nextState) {
    UPDATE_BADGE_STATE = normalizeUpdateBadgeState(nextState);
    if (typeof window !== 'undefined') {
      window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ = { ...UPDATE_BADGE_STATE };
    }
    syncUpdateBadgeVisuals();
    return { ...UPDATE_BADGE_STATE };
  };
  window.__antigravityOpenUpdateModal = function (payload) {
    return renderUpdateModal(payload);
  };
  window.__antigravityCloseUpdateModal = function () {
    return closeUpdateModal(true);
  };
  window.__antigravitySetAutoMtEnabled = function (enabled) {
    const nextEnabled = Boolean(enabled);
    if (nextEnabled === AUTO_MT_ENABLED) {
      return AUTO_MT_ENABLED;
    }
    AUTO_MT_ENABLED = nextEnabled;
    const root = typeof document !== 'undefined' ? (document.documentElement || document.body) : null;
    const coversAllPortals = Boolean(typeof document !== 'undefined' && root && root === document.documentElement);
    if (AUTO_MT_ENABLED) {
      if (I18N_ENABLED) {
        if (root) translateSubtree(root);
        if (typeof document !== 'undefined' && !coversAllPortals) translatePortals();
      }
    } else {
      if (root) restoreAutoMtSubtree(root);
      if (typeof document !== 'undefined' && !coversAllPortals) {
        const queryRoot = (document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
          ? document.documentElement
          : (typeof document.querySelectorAll === 'function' ? document : null);
        if (queryRoot) {
          const portals = queryRoot.querySelectorAll(PORTAL_SELECTOR);
          for (let i = 0; i < portals.length; i++) {
            const p = portals[i];
            if (!p) continue;
            if (p.parentElement && p.parentElement.closest && p.parentElement.closest(PORTAL_SELECTOR)) {
              continue;
            }
            restoreAutoMtSubtree(p);
          }
        }
      }
    }
    return AUTO_MT_ENABLED;
  };
  window.__antigravitySetI18nEnabled = function (enabled) {
    const nextEnabled = Boolean(enabled);
    if (nextEnabled === I18N_ENABLED) {
      updateInjectedTitleBarLabels();
      return I18N_ENABLED;
    }
    I18N_ENABLED = nextEnabled;
    const root = typeof document !== 'undefined' ? (document.documentElement || document.body) : null;
    const coversAllPortals = Boolean(typeof document !== 'undefined' && root && root === document.documentElement);
    if (I18N_ENABLED) {
      if (root) translateSubtree(root);
      if (typeof document !== 'undefined' && !coversAllPortals) translatePortals();
      if (root) syncAllLexicalEditors(root);
    } else {
      if (root) restoreOriginalSubtree(root);
      if (typeof document !== 'undefined' && !coversAllPortals) {
        const queryRoot = (document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
          ? document.documentElement
          : (typeof document.querySelectorAll === 'function' ? document : null);
        if (queryRoot) {
          const portals = queryRoot.querySelectorAll(PORTAL_SELECTOR);
          for (let i = 0; i < portals.length; i++) {
            const p = portals[i];
            if (!p) continue;
            if (p.parentElement && p.parentElement.closest && p.parentElement.closest(PORTAL_SELECTOR)) {
              continue;
            }
            restoreOriginalSubtree(p);
          }
        }
      }
      if (root) syncAllLexicalEditors(root);
    }
    updateInjectedTitleBarLabels();
    return I18N_ENABLED;
  };
  window.__antigravityApplyOtaPack = function (pack) {
    if (!pack || typeof pack !== 'object') return false;
    if (!pack.dictionary || typeof pack.dictionary !== 'object' || Array.isArray(pack.dictionary)) return false;
    if (!pack.attrDict || typeof pack.attrDict !== 'object' || Array.isArray(pack.attrDict)) return false;
    if (typeof pack.packVersion === 'string' && pack.packVersion && window.__ANTIGRAVITY_I18N_PACK_VERSION__ === pack.packVersion) {
      return false;
    }
    const nextPreserve = Array.isArray(pack.preserveList) ? pack.preserveList : PRESERVE_LIST;
    rebuildDictIndexes(pack.dictionary, pack.attrDict, nextPreserve, Array.isArray(pack.rules) ? pack.rules : []);
    if (typeof pack.packVersion === 'string' && pack.packVersion) {
      window.__ANTIGRAVITY_I18N_PACK_VERSION__ = pack.packVersion;
    }
    window.__ANTIGRAVITY_I18N_META__ = {
      ...(window.__ANTIGRAVITY_I18N_META__ || {}),
      packVersion: window.__ANTIGRAVITY_I18N_PACK_VERSION__,
      builtAt: pack.builtAt || (window.__ANTIGRAVITY_I18N_META__ && window.__ANTIGRAVITY_I18N_META__.builtAt) || '',
      dictCount: EXACT_MAP.size,
      attrCount: ATTR_MAP.size,
      ruleCount: OTA_DYNAMIC_RULES.length
    };
    if (I18N_ENABLED) {
      try {
        window.__antigravityTranslateAll();
        if (typeof document !== 'undefined' && !document.documentElement && document.querySelectorAll) {
          translatePortals();
        }
      } catch (_) {}
    }
    return true;
  };

  const observedRoots = new WeakSet();
  const VISIBILITY_ATTRS = ['style', 'hidden', 'open', 'aria-hidden', 'data-open', 'data-state'];
  const OBSERVED_ATTRS = TARGET_ATTRS.concat(VISIBILITY_ATTRS);

  function isElementHiddenForAttr(el, attrName) {
    if (!el || !el.getAttribute) return false;
    const val = el.getAttribute(attrName);
    if (attrName === 'aria-hidden' && val === 'true') return true;
    if (attrName === 'hidden' && val !== null) return true;
    if (attrName === 'open' && val === null && el.nodeName === 'DETAILS') return true;
    if (attrName === 'data-state' && val === 'closed') return true;
    if (attrName === 'data-open' && (val === 'false' || val === null)) return true;
    if (attrName === 'style') {
      if (el.style && el.style.display === 'none') return true;
      if (val && /(?:^|;)\s*display\s*:\s*none\b/i.test(val)) return true;
    }
    return false;
  }

  function observeRoot(root) {
    if (!root || observedRoots.has(root) || typeof MutationObserver === 'undefined') return;
    observedRoots.add(root);

    try {
      let burstWindowStart = 0;
      let burstCount = 0;
      let cooldownUntil = 0;
      let cooldownTimer = 0;

      const observer = new MutationObserver((mutations) => {
        const now = Date.now();
        if (now < cooldownUntil) {
          if (typeof observer.takeRecords === 'function') observer.takeRecords();
          return;
        }
        if (!burstWindowStart || now - burstWindowStart > 500) {
          burstWindowStart = now;
          burstCount = 1;
        } else {
          burstCount += 1;
          if (burstCount > 60) {
            cooldownUntil = now + 120;
            burstCount = 0;
            if (typeof observer.takeRecords === 'function') observer.takeRecords();
            if (!cooldownTimer) {
              cooldownTimer = setTimeout(() => {
                cooldownTimer = 0;
                if (I18N_ENABLED) {
                  translatePortals();
                  scheduleFullTranslate();
                }
              }, 130);
            }
            return;
          }
        }

        try {
          if (!I18N_ENABLED) {
            const needToggle = !cachedTitleBarToggle || cachedTitleBarToggle.isConnected === false;
            const disabledAdded = new Set();
            for (let i = 0; i < mutations.length; i++) {
              const m = mutations[i];
              if (m && m.type === 'childList') {
                for (let j = 0; j < m.addedNodes.length; j++) {
                  const added = m.addedNodes[j];
                  if (!added || isInjectedI18nControl(added)) continue;
                  disabledAdded.add(added);
                }
              }
            }
            disabledAdded.forEach((added) => {
              if (added.parentNode && disabledAdded.has(added.parentNode)) return;
              if (needToggle) {
                if (containsTitleMenuBar(added)) {
                  ensureTitleBarLangToggle(added);
                  ensureTitleBarOtaMenuItem(added);
                }
              } else if (isTitleMenuRelated(added)) {
                ensureTitleBarOtaMenuItem(added);
              }
            });
            return;
          }

          const addedSet = new Set();
          const charSet = new Set();
          const attrSet = new Set();
          const visList = [];
          const visSeen = new Set();

          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (!m) continue;
            if (m.type === 'childList') {
              for (let j = 0; j < m.addedNodes.length; j++) {
                const added = m.addedNodes[j];
                if (!added || isInjectedI18nControl(added)) continue;
                if (recentProtoInserted && recentProtoInserted.has(added)) continue;
                addedSet.add(added);
              }
            } else if (m.type === 'characterData') {
              if (m.target && !isInjectedI18nControl(m.target)) {
                charSet.add(m.target);
              }
            } else if (m.type === 'attributes' && m.target) {
              if (isInjectedI18nControl(m.target)) continue;
              if (TARGET_ATTRS.includes(m.attributeName)) {
                attrSet.add(m.target);
              } else if (VISIBILITY_ATTRS.includes(m.attributeName) && !isElementHiddenForAttr(m.target, m.attributeName)) {
                if (m.attributeName === 'style') {
                  if (m.target.matches && m.target.matches(PORTAL_SELECTOR)) {
                    if (!visSeen.has(m.target)) {
                      visSeen.add(m.target);
                      visList.push(m.target);
                    }
                  }
                } else if (
                  m.attributeName === 'aria-hidden' &&
                  (isShellContainer(m.target) || (typeof m.target.childElementCount === 'number' && m.target.childElementCount > 30 && !(m.target.matches && m.target.matches(PORTAL_SELECTOR))))
                ) {
                  // 弹窗关闭移除根容器 aria-hidden 时不再整树重扫
                } else if (!visSeen.has(m.target)) {
                  visSeen.add(m.target);
                  visList.push(m.target);
                }
              }
            }
          }

          addedSet.forEach((added) => {
            if (added.parentNode && addedSet.has(added.parentNode)) return;
            translateSubtree(added);
          });
          charSet.forEach((target) => {
            if (!addedSet.has(target)) {
              translateNode(target);
            }
          });
          attrSet.forEach((target) => {
            if (!addedSet.has(target)) {
              translateElementAttrs(target);
            }
          });
          if (visList.length > 0) {
            for (let i = 0; i < visList.length; i++) {
              const target = visList[i];
              if (!addedSet.has(target)) {
                translateSubtree(target);
              }
            }
            schedulePortalTranslate();
          }
        } finally {
          if (typeof observer.takeRecords === 'function') {
            observer.takeRecords();
          }
        }
      });

      observer.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: OBSERVED_ATTRS
      });
    } catch (e) {}
  }

  function collectInsertTargets(node) {
    if (!node) return null;
    if (node.nodeType === 11 && node.childNodes) {
      return Array.prototype.slice.call(node.childNodes);
    }
    return node;
  }

  function translateInsertedTargets(targets) {
    if (!targets) return;
    if (Array.isArray(targets)) {
      for (let i = 0; i < targets.length; i++) {
        translateSubtree(targets[i]);
        if (I18N_ENABLED) markProtoInserted(targets[i]);
      }
    } else {
      translateSubtree(targets);
      if (I18N_ENABLED) markProtoInserted(targets);
    }
  }

  if (typeof Node !== 'undefined' && Node.prototype) {
    const origAppendChild = Node.prototype.appendChild;
    Node.prototype.appendChild = function (child) {
      const targets = this && this.isConnected ? collectInsertTargets(child) : null;
      const res = origAppendChild.call(this, child);
      if (targets) {
        try {
          translateInsertedTargets(targets);
        } catch (e) {}
      }
      return res;
    };

    const origInsertBefore = Node.prototype.insertBefore;
    Node.prototype.insertBefore = function (newNode, referenceNode) {
      const targets = this && this.isConnected ? collectInsertTargets(newNode) : null;
      const res = origInsertBefore.call(this, newNode, referenceNode);
      if (targets) {
        try {
          translateInsertedTargets(targets);
        } catch (e) {}
      }
      return res;
    };
  }

  if (typeof Element !== 'undefined' && Element.prototype) {
    ['append', 'prepend', 'replaceChildren'].forEach((method) => {
      const orig = Element.prototype[method];
      if (typeof orig === 'function') {
        Element.prototype[method] = function (...nodes) {
          const targets = [];
          if (this && this.isConnected && !shouldIgnoreTextParent(this)) {
            for (let i = 0; i < nodes.length; i++) {
              if (typeof nodes[i] === 'string') {
                if (I18N_ENABLED) {
                  try {
                    const rawStr = nodes[i];
                    const transStr = translateString(rawStr, this);
                    if (transStr !== rawStr) {
                      if (typeof document !== 'undefined' && typeof document.createTextNode === 'function') {
                        const tn = document.createTextNode(rawStr);
                        applyTextTranslation(tn, rawStr, transStr);
                        nodes[i] = tn;
                      } else {
                        nodes[i] = transStr;
                      }
                    }
                  } catch (e) {}
                }
              } else if (nodes[i] && typeof nodes[i] === 'object' && nodes[i].nodeType) {
                const collected = collectInsertTargets(nodes[i]);
                if (Array.isArray(collected)) {
                  for (let j = 0; j < collected.length; j++) targets.push(collected[j]);
                } else if (collected) {
                  targets.push(collected);
                }
              }
            }
          }
          const res = orig.apply(this, nodes);
          if (this && this.isConnected && targets.length > 0) {
            for (let i = 0; i < targets.length; i++) {
              try {
                translateSubtree(targets[i]);
                if (I18N_ENABLED) markProtoInserted(targets[i]);
              } catch (e) {}
            }
          }
          return res;
        };
      }
    });

    if (Element.prototype.attachShadow) {
      const origAttachShadow = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) {
        const shadow = origAttachShadow.call(this, init);
        try {
          observeRoot(shadow);
          if (I18N_ENABLED && this && this.isConnected) {
            translateSubtree(shadow);
          }
        } catch (e) {}
        return shadow;
      };
    }
  }

  const PORTAL_SELECTOR = [
    '[role="tooltip"]', '.compact-tooltip', '[role="dialog"]', '[role="menu"]', '[role="listbox"]',
    '[data-hover-card-popup]',
    '[data-base-ui-portal]', '[data-radix-popper-content-wrapper]',
    '[data-floating-ui-portal]', '.tippy-box', '.monaco-hover',
    '.settings-modal-container', '.settings-modal-backdrop',
    '.agy-dialog', '[aria-modal="true"]'
  ].join(', ');

  function translatePortals() {
    if (!I18N_ENABLED || !document.querySelectorAll) return;
    const queryRoot = (document.documentElement && typeof document.documentElement.querySelectorAll === 'function')
      ? document.documentElement
      : document;
    const portals = queryRoot.querySelectorAll(PORTAL_SELECTOR);
    for (let i = 0; i < portals.length; i++) {
      const p = portals[i];
      if (!p) continue;
      if (p.parentElement && p.parentElement.closest && p.parentElement.closest(PORTAL_SELECTOR)) {
        continue;
      }
      translateSubtree(p);
    }
  }

  let portalRafId = 0;
  function schedulePortalTranslate() {
    if (!I18N_ENABLED || portalRafId) return;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    portalRafId = raf(() => {
      portalRafId = 0;
      translatePortals();
    });
  }

  const HOVER_TRIGGER_SELECTOR = 'button, [role="button"], [role="menuitem"], [role="option"], [data-tooltip-id], [aria-describedby], [title], [data-hover-card-trigger], a, [tabindex], [aria-haspopup]';
  const HOVER_DELAY_STEPS = [80, 260, 500];
  let hoverDelayTimers = [];
  let lastHoverTargetRef = null;
  function getLastHoverTarget() {
    if (!lastHoverTargetRef) return null;
    return typeof WeakRef === 'function' ? (lastHoverTargetRef.deref() || null) : lastHoverTargetRef;
  }
  function setLastHoverTarget(el) {
    lastHoverTargetRef = el ? (typeof WeakRef === 'function' ? new WeakRef(el) : el) : null;
  }
  function isShellContainer(el) {
    if (!el) return true;
    if (el === document.documentElement || el === document.body || el.id === 'root' || el.id === 'app') return true;
    const p = el.parentElement;
    if (
      p &&
      ((typeof document !== 'undefined' && p === document.body) || p.id === 'root' || p.id === 'app') &&
      !(el.matches && el.matches(PORTAL_SELECTOR))
    ) {
      return true;
    }
    return false;
  }
  function isSmallHoverTarget(el) {
    if (!el || el.nodeType !== 1 || isShellContainer(el)) return false;
    if (typeof el.childElementCount === 'number' && el.childElementCount > 15) return false;
    return !shouldIgnoreElement(el);
  }
  function isInteractiveHoverTarget(el) {
    if (!el || el.nodeType !== 1 || isShellContainer(el)) return false;
    if (el.closest && el.closest('[data-tooltip-id], [aria-describedby], [data-hover-card-trigger]')) {
      return true;
    }
    if (!isSmallHoverTarget(el)) return false;
    return Boolean(el.closest && el.closest(HOVER_TRIGGER_SELECTOR));
  }

  function scheduleDelayedHoverTranslate(targetEl) {
    if (!I18N_ENABLED) return;
    for (let i = 0; i < hoverDelayTimers.length; i++) {
      clearTimeout(hoverDelayTimers[i]);
    }
    hoverDelayTimers = [];
    for (let i = 0; i < HOVER_DELAY_STEPS.length; i++) {
      const delay = HOVER_DELAY_STEPS[i];
      const tid = setTimeout(() => {
        if (!I18N_ENABLED) return;
        if (isSmallHoverTarget(targetEl) && targetEl.isConnected) {
          translateSubtree(targetEl);
        }
        translatePortals();
      }, delay);
      hoverDelayTimers.push(tid);
    }
  }

  let fullTimer = 0;
  function scheduleFullTranslate() {
    if (!I18N_ENABLED || fullTimer) return;
    fullTimer = setTimeout(() => {
      fullTimer = 0;
      window.__antigravityTranslateAll();
    }, 40);
  }

  let settledTimer = 0;
  function scheduleSettledTranslate(delay = 280) {
    if (!I18N_ENABLED) return;
    if (settledTimer) clearTimeout(settledTimer);
    settledTimer = setTimeout(() => {
      settledTimer = 0;
      if (!I18N_ENABLED) return;
      if (typeof document === 'undefined' || !document.documentElement) {
        translatePortals();
      }
      window.__antigravityTranslateAll();
    }, delay);
  }

  function initEngine() {
    engineBooted = true;
    if (document.documentElement) {
      observeRoot(document.documentElement);
      ensureTitleBarLangToggle(document.documentElement);
    }
    window.__antigravityTranslateAll();
    updateInjectedTitleBarLabels();
    if (
      typeof window !== 'undefined' &&
      !window.__ANTIGRAVITY_I18N_UPDATE_BADGE__ &&
      window.antigravityI18nOta &&
      typeof window.antigravityI18nOta.getUpdateBadge === 'function'
    ) {
      try {
        Promise.resolve(window.antigravityI18nOta.getUpdateBadge())
          .then((badge) => {
            if (badge && typeof badge === 'object') {
              window.__antigravitySetUpdateBadgeState(badge);
            }
          })
          .catch(() => {});
      } catch (_) {}
    }
    scheduleSettledTranslate(350);
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initEngine);
    } else {
      initEngine();
    }

    ['pointerenter', 'focusin'].forEach((eventName) => {
      document.addEventListener(eventName, (e) => {
        if (!I18N_ENABLED) return;
        const target = e ? e.target : null;
        if (isSmallHoverTarget(target) && target !== getLastHoverTarget()) {
          setLastHoverTarget(target);
          translateSubtree(target);
        }
        if (eventName === 'focusin' || isInteractiveHoverTarget(target)) {
          schedulePortalTranslate();
          scheduleDelayedHoverTranslate(target);
        }
      }, { capture: true, passive: true });
    });

    ['click', 'keydown'].forEach((eventName) => {
      document.addEventListener(eventName, (e) => {
        if (!I18N_ENABLED) return;
        if (eventName === 'keydown' && e && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== 'Enter' && e.key !== 'Escape') {
          return;
        }
        const target = e ? e.target : null;
        if (isSmallHoverTarget(target)) {
          translateSubtree(target);
        }
        schedulePortalTranslate();
      }, { capture: true, passive: true });
    });
  }

  if (typeof window !== 'undefined') {
    if (window.history && !window.history.__antigravityHistoryPatched) {
      try {
        window.history.__antigravityHistoryPatched = true;
        ['pushState', 'replaceState'].forEach((fnName) => {
          const orig = window.history[fnName];
          if (typeof orig === 'function') {
            window.history[fnName] = function (...args) {
              const res = orig.apply(this, args);
              schedulePortalTranslate();
              scheduleFullTranslate();
              scheduleSettledTranslate(280);
              return res;
            };
          }
        });
      } catch (e) {}
    }

    if (window.addEventListener) {
      window.addEventListener('focus', () => {
        schedulePortalTranslate();
      });

      ['popstate', 'hashchange'].forEach((eventName) => {
        window.addEventListener(eventName, () => {
          schedulePortalTranslate();
          scheduleFullTranslate();
        });
      });

      window.addEventListener('load', () => {
        if (engineBooted) {
          scheduleSettledTranslate(120);
        } else {
          setTimeout(initEngine, 20);
        }
      });
    }
  }

  console.log('[Antigravity-i18n] 全量确定性汉化引擎已就绪 (' + EXACT_MAP.size + ' 词条)！');
}

if (typeof module !== 'undefined') {
  module.exports = { antigravityI18nBootstrap };
}
