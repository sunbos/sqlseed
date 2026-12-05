# API Reference

This page documents the Python API for version 0.2.7 and its source candidates.
Install a compatible package set using the [installation guide](guide.md#installation);
0.2.4 and earlier do not include every interface described here, such as
`FillOptions`. Check [Releases](https://github.com/sunbos/sqlseed/releases) for
publication status. Main entry functions and the
most-used models are exported from `sqlseed`; other types use the subpackage
import paths shown below.

```python
import sqlseed

print(sqlseed.__version__)
```

---

## Public API

The Python `count` argument to `fill()`, `fill_table()` (including its `fill` alias), and `preview()` / `preview_table()` must be a positive built-in `int`. Booleans and non-integers (including integral floats and NaN) raise `ValueError` before generation or table clearing. The same rule applies when `fill_from_config(count=...)` fills configured tables; `None` keeps the configured table counts. An empty `tables` list remains a no-op. This input check does not make later generation failures or multi-table fills atomic.

### `fill()`

Fill a single table with generated test data.

```python
sqlseed.fill(
    db_path: str | None = None,
    *,
    url: str | None = None,
    table: str,
    count: int = 1000,
    options: sqlseed.FillOptions | None = None,
    **overrides: Unpack[_FillOverrides],
) -> GenerationResult
```

**Parameters**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `db_path` | `str \| None` | `None` | SQLite database file path. Mutually exclusive with `url`. |
| `url` | `str \| None` | `None` | Database URL (e.g. `postgresql+psycopg://user:pass@host/db`). Mutually exclusive with `db_path`. |
| `table` | `str` | — | Target table name. **Required.** |
| `count` | `int` | `1000` | Number of rows to generate. |
| `options` | `FillOptions \| None` | `None` | Reusable generation settings. Individual keywords below override this object's values. |
| `foreign_key_targets` | `ForeignKeyTargets \| None` | `None` | Append one row for each existing SQLite parent key, in input order, using the two columns of a declared composite foreign key. |
| `columns` | `dict[str, Any] \| None` | `None` | Per-column generation config. Keys are column names; values are generator names (`"email"`) or full dicts (`{"type": "integer", "min_value": 18}`). |
| `provider` | `str` | `"mimesis"` | Data provider: `mimesis`, `faker`, or `base`. |
| `locale` | `str` | `"en_US"` | Locale for localized generators (names, addresses, etc.). |
| `seed` | `int \| None` | `None` | Random seed for reproducible generation. |
| `batch_size` | `int` | `5000` | Rows per batch insert. Larger values trade memory for throughput. |
| `clear_before` | `bool` | `False` | Clear the target table before generating. |
| `optimize_pragma` | `bool` | `True` | Apply SQLite PRAGMA optimizations (journal_mode, synchronous, etc.). |
| `enrich` | `bool` | `False` | Infer column distributions from existing data. |
| `transform` | `str \| None` | `None` | Path to a Python transform script applied per row. |
| `skip_ai` | `bool` | `True` | Skip AI-powered schema analysis. |

`columns` through `skip_ai` remain accepted as individually typed keywords with
the same defaults. Unknown keywords (including `snapshot`) raise `TypeError`
before a connection is opened. Introspection now shows the grouped `options`
argument and typed `overrides`, rather than listing these generation keywords
as separate parameters.

**Returns**

A [`GenerationResult`](#generationresult) dataclass with table name, row count, elapsed time, and any errors.

**Raises**

- `ValueError` — If neither `db_path` nor `url` is provided, or if both are provided.
- Connection, configuration, and argument validation errors can propagate.
- Operational failures can instead return a `GenerationResult` with `errors`.
  Always inspect `errors` and `count`; returning normally does not prove that all
  planned rows were written. See [failure semantics](maintainable-release.md#write-semantics).

Seeds unsupported by the running Python version's `random.Random` are rejected
before table clearing,
with zero rows and the existing error message in `GenerationResult.errors`.
This preflight retains runtime-compatible seed values rather than imposing a
new integer-only restriction. It does not guarantee rollback of later provider,
transform, or plugin failures.

**Example**

```python
import sqlseed

# SQLite
result = sqlseed.fill("app.db", table="users", count=10_000)
print(result.count, result.errors)

# PostgreSQL
result = sqlseed.fill(
    url="postgresql+psycopg://user:pass@localhost:5432/mydb",
    table="users",
    count=10_000,
    seed=42,
)

# Fine-grained column control
result = sqlseed.fill(
    "app.db",
    table="users",
    count=50_000,
    columns={
        "email": "email",
        "age": {"type": "integer", "min_value": 18, "max_value": 65},
    },
    provider="mimesis",
    locale="en_US",
    seed=42,
)
```

### `FillOptions`

Use this frozen, keyword-only dataclass to reuse the generation settings in the
table above across calls. The setting defaults match the table. The
database target, table and count belong to each `fill()` call. Explicit keywords
take precedence even when their value is `False`, `0` or `None`, and do not modify
the supplied options. The `columns` dictionary itself remains mutable.

```python
settings = sqlseed.FillOptions(provider="faker", seed=42, batch_size=500)
result = sqlseed.fill("app.db", table="users", count=100, options=settings)
# Override the shared seed for this call only.
result = sqlseed.fill("app.db", table="users", count=100, options=settings, seed=None)
```

---

### `connect()`

Connect to a database and return a `DataOrchestrator` context manager. Use this
when filling multiple tables that share foreign-key relationships.

```python
sqlseed.connect(
    db_path: str | None = None,
    *,
    url: str | None = None,
    provider: str = "mimesis",
    locale: str = "en_US",
    optimize_pragma: bool = True,
) -> DataOrchestrator
```

**Parameters**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `db_path` | `str \| None` | `None` | SQLite file path. Mutually exclusive with `url`. |
| `url` | `str \| None` | `None` | Database URL. Mutually exclusive with `db_path`. |
| `provider` | `str` | `"mimesis"` | Data provider name. |
| `locale` | `str` | `"en_US"` | Locale for localized generators. |
| `optimize_pragma` | `bool` | `True` | Apply SQLite PRAGMA optimizations. |

**Returns**

A [`DataOrchestrator`](#dataorchestrator) instance usable as a context manager.

After closing the connection, the same object can be entered again. Closing
clears cached foreign-key metadata, so schema changes made between connections
are reflected on re-entry. Explicit associations and shared pools are retained.
Schema changes during an open connection are not automatically detected.

**Raises**

- `ValueError` — If neither `db_path` nor `url` is provided, or if both are provided.

**Example**

```python
import sqlseed

with sqlseed.connect("app.db", provider="mimesis", locale="en_US") as db:
    db.fill("users", count=10_000, seed=42)
    db.fill("orders", count=50_000)  # FK to users.id auto-resolved
    print(db.report())
```

---

### `fill_from_config()`

Load a YAML/JSON config file and fill all declared tables in topological order
(foreign-key dependencies first). Global parameters in the config can be
overridden via keyword arguments.

```python
sqlseed.fill_from_config(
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
) -> list[GenerationResult]
```

**Parameters**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `config_path` | `str` | — | Path to a YAML or JSON config file. **Required.** |
| `skip_ai` | `bool` | `True` | Skip AI schema analysis. |
| `clear_before` | `bool` | `False` | Clear each table before filling (overrides per-table setting when `True`). |
| `count` | `int \| None` | `None` | Override row count for all tables. |
| `provider` | `str \| None` | `None` | Override data provider. |
| `seed` | `int \| None` | `None` | Override random seed for all tables. |
| `batch_size` | `int \| None` | `None` | Override batch size for all tables. |
| `locale` | `str \| None` | `None` | Override locale. |
| `on_table_plan` | `Callable[[str, int], None] \| None` | `None` | Receives each configured table name and effective planned count before writing. |

**Returns**

A list of [`GenerationResult`](#generationresult) instances, one per table, in
topological order.

**Example**

```python
import sqlseed

results = sqlseed.fill_from_config("generate.yaml", seed=42)
for r in results:
    print(r.table_name, r.count, r.errors)
```

The example preserves each table's configured `clear_before` setting, whose
default is `False`. For existing FK graphs, clearing a referenced parent before
its children can fail while later tables continue to generate. Use a fresh
database with the same schema or explicitly clear child tables before parents;
topological generation order does not make whole-graph clearing atomic.

---

### `preview()`

Preview generated data without writing to the database. Useful for debugging
column mapping and generator parameters.

```python
sqlseed.preview(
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
) -> list[dict[str, Any]]
```

**Parameters**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `db_path` | `str \| None` | `None` | SQLite file path. Mutually exclusive with `url`. |
| `url` | `str \| None` | `None` | Database URL. Mutually exclusive with `db_path`. |
| `table` | `str` | — | Target table name. **Required.** |
| `count` | `int` | `5` | Number of rows to preview. |
| `columns` | `dict[str, Any] \| None` | `None` | Per-column generation config. |
| `provider` | `str` | `"mimesis"` | Data provider name. |
| `locale` | `str` | `"en_US"` | Locale for localized generators. |
| `seed` | `int \| None` | `None` | Random seed for reproducible preview. |
| `enrich` | `bool` | `False` | Infer distributions from existing data. |
| `transform` | `str \| None` | `None` | Path to a transform script. |

**Returns**

A list of dicts, where each dict maps column names to generated values.

**Raises**

- `ValueError` — If neither `db_path` nor `url` is provided, or if both are provided.

**Example**

```python
import sqlseed

rows = sqlseed.preview("app.db", table="users", count=5, seed=42)
for row in rows:
    print(row)
# Example generated fields: {'name': 'John Smith', 'email': 'jsmith@example.com', ...}
# Database-generated IDs/defaults are not predicted by a preview.
```

---

### `load_config()`

Load a YAML or JSON config file into a `GeneratorConfig` model. The format is
detected from the file extension (`.yaml`/`.yml` or `.json`).

```python
from sqlseed import load_config

config = load_config(path: str) -> GeneratorConfig
```

**Parameters**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `path` | `str` | — | Path to a YAML or JSON config file. **Required.** |

**Returns**

A validated [`GeneratorConfig`](#generatorconfig) instance.

**Raises**

- `FileNotFoundError` — If the file does not exist.
- `ValueError` — If the file content fails Pydantic validation.

**Example**

```python
from sqlseed import load_config

config = load_config("generate.yaml")
print(config.db_path, config.provider, len(config.tables))
```

---

## Configuration Models

Configuration models are Pydantic `BaseModel` subclasses in `sqlseed.config.models`.
`ColumnConfig`, `GeneratorConfig`, `ProviderType`, and `TableConfig` are also
exported from `sqlseed`. Import `ColumnConstraintsConfig`, `ColumnAssociation`,
and `CustomColumnMappings` from `sqlseed.config.models`.

### `GeneratorConfig`

Global generation configuration. The connection target is specified via
`db_path` (SQLite file path) **or** `url` (database URL); the two are mutually
exclusive and at least one must be provided.

```python
class GeneratorConfig(BaseModel):
    db_path: str | None = None
    url: str | None = None
    provider: ProviderType = ProviderType.MIMESIS
    locale: str = "en_US"
    tables: list[TableConfig] = []
    associations: list[ColumnAssociation] = []
    custom_column_mappings: CustomColumnMappings | None = None
    optimize_pragma: bool = True
    snapshot_dir: str | None = None
    log_level: str | None = None  # deprecated
```

**Properties**

| Property | Type | Description |
|----------|------|-------------|
| `connection_target` | `str` | Returns `url` if set, else `db_path`. Raises `RuntimeError` if neither is configured. |

**Validation**

- `db_path` and `url` are mutually exclusive. Providing both raises `ValueError`.
- At least one of `db_path` or `url` must be provided. Providing neither raises `ValueError`.

---

### `TableConfig`

Single-table generation configuration.

```python
class TableConfig(BaseModel):
    name: str
    count: int = 1000           # must be > 0
    batch_size: int = 5000      # must be > 0
    columns: list[ColumnConfig] = []
    foreign_key_targets: ForeignKeyTargets | None = None
    clear_before: bool = False
    seed: int | None = None
    transform: str | None = None
    enrich: bool = False
```

---

### `ForeignKeyTargets`

```python
targets = sqlseed.ForeignKeyTargets(
    columns=("tenant_id", "order_id"),
    keys=((1, 91001), (1, 91002), (2, 92001)),
)
```

Pass the model through `FillOptions(foreign_key_targets=targets)` or `TableConfig.foreign_key_targets`. Each pair follows the declared foreign-key order and may contain strings, integers or finite floats. Set the row count equal to the number of pairs. See [selecting exact parent records](guide.md#exact-parent-keys).

### `ColumnConfig`

Column configuration. Supports two mutually-exclusive modes:

- **Source-column mode**: specify `generator` + `params` to generate values.
- **Derived-column mode**: specify `derive_from` + `expression` to compute
  values from another column in the same row.

```python
class ColumnConfig(BaseModel):
    name: str

    # Source-column mode
    generator: str | None = None
    provider: ProviderType | None = None
    params: dict[str, Any] = {}
    null_ratio: float = 0.0     # 0.0–1.0

    # Derived-column mode
    derive_from: str | list[str] | None = None  # source column name(s)
    expression: str | None = None

    # Constraints
    constraints: ColumnConstraintsConfig | None = None

    # Native method overrides (from AI suggestions)
    faker_method: str | None = None
    mimesis_method: str | None = None
    native_params: dict[str, Any] = {}
```

**Validation**

- `generator` and `derive_from` cannot be used together.
- `derive_from` requires `expression`.

**Dict shorthand**

When constructing from a dict, unknown keys are automatically merged into
`params`, and `type` is treated as an alias for `generator`:

```python
ColumnConfig(name="age", type="integer", min_value=18, max_value=65)
# Equivalent to:
ColumnConfig(name="age", generator="integer", params={"min_value": 18, "max_value": 65})
```

---

### `ColumnConstraintsConfig`

Column constraint configuration. Used by the `ConstraintSolver` for unique
backtracking and value-range enforcement.

```python
class ColumnConstraintsConfig(BaseModel):
    unique: bool = False
    min_value: int | float | None = None
    max_value: int | float | None = None
    regex: str | None = None
    max_retries: int = 100      # must be >= 0
```

---

### `ColumnAssociation`

Cross-table column association declaration. Used for implicit associations
(same-name column references across tables) when no foreign-key constraint
exists.

```python
class ColumnAssociation(BaseModel):
    column_name: str
    source_table: str
    source_column: str | None = None    # defaults to column_name
    target_tables: list[str] = []
    strategy: Literal["shared_pool", "random"] = "shared_pool"
```

---

### `ProviderType`

Enum of supported data provider types.

```python
class ProviderType(str, Enum):
    BASE = "base"       # built-in synthesized values
    FAKER = "faker"     # Faker engine (required dep)
    MIMESIS = "mimesis" # Mimesis engine (optional, high-performance)
    CUSTOM = "custom"   # user-registered provider
```

---

## Result Types

### `GenerationResult`

Dataclass returned by `fill()` and `fill_from_config()`. Encapsulates
statistics after executing a data generation task. `count` is the reported
actual inserted row count and `batch_count` counts completed batches. In normal
batched Core execution, a failed batch rolls back while earlier committed
batches can remain. An outer transaction can still determine the final commit.
Check `errors` as well as `count`; see [support and maintenance](maintainable-release.md)
for cancellation, interruption, and Web transaction boundaries.

```python
from dataclasses import dataclass, field


@dataclass
class GenerationResult:
    table_name: str
    count: int
    elapsed: float
    rows_per_second: float = 0.0     # auto-computed in __post_init__
    batch_count: int = 0
    errors: list[str] = field(default_factory=list)
```

**Example**

```python
result = sqlseed.fill("app.db", table="users", count=1000)
print(result.table_name)
print(result.count, result.errors)  # Actual writes and any failures
print(result.elapsed)              # Measured seconds for this run
print(result.rows_per_second)      # Computed from count and elapsed
print(str(result))
```

---

## `DataOrchestrator`

The main orchestration engine. Returned by `connect()` and used as a context
manager. Most users will interact with it through `connect()`, but it can also
be instantiated directly.

```python
from sqlseed import DataOrchestrator

with DataOrchestrator(
    db_path="app.db",            # or a PostgreSQL URL as the db_path value
    provider_name="mimesis",
    locale="en_US",
    optimize_pragma=True,
) as orch:
    orch.fill_table(table_name="users", count=1000, seed=42)
```

**Key methods**

| Method | Description |
|--------|-------------|
| `fill_table(...)` | Fill a single table. |
| `preview_table(...)` | Preview rows without writing. |
| `get_topological_table_order(names)` | Return table names in FK-dependency order. |
| `get_column_mapping(table)` | Return resolved `GeneratorSpec` per column. |
| `get_column_info(table)` | Return `ColumnInfo` list. |
| `get_foreign_keys(table)` | Return `ForeignKeyInfo` list. |
| `get_row_count(table)` | Return current row count. |
| `report()` | Read current database table names and row counts, including pre-existing data. |

`DataOrchestrator` also exposes a `from_config(config)` classmethod for
constructing an instance from a `GeneratorConfig`.

---

## Database Adapter Protocol

### `DatabaseAdapter`

A `runtime_checkable` `Protocol` defining the contract for all database
adapters. Implementations provide schema introspection, batch insertion, and
transaction management.

```python
from sqlseed.database import DatabaseAdapter
```

**Protocol methods**

| Method | Signature | Description |
|--------|-----------|-------------|
| `connect` | `(db_path: str) -> None` | Connect to the database. |
| `close` | `() -> None` | Close the connection. |
| `get_table_names` | `() -> list[str]` | List all user tables. |
| `get_column_info` | `(table_name: str) -> list[ColumnInfo]` | Column metadata. |
| `get_primary_keys` | `(table_name: str) -> list[str]` | Primary key column names. |
| `get_foreign_keys` | `(table_name: str) -> list[ForeignKeyInfo]` | Foreign key metadata. |
| `get_row_count` | `(table_name: str) -> int` | Current row count. |
| `get_column_values` | `(table_name, column_name, limit=1000) -> list[Any]` | Sample column values. |
| `get_index_info` | `(table_name: str) -> list[IndexInfo]` | Index metadata. |
| `get_unique_constraints` | `(table_name: str) -> list[IndexInfo]` | UNIQUE constraint metadata (single- and multi-column). |
| `get_check_constraints` | `(table_name: str) -> list[CheckConstraintInfo]` | CHECK constraint metadata (raw SQL expression + referenced columns). |
| `get_sample_rows` | `(table_name, limit=5) -> list[dict]` | Sample rows. |
| `batch_insert` | `(table_name, data, batch_size=5000) -> int` | Bulk insert from an iterator. |
| `clear_table` | `(table_name: str) -> None` | Delete all rows. |
| `optimize_for_bulk_write` | `(expected_rows: int \| None = None) -> None` | Apply write optimizations. |
| `restore_settings` | `() -> None` | Restore default settings. |
| `execute` | `(sql, params=()) -> Any` | Execute raw SQL. |
| `__enter__` / `__exit__` | — | Context manager support. |

**Supporting dataclasses**

```python
@dataclass(frozen=True)
class ColumnInfo:
    name: str
    type: str
    nullable: bool
    default: Any
    is_primary_key: bool
    is_autoincrement: bool
    is_computed: bool = False
    is_rowid_alias: bool | None = None

@dataclass(frozen=True)
class ForeignKeyInfo:
    column: str
    ref_table: str
    ref_column: str
    constraint_id: int | None = None
    ref_schema: str | None = None

@dataclass(frozen=True)
class IndexInfo:
    name: str
    table: str
    columns: tuple[str, ...]
    unique: bool
    is_partial: bool = False
    predicate: str | None = None

@dataclass(frozen=True)
class CheckConstraintInfo:
    name: str
    table: str
    columns: tuple[str, ...]
    expression: str
```

`is_rowid_alias` distinguishes SQLite's implicit rowid key from other primary
keys; `None` preserves compatibility with older manually constructed metadata.
`constraint_id` groups columns of the same foreign-key constraint, while
`ref_schema` preserves the reflected parent schema. These metadata fields do not
imply support for generating every reflected relationship.

A partial index applies uniqueness only to rows satisfying its predicate.
`is_partial` records that distinction; `predicate` retains reflected SQL when
available. Raw SQLite metadata may not include the predicate text.

---

### `SQLAlchemyAdapter`

The **required** adapter for production use. Supports SQLite and PostgreSQL
via SQLAlchemy. Auto-detects the dialect from the connection URL.

```python
from sqlseed.database import SQLAlchemyAdapter
```

**Connection forms**

| URL | Database |
|-----|----------|
| `sqlite:///path/to/db` | SQLite |
| `postgresql+psycopg://user:pass@host/db` | PostgreSQL (requires `sqlseed[postgres]`) |
| `/path/to/db.sqlite` | SQLite (auto-converted to `sqlite:///` URL) |

**Dialect attributes**

`SQLAlchemyAdapter` exposes two optional attributes that other adapters may
not implement:

- `dialect` — A `Dialect` instance (`SQLiteDialect`, `PostgresDialect`, etc.)
  providing dialect-specific metadata queries.
- `bulk_optimizer` — A `BulkWriteOptimizer` instance for dialect-specific
  bulk-write strategies.

Upper-layer code checks support via `hasattr(adapter, "dialect")`.

---

### `RawSQLiteAdapter`

A **test-only** adapter based on Python's built-in `sqlite3` module. Uses no
third-party dependencies. Suitable for zero-dependency test scenarios.

```python
from sqlseed.database import RawSQLiteAdapter
```

!!! warning "Not for production"

    `RawSQLiteAdapter` does not implement the `dialect` or `bulk_optimizer`
    attributes and only supports SQLite. For production use, prefer
    `SQLAlchemyAdapter` to get multi-dialect support and bulk-write
    optimization.

**Example**

```python
from sqlseed.database import RawSQLiteAdapter

adapter = RawSQLiteAdapter()
adapter.connect("test.db")
try:
    tables = adapter.get_table_names()
    print(tables)
finally:
    adapter.close()
```

---

## Module Exports

The top-level `sqlseed` package exports:

```python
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
```

The `sqlseed.database` subpackage additionally exports:

```python
__all__ = [
    "BulkWriteOptimizer",
    "CheckConstraintInfo",
    "ColumnInfo",
    "DatabaseAdapter",
    "Dialect",
    "ForeignKeyInfo",
    "IndexInfo",
    "NormalizedType",
    "PostgresBulkOptimizer",
    "PostgresDialect",
    "PragmaOptimizer",
    "PragmaProfile",
    "RawSQLiteAdapter",
    "SQLAlchemyAdapter",
    "SQLiteBulkOptimizer",
    "SQLiteDialect",
    "TypeNormalizer",
]
```

### SQLite collated uniqueness

With the production SQLAlchemy adapter, generation and preview reserve text keys using the built-in NOCASE (ASCII only) and RTRIM (trailing ASCII spaces only) collations of complete UNIQUE indexes, including composite keys and multiple indexes on the same columns. BINARY comparisons remain unchanged, and NULL keys do not reserve uniqueness. Appending probes existing keys with each index's collation and typed bindings. This does not implement arbitrary custom collations, partial/expression-index generation, or general SQLite affinity equivalence for in-stream values; those constraints remain database-enforced. The test-only RawSQLite adapter and third-party adapters without index-collation probes retain their previous behavior. Retry exhaustion does not prove the domain is exhausted.
