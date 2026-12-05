# Upgrading to the five-package workbench

The five-package layout was introduced in 0.2.4, replacing the older combined Core/CLI/MCP installation. This guide targets 0.2.7; use matching versions when upgrading from 0.2.3, 0.2.4, 0.2.5 or 0.2.6. The [installation guide](guide.md#installation) covers version 0.2.7 and source checkouts. Check [Releases](https://github.com/sunbos/sqlseed/releases) for publication status; use source installation for an unpublished candidate.

## Install a compatible set

Create a fresh virtual environment and install the 0.2.7 package set together:

```bash
python -m venv .venv
# Activate the environment using your shell's activation command.
python -m pip install "sqlseed==0.2.7" "sqlseed-cli==0.2.7" "sqlseed-ai[mcp]==0.2.7" "mcp-server-sqlseed==0.2.7" "sqlseed-web==0.2.7"
python -m pip check
```

For downloaded artifacts, install all five wheels from the same release or CI build in one command: `python -m pip install /path/to/release-wheels/*.whl`. For a source checkout, supply Core and the local plugins in the same resolution:

```bash
python -m pip install -e . -e ./plugins/sqlseed-cli -e './plugins/sqlseed-ai[mcp]' -e ./plugins/mcp-server-sqlseed -e ./plugins/sqlseed-web
python -m pip check
```

The 0.2.4 plugin metadata requires Core `>=0.2.4.dev0,<0.3`; their CLI/AI sibling dependencies use the same release series. Core 0.2.3 does not provide the interfaces required by these plugins. The upper bound prevents an unreviewed future minor version from being selected automatically. It does not promise that arbitrary development snapshots within the range are interchangeable: use a single artifact set.

Version 0.2.7 plugins retain the Core requirement `>=0.2.5.dev0,<0.3`, introduced in 0.2.5 for shared connection parsing and diagnostic redaction. Core 0.2.4 lacks these interfaces; do not bypass dependency checks to mix it with a current plugin. The range includes Core 0.2.5, 0.2.6, 0.2.7 and compatible source candidates, but candidates from different revisions are not guaranteed to work together. Resolve local Core and all required plugins together using the [development setup](https://github.com/sunbos/sqlseed/blob/main/CONTRIBUTING.md#setup).

The current CLI, rules-based MCP server and Web candidates require `sqlseed>=0.2.8.dev26,<0.3` for exact SQLite parent keys. The candidate CLI passes `on_table_plan` during configuration fills, and the MCP server passes `foreign_key_targets` during fills. Core 0.2.7 lacks these arguments. Install the matching Core wheel alongside these interfaces before using that configuration.

Retain the Core extras used by your previous environment. The five ordinary wheels do not install the PostgreSQL driver or Mimesis. For source installation, replace `-e .` above with `-e '.[postgres,mimesis]'` when both are needed. For wheels, include the exact Core wheel path with `[postgres,mimesis]` appended in the same install command. A fresh environment without the PostgreSQL driver cannot connect to PostgreSQL. Core retains its existing provider fallback behavior when Mimesis is absent; the Web workbench instead preserves the selected engine and blocks preview and generation until that component is available. See the [Web component guide](web-workbench.md) before reopening configurations that use Mimesis.

For development artifacts, the CI run's `headSha` identifies the source. A pull request artifact's name can use GitHub's synthetic merge commit instead, so check the run and the artifact together. Keep the previous environment and wheel set until migration is verified.

## Update entry points

| Existing usage | New entry point |
| --- | --- |
| Python `from sqlseed import fill, connect, preview` | Remains in Core; the existing public API is retained |
| `sqlseed` shell command installed with Core | Install `sqlseed-cli`; `sqlseed[cli]` is also available as a convenience extra |
| Importing `sqlseed.cli` | Use the CLI package's supported command entry point; the old Core module has been removed |
| Core MCP with AI tools | Run a separate `mcp-server-sqlseed-ai` server from `sqlseed-ai[mcp]` |
| Local browser workflow | Run `sqlseed-web`, then open `http://127.0.0.1:8630` |

`mcp-server-sqlseed` now exposes `sqlseed_generate_yaml(db_path, table_name)` for offline rule generation and `sqlseed_execute_fill` for execution. The old AI arguments to `sqlseed_generate_yaml`, schema inspection tool and schema resource are removed. Update MCP client tool selections and saved calls accordingly.

The AI server provides `sqlseed_ai_generate_yaml`, `sqlseed_gemma4_analyze`, `sqlseed_gemma4_agent_fill`, and `sqlseed_list_gemma_models`. Configure its backend separately. Starting an MCP server is not proof that a real model is reachable; validate a small request before using it in an automated workflow.

Since 0.2.5, both Core MCP tools explicitly use Faker with `en_US`, matching their
generated templates. They no longer inherit Core's optional Mimesis default or
fall back to Base when it is absent. Review stored sample expectations and any
provider-specific column rules before upgrading; top-level YAML provider/locale
settings still do not change this server's engine or locale.

## Verify saved configurations and data

Use a new test database or a disposable copy first. Check actual stored values as well as `GenerationResult.errors` and `count`. In normal Core batch mode, a later failure can leave earlier committed batches in place; a successful function return alone is insufficient. See [support and maintenance](maintainable-release.md).

Review JSON and date/time fields when migrating from SQLite's older untyped insertion path. JSON generator output is serialized JSON text and must retain its object/array/scalar meaning when stored in a JSON column. An ordinary TEXT column retains text semantics. Use explicit ISO date/time values or the corresponding Python date/time objects for temporal columns; invalid values are reported rather than silently repaired.

For a JSON string value, supply a serialized document such as `"hello"`, including its JSON quotes; bare `hello` is not valid JSON. Serialized `null` means JSON null, while SQLAlchemy's explicit `null()` retains SQL NULL semantics. Native Python objects are also supported. SQLite retains valid serialized text exactly so formatting changes cannot break text-based foreign-key equality. Internal JSON sampling and lookup preserve this serialized-document contract. Temporal binding follows the database column type; SQLite temporal columns do not preserve timezone offsets through SQLAlchemy. Use a TEXT column when exact original timestamp text is required.

Recheck self-referencing tables with composite primary keys and UNIQUE constraints using actual foreign-key and uniqueness queries. Keep explicit all-NULL rules when no parent relationship is desired. A nullable root is valid; not every row is guaranteed to receive a parent.

Web is a local workbench without multi-user authentication. PostgreSQL support has explicit limits, including composite and cross-schema foreign-key generation. Refer to the support document before migrating complex schemas or exposing a service to other users.

## Merge and release behavior

The public documentation deployment runs only after all main CI jobs succeed and builds the same commit. To retry a failed deployment, rerun the relevant main CI run. The standalone Pages workflow no longer has a separate push or manual trigger that bypasses those jobs.

PyPI publishing remains a separate release action, guarded by a version tag and matching versions across all five packages. A merged PR and a working documentation site are not a package release.
