"""MCP server exposing sqlseed core capabilities as tools.

Per ARCHITECTURE.md Section 3.4, this server exposes **core capabilities
only** (rule-driven YAML template generation + execute fill). It does NOT
depend on any LLM. Schema inspection and AI-driven analysis live in
``sqlseed-ai[mcp]`` (a separate MCP server) or in third-party MCPs such
as mcp-database-server.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import yaml
from mcp.server.fastmcp import FastMCP
from mcp_server_sqlseed.config import MCPServerConfig

from sqlseed._utils.logger import get_logger
from sqlseed._utils.paths import validate_db_target as _validate_db_target
from sqlseed._utils.paths import validate_table_name as _validate_table_name
from sqlseed._utils.progress import NullProgressBackend
from sqlseed._utils.redaction import redact_url_credentials
from sqlseed.config.models import GeneratorConfig
from sqlseed.core.orchestrator import DataOrchestrator
from sqlseed.database._sqlite_schema import resolve_sqlite_table_name
from sqlseed.generators import ConfigurationError

logger = get_logger(__name__)

if TYPE_CHECKING:
    from collections.abc import Iterator

    from sqlseed.core.mapper import GeneratorSpec

_server_config = MCPServerConfig()
mcp = FastMCP("sqlseed", host=_server_config.host, port=_server_config.port)

_MAX_YAML_CONFIG_SIZE = 256 * 1024


def _validate_acyclic_yaml(value: object) -> None:
    """Reject cycles in parsed data without rejecting or expanding shared YAML data."""
    # This protocol boundary must also work with Core versions lacking its private loader guard.
    # Iterator frames retain only the current DFS path, even for wide sequences.
    # Completed identities keep shared alias DAGs linear in their actual size.
    active: set[int] = set()
    completed: set[int] = set()
    frames: list[tuple[int, Iterator[object]]] = [(0, iter((value,)))]
    while frames:
        identity, children = frames[-1]
        try:
            child = next(children)
        except StopIteration:
            frames.pop()
            if identity:
                active.remove(identity)
                completed.add(identity)
            continue
        if not isinstance(child, (dict, list, tuple)):
            continue
        child_id = id(child)
        if child_id in active:
            raise ValueError("Configuration contains a cyclic YAML alias reference")
        if child_id in completed:
            continue
        active.add(child_id)
        members = child.values() if isinstance(child, dict) else child
        frames.append((child_id, iter(members)))


def _convert_spec_to_column_entry(col_name: str, spec: GeneratorSpec) -> dict[str, Any]:
    """Convert a rule-driven GeneratorSpec into a YAML column config entry."""
    entry: dict[str, Any] = {"name": col_name, "generator": spec.generator_name}
    if spec.params:
        entry["params"] = dict(spec.params)
    if spec.null_ratio > 0:
        entry["null_ratio"] = spec.null_ratio
    return entry


@mcp.tool()
def sqlseed_generate_yaml(db_path: str, table_name: str) -> str:
    """Generate a YAML config template for a table using rule-driven column mapping.

    Uses sqlseed's core ``ColumnMapper`` (75 exact rules + 29 regex patterns)
    to infer a generator for each column. Offline, deterministic, no LLM
    required. For LLM-driven semantic inference, use the
    ``sqlseed_ai_generate_yaml`` tool from the ``sqlseed-ai[mcp]`` package.

    Returns a YAML string ready for human review and ``sqlseed_execute_fill``.
    """
    try:
        db_path = _validate_db_target(db_path)
        with DataOrchestrator(db_path, provider_name="faker", locale="en_US") as orch:
            _validate_table_name(table_name, orch.get_table_names())
            specs = orch.get_column_mapping(table_name)

        columns = [_convert_spec_to_column_entry(name, spec) for name, spec in specs.items()]
        output = {
            "db_path": db_path,
            "provider": "faker",
            "locale": "en_US",
            "tables": [{"name": table_name, "count": 1000, "columns": columns}],
        }
        logger.info("Rule-driven YAML generated", table_name=table_name, columns=len(columns))
        return str(yaml.dump(output, allow_unicode=True, sort_keys=False, default_flow_style=False))
    except (ValueError, RuntimeError, OSError, ConfigurationError) as e:
        message = redact_url_credentials(str(e))
        logger.error(
            "Failed to generate YAML",
            db_path=redact_url_credentials(db_path),
            table_name=table_name,
            error=message,
        )
        return f"# Error: {message}"


@mcp.tool()
def sqlseed_execute_fill(
    db_path: str,
    table_name: str,
    count: int = 1000,
    yaml_config: str | None = None,
    enrich: bool = False,
) -> dict[str, Any]:
    """Execute data generation for a table. Optionally provide YAML config string for column rules."""
    try:
        db_path = _validate_db_target(db_path)

        if yaml_config is not None and len(yaml_config.encode("utf-8")) > _MAX_YAML_CONFIG_SIZE:
            raise ValueError(f"yaml_config exceeds maximum allowed size of {_MAX_YAML_CONFIG_SIZE} bytes")

        with DataOrchestrator(db_path, provider_name="faker", locale="en_US") as orch:
            _validate_table_name(table_name, orch.get_table_names())
            column_configs = None
            foreign_key_targets = None
            clear_before = False
            seed = None

            if yaml_config is not None:
                data = yaml.safe_load(yaml_config)
                if not isinstance(data, dict):
                    raise ValueError("yaml_config must contain a YAML mapping")
                if any(not isinstance(key, str) for key in data):
                    raise ValueError("yaml_config mapping keys must be strings")
                _validate_acyclic_yaml(data)
                config = GeneratorConfig(**data)
                matches = [table for table in config.tables if table.name == table_name]
                has_targets = any(table.foreign_key_targets is not None for table in config.tables)
                if has_targets and orch._get_dialect_name() == "sqlite":
                    # A second spelling of the same SQLite table must not shadow an exact-key plan.
                    matches = [
                        table
                        for table in config.tables
                        if resolve_sqlite_table_name(table.name, [table_name]) == table_name
                    ]
                if not matches:
                    raise ValueError(f"YAML configuration does not include target table '{table_name}'")
                if len(matches) > 1 and any(table.foreign_key_targets is not None for table in matches):
                    raise ValueError(f"YAML configuration contains multiple definitions of target table '{table_name}'")
                table = matches[0]
                column_configs = table.columns
                foreign_key_targets = table.foreign_key_targets
                clear_before = table.clear_before
                seed = table.seed

            with NullProgressBackend() as progress:
                result = orch.fill_table(
                    table_name=table_name,
                    count=count,
                    column_configs=column_configs,
                    foreign_key_targets=foreign_key_targets,
                    clear_before=clear_before,
                    seed=seed,
                    enrich=enrich,
                    skip_ai=True,
                    progress=progress,
                )

            logger.info(
                "Fill completed",
                table_name=result.table_name,
                count=result.count,
                elapsed=result.elapsed,
            )
            return {
                "table_name": result.table_name,
                "count": result.count,
                "elapsed": result.elapsed,
                "errors": [redact_url_credentials(error) for error in result.errors],
            }
    except (ValueError, RuntimeError, OSError, ConfigurationError, yaml.YAMLError) as e:
        message = redact_url_credentials(str(e))
        logger.error(
            "Failed to execute fill",
            db_path=redact_url_credentials(db_path),
            table_name=table_name,
            error=message,
        )
        return {"error": message}
