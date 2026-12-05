# sqlseed-web 静态前端

继承 [后端指南](../AGENTS.md)。使用 FastAPI 直接提供的原生 ES modules、DOM 与 CSS，无 bundler、CDN 或 npm 构建。产品能力见 [工作台指南](../../../../../docs/web-workbench.md)；本文件按职责保留已实现交互与回归约束，历史设计记录用于解释决策。

## 产品入口与主题

- 正式主导航为“工作台 / 配置管理 / 运行记录 / 设置”；连接、首次空状态与切换目标使用同主题弹窗。`connect/wizard/browse/heal/meta` 历史页面保留文件，不在正式 router 中注册或动态加载，旧/未知 hash 回到工作台。
- 保持清透玻璃 shell 与叶芽表格 SVG logo；一套设计通过共享 tokens 提供浅色/深色两种模式。`style.css` 在 `@layer components` 顶部按序导入 `tokens.css` 与 `components.css`，再引入各专题与页面样式；`workbench.css` 只补组件类，不定义第二套主题、body 或旧 Material 3 覆盖。中英文 UI 均使用随包分发的寒蝉圆黑 400/500，不再限定 CJK 范围；代码、字段标识、YAML、SQL 与路径保留 `--mono`，缺字沿系统字体栈回退。字体来源、转换与 OFL 许可证见 `fonts/chill-round-gothic/README.md`，不得依赖 CDN 或要求系统安装。玻璃作用于网页内部图层，数据区保留稳定阅读底色；固定表头使用当前模式的稳定实色底，减少透明度与不支持模糊时提供实色回退。
- `theme.js` 在样式加载前恢复外观，正式顶栏的明暗切换与 `theme-control.js` 的三态选择器共用同一主题状态。`light/dark/system` 默认 `light`；`sqlseed.theme.preference` 仅存浏览器本地，同源标签页通过 storage 事件同步，`system` 随系统明暗变化。存储不可用仍允许当前页切换；外观操作不发 AI 或业务请求，不改变生成配置。
- 组件验收标准见 [清透组件矩阵](../../../../../docs/design-review/glass-workbench/component-standard.md)，Issue #54 规范与待测矩阵见 [Issue #54 补充规范](../../../../../docs/design-review/glass-workbench/issue-54-supplement.md)。新增正式组件复用 `tokens.css` / `components.css` 的文字、材质、选中/错误/危险/焦点 tokens 与共享原语；表名使用 UI 字体，代码与字段标识保留等宽。明暗模式均检查默认、键盘、禁用、错误和窄屏；复选/单选柔边保留形状、标记（含 `:indeterminate`）与独立焦点，fieldset 使用浅容器边缘，禁用输入不保留凸起阴影；下拉箭头复用 `disclosure.css` 的 SVG，不叠加文字或 CSS 边框箭头。图例和节点状态共用 tokens，当前查看外圈保持独立。
- 可运行对照入口为 `/static/design-system.html`，通过 `.wb-neutral` 接入 `neutral-components.css` 与 `style.css`、`workbench/ui.js`、`js/components/` 共享组件原语；`design-system.css` 仅承载样板 `.ds-*` 排版，不另定义主题或覆盖共享控件。固定样例不请求业务 API，也不表示真实库状态；新增或修改组件时同步对照与交互验收步骤。
- 圆体 `@font-face` 使用字体 hhea/Win 度量（116% ascent、28.8% descent、0 line gap），避免 Windows 原生单行 input 按较短 typo 度量裁切 g/j/p/q/y。验收实际输入文字区域、重音和中文，不能仅用外框高或标签间距证明无裁切；字体二进制和已确认字形保持不变。
- 复用后端、model/session 与图计算；重新设计 presentation 不得退回模拟数据或独立 YAML/表单状态。生成引擎和语言地区属于同一生成配置；连接仅绑定目标。
- 表单标题提供“数据生成引擎 / Data generation engine”“数据语言与地区 / Data language and region”；保留 SQLite、Mimesis、Faker 等产品名。Locale 影响生成内容的语言与地区格式，不称“默认市场”，也不暗示改变界面语言。
- 用户可见文案、注释和文档用“参考工具/参考设计”，不要引入商业工具品牌名称。

## 修改入口

| 文件 | 职责 |
| --- | --- |
| [index.html](index.html)、[style.css](style.css)、[tokens.css](tokens.css)、[components.css](components.css)、[neutral-components.css](neutral-components.css) | 玻璃页面 shell、共享明暗 tokens 与字体声明、基础 CSS 组件原语及 `.wb-neutral` 中性共享组件层 |
| [design-system.html](design-system.html)、[design-system.css](design-system.css)、[js/design-system.js](js/design-system.js) | 中性零构建共享 UI 组件库与交互样板（固定样例，不调业务 API、不引用 `docs/`） |
| [order-workbench.html](order-workbench.html)、[order-workbench.css](order-workbench.css)、[js/order-workbench.js](js/order-workbench.js)、[js/order-workbench-fixture.js](js/order-workbench-fixture.js) | #52 订单工作台页面实现：复用 `.wb-neutral` 与共享原语提供固定玻璃顶栏、B 版贴附转玻璃操作栏、三层 700ms 独占滚动及非模态字段规则抽屉 |
| [js/components/](js/components/) | 共享无构建 ES module UI 原语（`actions.js`、`number-control.js`、`select-all.js`、`disclosure-card.js`、`scroll-activity.js`、`glass-drawer.js`），禁止 `export ... from` 语法 |
| [js/theme.js](js/theme.js)、[js/theme-preview.js](js/theme-preview.js)、[js/theme-control.js](js/theme-control.js) | 浏览器外观偏好、`?theme=light\|dark` 首绘预览、系统跟随及共享外观选择器 |
| [js/generation-defaults.js](js/generation-defaults.js)、[js/generation-defaults-control.js](js/generation-defaults-control.js) | 仅用于新配置的五项浏览器偏好及其校验 |
| [js/app.js](js/app.js)、[js/api.js](js/api.js) | hash router、HTTP/DOM helpers、共享连接 `store` 与恢复 |
| [js/pages/](js/pages/) | 正式 workbench/configs/runs/settings；connect/wizard/browse/heal/meta 为历史模块，不由 router 加载 |
| [js/workbench/](js/workbench/) | model/session、真实 schema graph、右侧规则抽屉、connection 弹窗与共享 UI；`workbench.css` 仅组件样式 |
| [js/workbench/clear-recovery.js](js/workbench/clear-recovery.js) | 清空检查的展示状态与只读下游候选范围；不能授予执行权限或写库 |
| [js/genform.js](js/genform.js) | 历史向导列属性面板，以下 legacy 回归规则仅适用于维护该文件 |
| [js/dropdown.js](js/dropdown.js)、[js/tree.js](js/tree.js)、[js/filepicker.js](js/filepicker.js) | 自绘下拉、表列树、服务器目录选择器 |
| [js/labels.js](js/labels.js) | generator/param 中英标签与分类 |

## 界面语言与消息绑定

- `js/i18n.js` 维护 `zh-CN/en`，顶栏统一入口；`sqlseed.ui.language` 存浏览器并通过同源 storage 事件同步。初次按浏览器支持语言选择，无匹配默认英文；存储失败不影响当前页使用。不得从生成 locale 推断 UI 语言。
- 消息数据放在 `js/i18n/messages/*.json`，使用语义稳定 key、具名参数与中英条目；同名 JS 入口通过统一 `loadMessages(url)` 校验、加载和注册，使用模块保留 side-effect import。按 URL 复用加载结果，切语言不重新请求字典。`tr()` 是延迟格式化展示值，`t()` 只用于需要固定字符串的当次业务输入（如新副本名称），不能在模块加载时将 tr 转成 String 冻结。
- 复用 `h/button/dropdown` 的绑定；直接 DOM 文本/属性用 `setText/setAttr`，原生 append/replaceChildren 接收翻译值时用 `appendContent/replaceContent`。组合使用 `joinText` 或纯格式化 `liveText`，不要在模板字符串、数组 join 或 valueText 中提前展开 tr。
- `formatNumber/formatDate` 只格式化显示元数据；用户名称、表列标识、代码、配置和行值保持原文。语言切换不能重建表单/弹窗、重新取样或发保存、生成、AI、组件管理请求，不能丢焦点、选区、滚动和未应用修改。
- 后端已知展示字段使用 `serverText(record, field)` 或 `serverMessages(record, field)` 读取并行 descriptor；不要递归翻译整份 API 对象。UI 异常保留 `UserFacingError.localizedMessage`，展示用 `errorText`；旧记录/第三方原始诊断保留原文并加当前语言说明。维护清单见 [Web 双语维护](../../../../../docs/development/web-i18n.md)。

## 页面、连接与请求生命周期

- 新页面在 router 注册并导出 `render()`，可选 `mount()`；`render()` 发生在 DOM mount 前，访问新元素时传引用，挂载后再查 DOM。
- 页面切换保留 module-level 状态；刷新会清空 JS store，但服务器连接仍在。`restoreConnection()` 优先 localStorage 的 `sqlseed.connId`，其次主连接，再取表列表；失效时清除旧 key。显式断开使用空标识且优先于自动恢复，即使还有其他会话也不能自动切换；连接操作版本防止迟到恢复覆盖用户选择。
- router 支持 `unmount()` 并检查异步加载版本；工作台/记录页离开时销毁组件、关闭弹窗和停止轮询。网络迟到结果不可重开页面或覆盖新文档。
- dropdown 浮层移入 body/overlay 后仍属于原宿主：隐藏分区时调用其 `close()`，销毁时调用 `destroy()`；入口被禁用或移除后不能提交旧值。日历同样校验入口可用性；正常关闭恢复焦点使用 `preventScroll`，不能引起页面或父抽屉回跳。
- 同一工作台会话的数据库操作共用在途门禁，主按钮、侧栏与配置文档快捷入口都必须接入；只读预览期间可继续查看/编辑字段。重新绘制不能丢失 busy 状态，失败必须恢复按钮并显示原因。
- 弹窗内请求的加载与错误反馈保留在弹窗，不为短暂请求插入/移除背景页面提示条；共享在途门禁仍生效。加载中取消应保留关闭后的焦点恢复，迟到结果不重开弹窗或抢夺新焦点。
- 弹窗只保留一个显式退出入口：只读预览、当前数据与导出使用右上角关闭；编辑、确认和 AI 使用 `modal({dismiss:'footer'})`，由调用方提供底部取消/返回及提交，不再叠加右上角 ×。日历与连接表单同样只留底部取消。无顶部按钮时先聚焦可编程标题，再按 Tab 进入操作区；Esc、焦点循环、背景 inert 与关闭后的滚动/焦点恢复仍需保留。空 footer 不占高度。
- 相同连接的结构读取共用在途请求；切页返回时不能丢弃正在刷新的结构。服务端 409 是忙碌提示，不自动重试生成。
- 连接添加、切换、断开和文件浏览分别显示在途反馈，保留服务端具体错误。原生 append/replaceChildren 不传 null，否则会渲染字面量。
- 成功切换连接时清理旧工作台文档路由意图，恢复目标连接独立的内存会话；失败或取消不改连接与路由。直接异库链接必须先校验目标再考虑替换或自动保存现有文档；只有明确选择对应数据库的恢复操作保留该链接意图，不能放宽 target_key。错误页操作使用独立间距容器，身份不匹配与网络失败分别给出可执行的恢复入口。

## 配置、字段规则与执行确认

- `WorkbenchDocument.document` 是唯一可执行配置；取消勾选的表配置保存在 `view.tableDrafts`，换表/字段规则/关系图不改变生成范围。点表名固定打开字段，右侧 schema 图标打开完整依赖路径，库名打开整库。
- 字段名打开只读字段信息；取值规则打开编辑页，两者使用具有 tablist/tab/tabpanel 语义的同一右侧抽屉。图旁规则打开编辑页；应用、取消、切字段与关闭后恢复焦点，不沿用旧 inline auto-apply 布局。配置级保存/打开、provider/locale 与配置文档属于同一模型。
- `WorkbenchSession` 捕获 model 身份、epoch、connId 和保存版本；异步 check/preview/save 必须检查身份，不能只比较相同 epoch。run 只提交已保存并检查通过的版本/hash，由服务端接管整个计划。
- 无效抽屉输入就地保留并禁用“应用规则”，不得污染 model 或静默应用旧值；取消/离页关闭抽屉并丢弃未应用修改，返回后保留已应用配置。销毁 dropdown 监听器。表级 count 的无效值仍保留在视图草稿中并阻止保存/运行。
- 当前表使用“字段规则 / 预览数据 / 关系图”三个语义 tab；手动键盘激活，方向键只移动焦点。预览内嵌且首次自动请求当前表；多表选择区提供固定所选范围的“预览已选表”窗口。每表 1–100 行（默认 10），按真实返回记录展示。规则表只有字段/取值规则，不重复放样例。数据库结构操作位于左侧库上下文，重新读取结构不生成数据。基础引擎/语言可见，“编辑 YAML”弱化直达且兼容 JSON；文件与下载格式工具在编辑区上方，footer只留取消/应用，不为单项入口增加折叠；原生方法和复杂参数继续折叠。
- configs.js 提供筛选、重命名/复制/带 revision 的删除和离线导出；生命周期事件使缓存 model 失效，迟到保存不能复活删除的 id 或回退重命名版本。
- 新生成流程默认追加；SQLite 可选择清空所选表与独立重置计数。同一工作台内从清空确认“返回调整”或按 Esc 时保留清空意图和失败事实，配置变化后标记待重新检查，不能回退显示追加通过。重新打开必须获取新的 execution-plan；旧 plan_hash 与重置计数选项不保留。明确选择追加、离开工作台、换连接或替换文档即清除该临时上下文，不写入配置或浏览器偏好。replace 必须使用服务端 execution-plan 和 plan_hash，确认页显示真实清空行数、阻断项和事务边界。快照复用只复用规则，清空必须重新确认。
- 写入确认的“写入目标”继续直接使用 schema 的动态脱敏 `target_label`，附当前数据库类型与解释，不重建或猜测连接地址。
- 清空恢复提示区分生成规则与删除范围：问题按未选表归并，默认突出“补齐关联表，继续重建”，直接列出可定位表；手动调整和改为追加折叠在其他处理方式。已核对方案关闭只丢弃授权，保留已核对的事实；待重新检查为中性提示，不能因正常返回表现为失败。
- 当前检查已明确不支持的跨表循环属于工作台能力限制：直接说明此范围无法生成，优先查看原因，不推荐未修改配置的重复检查或切换追加。按结构化问题码及当前检查版本判定，不解析错误文本；修改范围后旧结论失效，仍可重新检查。保持真实执行门禁，不把范围调整描述为通用循环修复。
- 重置计数控件解释实际禁用原因，并区分 SQLite AUTOINCREMENT 历史序列与普通 rowid 主键。普通 INTEGER PRIMARY KEY 清空后由数据库分配时无需重置即可从 1 开始，显式 ID 规则不能作同样保证；未取得执行计划不能伪造 reset_identity_supported。
- 关联范围候选沿真实 FK 与配置 association 的下游计算，不通过错误文本猜关系，不为了读取已有来源加入上游。审阅展示新增表、扩大后的表数、生成数及参考行数；候选先经完整只读 check，未知目标、循环或其他阻断时禁止确认并提供定位。明确确认后只改生成配置，自动保存、检查、取得新的 execution-plan；最终写入仍须单独确认，不能提交 runs 或自动清空。候选响应、取消与应用保留 model/epoch/lifecycle/页面守卫，不覆盖当前模型的检查结果；共用 action 门禁时就绪判断不能使用已经被在途门禁禁用的按钮状态。
- 数量错误由 model 统一维护原始输入与定位信息，载入/恢复也验证安全正整数；恢复时清除过期数量错误，保留其他字段错误。无效时不展示旧总数；合法每表数量求和用 BigInt 精确显示。预览数量和正式数量分开解释，修正入口允许定位未选表的错误输入但不勾选表、不丢弃其他草稿。
- 图中静态阅读使用稳定普通光标，拖动时才 grabbing。可见线条和文字不参与命中，独立命中线保持屏幕宽度；SVG marker 显式 userSpaceOnUse 并限制放大后的屏幕尺寸，不能随选中线宽扩大。
- 密集图工具和右侧检查区的按钮使用稳定光标及阴影，悬停仍有颜色反馈；先测几何/滚动，不能把所有鼠标抖动都归因为布局变化。流程步骤使用统一轻玻璃分段容器，浅选中底板和数字强调当前项，各步骤不叠加独立外投影；默认透明边保持尺寸，窄屏保留编号与说明，键盘焦点与强制颜色模式保留可见轮廓。
- provider-guide.js 区分本地化自然数据和 Base 占位值；格式示例不得表述为实时生成，不以未测数据宣称引擎性能优势。
- 配置工具与引擎/语言合并为紧凑上下文区，保留直接可见的全局设置、保存状态及生成主入口；侧栏表名与生成/引用状态分行，勾选、字段和依赖路径入口独立，完整名称可获取。顶栏保留唯一全局“AI 配置助手”入口，引导不再重复 AI 按钮，字段规则面板仍可定向打开同一助手。侧栏底部只展示检查状态，全局检查由顶栏发起；NOT NULL 不渲染 NULL 控件，可空百分比按开关显示。侧栏展开状态按 model 保留，查找表不改勾选；内容按自身高度收缩，长表有限滚动且固定表头。
- 首次使用引导：`guidance.js` 只根据现有配置、输入问题和当前 epoch 的完整预览计算下一步，不追认业务规则已审阅。`workbench.js` 复用现有操作门禁和写入确认；步骤必须执行真实导航，不能仅切换标题或选中色。收起偏好属于浏览器，不改变生成文档；缺插件/待配置/配置已填写仅来自脱敏配置响应，不能当作连通性检测。
- 顶部和引导中的生成入口统一称“查看生成计划”，实际写入按钮仍在确认页。三步引导突出当前建议阶段，不用已完成勾号宣称用户已审阅规则。侧栏名称和说明左对齐；同组全选/清空按钮等宽，搜索和整组预览使用一致内容边界。结构工具使用表格图标，依赖路径使用三个圆角节点与正交分叉图标，并保留文字名称和提示。

## 预览与当前数据

- `model.samples` 与执行授权分离；预览未勾选表只临时加入请求，不能改变勾选或拿该检查授权运行。本表预览只包含当前表与执行所需的已选上游，遇未选来源停止纳入其祖先；FK 与 associations 一致，根配置无损。所选表与本表预览共用请求版本，迟到结果不能覆盖新样例。有效编辑清掉旧样例和检查。
- `preview.js` 的范围/行数仅属只读预览状态，不能改变正式生成数或勾选；关闭、改配置和过期响应不能重开结果。结果缺少的自增/默认值/计算字段按结构和当前规则解释，不虚构 ID；缺少关联样例保留具体问题和空表标签。
- 预览缓存必须同时匹配 model、epoch 和 count，保留完整 ok/preview_complete/issues。结果接收与视图生命周期分开：在途离开/重入/remount或关闭批量窗口后，有效结果可在当前匹配的表内显示，但不能重开旧窗口或覆盖新的配置/无效输入。重建预览控件也须接入全局操作门禁。
- 当前范围因能力限制无法生成新样例时直接解释，不把空结果当成渲染故障或要求反复重试；保留其他表已有的真实样例及只读“查看当前数据”入口。数据库现有记录与临时预览始终分开，不借现有数据冒充本次生成结果。
- `preview.js` 重新预览保留上次 DOM、选中表和滚动；状态标明旧结果，失败保留旧结果。`preview.css` 提供首载占位、状态高度与预览表框；左右边缘仅提示仍可滚动查看的列，保留表格原生滚动与键盘焦点。使用当前行为回归与实际浏览器尺寸核验，不能把历史测试数当成本轮验收。
- 预览表头使用真实列元数据；就地编辑复用字段规则组件与同一 AI 助手，显式绑定 shownTable/column。批量预览使用同规格宽窗口，明确返回预览/应用并返回预览；内嵌预览仍用抽屉，不叠两个模态。取消保持配置，应用标记旧样例失效。批量标签按 result.order 且保留错误表。预览→AI→设置显式返回通过内存 handoff 携带预览上下文，沿用身份/epoch/schema/lifecycle 守卫，不持久化样例。
- 预览引用说明只来自完整 schema.edges/nodes，展示成组列及只读外部节点。默认折叠当前表的父来源、子目标和自引用，按表保留展开状态；只有本批次有样例的已选关联表提供本地切换，不发请求、不扩大scope、不宣称不同表样例逐行对应。
- `workbench/table-data.js` 是工作台与运行记录共享的只读分页面板。运行结果只承诺“数据库当前数据”，不伪称本次新增快照；运行入口按目标匹配连接，后端再次验证。关闭、切运行或离页后丢弃迟到响应。
- 预览交互表头整格提供 hover/focus 背景；列名与明确标注“规则：…”的属性分别使用兄弟按钮，仅对应按钮 hover/focus 时显示下划线。列名直达字段信息，规则直达编辑页；数据库类型/PK/NOT NULL 元数据与只读数据表头不伪装为可编辑规则。关闭或应用后恢复表、列和具体入口焦点，保留样例，规则变更后标明旧结果。路径按钮的 `aria-pressed` 同时取决于当前表和 graph 视图。
- 预览表头只保留列名→字段信息、规则→取值规则两个直接入口；不再插入上方字段操作条。AI 调整位于规则面板中，同一时刻只有一个编辑/AI 面板。手动草稿未应用或无效时阻止跳转并解释原因，避免静默丢弃。
- 关闭字段面板后恢复具体入口焦点和原预览位置；预览→AI→设置往返仍保留身份、schema、epoch 和生命周期检查，不自动分析或写库。
- `preview-scroll-layout.js` 负责预览滚动归属：内嵌短表自然高度，长表保留固定表头；批量弹窗按实际空间选择表格或 body 单一纵向滚动。尺寸观察须在清空/销毁时释放，垂直位置按表统一保存，避免跨尺寸返回或切表时重复计入 body 偏移。恢复入口焦点使用 `preventScroll`，不可覆盖已恢复的位置。

## 关系图与依赖检查

- 画布尺寸使用 `ResizeObserver.contentRect` 的小数精度，并在缩放、重绘时复用；不要把取整的 `clientWidth/clientHeight` 写回 stage 尺寸，否则在 150% 显示缩放下可能触发滚动条交替出现和节点跳动。忽略零尺寸与重复尺寸通知，销毁时断开观察。
- 画布内 Ctrl/Meta+滚轮围绕指针图坐标缩放，沿用原上下界；仅修饰键滚轮阻止默认整页缩放，普通滚轮及画布外快捷键保留。销毁时移除非被动监听，零尺寸/异常值不污染视图快照。
- 百分比输入沿现有动态上下界换算真实 scale，Enter/失焦应用、Esc 恢复；无效输入原样保留并解释，不能移动工具栏或清空画布。手动缩放后容器及滚动条尺寸变化保持实际比例，只有适应画布跟随容器；快照 zoom 继续保留相对 fit 语义。验证输入小数后发生 ResizeObserver 的实际结果，不能只断言值设置成功。
- 问题范围名称为“检查问题”，计数来自本次 errors/warnings，不是未选表或待生成任务。页面传入 checked 事实，零项仍可查看未检查/当前未发现问题的说明；不得暗示清空预检已通过。
- graph 的搜索框不随重画替换；IME composition 结束才搜索。百分比显示实际图形尺度，100% 是自然尺寸；适应画布按当前范围缩放，阅读当前表依赖切换完整路径并以 100% 居中，搜索结果支持同一定位动作。匹配数量可见，结果列表有限高度滚动。内部 `zoom` 保持相对 fit 的快照语义，不可直接作为显示百分比。完整路径包括下游及所有必需上游，字段标签使用实际成组 FK，不能凭字段名猜边。
- graph 的 `pathFocus` 是展示路径的起点，`focus` 是当前检查表；图内单击保持画布和路径标题稳定，不同时另标当前查看对象，明确读取路径才同步二者。两个值均保存在视图快照，旧快照缺 `pathFocus` 时回退到 `focus`；定位与重算不改变生成勾选，并保留宿主导航 veto。
- 图旁展示当前表完整结构上游及本表相关生成顺序；顶栏依赖检查覆盖所有勾选表。结果先呈现阻断/提醒摘要及对应问题，再展示可展开的来源明细和生成顺序；全局来源默认折叠，本表来源默认展开，重画保留展开状态。局部执行顺序不混入无关表，不把仅引用来源的祖先误作本次写入前置；未勾选表不能借用全局通过结果声称已检查。依赖弹窗的迟到响应不能替换后来打开的抽屉，修复问题后同步更新当前面板，阻断未解决时禁用生成入口。
- 关系图使用分层、同层排序与正交排线：允许仅为展示调整节点层级和位置，以减少跨层距离、交叉和折点；输入节点/边及其顺序、真实外键方向、生成范围和业务执行顺序保持不变。先保证不穿节点、端口可区分，再在有限候选中权衡交叉、共线、折点与长度。环/自引用和拥挤图保留独立安全通道；按图规模限制搜索预算，不能丢边，也不宣称全局最优或任何图都无交叉。固定四表、密集大图、环、平行外键、标签与勾选不改变几何位置均须回归。
- “检查问题”优先按服务端 `tables`/`edge_ids` 定位精确循环成员与内部边，不把被环阻塞的下游或不同环之间的桥当作循环。组合键问题优先读取结构化 `columns`，兼容旧 `column` 逗号拼接时比较完整列集合，不能按任一重叠列误标平行外键；真实标识符含逗号时不得拆分结构化数组。无法定位的全局问题保留明确说明，不给无关表添错误色。
- 问题节点和问题关系分别保留图例及非颜色说明：橙色表示本次生成检查涉及的表或引用，不表示已有数据损坏。节点正文及几何保持稳定，箭头静态表达依赖方向，不使用常驻流动暗示执行或数据传输。
- 数据库结构导入/导出位于数据库工具栏，配置保存/检查/摘要位于配置顶栏，行数位于当前表，规则参数位于当前列。导入结构 JSON 只浏览，不替换当前连接或可执行文档。
- `graph-clarity.css` 随主样式加载。节点内框表示生成/引用/其他状态，当前查看使用独立外圈并有图例。整库只强调当前表直接相连的边，不能把相邻节点之间的边误亮；完整相关链高亮仍用于依赖路径。仅修改视觉类，不重排、不修改 viewBox、`pathFocus` 或生成勾选；环与分叉须可终止。普通、当前关系、选中和问题共用线/箭头颜色与图例，问题色保留，键盘焦点线与箭头同色，无持续动画。
- 无生成表时，依赖检查展示中性选择引导，不发 check 请求；定位入口不得自动勾选。后端 `empty_plan` 校验与非空计划阻断仍保留。
- “导出关系图 JSON / 导入关系图 JSON”只对应表与外键关系浏览，保留 `sqlseed-schema-graph` 格式及既有文件兼容性，不暗示完整 schema 导入或数据库建表。

## AI 范围、审阅与保护

- AI 的当前表/勾选表/整库/指定表/指定列范围与生成勾选分离。`ai.js` 传完整 document 与 tableDrafts，展示业务说明、关联来源及服务端只读样例；相同 group_id 只能整组选择并经 model 原子应用。列范围仍保留整表与上游分析上下文，不能扩张允许修改列。初次设置加载、分析、保存和探测期间防止迟到响应覆盖编辑；关闭/epoch/schema 变化后不能应用。
- [js/workbench/ai.js](js/workbench/ai.js) 提供同主题 AI 服务摘要、范围选择与建议审阅；支持当前表、已勾选表、整库、指定表和指定列，明确披露发送结构而非连接/记录。建议默认不勾选，显示当前规则、建议规则和原因后才允许应用。
- AI 面板捕获 model identity / epoch / schema hash；离页、关闭、结构改变、配置改变及过期响应不能应用。保存、检测和分析期间禁用可改变请求含义的控件（包含已列出的模型快捷按钮），迟到结果不能覆写新输入。
- AI 指定字段搜索仅过滤显示，不改变 `allowed_targets` 的既有选择；计数区分已选总量、筛选内与筛选外。选择筛选结果只追加当前可修改字段，清空选择清除全部授权；受保护字段按表折叠说明，仅作上下文，不得加入授权。忙碌时禁用搜索和批量选择，范围变化清除旧建议，生成勾选不变。
- 模型分析只调用 `/api/workbench/ai`；微调后的候选使用已有 `/api/workbench/check` 确定性验证，不再次调用模型。请求/审阅共用模态生命周期，销毁 dropdown、abort 请求和定时器。缺插件、缺模型或连接失败时显示具体下一步，不以本地匹配伪装成 AI 结果；不能自动选择或加入生成表。
- `ai-adjustment.js` 复用规则编辑器，但只编辑待审阅建议的深拷贝；保存微调不改当前 model，也不写库。调整后整组取消勾选并清除已失效的关系说明/样例，必须重新勾选。含微调的所选补丁先合并到完整候选文档（未选表仅临时加入校验副本），检查通过后才原子应用；失败保留可编辑建议。无效输入、取消、关闭、epoch/schema 变化或迟到检查不能污染原建议、文档或生成选择。
- AI 入口使用 ai-eligibility.js 与服务端保护一致的显式规则判定；数据库分配、PK/FK、实际使用数据库默认值的列、计算列以及已有 derived/native 规则显示保护原因。
- AI DEFAULT 保护按当前实际生成模式判断；生成器主动提供值时可优化，真正省略使用 DEFAULT 时保持保护。PK/FK、计算列及已有派生/原生规则继续保护。追加失败只有完整精确计数才能创建剩余配置，扣除已提交行数，保留原快照与已完成表草稿，不自动提交；中断/未知计数/清空模式不能直接推导剩余量。
- 自定义映射/enrichment 涉及 DEFAULT 时，AI 助手先调用只读 eligibility 预检，并与 suggest 共用实际规则解析；响应只含生成模式，不含样例或父键。普通配置不增加请求；编辑、关闭或离页后的旧结果不得打开可分析界面。

## 设置与服务状态

- 设置页由 `pages/settings.js` 提供 AI 服务、插件与版本、默认配置、外观；不恢复旧 meta/heal 页面。“默认配置 / Defaults”是简短分类名，正文必须明确只影响新配置起点。外观和新建配置偏好仅存浏览器；AI 普通设置由 Web 的 `ai_settings.py` 持久化，密钥保持环境变量或进程内存且按服务绑定。环境接口由 `settings_environment.py` 只读汇总当前 Python 环境。
- 工作台 AI 助手仅展示服务/模型摘要与设置入口；范围、业务说明、分析和审阅继续留在助手。`ai-handoff.js` 只在内存保存明确往返的上下文，身份/epoch/schema/生命周期失效时拒绝恢复。设置检测草稿不保存，不以模型列表成功声称推理成功；保存/检测防重复，迟到响应不覆盖新页面。
- AI 普通设置字段为 backend/model/base_url；`SQLSEED_WEB_SETTINGS_PATH` 可覆盖。UI key 不入磁盘，不随跨 endpoint 切换继承，清除只在当前进程有效。配置表单不把同一进程中的设置称为浏览器私有。
- 保存状态与服务就绪状态分别呈现。无修改须说明原因，本地服务空 Key 不阻止保存；已有密钥提示按服务和 endpoint 匹配，等价地址/本地默认地址不应误判切换，路径改变不能沿用旧凭据提示。
- 环境页消费后端分类、必要性与安装/修复事实，是否显示网页操作由管理能力决定；自动管理与旧显式维护模式分别遵循后续契约。AI 助手保留 `availability_status`，区分未安装与加载异常。
- 安装指引来自后端针对服务解释器生成的 pip/uv 命令，缺工具明确说明；引擎设置跳转插件页复用指引，不另拼 pip 命令。Faker 仍为 Core 必需依赖，UI 标签为“随 sqlseed 安装”。

## 运行结果

- 运行记录里的 snapshot 固定；轮询网络错误不等于任务失败。running 表数量尚未收齐时显示统计中；中断记录必须显示提交数量不确定。

## 可选组件自动管理

- 默认受管启动由 `automatic_lifecycle` 表示；`enabled` 不等于旧维护模式，不得因安装能力可用而禁用 AI 设置或锁死导航。
- `plugin-management.js` 消费服务端能力，不自行推断可卸载关系。可选组件先请求操作计划，展示具体组件、解释器、依赖影响和重启要求，确认后只提交一次 execute；失败或未知响应不可自动重发。
- 组件安装/卸载/定向更新在组件行发起，具体计划经确认后仅提交一次；界面显示准备、处理组件、恢复服务的真实阶段。更新计划展示当前/目标版本与固定依赖，后端依赖阻断时保留具体原因，不退回隐式联动升级。短断连只自动重试读取状态，绝不重发 execute。任务终态后仍须完成能力与服务代次同步；同步失败保留只读重试。
- `update-check-control.js` 的“检查更新”只读取官方版本，不等于更新或兼容性承诺；是否可操作由管理能力决定。定向更新仅支持已有可选组件，不为 Core/Web/Faker 增加更新按钮，也不提供任意包名/源输入。
- `recover` 返回完整 management snapshot，`active_task` 是其任务字段；重试恢复不重复安装。`instance_id` 与 `service_generation` 变化后刷新环境和当前连接的表列表；只匹配既有 connId，禁止调用会回退其他数据库的启动恢复逻辑。未保存的 AI 草稿继续保留。
- `data-plugin-supervised-maintenance` 只使恢复期间首次打开的页面落在组件状态，不永久固定设置页；业务暂停由后端准入门禁处理。已打开的页面自动恢复，无需刷新浏览器或输入命令。
- 管理不可用时说明部署限制；管理员命令与解释器信息默认折叠。自动管理可用的缺失可选组件直接给安装按钮，Faker/Core/Web 的必需依赖保护仍来自后端能力。
- 卸载确认与缺组件状态使用具体功能影响提示；AI/引擎的受影响入口保留安装或修复路径。卸载后的可用性刷新不可因未保存设置而跳过，草稿与可用性分别更新。全局和列级引擎缺失须区分，不能静默改为其他引擎。DEFAULT 预检遇 `ai_unavailable` 时显示恢复入口，不能绕过预检进入分析。
- 未受管部署的缺包/异常安装指引收进管理员折叠区，命令原样作为文本复制，不执行。复制在途门禁直到实际结束才释放；环境刷新、切分类、编辑与离页使旧反馈失效。默认受管启动的安装卸载使用下述网页内流程。

## 显式维护模式兼容

- 只有服务端启动时注入的 `data-plugin-maintenance` 能切换维护 shell：隐藏业务导航与连接入口，固定设置页插件分类，不请求 AI 设置。业务隔离还必须由后端执行，不能依靠隐藏按钮。
- 维护状态来自发行包 metadata，`installed` 表示“已安装（待验证）”，不能因 `available:false` 误报导入异常。开始包变更后锁定后续操作，完成后正常重启验证。
- 旧维护模式任务轮询停止于离页、错误或终态；未知结果仍锁定变更动作，但保留只读完整刷新，以恢复服务重启后丢失的任务和新凭据。此兼容流程不再是默认启动的用户路径。

## DOM、键盘与浮层

- 不用原生 `<select>`：嵌入式 WebView 的系统弹窗曾错位。用 `createDropdown()`；genform 新建实例必须经过 `track()`，重渲染前 `destroy()`，避免 document 监听器泄漏。
- 下拉展开时浮层挂在当前 overlay（无弹窗则 body），以视口固定定位避开滚动体裁切，并按剩余空间上下展开。关闭后还原 DOM，移除滚动、窗口与焦点监听；Escape 先关浮层，不能同时丢弃编辑抽屉。测试查找展开选项应从唯一 `.dropdown-floating` 进入。
- `h()` 的 boolean attributes 传真正布尔值；原生 `setAttribute('disabled', false)` 仍会禁用。数组节点用 `append(...nodes)`，直接 `append(nodes)` 会变成文本。
- input 通用宽度规则必须排除 checkbox/radio，避免勾选框挤开标签。
- 数字输入使用真实 `input[type=number]`（CSS 隐藏浏览器原生微调箭头，保留 `↑/↓` 键盘步进与 `tabular-nums`）；使用 `guardNumberWheel()` 防止聚焦滚轮误改数值，使用 `createNumberControl()` 构建带 `+/-` 按钮的 `.wb-number-control` 步进器；均应检查 `validity.badInput` 并保留用户无效草稿原文。
- 危险按钮统一使用 `button(..., { danger: true })` / `.btn.danger`（`.config-delete-confirm` 复用同等表面与边框契约）；轻量文字操作使用 `.btn.text`；弹窗等宽成对操作使用 `modal(..., { equalActions: true })`、`createActionGroup()` 或 `pairedActions()`（`.wb-actions-equal`），保持单一显式退出入口。
- 列表/表格表头全选复选框使用 `createSelectAllController()`：支持无选 / 半选（`:indeterminate`）/ 全选三态联动，半选态点击先转为全选当前可见项、再次点击清空，并同步可见计数。
- 前端模块禁止使用 `export { ... } from '...'` 重导出语法（会破坏 `tests/frontend_helpers.cjs` 的导入剥离测试加载）；由 `js/workbench/ui.js` 通过 `import * as ...` 加包装函数向后兼容导出共享原语。
- 选择标记使用伪元素时保持其明确尺寸与块级盒；规则编辑器等局部样式不得用 inline-block 覆盖共享 grid 居中布局。浏览器应同时核验 checked、可见勾号与 NULL 百分比联动，不能仅凭配置回归判定视觉正常。
- 自绘 dropdown 遵循 select-only combobox/listbox：初始即提供语义名称、aria-expanded/controls/activedescendant，箭头探索不改值，Enter/Space/Tab 确认、Esc 取消；浮层不可被滚动区裁切。`active` 和 `aria-activedescendant` 表示正在浏览的选项，`selected` 和 `aria-selected` 始终表示已提交的值，勾号不可随悬浮或方向键提前改变。
- date-picker.js 使用 YYYY-MM-DD 文本、自绘日历、月份/年份跳转及网格键盘；无效文本保留并阻止应用。Tab/Escape 由最上层日历优先处理，关闭返回触发点，不误关父抽屉。

## 布局、滚动与动效

- `navigation.css` 保持品牌、四项导航和连接入口的稳定应用外壳；窄屏导航独立成行。当前页状态与键盘焦点分别表达，强制颜色模式也要同时可辨。
- `scrollbars.css` 统一根页面、面板和表格的滚动条；下拉列表保留原生滚动但隐藏滑块，长菜单在 listbox 外的同一底栏提供上下滚动按钮，边界方向变为禁用但不留空白顶部条；点击不提交选项、不抢焦点，短菜单没有额外提示。`trackScrollActivity()` 与 `[data-scrolling="true"]` / `.is-scrolling` 提供渐进式滑动滑块活跃加深（`prefers-reduced-motion: reduce` 下取消平滑过渡与活跃标记）；可键盘聚焦滚动区（`.wb-disclosure-card pre[tabindex="0"]`、`.wb-rules-scroll`、`.wb-preview-scroll`、`.run-table-scroll[tabindex="0"]`、`.wb-scroll-box[tabindex="0"]`、`.wb-scroll-region[tabindex="0"]`）提供内缩 `:focus-visible`（`outline-offset: -2px`），防止被容器裁切。强制颜色模式恢复原生滑块与系统高亮轮廓。通用模态与连接弹窗通过 `workbench/scroll-lock.js` 共同锁定背景；最后一个持有者关闭才恢复原滚动位置与原有锁状态。关闭返回焦点使用 `preventScroll`，数据表仍保留必要的横向滚动。
- `app.js` 只在不同已提交顶层页面间添加短暂淡入；初载、同页参数和连接重挂载不播放。不等待动画再执行 import/mount，保留 `routeVersion` 与模块清理，不给页面添加 transform 或持久动画层。
- 关系图“本次生成 / 整库 / 依赖路径 / 检查问题”只让装饰底板做 160ms 短滑动，业务范围与 `aria-pressed` 立即更新，不移动按钮或文字、不丢焦点。初载、恢复和尺寸变化直接定位，快速切换从当前位置转向；减少动态效果时禁用过渡，强制颜色模式用系统选中色。销毁时释放底板尺寸观察。
- 图内用户选择表或关系可播放一次 120ms 装饰轮廓淡出，最终状态立即显示。初载、恢复、悬停、重复选择不触发；新选择、重画、减少动态效果和销毁取消旧反馈。不得让箭头持续流动或移动节点/命中区来暗示执行。
- `segment-motion.js` 将相同装饰底板用于生成流程、连接数据库类型和依赖路径范围。流程保持按钮 DOM，在更新说明或语言时不重建焦点目标；底板使用 `--segment-track/selected/edge/shadow`，减少透明度和无模糊支持时有实色回退。`motion.css` 只对复选/单选标记、下拉面板和普通弹窗做短暂入场，不延迟关闭、请求、焦点恢复或滚动解锁，不叠加已有抽屉/提示动效。
- `disclosure.css` 统一正式页面与弹窗的圆头 Chevron，保留原生 details/summary、已有默认展开状态和整行点击范围；不为图标增加翻译字符串。JSON/代码折叠区使用共享 `.wb-disclosure-card` 与 `createDisclosureCard()`（`.run-snapshot` 复用相同外框契约），保证收起与展开均有连续 1px 外框、`[open] > summary` 顶部圆角衔接底部分割线，以及内部 `<pre tabindex="0">` 可键盘聚焦与独立滚动。
- 高度动画同时检测 `::details-content`、`interpolate-size`、离散过渡与 `interactivity: inert`。动画内容使用 flow-root 将子项 margin 纳入插值高度，避免开合边缘瞬跳；关闭期间内容立即 inert，展开完成后释放 overflow；缺任一能力时回退原生开合。减少动态效果时关闭新增过渡。
- 弹窗焦点循环包含首个有效 summary，排除隐藏区域和收起内容。CSS 动画的焦点、快速反转和裁切行为必须实测浏览器，Node DOM 回归不能代替。
- 根滚动容器使用稳定滚动条槽位；不支持时保留纵向滚动条空间，避免异步切页改变应用外壳位置。
- CHECK 折叠使用单层边界；展开标题仅上角圆角，长约束换行。运行列表的容器边界与卡片分层，结果文字与查看按钮使用独立布局容器。

## 验证与参考

- 页面变更用浏览器检查首次渲染、切页/刷新、下拉打开后重渲染、NULL 单位、硬约束锁定、derived 配置导入/重置/导出及相关预览。
- 回归从仓库根运行 `pytest plugins/sqlseed-web/tests/ -q` 和 `node --test plugins/sqlseed-web/tests/test_*.cjs`。
- [generator_parity.md](../../../../../docs/superpowers/plans/generator_parity.md) 与 [generator_ui_reference.md](../../../../../docs/superpowers/plans/generator_ui_reference.md) 仅供截图和历史能力差距查询，不是新 UI 检查基线；当前规范不要求照搬分类、空组占位或连接级 locale。
- 浏览器视觉/键盘、真实 LLM 与 PostgreSQL 验收分别记录；计划、历史通过数量和 Node DOM 回归不能证明本次实测完成。

## 历史 genform 回归

仅在维护 `genform.js` 时适用；保留数据库约束、配置往返和参数单位，不将旧面板布局、默认交互或能力裁剪作为当前工作台要求。

- 保持顺序：字段名/类型 → generator → 参数 → 预览/刷新 → NULL/唯一通用区 → 重置。重建时保存明确的 `paramsHolder` 引用，不按第一个 `.genform-section` 猜位置。
- 参数与预览共同使用 `buildCfg()`；UI NULL 百分比是 0–100，提交除以 100，`fromInferred()` 展示时乘以 100。勾选默认 5%，未勾选禁用输入。
- NOT NULL 禁止提交 null_ratio；数据库唯一列强制 unique，优先于通用区裁剪。显式自增主键整面板只读，依据 `ColumnInfo` 判断，不把所有 `skip` 都当成自增。
- 外键身份与引用来源由 schema `foreign_keys` 经 `foreignKeysOf` 传入，不按 generator 标签或 `_id` 名称判断。外键面板先于普通/派生配置显示引用列及预览；可空时允许 NULL 设置，保存为 `foreign_key_or_integer` 并保留采样策略和显式约束，不携带运行时父表值或普通生成器参数。空表自引用初始化不能承诺精确 NULL 比例。
- 外键的单列唯一性使用 schema `unique_columns`，复合主键成员不能仅因 `is_primary_key` 就各自设置 unique。
- `derive_from`/`expression` 必须在 `applyAiYaml`、`showColumnInPanel`、`fromInferred`、`buildCfg`、YAML 保存中保留；derived mode 与 generator 互斥，不能回落成 `string`。
- 派生列展示来源/表达式/预览；用户点“重置属性”才回到 `zeroConfig` 的普通生成器基线，不能以 AI 改写后的 inferred spec 当作原始基线。
- 旧普通生成器均保留 NULL 通用区；旧 `NO_UNIQUE_GENS` 隐藏 text/choice/weighted_choice/bytes 的普通唯一选项，`NO_PREVIEW_GENS` 隐藏 bytes 预览。新工作台不继承此裁剪：有限词表的 unique 根据候选容量和真实能力检查，数据库唯一约束始终保留。
- `schedulePreview()` 对 generator/params/NULL/unique 变化做 400ms 防抖，更新 `previewBox` 并检查 `isConnected`。choice/weighted_choice 缺必填参数时显示“待填写”，不发送注定失败的预览。
- 新参数同时维护 `PARAM_LABELS`、`NUMERIC_PARAMS`/`TEXTAREA_PARAMS` 等显式集合，不用名称正则猜控件类型。
- `HIDDEN_PARAMS` + `normalizeAliasParams()` 合并 pattern/regex 与 weighted_choice 的 choices/weighted_choices；加权值使用对象结构，不把自由文本直接作为对象列表处理。
- JSON generator 的 `schema` 使用 JSON 对象编辑器，不能用 `String(object)` 或按普通字符串提交；无效输入显示错误并保留最近有效配置，停止自动/手动列预览。
- 日期参数以精确日期为主，隐藏年份兼容字段；只有完全没有任何日期/年份边界时，`applyDateDefaults()` 才补默认范围，保留部分 AI 配置。
- date/datetime/time 控件保留“一整天”与时间输入联动、weekday 模式；weekdays 序列化为 `"all"`、`"workdays"` 或 `[0…6]`（Monday=0）。
- bytes 图像/目录两种模式要保留互斥参数清理：切换时删除另一模式参数，避免 core 的 folder 优先级覆盖用户新选择。
- 旧 `GEN_CATEGORIES` 的 `pending` 分类占位仅属历史行为；新工作台不显示空分类，不创建虚构 generator。

## 历史向导与 AI 页面回归

仅约束保留的 legacy 模块与原有 API 集成，不恢复正式产品导航。

- `treeSelection` 通过 `initialSelection` 与 `onChange` 往返保存，返回 Step 2 时不能重置用户或 AI 的表列选择。
- 向导配置按连接隔离；提交时深拷贝连接、表顺序、列配置和数量，所有后续请求使用同一快照。异步返回必须核对连接及页面版本。
- YAML 导出以完整配置对象调用 `/api/config/serialize`，不手拼 YAML；内部 `null_ratio` 始终为 0–1。导入的根级 associations/custom mappings 仅保留导出，向导需明确提示执行边界。
- browse 为每个连接独立读取表列表，选择后同时更新连接 ID、target、tables 和持久化记录；旧请求不能覆盖新选择。
- `applyAiYaml()` 替换当前列配置，只接受当前 schema 中存在的表/列，并同步树标注与当前属性面板；该动作不写库，写库由 Step 3“开始生成”触发。
- 读取 `/api/ai/config` 的有效配置做就绪检查：AI 已安装且本地 backend 或在线 key 可用；点击生成时再探测连接。不要把本地 backend 错拦在 API key 检查上。
- AI job 使用更长轮询预算（wizard 当前 900 次）；普通 fill 的 `pollJob` 默认 120 次、间隔 400ms，不能套给可能运行数分钟的 LLM 流程。
- 展示 `job.result.llm_calls`，允许 0；Step 3 填充遵循外键 topo-order。当前预览按选中表列表迭代，不要误称预览也已拓扑排序。

## 2026-09-27 交互收口补充

- 正式关系图新增 `plan` 范围作为新文档默认：只显示 selected 和已解析 referenced 表，边必须指向本次生成目标；引用表之间的结构边和未选下游留在整库/依赖路径，不递归追引用来源的祖先。浏览和搜索不改变生成选择。
- 引导“设定规则 / 预览样例 / 确认写入”分别进入字段规则、当前表或已选多表预览、生成计划窗口；返回规则不重置文档。无选择、无效输入或已知检查阻断时先定位对应问题，导航不绕过操作门禁。引导展开时隐藏顶部重复计划入口、突出单一推荐主操作，收起时恢复顶部入口；确认阶段仍打开计划，不直接写入。
- `tab-motion.js` 统一语义 tab 的短暂选择指示：新选中立即生效，动效不承担焦点或请求生命周期。减少动态效果时关闭，不动画箭头键的纯焦点移动；不得通过重新渲染打断键盘激活。
- 表级生成数量用同主题增减按钮和原生 number 输入共用校验，图内换表也重建对应处理器；无效输入不能被步进按钮静默修正。只读弹窗右上关闭是平面次要操作，仍保留悬停与焦点反馈。
- `generation-defaults.js` 的五项浏览器偏好为引擎、数据语言与地区、每表生成行数（1–1,000,000）、每表预览行数（1–100）、可空随机种子（0–4,294,967,295），只在新会话/显式新配置读取。预览行数只影响查看，固定 seed 写入新配置各表；不能承诺跨引擎、版本和已有数据变化仍生成相同结果。初始每表行数不是已编辑草稿，不能预先填满 tableDrafts 扩大 AI 候选范围；加载、导入或运行快照覆盖文档时恢复独立配置语义。数据语言不代表界面语言，默认 AI 模型复用现有服务设置。
- 配置批量操作只全选当前筛选结果；变化筛选或版本后清理旧选择。删除先给名称/目标/版本清单，逐份用 revision 校验；未知响应停止后续，不自动重发；取消/离页只停止尚未提交的删除。保留运行快照及数据库数据。
