"""CLI: pack-action / pack-pack / validate."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

from .pipeline import (
    ActionOptions,
    load_frames,
    pack_action,
    parse_segments,
    validate_segments,
    write_action,
)
from .validate import validate_pack


def _parse_size(value: str) -> tuple[int, int]:
    parts = value.lower().replace(",", "x").split("x")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError("expected WxH, e.g. 256x256")
    return int(parts[0]), int(parts[1])


def _parse_range(value: str) -> tuple[int, int]:
    parts = value.split("-")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError("expected min-max, e.g. 2-4")
    return int(parts[0]), int(parts[1])


def _parse_grid(value: str) -> tuple[int, int]:
    parts = value.replace("x", ",").split(",")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError("expected cols,rows")
    return int(parts[0]), int(parts[1])


def _add_common(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--id", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--category", default="idle")
    parser.add_argument("--fps", type=float, default=0, help="0 = source metadata / 12")
    parser.add_argument("--frame-size", type=_parse_size, default=(256, 256))
    parser.add_argument("--columns", type=int, default=8)
    parser.add_argument("--padding", type=float, default=0.08, help="fraction per side, default 8%%")
    parser.add_argument("--baseline", type=int, default=4, help="feet distance from canvas bottom")
    parser.add_argument("--segments", default=None, help="enter:0-5,loop:6-17,exit:18-23")
    parser.add_argument("--loop-count", type=_parse_range, default=(2, 4))
    parser.add_argument("--weight", type=float, default=40)
    parser.add_argument("--cooldown", type=int, default=8)
    parser.add_argument("--chroma-key", default=None, help="auto | green | #RRGGBB")
    parser.add_argument("--tolerance", type=float, default=18)
    parser.add_argument("--feather", type=int, default=1)
    parser.add_argument("--grid", type=_parse_grid, default=None, help="cols,rows for a sprite sheet")


def _options_from_args(args: argparse.Namespace, frame_count: int | None = None) -> ActionOptions:
    segments = parse_segments(args.segments, frame_count) if args.segments and frame_count else None
    return ActionOptions(
        id=args.id,
        name=args.name,
        category=args.category,
        fps=args.fps,
        frame_size=args.frame_size,
        columns=args.columns,
        padding=args.padding,
        baseline=args.baseline,
        segments=segments,
        loop_count=args.loop_count,
        weight=args.weight,
        cooldown=args.cooldown,
        chroma_key=args.chroma_key,
        tolerance=args.tolerance,
        feather=args.feather,
        grid=args.grid,
    )


def cmd_pack_action(args: argparse.Namespace) -> int:
    source = Path(args.input).resolve()
    out = Path(args.out).resolve()
    frames, _ = load_frames(source, args.grid)
    options = _options_from_args(args, len(frames))
    result = pack_action(options, source)
    write_action(result, out)
    print(f"packed {out} ({len(result.frames)} frames)")
    return 0


def cmd_pack_pack(args: argparse.Namespace) -> int:
    source = Path(args.input).resolve()
    out = Path(args.out).resolve()
    descriptor_path = Path(args.actions_json).resolve() if args.actions_json else source / "actions.json"
    descriptor = {}
    if descriptor_path.is_file():
        descriptor = json.loads(descriptor_path.read_text(encoding="utf-8"))

    actions = descriptor.get("actions")
    if actions is None:
        actions = [
            {"id": path.name, "name": path.name, "frames": path.name}
            for path in sorted(source.iterdir())
            if path.is_dir()
        ]
    if not actions:
        raise SystemExit("no actions found")

    if (out / "actions").exists():
        shutil.rmtree(out / "actions")
    out.mkdir(parents=True, exist_ok=True)

    action_ids: list[str] = []
    for item in actions:
        action_id = item["id"]
        frames_path = source / item.get("frames", action_id)
        frame_count = len(load_frames(frames_path, _grid_from_item(item))[0])
        raw_segments = item.get("segments")
        if isinstance(raw_segments, dict):
            segments = validate_segments(raw_segments, frame_count)
        elif isinstance(raw_segments, str):
            segments = parse_segments(raw_segments, frame_count)
        else:
            segments = None
        options = ActionOptions(
            id=action_id,
            name=item.get("name", action_id),
            category=item.get("category", "idle"),
            fps=float(item.get("fps", args.fps or 12)),
            frame_size=tuple(item.get("frame_size", args.frame_size)),
            columns=int(item.get("columns", args.columns)),
            padding=float(item.get("padding", args.padding)),
            baseline=int(item.get("baseline", args.baseline)),
            segments=segments,
            loop_count=tuple(item.get("loop_count_range", args.loop_count)),
            weight=float(item.get("weight", args.weight)),
            cooldown=int(item.get("cooldown_sec", args.cooldown)),
            interruptible=bool(item.get("interruptible", True)),
            chroma_key=item.get("chroma_key", args.chroma_key),
            tolerance=float(item.get("tolerance", args.tolerance)),
            feather=int(item.get("feather", args.feather)),
            grid=_grid_from_item(item) or args.grid,
        )
        result = pack_action(options, frames_path)
        write_action(result, out / "actions" / action_id)
        action_ids.append(action_id)
        print(f"  packed {action_id} ({len(result.frames)} frames)")

    pack = {
        "id": args.id,
        "name": args.name,
        "author": args.author,
        "version": args.version,
        "default_scale": 1.0,
        "anchor": [0.5, 0.94],
        "actions_dir": "actions",
        "preview_action": args.preview_action or action_ids[0],
        "actions": action_ids,
    }
    (out / "pack.json").write_text(
        json.dumps(pack, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    errors = validate_pack(out)
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        return 1
    print(f"packed {out} ({len(action_ids)} actions) and validated")
    return 0


def _grid_from_item(item: dict) -> tuple[int, int] | None:
    grid = item.get("grid")
    if grid is None:
        return None
    if isinstance(grid, str):
        return _parse_grid(grid)
    return int(grid[0]), int(grid[1])


def cmd_validate(args: argparse.Namespace) -> int:
    errors = validate_pack(Path(args.pack_dir).resolve())
    if errors:
        for error in errors:
            print(f"ERROR: {error}", file=sys.stderr)
        return 1
    print(f"OK: {args.pack_dir}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="asset_packer")
    sub = parser.add_subparsers(dest="command", required=True)

    action = sub.add_parser("pack-action", help="pack one action")
    action.add_argument("--input", required=True)
    action.add_argument("--out", required=True)
    _add_common(action)
    action.set_defaults(func=cmd_pack_action)

    pack = sub.add_parser("pack-pack", help="pack a directory of actions")
    pack.add_argument("--input", required=True)
    pack.add_argument("--out", required=True)
    pack.add_argument("--id", required=True)
    pack.add_argument("--name", required=True)
    pack.add_argument("--author", default="")
    pack.add_argument("--version", default="0.1.0")
    pack.add_argument("--preview-action", default=None)
    pack.add_argument("--actions-json", default=None)
    pack.add_argument("--fps", type=float, default=0)
    pack.add_argument("--frame-size", type=_parse_size, default=(256, 256))
    pack.add_argument("--columns", type=int, default=8)
    pack.add_argument("--padding", type=float, default=0.08)
    pack.add_argument("--baseline", type=int, default=4)
    pack.add_argument("--loop-count", type=_parse_range, default=(2, 4))
    pack.add_argument("--weight", type=float, default=40)
    pack.add_argument("--cooldown", type=int, default=8)
    pack.add_argument("--chroma-key", default=None)
    pack.add_argument("--tolerance", type=float, default=18)
    pack.add_argument("--feather", type=int, default=1)
    pack.add_argument("--grid", type=_parse_grid, default=None)
    pack.set_defaults(func=cmd_pack_pack)

    validate = sub.add_parser("validate", help="validate an action pack")
    validate.add_argument("pack_dir")
    validate.set_defaults(func=cmd_validate)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
