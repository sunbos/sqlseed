"""Apply SQLite's storage affinity to candidate key values without writing to the user's database."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from typing import TYPE_CHECKING, Any

from sqlseed._utils.sql_safe import quote_identifier

if TYPE_CHECKING:
    from sqlseed.database._protocol import DatabaseAdapter


def stored_key_pairs(
    adapter: DatabaseAdapter,
    table: str,
    columns: tuple[str, str],
    keys: tuple[tuple[Any, Any], ...],
) -> list[tuple[Any, ...]]:
    """Apply driver binding and SQLite column affinity, including STRICT ANY semantics."""
    cursor = adapter.execute("SELECT name, type FROM pragma_table_xinfo(?)", (table,))
    try:
        declarations = dict(cursor.fetchall())
    finally:
        cursor.close()
    # Older SQLite versions return no rows for the then-unknown PRAGMA and
    # also cannot contain STRICT tables. Key conversion needs no user data.
    cursor = adapter.execute(f"PRAGMA table_list({quote_identifier(table)})")
    try:
        strict = any(row[1] == table and row[5] for row in cursor.fetchall())
    finally:
        cursor.close()
    declared_types = [quote_identifier(declarations[column]) if declarations[column] else "" for column in columns]
    prepare = getattr(adapter, "_sqlite_key_bindings", None)
    bound = prepare(table, columns, keys) if prepare is not None else keys
    # Let the installed SQLite library perform its own lossless conversions.
    # CAST differs from column affinity (e.g. CAST('abc' AS INTEGER) is 0).
    with closing(sqlite3.connect(":memory:")) as scratch:
        suffix = " STRICT" if strict else ""
        scratch.execute(f"CREATE TABLE pairs(a {declared_types[0]}, b {declared_types[1]}){suffix}")
        scratch.executemany("INSERT INTO pairs VALUES (?,?)", bound)
        return scratch.execute("SELECT a,b FROM pairs ORDER BY rowid").fetchall()
