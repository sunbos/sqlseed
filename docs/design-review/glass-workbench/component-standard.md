# 清透玻璃组件标准与正式界面验收

基准：8631 原型的清透方案。实施对象：8630 的真实工作台、配置管理、运行记录、设置及其浮层。最近整体复核：2026-09-27；浅色层次与动效更新：2026-09-29。

2026-10-06 按当前源码候选同步材质、紧凑工作台与 tab 反馈标准；后续按方案 B（Issue #54 / #52 评审结论）将零散控件收口为共享 CSS/JS 原语并升级样板基准（详见 [Issue #54 补充规范与验收矩阵](issue-54-supplement.md)）。本次文档同步不是新增浏览器验收结果；原有验收记录保持其原始日期与范围。

这份标准以组件角色验收，而不是要求业务界面逐像素复制演示原型。正式页面继续使用真实 schema、配置模型和运行流程；同一组件在不同页面使用同一材质、文字和状态。一套玻璃设计通过 `tokens.css` 与 `components.css`（由 `style.css` 导入 `@layer components`）提供浅色/深色两种模式，不维护独立皮肤。

可点击的验收基准现位于 [`/static/design-system.html`](http://127.0.0.1:8630/static/design-system.html)，复用正式组件源码和主题（`style.css`、`workbench/ui.js` 与 `js/components/`）；固定状态、操作步骤与参考来源见 [交互样板说明](live-reference.md)。下面的文字用于解释样板，不能代替交互和目标平台实测。

## 基础标准

| 维度 | 标准 | 正式实现 |
| --- | --- | --- |
| 字体 | 中英文 UI 均使用本地寒蝉圆黑的圆角字形，正文 400、操作及标题强调 500；正文/操作 13px，说明 12px，次级元信息 11px | `--font-ui`、`--font-weight-emphasis`、`--text-body/caption/meta`（`tokens.css`）；本地 WOFF2 不限定 CJK 范围，字段代码、YAML、SQL 与路径保留原有 `--mono` |
| 圆角 | shell 14px、面板 10px、输入/按钮 6px、复选框 4px | `--radius-shell`、`--radius`、`--radius-control` 与 shell/checkbox 规则 |
| 外观 | 默认浅色；浅色、深色、跟随系统即时生效；两模式保持相同组件层级和状态 | 正式“设置 → 外观”与样板页头共用选择器；浏览器本地保存、同源跨标签同步，跟随系统自动更新；不发 AI 或业务请求 |
| 材质 | 画布承载环境色，数据使用稳定底色；控制层和临时浮层保留受控透明度，正文不叠加大面积背景模糊 | `--canvas`、`--surface-data`、`--surface-control`、`--surface-overlay`（`tokens.css`）；`--paper`、`--glass`、`--glass-dialog` 分别引用后三项；内嵌说明使用 `--wash`，下拉保留 `--glass-picker` |
| 边缘 | 次按钮、输入和下拉共用轻高光与短阴影；绿色主按钮以同色相渐变、低反光内缘和柔外影表达厚度，不加白色亮顶线；输入四边均匀，复选/单选保留形状与标记 | `--control-surface/rest-shadow/field-edge/shape-edge`、`--primary-surface/edge/shadow/pressed` |
| 颜色 | 正文、辅助文字与状态色随明暗模式调整；绿色强调主操作与选中，琥珀警告、红色错误/危险；选中保留可辨透底 | `--ink/muted/teal`、`--control-selected`、`--warning*`、`--danger*` |
| 可读性 | 固定表头使用当前模式的稳定实色底；浮层不能透出干扰文字；不以全透明为目标 | `--table-head`、`--glass-dialog/picker` |
| 动效 | 反馈使用短过渡，不延迟业务状态；流程、连接类型和图范围仅选中底板移动，按钮和文字不动；滚动条滑块仅在滚动时短暂加深 | 控件标记 130ms，分段底板 160ms，tab 横向指示 160ms/纵向装饰 140ms，下拉淡入 120ms，普通弹窗淡入 160ms，滑块活跃态 650ms 闲置恢复；tab 新选择、目标移除或减少动态效果时取消在途反馈 |

## 组件验收矩阵

每项至少检查默认、鼠标悬停、键盘焦点；有相应状态时再检查选中、展开、禁用、错误、加载、空内容。不可用状态不能只改变外观而仍可执行。

字体按内容角色区分：表名、生成样例与操作说明属于 UI；字段标识、SQL/YAML、代码、路径和版本属于技术文本。数字对齐使用 `tabular-nums`，不为对齐把整段自然语言改为等宽字体。新增组件直接复用这些角色和主题变量，不为单页再加一套字体或皮肤。

引擎格式示例中的示例值继承 UI 字体；组件执行日志使用 `--mono` 与统一说明字号、行距，不依赖浏览器默认 `pre` 字体。关系检查区的表名、字段数量、查看按钮保留明确间距，展开模式与长表名允许换行。规则抽屉中的复选框保持 grid 布局，避免局部 display 覆盖使已选勾号消失。

关系图选中表或连线仅触发一次 120ms 装饰轮廓淡出；最终选中状态立即显示，节点、连线与箭头不移动。初载、恢复、悬停和重复选择不播放，减少动态效果时禁用。依据 [Carbon 动效原则](https://carbondesignsystem.com/elements/motion/overview/)与 [Fluent 动效原则](https://fluent2.microsoft.design/motion)，反馈集中在当前操作对象，不增加持续流动来暗示生成进度。

| 组件 | 验收要求 | 正式入口/选择器 | 本轮修正 |
| --- | --- | --- | --- |
| 主/次/文字/危险按钮与操作组 | 主操作可辨认、次操作浅玻璃、文字操作轻量、危险操作统一警示色；悬停用柔阴影且不移动；已选底色仍保留；禁用无抬升阴影；成对操作等宽等高；键盘焦点明确 | `.btn`、`.primary`、`.text`、`.danger`、`.wb-actions-equal`、`js/components/actions.js`（`button`、`createActionGroup`、`pairedActions`） | `--control-hover-shadow` 统一柔和悬停；新增 `.btn.danger` 供删除确认复用；`modal({ equalActions: true })` 与 `pairedActions` 统一等宽成对操作 |
| 输入与搜索 | 与按钮共用表面高光和柔阴影，保留均匀中性细边；搜索图标和输入为一个容器；错误有文字与红色边框 | `.search`、`.graph-search`、`.control` | 移除重下沿；搜索内部不重复阴影；统一错误背景；禁用输入及文本域无凸起阴影，悬停不恢复 |
| 下拉与折叠卡 | 开合箭头使用已有 SVG 图标；活动项浅灰，已选项浅绿与勾号；键盘探索不提前提交；长列表有上下滚动按钮；Escape 关闭；JSON/代码折叠收起与展开均有完整连续外框 | `.dropdown-*`、`disclosure.css`、`.wb-disclosure-card`、`js/components/disclosure-card.js`（`createDisclosureCard`） | 探索与已选分别表达；短列表不显示滚动按钮，长列表点击按钮只滚动、不提交；`.wb-disclosure-card` 修复外缘断裂与 `[open] > summary` 顶部圆角衔接，内嵌 `<pre tabindex="0">` 支持独立滚动（`.run-snapshot` 同步复用） |
| 滚动条与滚动焦点 | 页面、面板和表格保留中性滑块与透明轨道；下拉在普通模式隐藏原生滑块，以方向按钮提示溢出，保留滚轮、触控与键盘滚动；可聚焦滚动容器焦点环不被裁切 | `scrollbars.css`、`.dropdown-popup`、`[data-scrolling="true"]`、`.wb-scroll-box`、`.wb-scroll-region`、`js/components/scroll-activity.js`（`trackScrollActivity`） | 下拉端点隐藏不可用方向并保留位置；`trackScrollActivity` 在滚动时短暂加深滑块、`prefers-reduced-motion` 下禁用活跃态；`.wb-disclosure-card pre[tabindex="0"]` / `.wb-scroll-*[tabindex="0"]` 提供 `outline-offset: -2px` 内缩焦点环；高对比恢复原生滑块、系统颜色与默认宽度 |
| 复选/单选与表头全选 | 17px、柔边轻底；标签与控件居中同行；选中标记（含 `:indeterminate` 横杠）、键盘焦点与禁用分别可辨；单选仍为圆形；表头全选与可见计数实时联动 | `input[type=checkbox/radio]`、`input[type=checkbox]:indeterminate`、`js/components/select-all.js`（`createSelectAllController`） | 统一抽屉/图例/AI/配置全选尺寸；柔边不替代勾号、横杠、圆点或焦点轮廓；半选点击优先转为全选可见项、再次点击清空 |
| 侧栏表项 | 复选、表名和关系入口各自独立；表名 UI 字体、数量次级；当前查看与生成选择分别表达 | `.wb-table-entry`、`.wb-table-directory` | ≤760px 使用原生折叠目录，摘要显示当前表及已选生成表数；选择/错误定位先展开，选表后定位字段；窄屏或 coarse 输入下复选标签与路径入口至少 44×44px |
| 页签/分段选择 | 页签文字 13px，紧凑图控件 12px；当前项与键盘焦点可分辨；不改变生成范围 | `.tabs`、`.wb-field-tabs`、`.graph-filters`、`tab-motion.js` | 图范围底板短滑动；tab 同步提交选择，横向指示从已绘制位置转向，纵向只淡出装饰面；同步重绘可定位替换后的选中 tab，旧 frame/装饰可取消 |
| 流程步骤 | 三项共用轻玻璃分段容器，当前项以柔和底板、数字和文字区分，不叠加每步外投影；键盘焦点单独可见 | `.wb-guide-stages`，样板“基础控件” | 未存偏好时默认紧凑，沿用已有展开/收起偏好；折叠只隐藏说明，保留当前下一步和三列阶段导航；短标签搭配完整可访问名称，紧凑按钮最小高度 44px |
| 数字输入与步进器 | 使用真实 `input[type=number]` 隐藏原生微调箭头、保留 ↑/↓ 步进；聚焦滚轮防误改；增减与原生输入共用校验；无效原文保留，不能由步进静默修正 | `input[type=number]`、`.wb-number-control`、`js/components/number-control.js`（`createNumberControl`、`guardNumberWheel`） | 隐藏浏览器原生微调箭头并保留 `tabular-nums` 与 `validity.badInput` 校验；`guardNumberWheel` 拦截聚焦滚轮误改；≤760px 或 `pointer:coarse` 使用横排增减按钮且至少 44×44px，宽屏精细指针保留紧凑上下排列 |
| 连接恢复动作 | 说明具体失败原因，以间距明确的主次按钮提供对应处理 | `.wb-welcome-actions`，样板“基础控件” | 居中、可换行，不把身份不匹配当作可重复重试的网络失败 |
| 字段表/预览 | 字段代码保留等宽；规则和数据使用 UI 字体；说明 12px；固定表头不透明 | `.wb-data`、`.wb-preview-data`、`.wb-table-data` | 统一表头、行悬停、规则说明和数字排版；长字段标识在本列内换行，保留完整名称与结构入口 |
| 面板/说明卡 | 自然边缘；阅读层保留当前主题的实色底，嵌套说明使用稳定底板，选中项和轨道可区分 | `.wb-content`、`.wb-generator-guide`、`.settings-current` | 阅读层使用 `--surface-data` 并移除大面积 backdrop blur；规则说明与执行事实用 `--wash`；分段控件继续使用独立 `--segment-*` tokens |
| 表单分组 | 浅容器边缘，legend 与内部控件层级分明，不叠加凸起外框 | `fieldset`、规则抽屉与 AI 范围 | 明暗模式共用容器 tokens |
| 抽屉/对话框 | 独立高遮盖玻璃；正文可滚动，底部操作可见；关闭恢复焦点 | `.drawer`、`.modal` | 统一说明、留白、标签与控件布局 |
| 写入确认状态 | 底部操作旁说明核对中、提交中、阻断、失败或就绪；正文保留完整诊断，状态不授予写入权限 | `.wb-execution-feedback`、`.wb-execution-plan` | 提交按钮关联状态说明；“查看原因”由用户主动滚动并聚焦诊断，异步响应不抢焦点；短屏仍需实测正文与底部操作可达性 |
| 日期选择 | 年月导航、跳转、底部操作与按钮共用静态/悬停/按下材质；日期格保持轻量；选中日可辨 | `.wb-date-*` | 补齐导航与操作的凸起表面，输入使用均匀细边 |
| 状态/空内容 | 成功、警告、错误不能只靠颜色；保留真实解释；空态有下一步 | `.wb-dependency-*`、`.run-status`、`.config-empty` | 统一语义颜色和信息卡材质 |
| 依赖分组与循环问题 | 分组与表定位按钮层次明确；无法执行时先解释问题，再展示参考顺序，不把不完整分组当作已通过计划 | `.execution-group`、`.execution-table`、`.wb-cycle-help` | 表定位使用带表图标的紧凑按钮，长名称可换行；循环引用以字段映射和对应处理入口展示 |
| 关系图 | 表名 UI 字体，字段映射等宽；生成状态与当前查看外圈独立；控制按钮共用材质；避开节点后优先少折与短路径 | `.wb-schema-graph`、`.graph-*` | 图例/节点/箭头共用语义 tokens，主题切换即时更新；工具按钮补齐反馈；路径验收见交互样板 |
| 缩放输入 | 实际百分比可输入，Enter/失焦应用、Esc 取消；非法输入保留且说明范围 | `.graph-zoom-field`、`.graph-zoom-input` | 浮层错误使用实色底，避免图例透字；手动缩放遇滚动条/容器变化仍保持实际比例，适应画布继续跟随尺寸 |
| 不支持的生成范围 | 明确当前工作台能力限制，解释具体原因，不将原样重试作为解决办法；已有数据与新样例区分 | 工作台引导、确认页、依赖检查、预览 | 当前循环范围不显示无效追加/重复检查建议；预览保留只读查看当前数据入口，修改配置后旧诊断失效 |
| 配置/运行/设置卡片 | 复用同一字体与面板材质，不另建页面主题；危险操作仍明确 | `.config-card`、`.run-card`、`.settings-panel` | 卡片、修订号、选中、状态标签与辅助信息统一 |

## 可访问性与兼容边界

- 输入与操作按钮共用轻微凸起的表面；输入保留标签、文本光标和独立焦点，切换按钮的已选态使用浅色内凹表面。分段选择的当前项使用浅槽中的凸起表面。折叠标题静态有浅底、常驻箭头；样板另显示“展开／收起”，仍使用原生 details/summary。
- 按钮文字和图标、选择控件形状及标记、输入标签及可辨表面分别承担识别职责。阴影是补充线索，保留键盘焦点、错误提示及高对比度系统轮廓；柔边方案仍需在目标显示环境核验，不能宣称整站对比度已通过。原则来源：[Fluent Elevation](https://fluent2.microsoft.design/elevation)、[W3C 非文本对比度](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)。

- 不隐藏焦点轮廓、不用模糊字体制造柔和感。中英文 UI 的圆角来自本地字体轮廓，代码等宽字体保持原样；字体文件随静态资源分发并保留 SIL OFL 1.1 许可证，缺字沿既有字体栈回退。可空/唯一复选框沿用原生 input 与 label；视觉布局不改变可访问名称。
- 鼠标悬停的柔阴影不替代键盘焦点。下拉保持 `.active` 与 `.selected`/`aria-selected` 分离；普通模式的上下按钮位于选项区之外，只在溢出时出现，不遮住选项，不依赖悬停定时器。键盘仍从触发器浏览与提交；高对比度下以系统颜色的轮廓和勾号表达状态，并恢复原生滚动条，不能仅依赖阴影。
- 弹窗加载反馈不增删背景页面高度；慢响应中取消、失败和关闭后的焦点也要验收。状态时间用于记录页，AI 连接提示只保留本次结果及修复方向；修改输入后使旧结果失效。
- 浮层打开后入口被禁用或移除，不能继续提交旧值；宿主隐藏分区时主动关闭所属浮层，不提交、不抢夺其他控件焦点。正常关闭时焦点回到可用入口，保留当前滚动位置。
- 外观偏好以最新持久化值为准，迟到的跨标签事件不能回滚新的选择；存储不可读时仍可接收事件中的合法偏好。外观切换不重建业务草稿。
- `prefers-reduced-transparency` 提供实色阅读层与浮层；无 backdrop-filter 支持时使用实色；`forced-colors` 恢复原生选择控件。减少动态效果时去掉新加的过渡。
- 44px 是本项目相应 Web 触控控件的 CSS 命中区标准，不是所有控件已完成触控验收的声明，也不等于 visionOS 的空间输入尺寸。XR 客户端与平台输入适配未在本次交付范围内。
- Windows 浏览器验证不能代替 macOS/Linux 的字体渲染和 Safari/Firefox 验收。未执行的平台与真实 AI 调用/数据库写入不得标记通过。

## 本轮验收证据

弹窗退出遵循单一显式入口：只读窗口使用顶部关闭；编辑和确认使用底部取消/返回与提交。参考 [Fluent 2 Dialog](https://fluent2.microsoft.design/components/web/react/core/dialog/usage) 的关闭入口建议与 [WAI-ARIA Dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) 的焦点和键盘约束。去掉重复 × 不改变 Esc、取消草稿、在途结果失效与焦点恢复；无头部按钮时先聚焦标题，Tab / Shift+Tab 分别进入首尾控件。

浏览器检查与测试结果在实施完成后记录于 `implementation.md`；正式入口到共享模块的完整对应与本次迁移证据见 [正式组件迁移核对](production-migration.md)。自动 DOM 测试不能代替实际视觉检查。对尺寸、状态、字体的结论以正式页面计算样式及实际交互为依据。
