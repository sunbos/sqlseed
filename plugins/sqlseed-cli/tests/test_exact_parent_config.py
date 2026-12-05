"""CLI plans and snapshot replay must retain the exact ordered keys."""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

import pytest
from click.testing import CliRunner
from sqlseed_cli.main import cli

from sqlseed.config import GeneratorConfig, SnapshotManager, save_config
from tests.sqlite_helpers import sqlite_connection

if TYPE_CHECKING:
    from pathlib import Path


@pytest.mark.parametrize("mode", ["fill", "replay", "missing", "duplicate", "count", "stale_snapshot"])
def test_exact_keys_through_cli(tmp_path: Path, mode: str) -> None:
    path = tmp_path / "data.db"
    with sqlite_connection(path) as db:
        db.executescript(
            "CREATE TABLE parent(tenant INT, id INT, PRIMARY KEY(tenant,id));"
            "INSERT INTO parent VALUES (1,7),(2,7),(3,9);"
            "CREATE TABLE child(tenant INT, parent_id INT,"
            " FOREIGN KEY(tenant,parent_id) REFERENCES parent(tenant,id));"
            "CREATE TABLE other(id INTEGER PRIMARY KEY);"
        )
    config = GeneratorConfig.model_validate(
        {
            "db_path": str(path),
            "provider": "base",
            "tables": [
                {
                    "name": "child",
                    "count": 2,
                    "batch_size": 1,
                    "foreign_key_targets": {"columns": ["tenant", "parent_id"], "keys": [[3, 9], [2, 7]]},
                }
            ],
        }
    )
    if mode in {"replay", "stale_snapshot"}:
        table = "OTHER" if mode == "stale_snapshot" else "CHILD"
        args = ["replay", SnapshotManager(str(tmp_path / "snapshots")).save(config, table, 2, 3)]
    else:
        file = tmp_path / "config.json"
        save_config(config, str(file))
        if mode in {"missing", "duplicate"}:
            raw = config.model_dump(mode="json")
            raw["tables"][0]["foreign_key_targets"]["keys"][1] = [97, 7] if mode == "missing" else [3, 9]
            file.write_text(json.dumps(raw), encoding="utf-8")
        args = ["fill", "--config", str(file), "--no-ai"]
        if mode == "count":
            args.extend(["--count", "1"])
    result = CliRunner().invoke(cli, args)
    if mode in {"fill", "replay"}:
        assert result.exit_code == 0, result.output
        if mode == "fill":
            assert "Planned table=child, count=2" in result.output
    else:
        assert result.exit_code != 0, result.output
        diagnostic = {"missing": "(97, 7)", "duplicate": "(3, 9)", "count": "count", "stale_snapshot": "OTHER"}[mode]
        assert diagnostic in result.output
        assert ("child" if mode != "stale_snapshot" else "foreign_key_targets") in result.output
    with sqlite_connection(path) as db:
        assert db.execute("SELECT * FROM child ORDER BY rowid").fetchall() == (
            [(3, 9), (2, 7)] if mode in {"fill", "replay"} else []
        )
        assert db.execute("SELECT * FROM other").fetchall() == []
