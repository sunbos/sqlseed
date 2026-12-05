"""Review, apply and reconcile a captured payment per requested SQLite order."""

from __future__ import annotations

import argparse
import json
import re
import sqlite3
import sys
from contextlib import ExitStack, closing
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    TypeAdapter,
    ValidationError,
    field_validator,
    model_validator,
)
from typing_extensions import Self

from sqlseed.config.models import GeneratorConfig
from sqlseed.core.orchestrator import DataOrchestrator
from sqlseed.database.sqlalchemy_adapter import SQLAlchemyAdapter

RECONCILE = Path(__file__).with_name("payment_reconcile.sql")
PREFLIGHT = """
WITH requested AS (
  SELECT key AS position, json_extract(value, '$[0]') AS tenant_id, json_extract(value, '$[1]') AS order_id
  FROM json_each(?)
)
SELECT r.tenant_id, r.order_id, o.id, o.status, o.total_cents, o.paid_at,
       EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id=r.tenant_id AND p.order_id=r.order_id
                                           AND p.status='captured'),
       EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id=r.tenant_id
                                           AND p.payment_no='P2-' || r.tenant_id || '-' || r.order_id)
FROM requested r LEFT JOIN orders o ON r.tenant_id=o.tenant_id AND r.order_id=o.id
ORDER BY r.position
"""


class ReviewedOrder(BaseModel):
    """The business values approved for one tenant and order."""

    model_config = ConfigDict(strict=True, extra="forbid")

    tenant_id: int
    order_id: int
    amount_cents: int = Field(gt=0)
    paid_at: str

    @field_validator("paid_at")
    @classmethod
    def normalize_payment_time(cls, value: str) -> str:
        """Allow exactly the wall-clock precision preserved by SQLite DATETIME writes."""
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[ T][0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?", value):
            raise ValueError(
                "paid_at requires YYYY-MM-DD HH:MM:SS (or T), optional 1-6 fractional digits, no UTC offset"
            )
        try:
            return datetime.fromisoformat(value).isoformat(sep=" ")
        except ValueError as exc:
            raise ValueError(f"paid_at is not a valid calendar timestamp: {value}") from exc


class PaymentPlan(BaseModel):
    """Persist the selected database, ordered keys and expected receipts for review."""

    model_config = ConfigDict(strict=True, extra="forbid")

    database: str
    table: Literal["payments"]
    expected_count: int = Field(gt=0)
    orders: list[ReviewedOrder]
    batch_size: int = Field(gt=0)
    seed: int

    @model_validator(mode="after")
    def validate_scope(self) -> Self:
        """Reject ambiguous or internally inconsistent review documents."""
        if not Path(self.database).is_absolute():
            raise ValueError("The reviewed database path must be absolute")
        if self.expected_count != len(self.orders):
            raise ValueError("expected_count must match the reviewed orders")
        _validate_keys(self.keys())
        return self

    def keys(self) -> list[tuple[int, int]]:
        """Return the reviewed keys in write order."""
        return [(row.tenant_id, row.order_id) for row in self.orders]


def _validate_keys(keys: list[tuple[int, int]]) -> None:
    if not keys:
        raise ValueError("Specify at least one order")
    seen = set()
    for key in keys:
        if key in seen:
            raise ValueError(f"Duplicate order {key}")
        seen.add(key)


def _read_orders(db: sqlite3.Connection | SQLAlchemyAdapter, keys: list[tuple[int, int]]) -> list[ReviewedOrder]:
    conflicts = []
    orders = []
    with closing(db.execute(PREFLIGHT, (json.dumps(keys),))) as cursor:
        for tenant, order, found, status, cents, paid_at, captured, number_used in cursor:
            reasons = []
            if found is None:
                reasons.append("order missing for tenant")
            else:
                if status != "paid":
                    reasons.append(f"status={status}")
                if not paid_at:
                    reasons.append("missing paid_at")
                if cents <= 0:
                    reasons.append("non-positive amount")
                if captured:
                    reasons.append("existing captured payment")
                elif number_used:
                    reasons.append("payment number in use")
            if reasons:
                conflicts.append(f"{(tenant, order)} " + ", ".join(reasons))
            else:
                try:
                    reviewed = ReviewedOrder(tenant_id=tenant, order_id=order, amount_cents=cents, paid_at=paid_at)
                except ValidationError as exc:
                    conflicts.append(f"{(tenant, order)} " + ", ".join(error["msg"] for error in exc.errors()))
                else:
                    orders.append(reviewed)
    if conflicts:
        raise ValueError("Order conflicts: " + "; ".join(conflicts))
    return orders


def _readonly(database: Path) -> sqlite3.Connection:
    return sqlite3.connect(database.resolve(strict=True).as_uri() + "?mode=ro", uri=True)


def create_plan(database: Path, keys: list[tuple[int, int]], *, batch_size: int = 1, seed: int = 42) -> PaymentPlan:
    """Read all requested orders from one read-only SQLite snapshot."""
    keys = TypeAdapter(list[tuple[StrictInt, StrictInt]]).validate_python(keys)
    _validate_keys(keys)
    database = database.resolve(strict=True)
    with closing(_readonly(database)) as db:
        orders = _read_orders(db, keys)
    return PaymentPlan(
        database=str(database),
        table="payments",
        expected_count=len(orders),
        orders=orders,
        batch_size=batch_size,
        seed=seed,
    )


def payment_config(plan: PaymentPlan) -> GeneratorConfig:
    """Build the same table configuration for the CLI and transactional Python entry."""
    return GeneratorConfig.model_validate(
        {
            "db_path": plan.database,
            "provider": "base",
            "optimize_pragma": False,
            "tables": [
                {
                    "name": plan.table,
                    "count": plan.expected_count,
                    "batch_size": plan.batch_size,
                    "seed": plan.seed,
                    "foreign_key_targets": {"columns": ["tenant_id", "order_id"], "keys": plan.keys()},
                    "columns": [
                        {
                            "name": "amount_cents",
                            "derive_from": "order_id",
                            "expression": "lookup('orders', 'total_cents', value)",
                        },
                        {
                            "name": "paid_at",
                            "derive_from": "order_id",
                            "expression": "lookup('orders', 'paid_at', value)",
                        },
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
    )


def _mismatches(db: sqlite3.Connection | SQLAlchemyAdapter, plan: PaymentPlan) -> list[dict[str, Any]]:
    with closing(db.execute(RECONCILE.read_text(encoding="utf-8"), (plan.model_dump_json(),))) as cursor:
        names = [column[0] for column in cursor.description]
        return [dict(zip(names, row, strict=True)) for row in cursor]


def verify_plan(plan: PaymentPlan) -> list[dict[str, Any]]:
    """Return each failing order, including its expected and captured amount."""
    with closing(_readonly(Path(plan.database))) as db:
        return _mismatches(db, plan)


def apply_plan(plan: PaymentPlan) -> int:
    """Recheck the reviewed inputs under the SQLite writer lock and commit once."""
    if not Path(plan.database).is_file():
        raise ValueError(f"Reviewed database is missing: {plan.database}")
    config = payment_config(plan)
    table = config.tables[0]
    with DataOrchestrator.from_config(config) as orch:
        adapter = orch.database_adapter
        if not isinstance(adapter, SQLAlchemyAdapter):
            raise RuntimeError("This payment example requires SQLAlchemyAdapter")
        with adapter.transaction():
            current = _read_orders(adapter, plan.keys())
            changed = [
                (old.tenant_id, old.order_id) for old, new in zip(plan.orders, current, strict=True) if old != new
            ]
            if changed:
                raise ValueError(f"Reviewed amount or payment time changed for {changed}")
            result = orch.fill_table(
                table.name,
                count=table.count,
                column_configs=table.columns,
                foreign_key_targets=table.foreign_key_targets,
                seed=table.seed,
                batch_size=table.batch_size,
                skip_ai=True,
            )
            if result.errors:
                raise RuntimeError("Payment generation failed: " + "; ".join(result.errors))
            if result.count != plan.expected_count:
                raise RuntimeError(f"Expected {plan.expected_count} payments, generated {result.count}")
            failures = _mismatches(adapter, plan)
            if failures:
                raise RuntimeError(f"Payment reconciliation failed: {json.dumps(failures)}")
    return result.count


def _order_key(value: str) -> tuple[int, int]:
    try:
        tenant, order = value.split(":")
        return int(tenant), int(order)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("Use TENANT_ID:ORDER_ID") from exc


def _write_plan(plan: PaymentPlan, plan_path: Path, config_path: Path | None) -> None:
    files = [(plan_path, plan.model_dump_json(indent=2) + "\n")]
    if config_path:
        if config_path.suffix.lower() not in {".yml", ".yaml"}:
            raise ValueError("Use a .yaml/.yml config")
        data = payment_config(plan).model_dump(mode="json", exclude_unset=True)
        files.append((config_path, yaml.safe_dump(data, sort_keys=False, allow_unicode=True)))
    with ExitStack() as rollback:
        for path, contents in files:
            # Exclusive creation also protects database aliases and previously reviewed plans.
            with path.open("x", encoding="utf-8") as out:
                rollback.callback(path.unlink, missing_ok=True)
                out.write(contents)
        rollback.pop_all()


def main() -> int:
    """Run the payment plan, apply or verify subcommand."""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    plan = commands.add_parser("plan", help="Read orders and write a reviewable JSON plan and optional CLI YAML")
    plan.add_argument("database", type=Path)
    plan.add_argument("--order", type=_order_key, action="append", required=True, metavar="TENANT_ID:ORDER_ID")
    plan.add_argument("--plan", type=Path, required=True)
    plan.add_argument("--config", type=Path)
    plan.add_argument("--seed", type=int, default=42)
    plan.add_argument("--batch-size", type=int, default=1)
    for name in ("apply", "verify"):
        command = commands.add_parser(name)
        command.add_argument("plan", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "plan":
            reviewed = create_plan(args.database, args.order, seed=args.seed, batch_size=args.batch_size)
            _write_plan(reviewed, args.plan, args.config)
            print(reviewed.model_dump_json(indent=2))
        else:
            reviewed = PaymentPlan.model_validate_json(args.plan.read_text(encoding="utf-8"))
            if args.command == "apply":
                print(json.dumps({"committed": apply_plan(reviewed)}))
            else:
                failures = verify_plan(reviewed)
                print(json.dumps({"failures": failures}, indent=2))
                return int(bool(failures))
    except (ValueError, RuntimeError, OSError, sqlite3.Error) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
