"""Eligibility for the ORD-v1 single-capture payment scenario on a real SQLite file."""

from __future__ import annotations

import re
import sqlite3
from contextlib import closing
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from typing import TYPE_CHECKING, Any

from sqlseed.database._connection_url import connection_url

from sqlseed_web.messages import message as tr
from sqlseed_web.sqlite_target import sqlite_target
from sqlseed_web.workbench_schema import _target_identity

if TYPE_CHECKING:
    from sqlseed_web.state import Connection

REQUIRED = {
    "orders": {"id", "tenant_id", "total_cents", "paid_at", "status"},
    "payments": {"id", "tenant_id", "order_id", "amount_cents", "paid_at", "status", "payment_no", "method"},
}
MAX_SAFE_CENTS = 2**53 - 1
ORDER_ROWS = """
SELECT o.tenant_id, o.id, o.status, o.total_cents, o.paid_at,
       EXISTS (SELECT 1 FROM main.payments p WHERE p.tenant_id=o.tenant_id
               AND p.order_id=o.id AND p.status='captured') AS captured,
       EXISTS (SELECT 1 FROM main.payments p WHERE p.tenant_id=o.tenant_id
               AND p.payment_no='P2-' || o.tenant_id || '-' || o.id) AS number_used
FROM (SELECT * FROM main.orders ORDER BY paid_at IS NULL, paid_at, tenant_id, id LIMIT ? OFFSET ?) o
"""


def rule() -> dict[str, Any]:
    return {
        "id": "ORD-v1",
        "title": tr("backend.payments.title"),
        "summary": tr("backend.payments.summary"),
        "scope": tr("backend.payments.scope"),
        "fields": "orders.tenant_id, orders.id, orders.total_cents, orders.paid_at, payments.status",
        "source": "/static/payment-rule.txt",
        "source_text": Path(__file__).with_name("static").joinpath("payment-rule.txt").read_text(encoding="utf-8"),
        "simulated": False,
    }


def read_rules(db: sqlite3.Connection, conn_id: str) -> tuple[list[dict[str, Any]], str | None]:
    """Read locally declared policy as plain text. Only the bundled rule has an executor."""
    if not db.execute("SELECT 1 FROM main.sqlite_schema WHERE name='sqlseed_payment_rules' COLLATE NOCASE").fetchone():
        return [rule()], None
    if not db.execute(
        "SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name='sqlseed_payment_rules' COLLATE NOCASE"
    ).fetchone():
        return [], tr("backend.payments.invalid_rules")
    columns = {row[0] for row in db.execute("SELECT name FROM pragma_table_info('sqlseed_payment_rules','main')")}
    if not {"rule_id", "collection_mode", "source_text"} <= columns:
        return [], tr("backend.payments.invalid_rules")
    sources = db.execute(
        "SELECT rule_id,collection_mode,source_text FROM main.sqlseed_payment_rules ORDER BY rule_id LIMIT 101"
    ).fetchall()
    if not 1 <= len(sources) <= 100:
        return [], tr("backend.payments.invalid_rules")
    rules: list[dict[str, Any]] = []
    modes = set()
    for rule_id, mode, source in sources:
        if any(not isinstance(value, str) or not value.strip() for value in (rule_id, mode, source)):
            return rules, tr("backend.payments.invalid_rules")
        modes.add(mode)
        fingerprint = sha256(source.encode()).hexdigest()
        details = (
            rule()
            if (rule_id, mode) == ("ORD-v1", "single")
            else {
                "title": rule_id,
                "summary": tr("backend.payments.local_rule", mode=mode),
                "scope": tr("backend.payments.local_scope"),
                "fields": "",
                "simulated": False,
            }
        )
        rules.append(
            {
                **details,
                "id": rule_id,
                "collection_mode": mode,
                "source": f"/api/workbench/payments/{conn_id}/sources/{fingerprint}",
                "source_text": source,
            }
        )
    if {"single", "split"} <= modes:
        return rules, tr("backend.payments.conflict")
    if modes == {"split"}:
        return rules, tr("backend.payments.split")
    if len(rules) != 1 or rules[0]["id"] != "ORD-v1" or modes != {"single"}:
        return rules, tr("backend.payments.invalid_rules")
    return rules, None


def _schema_block(db: sqlite3.Connection) -> str | None:
    for table, required in REQUIRED.items():
        if not db.execute("SELECT 1 FROM main.sqlite_schema WHERE type='table' AND name=?", (table,)).fetchone():
            return tr("backend.payments.missing_table", table=table)
        columns = db.execute("SELECT name,type,pk,hidden FROM pragma_table_xinfo(?, 'main')", (table,)).fetchall()
        by_name = {name: (declared.upper(), pk, hidden) for name, declared, pk, hidden in columns}
        if missing := required.difference(by_name):
            return tr("backend.payments.missing_columns", table=table, columns=", ".join(sorted(missing)))
        integer_names = (
            {"tenant_id", "id", "total_cents"} if table == "orders" else {"tenant_id", "id", "order_id", "amount_cents"}
        )
        for name in sorted(integer_names):
            if "INT" not in by_name[name][0]:
                return tr("backend.payments.integer_column", column=f"{table}.{name}")
        if table == "payments" and any(by_name[name][2] for name in required):
            return tr("backend.payments.writable_columns")
        unique = {
            tuple(row[0] for row in db.execute("SELECT name FROM pragma_index_info(?, 'main') ORDER BY seqno", (name,)))
            for (name,) in db.execute(
                "SELECT name FROM pragma_index_list(?, 'main') WHERE \"unique\"=1 AND partial=0", (table,)
            )
        }
        primary = tuple(name for name, _, _, _ in sorted(columns, key=lambda col: col[2]) if by_name[name][1])
        unique.add(primary)
        needed = (("id",), ("tenant_id", "id")) if table == "orders" else (("tenant_id", "payment_no"),)
        for key in needed:
            if key not in unique:
                return tr("backend.payments.missing_unique", table=table, columns=", ".join(key))
    groups: dict[int, list[tuple[str, str, str]]] = {}
    for number, source, target, dest in db.execute(
        """SELECT id, "from", "table", "to" FROM pragma_foreign_key_list('payments', 'main') ORDER BY id, seq"""
    ):
        groups.setdefault(number, []).append((source, target, dest))
    overlapping = [
        group
        for group in groups.values()
        if len(group) > 1 and any(row[0] in {"tenant_id", "order_id"} for row in group)
    ]
    if overlapping != [[("tenant_id", "orders", "tenant_id"), ("order_id", "orders", "id")]]:
        return tr("backend.payments.missing_fk")
    return None


def valid_time(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?", value
    ):
        return False
    try:
        datetime.fromisoformat(value)
    except ValueError:
        return False
    return True


def order_reason(
    tenant: Any, order: Any, status: Any, cents: Any, paid_at: Any, captured: Any, number_used: Any
) -> str:
    if type(tenant) is not int or type(order) is not int:
        return tr("backend.payments.invalid_key")
    if captured:
        return tr("backend.payments.captured")
    if number_used:
        return tr("backend.payments.number_used")
    if status != "paid":
        return tr("backend.payments.unpaid")
    if type(cents) is not int or not 0 < cents <= MAX_SAFE_CENTS:
        return tr("backend.payments.amount")
    if not valid_time(paid_at):
        return tr("backend.payments.time")
    return ""


def order_state(
    tenant: Any,
    order: Any,
    status: Any,
    cents: Any,
    paid_at: Any,
    captured: Any,
    number_used: Any,
    *,
    found: bool = True,
) -> dict[str, Any]:
    reason = (
        order_reason(tenant, order, status, cents, paid_at, captured, number_used)
        if found
        else tr("backend.payments.missing_order")
    )
    return {
        "tenant_id": str(tenant),
        "order_id": str(order),
        "amount_cents": cents if type(cents) is int and abs(cents) <= MAX_SAFE_CENTS else None,
        "paid_at": paid_at if isinstance(paid_at, str) else None,
        "status": status if isinstance(status, str) else "",
        "eligible": not reason,
        "reason": reason,
    }


def read_orders(db: sqlite3.Connection, offset: int, limit: int) -> tuple[list[dict[str, Any]], bool]:
    orders = [
        order_state(*row)
        for row in db.execute(
            ORDER_ROWS + " ORDER BY o.paid_at IS NULL, o.paid_at, o.tenant_id, o.id", (limit + 1, offset)
        )
    ]
    has_more = len(orders) > limit
    orders = orders[:limit]
    orders.sort(key=lambda row: not row["eligible"])
    return orders, has_more


def payment_state(conn: Connection, *, offset: int = 0, limit: int = 100) -> dict[str, Any]:
    target_key, label = _target_identity(conn)
    target = sqlite_target(conn.target, conn.conn_id)
    result: dict[str, Any] = {
        "scenario": "payments",
        "project": Path(label).name if target else label,
        "database": label,
        "target_key": target_key,
        "orders": [],
        "has_more": False,
        "rules": [rule()],
        "runs": [],
        "active_run": None,
    }
    path, blocked = writable_file(conn)
    if path is not None:
        try:
            uri = path.resolve(strict=True).as_uri() + "?mode=ro"
            with closing(sqlite3.connect(uri, uri=True)) as db:
                db.execute("BEGIN")
                result["rules"], rule_block = read_rules(db, conn.conn_id)
                blocked = _schema_block(db) or rule_block
                if not blocked:
                    result["orders"], result["has_more"] = read_orders(db, offset, limit)
        except (OSError, sqlite3.Error):
            blocked = tr("backend.payments.unreadable")
    result.update(compatible=not blocked, blocked=blocked)
    return result


def writable_file(conn: Connection) -> tuple[Path | None, str | None]:
    target = sqlite_target(conn.target, conn.conn_id)
    if target is None or target.kind != "sqlite":
        return None, tr("backend.payments.file_only")
    options = connection_url(conn.target).query
    if options.get("mode") == "ro" or str(options.get("immutable", "")).lower() in {"1", "yes", "true", "on"}:
        return None, tr("backend.payments.readonly")
    return Path(target.value), None
