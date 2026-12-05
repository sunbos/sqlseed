"""Workspace transactions preserve reviewed payment intent across competing requests and restarts."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from sqlseed_web.workbench_store import RevisionConflict, WorkspaceStore


def payload() -> dict:
    return {
        "conn_id": "active",
        "target_key": "sqlite:target",
        "target_label": "ledger",
        "document": {"tables": [{"name": "payments", "count": 1}]},
        "schema_hash": "schema",
        "config_hash": "config",
        "name": "approved",
        "orders": [{"tenant_id": "1", "order_id": "91001"}],
        "receipt": "detail",
        "rule_id": "ORD-v1",
        "count": 1,
        "total_cents": 1299,
        "table": "payments",
        "mode": "append",
        "yaml": "tables: []\n",
    }


def test_claim_is_atomic_and_recovery_never_requeues_an_accepted_plan(tmp_path: Path) -> None:
    path = tmp_path / "workspace.sqlite3"
    store = WorkspaceStore(path)
    plan = store.save_payment_plan(payload())
    with pytest.raises(RevisionConflict):
        store.claim_payment_plan(plan["id"], "wrong-connection", plan["target_key"])
    with ThreadPoolExecutor(max_workers=2) as workers:
        claims = list(
            workers.map(lambda _: store.claim_payment_plan(plan["id"], "active", plan["target_key"]), range(2))
        )
    assert sorted(created for _, created in claims) == [False, True]
    assert all(run["payment_plan"] == plan for run, _ in claims)
    recovered = WorkspaceStore(path)
    run, claimed = recovered.claim_payment_plan(plan["id"], "active", plan["target_key"])
    assert not claimed and run["status"] == "interrupted" and run["row_counts_exact"] is False
    assert not recovered.list_payment_runs("unrelated-target")
    assert recovered.list_payment_runs(plan["target_key"]) == [run]


def test_replaced_cancelled_and_outdated_payment_plans_cannot_be_claimed(tmp_path: Path) -> None:
    store = WorkspaceStore(tmp_path / "workspace.sqlite3")
    first = store.save_payment_plan(payload())
    second = store.save_payment_plan(payload(), draft_id=first["draft_id"], expected_revision=first["revision"])
    assert second["revision"] == 2 and second["plan_hash"] != first["plan_hash"]
    with pytest.raises(KeyError):
        store.get_payment_plan(first["id"])
    with pytest.raises(RevisionConflict):
        store.cancel_payment_plan(second["id"], "different")
    assert store.get_payment_plan(second["id"]) == second
    store.rename_draft(second["draft_id"], "renamed", expected_revision=2)
    with pytest.raises(RevisionConflict):
        store.claim_payment_plan(second["id"], "active", "sqlite:target")
    store.cancel_payment_plan(second["id"], "active")
    with pytest.raises(KeyError):
        store.claim_payment_plan(second["id"], "active", "sqlite:target")
    assert store.list_runs() == []


def test_payment_receipt_is_final_and_draft_has_no_live_approval_after_restart(tmp_path: Path) -> None:
    path = tmp_path / "workspace.sqlite3"
    store = WorkspaceStore(path)
    plan = store.save_payment_plan(payload())
    run, created = store.claim_payment_plan(plan["id"], "active", "sqlite:target")
    assert created
    receipt = {"committed": True, "committed_total_cents": 1299, "count": 1}
    store.update_run(run["id"], {"status": "done", "payment_receipt": receipt, "rows_inserted": 1})
    with pytest.raises((ValueError, RevisionConflict)):
        store.update_run(run["id"], {"status": "done", "payment_receipt": dict(receipt, count=2)})
    pending = store.save_payment_plan(payload())
    recovered = WorkspaceStore(path)
    assert recovered.get_run(run["id"])["payment_receipt"] == receipt
    assert recovered.get_draft(pending["draft_id"])["kind"] == "payment"
    with pytest.raises(KeyError):
        recovered.get_payment_plan(pending["id"])


def test_payment_draft_cannot_be_rebound_or_overwritten_by_a_generic_save(tmp_path: Path) -> None:
    store = WorkspaceStore(tmp_path / "workspace.sqlite3")
    plan = store.save_payment_plan(payload())
    original = store.get_draft(plan["draft_id"])
    with pytest.raises(RevisionConflict):
        store.save_draft(payload(), draft_id=plan["draft_id"], expected_revision=1)
    with pytest.raises(RevisionConflict):
        store.save_payment_plan(dict(payload(), target_key="other"), draft_id=plan["draft_id"], expected_revision=1)
    assert store.get_draft(plan["draft_id"]) == original
    assert store.get_payment_plan(plan["id"]) == plan


def test_payment_export_keeps_exact_yaml_and_json_numbers_offline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import json

    import yaml

    from sqlseed_web import workbench

    store = WorkspaceStore(tmp_path / "workspace.sqlite3")
    monkeypatch.setattr(workbench, "get_store", lambda: store)
    key = 2**53 + 1
    document = {"tables": [{"foreign_key_targets": {"columns": ["tenant_id", "order_id"], "keys": [[1, key]]}}]}
    raw_yaml = yaml.safe_dump(document)
    safe = json.loads(json.dumps(document).replace(str(key), f'"{key}"'))
    plan = store.save_payment_plan(dict(payload(), document=safe, yaml=raw_yaml))
    exported = workbench.export_draft(plan["draft_id"])
    assert exported["yaml"] == raw_yaml
    assert json.loads(exported["json_text"]) == document
    assert exported["json"] == safe
