# mcp-server-sqlseed

[English](https://github.com/sunbos/sqlseed/blob/main/plugins/mcp-server-sqlseed/README.md) |
**[中文](https://github.com/sunbos/sqlseed/blob/main/plugins/mcp-server-sqlseed/README.zh-CN.md)**

为 [sqlseed](https://sunbos.github.io/sqlseed/zh-CN/) 提供
[Model Context Protocol (MCP)](https://modelcontextprotocol.io/) 工具：从数据库结构推导
YAML 配置，再生成测试数据。两个工具均使用离线 Core 规则，无需 LLM。

## 安装

本文安装说明对应 0.2.7 版本；发布状态以 [Releases](https://github.com/sunbos/sqlseed/releases) 为准。测试尚未发布的候选版本时，使用下方的源码安装方式。请先创建并激活 Python 3.10+ 虚拟环境：

```bash
python -m pip install "mcp-server-sqlseed==0.2.7"
```

Core 0.2.4 及更早版本缺少本版本使用的共享诊断接口。
开发源码时，从仓库根一次安装本地 Core 与 MCP：

```bash
python -m pip install -e . -e ./plugins/mcp-server-sqlseed
```

## MCP 客户端配置

在 Claude Desktop、Cursor 等客户端中，使用安装该包的环境提供的可执行文件：

```json
{
  "mcpServers": {
    "sqlseed": {
      "command": "mcp-server-sqlseed"
    }
  }
}
```

客户端没有继承该环境的 PATH 时，使用可执行文件的绝对路径。
服务器通过 stdio 运行，也支持 `python -m mcp_server_sqlseed`。

## MCP Tools

| Tool | 输入与结果 |
| --- | --- |
| `sqlseed_generate_yaml` | 接收 `db_path` 与 `table_name`，返回规则驱动的 YAML 字符串 |
| `sqlseed_execute_fill` | 接收 `db_path`、`table_name`、`count=1000`、可选 `yaml_config` 和 `enrich=False`，返回表名、已提交数量、耗时与错误 |

`db_path` 接受已存在的 SQLite `.db`、`.sqlite`、`.sqlite3` 文件或数据库 URL。
使用 PostgreSQL 时需在同一环境安装 Core 的 `postgres` extra。目标表必须已存在。
列映射由 Core 规则确定，两个工具都不会向模型发送请求。两者均使用 Core 必需依赖
Faker 和 `en_US` locale，与生成的模板一致；无需安装 Mimesis。

提供 `yaml_config` 时，其内容必须为 YAML mapping，并包含所请求的表。
空文档、未知目标表或不包含目标表的配置会在生成前失败；UTF-8 编码后上限为 256 KiB。
工具参数决定数据库、表、生成行数和 enrich；YAML 仅提供匹配表的列规则、seed 与
`clear_before`。当前源码候选还支持 `foreign_key_targets`，按列出的复合父键顺序向 SQLite 逐组追加一行。
工具的 `count` 须等于键组数。YAML 顶层的 `provider` 和 `locale`
不会改变此服务器使用的引擎或语言地区。

支持非循环的共享 YAML 别名。所提供文档中任何位置的循环别名都会在清表或写入前
返回 `error`，包括启用 `clear_before` 的情况。此校验并不早于数据库连接的建立。
此校验由 MCP 输入边界独立执行，不依赖 Core 的私有配置加载函数。

## 使用示例与失败结果

配置客户端后，可以请求为现有数据库中的表准备规则。例如：

> “为 `app.db` 的 `users` 表生成 YAML 配置，供我审阅。”

通常按以下步骤操作：

1. 调用 `sqlseed_generate_yaml`，得到规则驱动的 YAML。
2. 审阅列规则、目标数据库与期望行数。
3. 明确执行后调用 `sqlseed_execute_fill`，检查 `errors` 和实际已提交的 `count`。

后续批次失败时，之前已提交的批次可能保留。YAML 工具对已处理的错误返回
`# Error: ...`，fill 工具对已处理的请求错误返回 `error` 字段。
MCP 传输成功不等于配置或填充成功，需要检查返回内容。

## 独立 AI MCP 服务器

本包仅提供上述两个工具，不提供 schema resource 或独立 schema-inspection 工具。
LLM 分析属于另一个 AI MCP 进程，安装 AI extra 后启动：

```bash
python -m pip install "sqlseed-ai[mcp]==0.2.7"
mcp-server-sqlseed-ai
```

开发源码时使用 `python -m pip install -e . -e ./plugins/sqlseed-cli -e "./plugins/sqlseed-ai[mcp]"`。
AI YAML 工具名为 `sqlseed_ai_generate_yaml`，命令入口为 `mcp-server-sqlseed-ai`；
另有 `sqlseed_gemma4_analyze`、`sqlseed_gemma4_agent_fill` 和 `sqlseed_list_gemma_models`。
需要两组工具时，客户端分别配置两个服务器，并为 AI 进程提供后端设置。
安装 AI 包不会向规则型服务器注入工具，旧 `mcp-server-sqlseed[ai]` extra 不适用于当前布局。

## 依赖

当前源码候选需要支持精确父键的 Core。已发布的 0.2.7 包使用 `sqlseed>=0.2.5.dev0,<0.3`。

- Python `>=3.10`
- `sqlseed>=0.2.8.dev26,<0.3`
- `mcp>=1.0,<2`

更多信息见[用户指南](https://sunbos.github.io/sqlseed/zh-CN/guide/)、
[升级说明](https://sunbos.github.io/sqlseed/zh-CN/migration/)和
[服务器源码](https://github.com/sunbos/sqlseed/tree/main/plugins/mcp-server-sqlseed)。

许可证：[AGPL-3.0-or-later](https://github.com/sunbos/sqlseed/blob/main/LICENSE)。
发行包包含完整 LICENSE 文本。
