"""Preflight and final write checks for explicit SQLite composite foreign keys."""

from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from sqlalchemy.exc import ArgumentError

from sqlseed._utils.sql_safe import quote_identifier
from sqlseed._utils.type_checks import has_exact_type
from sqlseed.database._sqlite_schema import resolve_sqlite_table_name
from sqlseed.database._sqlite_storage import stored_key_pairs
from sqlseed.generators._protocol import ConfigurationError

if TYPE_CHECKING:
    from collections.abc import Iterator

    from sqlseed.config.models import ForeignKeyTargets
    from sqlseed.database._protocol import DatabaseAdapter


def validate_target_parents(
    db: DatabaseAdapter,
    table: str,
    targets: ForeignKeyTargets,
    *,
    count: int,
    clear_before: bool,
    configured_columns: list[str],
) -> str:
    """Validate all requested keys before any write and return the catalog parent name."""
    context = f"Table {table!r} foreign_key_targets"
    if getattr(getattr(db, "dialect", None), "name", "sqlite") != "sqlite":
        raise ConfigurationError(f"{context} requires SQLite")
    if clear_before:
        raise ConfigurationError(f"{context} conflicts with clear_before; exact parent binding requires append")
    if not has_exact_type(count, int) or count != len(targets.keys):
        raise ConfigurationError(f"{context}: count {count} must equal the number of keys {len(targets.keys)}")
    for name in configured_columns:
        if resolve_sqlite_table_name(name, list(targets.columns)) in targets.columns:
            raise ConfigurationError(f"{context} conflicts with column configuration for {name!r}")

    tables = db.get_table_names()
    table = resolve_sqlite_table_name(table, tables)
    parent, ref_columns = _target_relation(db, table, targets.columns, context)
    parent = resolve_sqlite_table_name(parent, tables)
    if parent == table or parent not in tables:
        raise ConfigurationError(f"{context} requires a separate existing parent table, got {parent!r}")
    if all(col is None for col in ref_columns):
        ref_columns = list(db.get_primary_keys(parent))
    if len(ref_columns) != 2 or any(col is None for col in ref_columns):
        raise ConfigurationError(f"{context}: cannot resolve the two referenced columns of parent {parent!r}")

    # Compile the real INSERT without executing it. SQLite detects malformed
    # parent keys here (e.g. non-UNIQUE or incompatible index collation).
    try:
        db.execute(f"EXPLAIN INSERT INTO {quote_identifier(table)} DEFAULT VALUES").close()
    except sqlite3.DatabaseError as exc:
        raise ConfigurationError(f"{context}: invalid foreign key for {parent!r}: {exc}") from exc

    first, second = (f"p.{quote_identifier(col)}" for col in ref_columns if col is not None)
    seen: set[tuple[Any, Any]] = set()
    # Four parameters per key, bounded below SQLite's traditional 999-variable limit.
    for start in range(0, len(targets.keys), 200):
        chunk = targets.keys[start : start + 200]
        try:
            stored = stored_key_pairs(db, table, targets.columns, chunk)
        except ArgumentError as exc:
            raise ConfigurationError(
                f"{context}: SQLAlchemy could not reflect the child referencing {parent!r}. "
                f"Use the parent catalog spelling or specify the referenced columns explicitly: {exc}"
            ) from exc
        except (sqlite3.DatabaseError, ValueError, TypeError, OverflowError) as exc:
            raise ConfigurationError(f"{context}: cannot bind {targets.columns!r} for SQLite: {exc}") from exc
        values = ", ".join(f"({index}, ?, ?, ?, ?)" for index in range(len(chunk)))
        params = tuple(value for key, effective in zip(chunk, stored, strict=True) for value in (*key, *effective))
        # The parent's own affinity and collation determine FK equality. The
        # original request and the child's stored representation must both
        # reference the very same parent; e.g. integer affinity can turn a
        # parent's text key '01' into a different existing parent's '1'.
        statement = (
            f"SELECT req.column1, {first}, {second}, {first} = req.column4 AND {second} = req.column5 "
            f"FROM (VALUES {values}) AS req LEFT JOIN {quote_identifier(parent)} AS p "
            f"ON {first} = req.column2 AND {second} = req.column3 ORDER BY req.column1"
        )
        cursor = db.execute(statement, params)
        try:
            for index, left, right, equivalent in cursor.fetchall():
                key = chunk[index]
                if left is None or right is None:
                    raise ConfigurationError(f"{context}: missing parent key {key!r} in {parent!r}")
                if not equivalent:
                    raise ConfigurationError(f"{context}: child storage affinity changes parent key {key!r}")
                if (left, right) in seen:
                    raise ConfigurationError(f"{context}: duplicate parent key {key!r} in {parent!r}")
                seen.add((left, right))
        finally:
            cursor.close()
    return parent


def _target_relation(
    db: DatabaseAdapter, table: str, columns: tuple[str, str], context: str
) -> tuple[str, list[str | None]]:
    """Match the ordered child columns against SQLite's actual constraint identities."""
    child = {c.name: c for c in db.get_column_info(table)}
    if any(name not in child or child[name].is_computed for name in columns):
        raise ConfigurationError(f"{context}: {columns!r} must be writable child columns in catalog spelling")
    cursor = db.execute('SELECT id, "from", "table", "to" FROM pragma_foreign_key_list(?) ORDER BY id, seq', (table,))
    try:
        groups: dict[int, list[tuple[str, str, str | None]]] = {}
        for group, local, parent, remote in cursor.fetchall():
            groups.setdefault(group, []).append((local, parent, remote))
    finally:
        cursor.close()
    overlapping = [members for members in groups.values() if len(members) > 1 and any(m[0] in columns for m in members)]
    if len(overlapping) != 1 or tuple(m[0] for m in overlapping[0]) != columns:
        raise ConfigurationError(f"{context}: {columns!r} must identify one unambiguous ordered two-column foreign key")
    members = overlapping[0]
    return members[0][1], [member[2] for member in members]


def check_target_batch(
    table: str, targets: ForeignKeyTargets, rows: list[dict[str, Any]], *, offset: int, size: int
) -> None:
    """Check the final transformed rows, including removal, duplication or reordering."""
    context = f"Table {table!r} foreign_key_targets"
    if len(rows) != size:
        raise RuntimeError(f"{context}: transformed batch contains {len(rows)} rows, expected {size}")
    first, second = targets.columns
    for index, row in enumerate(rows, start=offset):
        actual = (row.get(first), row.get(second))
        expected = targets.keys[index]
        if any(
            not has_exact_type(value, type(key)) or value != key for value, key in zip(actual, expected, strict=True)
        ):
            raise RuntimeError(f"{context}: row {index + 1} expected key {targets.keys[index]!r}, got {actual!r}")


@contextmanager
def observe_target_writes(db: DatabaseAdapter, table: str, targets: ForeignKeyTargets) -> Iterator[None]:
    """Monitor effects on this connection, including writes made by SQLite triggers.

    The caller owns the transaction or savepoint. Failures roll back all
    changes, including these temporary objects. Keep a single counter
    regardless of the number of inserted rows.
    """
    # REPLACE can implicitly delete a conflicting row without firing DELETE
    # triggers. Only schemas that can do this need a target-table row count.
    cursor = db.execute(
        "SELECT 1 FROM sqlite_master WHERE (type='trigger' OR (type='table' AND name=?)) "
        "AND instr(upper(sql),'REPLACE') > 0 "
        "UNION ALL SELECT 1 FROM sqlite_temp_master WHERE type='trigger' AND instr(upper(sql),'REPLACE') > 0 LIMIT 1",
        (table,),
    )
    try:
        has_replace = cursor.fetchone() is not None
    finally:
        cursor.close()
    old_count = db.get_row_count(table) if has_replace else None
    prefix = f"sqlseed_exact_{uuid.uuid4().hex}"
    tally = quote_identifier(prefix)
    child = quote_identifier(table)
    changed = " OR ".join(
        f"typeof(NEW.{col}) != typeof(OLD.{col}) OR NEW.{col} COLLATE BINARY IS NOT OLD.{col}"
        for col in map(quote_identifier, targets.columns)
    )
    statements = {
        "insert": f"AFTER INSERT ON main.{child} BEGIN UPDATE {tally} SET n=n+1; END",
        "delete": f"BEFORE DELETE ON main.{child} BEGIN SELECT RAISE(ABORT,'foreign_key_targets: deleted row'); END",
        "update": (
            f"BEFORE UPDATE ON main.{child} WHEN {changed} "
            "BEGIN SELECT RAISE(ABORT,'foreign_key_targets: changed stored key'); END"
        ),
    }
    db.execute(f"CREATE TEMP TABLE {tally}(n INTEGER NOT NULL)").close()
    db.execute(f"INSERT INTO {tally} VALUES(0)").close()
    for name, definition in statements.items():
        db.execute(f"CREATE TEMP TRIGGER {quote_identifier(prefix + name)} {definition}").close()

    yield

    cursor = db.execute(f"SELECT n FROM temp.{tally}")
    try:
        actual = cursor.fetchone()[0]
    finally:
        cursor.close()
    if actual != len(targets.keys):
        raise RuntimeError(
            f"Table {table!r} foreign_key_targets: SQLite inserted {actual} rows, expected {len(targets.keys)}"
        )
    if old_count is not None and db.get_row_count(table) != old_count + actual:
        raise RuntimeError(f"Table {table!r} foreign_key_targets: INSERT replaced an existing row")
    for name in statements:
        db.execute(f"DROP TRIGGER temp.{quote_identifier(prefix + name)}").close()
    db.execute(f"DROP TABLE temp.{tally}").close()
