"""Payment task admission through the registered Web connection."""

from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING

import pytest
from fastapi.testclient import TestClient
from tests.sqlite_helpers import sqlite_connection

from sqlseed_web.app import create_app

if TYPE_CHECKING:
    from collections.abc import Iterator

SCENARIO = Path(__file__).resolve().parents[3] / "examples" / "scenario_lab"


@contextmanager
def connected(client: TestClient, target: str) -> Iterator[str]:
    result = client.post("/api/connections", json={"db_path": target, "provider": "base"})
    assert result.status_code == 200, result.text
    connection_id = result.json()["conn_id"]
    try:
        yield connection_id
    finally:
        assert client.delete(f"/api/connections/{connection_id}").status_code == 200


@pytest.fixture
def business_db(tmp_path: Path) -> Path:
    from examples.scenario_lab.build import build_database

    path = tmp_path / "orders.db"
    build_database(path)
    with sqlite_connection(path) as db:
        db.executescript((SCENARIO / "payment_orders.sql").read_text())
    return path


def test_fulfillment_schema_browsable_while_generation_is_limited(business_db: Path) -> None:
    with TestClient(create_app()) as client, connected(client, str(business_db)) as connection_id:
        result = client.get(f"/api/workbench/connections/{connection_id}/schema")
        assert result.status_code == 200, result.text
        schema = result.json()
        orders = next(table for table in schema["tables"] if table["name"] == "orders")
        assert any(
            fk["columns"] == ["tenant_id", "customer_id", "shipping_address_id"] for fk in orders["foreign_keys"]
        )
        assert orders["mapping_error"]
        response = client.post(
            "/api/workbench/check",
            json={
                "conn_id": connection_id,
                "schema_hash": schema["schema_hash"],
                "document": {"provider": "base", "tables": [{"name": "orders", "count": 1}]},
            },
        )
        assert response.status_code == 200
        assert not response.json()["ok"]


def test_payment_state_reads_full_keys_and_marks_existing_captures(business_db: Path) -> None:
    huge = 2**53 + 1
    with sqlite_connection(business_db) as db:
        db.execute("PRAGMA defer_foreign_keys=ON")
        db.execute("UPDATE orders SET id=? WHERE id=92501", (huge,))
        db.execute("UPDATE order_items SET order_id=? WHERE order_id=92501", (huge,))
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
    with TestClient(create_app()) as client, connected(client, str(business_db)) as connection_id:
        result = client.get(f"/api/workbench/payments/{connection_id}/state")
        assert result.status_code == 200, result.text
        body = result.json()
        assert body["compatible"] and body["blocked"] is None
        rows = body["orders"]
        assert [(row["tenant_id"], row["order_id"]) for row in rows[:3]] == [
            ("1", "91001"),
            ("1", "91002"),
            ("2", "92001"),
        ]
        assert any(row["order_id"] == str(huge) and row["eligible"] for row in rows)
        assert len([row for row in rows if not row["eligible"] and row["reason"]]) == 2
        assert [rule["id"] for rule in body["rules"]] == ["ORD-v1"]
        pages = []
        for offset in range(0, len(rows), 2):
            page = client.get(f"/api/workbench/payments/{connection_id}/orders?limit=2&offset={offset}").json()
            assert page["has_more"] is (offset + 2 < len(rows))
            pages.extend(page["orders"])
        assert sorted(row["order_id"] for row in pages) == sorted(row["order_id"] for row in rows)


def test_payment_state_reports_incompatible_targets(tmp_path: Path) -> None:
    with TestClient(create_app()) as client:
        for target in (":memory:", str(tmp_path / "empty.db")):
            with connected(client, target) as connection_id:
                result = client.get(f"/api/workbench/payments/{connection_id}/state")
                assert result.status_code == 200
                body = result.json()
                assert body["blocked"] and not body["compatible"] and body["orders"] == []
                if target != ":memory:":
                    assert "orders" in body["blocked"]
        assert client.get("/api/workbench/payments/missing/state").status_code == 404


@pytest.mark.parametrize(
    ("declarations", "reason"),
    [
        ([("ORD-v1", "single", "one per order")], None),
        ([("ORD-v2", "split", "installments")], "split"),
        ([("ORD-v2", "split", "installments"), ("ORD-v2B", "single", "one only")], "conflict"),
        ([("unknown", "single", "unsigned")], "invalid_rules"),
        ([], "invalid_rules"),
    ],
)
def test_declared_rules_fail_closed(
    business_db: Path, declarations: list[tuple[str, str, str]], reason: str | None
) -> None:
    with sqlite_connection(business_db) as db:
        db.execute("CREATE TABLE sqlseed_payment_rules(rule_id TEXT, collection_mode TEXT, source_text TEXT)")
        db.executemany("INSERT INTO sqlseed_payment_rules VALUES(?,?,?)", declarations)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as connection_id:
        result = client.get(f"/api/workbench/payments/{connection_id}/state").json()
        assert result["compatible"] is (reason is None)
        if reason:
            assert result["blocked_key"] == "backend.payments." + reason
        assert [r["source_text"] for r in result["rules"]] == [entry[2] for entry in declarations]
        for policy in result["rules"]:
            source = client.get(policy["source"])
            assert source.headers["content-type"].startswith("text/plain")
            assert source.text == policy["source_text"]
    with sqlite_connection(business_db) as db:
        assert db.execute("SELECT count(*) FROM payments").fetchone() == (2,)


@pytest.mark.parametrize(
    ("before", "after", "reason"),
    [
        ("UNIQUE(tenant_id,payment_no)", "UNIQUE(payment_no)", "missing_unique"),
        (
            "FOREIGN KEY(tenant_id,order_id) REFERENCES orders(tenant_id,id)",
            "FOREIGN KEY(order_id) REFERENCES orders(id)",
            "missing_fk",
        ),
        ("amount_cents INTEGER NOT NULL", "amount_cents TEXT NOT NULL", "integer_column"),
    ],
)
def test_incompatible_payment_contract_blocks(tmp_path: Path, before: str, after: str, reason: str) -> None:
    path = tmp_path / "incompatible.db"
    schema = (SCENARIO / "schema.sql").read_text()
    start, sql = schema.split("CREATE TABLE payments (", 1)
    assert before in sql
    with sqlite_connection(path) as db:
        db.executescript(start + "CREATE TABLE payments (" + sql.replace(before, after, 1))
    with TestClient(create_app()) as client, connected(client, str(path)) as connection_id:
        result = client.get(f"/api/workbench/payments/{connection_id}/state").json()
        assert result["blocked_key"] == "backend.payments." + reason
        assert result["orders"] == []
