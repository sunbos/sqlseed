# Issue #54 / #52 方案 B 规范草案与验收矩阵

> 本文件供回填 GitHub Issue #54：整理方案 B 在 `plugins/sqlseed-web` 的零构建共享 CSS/JS 入口契约、评审项状态表（区分已确认、待复核与已否决）以及待执行的跨浏览器/辅助功能验收矩阵。
>
> **准确度边界声明**：本文件严格依据当前仓库代码、CSS 契约与静态测试记录编写；仓库中不存在未提交的“B 原型”源码，不捏造其未提交参数。未实测的浏览器、操作系统及待拍板的纯视觉项均明确标注状态，**禁止将未实现项或未执行平台标记为通过**。

---

## 1. 背景与方案 B 落地边界

- **选定方案**：方案 B —— 修复已知设计/实现脱节，在不引入 npm / bundler / CDN 构建工具的前提下，把分散在页面与 `workbench/ui.js` 中的常用控件收口为可复用的零构建原生 CSS 组件层与 ES module UI 原语，并同步升级 `/static/design-system.html` 作为交互验收基准。
- **架构与测试约束**：
  - `index.html` 仅保留单一 `<link rel="stylesheet" href="/static/style.css">`；新增共享样式通过 `style.css` 顶部的 `@layer components` `@import` 顺序引入。
  - 保留既有四路由（工作台 / 配置管理 / 运行记录 / 设置）、明暗/系统主题、字体分发与 `workbench/ui.js` 向后兼容导出；所有前端 JS 禁止使用 `export { ... } from '...'` 重导出语法，以保持 `tests/frontend_helpers.cjs` 测试装载兼容。
  - `/static/design-system.html` 与 `design-system.js` / `design-system.css` 不调用业务 API、不链接 `docs/` 路径。

---

## 2. 共享组件入口与契约索引

### 2.1 CSS 共享层（经 `style.css` 导入 `@layer components`）

| 文件 | 关键 Tokens / 类名契约 | 职责与适用范围 |
| --- | --- | --- |
| `static/tokens.css` | `--canvas`、`--surface-data`、`--surface-control`、`--surface-overlay`、`--paper`、`--glass`、`--glass-dialog`、`--glass-picker`、`--wash`、`--ink`、`--muted`、`--teal`、`--danger*`、`--warning*`、`--focus`、`--scrollbar-thumb*`、`--radius*`、`--text-*`、`--font-ui`、`--mono` | 统一样式变量、本地圆角字体 `@font-face`、浅/深主题、以及 `prefers-reduced-transparency` / `@supports not backdrop-filter` 实色回退 |
| `static/components.css` | `.btn`（`.primary` / `.small` / `.danger` / `.text` / `.wb-button`）、`.wb-actions-equal`、`input[type=number]` 隐藏原生微调箭头、`input[type=checkbox]` 四态（含 `:indeterminate`）、`input[type=radio]`、`.wb-number-control`（含 `≤760px` / `pointer:coarse` 44px 横排适配）、`.dropdown-*`、`.segmented`、`.modal`/`.drawer`/`.wb-modal`/`.wb-drawer` | 零构建基础控件样式、`forced-colors: active` 与 `prefers-reduced-motion: reduce` 回退 |
| `static/disclosure.css` | `.wb-disclosure-card`、`.wb-disclosure-body`、`.wb-disclosure-card pre[tabindex="0"]` | 统一折叠卡片 1px 连续外框、`[open] > summary` 顶部圆角衔接底部分割线与代码区独立滚动（`.run-snapshot` 同步复用） |
| `static/scrollbars.css` | `[data-scrolling="true"]`、`.is-scrolling`、`.wb-scroll-box[tabindex="0"]`、`.wb-scroll-region[tabindex="0"]`、`.wb-disclosure-card pre[tabindex="0"]` | 统一细滚动条、渐进式滑动活跃加深、`outline-offset: -2px` 内缩焦点环防裁切、`prefers-reduced-motion` 关闭活跃态、`forced-colors` 恢复原生滚动条 |
| `static/design-system.css` | `.ds-*` 布局类（位于 `@layer components`） | 仅控制 `/static/design-system.html` 页面排版与嵌套滚动沙盒高度，不定义第二套主题或覆盖共享控件 |

### 2.2 JS 共享 UI 原语（`static/js/components/` + `static/js/workbench/ui.js`）

| 模块路径 | 导出符号与关键选项 / 返回契约 | 正式接入与样板对照 |
| --- | --- | --- |
| `js/components/actions.js` | `icon(name)`、`button(label, action, { glyph, primary, small, danger, text, plain, class })`、`modal(title, { onClose, wide, drawer, dismiss, equalActions, returnFocus })`、`createActionGroup(items, { equal, label, role, class })`、`pairedActions(secondary, primary, options)` | `configs.js`（危险删除按钮与 `equalActions` 删除弹窗）、`design-system.js`（`#actions` 与 `#layers`） |
| `js/components/number-control.js` | `guardNumberWheel(input, { ownerDocument }) -> stop()`；`createNumberControl({ value, min, max, step, integer, disabled, readOnly, ..., onInput, onChange, onStep }) -> { el, input, increment, decrement, stepBy, setDisabled, setValue, getValue, destroy }` | `pages/workbench.js`、`workbench/editor.js`、`generation-defaults-control.js`、`design-system.js`（`#numbers` 与规则抽屉） |
| `js/components/select-all.js` | `createSelectAllController({ checkbox, countEl, labelEl, getItems, isSelected, setSelected, getCheckboxes, container, rowSelector, formatCount, formatLabel, isDisabled, onChange }) -> { el, sync, getState, setAll, clear, toggle, destroy }` | `pages/configs.js`、`design-system.js`（`#selectall` 表头全选与筛选计数联动） |
| `js/components/disclosure-card.js` | `createDisclosureCard({ title, description, code, content, codeLabel, open, class, summaryAttrs, preAttrs, bodyAttrs, actions, scrollActivity, onToggle }) -> { el, summary, body, pre, setOpen, setContent, destroy }` | `pages/runs.js`（`.run-snapshot`）、`design-system.js`（`#disclosure` 折叠卡片与嵌套 JSON） |
| `js/components/scroll-activity.js` | `trackScrollActivity(target, { idleMs=650, attribute='data-scrolling', targetElement }) -> { isScrolling, clear, destroy }` | `pages/runs.js`、`pages/configs.js`、`pages/workbench.js`、`design-system.js`（`#disclosure` 嵌套沙盒） |
| `js/workbench/ui.js` | 保持全部现有导出并安全转发上述原语（`import * as ...` + 包装函数，无 `export ... from`） | 全局各业务模块与 `design-system.js` 共同入口 |

---

## 3. Issue #54 / 方案 B 状态对照表

| 条目 | 状态 | 依据与边界说明 |
| --- | --- | --- |
| 零构建 CSS Tokens 与共享组件层拆分（`tokens.css` + `components.css`） | **已确认并实现** | 已在 `style.css` `@layer components` 顶部导入；保留 `--canvas: #e5ebec`、`--teal: #24634f`、`height: 67px` 与单 `<link>` 约束 |
| JS 共享 UI 原语拆分与 `ui.js` 向后兼容重导出 | **已确认并实现** | `js/components/*.js` 已落地，`runs.js` / `configs.js` / `workbench.js` / `editor.js` / `generation-defaults-control.js` / `design-system.js` 已接入并由 Node 单测覆盖 |
| 真实 `input[type=number]` 替换、隐藏原生微调箭头、聚焦滚轮防误改与 `.wb-number-control` | **已确认并实现** | 原 `type=text[inputmode=numeric]` 样例及规则抽屉已全部切换为 `type=number` + `guardNumberWheel` + `validity.badInput` 草稿保留；Node 单元回归已覆盖逻辑 |
| 危险按钮（`.btn.danger`）、轻量文字按钮（`.btn.text`）与等宽成对操作（`.wb-actions-equal`） | **已确认并实现** | `.config-delete-confirm` 复用危险样式；确认/删除弹窗使用 `equalActions: true` 与单一关闭入口；样板补齐设置操作组示例 |
| 表头复选框三态全选（`indeterminate` 点击先转全选再清空）与可见计数同步 | **已确认并实现** | `createSelectAllController` 已接入 `configs.js` 与样板 `#selectall`（含初始半选态与关键词筛选实时同步） |
| JSON 折叠卡连续外框修复（`.wb-disclosure-card`）与渐进式滚动条活跃加深 | **已确认并实现** | 修复折叠卡收起/展开边框与 `[open] > summary` 顶部圆角衔接；`trackScrollActivity` + `scrollbars.css` 实现 `[data-scrolling="true"]` 与内缩 `:focus-visible` |
| `/static/design-system.html` 零构建交互样板升级 | **已确认并实现** | 新增 `#numbers`、`#actions`、`#selectall`、`#disclosure`（含页面 / 数据列表 / JSON 三层嵌套滚动沙盒），无业务请求 |
| Issue #54 中尚未拍板的纯视觉重设计数值（新色调/间距/模糊度等未定稿视觉项） | **待复核** | 仓库无未提交的“B 原型”数值，本轮保持现有玻璃层级与 tokens 兼容，不擅自拍板或捏造未定稿参数 |
| 跨平台真实浏览器交互、滚动移交、字体渲染、缩放与辅助模式实测 | **待复核（待执行）** | 仅完成 Node JS/DOM 单测，**尚未完成**浏览器渲染与跨端实测；须按第 4 节矩阵实测并记录证据后再决定是否通过 |
| 合并后完整工程门禁（`pytest` / `ruff` / `mypy` / `lint-imports` / `mkdocs build --strict` / `sync_docs.py`） | **待复核（待执行）** | 须在协作者分支合并到集成分支后统一运行确认 |
| 引入 npm / bundler / CDN 构建或外部组件库依赖 | **已否决** | 违反 `static/AGENTS.md` 零构建与离线包分发原则 |
| 恢复 Material 3 变量（`--md-*` / `workbench-mode`）或向 `index.html` 增挂多 `<link>` 样式表 | **已否决** | 违反单一清透主题架构与 `test_app_shell.cjs` 约束 |
| 使用 `export { ... } from '...'` 重导出或修改现有业务模型/API 语义 | **已否决** | 破坏 Node test harness 导入剥离装载，且违背前后端契约隔离原则 |
| 在弹窗页脚并存右上角 `×` 与底部取消双退出入口 | **已否决** | 违反 `component-standard.md` 单一显式退出入口规范 |
| 用 `input[type=text][inputmode=numeric]` 伪装数字输入或步进时静默覆盖非法输入 | **已否决** | 丢失语义步进与输入法校验一致性；非法草稿必须原样保留并显式报错 |

---

## 4. 可执行浏览器验收矩阵（待实测）

> 使用方法：合并各分支后启动 `sqlseed-web`，依次打开 `http://127.0.0.1:8630/static/design-system.html` 与正式工作台 `/#/workbench`、配置页 `/#/configs`、运行页 `/#/runs`、设置页 `/#/settings` 进行实测。**禁止在未实测前将下列状态改写为通过。**

### 4.1 平台与环境记录表

| 目标环境 | 内核 / 版本 | 缩放 / DPI | 测试日期 | 总体结论 | 证据文件 / 备注 |
| --- | --- | --- | --- | --- | --- |
| Windows Chromium | 待记录 | 100% / 125% / 150% / 200% | — | **待实测（Not Run）** | — |
| macOS Chromium / Edge | 待记录 | 100% / 200% | — | **待实测（Not Run）** | — |
| macOS Safari | 待记录 | 100% | — | **待实测（Not Run）** | 重点核验 `::-webkit-scrollbar` 与 `::details-content` 回退 |
| Linux Chromium | 待记录 | 100% / 150% | — | **待实测（Not Run）** | 重点核验寒蝉圆黑与等宽回退字形 |
| Firefox（Windows / macOS / Linux） | 待记录 | 100% / 150% | — | **待实测（Not Run）** | 重点核验 `scrollbar-color`、`[data-scrolling="true"]` 与 `-moz-appearance: textfield` |

### 4.2 用例执行矩阵

| 用例编号 | 检查模块 & 入口 | 执行步骤与预期通过标准 | 当前状态 |
| --- | --- | --- | --- |
| BV-01 | 应用外壳与零控制台错误（`design-system.html` & 4 路由） | 打开样板与工作台/配置/运行/设置；无 404/ESM 链接报错；样板页不触发 `/api/*` 业务请求；明暗/跟随系统切换无首屏闪烁 | **待实测** |
| BV-02 | 数字输入微调隐藏与滚轮防护（`#numbers`、规则抽屉、`workbench` count） | 验证 Chrome/Firefox/Safari 下均不显示浏览器原生 spinner 箭头；聚焦输入框使用 `↑/↓` 可步进整数和 `step="any"` 小数；聚焦状态下滚轮不改变数值，失焦后滚轮正常滚动页面；输入 `abc` 或 `0` 时原文保留并触发错误提示 | **待实测** |
| BV-03 | `.wb-number-control` 响应式命中区（`#numbers`、工作台表行数） | 桌面宽屏（`1440×900`）下 `+`/`−` 紧凑垂直排列于输入右侧；`390×844` 窄屏或 `pointer: coarse` 模拟下转为横排且按钮命中区实测 `≥ 44×44 CSS px`；禁用态输入框与按钮均无凸起阴影 | **待实测** |
| BV-04 | 危险按钮与确认弹窗等宽成对操作（`#actions`、`#layers`、`/#/configs` 删除确认） | `.btn.danger` 显示清晰警示边框与悬停反馈；确认弹窗与删除弹窗页脚无右上角重复 `×`，底部两按钮等宽对齐（`.wb-actions-equal`）；`Tab` 循环不逃逸，`Esc` 关闭后焦点准确返回打开按钮 | **待实测** |
| BV-05 | 表头三态全选与可见计数联动（`#selectall`、`/#/configs` 批量栏） | 样板初始呈现 `2 / 5` 与 `:indeterminate` 横杠；点击半选表头先转为全选可见项（`5 / 5`），再点击清空（`0 / 5`）；输入筛选词（如 `order`）后，表头状态与可见计数仅统计可见行且不丢失被隐藏行勾选 | **待实测** |
| BV-06 | JSON 折叠卡片外框连续性（`#disclosure`、`/#/runs` `.run-snapshot`） | 收起与展开状态下卡片外框 1px 连续无断口；展开时 `summary` 仅上角圆角并与内部分割线衔接；键盘 `Tab` + `Enter/Space` 开合流畅，`::details-content` 动画结束释放焦点环，无裁切 | **待实测** |
| BV-07 | 三层嵌套滚动、活跃滑块与键盘焦点环（`#disclosure` 沙盒、`/#/runs` 列表 + 快照） | `Tab` 聚焦第 2 层数据列表（`.wb-scroll-box[tabindex="0"]`）与第 3 层 `<pre tabindex="0">` 时，内缩 2px 焦点环四边完整可见、不被父容器 `overflow` 裁切；用 `↑/↓` 与滚轮滚动时 `[data-scrolling="true"]` 生效且滑块加深、停滚约 650ms 恢复；第 3 层滚至底后继续滚轮正常移交至第 2 层、第 2 层到底后移交至第 1 层页面 | **待实测** |
| BV-08 | 辅助功能与视口回退（`design-system.html` & 工作台） | `prefers-reduced-motion: reduce`：折叠/分段动画时间为 `0s` 且滚动不再附加 `data-scrolling="true"`；`prefers-reduced-transparency: reduce`：面板/浮层转为不透明实底；`forced-colors: active`：恢复原生复选/单选与原生系统滚动条，`summary`/`focus-visible` 使用 `ButtonText`/`Highlight`；`390×844` 窄屏与 `150%`/`200%` 缩放无横向页面溢出 | **待实测** |
