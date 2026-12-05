"""The workbench validates and executes real SQLite plans without AI."""

from __future__ import annotations

import json
import sys
import threading
import time
import traceback
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Any

import pytest
from tests.sqlite_helpers import sqlite_connection

from sqlseed_web.state import Connection, UIState

from .workbench_test_helpers import parent_child_document

if TYPE_CHECKING:
    from types import TracebackType

    from sqlseed_web.workbench_store import WorkspaceStore


class _RunPlanRegistry(UIState):
    """Own the actual worker and its connection without replacing runtime startup."""

    def __init__(self) -> None:
        """Track worker ownership and failures independently of persisted job state."""
        super().__init__()
        self.worker_started = threading.Event()
        self.worker: threading.Thread | None = None
        self.worker_errors: list[BaseException] = []

    @contextmanager
    def job_completion(self, job_id: str) -> Iterator[None]:
        """Close the worker's connection while retaining generation and cleanup errors."""
        self.worker = threading.current_thread()
        self.worker_started.set()
        with ExitStack() as ownership:
            # Record generation and cleanup failures separately so cleanup
            # cannot replace the original exception returned to the test.
            ownership.push(self._record_error)
            ownership.callback(lambda: self.close_connection(self.job_snapshot(job_id).conn_id))
            ownership.push(self._record_error)
            with super().job_completion(job_id):
                yield

    def _record_error(
        self, _error_type: type[BaseException] | None, error: BaseException | None, _traceback: TracebackType | None
    ) -> bool:
        """Capture worker exceptions for re-raising on the test thread after shutdown."""
        if error is not None:
            # Re-raise in the test after worker exit, including control errors.
            self.worker_errors.append(error)
        return error is not None

    def wait_for_worker(self, timeout: float) -> bool:
        """Wait for thread publication and exit within one shared timeout budget."""
        deadline = time.monotonic() + timeout
        if not self.worker_started.wait(timeout):
            return False
        if (worker := self.worker) is None:
            raise RuntimeError("Worker started without publishing its thread")
        worker.join(max(0.0, deadline - time.monotonic()))
        return not worker.is_alive()


def _run_plan_snapshot(registry: _RunPlanRegistry, store: WorkspaceStore, run_id: str) -> dict[str, Any]:
    """Report persisted stages and stack names, never frame locals or SQL values."""
    saved = store.get_run(run_id)
    worker = registry.worker
    frame = sys._current_frames().get(worker.ident) if worker is not None else None
    return {
        "run_id": run_id,
        "status": saved["status"],
        "phase": "validation" if saved["status"] == "queued" else saved["status"],
        "tables": {table["name"]: table["status"] for table in saved["tables"]},
        "jobs": {job.job_id: job.status for job in registry.recent_jobs()},
        "worker_alive": worker is not None and worker.is_alive(),
        "worker_stack": [entry.name for entry in traceback.extract_stack(frame)] if frame is not None else [],
    }


@pytest.fixture(name="connection")
def fixture_connection(tmp_path: Path) -> Iterator[Connection]:
    path = tmp_path / "workbench.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE parents (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE);"
            "CREATE TABLE children (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER NOT NULL "
            "REFERENCES parents(id), amount INTEGER NOT NULL, doubled INTEGER NOT NULL);"
            "CREATE TABLE later (id INTEGER PRIMARY KEY, value INTEGER NOT NULL);"
        )
    registry = UIState()
    conn = registry.add_connection(str(path), provider="base")
    yield conn
    registry.close_connection(conn.conn_id)


def document() -> dict[str, Any]:
    return parent_child_document("faker")


def test_empty_planned_parent_passes_check_but_preview_is_explicitly_partial(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    schema = inspect_connection(connection)
    result = check_document(connection, document(), schema["schema_hash"], preview=True)
    assert result["ok"], result
    assert result["order"] == ["parents", "children"]
    assert result["layers"] == [["parents"], ["children"]]
    assert result["preview_complete"] is False
    assert result["samples"]["parents"]
    assert result["samples"].get("children", []) == []
    assert any(issue["code"] == "preview_requires_parent" for issue in result["issues"])
    assert connection.orchestrator.get_row_count("parents") == 0
    assert connection.orchestrator.get_row_count("children") == 0


@pytest.mark.parametrize("section", ["root", "table"])
def test_unknown_config_fields_do_not_silently_disappear(connection: Connection, section: str) -> None:
    from sqlseed_web.workbench_runtime import WorkbenchError, normalize_document

    config = document()
    if section == "root":
        config["silent_typo"] = True
    else:
        config["tables"][0]["silent_typo"] = True
    with pytest.raises(WorkbenchError, match="silent_typo"):
        normalize_document(connection, config)


def test_invalid_target_generator_column_and_schema_are_rejected(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import WorkbenchError, check_document, normalize_document
    from sqlseed_web.workbench_schema import inspect_connection

    wrong_target = {**document(), "db_path": "/other.db"}
    with pytest.raises(WorkbenchError, match="目标"):
        normalize_document(connection, wrong_target)
    schema = inspect_connection(connection)
    config = document()
    config["tables"][0]["columns"] = [{"name": "gone", "generator": "imaginary"}]
    result = check_document(connection, config, schema["schema_hash"])
    assert not result["ok"]
    codes = {issue["code"] for issue in result["issues"]}
    assert {"unknown_generator", "unknown_column"} <= codes
    stale = check_document(connection, document(), "old hash")
    assert not stale["ok"]
    assert any(issue["code"] == "schema_changed" for issue in stale["issues"])


def test_not_null_empty_parent_outside_plan_blocks(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    config = document()
    config["tables"] = config["tables"][:1]
    result = check_document(connection, config, inspect_connection(connection)["schema_hash"])
    assert not result["ok"]
    assert any(issue["code"] == "missing_parent_source" for issue in result["issues"])


def run_plan(
    conn: Connection,
    config: dict[str, Any],
    tmp_path: Path,
    *,
    timeout: float = 60,
    cleanup_timeout: float = 30,
) -> dict[str, Any]:
    """Wait for actual worker exit and retain a bounded, separately reported cleanup grace."""
    from sqlseed_web.workbench_runtime import check_document, normalize_document, start_run
    from sqlseed_web.workbench_schema import inspect_connection
    from sqlseed_web.workbench_store import WorkspaceStore

    # Real Windows schema checks alone can take 8-10 seconds and the complete
    # 26-table worker 11-14 seconds. This is an I/O completion budget, not a
    # performance gate; explicit short deadlines below still exercise failure.
    registry = _RunPlanRegistry()
    worker_conn = registry.add_connection(conn.target, provider="base")
    try:
        store = WorkspaceStore(tmp_path / "history.db")
        schema = inspect_connection(worker_conn)
        normalized = normalize_document(worker_conn, config)
        draft = store.save_draft(
            {
                "name": "plan",
                "target_key": schema["target_key"],
                "target_label": schema["target_label"],
                "document": normalized,
                "schema_hash": schema["schema_hash"],
                "view_state": {},
            }
        )
        check = check_document(worker_conn, normalized, schema["schema_hash"])
        assert check["ok"], check
        run = start_run(
            worker_conn.conn_id,
            draft["id"],
            draft["revision"],
            schema["schema_hash"],
            check["config_hash"],
            registry=registry,
            store=store,
        )
        if not registry.wait_for_worker(timeout):
            at_deadline = _run_plan_snapshot(registry, store, run["id"])
            # Timeout remains a test failure even when this grace drains the
            # worker. A truly stuck daemon retains ownership until it exits;
            # closing a connection still used by that thread would be unsafe.
            drained = registry.wait_for_worker(cleanup_timeout)
            after_cleanup = _run_plan_snapshot(registry, store, run["id"])
            pytest.fail(
                f"run exceeded {timeout:g}s; at_deadline={json.dumps(at_deadline)}; "
                f"cleanup_drained={drained} after {cleanup_timeout:g}s grace; "
                f"after_cleanup={json.dumps(after_cleanup)}"
            )
        if registry.worker_errors:
            raise registry.worker_errors[0]
        saved = store.get_run(run["id"])
        assert saved["status"] in {"done", "error"}, _run_plan_snapshot(registry, store, run["id"])
        assert all(job.status != "running" for job in registry.recent_jobs())
        return saved
    finally:
        # Preflight/startup failures have no worker to perform cleanup. An
        # active worker owns its own finally block, including after a timeout.
        if registry.worker is None and all(job.status != "running" for job in registry.recent_jobs()):
            registry.close_connection(worker_conn.conn_id)


def test_run_executes_saved_parent_first_plan_with_derived_columns(connection: Connection, tmp_path: Path) -> None:
    run = run_plan(connection, document(), tmp_path)
    assert run["status"] == "done", run
    assert run["rows_inserted"] == 7
    assert [table["name"] for table in run["tables"]] == ["parents", "children"]
    with sqlite_connection(connection.target) as db:
        assert (
            db.execute(
                "SELECT COUNT(*) FROM children JOIN parents ON parents.id = children.parent_id WHERE "
                "amount=7 AND doubled=14"
            ).fetchone()[0]
            == 4
        )
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_partial_failure_stops_later_tables_and_reports_committed_batches(
    connection: Connection, tmp_path: Path
) -> None:
    with sqlite_connection(connection.target) as db:
        db.executescript(
            "CREATE TRIGGER reject_later BEFORE INSERT ON parents WHEN (SELECT COUNT(*) FROM "
            "parents) >= 2 BEGIN SELECT RAISE(ABORT, 'second batch rejected'); END;"
        )
    config = document()
    config["tables"][1].update(count=4, batch_size=2)
    config["tables"].append({"name": "later", "count": 1})
    run = run_plan(connection, config, tmp_path)
    assert run["status"] == "error", run
    assert run["rows_inserted"] == 2
    by_name = {table["name"]: table for table in run["tables"]}
    assert by_name["parents"]["rows_inserted"] == 2
    assert by_name["parents"]["batch_count"] == 1
    assert by_name["children"]["status"] == "not_run"
    assert by_name["later"]["status"] == "not_run"


def test_export_removes_password_without_changing_document(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import export_document

    conn = Connection(
        "url", "postgresql://user:private@db.local/example?sslpassword=hidden", "base", "en_US", connection.orchestrator
    )
    exported = export_document(conn, document())
    assert exported["credentials_omitted"] is True
    assert "private" not in exported["json"]
    assert "hidden" not in exported["json"]


def test_cross_table_cycle_and_column_cycle_are_rejected(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.executescript(
            "CREATE TABLE a(id INTEGER PRIMARY KEY, bid INTEGER REFERENCES b(id)); CREATE TABLE "
            "b(id INTEGER PRIMARY KEY, aid INTEGER REFERENCES a(id));"
        )
    schema = inspect_connection(connection)
    cycle = check_document(connection, {"tables": [{"name": "a"}, {"name": "b"}]}, schema["schema_hash"])
    assert any(issue["code"] == "cross_table_cycle" for issue in cycle["issues"])
    config = document()
    config["tables"][0]["columns"] = [
        {"name": "amount", "derive_from": "doubled", "expression": "value"},
        {"name": "doubled", "derive_from": "amount", "expression": "value"},
    ]
    derived = check_document(connection, config, schema["schema_hash"])
    assert not derived["ok"]
    assert any(issue["code"] == "generation_invalid" for issue in derived["issues"])


def test_association_cycle_identifies_exact_fields_without_physical_foreign_keys(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.executescript(
            'CREATE TABLE assoc_a(id INTEGER PRIMARY KEY, "link,value" INTEGER);'
            'CREATE TABLE assoc_b(id INTEGER PRIMARY KEY, "link,value" INTEGER);'
        )
    config = {
        "provider": "base",
        "tables": [{"name": "assoc_a"}, {"name": "assoc_b"}],
        "associations": [
            {"source_table": source, "source_column": "id", "column_name": "link,value", "target_tables": [target]}
            for source, target in (("assoc_a", "assoc_b"), ("assoc_b", "assoc_a"))
        ],
    }
    checked = check_document(connection, config, inspect_connection(connection)["schema_hash"])
    cycle = next(issue for issue in checked["issues"] if issue["code"] == "cross_table_cycle")
    assert not checked["ok"]
    assert cycle["tables"] == ["assoc_a", "assoc_b"]
    assert cycle["edge_ids"] == []
    assert cycle["references"] == [
        {"table": target, "columns": ["link,value"], "source_table": source, "source_columns": ["id"]}
        for source, target in (("assoc_a", "assoc_b"), ("assoc_b", "assoc_a"))
    ]


def test_router_draft_roundtrip_and_stale_revision_returns_conflict(
    connection: Connection, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from sqlseed_web import workbench
    from sqlseed_web.workbench_store import WorkspaceStore

    registry = UIState()
    conn = registry.add_connection(connection.target, provider="base")
    store = WorkspaceStore(tmp_path / "router.db")
    monkeypatch.setattr(workbench, "state", registry)
    monkeypatch.setattr(workbench, "get_store", lambda: store)
    app = FastAPI()
    app.include_router(workbench.router)
    with TestClient(app, raise_server_exceptions=False) as client:
        schema = client.get(f"/api/workbench/connections/{conn.conn_id}/schema").json()
        body = {"conn_id": conn.conn_id, "name": "draft", "document": document(), "schema_hash": schema["schema_hash"]}
        saved = client.post("/api/workbench/drafts", json=body)
        assert saved.status_code == 200, saved.text
        draft = saved.json()
        assert "url" not in draft["document"]
        changed = client.put(f"/api/workbench/drafts/{draft['id']}", json={**body, "revision": draft["revision"]})
        assert changed.status_code == 200, changed.text
        stale = client.put(f"/api/workbench/drafts/{draft['id']}", json={**body, "revision": draft["revision"]})
        assert stale.status_code == 409, stale.text
        check = client.post(
            "/api/workbench/check",
            json={"conn_id": conn.conn_id, "document": document(), "schema_hash": schema["schema_hash"]},
        ).json()
        denied = client.post(
            "/api/workbench/runs",
            json={
                "conn_id": conn.conn_id,
                "draft_id": draft["id"],
                "revision": draft["revision"],
                "schema_hash": schema["schema_hash"],
                "config_hash": check["config_hash"],
            },
        )
        assert denied.status_code == 409, denied.text
        invalid = client.post(
            "/api/workbench/parse", json={"conn_id": conn.conn_id, "text": "tables: [{}]\nunknown_root: true"}
        )
        assert invalid.status_code == 422
    registry.close_connection(conn.conn_id)


def test_deferred_child_still_validates_independent_generators(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    config = document()
    config["tables"][0]["columns"][0]["params"] = {"nonexistent_parameter": 1}
    checked = check_document(connection, config, inspect_connection(connection)["schema_hash"])
    assert not checked["ok"], checked
    assert any(issue.get("table") == "children" and issue["severity"] == "error" for issue in checked["issues"])


def test_errors_remove_query_credentials() -> None:
    from sqlseed_web.workbench_runtime import public_error

    message = public_error(
        ValueError("postgresql://user:hidden@localhost/db?sslpassword=example-secret&access_token=another-secret")
    )
    assert "hidden" not in message
    assert "example-secret" not in message
    assert "another-secret" not in message


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        (
            "postgresql+psycopg://user:private@db.local/app?mode=fast&sslpassword=hidden",
            "postgresql+psycopg://***@db.local/app?mode=fast&sslpassword=***",
        ),
        ("https://user:private@api.example/v1?access_token=hidden", "https://***@api.example/v1?access_token=***"),
        (
            "postgresql://user:raw/slash ?password@db.local/app?%61pi_key=hidden&mode=fast",
            "postgresql://***@db.local/app?%61pi_key=***&mode=fast",
        ),
        ("?password?junk=hidden&mode=fast", "?password?junk=***&mode=fast"),
        ("?x=1?password=hidden&mode=fast", "?x=1?password=***&mode=fast"),
        ("?x=1?password=hidden?other=value&mode=fast", "?x=1?password=***&mode=fast"),
        # Quotes and spaces can belong to a secret, so ambiguous suffixes are
        # hidden rather than treated as the start of a public diagnostic.
        ("?password=before?junk'??token=after", "?password=***"),
        ("?credential='raw secret'&mode=fast", "?credential=***&mode=fast"),
        ("postgresql://user:first://second@db.example/app", "postgresql://***@db.example/app"),
        ("?credentİal=hidden&mode=fast", "?credentİal=***&mode=fast"),
    ],
)
def test_error_redaction_preserves_urls_and_query_boundaries(message: str, expected: str) -> None:
    from sqlseed_web.workbench_runtime import public_error

    assert public_error(ValueError(message)) == expected


@pytest.mark.parametrize(
    ("template", "redacted"),
    [
        ("https://user:{password}@api.example/v1", "https://***@api.example/v1"),
        (
            "postgresql://db.local/app?sslpassword={password}&mode=fast",
            "postgresql://db.local/app?sslpassword=***&mode=fast",
        ),
    ],
)
def test_error_redaction_precedes_truncation(template: str, redacted: str) -> None:
    from sqlseed_web.workbench_runtime import public_error

    prefix = "context " * 230
    suffix = " trailing detail" * 40
    message = prefix + template.format(password="long-password-" * 400) + suffix
    expected = (prefix + redacted + suffix)[:2000]
    assert public_error(ValueError(message)) == expected


def test_error_redaction_keeps_sqlalchemy_parameter_dumps_private() -> None:
    from sqlalchemy.exc import StatementError

    from sqlseed_web.workbench_runtime import public_error

    error = StatementError(
        "database failed", "SELECT :value", {"value": "private parameter"}, ValueError("connection lost")
    )
    assert public_error(error) == "connection lost"
    assert (
        public_error(ValueError("connection lost\n[SQL: SELECT private]\n[parameters: private]")) == "connection lost"
    )


@pytest.mark.parametrize("message", ["?" * 16000, ("?" * 4000 + "&") * 4], ids=["single-key", "multiple-keys"])
def test_error_redaction_handles_long_query_fragments_promptly(message: str) -> None:
    from sqlseed_web.workbench_runtime import public_error

    started = time.perf_counter()
    result = public_error(ValueError(message))
    elapsed = time.perf_counter() - started
    assert result == message[:2000]
    assert elapsed < 2, f"Redacting an incomplete query took {elapsed:.2f}s"


def test_long_unknown_field_is_rejected_promptly_over_http(
    connection: Connection, monkeypatch: pytest.MonkeyPatch
) -> None:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from sqlseed_web import workbench
    from sqlseed_web.workbench_schema import inspect_connection

    registry = UIState()
    conn = registry.add_connection(connection.target, provider="base")
    monkeypatch.setattr(workbench, "state", registry)
    app = FastAPI()
    app.include_router(workbench.router)
    config = document()
    config["a" * 16000] = True
    body = {"conn_id": conn.conn_id, "schema_hash": inspect_connection(conn)["schema_hash"], "document": config}
    try:
        with TestClient(app) as client:
            started = time.perf_counter()
            response = client.post("/api/workbench/check", json=body)
            elapsed = time.perf_counter() - started
        assert response.status_code == 200
        checked = response.json()
        assert not checked["ok"]
        assert checked["issues"][0]["code"] == "unknown_field"
        assert len(checked["issues"][0]["message"]) == 2000
        assert elapsed < 2, f"Rejecting an unknown field took {elapsed:.2f}s"
    finally:
        registry.close_connection(conn.conn_id)


def test_check_catches_derived_null_and_unique_exhaustion(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.execute("INSERT INTO parents(code) VALUES ('existing')")
    schema = inspect_connection(connection)
    config = document()
    config["tables"][0]["columns"][1]["expression"] = "None"
    null_result = check_document(connection, config, schema["schema_hash"])
    assert not null_result["ok"], null_result
    assert any(issue["code"] == "not_null_sample" for issue in null_result["issues"])
    config["tables"] = [
        {
            "name": "parents",
            "count": 10,
            "columns": [{"name": "code", "generator": "choice", "params": {"choices": ["same"]}}],
        }
    ]
    unique_result = check_document(connection, config, schema["schema_hash"])
    assert not unique_result["ok"], unique_result


def test_check_hash_changes_when_parent_values_change_at_same_row_count(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.execute("INSERT INTO parents(id, code) VALUES (1, 'existing')")
    schema = inspect_connection(connection)
    before = check_document(connection, document(), schema["schema_hash"])
    with sqlite_connection(connection.target) as db:
        db.execute("UPDATE parents SET id=2")
    after = check_document(connection, document(), schema["schema_hash"])
    assert before["ok"]
    assert after["ok"]
    assert before["config_hash"] != after["config_hash"]


def test_sanitized_export_can_be_parsed_again(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import export_document, parse_document

    conn = Connection(
        "url", "postgresql://user:private@db.local/example?sslpassword=hidden", "base", "en_US", connection.orchestrator
    )
    exported = export_document(conn, document())
    parsed = parse_document(conn, exported["yaml"])
    assert parsed["tables"][0]["name"] == "children"
    assert "url" not in parsed


def test_store_run_atomically_requires_current_saved_revision(connection: Connection, tmp_path: Path) -> None:
    from sqlseed_web.workbench_runtime import normalize_document
    from sqlseed_web.workbench_schema import inspect_connection
    from sqlseed_web.workbench_store import RevisionConflict, WorkspaceStore

    store = WorkspaceStore(tmp_path / "revision.db")
    schema = inspect_connection(connection)
    payload = {
        "name": "plan",
        "target_key": schema["target_key"],
        "target_label": schema["target_label"],
        "schema_hash": schema["schema_hash"],
        "document": normalize_document(connection, document()),
        "view_state": {},
    }
    draft = store.save_draft(payload)
    store.save_draft(payload, draft_id=draft["id"], expected_revision=draft["revision"])
    with pytest.raises(RevisionConflict):
        store.create_run(
            {**payload, "draft_id": draft["id"], "revision": draft["revision"], "tables": []},
            require_current_draft=True,
        )
    assert store.list_runs() == []


def test_per_column_provider_cannot_silently_override_global_provider(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    config = document()
    config["tables"][0]["columns"][0]["provider"] = "base"
    checked = check_document(connection, config, inspect_connection(connection)["schema_hash"])
    assert not checked["ok"]
    assert any(issue["code"] == "column_provider_not_supported" for issue in checked["issues"])


@pytest.mark.parametrize(("mapping_mode", "expected"), [("exact", 33), ("pattern", 44), ("explicit", 55)])
def test_saved_associations_and_custom_mappings_reach_core(
    connection: Connection, tmp_path: Path, mapping_mode: str, expected: int
) -> None:
    with sqlite_connection(connection.target) as db:
        db.execute("CREATE TABLE associated (id INTEGER PRIMARY KEY, code_ref TEXT NOT NULL, marker INTEGER NOT NULL)")
    config = {
        "provider": "faker",
        "locale": "en_US",
        "optimize_pragma": False,
        "custom_column_mappings": {
            "exact": {"marker": {"generator": "integer", "params": {"min_value": 33, "max_value": 33}}}
        },
        "associations": [
            {
                "column_name": "code_ref",
                "source_table": "parents",
                "source_column": "code",
                "target_tables": ["associated"],
            }
        ],
        "tables": [
            {"name": "associated", "count": 4},
            {"name": "parents", "count": 3, "columns": [{"name": "code", "generator": "uuid"}]},
        ],
    }
    config["custom_column_mappings"]["pattern"] = [
        {"pattern": "^marker$", "generator": "integer", "params": {"min_value": 44, "max_value": 44}}
    ]
    if mapping_mode == "pattern":
        config["custom_column_mappings"]["exact"] = {}
    if mapping_mode == "explicit":
        config["tables"][0]["columns"] = [
            {"name": "marker", "generator": "integer", "params": {"min_value": 55, "max_value": 55}}
        ]
    run = run_plan(connection, config, tmp_path)
    assert run["status"] == "done", run
    with sqlite_connection(connection.target) as db:
        assert (
            db.execute(
                "SELECT COUNT(*) FROM associated JOIN parents ON associated.code_ref = parents.code WHERE marker=?",
                (expected,),
            ).fetchone()[0]
            == 4
        )


def test_nullable_self_reference_is_supported(connection: Connection, tmp_path: Path) -> None:
    with sqlite_connection(connection.target) as db:
        db.execute(
            "CREATE TABLE nodes (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES nodes(id), label TEXT NOT NULL)"
        )
    run = run_plan(
        connection,
        {
            "provider": "faker",
            "tables": [{"name": "nodes", "count": 10, "columns": [{"name": "label", "generator": "word"}]}],
        },
        tmp_path,
    )
    assert run["status"] == "done", run
    with sqlite_connection(connection.target) as db:
        assert db.execute("SELECT COUNT(*) FROM nodes").fetchone()[0] == 10
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []


def test_source_check_explains_existing_parent_without_exposing_its_values(connection: Connection) -> None:
    from sqlseed_web.workbench_runtime import check_document
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.execute("INSERT INTO parents(code) VALUES ('private-parent-value')")
    config = document()
    config["tables"] = config["tables"][:1]
    schema = inspect_connection(connection)
    result = check_document(connection, config, schema["schema_hash"])
    assert result["ok"], result
    source = result["sources"][0]
    assert source == {
        "table": "children",
        "column": "parent_id",
        "source_table": "parents",
        "source_columns": ["id"],
        "has_values": True,
        "row_count": 1,
        "selected": False,
        "nullable": False,
    }
    assert "private-parent-value" not in str(result["sources"])


@pytest.mark.parametrize("source_state", ["planned", "existing", "unselected", "missing", "unreadable"])
def test_association_preflight_preserves_source_boundaries(
    connection: Connection, monkeypatch: pytest.MonkeyPatch, source_state: str
) -> None:
    from sqlseed_web import workbench_runtime
    from sqlseed_web.workbench_schema import inspect_connection

    with sqlite_connection(connection.target) as db:
        db.execute("CREATE TABLE associated (id INTEGER PRIMARY KEY, code_ref TEXT NOT NULL, marker INTEGER NOT NULL)")
        if source_state == "existing":
            db.execute("INSERT INTO parents(code) VALUES ('private-source-value')")
    config: dict[str, Any] = {
        "provider": "base",
        "optimize_pragma": False,
        "associations": [
            {
                "column_name": "code_ref",
                "source_table": "parents",
                "source_column": "missing" if source_state == "missing" else "code",
                "target_tables": ["associated"],
            }
        ],
        "tables": [
            {
                "name": "associated",
                "count": 2,
                "columns": [{"name": "marker", "generator": "integer", "params": {"min_value": 7, "max_value": 7}}],
            }
        ],
    }
    if source_state in {"planned", "unreadable"}:
        config["tables"].append({"name": "parents", "count": 2, "columns": [{"name": "code", "generator": "uuid"}]})
    if source_state == "unreadable":

        def fail_read(*_args: Any, **_kwargs: Any) -> list[dict[str, Any]]:
            raise RuntimeError("Source read failed")

        monkeypatch.setattr(workbench_runtime, "_source_values", fail_read)
    schema = inspect_connection(connection)
    before = Path(connection.target).read_bytes()
    checked = workbench_runtime.check_document(connection, config, schema["schema_hash"], preview=True)
    assert checked["ok"] is (source_state in {"planned", "existing"}), checked
    assert Path(connection.target).read_bytes() == before
    assert "private-source-value" not in str(checked["sources"])
    if source_state == "planned":
        assert checked["order"] == ["parents", "associated"]
        assert checked["preview_complete"] is False
        assert checked["samples"]["parents"]
        assert "associated" not in checked["samples"]
        assert any(issue["code"] == "preview_requires_parent" for issue in checked["issues"])
        # Deferring the relation must not skip validation of independent fields.
        config["tables"][0]["columns"][0]["params"] = {"min_value": 10, "max_value": 1}
        invalid = workbench_runtime.check_document(connection, config, schema["schema_hash"], preview=True)
        assert not invalid["ok"]
        assert any(issue["code"] == "generation_invalid" for issue in invalid["issues"])
        assert Path(connection.target).read_bytes() == before
    elif source_state == "existing":
        assert checked["preview_complete"] is True
        assert {row["code_ref"] for row in checked["samples"]["associated"]} == {"private-source-value"}
        assert {row["marker"] for row in checked["samples"]["associated"]} == {7}
    else:
        code = {
            "unselected": "missing_parent_source",
            "missing": "invalid_parent_source",
            "unreadable": "validation_failed",
        }
        assert any(issue["code"] == code[source_state] for issue in checked["issues"])


def test_web_yaml_ingestion_rejects_unsupported_exact_keys_before_a_run(connection: Connection) -> None:
    import yaml

    from sqlseed_web.api import YamlRequest, config_parse
    from sqlseed_web.workbench_runtime import check_document, normalize_document
    from sqlseed_web.workbench_schema import inspect_connection

    document = {
        "tables": [
            {"name": "later", "count": 1, "clear_before": True},
            {"name": "children", "count": 1, "foreign_key_targets": {"columns": ["t", "p"], "keys": [[2, 7]]}},
        ],
    }
    legacy_document = normalize_document(connection, {"tables": [{"name": "later", "count": 1}]})
    assert "foreign_key_targets" not in legacy_document["tables"][0]
    checked = check_document(connection, document, inspect_connection(connection)["schema_hash"])
    assert not checked["ok"]
    assert checked["issues"][0]["code"] == "foreign_key_targets_not_supported"
    legacy = config_parse(YamlRequest(yaml=yaml.safe_dump({"db_path": connection.target, **document})))
    assert not legacy["valid"]
    assert "foreign_key_targets" in legacy["error"]
    assert connection.orchestrator.get_row_count("children") == 0
