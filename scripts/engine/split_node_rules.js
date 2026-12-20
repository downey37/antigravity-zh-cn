/**
 * React 碎片化相邻文本节点翻译器。
 * 处理 JSX 插值或内联标签（<code> / <a>）打断的相邻文本碎片，保持中文语序自然。
 */
function translateSplitTextNode(node, val, parent) {
  if (!parent || !val) return null;
  const parentText = parent.textContent || '';

  // 1. 计划模式斜杠指令提示：<span>Type <code>/</code> and select <code>plan</code> to have the agent generate a plan.</span>
  const typeMatch = val.match(/^(\s*)(?:Type|类型)(\s+)$/);
  if (typeMatch) {
    const nextEl = node.nextSibling;
    const isPlanSlashHint =
      parentText.includes('and select') ||
      parentText.includes('并选择') ||
      (nextEl && nextEl.nodeName === 'CODE' && (nextEl.textContent || '').trim() === '/');
    if (isPlanSlashHint) {
      return `${typeMatch[1]}输入${typeMatch[2]}`;
    }
  }

  // 2. 数字 + projects 拆分节点：{a.length} projects
  const projectsMatch = val.match(/^(\s*)projects?(\s*)$/i);
  if (projectsMatch && node.previousSibling && /^\d+$/.test((node.previousSibling.textContent || '').trim())) {
    return `${projectsMatch[1] || ' '}个项目${projectsMatch[2]}`;
  }

  // 3. 数字 + selected 拆分节点：{C.length} selected
  const selectedMatch = val.match(/^(\s*)selected(\s*)$/i);
  if (selectedMatch && node.previousSibling && /^\d+$/.test((node.previousSibling.textContent || '').trim())) {
    return `${selectedMatch[1] || ' '}项已选${selectedMatch[2]}`;
  }

  // 4. Token 统计拆分后缀：({u.tokens.toLocaleString()} tokens)
  const tokensEndMatch = val.match(/^(\s*)tokens?\)(\s*)$/i);
  if (tokensEndMatch && parentText.includes('(')) {
    return ` 个 Token)${tokensEndMatch[2]}`;
  }

  // 5. 终端 PID 前缀：pid {a.pid}
  const pidMatch = val.match(/^(\s*)pid(\s+)$/i);
  if (pidMatch && node.nextSibling && /^\d+$/.test((node.nextSibling.textContent || '').trim())) {
    return `${pidMatch[1]}PID${pidMatch[2]}`;
  }

  // 6. 账户登录引导："Open " + productName + " panel"
  const openMatch = val.match(/^(\s*)Open(\s+)$/i);
  if (openMatch && node.nextSibling && node.nextSibling.nextSibling && /^\s*(?:panel|面板)\s*$/i.test(node.nextSibling.nextSibling.textContent || '')) {
    return `${openMatch[1]}打开${openMatch[2]}`;
  }
  const panelMatch = val.match(/^(\s*)panel(\s*)$/i);
  if (panelMatch && (parentText.trimStart().startsWith('Open ') || parentText.includes('打开 '))) {
    return `${panelMatch[1]}面板${panelMatch[2]}`;
  }

  // 7. 开发者模式运行参数拆分节点
  if (val === 'Current parameter: ') return '当前参数：';
  if (val === '. Active workspace URI: ') return '。当前工作区 URI：';
  if (val === ' (still loading\u2026)' || val === ' (still loading...)') return '（仍在加载…）';

  // 8. 模型配额剩余百分比拆分节点：{f} + "% left"
  if (
    /^\s*%\s*left\s*$/i.test(val) &&
    ((node.previousSibling && /^\d+(?:\.\d+)?$/.test((node.previousSibling.textContent || '').trim())) ||
      /^\s*\d+(?:\.\d+)?\s*%\s*left\s*$/i.test(parentText))
  ) {
    return '% 剩余';
  }

  // 9. "+ 添加上下文" 菜单中的 Browser 保持为“浏览器”，避免套用设置侧栏的“浏览器设置”
  const browserMatch = val.match(/^(\s*)(?:Browser|浏览器设置)(\s*)$/);
  if (browserMatch && parent.closest) {
    const menuEl = parent.closest('[role="menu"], [data-base-ui-portal]');
    const menuText = menuEl ? (menuEl.textContent || '') : '';
    if (menuEl && /Add Context|添加上下文|Actions|操作|Mentions|云端硬盘|Drive/.test(menuText)) {
      return `${browserMatch[1]}浏览器${browserMatch[2]}`;
    }
  }

  // 9.5 内联富文本链接/粗体语序优化（必须位于规则 #10 之前，防止孤立句号被提前截胡）
  if (val === 'Select the latest snapshot from the ') return '从 ';
  if (val === '.' && !node.nextSibling && /(?:从 |Select the latest snapshot from the ).*(?:快速选择器|快捷选择面板|quick pick)/i.test(parentText)) {
    return ' 中选择最新快照。';
  }
  if (val === 'Messages now send immediately. Configure in ') return '消息现在会立即发送。可在 ';
  if (val === '.' && !node.nextSibling && /(?:消息现在会立即发送。可在 |Messages now send immediately\. Configure in )/.test(parentText)) {
    return ' 中配置。';
  }
  if (val === 'in a terminal' && parent.parentElement && /Run|运行/.test(parent.parentElement.textContent || '')) {
    return '（在终端中）';
  }
  if (val === ' when working in these conversations.' && /Also includes|同时包含/.test(parentText)) {
    return '（在这些会话中工作时）。';
  }
  if (val === ' when working in this project.' && /Also includes|同时包含/.test(parentText)) {
    return '（在此项目中工作时）。';
  }
  if (val === ' in the top menu.' && /Go to |前往 /.test(parentText)) {
    return '（位于顶部菜单）。';
  }

  // 10. 设置页中文句末孤立英文句号（如 <a>文档指南</a>. / （仍在加载…）.）
  // 若位于设置页大标题副标题（LU 组件）末尾，则直接去掉末尾句号
  if (
    val === '.' &&
    !node.nextSibling &&
    node.previousSibling &&
    (/[。：]/.test(parentText) || (node.previousSibling.nodeType === 1 && /[\u4e00-\u9fff]/.test(parentText)))
  ) {
    let cur = parent;
    let subtitleContainer = null;
    while (cur && cur.nodeType === 1) {
      const classes = typeof cur.className === 'string' ? cur.className.split(/\s+/) : [];
      if (
        cur.nodeName === 'DIV' &&
        (cur.classList
          ? cur.classList.contains('text-muted-foreground') && cur.classList.contains('bg-transparent')
          : classes.includes('text-muted-foreground') && classes.includes('bg-transparent'))
      ) {
        let prev = cur.previousElementSibling;
        if (prev === undefined) {
          prev = cur.previousSibling;
          while (prev && prev.nodeType !== 1) prev = prev.previousSibling;
        }
        if (prev && prev.nodeName === 'H2') {
          subtitleContainer = cur;
        }
        break;
      }
      cur = cur.parentElement || cur.parentNode;
    }
    if (subtitleContainer) {
      let trailing = true;
      let walker = parent;
      while (walker && walker !== subtitleContainer) {
        let next = walker.nextSibling;
        while (next) {
          if (next.nodeType !== 3 || (next.nodeValue || '').trim() !== '') {
            trailing = false;
            break;
          }
          next = next.nextSibling;
        }
        if (!trailing) break;
        walker = walker.parentElement || walker.parentNode;
      }
      if (trailing && walker === subtitleContainer) {
        return '';
      }
    }
    return '。';
  }

  // 11. Diff 统计悬停提示拆分节点：{g} + " insertion" + "s" + " (+)" / {h} + " deletion" + "s" + " (-)"
  if (val === ' insertion' || val === ' insertions') return ' 行新增';
  if (val === ' deletion' || val === ' deletions') return ' 行删除';
  if (
    (val === 's' || val === '') &&
    node.previousSibling &&
    /行新增|行删除|\binsertions?\b|\bdeletions?\b/i.test(node.previousSibling.nodeValue || node.previousSibling.textContent || '')
  ) {
    return '';
  }

  // 12. 网页搜索域名过滤提示拆分节点
  if (val === 'Web search prioritized results from ') return '网页搜索优先展示了来自 ';
  if (val === '. The LLM decided that this would yield the best results. If this is not desired, you can simply tell the agent to search without a domain filter.') {
    return ' 的结果。大模型认为这样能获得最佳结果；如果不希望如此，你可以直接要求智能体在搜索时不使用域名过滤。';
  }

  // 13. 智能体 / 插件 / 工作目录前缀拆分节点
  if (val === 'Agent: ') return '智能体：';
  if (val === 'Plugin: ') return '插件：';
  if (val === 'Working directory: ' || val === 'Working Directory: ') return '工作目录：';
  if (val === '. Change it in the model menu.') return '。可在模型选择器中切换。';

  // 14. 不受信任 Sidecar 警告拆分节点
  if (val === ' See' && /sidecar|伴侣进程|后台服务/i.test(parentText)) return ' 请参阅';

  // 15. 会话悬停卡片装饰器展开按钮："Show submitted (" + k + ")" / "Show more (" + l + ")"
  if (
    val === 'Show submitted (' &&
    node.nextSibling &&
    /^\d+$/.test((node.nextSibling.textContent || '').trim())
  ) {
    return '显示已提交 (';
  }
  if (
    val === 'Show more (' &&
    node.nextSibling &&
    /^\d+$/.test((node.nextSibling.textContent || '').trim())
  ) {
    return '显示更多 (';
  }

  // 16. 云端资源连接弹窗拆分节点："Add " + provider + " resources" / "Connect your account to browse " + provider + "."
  if (val === 'Add ' && node.nextSibling && node.nextSibling.nextSibling && /^(?: resources| 资源)$/.test(node.nextSibling.nextSibling.textContent || '')) {
    return '添加 ';
  }
  if (val === ' resources' && (parentText.startsWith('Add ') || parentText.startsWith('添加 '))) {
    return ' 资源';
  }
  if (val === 'Connect your account to browse ') {
    return '连接你的账号以浏览 ';
  }
  if (val === '.' && !node.nextSibling && /连接[你您]的账号以浏览|Connect your account to browse/.test(parentText)) {
    return '。';
  }

  // 17. 插件目录空状态拆分："There are currently no Build with " + category + " plugins available."
  if (val === 'There are currently no Build with ') {
    return '当前暂无“Build with ';
  }
  if (
    val === ' plugins available.' &&
    (parentText.includes('There are currently no Build with') || parentText.includes('当前暂无“Build with'))
  ) {
    return '”相关可用插件。';
  }

  // 18. 终端/代码块上方隐藏行拆分："(" + n + " " + "line(s)" + " above hidden)"
  if ((val === 'line' || val === 'lines' || val === '行') && node.nextSibling && /above hidden|上方内容已隐藏|上方已隐藏/i.test(node.nextSibling.textContent || '')) {
    return '行';
  }
  if (/^\s*above hidden\)?\s*$/i.test(val) && node.previousSibling) {
    return val.includes(')') ? '，上方已隐藏)' : '，上方已隐藏';
  }

  // 19. 外部链接确认弹窗拆分："Always open" + " " + <code>p:</code> + " links without asking"
  if (val === 'Always open' && /links without asking|链接且不再询问/.test(parentText)) {
    return '始终打开';
  }
  if (val === ' links without asking' && /Always open|始终打开/.test(parentText)) {
    return ' 链接且不再询问';
  }

  // 20. 内置浏览器网站数据 / Cookie 清理拆分节点
  if (val === 'Clearing cookies and site data for ') {
    return '清除 ';
  }
  if (val === ' may sign you out of this site.' && /Clearing cookies and site data for|清除 /.test(parentText)) {
    return ' 的 Cookie 和网站数据可能会使你退出该网站的登录状态。';
  }
  if (val === 'Site data cleared for ') {
    return '已清除以下网站的站点数据：';
  }
  if (val === 'Could not clear site data for ') {
    return '无法清除以下网站的站点数据：';
  }
  if (val === "Couldn't delete cookies for ") {
    return '无法删除以下网站的 Cookie：';
  }
  if (val === '. Try again.' && /Couldn't delete cookies for|无法删除以下网站的 Cookie/.test(parentText)) {
    return '，请重试。';
  }
  if (val === 'No sites match \u201c') {
    return '没有与“';
  }
  if (val === '\u201d.' && /No sites match|没有与“/.test(parentText)) {
    return '”匹配的网站。';
  }

  // 21. 删除技能 / 删除 MCP 服务确认弹窗拆分节点
  if (val === 'Delete ' && /\? This removes it from your config directory\.|？这会将其从你的配置目录中移除。/.test(parentText)) {
    return '删除 ';
  }
  if (val === '? This removes it from your config directory.') {
    return '？这会将其从你的配置目录中移除。';
  }
  if (val === 'Are you sure you want to delete ' && /\? This will remove it from your MCP configuration\.|？这会将其从你的 MCP 配置中移除。/.test(parentText)) {
    return '确定要删除 ';
  }
  if (val === '? This will remove it from your MCP configuration.') {
    return '？这会将其从你的 MCP 配置中移除。';
  }
  if (val === ' Copy the folder elsewhere first if you might want it back.') {
    return ' 如果以后可能还需要它，请先将该文件夹复制到其他位置。';
  }

  // 22. 设置页“模型与用量”与登录前套餐选择卡片中拆分的 "Free"
  const freePlanMatch = val.match(/^(\s*)Free(\s*)$/i);
  if (
    freePlanMatch &&
    (
      (node.previousSibling && /^(?:Your Plan:|当前套餐：)\s*$/i.test(node.previousSibling.textContent || '')) ||
      (parent.closest && parent.closest('[data-testid="select-plan-card"], [data-testid="select-plan-row"]'))
    )
  ) {
    return `${freePlanMatch[1]}免费版${freePlanMatch[2]}`;
  }

  // 23. 账号资格、欢迎页、连接器数量、上传提示、SSH 主机与系统权限引导拆分节点
  if (val === 'Sorry, this account is ineligible to use ' && node.nextSibling) {
    return '抱歉，此账号无法使用 ';
  }
  if (val === 'Get Anything Done with ' && node.nextSibling) {
    return '高效完成一切任务 — ';
  }
  if (val === 'No matching ' && node.nextSibling) {
    return '未找到匹配的 ';
  }
  if (val === 'No ' && node.nextSibling && node.nextSibling.nextSibling) {
    const tailText = node.nextSibling.nextSibling.textContent || '';
    if (tailText === ' found') return '未找到 ';
    if (tailText === ' yet') return '暂无 ';
  }
  if (val === ' found' && node.previousSibling && /^(?:No |未找到 )/.test(parentText)) {
    return '';
  }
  if (val === ' yet' && node.previousSibling && /^(?:No |暂无 )/.test(parentText)) {
    return '';
  }
  if (val === ' on for this conversation' && node.previousSibling && /^\d+$/.test((node.previousSibling.textContent || '').trim())) {
    return ' 项已在此会话中开启';
  }
  if (val === 'Hold ' && / to upload| 上传/.test(parentText)) {
    return '按住 ';
  }
  if (val === ' to upload' && /Hold |按住 /.test(parentText)) {
    return ' 上传';
  }
  if (val === 'Back to ' && node.nextSibling) {
    return '返回 ';
  }
  if (val === "Couldn't connect to " && node.nextSibling) {
    return '无法连接到 ';
  }
  if (val === 'Start Best-of-' && node.nextSibling) {
    return '开始 Best-of-';
  }
  if (val === 'No hosts in ' && /yet\. Type one above\.|暂无主机配置/.test(parentText)) {
    return '在 ';
  }
  if (val === ' yet. Type one above.' && /No hosts in |在 /.test(parentText)) {
    return ' 中暂无主机配置，可在上方直接输入。';
  }
  if (val === 'Navigate to ' && node.nextSibling) {
    return '访问 ';
  }
  if (val === 'icon in the URL bar.' && /Open in new tab|在新标签页中打开/.test(parentText)) {
    return '图标。';
  }
  if (val === 'In System Settings, turn on ') {
    return '在系统设置中，开启 ';
  }
  if (val === ". If it isn't in the list, drag it in from the small window next to System Settings.") {
    return '。如果列表中未显示，请从系统设置旁的小窗口将其拖入。';
  }
  if (val === 'In System Settings, click ') {
    return '在系统设置中，点击 ';
  }
  if (val === ', then turn it on.') {
    return '，然后开启它。';
  }
  if (val === 'Already on? Select ') {
    return '已经开启？请选中 ';
  }
  if (val === ' and add it again.') {
    return ' 并重新添加。';
  }

  // 24. 登录引导 / 插件选择 / 服务条款 / 账号资格校验拆分节点
  const inProdMatch = val.match(/^in\s+(.+?)\s+$/);
  if (inProdMatch && /Google developer products|Google 开发者产品/.test(parentText)) {
    return `，在 ${inProdMatch[1]} 中 `;
  }
  if (val === 'Error: ' && node.nextSibling) {
    return '错误：';
  }
  if (val === 'Sign-in failed: ' && node.nextSibling) {
    return '登录失败：';
  }
  const tosAndMatch = val.match(/^(\s*)and(\s*)$/);
  if (
    tosAndMatch &&
    /Terms of Service|服务条款/.test(parentText) &&
    /Privacy Policy|隐私权政策|隐私政策/.test(parentText)
  ) {
    return `${tosAndMatch[1]}和${tosAndMatch[2]}`;
  }
  if (val === '. ' && /Learn more by visiting our|如需了解更多，请访问我们的/.test(parentText)) {
    const prevText = node.previousSibling ? (node.previousSibling.textContent || '').trim() : '';
    return /[。！？.]$/.test(prevText) ? ' ' : '。';
  }

  // 25. 自动化详情页概览句拆分节点（兼容旧无空格及新版 GK 带空格文本节点 + 6 组变体）
  const isAutoOverview =
    (parent.closest && parent.closest('[data-testid="automation-settings"]')) ||
    (parent.querySelector && Boolean(parent.querySelector('[data-testid="automation-schedule-value"]')));
  if (isAutoOverview && /^(?:Runs(?:\s|$)|运行计划：)/.test(parentText)) {
    if (val === 'Runs ' || val === 'Runs') return '运行计划：';
    if (val === ' in ') return '，位于 ';
    if (val === 'in') return '，位于';
    if (val === ' with ') return '，使用 ';
    if (val === 'with') return '，使用';
    if (val === ' on this computer, ') return '（本机运行），';
    if (val === ' on this computer.') return '（本机运行）。';
    if (val === ' ') {
      const prevTxt = node.previousSibling ? (node.previousSibling.textContent || '').trim() : '';
      const nextTxt = node.nextSibling ? (node.nextSibling.textContent || '').trim() : '';
      if (
        prevTxt === 'Runs' ||
        prevTxt === '运行计划：' ||
        nextTxt === 'in' ||
        nextTxt === '，位于' ||
        nextTxt === 'with' ||
        nextTxt === '，使用' ||
        nextTxt === 'on this computer.' ||
        nextTxt === '（本机运行）。'
      ) {
        return '';
      }
    }
  }

  // 26. 自动化指令说明读取来源前缀："Reads " -> "可读取："
  if (
    val === 'Reads ' &&
    parent.closest &&
    parent.closest('[data-testid="automation-instructions-reads"]')
  ) {
    return '可读取：';
  }

  // 27. 自动化名称/ID 冲突及空搜索结果拆分节点
  if (val === 'An ' && /with this name already exists on this computer|此电脑上已存在同名/.test(parentText)) {
    return '此电脑上已存在同名的';
  }
  if (val === ' with this name already exists on this computer. Run it remotely, or go back and rename it.') {
    return '。可改为远程运行，或返回修改名称。';
  }
  if (val === 'An ' && /with the ID \u201c|（ID 为“/.test(parentText)) {
    return '';
  }
  if (val === ' with the ID \u201c') {
    return '（ID 为“';
  }
  if (val === '\u201d already exists.' && /with the ID \u201c|（ID 为“/.test(parentText)) {
    return '”）已存在。';
  }
  if (val === 'A ' && /with ID |（ID：/.test(parentText)) {
    return '';
  }
  if (val === ' with ID ' && /already exists\.|已存在/.test(parentText)) {
    return '（ID：';
  }
  if (val === ' already exists.' && /with ID |（ID：/.test(parentText)) {
    return '）已存在。';
  }
  if (
    val === 'No ' &&
    node.nextSibling &&
    node.nextSibling.nextSibling &&
    /^(?: match \u201c|匹配“)/.test(node.nextSibling.nextSibling.textContent || '')
  ) {
    return '没有';
  }
  if (val === ' match \u201c' && /^(?:No |没有)/.test(parentText)) {
    return '匹配“';
  }
  if (val === '\u201d.' && /match \u201c|匹配“/.test(parentText)) {
    return '”。';
  }

  // 28. 侧栏智能体悬停卡片等待数量拆分节点：<span>{d} waiting</span>
  const waitingMatch = val.match(/^(\s*)waiting(\s*)$/i);
  if (
    waitingMatch &&
    node.previousSibling &&
    /^\d+$/.test((node.previousSibling.textContent || '').trim()) &&
    parent.closest &&
    parent.closest('[data-testid="sidebar-agent-hover-card-status"]')
  ) {
    return `${waitingMatch[1] || ' '}项等待中${waitingMatch[2]}`;
  }

  // 29. 删除项目/工作区确认弹窗尾缀（兼容旧无前导空格与新版 GK 带前导空格 " within it."）
  if (/^\s*within it\.$/.test(val) && /This will permanently delete|永久删除/.test(parentText)) {
    return '。';
  }

  // 30. 数字 + files changed 拆分节点：{n} + "files changed"
  const filesChangedMatch = val.match(/^(\s*)files?\s+changed(\s*)$/i);
  if (filesChangedMatch && node.previousSibling && /^\d+$/.test((node.previousSibling.textContent || '').trim())) {
    return `${filesChangedMatch[1] || ' '}个文件已更改${filesChangedMatch[2]}`;
  }

  // 31. Feeds 清除重置按钮拆分节点："Reset (" + {d} + " cleared)"
  if (
    val === 'Reset (' &&
    node.nextSibling &&
    /^\d+$/.test((node.nextSibling.textContent || '').trim()) &&
    /(?:cleared\)|已清除）)/.test(parentText)
  ) {
    return '重置（';
  }
  if (
    val === ' cleared)' &&
    node.previousSibling &&
    /^\d+$/.test((node.previousSibling.textContent || '').trim()) &&
    /(?:Reset \(|重置（)/.test(parentText)
  ) {
    return ' 条已清除）';
  }

  // 32. 浮动输入栏附件/批注徽标（兼容直接文本节点与外包 sr-only span）
  if (parent.closest && parent.closest('[data-testid="aux-pane-floating-composer-attachment-badge"]')) {
    if (/^\s*Attached\s*$/i.test(val)) return ' 个附件';
  }
  if (parent.closest && parent.closest('[data-testid="aux-pane-floating-composer-comment-badge"]')) {
    if (/^\s*Comments?\s*$/i.test(val)) return ' 条批注';
  }

  // 33. 卡片堆叠计数：<span data-testid="card-deck-counter"><span>Card </span>2 of 5</span>
  if (parent.closest && parent.closest('[data-testid="card-deck-counter"]')) {
    const deckMatch = val.match(/^(\s*)(\d+)\s+of\s+(\d+)(\s*)$/i);
    if (deckMatch) return `${deckMatch[1]}第 ${deckMatch[2]} / ${deckMatch[3]} 张${deckMatch[4]}`;
  }

  // 34. Cron 定时计划摘要（Daily/Weekdays/Weekly on $DAY$ around $TIME$）
  if (/^(?:(?:Weekly|Daily|Weekdays)\b|每周|每天|工作日)/.test(parentText) && /\baround\b|约 /.test(parentText)) {
    if (val === ' on ') return ' ';
    if (val === ' around ') return ' 约 ';
  }
  const cronTimeMatch = val.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (
    cronTimeMatch &&
    parent.parentElement &&
    /^(?:(?:Weekly|Daily|Weekdays)\b|每周|每天|工作日)/.test(parent.parentElement.textContent || '') &&
    /\baround\b|约 /.test(parent.parentElement.textContent || '')
  ) {
    const h = Number(cronTimeMatch[1]);
    const min = cronTimeMatch[2];
    const isAm = cronTimeMatch[3].toUpperCase() === 'AM';
    if (h === 12) return isAm ? `凌晨 00:${min}` : (min === '00' ? '中午 12:00' : `下午 12:${min}`);
    return isAm ? `${h <= 5 ? '凌晨' : '上午'} ${h}:${min}` : `${h >= 6 && h <= 11 ? '晚上' : '下午'} ${h}:${min}`;
  }

  // 35. 预留重置确认弹窗（含与不含到期日变体）
  if (val === ' back to 100% using your banked reset (') {
    return ' 恢复至 100%，本次将使用你的预留重置（';
  }
  if (val === ' back to 100% using your soonest-expiring banked reset (') {
    return ' 恢复至 100%，本次将使用你最快过期的预留重置（';
  }
  const bankedExpMatch = val.match(/^,\s*expires\s+(.+?)\)\.\s*You will have\s*$/i);
  if (bankedExpMatch) {
    return `，${bankedExpMatch[1]} 到期）。使用后还将剩余 `;
  }
  if (val === '). You will have ') {
    return '）。使用后还将剩余 ';
  }
  if (val === ' remaining afterwards.' && /预留重置|banked reset/i.test(parentText)) {
    return '。';
  }

  // 36. 账号标签页切换与默认账号引导
  const signedAsAddMatch = val.match(/^Signed in as\s+(.+?)\.\s*To use another account,\s*add it in the\s*$/i);
  if (signedAsAddMatch) {
    return `当前登录账号：${signedAsAddMatch[1]}。如需使用其他账号，请在 `;
  }
  if (val === ' and make it the default.' && /当前登录账号：|Signed in as /.test(parentText)) {
    return ' 中添加并将其设为默认。';
  }
  if (val === 'To switch accounts, sign out in the ') {
    return '如需切换账号，请在 ';
  }
  if (val === ' and sign in again.' && /如需切换账号，请在|To switch accounts, sign out in the/.test(parentText)) {
    return ' 中退出登录，然后重新登录。';
  }

  // 37. 规则/技能跨项目保存前缀与 Google Cloud WIF 引导
  if (val === 'Also saved in ' && node.nextSibling) {
    return '也已保存在 ';
  }
  if (val === 'Use this option if your administrator has provided you with a Google Cloud ') {
    return '如果你的管理员向你提供了 Google Cloud ';
  }
  if (val === ' URL' && /Workforce Identity Federation|员工身份联合/.test(parentText)) {
    return ' URL，请使用此选项';
  }

  // 38. 额外 GK 纯槽位拆分节点修复（删除确认、Chrome Cookie、分支提交、站内搜索、权限主体、自动化归属与空目录提示）
  if (val === 'Are you sure you want to delete the workspace ') return '确定要删除工作区 ';
  if (val === 'Are you sure you want to delete the project ') return '确定要删除项目 ';
  if (val === '?' && !node.nextSibling && /确定要删除|Are you sure you want to delete/.test(parentText)) {
    return ' 吗？';
  }
  if (val === 'Chrome blocked cookie access while running. Open ') {
    return 'Chrome 在运行期间阻止了 Cookie 访问。请在 Chrome 中打开 ';
  }
  if (val === ' in Chrome, turn on remote debugging, then try again.') {
    return '，开启远程调试，然后重试。';
  }
  const commitToBranchMatch = val.match(/^Commit\s+(\d+)\s+file changes?\s+to\s+$/i);
  if (commitToBranchMatch && node.nextSibling) {
    return `将 ${commitToBranchMatch[1]} 项文件更改提交到 `;
  }
  if (val === 'Searching ' && /\s+for\s+["\u201c]| 上搜索“/.test(parentText)) return '正在 ';
  if (val === 'Searched ' && /\s+for\s+["\u201c]| 上搜索“/.test(parentText)) return '已在 ';
  const domainForQueryMatch = val.match(/^\s+for\s+["\u201c](.+?)["\u201d]$/);
  if (domainForQueryMatch && /^(?:Searching |Searched |正在 |已在 )/.test(parentText)) {
    return ` 上搜索“${domainForQueryMatch[1]}”`;
  }
  if (val === ' for ' && /^(?:Agent can |智能体可以 )/.test(parentText)) return '，适用于 ';
  if (val === 'This project was created for the ' && /automation\.|自动化任务/.test(parentText)) {
    return '此项目是为以下自动化任务创建的：';
  }
  if (val === ' automation.' && /此项目是为以下自动化任务创建的：|This project was created for the /.test(parentText)) {
    return '。';
  }
  if (val === 'Runs a command in ' && /always on\.|始终开启/.test(parentText)) {
    return '运行命令于 ';
  }
  const noCatalogItemMatch = val.match(/^No\s+(bundle|plugin|app)\s+found for\s+$/i);
  if (noCatalogItemMatch && node.nextSibling) {
    const nounMap = { bundle: '插件包', plugin: '插件', app: '应用' };
    return `未找到对应${nounMap[noCatalogItemMatch[1].toLowerCase()]}：`;
  }

  return null;
}

if (typeof module !== 'undefined') {
  module.exports = { translateSplitTextNode };
}
