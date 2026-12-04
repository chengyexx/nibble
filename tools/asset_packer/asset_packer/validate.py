"""validate <pack_dir> — structural checks used by the CLI and tests."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from PIL import Image


def _load_json(path: Path, errors: list[str]) -> Any | None:
    if not path.is_file():
        errors.append(f"missing {path.name}: {path}")
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001 - report parser detail
        errors.append(f"invalid JSON {path}: {exc}")
        return None


def _check_segments(manifest: dict, frame_count: int, errors: list[str], where: str) -> None:
    segments = manifest.get("segments")
    if not isinstance(segments, dict) or "loop" not in segments:
        errors.append(f"{where}: segments.loop is required")
        return
    ranges: dict[str, tuple[int, int]] = {}
    for key in ("enter", "loop", "exit"):
        if key not in segments:
            continue
        value = segments[key]
        if not (isinstance(value, list) and len(value) == 2 and all(isinstance(v, int) for v in value)):
            errors.append(f"{where}: segments.{key} must be [start, end]")
            continue
        start, end = value
        if start < 0 or end < start or end >= frame_count:
            errors.append(f"{where}: segments.{key} out of range: {start}-{end}/{frame_count}")
        ranges[key] = (start, end)

    order = [key for key in ("enter", "loop", "exit") if key in ranges]
    for left, right in zip(order, order[1:]):
        if ranges[left][1] + 1 != ranges[right][0]:
            errors.append(f"{where}: segments.{left} and {right} are not contiguous")
    if ranges and order[0] != "loop" and ranges[order[0]][0] != 0:
        errors.append(f"{where}: segments.enter must start at 0")


def _check_hitboxes(manifest: dict, errors: list[str], where: str) -> None:
    hitboxes = manifest.get("hitboxes")
    if hitboxes is None:
        return
    if not isinstance(hitboxes, dict):
        errors.append(f"{where}: hitboxes must be an object")
        return
    for name, rect in hitboxes.items():
        if not (isinstance(rect, list) and len(rect) == 4 and all(isinstance(v, (int, float)) for v in rect)):
            errors.append(f"{where}: hitboxes.{name} must be [x1, y1, x2, y2]")
            continue
        x1, y1, x2, y2 = rect
        if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
            errors.append(f"{where}: hitboxes.{name} must be normalized and ordered")


def validate_pack(pack_dir: Path) -> list[str]:
    errors: list[str] = []
    pack = _load_json(pack_dir / "pack.json", errors)
    if not isinstance(pack, dict):
        return errors

    for key in ("id", "name"):
        if not isinstance(pack.get(key), str) or not pack[key]:
            errors.append(f"pack.json: {key} is required")

    actions_dir_name = pack.get("actions_dir", "actions")
    if not isinstance(actions_dir_name, str) or Path(actions_dir_name).is_absolute() or ".." in Path(actions_dir_name).parts:
        errors.append("pack.json: actions_dir must be a relative directory")
        return errors
    actions_dir = pack_dir / actions_dir_name
    if not actions_dir.is_dir():
        errors.append(f"missing actions directory: {actions_dir}")
        return errors

    actual_ids = sorted(path.name for path in actions_dir.iterdir() if path.is_dir())
    declared = pack.get("actions")
    if declared is not None:
        if not isinstance(declared, list) or not all(isinstance(item, str) for item in declared):
            errors.append("pack.json: actions must be an array of action ids")
        elif sorted(declared) != actual_ids:
            errors.append(
                "pack.json: actions list does not match action directories "
                f"(declared={sorted(declared)}, actual={actual_ids})"
            )
    preview = pack.get("preview_action")
    if preview is not None and preview not in actual_ids:
        errors.append(f"pack.json: preview_action not found: {preview}")

    for action_id in actual_ids:
        action_dir = actions_dir / action_id
        manifest = _load_json(action_dir / "manifest.json", errors)
        if not isinstance(manifest, dict):
            continue
        where = f"actions/{action_id}"
        if manifest.get("id") != action_id:
            errors.append(f"{where}: manifest.id must match directory")
        for key in ("name", "category"):
            if not isinstance(manifest.get(key), str) or not manifest[key]:
                errors.append(f"{where}: {key} is required")

        fps = manifest.get("fps")
        if not isinstance(fps, (int, float)) or fps <= 0 or fps > 60:
            errors.append(f"{where}: fps must be 1..60")
        columns = manifest.get("columns")
        if not isinstance(columns, int) or columns < 1 or columns > 64:
            errors.append(f"{where}: columns must be 1..64")
        frame_size = manifest.get("frame_size")
        if not (isinstance(frame_size, list) and len(frame_size) == 2 and all(isinstance(v, int) and v > 0 for v in frame_size)):
            errors.append(f"{where}: frame_size must be [w, h]")
            continue
        frame_w, frame_h = frame_size

        sprite_path = action_dir / "sprite.webp"
        if not sprite_path.is_file():
            errors.append(f"{where}: missing sprite.webp")
            continue
        try:
            with Image.open(sprite_path) as sprite:
                if sprite.format != "WEBP":
                    errors.append(f"{where}: sprite.webp is not WebP")
                if sprite.width % frame_w or sprite.height % frame_h:
                    errors.append(f"{where}: sprite size is not a multiple of frame_size")
                    continue
                if columns and sprite.width != columns * frame_w:
                    errors.append(f"{where}: sprite width must equal columns * frame_width")
                frame_count = (sprite.width // frame_w) * (sprite.height // frame_h)
        except Exception as exc:  # noqa: BLE001 - report decoder detail
            errors.append(f"{where}: cannot read sprite.webp: {exc}")
            continue

        _check_segments(manifest, frame_count, errors, where)
        _check_hitboxes(manifest, errors, where)

        loop = manifest.get("loop_count_range")
        if not (isinstance(loop, list) and len(loop) == 2 and all(isinstance(v, int) for v in loop) and 1 <= loop[0] <= loop[1] <= 100):
            errors.append(f"{where}: loop_count_range must be [min, max], 1..100")
        weight = manifest.get("weight")
        if not isinstance(weight, (int, float)) or weight < 0 or weight > 1000:
            errors.append(f"{where}: weight must be 0..1000")
        cooldown = manifest.get("cooldown_sec")
        if not isinstance(cooldown, int) or cooldown < 0:
            errors.append(f"{where}: cooldown_sec must be >= 0")
        if not isinstance(manifest.get("interruptible"), bool):
            errors.append(f"{where}: interruptible must be boolean")
        if not isinstance(manifest.get("enabled"), bool):
            errors.append(f"{where}: enabled must be boolean")

    return errors
