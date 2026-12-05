# sqlseed_web 后端

继承 [包指南](../../AGENTS.md)；页面与交互见 [static/AGENTS.md](static/AGENTS.md)，测试入口见 [测试指南](../../tests/AGENTS.md)。正式工作台使用 `/api/workbench`；旧 `/api` 的兼容约束不要求保留历史页面导航。

## 模块与 API 边界

- [app.py](app.py) 保留公开 `create_app` 和 console `main` 入口；[_application.py](_application.py) 实现工厂、中间件及 lifespan，挂载旧 `/api`、`/api/workbench` 与 `/api/workbench/ai` router、`/static`、`/` 和 `/api/health`。Managed worker 直接使用工厂模块，避免经 console 启动入口反向依赖 supervisor。保留静态资源 `Cache-Control: no-cache`，本项目没有 asset hashing。
- [api.py](api.py)：原有 endpoints；[state.py](state.py)：进程内 `UIState` singleton、连接、AI 会话覆盖与 jobs。
- [workbench.py](workbench.py) 是正式工作台 HTTP 契约；[workbench_schema.py](workbench_schema.py) 提供成组外键、完整约束、结构 hash 与签名生成的参数目录；[workbench_runtime.py](workbench_runtime.py) 提供确定性检查、预览和服务端顺序执行；[workbench_store.py](workbench_store.py) 保存版本化草稿及固定运行快照。
- `/api/meta/*` 提供 generators/params、hooks、providers、AI 状态、locales、dialects；不要复制 core 计数。参数来自 `BaseProvider._gen_*` 签名，pluggy firstresult 标记读 `fn.sqlseed_spec`。
- `/api/connections` 管理连接，新连接弹窗复用该接口；连接下的 tables/schema/mapping/yaml-template、topo-order、preview/fill/rows/query 保留旧 API 兼容。正式工作台通过 `/api/workbench` 检查、预览和运行。
- `/api/config/parse` 通过临时文件调用 core `load_config()`，`finally` 删除文件；`serialize` 使用 safe YAML。解析成功不表示 generator 名称有效，未知名称仍可在生成/验证时失败。
- `config_to_dict()` 使用完整 Pydantic `model_dump`；新增配置字段时仍需核对前端往返，避免手工白名单漏字段。
- [messages.py](messages.py) 仅为显式构造的 `Message` 添加翻译描述：保留原字符串，增加 `<field>_key/<field>_params`；数组保留原值并添加对齐的 `<field>_i18n`。HTTP、流、受管 IPC 和持久化边界保持元数据，不扫描普通字符串猜译文，不把用户对象当翻译模板。原始诊断仍先脱敏；消息参数不得带密钥。共享字典位于 `static/i18n/backend-messages.json`，与前端 JSON 字典及 JS 注册入口一起随 wheel 分发。
- `_diagnostic_text.py` 是不依赖消息层的纯文本脱敏模块，供 messages 和 diagnostics 共用；`diagnostics.public_error()` 另保留 `Message` 与 `KeyError` 的结构化翻译元数据。不要重新引入两者的循环导入或先把结构化异常转成普通字符串。
- `/api/fs/browse` 列出服务器目录，默认隐藏非 DB 文件，始终跳过 dotfiles；浏览器 file input 不能提供服务器绝对路径。

## HTTP 准入与数据保护

- `_application.py` 的业务 API 拒绝跨 Origin、重复 Origin/Host 与 cross-site 请求；默认 loopback supervised worker 还验证 loopback Host，避免 DNS rebinding。外部 ASGI 部署的 Host/proxy 策略由其宿主负责，不能误称所有部署都自动只允许 loopback。
- 保留页面/静态资源的 `no-cache`、防嵌入响应头，以及管理接口的独立 Origin/token/loopback 检查；业务同源检查不能替代组件管理授权。请求校验和异常响应不得回显密钥或含凭据的连接地址。
- SQL 标识符用 `validate_table_name()` + `quote_identifier()`；`run_query()` 当前只接受单条 SELECT，修改查询接口时保留该边界。

## 连接身份与隔离

- 连接请求恰好提供 `db_path`/`url` 之一。每个连接持有长生命周期 `DataOrchestrator`；连接失败时清理已注册对象。
- 同目标多连接是有效用法。旧 API 的长生命周期 orchestrator 保留独立 provider/locale；正式工作台的 provider/locale 属于配置，并按完整配置构建执行实例，不能用旧连接默认值覆盖文档。`group_key`、`group_index`、`group_size` 仅做显示分组，不是跨连接锁。
- [sqlite_target.py](sqlite_target.py) 统一 SQLite 的分组、写入准入与配置身份，按 SQLAlchemy 传给 sqlite3 的实际 URI 参数识别文件、具名共享内存和私有内存。普通文件路径的既有配置 hash 保持不变；共享内存按名称、私有内存按 conn_id 隔离，不能把未启用 `uri` 的 `mode=memory` 当作内存库。Web 不支持自定义 SQLite VFS；实际 URI 带 `vfs` 时在连接注册、数据库打开前拒绝，不能忽略 `memdb` 等 VFS 导致同名不同库被合并。
- 实际连接与 Web 身份共用 core 的 `database._connection_url.connection_url()`；不要在 Web 单独通过 `make_url()` 解析 SQLite 路径。SQLAlchemy 2.0/2.1 的 database 解码行为不同：普通路径保留字面百分号和问号，显式 SQLite URI 的文件部分仅由 SQLite 解码一次；query 中的 `uri`、`mode`、`timeout` 等参数继续交给 dialect。身份回归必须同时核对实际打开的文件，不能只比较两个规范化字符串。
- SQLite URI 中解码后的 NUL、原始 TAB/CR/LF、无效 UTF-8 百分号编码也在注册前拒绝：SQLite 字符串截断与 Python URL 清理/替代解码不同，不能把异常编码折叠成另一目标。合法 UTF-8 与经过百分号编码的 TAB/CR/LF 文件名仍按真实路径识别。
- URI 文件路径须经平台路径转换；Windows 的 `/C:/...` 与普通 `C:\...` 指向同一文件。百分号只解码一次，文件名中的字面 `%41` 不能被误识别为 `A`；真实文件别名回归覆盖空格、百分号及编码盘符。
- 列表、打开和运行只接受当前 canonical `target_key`，不提供或接受旧身份 aliases。旧 URI hash 可能恰好属于另一个真实的 `file:` 前缀文件，不能仅凭当前连接写法推导旧 hash 并自动授权；没有可信身份版本的记录不得通过同 schema 或解析 target_label 猜库迁移。普通路径的旧 key 不变；身份发生变化的旧 URI 配置与运行仍保留可导出，由用户明确导入当前目标创建新配置，历史运行快照不改。历史记录未存原始连接或身份算法版本，旧错 hash 与真实字面 `file:` 路径 hash 的反向碰撞无法可靠区分，这是既有数据的限制，不自动推断或重绑。
- macOS 的 SQLite 文件身份通过 Darwin libc `realpath(3)` 获取实际拼写，兼容文件系统认可的大小写和 Unicode 别名；不能直接 lower 路径或只凭文字归一化合并不同文件。身份查询不得打开再关闭数据库文件，否则可能释放同进程 SQLite 的 POSIX 锁；原生调用固定 ctypes 签名并使用 Python 持有的 PATH_MAX buffer，失败不采用部分输出。缺失路径不创建文件，其他查验失败不猜测身份；已保存的非规范别名历史不自动重绑，沿用明确导入策略。
- Web locale 使用 Faker 风格（`zh_CN`/`en_US`）；`SUPPORTED_LOCALES` 与 `MimesisProvider.set_locale` 的映射保持一致。

## 后台任务与终态

- fills 在后台线程运行，通过 `state.connection_operation(conn_id, job_id=...)` 领取已预留的任务；交互请求不排队等待连接锁，忙碌立即返回 HTTP 409。不得让同一 orchestrator 并发 `fill_table()`。
- `create_job()` 原子预留连接；同一数据库目标只能有一个填充任务，其他数据库可并行。SQLite 规范路径、file URI 和共享内存身份；PostgreSQL 只规范 URL 中已知端点及有效参数，不宣称识别 DNS 别名、service 或代理后的物理身份。worker 初始化、启动或终态持久化失败也必须释放任务占用。
- job 终态通过 `complete_job()` 原子发布 result、错误、行数和完成时间；非空 `GenerationResult.errors` 必须发布 error，不能报告成功。后台入口持有 `UIState.job_completion()`，未知程序错误继续传播，但必须在 finally 发布失败并释放占用；工作台的快照读取、执行和终态保存中断也不能留下 running 或误报 done。
- 创建任务与关闭连接受同一状态锁协调；排队/执行中的任务阻止关闭（HTTP 409），已失效连接的 worker 必须进入 error 终态。HTTP polling 使用任务快照。
- `GenerationResult.count` 是写入行数；`Job.rows_inserted` 是 Web 层字段。旧 `/api` fill 进度来自行数差值轮询，是近似值，不是核心进度 callback；不能把这种进度方案用于正式工作台的精确提交结果。

## 工作台文档、schema 与持久化

- 文档经完整 `GeneratorConfig` 校验，未知 root/table 字段必须报错；目标仅由明确的连接注入，保存内容不带 `db_path`/`url` 或凭据。不能因为面板没有编辑器就丢弃高级配置。
- 保存校验 schema hash 和乐观 revision；开始运行时在 store 同一事务校验当前 revision 与快照，再保留不可变文档。检查和运行都重新读取真实结构及来源，不能相信前端的成功标记。
- 旧 `/api/connections/{id}/tables/{table}/schema` 的 `unique_columns`、`skippable` 和 `ColumnInfo` 驱动历史面板；FK 字段为 `column`/`ref_table`/`ref_column`，均是单数。新工作台必须使用独立完整 schema 契约，保留成组列映射和 namespace，不能沿用此简化形状。
- 结构图方向父→子；复合 FK 是同一条边的成组列映射。跨 namespace 或不存在的来源保留只读节点，不能把它们映射到同名默认 schema 表。
- 跨表循环问题由 `workbench_runtime.py` 的迭代强连通分量计算给出精确 `tables` 和 `edge_ids`：只包含真正成环的成员及同一环内边，不把被阻塞的下游或不同环之间的桥标为循环。SQLite 环内全部单列 FK 已有可用父键时可原子追加，预览/写入通过 workbench_cycles.py 冻结既有父键，环内新增记录不得互相引用；空来源、组合或重叠 FK、配置关联及 PostgreSQL 循环仍阻止。来源问题增加结构化 `columns` 时保留既有 `column` 与 sources evidence 契约；组合键必须按完整列组匹配，不能拆成单列或误拆含逗号的列名。
- SQLite rowid 分配优先使用 core 的 `ColumnInfo.is_rowid_alias` 事实，仅旧 metadata 缺失时使用兼容查询。部分索引不得进入无条件 `unique_constraints`；其条件保留在 `conditional_indexes` 并参与 schema hash，谓词变化会使旧检查失效。
- 空父表在所选生成计划内是合法依赖。预览不能虚构尚未生成的父键，但仍须验证独立字段的生成器参数和表达式。
- 未选父表存在有效引用键时可以只读引用；未选且缺少必需来源时才阻止对应生成。依赖检查返回来源是否可用、数量与范围事实，不向浏览器暴露实际父键列表。追加写入的自增 ID 由数据库分配，不能为改善预览展示而重置序列。
- Store 使用 WAL、短事务、独立连接；`get_store()` 按路径缓存，只有首次初始化恢复遗留任务为 `interrupted`，不得在每次轮询时打断活跃任务。中断记录 `row_counts_exact=False`。
- 配置删除只删除可变草稿，不删除已提交运行快照、任务和业务记录；重命名/复制/删除均按 revision 检查。

## 执行与事务边界

- 工作台的保存、检查和执行不依赖 AI；AI 仅在用户请求时分析并产出待审阅建议，用户选中应用后进入同一份配置，仍由确定性检查验证。执行保持 `fill_table(skip_ai=True)`，不能在写入过程中隐式更改已经确认的规则。SQLite 清空使用明确执行策略和单事务，不能通过 core 配置 clear_before 隐式开启；PostgreSQL 清空、任意服务器 Python transform、跨表通用循环等未接入能力必须明确阻止，不可忽略。
- Worker 持有连接操作锁并逐表执行，失败后其余表 `not_run`。已提交数量来自 `GenerationResult.count`，不能用总行数差冒充精确值。记录异常文本先脱敏，避免 SQLAlchemy 参数和连接密码落盘。
- `workbench_execution.py` 负责只读清空规划。POST execution-plan 使用保存的 draft/revision/schema/config 绑定，返回实际表/行数、删除顺序、能力和 plan_hash。POST runs 固定 execution/plan_hash；append 为兼容默认，replace_selected 必须重新验证确认计划。
- SQLite replace 与已验证的已有来源循环追加使用 SQLAlchemyAdapter.transaction()，父键读取、清空、自引用更新和批次写入共用连接；不关闭 FK、不自动 CASCADE、不在事务提交前报告已提交。失败回滚原行与序列，运行结果明确 rolled_back。PostgreSQL replace、清空跨表循环、范围外引用、清空触发器和未覆盖自引用等通过服务端能力检查阻止。已有来源循环的 atomic_append 为不可变运行快照事实，与执行计划的 atomic 保持一致；普通无环追加仍保留原来的逐批提交语义。
- `ExistingSourceOrchestrator` 是内部 Web 会话，预览与执行统一通过 `for_config()` 构造；工厂在连接与 metadata 缓存初始化前组合专用 `RelationResolver`，保留同一 adapter、shared pool 与配置关联。冻结池仍在原有检查/写入事务内读取，只替换已接受的单列循环 FK 来源；普通 FK 与关联继续由 Core 解析。不得通过重写整段 `_resolve_specs` 改动规则解析顺序或关键字契约；直接构造后调用 `pin_cycle_sources()` 必须明确报错，不得静默失去冻结策略。
- AI DEFAULT 保护按当前实际生成模式判断；生成器主动提供值时可优化，真正省略使用 DEFAULT 时保持保护。PK/FK、计算列及已有派生/原生规则继续保护。追加失败只有完整精确计数才能创建剩余配置，扣除已提交行数，保留原快照与已完成表草稿，不自动提交；中断/未知计数/清空模式不能直接推导剩余量。

## 支付补录任务

- `payment_scenario.py` 识别已注册 SQLite 文件和订单/流水结构，提供有界订单读取及规则来源。`payment_execution.py` 管理业务预检、目标占用、正式任务和提交时对账。`payment_reconcile.sql` 是 Web wheel 的运行时资源。通用配置规划和支付审批各有明确入口。
- 在 workspace 保存支付审批的精确订单范围、数据/规则身份和草稿修订。确认使用服务端审批 ID。受理短窗口按审批 ID 串行，业务事务仍复用连接及同目标写入占用。接受后同一 ID 直接读取持久 run。原始提交凭据不可覆盖；后续只读复核单独返回当前结果。进程中断且提交未知时只能提示核验。
- 浏览器中的整数订单键用十进制字符串传递，原始导出配置由后端保留精确的 Core 整数表示。线上代码仅使用包内 SQL/规则文本与 Core Python API。示例夹具和故障注入位于测试进程。
- 支付配置只读打开、复制为空范围草稿、资格复核和提交是独立操作。更改或失效目标时只能使用该连接的新审批。旧通用配置仍遵循原有身份和哈希约定。

## 只读当前数据

- `workbench_data.py` 提供有界 GET 分页（limit 1–100、offset 非负）和运行目标的已注册连接匹配。读取先领取 connection_operation；run_id 存在时检查 target_key 与运行表范围，不能借活动连接读取另一目标。匹配连接列表不连接或反射数据库。
- 当前数据使用实际目录白名单、标识符引用、参数化分页和完整主键排序；空表保留列信息。BLOB、Decimal、超出 JavaScript 安全范围的整数及非有限浮点数保留可读值，driver 异常脱敏。接口不记录本次新增主键，也不提供写操作。

## 可选 AI 与候选审阅

- `sqlseed_ai` 必须在函数内 lazy import；metadata/config 缺失 AI 时返回 `available: false`，heal endpoints 用 HTTP 503。
- [workbench_ai.py](workbench_ai.py) 是正式工作台可选 AI 接口：配置与检测复用 env + 会话设置，分析复用 `AIConfig` / `SchemaAnalyzer`，返回待审阅补丁，不运行自动修复或填充。
- `/ai/suggest` 保留 JSON 响应兼容，`Accept: application/x-ndjson` 使用 [workbench_ai_stream.py](workbench_ai_stream.py) 发布实际 context/model/validation/preview 阶段与唯一终态。单次请求固定 AIConfig 快照；同连接 AI 门禁直到 worker 真正退出才释放，取消或 180 秒等待预算不等于硬中断 SDK 网络调用。ASGI 2.3 与 2.4 的断开监听不得竞争同一个 receive。
- AI 候选样例经实例级 DataStream 尝试预算和合作式取消检查，不全局修改重试常量。保留结构化 validation issues（表、列、生成器、约束），禁止暴露已有记录、密钥或原始 SDK 错误；catalog 必须解释 pattern 的正则语义及当前 provider 的 phone/template 差异。
- AI 范围支持整库、指定表多选、指定列多选及当前/勾选表快捷项，独立于生成范围。`allowed_targets` 限定修改列；上下文保留所在整表及必要上游结构、约束、生成器目录、全局引擎/语言和用户业务说明，不包含连接地址、凭据、row_count、运行时父键或已有记录。全部 `table_drafts` 参与保护和候选校验，不能因表未勾选丢失高级规则。schema/业务说明始终视作数据。
- 建议经过范围、表列、generator 目录、参数及 `ColumnConfig` 校验。新关系仅由 [workbench_ai_relations.py](workbench_ai_relations.py) 编译 copy/concat/product/date_offset 模板，验证类型、NULL、来源可用性及新旧 core DAG；保留 PK/FK/实际使用数据库默认值的列/计算列和已有 derived/native 规则，拒绝模型原始表达式、原生方法或文件路径。整份候选配置只读校验，相关补丁带 group_id 并原子审阅/应用；样例检查不宣称证明任意 SQL CHECK。分析前后复核 schema hash，网络期间释放连接操作锁。
- 前端手动微调建议仍走确定性 `/api/workbench/check`：校验合并后的完整候选文档，不新增模型调用，也不绕过 schema、字段保护或执行检查。为校验未勾选表而加入的候选副本不能改变真实生成范围；检查通过后仍需由用户选中的补丁原子应用，失败不得写入当前配置或数据库。
- 新旧 AI 配置响应均不能回传 API key，只给是否配置的标记；修改设置时空密钥保留已有会话密钥，旧接口显式空请求仍重置会话覆盖。密钥不得保存进工作台文档或运行记录。
- 自定义映射/enrichment 涉及 DEFAULT 时，AI 助手先调用只读 eligibility 预检，并与 suggest 共用实际规则解析；响应只含生成模式，不含样例或父键。普通配置不增加请求；编辑、关闭或离页后的旧结果不得打开可分析界面。
- AI 连接目标保持与 core 一致：含 `://` 的目标按 URL 传递，包括 `sqlite+pysqlite://`；不能用固定 dialect 前缀当文件路径判据。

## AI 设置与环境状态

- `ai_settings.py` 持久化普通 AI 设置；`settings_environment.py` 只读汇总当前解释器的环境。页面 handoff、检测草稿与迟到响应规则见前端指南。
- AI 普通设置字段为 backend/model/base_url；`SQLSEED_WEB_SETTINGS_PATH` 可覆盖。UI key 不入磁盘，不随跨 endpoint 切换继承，清除只在当前进程有效。配置表单不把同一进程中的设置称为浏览器私有。
- 环境条目保留 `packages`/`providers`，补充 `category`、`requirement`、`dependency_ids`、`description`、`install_command` 和 `guidance`。这些是当前产品展示范围内的关系，不是全量 Python 依赖图；版本与 Python 信息继续动态读取。Base 属于内置，Faker 是 Core 必需依赖，Mimesis 可选。
- AI 配置读取、保存和检测返回 `availability_status`（`available`/`not_installed`/`import_error`），保留原 `available`。Web 可选能力要求发行包存在且模块可导入；卸载后缓存模块或 spawn 继承的 editable 源码路径不能让缺包显示可用。已安装加载失败引导修复，不误报未安装，异常文本不回显。
- AI 可用性还需无调用检查当前 Web 所需的 AIConfig 字段、call_llm(stage=...) 与共享 runtime 工厂；旧包可导入不等于接口兼容。Web ai extra 和受管安装目标要求 `sqlseed-ai>=0.2.4.dev0`，不可回退安装缺少工作台接口的 0.2.3。维护进程只读取 metadata，不导入正在变更的包。
- 缺失/异常 AI 仍返回脱敏 `effective` 普通设置，但禁止检测、保存、eligibility 和 suggest；错误带 `component_id=ai`、`recovery_action=install/repair`。`/api/meta/providers` 保留 available 数组并增加 statuses 事实对象。选中缺失 Mimesis 的配置允许保存，check/preview/执行复核返回 `provider_not_installed` 或 `provider_import_error`，不能静默换引擎。
- `settings_updates.py` 只在显式请求时查询固定组件的 PyPI Simple JSON API，稳定版本用 packaging.version 比较；版本查询自身不升级，不接收任意包或源，不把环境路径/AI 信息发往 PyPI。实际更新须另走组件计划与确认。失败有界、脱敏且可重试；更新提示不能当作兼容性承诺。
- 只读版本查询包含 DNS 与响应头的总等待预算；每个固定组件最多一个实际网络任务。观察者较短的等待预算不能废弃仍在自身预算内的共享任务；超时任务实际退出前继续占槽，迟到结果不得写缓存，完成异常必须释放其自身槽位而不能删除后来的任务。

## 历史 AI API 兼容

- `/heal/validate`、`/heal/repair`、`/heal/auto` 分别委托 Layer 2、3、5；保持修复算法在 AI 包，不搬入 Web。
- auto-heal 复用 `sqlseed_ai.runtime` 的 `build_ai_config()`、`build_llm_client()`、`build_heal_orchestrator()`；不导入 CLI 私有工厂。共享服务使用普通 Python 异常，CLI/Web 入口各自转换错误，修改签名时一并检查调用者与资源释放。
- 有效 AI 配置从 env 合并会话 override，再由单次 auto-heal 请求覆盖；空 override 值回退到 env。metadata 与 `/api/ai/config` 的状态应一致。
- `/api/ai/test-connection` 探测 `resolve_base_url().rstrip('/') + '/models'`；本地 Ollama/LM Studio 只要求服务可达，不要求用户填写 API key。
- `AI_BACKENDS` 给出基础展示顺序，heal 页面会把有效 backend 提到首位；两个地方共同决定用户看到的顺序。
- auto-heal 产出 YAML，不执行数据填充；`_CountingLLMClient` 记录真实 LLM 调用次数，确定性流程可能为 0，不能把“完成”描述成必然调用过 LLM。

## 可选组件自动管理

- `supervisor.py` 在默认启动时持有监听 socket 与管理状态，`managed_worker.py` 分别启动业务/维护 worker，`worker_control.py` 以有界匿名 IPC 传递控制与临时会话。保留原 NDJSON，不代理 HTTP。旧 `--manage-plugins` 仅兼容入口；普通网页无需命令切换或手动重启。
- Worker 就绪与恢复准入确认是两个步骤。`resume` 确认丢失时可能已有业务请求，必须保留该进程与控制通道，确认自然排空退出后才启动维护 worker；不得覆盖引用或强杀可能已恢复准入的进程。启动失败保留固定阶段、错误码、耗时与退出码，任务输出和 `recovery_error` 不带原始异常/凭据；`/recover` 仅恢复服务和原会话，不重复安装器。启动期限仍为有界的 20 秒，不用扩大期限代替退出/超时诊断。
- 维护 worker 业务 `/api/` 一律拒绝，仅保留 health、environment 与 `/api/settings/plugins/*`；HTML 固定标识用于首次导航，API 门禁不能依赖前端，受管维护标识不得永久锁定恢复后的导航。
- `plugin_environment.py` 只接受当前解释器与可写独立 virtualenv，解析真实 distribution metadata/Requires-Dist；不使用 import 缓存判断新安装状态。系统/只读/共享系统包/环境外 metadata 不可管理，但保留普通 Web。
- `plugin_management.py` 白名单仅 ai/cli/mcp/mimesis。管理请求检查 loopback client/Host；POST 必须同 Origin 及 token。计划绑定五分钟内 metadata 快照，一次领取。新计划可在同一受锁解释器且权限仍满足时重新绑定合法安装器；计划到执行及更新下载后的环境变化仍须拒绝，不能将短时安装器探测结果固定为进程生命周期身份。Core/Web/Faker/Base 不接受操作，不自动卸载依赖。`supervised_plugins.py` 仅在新业务就绪后发布任务终态，恢复失败保留页面与只恢复服务的重试入口。
- `plugin_updates.py` 仅对已安装的白名单可选组件准备定向更新，拒绝降级和联动变更其他包。候选 wheel 须匹配解释器 tags、Requires-Python 与 AI 最低兼容版本；固定 PyPI 索引和 `files.pythonhosted.org/packages/` 下载地址，不接受重定向、任意源或本地文件输入。校验 wheel SHA-256 及索引声明的 sidecar metadata 哈希，再将包内 metadata 与计划保存的哈希比较；下载内容和元数据均有大小上限。
- 更新前按完整环境检查正向、反向及显式 extras 依赖；缺失、不满足或不可验证的直接 URL 依赖阻止更新，提示使用原环境工具协调处理，不能自动补装依赖。执行前、下载后复核 metadata 快照；安装使用当前解释器、已校验本地 wheel、`--no-deps --no-index` 与冻结其他包的约束。完成后核对目标版本、包集合及其他包 metadata 不变；失败不宣称自动回滚已安装包。
- 索引/metadata 计划和 wheel 下载使用有界等待及单槽网络任务。等待超时不代表底层读线程已经结束；该线程退出前不能释放槽位，迟到结果不得创建计划、写临时文件或启动安装。网络失败统一脱敏为可恢复错误，不能扩大 supervisor IPC 等待掩盖无界网络工作。
- 默认 supervisor 持有独占环境锁；POSIX 子进程保留同一 flock 描述符，Windows 复制同一内核文件对象，父 IPC 断开后关闭准入、自然排空工作再退出。外部正常 app 持共享锁，旧维护 app 持独占锁。锁不是外部 pip/Python 进程的强制协调器，不能声称阻止旧版本或任意外部进程。
- `runtime_lifecycle.py` 对所有非管理 HTTP 和真实后台线程计数；原子空闲检查失败返回 409，不强杀生成/AI 线程。`runtime_session.py` 只经内存和 IPC 保存原连接身份、凭据、provider/locale 与完整 AI 覆盖；成功后清除原始快照。内存 SQLite 阻止操作，部分恢复失败单独报告且不创建缺失数据库。
- `plugin_process.py` 使用受控 argv、固定环境、冻结版本 constraints、wheel-only、超时与有界脱敏输出；不得引入任意命令、路径、package spec 或 pip 私有 API。测试真实 pip/uv 只能操作临时 virtualenv 与离线测试 wheel，不得修改当前用户环境。
- 安装器已确认退出后，临时文件清理失败也必须发布明确失败终态，保留安装返回码和实际环境变化；不得自动重装。此类文件清理失败与 `InstallerCleanupPending` 不同：后者仍持有进程资源及环境锁，不能提前恢复业务或允许第二次安装。
- Windows、macOS/Linux 的受管独立环境支持组件包变更。Windows 环境锁使用不共享删除的文件句柄，经 spawn 复制同一文件对象；安装器先加入禁止脱离的 Job Object，确认所有后代退出后才释放锁并恢复业务。不确定的清理失败必须保留维护状态及锁；重试恢复不重复安装。Windows 业务 worker 使用 SelectorEventLoop 接管继承监听 socket。手动命令仍提示激活并核对 Web 的 Python 环境；CMD 不显示含 `%`/`!` 的路径。

## 验证

从仓库根运行 `pytest plugins/sqlseed-web/tests/ -q`；模块导航与隔离规则见 [测试指南](../../tests/AGENTS.md)。并发、schema 约束和配置往返使用真实 SQLite；外部 HTTP/模型边界可替换。修改身份与管理生命周期时保留失败释放、错误脱敏和重启恢复回归。
