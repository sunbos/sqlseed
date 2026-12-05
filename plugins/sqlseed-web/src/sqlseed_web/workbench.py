"""HTTP contracts for the persistent, offline generation workbench."""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from http import HTTPStatus
from typing import Annotated, Any, Literal

import yaml
from fastapi import APIRouter, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr

from sqlseed_web import payment_execution
from sqlseed_web.messages import MessageRoute
from sqlseed_web.messages import message as tr
from sqlseed_web.payment_scenario import payment_state
from sqlseed_web.state import ConnectionBusyError, state
from sqlseed_web.workbench_runtime import (
    WorkbenchError,
    check_document,
    export_document,
    normalize_document,
    parse_document,
    plan_execution,
    public_error,
    start_run,
)
from sqlseed_web.workbench_schema import _target_identity, generator_catalog, inspect_connection
from sqlseed_web.workbench_store import RevisionConflict, get_store

router = APIRouter(route_class=MessageRoute, prefix="/api/workbench", tags=["workbench"])


class DocumentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conn_id: str
    document: dict[str, Any]


class DraftRequest(DocumentRequest):
    name: str = Field(min_length=1, max_length=200)
    schema_hash: str
    view_state: dict[str, Any] = Field(default_factory=dict)


class DraftUpdateRequest(DraftRequest):
    revision: int = Field(ge=1)


class DraftNameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=1, strict=True)
    name: str = Field(min_length=1, max_length=200)


class CheckRequest(DocumentRequest):
    schema_hash: str
    count: int = Field(default=3, ge=1, le=100)


class ParseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conn_id: str
    text: str = Field(max_length=2 * 1024 * 1024)


class RunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conn_id: str
    draft_id: str
    revision: int = Field(ge=1)
    schema_hash: str
    config_hash: str
    execution: dict[str, Any] | None = None
    plan_hash: str = Field(default="", max_length=128)


@contextmanager
def _request_errors() -> Iterator[None]:
    try:
        yield
    except HTTPException:
        raise
    except WorkbenchError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": public_error(exc)}) from exc
    except ConnectionBusyError as exc:
        raise HTTPException(409, detail={"code": "connection_busy", "message": public_error(exc)}) from exc
    except RevisionConflict as exc:
        raise HTTPException(409, detail={"code": "conflict", "message": public_error(exc)}) from exc
    except KeyError as exc:
        raise HTTPException(404, detail={"code": "not_found", "message": public_error(exc)}) from exc
    except Exception as exc:
        raise HTTPException(422, detail={"code": "request_failed", "message": public_error(exc)}) from exc


@router.get(
    "/connections/{conn_id}/schema",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def connection_schema(conn_id: str) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(conn_id) as conn:
        return inspect_connection(conn)


class PaymentPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    keys: list[list[StrictInt | StrictStr]] = Field(min_length=1, max_length=100)
    receipt: Literal["detail", "tenant_summary"]
    draft_id: str | None = Field(default=None, min_length=1, max_length=128)
    revision: int | None = Field(default=None, ge=1, strict=True)


class PaymentPlanIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=128)


@router.post("/payments/{conn_id}/plan")
def payment_plan(conn_id: str, body: PaymentPlanRequest) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.prepare(conn_id, body.keys, body.receipt, body.draft_id, body.revision)


@router.post("/payments/{conn_id}/cancel")
def cancel_payment(conn_id: str, body: PaymentPlanIdentity) -> dict[str, bool]:
    with _request_errors():
        # This operation only changes workspace consent. The store binds the
        # exact plan to its connection and serializes cancellation with claim.
        state.get_connection(conn_id)
        get_store().cancel_payment_plan(body.id, conn_id)
        return {"ok": True}


@router.post("/payments/{conn_id}/apply", status_code=202)
def apply_payment(conn_id: str, body: PaymentPlanIdentity) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.apply(conn_id, body.id)


@router.get("/payments/{conn_id}/runs/{run_id}")
def payment_run(conn_id: str, run_id: str) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.get_payment_run(conn_id, run_id)


@router.get("/payments/{conn_id}/runs/{run_id}/verify")
def verify_payment(conn_id: str, run_id: str) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.get_payment_run(conn_id, run_id, verify=True)


class PaymentOriginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    run_id: str | None = Field(default=None, min_length=1, max_length=128)
    draft_id: str | None = Field(default=None, min_length=1, max_length=128)
    revision: int | None = Field(default=None, ge=1, strict=True)


@router.get("/payments/{conn_id}/drafts/{draft_id}")
def payment_draft(conn_id: str, draft_id: str, include_orders: bool = False) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.payment_draft(conn_id, draft_id, include_orders=include_orders)


@router.post("/payments/{conn_id}/reuse")
def reuse_payment(conn_id: str, body: PaymentOriginRequest) -> dict[str, Any]:
    with _request_errors():
        return payment_execution.reuse(conn_id, body.run_id, body.draft_id, body.revision)


@router.get("/payments/{conn_id}/state")
def payments_state(conn_id: str) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(conn_id) as conn:
        result = payment_state(conn)
        recent = payment_execution.history(result["target_key"])
        result.update(runs=recent, active_run=recent[0]["id"] if recent else None)
        return result


@router.get("/payments/{conn_id}/orders")
def payment_orders(
    conn_id: str, offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 100
) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(conn_id) as conn:
        result = payment_state(conn, offset=offset, limit=limit)
        return {key: result[key] for key in ("orders", "has_more", "blocked")}


@router.get("/payments/{conn_id}/sources/{fingerprint}", response_class=PlainTextResponse)
def payment_source(conn_id: str, fingerprint: str) -> PlainTextResponse:
    with _request_errors(), state.connection_operation(conn_id) as conn:
        for policy in payment_state(conn, limit=1)["rules"]:
            if policy["source"] == f"/api/workbench/payments/{conn_id}/sources/{fingerprint}":
                return PlainTextResponse(policy["source_text"], headers={"X-Content-Type-Options": "nosniff"})
        raise HTTPException(404)


@router.get(
    "/generators",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def generators() -> dict[str, Any]:
    with _request_errors():
        return generator_catalog()


@router.get(
    "/drafts",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def list_drafts(conn_id: str | None = None) -> list[dict[str, Any]]:
    with _request_errors():
        target_key = None
        if conn_id:
            # Filtering saved metadata needs only connection identity, not a
            # live schema scan or the orchestrator's generation lock.
            conn = state.get_connection(conn_id)
            target_key, _ = _target_identity(conn)
        return get_store().list_drafts(target_key=target_key)


def _save_draft(body: DraftRequest, draft_id: str | None = None, revision: int | None = None) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(body.conn_id) as conn:
        schema = inspect_connection(conn)
        if schema["schema_hash"] != body.schema_hash:
            raise WorkbenchError(
                tr("backend.workbench.the_schema_has_changed_refresh_it_before"), code="schema_changed", status=409
            )
        return get_store().save_draft(
            {
                "name": body.name.strip(),
                "document": normalize_document(conn, body.document),
                "schema_hash": body.schema_hash,
                "view_state": body.view_state,
                "target_key": schema["target_key"],
                "target_label": schema["target_label"],
            },
            draft_id=draft_id,
            expected_revision=revision,
        )


@router.post(
    "/drafts",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def create_draft(body: DraftRequest) -> dict[str, Any]:
    return _save_draft(body)


@router.get(
    "/drafts/{draft_id}",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def get_draft(draft_id: str) -> dict[str, Any]:
    with _request_errors():
        return get_store().get_draft(draft_id)


@router.put(
    "/drafts/{draft_id}",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def update_draft(draft_id: str, body: DraftUpdateRequest) -> dict[str, Any]:
    return _save_draft(body, draft_id, body.revision)


@router.patch(
    "/drafts/{draft_id}",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def rename_draft(draft_id: str, body: DraftNameRequest) -> dict[str, Any]:
    with _request_errors():
        return get_store().rename_draft(draft_id, body.name, expected_revision=body.revision)


@router.post(
    "/drafts/{draft_id}/copy",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def copy_draft(draft_id: str, body: DraftNameRequest) -> dict[str, Any]:
    with _request_errors():
        return get_store().copy_draft(draft_id, body.name, expected_revision=body.revision)


@router.delete(
    "/drafts/{draft_id}",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def delete_draft(draft_id: str, revision: Annotated[int, Query(ge=1)]) -> dict[str, Any]:
    with _request_errors():
        return get_store().delete_draft(draft_id, expected_revision=revision)


@router.get(
    "/drafts/{draft_id}/export",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def export_draft(draft_id: str) -> dict[str, Any]:
    """Export the saved document without reopening a business database."""
    with _request_errors():
        record = get_store().get_draft(draft_id)
        if record.get("kind") == "payment":
            # The UI document represents SQLite IDs as decimal strings. Export
            # the original Core types without round-tripping integers through JS.
            original = record["yaml"]
            return {
                "id": record["id"],
                "name": record["name"],
                "revision": record["revision"],
                "json": record["document"],
                "yaml": original,
                "json_text": json.dumps(yaml.safe_load(original), ensure_ascii=False, indent=2),
            }
        return {
            "id": record["id"],
            "name": record["name"],
            "revision": record["revision"],
            "json": record["document"],
            "yaml": yaml.safe_dump(record["document"], sort_keys=False, allow_unicode=True),
        }


@router.post(
    "/parse",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def parse(body: ParseRequest) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(body.conn_id) as conn:
        return {"document": parse_document(conn, body.text)}


@router.post(
    "/export",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def export(body: DocumentRequest) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(body.conn_id) as conn:
        return export_document(conn, body.document)


def _check(body: CheckRequest, *, include_preview: bool) -> dict[str, Any]:
    with _request_errors(), state.connection_operation(body.conn_id) as conn:
        result = check_document(conn, body.document, body.schema_hash, count=body.count, preview=include_preview)
        encoded: dict[str, Any] = jsonable_encoder(result, custom_encoder={bytes: lambda value: value.hex()})
        return encoded


@router.post(
    "/check",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def check(body: CheckRequest) -> dict[str, Any]:
    return _check(body, include_preview=False)


@router.post(
    "/preview",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def preview(body: CheckRequest) -> dict[str, Any]:
    return _check(body, include_preview=True)


@router.post(
    "/execution-plan",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def execution_plan(body: RunRequest) -> dict[str, Any]:
    with _request_errors():
        return plan_execution(
            body.conn_id,
            body.draft_id,
            body.revision,
            body.schema_hash,
            body.config_hash,
            execution=body.execution,
            registry=state,
            store=get_store(),
        )


@router.post(
    "/runs",
    status_code=202,
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def create_run(body: RunRequest) -> dict[str, Any]:
    with _request_errors():
        return start_run(
            body.conn_id,
            body.draft_id,
            body.revision,
            body.schema_hash,
            body.config_hash,
            execution=body.execution,
            plan_hash=body.plan_hash,
            registry=state,
            store=get_store(),
        )


@router.get(
    "/runs",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def list_runs(limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[dict[str, Any]]:
    with _request_errors():
        return get_store().list_runs(limit=limit)


@router.get(
    "/runs/{run_id}",
    responses={
        404: {"description": HTTPStatus(404).phrase},
        409: {"description": HTTPStatus(409).phrase},
        422: {"description": HTTPStatus(422).phrase},
    },
)
def get_run(run_id: str) -> dict[str, Any]:
    with _request_errors():
        return get_store().get_run(run_id)
