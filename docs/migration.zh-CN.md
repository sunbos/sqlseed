# 升级到五包工作台

五包布局始于 0.2.4，将原来组合安装的 Core/CLI/MCP 拆分为独立 package。本文面向 0.2.7；从 0.2.3、0.2.4、0.2.5 或 0.2.6 升级时应使用匹配的版本集合。[安装指南](guide.md#installation)提供 0.2.7 版本与源码的安装方式。发布状态以 [发布记录](https://github.com/sunbos/sqlseed/releases) 为准；尚未发布的候选版本使用源码安装。

## 成套安装

新建虚拟环境，将 0.2.7 五包一起安装：

```bash
python -m venv .venv
# 使用当前 shell 对应的命令激活虚拟环境。
python -m pip install "sqlseed==0.2.7" "sqlseed-cli==0.2.7" "sqlseed-ai[mcp]==0.2.7" "mcp-server-sqlseed==0.2.7" "sqlseed-web==0.2.7"
python -m pip check
```

使用下载的安装包时，将同一 release 或 CI 构建的五个 wheel 一起安装：`python -m pip install /path/to/release-wheels/*.whl`。从源码安装时，在同一次依赖解析中提供 Core 和本地插件：

```bash
python -m pip install -e . -e ./plugins/sqlseed-cli -e './plugins/sqlseed-ai[mcp]' -e ./plugins/mcp-server-sqlseed -e ./plugins/sqlseed-web
python -m pip check
```

0.2.4 插件的 metadata 要求 Core `>=0.2.4.dev0,<0.3`，CLI/AI 兄弟包依赖也限制在相同版本系列。Core 0.2.3 缺少新插件使用的接口。上界避免自动选择尚未经兼容审查的新 minor 版本，但不保证区间内任意开发快照都能混用；仍应成套安装。

0.2.7 插件沿用 0.2.5 为共享连接解析和诊断脱敏引入的 Core 依赖范围 `>=0.2.5.dev0,<0.3`。Core 0.2.4 缺少这些接口，不要关闭依赖检查来与当前插件混装。该范围包含 Core 0.2.5、0.2.6、0.2.7 及兼容的源码候选，但不保证不同提交的候选包能混用；源码开发按[开发环境安装说明](https://github.com/sunbos/sqlseed/blob/main/CONTRIBUTING.md#setup)，同次解析本地 Core 与所需插件。

当前 CLI、规则型 MCP 和 Web 候选包需要支持 SQLite 精确父键的 `sqlseed>=0.2.8.dev26,<0.3`。候选 CLI 的配置填充会传入 `on_table_plan`，MCP 的填充会传入 `foreign_key_targets`。Core 0.2.7 缺少这两个参数。使用此类配置前，请同时安装匹配的 Core 和接口包。

保留旧环境使用的 Core extras。普通五包 wheel 不会自动安装 PostgreSQL 驱动或 Mimesis；从源码安装且两者都需要时，将上面的 `-e .` 改成 `-e '.[postgres,mimesis]'`。安装 wheel 时，在同一次命令中为准确的 Core wheel 路径追加 `[postgres,mimesis]`。新环境缺少 PostgreSQL 驱动时无法连接 PostgreSQL。Core 在缺少 Mimesis 时保留既有 provider 回退行为；Web 工作台则保留所选引擎，在组件可用前阻止预览与生成。重新打开使用 Mimesis 的配置前，请检查 [Web 组件说明](web-workbench.md)。

使用开发构建时，CI run 的 `headSha` 标识其源码。PR artifact 名称可能使用 GitHub 的临时合并提交，因此需要同时核对 run 与 artifact。升级验证完成前保留原环境和原安装包。

## 调整入口

| 原有用法 | 新入口 |
| --- | --- |
| Python `from sqlseed import fill, connect, preview` | 仍属于 Core，保留既有 public API |
| 安装 Core 后直接使用 `sqlseed` 命令 | 安装 `sqlseed-cli`；也可用 `sqlseed[cli]` convenience extra |
| 导入 `sqlseed.cli` | 改用 CLI package 提供的命令入口；旧 Core 模块已删除 |
| Core MCP 同时提供 AI 工具 | 单独运行 `sqlseed-ai[mcp]` 提供的 `mcp-server-sqlseed-ai` |
| 浏览器工作流程 | 运行 `sqlseed-web`，打开 `http://127.0.0.1:8630` |

`mcp-server-sqlseed` 现提供离线规则生成 `sqlseed_generate_yaml(db_path, table_name)` 和执行工具 `sqlseed_execute_fill`。旧 `sqlseed_generate_yaml` 的 AI 参数、schema inspection 工具和 schema resource 已删除，需要更新 MCP 客户端的工具选择和保存的调用。

AI server 提供 `sqlseed_ai_generate_yaml`、`sqlseed_gemma4_analyze`、`sqlseed_gemma4_agent_fill`、`sqlseed_list_gemma_models`。需要单独配置 backend；MCP server 启动成功不代表真实模型可达，接入自动流程前先验证一个小请求。

自 0.2.5 起，两个 Core MCP 工具显式使用 Faker 和 `en_US`，与生成的模板一致；
不再沿用 Core 的可选 Mimesis 默认值，也不会因缺少 Mimesis 回退到 Base。
升级前复核保存的样例预期和引擎专用列规则；YAML 顶层的 provider/locale
仍不会改变此服务器的引擎或语言地区。

## 验证旧配置与数据

先用新的测试数据库或可丢弃的副本。除 `GenerationResult.errors` 和 `count` 外，还应检查实际存储值。Core 普通分批模式下，后续失败可能保留先前已提交批次，不能仅凭函数正常返回判断全部成功。详见[支持与维护约定](maintainable-release.md)。

从 SQLite 原有无类型绑定写入路径迁移时，重点复核 JSON 与日期时间字段。JSON generator 返回序列化 JSON 文本，写入 JSON 列后应保留 object/array/scalar 语义；普通 TEXT 列仍按文本处理。日期时间列使用明确的 ISO 值或对应 Python date/time 对象；非法值会报告错误，不静默修复。

JSON 字符串值应提供 `"hello"` 这样的序列化文档，包含 JSON 引号；裸字符串 `hello` 不是合法 JSON。序列化的 `null` 表示 JSON null，SQLAlchemy 显式 `null()` 保留 SQL NULL 语义，也支持 Python 原生对象。SQLite 原样保留合法 JSON 文本，避免格式变化破坏按文本比较的外键；内部 JSON 采样和 lookup 同样保留序列化文档约定。日期时间绑定遵循数据库列类型，SQLite 日期时间列经 SQLAlchemy 写入时不保留时区偏移；需要精确保留原始时间戳文本时使用 TEXT 列。

自引用表带复合主键或 UNIQUE 时，用实际外键和唯一性查询核对结果。不需要父引用时保留显式全 NULL 规则。可空根节点是合法结果，并不保证每行都分配父节点。

Web 是没有多用户认证的本地工作台。PostgreSQL 支持有明确边界，包括当前不支持的复合/跨 schema 外键生成。迁移复杂结构或向其他用户开放服务前，先核对支持约定。

## 合并与发布

公开文档仅在 main 的全部 CI 任务成功后部署，并构建同一提交。部署失败时重跑对应 main CI run；独立 Pages workflow 不再保留可绕过这些检查的 push/manual 触发入口。

PyPI 发布仍是独立操作，要求版本 tag 和五包版本一致。PR 已合并、文档站已更新，都不表示已发布新的 Python 包。
