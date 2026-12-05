"""SQLite oracles for explicitly pinned, ordered composite foreign keys."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest

from sqlseed.config.models import ColumnConfig, ForeignKeyTargets
from sqlseed.core.orchestrator import DataOrchestrator
from sqlseed.generators._protocol import ConfigurationError
from sqlseed.plugins.hookspecs import hookimpl
from tests.sqlite_helpers import sqlite_connection

if TYPE_CHECKING:
    from pathlib import Path


@pytest.fixture
def order_db(tmp_path: Path) -> Path:
    db = tmp_path / "orders.db"
    with sqlite_connection(db) as conn:
        conn.executescript(
            "CREATE TABLE orders(tenant TEXT COLLATE NOCASE, id INTEGER, PRIMARY KEY(tenant,id));"
            "INSERT INTO orders VALUES ('A',7), ('B',7), ('A',9);"
            "CREATE TABLE payments(tenant TEXT, order_id INTEGER, draw INTEGER, retries INTEGER,"
            " FOREIGN KEY(tenant,order_id) REFERENCES orders(tenant,id), CHECK(draw != order_id));"
        )
    return db


def targets(*keys: tuple[str, int | str]) -> ForeignKeyTargets:
    return ForeignKeyTargets(columns=("tenant", "order_id"), keys=keys)


@pytest.mark.parametrize("batch_size", [1, 3])
def test_same_local_id_retries_remain_on_logical_row(order_db: Path, tmp_path: Path, batch_size: int) -> None:
    transform = tmp_path / "report_retries.py"
    transform.write_text("def transform_row(row, ctx):\n    return dict(row, retries=ctx['retry_count'])\n")
    planned = (("B", 7), ("A", 7), ("A", 9))
    with DataOrchestrator(str(order_db), provider_name="base", optimize_pragma=False) as orch:
        result = orch.fill_table(
            "payments",
            count=3,
            batch_size=batch_size,
            seed=2,
            foreign_key_targets=targets(*planned),
            columns={"draw": {"generator": "choice", "params": {"choices": [7, 8]}}},
            transform=str(transform),
            skip_ai=True,
        )
        assert result.errors == []
        assert result.count == 3
        rows = orch.query("SELECT tenant,order_id,draw,retries FROM payments ORDER BY rowid")
        assert [(r["tenant"], r["order_id"]) for r in rows] == list(planned)
        assert any(r["retries"] > 0 for r in rows)
        assert all(r["draw"] != r["order_id"] for r in rows)
        assert orch.query("PRAGMA foreign_key_check") == []


@pytest.mark.parametrize(
    ("target_keys", "options", "error"),
    [
        (targets(("A", 7), ("A", 9), ("B", 9)), {}, r"payments.*missing.*'B'.*9"),
        (targets(("A", 7), ("a", "07")), {}, r"payments.*duplicate.*07"),
        (targets(("A", 7)), {"count": 2}, r"payments.*count"),
        (targets(("A", 7)), {"clear_before": True}, r"payments.*clear_before"),
        (targets(("A", 7)), {"columns": {"tenant": "name"}}, r"payments.*tenant"),
        (
            targets(("A", 7)),
            {"column_configs": [ColumnConfig(name="ORDER_ID", generator="integer")]},
            r"payments.*ORDER_ID",
        ),
        (ForeignKeyTargets(columns=("order_id", "tenant"), keys=((7, "A"),)), {}, r"payments.*ordered"),
    ],
)
def test_preflight_checks_every_key_before_writing(
    order_db: Path, target_keys: ForeignKeyTargets, options: dict, error: str
) -> None:
    with sqlite_connection(order_db) as conn:
        conn.execute("INSERT INTO payments VALUES ('A',9,8,0)")
    with DataOrchestrator(str(order_db), provider_name="base", optimize_pragma=False) as orch:
        with pytest.raises(ConfigurationError, match=error):
            orch.fill_table(
                "payments",
                foreign_key_targets=target_keys,
                **{"count": len(target_keys.keys), "batch_size": 1, **options},
            )
        assert orch.query("SELECT * FROM payments") == [{"tenant": "A", "order_id": 9, "draw": 8, "retries": 0}]


@pytest.mark.parametrize("mutation", ["row", "reverse", "drop"])
def test_final_write_guard_rejects_transform_mutations(order_db: Path, tmp_path: Path, mutation: str) -> None:
    class BatchPlugin:
        @hookimpl
        def sqlseed_transform_batch(self, batch):
            if mutation == "drop":
                batch.pop()
            elif mutation == "reverse":
                batch.reverse()
            return batch

    script = tmp_path / "change_fk.py"
    script.write_text("def transform_row(row, ctx):\n    return dict(row, tenant='B')\n")
    with DataOrchestrator(str(order_db), provider_name="base", optimize_pragma=False) as orch:
        orch._plugins.register(BatchPlugin())
        result = orch.fill_table(
            "payments",
            count=2,
            batch_size=2,
            columns={"draw": {"generator": "choice", "params": {"choices": [8]}}},
            foreign_key_targets=targets(("A", 7), ("B", 7)),
            transform=str(script) if mutation == "row" else None,
            skip_ai=True,
        )
        assert result.errors and "foreign_key_targets" in result.errors[0]
        assert result.count == 0
        assert orch.get_row_count("payments") == 0


def test_sqlite_child_affinity_cannot_redirect_to_another_existing_parent(tmp_path: Path) -> None:
    path = tmp_path / "affinity.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE parent(tenant TEXT, code TEXT, PRIMARY KEY(tenant,code));"
            "INSERT INTO parent VALUES ('A','01'),('A','1');"
            "CREATE TABLE child(tenant TEXT, order_id INTEGER, "
            "FOREIGN KEY(tenant,order_id) REFERENCES parent(tenant,code));"
        )
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        with pytest.raises(ConfigurationError, match=r"child.*affinity.*01"):
            orch.fill_table("child", count=1, foreign_key_targets=targets(("A", "01")))
        assert orch.get_row_count("child") == 0


def test_python_numeric_equality_cannot_redirect_transformed_key(tmp_path: Path) -> None:
    path = tmp_path / "text.db"
    script = tmp_path / "float_key.py"
    script.write_text("def transform_row(row, ctx):\n    return dict(row, order_id=float(row['order_id']))\n")
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE parent(tenant TEXT, code TEXT, PRIMARY KEY(tenant,code));"
            "INSERT INTO parent VALUES ('A','1'),('A','1.0');"
            "CREATE TABLE child(tenant TEXT, order_id TEXT, "
            "FOREIGN KEY(tenant,order_id) REFERENCES parent(tenant,code));"
        )
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        result = orch.fill_table("child", count=1, foreign_key_targets=targets(("A", 1)), transform=str(script))
        assert result.errors
        assert orch.get_row_count("child") == 0


def test_requested_keys_past_sample_limit_and_implicit_parent_pk_order(tmp_path: Path) -> None:
    path = tmp_path / "beyond.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE parent(id INTEGER,tenant TEXT, PRIMARY KEY(tenant,id));"
            "WITH RECURSIVE ids(id) AS (SELECT 1 UNION ALL SELECT id+1 FROM ids WHERE id<100002) "
            " INSERT INTO parent SELECT id, 'A' FROM ids;"
            "CREATE TABLE child(tenant TEXT, order_id INTEGER, FOREIGN KEY(tenant,order_id) REFERENCES parent);"
        )
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        chosen = targets(("A", 100002))
        assert orch.validate_foreign_key_targets("CHILD", chosen, count=1) == "parent"
        result = orch.fill_table("child", count=1, foreign_key_targets=chosen, skip_ai=True)
        assert result.errors == []
        assert orch.query("SELECT * FROM child") == [{"tenant": "A", "order_id": 100002}]


def test_ambiguous_composite_foreign_keys_fail_at_preflight(tmp_path: Path) -> None:
    path = tmp_path / "ambiguous.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p1(a,b,UNIQUE(a,b)); CREATE TABLE p2(a,b,UNIQUE(a,b));"
            "CREATE TABLE child(tenant,order_id, FOREIGN KEY(tenant,order_id) REFERENCES p1(a,b),"
            " FOREIGN KEY(tenant,order_id) REFERENCES p2(a,b));"
        )
    with (
        DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch,
        pytest.raises(ConfigurationError, match="unambiguous"),
    ):
        orch.validate_foreign_key_targets("child", targets(("A", 1)), count=1)


@pytest.mark.parametrize(
    "body",
    [
        "UPDATE payments SET tenant='A', order_id=7 WHERE rowid=NEW.rowid;",
        "INSERT INTO payments VALUES('B',7,8,0);",
        "DELETE FROM payments WHERE rowid=NEW.rowid;",
        "SELECT RAISE(ABORT, 'second batch failed');",
    ],
)
def test_trigger_effects_roll_back_all_batches_without_changing_outer_work(order_db: Path, body: str) -> None:
    with sqlite_connection(order_db) as db:
        db.executescript(f"CREATE TRIGGER change_payment AFTER INSERT ON payments WHEN NEW.order_id=9 BEGIN {body} END")
    with DataOrchestrator(str(order_db), provider_name="base", optimize_pragma=False) as orch:
        with orch._db.transaction():
            orch.execute("INSERT INTO payments VALUES('A',7,8,50)").close()
            result = orch.fill_table(
                "payments",
                count=2,
                batch_size=1,
                foreign_key_targets=targets(("B", 7), ("A", 9)),
                columns={"draw": {"generator": "choice", "params": {"choices": [8]}}},
                skip_ai=True,
            )
            assert result.errors
            assert (result.count, result.batch_count) == (0, 0)
            assert orch.query("SELECT retries FROM payments") == [{"retries": 50}]
        assert orch.query("SELECT retries FROM payments") == [{"retries": 50}]


def test_implicit_replace_cannot_remove_existing_child(tmp_path: Path) -> None:
    path = tmp_path / "replace.db"
    script = tmp_path / "change_code.py"
    script.write_text("def transform_row(row, ctx):\n    return dict(row, code='old')\n")
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p(a,b,PRIMARY KEY(a,b)); INSERT INTO p VALUES('A',7),('B',9);"
            "CREATE TABLE child(tenant,order_id,code TEXT UNIQUE ON CONFLICT REPLACE,"
            "FOREIGN KEY(tenant,order_id) REFERENCES p(a,b)); INSERT INTO child VALUES('A',7,'old');"
        )
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        result = orch.fill_table(
            "child",
            count=1,
            foreign_key_targets=targets(("B", 9)),
            transform=str(script),
            columns={"code": {"generator": "choice", "params": {"choices": ["generated"]}}},
            skip_ai=True,
        )
        assert result.errors
        assert result.count == 0
        assert orch.query("SELECT * FROM child") == [{"tenant": "A", "order_id": 7, "code": "old"}]
        assert not orch._shared_pool.has("tenant")


def test_competing_parent_cascade_cannot_change_a_completed_batch(tmp_path: Path) -> None:
    import sqlite3

    path = tmp_path / "writer.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p(a,b,PRIMARY KEY(a,b)); INSERT INTO p VALUES('A',7),('B',7);"
            "CREATE TABLE child(tenant,order_id,FOREIGN KEY(tenant,order_id) REFERENCES p(a,b) ON UPDATE CASCADE);"
        )

    class CompetingWriter:
        locked = False

        @hookimpl
        def sqlseed_after_insert(self, batch_number):
            if batch_number == 1:
                with sqlite_connection(path, timeout=0) as other:
                    other.execute("PRAGMA foreign_keys=ON")
                    try:
                        other.execute("UPDATE p SET b=8 WHERE a='A'")
                    except sqlite3.OperationalError as exc:
                        self.locked = "locked" in str(exc)

    writer = CompetingWriter()
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        orch._plugins.register(writer)
        result = orch.fill_table(
            "child", count=2, batch_size=1, foreign_key_targets=targets(("A", 7), ("B", 7)), skip_ai=True
        )
        assert result.errors == []
        assert writer.locked
        assert orch.query("SELECT * FROM child ORDER BY rowid") == [
            {"tenant": "A", "order_id": 7},
            {"tenant": "B", "order_id": 7},
        ]


def test_duplicate_parent_alias_in_different_probe_chunk_keeps_table_empty(tmp_path: Path) -> None:
    path = tmp_path / "chunked.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p(a TEXT COLLATE NOCASE,b INTEGER, PRIMARY KEY(a,b));"
            "CREATE TABLE child(tenant TEXT,order_id INTEGER, FOREIGN KEY(tenant,order_id) REFERENCES p(a,b));"
        )
        db.executemany("INSERT INTO p VALUES(?,?)", (("O'Brien", i) for i in range(201)))
    keys = [("O'Brien", i) for i in range(201)]
    with DataOrchestrator(str(path), provider_name="base", optimize_pragma=False) as orch:
        with pytest.raises(ConfigurationError, match=r"duplicate.*o'brien.*0"):
            orch.fill_table("child", count=202, foreign_key_targets=targets(*keys, ("o'brien", "0")), batch_size=1)
        assert orch.get_row_count("child") == 0
