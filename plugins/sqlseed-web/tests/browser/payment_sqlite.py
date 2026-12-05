"""Independently compare a formal-workbench browser database with a fresh P2 fixture."""

from __future__ import annotations

import argparse
import json
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import datetime
from pathlib import Path

FIRST = [(1, 91001, 1299), (1, 91002, 5800), (2, 92001, 8765)]
SECOND = [(1, 91501, 2371), (2, 92501, 4507)]
EXPECTED = {
    "zero": [],
    "first": FIRST,
    "both": FIRST + SECOND,
    "mismatch": [(1, 91001, 1299), (1, 91002, 5801), (2, 92001, 8765)],
}


def snapshot(db: sqlite3.Connection) -> dict[str, Counter[tuple]]:
    """Read each business table as a multiset of complete rows."""
    names = db.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'")
    return {name: Counter(db.execute('SELECT * FROM "' + name.replace('"', '""') + '"')) for (name,) in names}


def read_only(path: Path) -> sqlite3.Connection:
    """Open a fixture for inspection without write permissions."""
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)
    db.execute("PRAGMA query_only=ON")
    return db


def compare(baseline: Path, current: Path, state: str) -> dict:
    """Require exact payment deltas and full preservation of other rows."""
    with closing(read_only(baseline)) as original, closing(read_only(current)) as db:
        before, after = snapshot(original), snapshot(db)
        assert before.keys() == after.keys(), (before.keys(), after.keys())
        old, actual = before.pop("payments"), after.pop("payments")
        assert len(after.keys() - {"sqlseed_payment_rules"}) == 23
        assert before == after, [name for name in before if before[name] != after[name]]
        assert not old - actual, list((old - actual).elements())
        assert sum(old.values()) == 2, old

        initial_ids = [row[0] for row in old]
        rows = db.execute(
            """
            SELECT p.id, p.tenant_id, p.order_id, p.amount_cents AS actual_cents,
                   o.total_cents AS expected_cents, p.amount_cents - o.total_cents AS delta_cents,
                   p.status, p.method, p.payment_no, p.paid_at, o.paid_at AS order_paid_at
              FROM payments AS p
              JOIN orders AS o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
             WHERE p.id NOT IN (?, ?)
             ORDER BY p.tenant_id, p.order_id
            """,
            initial_ids,
        )
        names = [column[0] for column in rows.description]
        payments = [dict(zip(names, row, strict=True)) for row in rows]
        expected = sorted(EXPECTED[state])
        observed = [(row["tenant_id"], row["order_id"], row["actual_cents"]) for row in payments]
        assert len(payments) == sum((actual - old).values()), payments
        assert observed == expected, (expected, observed)
        for row in payments:
            tenant, order = row["tenant_id"], row["order_id"]
            assert row["method"] == "card" and row["status"] == "captured", row
            assert row["payment_no"] == f"P2-{tenant}-{order}", row
            assert datetime.fromisoformat(row["paid_at"]) == datetime.fromisoformat(row["order_paid_at"]), row
            difference = 1 if state == "mismatch" and (tenant, order) == (1, 91002) else 0
            assert row["delta_cents"] == difference, row

        seq = dict(original.execute("SELECT name, seq FROM sqlite_sequence"))
        actual_seq = dict(db.execute("SELECT name, seq FROM sqlite_sequence"))
        seq["payments"] += len(expected)
        assert actual_seq == seq, (seq, actual_seq)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]

    return {
        "scenario_db": current.name,
        "state": state,
        "new_payment_count": len(payments),
        "new_payment_sum_cents": sum(row["actual_cents"] for row in payments),
        "new_payments": payments,
        "preserved_payments": sorted(old.elements()),
        "unchanged_business_tables": sorted(after),
        "foreign_key_violations": 0,
        "integrity": "ok",
    }


def main() -> None:
    """Run one comparison and emit the observed evidence as JSON."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("current", type=Path)
    parser.add_argument("state", choices=EXPECTED)
    args = parser.parse_args()
    print(json.dumps(compare(args.baseline, args.current, args.state), ensure_ascii=False))


if __name__ == "__main__":
    main()
