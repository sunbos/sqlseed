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


@pytest.fixture(autouse=True)
def isolated_workspace(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))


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


def wait_receipt(client: TestClient, base: str, run_id: str) -> dict:
    import time

    for _ in range(200):
        record = client.get(f"{base}/runs/{run_id}")
        assert record.status_code == 200, record.text
        value = record.json()
        if value["status"] not in {"queued", "running"}:
            return value
        time.sleep(0.025)
    pytest.fail("payment worker did not finish")


def test_reviewed_payment_write_replay_and_drift(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    with TestClient(create_app()) as client, connected(client, str(business_db)) as connection_id:
        base = f"/api/workbench/payments/{connection_id}"
        request = {"keys": [["1", "91001"], ["1", "91002"], ["2", "92001"]], "receipt": "detail"}
        created = client.post(f"{base}/plan", json=request)
        assert created.status_code == 200, created.text
        review = created.json()
        assert review["total_cents"] == 15864
        assert review["orders"][0]["tenant_id"] == "1"
        assert str(business_db) not in review["yaml"]
        run = client.post(f"{base}/apply", json={"id": review["id"]})
        assert run.status_code == 202, run.text
        receipt = wait_receipt(client, base, review["id"])
        assert receipt["status"] == "done", receipt
        assert receipt["committed_total_cents"] == 15864 and receipt["audit_ok"]
        assert client.post(f"{base}/apply", json={"id": review["id"]}).json()["id"] == review["id"]
        assert client.post(f"{base}/plan", json=request).status_code == 409
        with sqlite_connection(business_db) as db:
            assert db.execute("SELECT count(*) FROM payments").fetchone() == (5,)
            db.execute("UPDATE payments SET amount_cents=5801 WHERE order_id=91002")
        audited = client.get(f"{base}/runs/{review['id']}/verify").json()
        assert audited["total_cents"] == 15865 and audited["committed_total_cents"] == 15864
        assert [(row["order_id"], row["delta_cents"]) for row in audited["rows"] if not row["matched"]] == [
            ("91002", 1)
        ]
        assert client.get(f"{base}/runs/{review['id']}").json()["total_cents"] == 15864


THREE = {"keys": [["1", "91001"], ["1", "91002"], ["2", "92001"]], "receipt": "detail"}


def snapshot(path: Path) -> list[str]:
    with sqlite_connection(path) as db:
        return list(db.iterdump())


def test_cancel_invalid_keys_and_cross_connection_never_write(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    before = snapshot(business_db)
    with (
        TestClient(create_app()) as client,
        connected(client, str(business_db)) as connection_id,
        connected(client, str(business_db)) as alias,
    ):
        base = f"/api/workbench/payments/{connection_id}"
        assert client.post(f"{base}/apply", json={}).status_code == 422
        for keys in ([["2", "91001"]], [["1"]], [["1", "91001"], ["1", "91001"]], [[1, 2**53 + 1]], [["01", "91001"]]):
            assert client.post(f"{base}/plan", json={**THREE, "keys": keys}).status_code in {409, 422}
        first = client.post(f"{base}/plan", json=THREE).json()
        second = client.post(
            f"{base}/plan", json={**THREE, "draft_id": first["draft_id"], "revision": first["revision"]}
        ).json()
        assert second["revision"] == first["revision"] + 1
        assert client.post(f"{base}/apply", json={"id": first["id"]}).status_code in {404, 409}
        assert client.post(f"/api/workbench/payments/{alias}/apply", json={"id": second["id"]}).status_code == 409
        assert (
            client.post(
                f"{base}/plan", json={**THREE, "draft_id": first["draft_id"], "revision": first["revision"]}
            ).status_code
            == 409
        )
        assert client.post(f"{base}/cancel", json={"id": second["id"]}).status_code == 200
        assert client.post(f"{base}/apply", json={"id": second["id"]}).status_code in {404, 409}
    assert snapshot(business_db) == before


@pytest.mark.parametrize("mode", ["later_batch", "order_drift", "source_drift", "trigger_side_effect", "mismatch"])
def test_entire_payment_batch_rolls_back(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, mode: str
) -> None:
    from sqlseed_web import payment_execution

    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    with sqlite_connection(business_db) as db:
        if mode == "later_batch":
            db.execute("""CREATE TRIGGER reject_second BEFORE INSERT ON payments
            WHEN NEW.order_id=91002 AND EXISTS(SELECT 1 FROM payments WHERE order_id=91001)
            BEGIN SELECT RAISE(ABORT,'second insert failed'); END""")
        if mode == "trigger_side_effect":
            db.execute("""CREATE TRIGGER side_effect AFTER INSERT ON payments BEGIN
            UPDATE orders SET internal_note='unexpected' WHERE id=NEW.order_id; END""")
        if mode == "source_drift":
            db.execute("CREATE TABLE sqlseed_payment_rules(rule_id TEXT,collection_mode TEXT,source_text TEXT)")
            db.execute("INSERT INTO sqlseed_payment_rules VALUES('ORD-v1','single','first approval')")
    if mode == "mismatch":
        # Simulate a generator using the wrong amount; keep real Core/SQLite/reconciliation.
        original = payment_execution._document

        def wrong_amount(keys):
            config = original(keys)
            config["tables"][0]["columns"][0]["expression"] += " + 1"
            return config

        monkeypatch.setattr(payment_execution, "_document", wrong_amount)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as connection_id:
        base = f"/api/workbench/payments/{connection_id}"
        plan = client.post(f"{base}/plan", json=THREE).json()
        with sqlite_connection(business_db) as db:
            if mode == "order_drift":
                db.execute("UPDATE orders SET subtotal_cents=subtotal_cents+1 WHERE id=92001")
            if mode == "source_drift":
                db.execute("UPDATE sqlseed_payment_rules SET source_text='updated approval'")
        before = snapshot(business_db)
        assert client.post(f"{base}/apply", json={"id": plan["id"]}).status_code == 202
        outcome = wait_receipt(client, base, plan["id"])
        assert outcome["status"] == "error", outcome
        if mode == "mismatch":
            assert "对账" in outcome["error"]
        assert client.post(f"{base}/apply", json={"id": plan["id"]}).json()["status"] == "error"
    assert snapshot(business_db) == before


def test_concurrent_http_confirmations_and_second_set(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from concurrent.futures import ThreadPoolExecutor

    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = f"/api/workbench/payments/{conn}"
        plan = client.post(f"{base}/plan", json=THREE).json()
        with ThreadPoolExecutor(2) as pool:
            attempts = [pool.submit(client.post, f"{base}/apply", json={"id": plan["id"]}) for _ in range(2)]
            statuses = [future.result().status_code for future in attempts]
        assert statuses == [202, 202]
        assert wait_receipt(client, base, plan["id"])["committed_total_cents"] == 15864
        more = client.post(
            f"{base}/plan", json={"keys": [["2", "92501"], ["1", "91501"]], "receipt": "tenant_summary"}
        ).json()
        assert client.post(f"{base}/apply", json={"id": more["id"]}).status_code == 202
        assert wait_receipt(client, base, more["id"])["committed_total_cents"] == 6878
    with sqlite_connection(business_db) as db:
        assert db.execute(
            "SELECT count(*),sum(amount_cents) FROM payments WHERE payment_no LIKE 'P2-%'"
        ).fetchone() == (5, 22742)
        assert not db.execute("PRAGMA foreign_key_check").fetchall()


def test_large_ids_round_trip_through_core_and_yaml(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import yaml

    huge = 2**53 + 1
    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    with sqlite_connection(business_db) as db:
        db.execute("PRAGMA defer_foreign_keys=ON")
        db.execute("UPDATE orders SET id=? WHERE id=92501", (huge,))
        db.execute("UPDATE order_items SET order_id=? WHERE order_id=92501", (huge,))
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = f"/api/workbench/payments/{conn}"
        plan = client.post(f"{base}/plan", json={"keys": [["2", str(huge)]], "receipt": "detail"}).json()
        assert yaml.safe_load(plan["yaml"])["tables"][0]["foreign_key_targets"]["keys"] == [[2, huge]]
        assert client.post(f"{base}/apply", json={"id": plan["id"]}).status_code == 202
        result = wait_receipt(client, base, plan["id"])
        assert result["audit_ok"] and result["rows"][0]["order_id"] == str(huge)
    with sqlite_connection(business_db) as db:
        assert db.execute("SELECT order_id FROM payments WHERE payment_no=?", (f"P2-2-{huge}",)).fetchone() == (huge,)


def test_lost_workspace_receipt_preserves_uncertainty_and_readonly_reconciliation(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from sqlseed_web.workbench_store import WorkspaceStore

    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    original = WorkspaceStore.update_run

    def fail_receipt(self, run_id, changes):
        if "payment_receipt" in changes:
            raise OSError("disk unavailable after business commit")
        return original(self, run_id, changes)

    monkeypatch.setattr(WorkspaceStore, "update_run", fail_receipt)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = f"/api/workbench/payments/{conn}"
        plan = client.post(f"{base}/plan", json=THREE).json()
        assert client.post(f"{base}/apply", json={"id": plan["id"]}).status_code == 202
        unknown = wait_receipt(client, base, plan["id"])
        assert unknown["status"] == "interrupted" and unknown["committed"] is None
        assert client.post(f"{base}/apply", json={"id": plan["id"]}).json()["status"] == "interrupted"
        current = client.get(f"{base}/runs/{plan['id']}/verify").json()
        assert current["audit_ok"] and current["total_cents"] == 15864 and current["committed_total_cents"] is None
    with sqlite_connection(business_db) as db:
        assert db.execute("SELECT COUNT(*) FROM payments").fetchone() == (5,)


@pytest.mark.parametrize("stale", [True, False])
def test_failed_reselection_invalidates_only_current_approval(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, stale: bool
) -> None:
    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = f"/api/workbench/payments/{conn}"
        first = client.post(f"{base}/plan", json=THREE).json()
        draft = {"draft_id": first["draft_id"], "revision": first["revision"]}
        current = client.post(f"{base}/plan", json={**THREE, **draft}).json()
        revision = first["revision"] if stale else current["revision"]
        response = client.post(
            f"{base}/plan", json={**draft, "receipt": "detail", "keys": [["2", "91001"]], "revision": revision}
        )
        assert response.status_code == 409, response.text
        submitted = client.post(f"{base}/apply", json={"id": current["id"]})
        if stale:
            assert submitted.status_code == 202
            assert wait_receipt(client, base, current["id"])["committed_total_cents"] == 15864
        else:
            assert submitted.status_code in {404, 409}
        with sqlite_connection(business_db) as db:
            assert db.execute("SELECT COUNT(*) FROM payments").fetchone() == ((5 if stale else 2),)


def test_simultaneous_confirmation_during_reservation_before_run_is_durable(
    business_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event, Lock

    from sqlseed_web import payment_execution
    from sqlseed_web.workbench_store import WorkspaceStore

    monkeypatch.setenv("SQLSEED_WEB_WORKSPACE_PATH", str(tmp_path / "workspace.db"))
    reserved, contender = Event(), Event()
    original = WorkspaceStore.claim_payment_plan

    def paused_claim(self, *args):
        reserved.set()
        assert contender.wait(5)
        return original(self, *args)

    class ObservedLock:
        def __init__(self):
            self.lock = Lock()

        def __enter__(self):
            if self.lock.locked():
                contender.set()
            self.lock.acquire()

        def __exit__(self, *_):
            self.lock.release()

    monkeypatch.setattr(WorkspaceStore, "claim_payment_plan", paused_claim)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = f"/api/workbench/payments/{conn}"
        plan = client.post(f"{base}/plan", json=THREE).json()
        lock = ObservedLock()
        payment_execution._CLAIMS[plan["id"]] = lock
        with ThreadPoolExecutor(2) as pool:
            one = pool.submit(client.post, base + "/apply", json={"id": plan["id"]})
            assert reserved.wait(5)
            two = pool.submit(client.post, base + "/apply", json={"id": plan["id"]})
            replies = [one.result(), two.result()]
        assert [reply.status_code for reply in replies] == [202, 202]
        assert [reply.json()["id"] for reply in replies] == [plan["id"]] * 2
        assert wait_receipt(client, base, plan["id"])["committed_total_cents"] == 15864
    with sqlite_connection(business_db) as db:
        assert db.execute("SELECT count(*) FROM payments").fetchone() == (5,)


@contextmanager
def process_client(directory: Path) -> Iterator:
    """Start a fresh interpreter, UIState registry and WorkspaceStore against the same files."""
    import subprocess
    import sys
    import time

    import httpx

    port_file = directory / "http-port"
    port_file.unlink(missing_ok=True)
    cmd = """
import pathlib,socket,sys,uvicorn
with socket.socket() as server:
    server.bind(('127.0.0.1',0))
    server.listen(64)
    pathlib.Path(sys.argv[1]).write_text(str(server.getsockname()[1]))
    config=uvicorn.Config('sqlseed_web._application:create_app',factory=True,log_level='error')
    uvicorn.Server(config).run(sockets=[server])
"""
    with (directory / "server.log").open("ab") as log:
        process = subprocess.Popen([sys.executable, "-c", cmd, str(port_file)], stdout=log, stderr=log)
        try:
            for _ in range(400):
                assert process.poll() is None, (directory / "server.log").read_text()
                if port_file.exists() and (port := port_file.read_text()).isdigit():
                    url = "http://127.0.0.1:" + port
                    try:
                        with httpx.Client(base_url=url, trust_env=False, timeout=0.4) as ping:
                            if ping.get("/api/health").status_code == 200:
                                break
                    except httpx.TransportError:
                        pass
                time.sleep(0.05)
            else:
                pytest.fail("Web worker did not become ready")
            with httpx.Client(base_url=url, trust_env=False, timeout=10) as client:
                yield client
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=5)


def test_real_restart_recovers_facts_and_empty_reusable_templates(business_db: Path, tmp_path: Path) -> None:
    import yaml

    with process_client(tmp_path) as client, connected(client, str(business_db)) as conn:
        old = f"/api/workbench/payments/{conn}"
        review = client.post(old + "/plan", json=THREE).json()
        assert client.post(old + "/apply", json={"id": review["id"]}).status_code == 202
        submitted = wait_receipt(client, old, review["id"])
        pending = client.post(old + "/plan", json={"keys": [["2", "92501"]], "receipt": "detail"}).json()
    with sqlite_connection(business_db) as db:
        db.execute("UPDATE payments SET amount_cents=5801 WHERE order_id=91002")
    with (
        process_client(tmp_path) as client,
        connected(client, str(business_db)) as conn,
        connected(client, str(tmp_path / "other.db")) as other,
    ):
        base = f"/api/workbench/payments/{conn}"
        assert client.get(base + "/state").json()["active_run"] == review["id"]
        assert client.get(base + "/runs/" + review["id"]).json() == submitted
        assert client.post(base + "/apply", json={"id": review["id"]}).status_code == 409
        assert client.post(base + "/apply", json={"id": pending["id"]}).status_code in {404, 409}
        assert client.get(old + "/state").status_code == 404
        foreign = f"/api/workbench/payments/{other}"
        assert client.get(foreign + "/runs/" + review["id"]).status_code == 409
        assert client.get(foreign + "/drafts/" + review["draft_id"]).status_code == 409
        assert client.post(foreign + "/reuse", json={"run_id": review["id"]}).status_code == 409
        opened = client.get(base + "/drafts/" + review["draft_id"]).json()
        assert opened["keys"] == [] and opened["receipt"] == "detail"
        assert opened["reviewed_keys"] == THREE["keys"] and opened["count"] == 3 and opened["yaml"] == review["yaml"]
        by_run = client.post(base + "/reuse", json={"run_id": review["id"]}).json()
        assert by_run["keys"] == [] and by_run["draft_id"] != review["draft_id"]
        assert client.post(base + "/apply", json={"id": by_run["draft_id"]}).status_code in {404, 409}
        exported = client.get("/api/workbench/drafts/" + by_run["id"] + "/export").json()
        assert (
            yaml.safe_load(exported["yaml"])
            == exported["json"]
            == {"provider": "base", "optimize_pragma": False, "tables": []}
        )
        assert client.post(base + "/reuse", json={"draft_id": review["draft_id"], "revision": 123}).status_code == 409
        actual = client.post(
            base + "/reuse", json={"draft_id": review["draft_id"], "revision": review["revision"]}
        ).json()
        assert actual["keys"] == [] and actual["id"] != by_run["id"]
        ro = client.post(
            "/api/connections",
            json={"provider": "base", "url": "sqlite:///" + business_db.as_uri() + "?mode=ro&uri=true"},
        ).json()["conn_id"]
        try:
            readonly = f"/api/workbench/payments/{ro}"
            assert not client.get(readonly + "/state").json()["compatible"]
            audit = client.get(readonly + "/runs/" + review["id"] + "/verify").json()
            assert audit["committed_total_cents"] == 15864 and audit["total_cents"] == 15865
            assert client.get(readonly + "/runs/" + review["id"]).json() == submitted
        finally:
            client.delete("/api/connections/" + ro)
        next_review = client.post(
            base + "/plan",
            json={
                "keys": [["2", "92501"], ["1", "91501"]],
                "receipt": actual["receipt"],
                "draft_id": actual["id"],
                "revision": actual["revision"],
            },
        ).json()
        assert next_review["revision"] == actual["revision"] + 1 and next_review["total_cents"] == 6878
    with sqlite_connection(business_db) as db:
        assert db.execute("SELECT count(*) FROM payments").fetchone() == (5,)


def test_reconciliation_counts_captures_with_null_payment_id(tmp_path: Path) -> None:
    from sqlseed_web.payment_execution import reconcile
    from sqlseed_web.payment_scenario import _schema_block

    stamp = "2026-01-01 13:14:15"
    with sqlite_connection(tmp_path / "nullable.db") as db:
        db.executescript("""
            CREATE TABLE orders (id INTEGER PRIMARY KEY,tenant_id INTEGER NOT NULL,status TEXT,
                                 paid_at TEXT,total_cents INTEGER,UNIQUE(tenant_id,id));
            CREATE TABLE payments (id INT,tenant_id INTEGER,order_id INTEGER,payment_no TEXT,
                                   status TEXT,method TEXT,paid_at TEXT,amount_cents INTEGER,
                                   UNIQUE(tenant_id,payment_no),FOREIGN KEY(tenant_id,order_id) REFERENCES orders(tenant_id,id));
        """)
        db.execute("INSERT INTO orders VALUES(9,1,'paid',?,100)", (stamp,))
        db.executemany(
            "INSERT INTO payments VALUES(?,1,9,?,'captured','card',?,?)",
            [
                (1, "P2-1-9", stamp, 100),
                (None, "other", stamp, 50),
            ],
        )
        assert _schema_block(db) is None
        current = reconcile(
            db, {"orders": [{"tenant_id": "1", "order_id": "9", "amount_cents": 100, "paid_at": stamp}]}
        )
        assert not current["audit_ok"]
        assert (current["total_cents"], current["rows"][0]["delta_cents"], current["rows"][0]["matched"]) == (
            150,
            50,
            False,
        )


def test_current_draft_orders_include_missing_ineligible_and_beyond_first_page(business_db: Path) -> None:
    keys = [["2", "92501"], ["1", "91501"], ["1", "91002"]]
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = "/api/workbench/payments/" + conn
        review = client.post(base + "/plan", json={"keys": keys, "receipt": "detail"}).json()
        with sqlite_connection(business_db) as db:
            db.execute("UPDATE orders SET subtotal_cents=4510 WHERE id=92501")
            db.execute("""INSERT INTO payments(tenant_id,order_id,payment_no,method,amount_cents,status,paid_at)
                SELECT tenant_id,id,'late-capture','card',total_cents,'captured',paid_at FROM orders WHERE id=91501""")
            db.execute("DELETE FROM order_items WHERE order_id=91002")
            db.execute("DELETE FROM orders WHERE id=91002")
            db.executemany(
                """INSERT INTO orders(id,tenant_id,customer_id,shipping_address_id,order_no,status,
                ordered_at,promised_at,paid_at,subtotal_cents) VALUES(?,1,1021,1031,?,'paid',
                '2024-01-01 00:00:00','2024-02-01 00:00:00','2024-01-01 00:01:00',100)""",
                [(80000 + i, f"earlier-{i}") for i in range(102)],
            )
        initial = client.get(base + "/state").json()
        assert initial["has_more"] and not {row["order_id"] for row in initial["orders"]}.intersection(
            k[1] for k in keys
        )
        url = f"{base}/drafts/{review['draft_id']}"
        assert "reviewed_orders" not in client.get(url).json()
        draft = client.get(url, params={"include_orders": True}).json()
        assert draft["keys"] == [] and draft["reviewed_keys"] == keys
        rows = draft["reviewed_orders"]
        assert [[row["tenant_id"], row["order_id"]] for row in rows] == keys
        assert [(r["eligible"], r["amount_cents"]) for r in rows] == [(True, 4510), (False, 2371), (False, None)]
        assert [r["reason_key"] for r in rows[1:]] == ["backend.payments.captured", "backend.payments.missing_order"]


def test_accepted_payment_has_unknown_commit_until_receipt_is_durable(
    business_db: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from threading import Event

    from sqlseed_web.workbench_store import WorkspaceStore

    committed, release = Event(), Event()
    original = WorkspaceStore.update_run

    def delay_receipt(self, run_id, changes):
        if "payment_receipt" in changes:
            committed.set()
            assert release.wait(10)
        return original(self, run_id, changes)

    monkeypatch.setattr(WorkspaceStore, "update_run", delay_receipt)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn:
        base = "/api/workbench/payments/" + conn
        plan = client.post(base + "/plan", json=THREE).json()
        try:
            ack = client.post(base + "/apply", json={"id": plan["id"]}).json()
            assert ack["status"] == "queued" and ack["committed"] is None
            assert committed.wait(10)
            with sqlite_connection(business_db) as db:
                assert db.execute("SELECT count(*) FROM payments").fetchone() == (5,)
            now = client.get(base + "/runs/" + plan["id"]).json()
            replay = client.post(base + "/apply", json={"id": plan["id"]}).json()
            assert all(r["status"] == "running" and r["committed"] is None for r in (now, replay))
        finally:
            release.set()
        assert wait_receipt(client, base, plan["id"])["committed"] is True


def test_cancel_releases_pending_approval_while_connection_is_reading_schema(business_db: Path) -> None:
    """Leaving payments can cancel its plan while the general workbench is loading the same connection."""
    from sqlseed_web.state import state

    before = snapshot(business_db)
    with TestClient(create_app()) as client, connected(client, str(business_db)) as conn_id:
        base = f"/api/workbench/payments/{conn_id}"
        response = client.post(f"{base}/plan", json={"keys": [["1", "91001"]], "receipt": "detail"})
        assert response.status_code == 200, response.text
        identity = {"id": response.json()["id"]}
        with state.connection_operation(conn_id):
            cancelled = client.post(f"{base}/cancel", json=identity)
            assert cancelled.status_code == 200, cancelled.text
        assert client.post(f"{base}/apply", json=identity).status_code in {404, 409}
    assert snapshot(business_db) == before
