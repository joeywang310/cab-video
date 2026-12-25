"""CLI entry point. Successful jobs emit one JSON value on stdout."""

import argparse
import contextlib
from pathlib import Path
import functools
import json
import sys

from core.compute import Busy, exclusive


@functools.cache
def model():
    from offline import load

    return load()


def progress(stage, current, total, **details):
    print(
        json.dumps(dict(stage=stage, current=current, total=total, **details)),
        file=sys.stderr,
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("voices")
    commands.add_parser("doctor").add_argument("--verify", action="store_true")
    batch = commands.add_parser("batch")
    batch.add_argument("input", type=Path)
    batch.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.command == "doctor":
        from core.diagnostics import check

        return check(args.verify)
    if args.command == "voices":
        import characters

        return characters.catalog()
    from core.batch import run

    with exclusive():
        return run(json.loads(args.input.read_text()), model, destination=args.out, notify=progress)


if __name__ == "__main__":
    try:
        with contextlib.redirect_stdout(sys.stderr):
            result = main()
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
    except (Busy, ValueError, OSError) as exc:
        sys.exit(str(exc))
