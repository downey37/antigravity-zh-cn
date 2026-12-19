# Antigravity UI 汉化技术演进与模块化架构

---

## 一、技术演进与关键踩坑记录

1. **禁止在主进程接管 HTTPS（避坑铁律）**
   - 早期通过 `protocol.handle('https')` 拦截请求会导致本地自签名证书失效、界面卡死在 Loading 后闪退。现已彻底移除，保持官方网络与证书通道完全纯净。
2. **从模糊正则升级为“精确字典 + 严格动态模板 + 上下文消歧”**
   - 废除全局模糊拆词，确保术语统一且不破坏代码块、路径与终端输出。
   - 针对同一英文在不同界面含义不同的场景增加上下文隔离（例如 `New` 在新建按钮译为 `新建`、在模型标签徽章译为 `新`；`None` 在分组方式中译为 `不分组`、在思考深度选择器中译为 `关闭思考`、其余场景译为 `无`）。
3. **攻克 React JSX 相邻文本碎片与延迟浮层**
   - 针对数字/链接/标签打断的节点在 `scripts/engine/split_node_rules.js` 独立处理。
   - 针对 Tooltip / HoverCard / Base UI Portal 增加捕获阶段事件及短延时重扫，防止悬停内容闪烁或漏翻。
4. **2026-11 工程化重构**
   - 将多版历史脚本及 2400+ 行单文件拆分为清晰的 `assets/`、`scripts/engine/`、`build/`、`docs/`。
   - 停止构建脚本硬编码反写 `dictionary.json` 的旧机制，使 `dictionary.json` 成为唯一静态数据源，并新增 `scan_updates.js` 解决客户端升级后基准文件过时、无法发现新增/改名英文的问题。
5. **2026-11 ~ 2026-12 正式版演进（v0.3 ~ v1.2）**
   - 引入 `ota-dist` 纯 JSON 云端词库热更（SHA-256 校验、免重启生效）与白名单动态公告异步机翻兜底。
   - 实现基于 `WeakMap` + 主进程 `_i18nT` 的零重启即时中英切换与深浅主题联动 `[ 中 | EN ]` 胶囊开关，兼容 `v2.37+` 全新左上角 `[ A ▾ ]` 徽标菜单与旧版菜单栏。
   - 推出免 Node.js 零依赖便携包（Windows / macOS 自动重签名）与免 TUN 双端代理自动探测启动器（`guard_launch.js`）。
   - 落地 `v1.0 ~ v1.2` 主题色更新提醒圆点、Antigravity 原生风格应用内更新弹窗、后台静默预下载与纯 Node.js 安全 ZIP 一键重启升级链路，并将 `verify_engine.js` 拆分为 `scripts/verify/*` 模块化回归套件。

---

## 二、当前完整架构

```mermaid
flowchart TD
    Assets["assets/dictionary.json + attr_dict.json + preserve_list.json + ota_rules.json"] --> Compiler["scripts/build_clean_engine.js"]
    Modules["scripts/engine/dynamic_rules + context_rules + split_node_rules + runtime_bootstrap"] --> Compiler
    Compiler -->|"生成"| BuiltI18N["build/i18n.js"]
    OtaMain["scripts/ota/i18n_ota_main.js"] -->|"内置 dist/i18n_ota.js"| Core["scripts/i18n_core.js"]
    Core -->|"读取干净 app.asar.bak"| Patch["主进程钩子 (menu / tray / main / updater / utils / ipc)"]
    BuiltI18N --> Core
    Core -->|"打包部署"| Prod["官方 resources/app.asar"]
    OtaDist["GitHub ota-dist + Releases"] -.->|"SHA-256 词库热更 / 后台预下载一键升级"| Prod
    Core -->|"自动回归检查"| Verify["scripts/verify_engine.js & scripts/verify/*"]
    Cache["Antigravity Cache_Data"] -->|"scan_updates.js --refresh"| Baseline["assets/baseline/bundle_main.js & version.json"]
```
