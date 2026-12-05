"""sqlseed — declarative SQLite/multi-database test data generation toolkit.

Public API: fill, FillOptions, connect, fill_from_config, preview, load_config.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any, TypedDict

from typing_extensions import Unpack

from sqlseed._utils.logger import get_logger
from sqlseed._version import __version__
from sqlseed.config.loader import load_config
from sqlseed.config.models import (
    ColumnConfig,
    ForeignKeyTargets,
    GeneratorConfig,
    ProviderType,
    TableConfig,
)
from sqlseed.core.orchestrator import DataOrchestrator
from sqlseed.core.result import GenerationResult

if TYPE_CHECKING:
    from collections.abc import Callable

__all__ = [
    "ColumnConfig",
    "DataOrchestrator",
    "FillOptions",
    "ForeignKeyTargets",
    "GenerationResult",
    "GeneratorConfig",
    "ProviderType",
    "TableConfig",
    "__version__",
    "connect",
    "fill",
    "fill_from_config",
    "load_config",
    "preview",
]

logger = get_logger(__name__)


@dataclass(frozen=True, kw_only=True)
class FillOptions:
    """Reusable single-table generation settings; individual keywords override these values.

    The database target, table and row count remain arguments to ``fill`` so the
    same settings can be used with different tables and connections. Columns
    retain their existing dictionary contract; freezing this object does not
    freeze the dictionaries supplied by the caller.

    Attributes:
        columns: Optional column overrides (column name → generator params).
        foreign_key_targets: Ordered pairs of existing SQLite parent keys.
        provider: Data provider name (``"mimesis"``, ``"faker"``, or ``"base"``).
        locale: Locale for localized data (e.g. ``"en_US"``, ``"zh_CN"``).
        seed: Random seed for reproducible generation.
        batch_size: Rows per batch insert.
        clear_before: If True, delete existing rows before filling.
        optimize_pragma: If True, apply SQLite PRAGMA optimizations during fill.
        enrich: If True, apply local enum enrichment to column mapping.
        transform: Optional path to a user transform script.
        skip_ai: If True, skip AI-suggested column mapping.
    """

    columns: dict[str, Any] | None = None
    foreign_key_targets: ForeignKeyTargets | None = None
    provider: str = "mimesis"
    locale: str = "en_US"
    seed: int | None = None
    batch_size: int = 5000
    clear_before: bool = False
    optimize_pragma: bool = True
    enrich: bool = False
    transform: str | None = None
    skip_ai: bool = True


class _FillOverrides(TypedDict, total=False):
    """Typed compatibility keywords accepted by ``fill`` alongside grouped settings."""

    columns: dict[str, Any] | None
    foreign_key_targets: ForeignKeyTargets | None
    provider: str
    locale: str
    seed: int | None
    batch_size: int
    clear_before: bool
    optimize_pragma: bool
    enrich: bool
    transform: str | None
    skip_ai: bool


def fill(
    db_path: str | None = None,
    *,
    url: str | None = None,
    table: str,
    count: int = 1000,
    options: FillOptions | None = None,
    **overrides: Unpack[_FillOverrides],
) -> GenerationResult:
    """Fill a single table with zero configuration.

    Two mutually exclusive connection modes are supported:
    - ``fill("app.db", table="users", count=1000)`` — SQLite file path
    - ``fill(url="postgresql://user:pass@host/db", table="users", count=1000)`` — database URL

    Args:
        db_path: SQLite database file path (mutually exclusive with ``url``).
        url: Database URL, e.g. ``postgresql://user:pass@host/db`` (mutually exclusive with ``db_path``).
        table: Target table name to fill.
        count: Number of rows to generate.
        options: Reusable generation settings. Individual keywords below take precedence.
        **overrides: Per-call keywords matching the ``FillOptions`` fields,
            including ``columns``, ``foreign_key_targets``, ``provider``, ``locale``, ``seed``, ``batch_size``,
            ``clear_before``, ``optimize_pragma``, ``enrich``, ``transform`` and ``skip_ai``.

    Existing keyword calls remain supported with the same defaults. Use
    ``options=FillOptions(provider="faker", seed=42)`` to share settings across
    calls. Unknown keywords raise ``TypeError`` before a database is opened.

    Raises:
        ValueError: If neither ``db_path`` nor ``url`` is provided, or if both are provided.
    """
    settings = replace(FillOptions() if options is None else options, **overrides)
    target = _resolve_db_target(db_path, url)
    with DataOrchestrator(
        db_path=target,
        provider_name=settings.provider,
        locale=settings.locale,
        optimize_pragma=settings.optimize_pragma,
    ) as orch:
        return orch.fill_table(
            table_name=table,
            count=count,
            columns=settings.columns,
            foreign_key_targets=settings.foreign_key_targets,
            seed=settings.seed,
            batch_size=settings.batch_size,
            clear_before=settings.clear_before,
            enrich=settings.enrich,
            transform=settings.transform,
            skip_ai=settings.skip_ai,
        )


def connect(
    db_path: str | None = None,
    *,
    url: str | None = None,
    provider: str = "mimesis",
    locale: str = "en_US",
    optimize_pragma: bool = True,
) -> DataOrchestrator:
    """Connect to a database and return a DataOrchestrator context manager.

    Two mutually exclusive connection modes are supported:
    - ``connect("app.db")`` — SQLite file path
    - ``connect(url="postgresql://user:pass@host/db")`` — database URL

    Args:
        db_path: SQLite database file path (mutually exclusive with ``url``).
        url: Database URL (mutually exclusive with ``db_path``).
        provider: Data provider name (``"mimesis"``, ``"faker"``, or ``"base"``).
        locale: Locale for localized data (e.g. ``"en_US"``, ``"zh_CN"``).
        optimize_pragma: If True, apply SQLite PRAGMA optimizations during fill.

    Raises:
        ValueError: If neither ``db_path`` nor ``url`` is provided, or if both are provided.
    """
    target = _resolve_db_target(db_path, url)
    return DataOrchestrator(
        db_path=target,
        provider_name=provider,
        locale=locale,
        optimize_pragma=optimize_pragma,
    )


def _resolve_db_target(db_path: str | None, url: str | None) -> str:
    """Resolve the database connection target; db_path and url are mutually exclusive.

    Args:
        db_path: SQLite file path.
        url: Database URL.

    Returns:
        Connection target string for DataOrchestrator.

    Raises:
        ValueError: If both are provided or neither is provided.
    """
    if db_path is not None and url is not None:
        raise ValueError("Cannot specify both db_path and url. Use one or the other.")
    if db_path is not None:
        return db_path
    if url is not None:
        return url
    raise ValueError("Either db_path or url must be provided.")


def fill_from_config(
    config_path: str,
    *,
    skip_ai: bool = True,
    clear_before: bool = False,
    count: int | None = None,
    provider: str | None = None,
    seed: int | None = None,
    batch_size: int | None = None,
    locale: str | None = None,
    on_table_plan: Callable[[str, int], None] | None = None,
) -> list[GenerationResult]:
    """Load data generation config from a YAML/JSON file and fill multiple tables.

    All tables are filled in topological order (foreign key dependencies first).
    Global parameters in the config can be overridden via keyword arguments.

    Args:
        config_path: Path to the config file (YAML or JSON).
        skip_ai: Skip AI analysis (default True).
        clear_before: Clear tables before filling (default False).
        count: Override row count for all tables (None uses each table's config).
        provider: Override data provider (None uses config value).
        seed: Override random seed (None uses each table's config).
        batch_size: Override batch size (None uses each table's config).
        locale: Override locale (None uses config value).
        on_table_plan: Optional callback reporting each table and effective count before writes.

    Returns:
        List of generation results per table, in topological order.
    """
    config = load_config(config_path)
    exact_table = next((table for table in config.tables if table.foreign_key_targets is not None), None)
    if exact_table is not None:
        # Clearing an ancestor can cascade through tables outside this generation plan.
        clears = [table.name for table in config.tables if clear_before or table.clear_before]
        if clears:
            planned_count = exact_table.count if count is None else count
            raise ValueError(
                f"Table {exact_table.name!r}, count={planned_count}: foreign_key_targets requires an append-only "
                f"generation plan; clear_before requested for {clears!r}"
            )
    if provider is not None:
        config.provider = ProviderType(provider)
    if locale is not None:
        config.locale = locale
    results: list[GenerationResult] = []
    with DataOrchestrator.from_config(config) as orch:
        table_names = [tc.name for tc in config.tables]
        canonical_names = orch._preflight_generation(table_names)
        if len(set(canonical_names.values())) != len(table_names):
            raise ValueError("Configuration contains duplicate references to the same table")
        sorted_names = orch.get_topological_table_order(list(canonical_names.values()))
        name_to_config = {canonical_names[tc.name]: tc for tc in config.tables}
        for name, table_config in name_to_config.items():
            effective_count = table_config.count if count is None else count
            if on_table_plan is not None:
                on_table_plan(name, effective_count)
            if table_config.foreign_key_targets is not None:
                parent = orch.validate_foreign_key_targets(
                    name,
                    table_config.foreign_key_targets,
                    count=effective_count,
                    clear_before=clear_before or table_config.clear_before,
                    column_configs=table_config.columns,
                )
                if parent in name_to_config:
                    raise ValueError(
                        f"Table {name!r}: foreign_key_targets requires an existing parent table; "
                        f"{parent!r} is also scheduled for generation"
                    )
        total_tables = len(sorted_names)
        for idx, name in enumerate(sorted_names, 1):
            table_config = name_to_config[name]
            effective_count = count if count is not None else table_config.count
            effective_seed = seed if seed is not None else table_config.seed
            effective_batch_size = batch_size if batch_size is not None else table_config.batch_size
            logger.info(
                "Filling table",
                table=table_config.name,
                count=effective_count,
                progress=f"[{idx}/{total_tables}]",
            )
            result = orch.fill_table(
                table_name=name,
                count=effective_count,
                seed=effective_seed,
                batch_size=effective_batch_size,
                clear_before=clear_before or table_config.clear_before,
                column_configs=table_config.columns,
                foreign_key_targets=table_config.foreign_key_targets,
                transform=table_config.transform,
                enrich=table_config.enrich,
                skip_ai=skip_ai,
            )
            results.append(result)
    return results


def preview(
    db_path: str | None = None,
    *,
    url: str | None = None,
    table: str,
    count: int = 5,
    columns: dict[str, Any] | None = None,
    provider: str = "mimesis",
    locale: str = "en_US",
    seed: int | None = None,
    enrich: bool = False,
    transform: str | None = None,
) -> list[dict[str, Any]]:
    """Preview generated data without writing to the database.

    Two mutually exclusive connection modes are supported:
    - ``preview("app.db", table="users")`` — SQLite file path
    - ``preview(url="postgresql://...", table="users")`` — database URL

    Args:
        db_path: SQLite database file path (mutually exclusive with ``url``).
        url: Database URL (mutually exclusive with ``db_path``).
        table: Target table name to preview.
        count: Number of rows to generate for preview.
        columns: Optional column overrides (column name → generator params).
        provider: Data provider name (``"mimesis"``, ``"faker"``, or ``"base"``).
        locale: Locale for localized data (e.g. ``"en_US"``, ``"zh_CN"``).
        seed: Random seed for reproducible generation.
        enrich: If True, apply local enum enrichment to column mapping.
        transform: Optional path to a user transform script.

    Raises:
        ValueError: If neither ``db_path`` nor ``url`` is provided, or if both are provided.
    """
    target = _resolve_db_target(db_path, url)
    with DataOrchestrator(
        db_path=target,
        provider_name=provider,
        locale=locale,
        optimize_pragma=False,
    ) as orch:
        return orch.preview_table(
            table_name=table,
            count=count,
            columns=columns,
            seed=seed,
            enrich=enrich,
            transform=transform,
        )
