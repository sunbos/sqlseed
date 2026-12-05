"""Exact parent keys survive configuration round trips and fail before any configured writes."""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING

import pytest
from pydantic import ValidationError

from sqlseed import FillOptions, ForeignKeyTargets, fill, fill_from_config
from sqlseed.config import GeneratorConfig, load_config, save_config
from sqlseed.generators import ConfigurationError
from tests.sqlite_helpers import sqlite_connection

if TYPE_CHECKING:
    from pathlib import Path


def config_for(path: Path, keys: list, **table_options: object) -> GeneratorConfig:
    return GeneratorConfig.model_validate(
        {
            "db_path": str(path),
            "provider": "base",
            "tables": [
                {"name": "audit", "count": 1},
                {
                    "name": "payments",
                    "count": len(keys),
                    "foreign_key_targets": {"columns": ["tenant", "order_id"], "keys": keys},
                    **table_options,
                },
            ],
        }
    )


@pytest.mark.parametrize("suffix", ["yaml", "json"])
def test_ordered_keys_retain_types_and_cannot_be_mutated(tmp_path: Path, suffix: str) -> None:
    config = config_for(tmp_path / "db", [["02", "007"], [1, 7]])
    filename = str(tmp_path / f"config.{suffix}")
    save_config(config, filename)
    targets = load_config(filename).tables[1].foreign_key_targets
    assert targets is not None
    assert targets.columns == ("tenant", "order_id")
    assert targets.keys == (("02", "007"), (1, 7))
    with pytest.raises(ValidationError):
        targets.columns = ("other", "key")


@pytest.mark.parametrize(
    "keys",
    [[[1, 7], [1, 7]], [[None, 7]], [[True, 7]], [[Decimal("1.00000000000001"), 7]], [[1]], [["t", 7, 8]], ["ab"], []],
)
def test_malformed_keys_are_rejected_by_config(tmp_path: Path, keys: list) -> None:
    with pytest.raises(ValueError):
        config_for(tmp_path / "db", keys)


@pytest.mark.parametrize("reason", ["missing", "count", "parent", "clear", "column"])
def test_preflight_protects_earlier_tables(tmp_path: Path, reason: str) -> None:
    path = tmp_path / "data.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE audit(id INTEGER PRIMARY KEY); INSERT INTO audit VALUES(93);"
            "CREATE TABLE Orders(tenant INT, local INT, PRIMARY KEY(tenant, local));"
            "INSERT INTO Orders VALUES(1,7),(2,7);"
            "CREATE TABLE payments(tenant INT, order_id INT,"
            " FOREIGN KEY (tenant,order_id) REFERENCES Orders(tenant,local));"
        )
    kwargs = {}
    keys = [[2, 7], [1, 7]]
    if reason == "missing":
        keys.append([1, 99])
    elif reason == "clear":
        kwargs["clear_before"] = True
    elif reason == "column":
        kwargs["columns"] = [{"name": "tenant", "generator": "integer"}]
    config = config_for(path, keys, **kwargs)
    if reason == "parent":
        config.tables[0].name = "orders"
    filename = str(tmp_path / "job.yaml")
    save_config(config, filename)
    with pytest.raises((ValueError, ConfigurationError)):
        fill_from_config(filename, count=4 if reason == "count" else None)
    with sqlite_connection(path) as db:
        assert db.execute("SELECT * FROM audit").fetchall() == [(93,)]
        assert db.execute("SELECT * FROM Orders ORDER BY tenant").fetchall() == [(1, 7), (2, 7)]
        assert db.execute("SELECT * FROM payments").fetchall() == []


def test_fill_options_bind_keys_on_the_public_python_api(tmp_path: Path) -> None:
    path = tmp_path / "public.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p(t TEXT, k TEXT, PRIMARY KEY(t,k)); INSERT INTO p VALUES('03','007'),('02','007');"
            "CREATE TABLE c(t TEXT,k TEXT, FOREIGN KEY(t,k) REFERENCES p(t,k));"
        )
    targets = ForeignKeyTargets(columns=("t", "k"), keys=(("02", "007"), ("03", "007")))
    result = fill(str(path), table="c", count=2, options=FillOptions(provider="base", foreign_key_targets=targets))
    assert result.count == 2 and result.errors == []
    with sqlite_connection(path) as db:
        assert db.execute("SELECT t,k FROM c ORDER BY rowid").fetchall() == list(targets.keys)


def test_numeric_keys_with_distinct_text_parent_spellings(tmp_path: Path) -> None:
    path = tmp_path / "affinity.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE p(t TEXT, k TEXT, PRIMARY KEY(t,k)); INSERT INTO p VALUES('T','1'),('T','1.0');"
            "CREATE TABLE c(t TEXT,k TEXT, FOREIGN KEY(t,k) REFERENCES p(t,k));"
        )
    targets = ForeignKeyTargets(columns=("t", "k"), keys=(("T", 1.0), ("T", 1)))
    result = fill(str(path), table="c", count=2, foreign_key_targets=targets, provider="base")
    assert result.count == 2 and result.errors == []
    with sqlite_connection(path) as db:
        assert db.execute("SELECT t,k FROM c ORDER BY rowid").fetchall() == [("T", "1.0"), ("T", "1")]


@pytest.mark.parametrize("global_clear", [False, True], ids=["table-clear", "global-clear"])
@pytest.mark.parametrize("exact_first", [False, True], ids=["ancestor-first", "exact-first"])
def test_exact_plan_rejects_cascading_ancestor_clear(tmp_path: Path, global_clear: bool, exact_first: bool) -> None:
    path = tmp_path / "cascade.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "PRAGMA foreign_keys=ON;"
            "CREATE TABLE tenants(id INTEGER PRIMARY KEY); INSERT INTO tenants VALUES(41);"
            "CREATE TABLE orders(tenant INT REFERENCES tenants(id) ON DELETE CASCADE, id INT, PRIMARY KEY(tenant,id));"
            "INSERT INTO orders VALUES(41,7),(41,8);"
            "CREATE TABLE payments(tenant INT, order_id INT,"
            " FOREIGN KEY(tenant,order_id) REFERENCES orders(tenant,id) ON DELETE CASCADE);"
            "INSERT INTO payments VALUES(41,8);"
        )
    config = config_for(path, [[41, 7]])
    config.tables[0].name = "tenants"
    config.tables[0].clear_before = not global_clear
    if exact_first:
        config.tables.reverse()
    filename = str(tmp_path / "job.yaml")
    save_config(config, filename)
    with pytest.raises(ValueError, match="append-only") as error:
        fill_from_config(filename, clear_before=global_clear)
    assert "payments" in str(error.value)
    assert "tenants" in str(error.value)
    assert "clear_before" in str(error.value)
    with sqlite_connection(path) as db:
        assert db.execute("SELECT * FROM tenants").fetchall() == [(41,)]
        assert db.execute("SELECT * FROM orders ORDER BY id").fetchall() == [(41, 7), (41, 8)]
        assert db.execute("SELECT * FROM payments").fetchall() == [(41, 8)]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
