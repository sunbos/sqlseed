"""Prepare reviewed payment snapshots and execute them once under the Web target reservation."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from _thread import LockType
from collections.abc import Iterator
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path
from threading import Lock
from typing import TYPE_CHECKING, Any
from weakref import WeakValueDictionary

import yaml
from sqlseed._utils.logger import get_logger
from sqlseed.config.models import GeneratorConfig
from sqlseed.core.orchestrator import DataOrchestrator
from sqlseed.database.sqlalchemy_adapter import SQLAlchemyAdapter

from sqlseed_web.diagnostics import public_error
from sqlseed_web.messages import message as tr
from sqlseed_web.payment_scenario import (
    MAX_SAFE_CENTS,
    _schema_block,
    order_state,
    read_rules,
    valid_time,
    writable_file,
)
from sqlseed_web.runtime_lifecycle import start_background
from sqlseed_web.sqlite_target import existing_sqlite_connection_target, sqlite_target
from sqlseed_web.state import ConnectionBusyError, state
from sqlseed_web.workbench_runtime import WorkbenchError
from sqlseed_web.workbench_schema import _digest, _target_identity
from sqlseed_web.workbench_store import WorkspaceStore, get_store

if TYPE_CHECKING:
    from sqlseed_web.state import Connection

logger = get_logger(__name__)
RECONCILE = Path(__file__).with_name("payment_reconcile.sql")
PREFLIGHT = """
WITH requested AS (
  SELECT key AS position,json_extract(value,'$[0]') AS tenant,json_extract(value,'$[1]') AS id FROM json_each(?)
)
SELECT r.tenant,r.id,o.id,o.status,o.total_cents,o.paid_at,
       EXISTS (SELECT 1 FROM main.payments p WHERE p.tenant_id=r.tenant AND p.order_id=r.id AND p.status='captured'),
       EXISTS (SELECT 1 FROM main.payments p WHERE p.tenant_id=r.tenant AND p.payment_no='P2-' || r.tenant || '-' || r.id)
FROM requested r LEFT JOIN main.orders o ON o.tenant_id=r.tenant AND o.id=r.id
ORDER BY r.position
"""


def conflict(key: str, **params: Any) -> WorkbenchError:
    return WorkbenchError(tr("backend.payments." + key, **params), code="payment_" + key, status=409)


def numeric_keys(keys: list[list[str | int]]) -> list[list[int]]:
    if not 1 <= len(keys) <= 100:
        raise conflict("keys")
    result = []
    for key in keys:
        if len(key) != 2:
            raise conflict("keys")
        pair = []
        for v in key:
            if type(v) is int and abs(v) > MAX_SAFE_CENTS:
                raise conflict("keys")
            if not re.fullmatch(r"0|-?[1-9][0-9]{0,18}", str(v)) or not -(2**63) <= int(v) < 2**63:
                raise conflict("keys")
            pair.append(int(v))
        result.append(pair)
    if len({tuple(pair) for pair in result}) != len(result):
        raise conflict("keys")
    return result


def _selected_rows(db: sqlite3.Connection, keys: list[list[int]]) -> list[dict[str, Any]]:
    return [
        order_state(tenant, order, status, cents, paid_at, captured, used, found=found is not None)
        for tenant, order, found, status, cents, paid_at, captured, used in db.execute(PREFLIGHT, (json.dumps(keys),))
    ]


def _orders(db: sqlite3.Connection, keys: list[list[int]]) -> list[dict[str, Any]]:
    orders = []
    for row in _selected_rows(db, keys):
        if not row["eligible"]:
            raise conflict("rejected", tenant=row["tenant_id"], order=row["order_id"], reason=row["reason"])
        orders.append({field: row[field] for field in ("tenant_id", "order_id", "amount_cents", "paid_at")})
    if sum(row["amount_cents"] for row in orders) > MAX_SAFE_CENTS:
        raise conflict("total")
    return orders


def _document(keys: list[list[int]]) -> dict[str, Any]:
    return {
        "provider": "base",
        "optimize_pragma": False,
        "tables": [
            {
                "name": "payments",
                "count": len(keys),
                "batch_size": 1,
                "seed": 42,
                "foreign_key_targets": {"columns": ["tenant_id", "order_id"], "keys": keys},
                "columns": [
                    {
                        "name": "amount_cents",
                        "derive_from": "order_id",
                        "expression": "lookup('orders', 'total_cents', value)",
                    },
                    {"name": "paid_at", "derive_from": "order_id", "expression": "lookup('orders', 'paid_at', value)"},
                    {
                        "name": "payment_no",
                        "derive_from": ["tenant_id", "order_id"],
                        "expression": "concat('P2-', value[0], '-', value[1])",
                    },
                    {"name": "method", "generator": "choice", "params": {"choices": ["card"]}},
                    {"name": "status", "generator": "choice", "params": {"choices": ["captured"]}},
                ],
            }
        ],
    }


def _file(conn: Connection) -> Path:
    file, blocked = writable_file(conn)
    if file is None or blocked:
        raise WorkbenchError(blocked or tr("backend.payments.file_only"), code="payment_target", status=409)
    return file


def _stamp(path: Path) -> list[int]:
    stat = path.stat()
    return [stat.st_dev, stat.st_ino]


@contextmanager
def _snapshot(path: Path) -> Iterator[sqlite3.Connection]:
    with closing(sqlite3.connect(path.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        yield db


def _identities(db: sqlite3.Connection, conn: Connection) -> tuple[str, dict[str, Any], str]:
    rules, rule_block = read_rules(db, conn.conn_id)
    if blocked := _schema_block(db) or rule_block:
        raise WorkbenchError(blocked, code="payment_ineligible", status=409)
    schema_hash = _digest(
        db.execute(
            "SELECT type,name,sql FROM main.sqlite_schema WHERE substr(name,1,7) != 'sqlite_' ORDER BY type,name"
        ).fetchall()
    )
    source = rules[0]
    rule_hash = _digest(
        [
            source["id"],
            source.get("collection_mode", "single"),
            source["source_text"],
            RECONCILE.read_text(encoding="utf-8"),
        ]
    )
    return schema_hash, source, rule_hash


def prepare(
    conn_id: str, requested: list[list[int | str]], receipt: str, draft_id: str | None, revision: int | None
) -> dict[str, Any]:
    with state.connection_operation(conn_id) as conn:
        target_key, label = _target_identity(conn)
        store = get_store()
        store.begin_payment_review(conn_id, target_key, draft_id=draft_id, expected_revision=revision)
        name = store.get_draft(draft_id)["name"] if draft_id else str(tr("backend.payments.task_name"))
        keys = numeric_keys(requested)
        file = _file(conn)
        stamp = _stamp(file)
        with _snapshot(file) as db:
            schema_hash, source, rule_hash = _identities(db, conn)
            orders = _orders(db, keys)
        if stamp != _stamp(file):
            raise conflict("stale")
        document = _document(keys)
        exported = yaml.safe_dump(document, sort_keys=False, allow_unicode=True)
        config_hash = _digest(document)
        document["tables"][0]["foreign_key_targets"]["keys"] = [[str(t), str(o)] for t, o in keys]
        plan = store.save_payment_plan(
            {
                "conn_id": conn_id,
                "target_key": target_key,
                "target_label": label,
                "schema_hash": schema_hash,
                "config_hash": config_hash,
                "name": name,
                "document": document,
                "orders": orders,
                "receipt": receipt,
                "rule_id": source["id"],
                "rule_source": source["source_text"],
                "rule_hash": rule_hash,
                "target_stamp": stamp,
                "table": "payments",
                "mode": "append",
                "count": len(orders),
                "total_cents": sum(row["amount_cents"] for row in orders),
                "yaml": exported,
            },
            draft_id=draft_id,
            expected_revision=revision,
        )
        return {
            k: plan[k]
            for k in (
                "id",
                "draft_id",
                "revision",
                "table",
                "mode",
                "count",
                "total_cents",
                "orders",
                "receipt",
                "rule_id",
                "yaml",
                "plan_hash",
            )
        }


def _same_time(left: Any, right: str) -> bool:
    return valid_time(left) and datetime.fromisoformat(left) == datetime.fromisoformat(right)


def reconcile(db: sqlite3.Connection, plan: dict[str, Any]) -> dict[str, Any]:
    expected = plan["orders"]
    captured: dict[int, list[tuple[Any, ...]]] = {}
    for record in db.execute(RECONCILE.read_text(encoding="utf-8"), (json.dumps(expected),)):
        captured.setdefault(record[0], []).append(record)
    rows = []
    for pos, order in enumerate(expected):
        entries = captured[pos]
        _, found, amount, paid_at, status, *_ = entries[0]
        payments = [row for row in entries if row[5] is not None]
        valid_amounts = all(type(row[6]) is int for row in payments)
        actual = sum(row[6] for row in payments) if valid_amounts else None
        only = payments[0] if len(payments) == 1 else None
        tenant, number = order["tenant_id"], order["order_id"]
        matched = bool(
            found is not None
            and status == "paid"
            and amount == order["amount_cents"]
            and _same_time(paid_at, order["paid_at"])
            and only
            and actual == order["amount_cents"]
            and _same_time(only[7], order["paid_at"])
            and only[8] == "card"
            and only[9] == f"P2-{tenant}-{number}"
        )
        rows.append(
            {
                "tenant_id": tenant,
                "order_id": number,
                "expected_cents": order["amount_cents"],
                "actual_cents": actual,
                "delta_cents": actual - order["amount_cents"] if actual is not None else None,
                "status": "captured" if payments else "missing",
                "paid_at": ", ".join(str(row[7]) for row in payments) or None,
                "matched": matched,
            }
        )
    current = (
        sum(row["actual_cents"] for row in rows) if all(type(row["actual_cents"]) is int for row in rows) else None
    )
    # Current data may have drifted past JavaScript's exact integer range.
    # JSON strings preserve the full amount when a later audit observes this.
    for row in rows:
        for field in ("actual_cents", "delta_cents"):
            if row[field] is not None and abs(row[field]) > MAX_SAFE_CENTS:
                row[field] = str(row[field])
    return {
        "rows": rows,
        "total_cents": str(current) if current is not None and abs(current) > MAX_SAFE_CENTS else current,
        "audit_ok": all(row["matched"] for row in rows),
    }


def _payment_writes(action: int, table: str | None, _: str | None, database: str | None, trigger: str | None) -> int:
    # Core's exact-key guard uses its own TEMP triggers and counter. No main-database
    # side effects are part of this task except direct inserts of the reviewed payments.
    if (
        database == "main"
        and action in {sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE}
        and table != "sqlite_master"  # SQLite checks schema writes when initializing pragma virtual tables.
        and (action != sqlite3.SQLITE_INSERT or table != "payments" or trigger is not None)
    ):
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK


class PaymentCommitUnknownError(RuntimeError):
    """The SQLite transaction or connection failed while finishing its commit."""


@contextmanager
def _write_transaction(config: GeneratorConfig) -> Iterator[tuple[DataOrchestrator, sqlite3.Connection]]:
    ready_to_commit = False
    try:
        with DataOrchestrator.from_config(config) as orch:
            adapter = orch.database_adapter
            if not isinstance(adapter, SQLAlchemyAdapter):
                raise conflict("file_only")
            with adapter.transaction():
                # The cursor belongs to Core's active SQLite transaction.
                with closing(adapter.execute("SELECT 1")) as cursor:
                    db: sqlite3.Connection = cursor.connection
                yield orch, db
                ready_to_commit = True
    except Exception as exc:
        if ready_to_commit:
            raise PaymentCommitUnknownError(tr("backend.payments.unknown")) from exc
        raise


def _execute(conn: Connection, plan: dict[str, Any]) -> dict[str, Any]:
    path = _file(conn)
    if _stamp(path) != plan["target_stamp"]:
        raise conflict("stale")
    keys = [[int(row["tenant_id"]), int(row["order_id"])] for row in plan["orders"]]
    document = _document(keys)
    if _digest(document) != plan["config_hash"]:
        raise conflict("stale")
    config = GeneratorConfig.model_validate(
        {**document, "url": existing_sqlite_connection_target(conn.target, conn.conn_id)}
    )
    with _write_transaction(config) as (orch, db):
        schema, _, rule_hash = _identities(db, conn)
        if schema != plan["schema_hash"] or rule_hash != plan["rule_hash"] or _orders(db, keys) != plan["orders"]:
            raise conflict("stale")
        table = config.tables[0]
        # This transaction owns its connection. Keep the write guard through
        # reconciliation and commit until the orchestrator disposes the engine.
        db.set_authorizer(_payment_writes)
        result = orch.fill_table(
            table.name,
            count=table.count,
            column_configs=table.columns,
            foreign_key_targets=table.foreign_key_targets,
            seed=table.seed,
            batch_size=table.batch_size,
            skip_ai=True,
        )
        if result.errors or result.count != plan["count"]:
            raise conflict("write_failed")
        audit = reconcile(db, plan)
        if not audit["audit_ok"] or _stamp(path) != plan["target_stamp"]:
            raise conflict("mismatch")
        return {
            **{
                k: plan[k]
                for k in (
                    "id",
                    "draft_id",
                    "revision",
                    "count",
                    "receipt",
                    "rule_id",
                    "rule_source",
                    "table",
                    "yaml",
                )
            },
            **audit,
            "committed": True,
            "committed_total_cents": plan["total_cents"],
            "committed_at": time.time(),
            "status": "done",
        }


def receipt(run: dict[str, Any]) -> dict[str, Any]:
    if run.get("payment_receipt"):
        return dict(run["payment_receipt"])
    plan = run["payment_plan"]
    return {
        **{
            k: plan[k]
            for k in ("id", "draft_id", "revision", "count", "receipt", "rule_id", "rule_source", "table", "yaml")
        },
        "status": run["status"],
        "committed": False if run["status"] in {"error", "cancelled", "skipped"} else None,
        "committed_total_cents": None,
        "total_cents": plan["total_cents"],
        "rows": [],
        "audit_ok": False,
        "error": run.get("error"),
        **{k: run[k] for k in ("error_key", "error_params") if k in run},
    }


def _worker(plan: dict[str, Any], job_id: str, store: WorkspaceStore) -> None:
    run_id, conn_id = plan["id"], plan["conn_id"]
    with state.job_completion(job_id):
        try:
            store.update_run(run_id, {"status": "running"})
            with state.connection_operation(conn_id, job_id=job_id, write=True) as conn:
                result = _execute(conn, plan)
        except Exception as exc:  # noqa: BLE001 -- publish a terminal outcome for every failed worker
            detail = public_error(exc)
            status = "interrupted" if isinstance(exc, PaymentCommitUnknownError) else "error"
            store.update_run(
                run_id,
                {
                    "status": status,
                    "error": detail,
                    "finished_at": time.time(),
                    "row_counts_exact": status == "error",
                    "tables": [{"name": "payments", "count": plan["count"], "status": status, "rows_inserted": 0}],
                },
            )
            state.complete_job(job_id, error=detail)
            return
        # The business commit already happened. If persistence fails, report
        # uncertainty; never replace it with a rollback claim or run the plan again.
        try:
            store.update_run(
                run_id,
                {
                    "status": "done",
                    "payment_receipt": result,
                    "finished_at": time.time(),
                    "rows_inserted": plan["count"],
                    "tables": [
                        {"name": "payments", "count": plan["count"], "status": "done", "rows_inserted": plan["count"]}
                    ],
                },
            )
        except Exception:
            logger.exception("Payment receipt persistence failed after commit", run_id=run_id)
            store.update_run(
                run_id,
                {
                    "status": "interrupted",
                    "row_counts_exact": False,
                    "error": tr("backend.payments.unknown"),
                    "finished_at": time.time(),
                },
            )
            state.complete_job(job_id, error=tr("backend.payments.unknown"))
            return
        state.complete_job(job_id, rows_inserted=plan["count"])


def get_payment_run(conn_id: str, run_id: str, *, verify: bool = False) -> dict[str, Any]:
    store = get_store()
    run = store.get_run(run_id)
    conn = state.get_connection(conn_id)
    if run.get("kind") != "payment" or run["target_key"] != _target_identity(conn)[0]:
        raise conflict("wrong_target")
    result = receipt(run)
    if verify:
        if run["status"] not in {"done", "interrupted"}:
            raise conflict("not_ready")
        with state.connection_operation(conn_id) as conn:
            target = sqlite_target(conn.target, conn.conn_id)
            if target is None or target.kind != "sqlite":
                raise conflict("file_only")
            path = Path(target.value)
            if _stamp(path) != run["payment_plan"]["target_stamp"]:
                raise conflict("stale")
            with _snapshot(path) as db:
                result.update(reconcile(db, run["payment_plan"]), verified_at=time.time())
    return result


_CLAIM_LOCK = Lock()
_CLAIMS: WeakValueDictionary[str, LockType] = WeakValueDictionary()


def apply(conn_id: str, plan_id: str) -> dict[str, Any]:
    # Serialize the short reservation-to-run-record window only for the same
    # reviewed identity. The lifetime of the write remains owned by UIState.
    with _CLAIM_LOCK:
        lock = _CLAIMS.get(plan_id)
        if lock is None:
            lock = Lock()
            _CLAIMS[plan_id] = lock
    with lock:
        return _accept(conn_id, plan_id)


def _accept(conn_id: str, plan_id: str) -> dict[str, Any]:
    store = get_store()
    plan = store.get_payment_plan(plan_id)
    conn = state.get_connection(conn_id)
    target_key = _target_identity(conn)[0]
    if plan["conn_id"] != conn_id or plan["target_key"] != target_key:
        raise conflict("wrong_target")
    try:
        run = store.get_run(plan_id)
    except KeyError:
        pass
    else:
        return receipt(run)
    try:
        with state.connection_operation(conn_id, write=True):
            job = state.create_job(conn_id, "workbench", plan["name"])
            try:
                run, claimed = store.claim_payment_plan(plan_id, conn_id, target_key)
            except Exception as exc:
                state.complete_job(job.job_id, error=public_error(exc))
                raise
    except ConnectionBusyError:
        try:
            return receipt(store.get_run(plan_id))
        except KeyError as exc:
            raise conflict("busy") from exc
    if not claimed:
        state.complete_job(job.job_id)
        return receipt(run)
    try:
        start_background(target=_worker, args=(plan, job.job_id, store), name=f"payment-{plan_id}", category="job")
    except Exception as exc:
        detail = public_error(exc)
        store.update_run(plan_id, {"status": "error", "error": detail, "finished_at": time.time()})
        state.complete_job(job.job_id, error=detail)
        raise
    return receipt(run)


def _empty_selection(draft: dict[str, Any]) -> dict[str, Any]:
    tables = draft["document"].get("tables", [])
    reviewed = tables[0]["foreign_key_targets"]["keys"] if tables else []
    return {
        **{k: draft[k] for k in ("id", "revision", "target_key", "name", "receipt", "rule_id")},
        "kind": "payment",
        "reviewed_keys": [[str(tenant), str(order)] for tenant, order in reviewed],
        "count": len(reviewed),
        "yaml": draft["yaml"],
        "draft_id": draft["id"],
        "keys": [],
    }


def payment_draft(conn_id: str, draft_id: str, *, include_orders: bool = False) -> dict[str, Any]:
    with state.connection_operation(conn_id) as conn:
        record = get_store().get_draft(draft_id)
        if record.get("kind") != "payment" or record["target_key"] != _target_identity(conn)[0]:
            raise conflict("wrong_target")
        draft = _empty_selection(record)
        if include_orders:
            draft["reviewed_orders"] = []
            if draft["reviewed_keys"]:
                target = sqlite_target(conn.target, conn.conn_id)
                if target is None or target.kind != "sqlite":
                    raise conflict("file_only")
                with _snapshot(Path(target.value)) as db:
                    if blocked := _schema_block(db):
                        raise WorkbenchError(blocked, code="payment_ineligible", status=409)
                    draft["reviewed_orders"] = _selected_rows(db, numeric_keys(draft["reviewed_keys"]))
        return draft


def reuse(conn_id: str, run_id: str | None, draft_id: str | None, revision: int | None) -> dict[str, Any]:
    with state.connection_operation(conn_id) as conn:
        record = get_store().new_payment_template(
            conn_id, _target_identity(conn)[0], run_id=run_id, draft_id=draft_id, expected_revision=revision
        )
        return _empty_selection(record)


def history(target_key: str) -> list[dict[str, Any]]:
    result = []
    for run in get_store().list_payment_runs(target_key):
        data = receipt(run)
        result.append(
            {
                **{k: data[k] for k in ("id", "status", "count", "receipt", "committed", "committed_total_cents")},
                "total_cents": data["committed_total_cents"],
                "planned_total_cents": run["payment_plan"]["total_cents"],
                "created_at": run["created_at"],
            }
        )
    return result
