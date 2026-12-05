"""P2 payment acceptance on the real order fixture and SQLite transactions."""

from __future__ import annotations

import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path

import pytest

from examples.scenario_lab import payments
from examples.scenario_lab.build import build_database
from sqlseed._utils.sql_safe import quote_identifier

P1_KEYS = [(1, 91001), (1, 91002), (2, 92001)]
OTHER_KEYS = [(2, 92501), (1, 91501)]


@pytest.fixture
def database(tmp_path: Path) -> Path:
    """Build the base scenario and add five outstanding orders."""
    path = build_database(tmp_path / "orders.db")
    with closing(sqlite3.connect(path)) as db:
        db.executescript(Path(__file__).with_name("payment_orders.sql").read_text())
    return path


def snapshot(path: Path) -> dict[str, list[tuple]]:
    """Capture every persisted business row and the SQLite sequence counters."""
    with closing(sqlite3.connect(path)) as db:
        tables = db.execute("SELECT name FROM sqlite_master WHERE type='table'")
        return {
            name: db.execute(f"SELECT * FROM {quote_identifier(name)} ORDER BY rowid").fetchall() for (name,) in tables
        }


@pytest.mark.parametrize(
    ("keys", "expected", "batch", "seed"), [(P1_KEYS, [1299, 5800, 8765], 1, 42), (OTHER_KEYS, [4507, 2371], 3, 7)]
)
def test_payment_plan_and_apply(database: Path, keys: list, expected: list, batch: int, seed: int) -> None:
    """Bind and reconcile exactly the reviewed orders across batches and seeds."""
    before = snapshot(database)
    plan = payments.create_plan(database, keys, batch_size=batch, seed=seed)
    assert [(row.tenant_id, row.order_id) for row in plan.orders] == keys
    assert [row.amount_cents for row in plan.orders] == expected
    config = payments.payment_config(plan)
    assert config.tables[0].model_dump(mode="json")["foreign_key_targets"] == {
        "columns": ["tenant_id", "order_id"],
        "keys": [list(key) for key in keys],
    }
    assert snapshot(database) == before
    assert payments.apply_plan(plan) == len(keys)
    assert payments.verify_plan(plan) == []
    after = snapshot(database)
    new = after.pop("payments")
    old = before.pop("payments")
    assert new[: len(old)] == old
    assert [(p[1], p[2], p[3], p[5], p[6]) for p in new[len(old) :]] == [
        (*key, f"P2-{key[0]}-{key[1]}", cents, "captured") for key, cents in zip(keys, expected, strict=True)
    ]
    with closing(sqlite3.connect(database)) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    # Only the payments AUTOINCREMENT sequence advances.
    assert {t: n for t, n in after.pop("sqlite_sequence")} == {
        **dict(before.pop("sqlite_sequence")),
        "payments": new[-1][0],
    }
    assert before == after


def test_mixed_and_repeated_payments_are_rejected(database: Path) -> None:
    """Reuse previously reviewed plans after an overlapping payment commits."""
    both = payments.create_plan(database, P1_KEYS)
    first = payments.create_plan(database, P1_KEYS[:1])
    assert payments.apply_plan(first) == 1
    before = snapshot(database)
    for plan in (both, first):
        with pytest.raises(ValueError, match=r"91001.*captured"):
            payments.apply_plan(plan)
    with pytest.raises(ValueError, match=r"91001.*captured"):
        payments.create_plan(database, P1_KEYS)
    assert snapshot(database) == before


def test_conflicting_targets_report_order_keys(database: Path) -> None:
    """Report all invalid order keys without changing any data."""
    before = snapshot(database)
    with pytest.raises(ValueError) as error:
        payments.create_plan(database, [*P1_KEYS[:2], (2, 91001), (1, 55555), (1, 1101)])
    assert all(key in str(error.value) for key in ["(2, 91001)", "(1, 55555)", "(1, 1101)"])
    with pytest.raises(ValueError, match=r"91001"):
        payments.create_plan(database, [*P1_KEYS, P1_KEYS[0]])
    assert before == snapshot(database)


@pytest.mark.parametrize(
    "change", ["subtotal_cents=subtotal_cents+1", "paid_at='2026-01-11 11:00:00'", "paid_at=NULL", "status='pending'"]
)
def test_apply_rechecks_reviewed_order(database: Path, change: str) -> None:
    """Changing any required order fact after review prevents all writes."""
    plan = payments.create_plan(database, P1_KEYS)
    with closing(sqlite3.connect(database)) as db, db:
        db.execute(f"UPDATE orders SET {change} WHERE id=92001")
    before = snapshot(database)
    with pytest.raises(ValueError, match="92001"):
        payments.apply_plan(plan)
    assert snapshot(database) == before


def test_second_batch_failure_rolls_back_payments_and_sequence(database: Path) -> None:
    """Prove a real second-batch insert failure undoes the successful first batch."""
    plan = payments.create_plan(database, P1_KEYS, batch_size=1)
    with closing(sqlite3.connect(database)) as db, db:
        # The failure requires the first payment to have been written on this transaction.
        db.execute("""CREATE TRIGGER reject_second BEFORE INSERT ON payments
          WHEN NEW.order_id=91002 AND EXISTS (SELECT 1 FROM payments WHERE order_id=91001)
          BEGIN SELECT RAISE(ABORT, 'rejected second batch after first payment'); END""")
    before = snapshot(database)
    with pytest.raises(RuntimeError, match="rejected second batch after first payment"):
        payments.apply_plan(plan)
    assert snapshot(database) == before


def test_reconciliation_reports_one_cent_and_rolls_back(database: Path) -> None:
    """Detect one missing cent during apply and from a separate read-only verification."""
    plan = payments.create_plan(database, P1_KEYS)
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("""CREATE TRIGGER subtract_cent AFTER INSERT ON payments WHEN NEW.order_id=91002
          BEGIN UPDATE payments SET amount_cents=amount_cents-1 WHERE id=NEW.id; END""")
    before = snapshot(database)
    with pytest.raises(RuntimeError, match="91002"):
        payments.apply_plan(plan)
    assert before == snapshot(database)
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("DROP TRIGGER subtract_cent")
    payments.apply_plan(plan)
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("UPDATE payments SET amount_cents=amount_cents-1 WHERE tenant_id=1 AND order_id=91002")
    failures = payments.verify_plan(plan)
    assert [(row["tenant_id"], row["order_id"], row["expected_cents"], row["captured_cents"]) for row in failures] == [
        (1, 91002, 5800, 5799)
    ]


def test_partially_captured_payment_blocks_whole_request(database: Path) -> None:
    """Any prior capture prevents filing another payment, even for a single cent."""
    plan = payments.create_plan(database, P1_KEYS)
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("""INSERT INTO payments(tenant_id,order_id,payment_no,method,amount_cents,status,paid_at)
          VALUES (1,91002,'prior-partial-payment','wallet',1,'captured','2026-01-10 10:05:00')""")
    before = snapshot(database)
    with pytest.raises(ValueError, match=r"91002.*captured"):
        payments.apply_plan(plan)
    assert snapshot(database) == before


@pytest.mark.parametrize(
    "stamp",
    [
        "2026-01-10 10:05:00.123456+01:00",
        "2026-01-10T10:05:00Z",
        "2026-01-10 10:05:00.1234567",
        "2026-02-30 10:05:00",
    ],
)
def test_plan_rejects_unrepresentable_payment_time(
    database: Path, tmp_path: Path, stamp: str, capsys, monkeypatch
) -> None:
    """Reject new output files and previously reviewed plans after a lossy time appears."""
    old_plan = payments.create_plan(database, P1_KEYS[:2])
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("UPDATE orders SET paid_at=? WHERE id=91002", (stamp,))
    before = snapshot(database)
    plan_file, config_file = tmp_path / "plan.json", tmp_path / "config.yaml"
    monkeypatch.setattr(
        "sys.argv",
        [
            "payments",
            "plan",
            str(database),
            "--order",
            "1:91001",
            "--order",
            "1:91002",
            "--plan",
            str(plan_file),
            "--config",
            str(config_file),
        ],
    )
    assert payments.main() == 1
    error = capsys.readouterr().err
    assert "(1, 91002)" in error and "paid_at" in error
    assert not plan_file.exists() and not config_file.exists()
    with pytest.raises(ValueError, match=r"91002.*paid_at"):
        payments.apply_plan(old_plan)
    assert snapshot(database) == before


def test_supported_times_roundtrip_through_cli_and_transaction(database: Path, tmp_path: Path) -> None:
    """Both writers preserve microseconds, including equivalent order timestamp spellings."""
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("UPDATE orders SET paid_at='2026-01-10T09:05:00.123456' WHERE id=91001")
        db.execute("UPDATE orders SET paid_at='2026-01-10T10:05:00.12' WHERE id=91002")
    cli = payments.create_plan(database, P1_KEYS[:1])
    api = payments.create_plan(database, P1_KEYS[1:2])
    with closing(sqlite3.connect(database)) as db, db:
        db.execute("UPDATE orders SET paid_at='2026-01-10 10:05:00.120000' WHERE id=91002")
    config_file = tmp_path / "cli.yaml"
    payments._write_plan(cli, tmp_path / "cli.json", config_file)
    result = subprocess.run(
        [str(Path(sys.executable).with_name("sqlseed")), "fill", "--config", str(config_file), "--no-ai"],
        check=False,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr + result.stdout
    assert payments.apply_plan(api) == 1
    assert payments.verify_plan(cli) == payments.verify_plan(api) == []
    with closing(sqlite3.connect(database)) as db, db:
        actual = db.execute("SELECT order_id,paid_at FROM payments WHERE order_id IN (91001,91002) ORDER BY order_id")
        assert actual.fetchall() == [(91001, "2026-01-10 09:05:00.123456"), (91002, "2026-01-10 10:05:00.120000")]
    for changed in ("2026-01-10 09:05:00.123457", "2026-01-10 09:05:00.123456+01:00", "2026-01-10 09:05:00.1234567"):
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("UPDATE payments SET paid_at=? WHERE order_id=91001", (changed,))
        assert [r["order_id"] for r in payments.verify_plan(cli)] == [91001]
