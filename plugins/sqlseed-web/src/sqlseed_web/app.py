"""Public ASGI factory and console entry point for the Web workbench."""

from __future__ import annotations

import argparse

from sqlseed_web._application import create_app

__all__ = ["create_app", "main"]


def main() -> None:
    """Run the dev server (``sqlseed-web`` console script)."""
    import uvicorn

    parser = argparse.ArgumentParser(description="Start the local sqlseed Web workbench.")
    parser.add_argument(
        "--manage-plugins", action="store_true", help="Start plugin maintenance only; disable database and AI APIs."
    )
    parser.add_argument("--port", type=int, default=8630, help="Local listening port (0 selects a free port)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    if args.manage_plugins:
        uvicorn.run(create_app(manage_plugins=True), host="127.0.0.1", port=args.port, log_level="info")
    else:
        from sqlseed_web.supervisor import run_supervised

        run_supervised(port=args.port)
