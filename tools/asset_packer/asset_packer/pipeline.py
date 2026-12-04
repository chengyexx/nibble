"""Frames -> normalized RGBA frames -> WebP sprite + manifest."""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np
from PIL import Image, ImageFilter

RGBA = tuple[int, int, int, int]
Rgb = tuple[int, int, int]


@dataclass
class ActionOptions:
    id: str
    name: str
    category: str = "idle"
    fps: float = 12.0
    frame_size: tuple[int, int] = (256, 256)
    columns: int = 8
    padding: float = 0.08
    baseline: int = 4
    segments: dict[str, tuple[int, int]] | None = None
    loop_count: tuple[int, int] = (2, 4)
    weight: float = 40.0
    cooldown: int = 8
    interruptible: bool = True
    chroma_key: str | None = None
    tolerance: float = 18.0
    feather: int = 1
    grid: tuple[int, int] | None = None


@dataclass
class PackAction:
    manifest: dict
    frames: list[Image.Image] = field(repr=False)
    sprite: Image.Image = field(repr=False)


def parse_segments(value: str | None, frame_count: int) -> dict[str, list[int]]:
    if not value:
        return {"loop": [0, frame_count - 1]}

    result: dict[str, list[int]] = {}
    for part in value.split(","):
        key, _, raw = part.partition(":")
        key = key.strip()
        if key not in {"enter", "loop", "exit"}:
            raise ValueError(f"unknown segment: {key}")
        if "-" not in raw:
            raise ValueError(f"segment must be start-end: {part}")
        start_s, end_s = raw.split("-", 1)
        start, end = int(start_s), int(end_s)
        if start < 0 or end < start:
            raise ValueError(f"invalid segment: {part}")
        result[key] = [start, end]

    if "loop" not in result:
        raise ValueError("segments must include loop")
    return validate_segments(result, frame_count)


def validate_segments(segments: dict[str, Sequence[int]], frame_count: int) -> dict[str, list[int]]:
    if "loop" not in segments:
        raise ValueError("segments.loop is required")
    normalized: dict[str, list[int]] = {}
    for key in ("enter", "loop", "exit"):
        if key not in segments:
            continue
        start, end = int(segments[key][0]), int(segments[key][1])
        if start < 0 or end < start or end >= frame_count:
            raise ValueError(f"segments.{key} out of range: {start}-{end}")
        normalized[key] = [start, end]

    order = [key for key in ("enter", "loop", "exit") if key in normalized]
    for left, right in zip(order, order[1:]):
        if normalized[left][1] + 1 != normalized[right][0]:
            raise ValueError(f"segments.{left} -> {right} must be contiguous")
    if order[0] != "loop" and normalized[order[0]][0] != 0:
        raise ValueError("segments.enter must start at 0")
    return normalized


def _natural_key(path: Path) -> list:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", path.name)]


def load_frames(
    source: Path, grid: tuple[int, int] | None = None
) -> tuple[list[Image.Image], float | None]:
    """Load PNG sequence, animated GIF/WebP, or one sprite sheet."""
    if source.is_dir():
        files = sorted(
            (p for p in source.iterdir() if p.suffix.lower() in {".png", ".webp"}),
            key=_natural_key,
        )
        if not files:
            raise ValueError(f"no PNG/WebP frames in {source}")
        return [Image.open(path).convert("RGBA") for path in files], None

    if not source.is_file():
        raise ValueError(f"input not found: {source}")

    image = Image.open(source)
    n_frames = getattr(image, "n_frames", 1)
    if n_frames > 1:
        frames: list[Image.Image] = []
        durations: list[int] = []
        for index in range(n_frames):
            image.seek(index)
            frames.append(image.convert("RGBA"))
            duration = int(image.info.get("duration", 0) or 0)
            if duration > 0:
                durations.append(duration)
        fps = 1000.0 / (sum(durations) / len(durations)) if durations else None
        return frames, fps

    if grid is not None:
        columns, rows = grid
        if columns < 1 or rows < 1:
            raise ValueError("grid must be positive")
        frame_w = image.width // columns
        frame_h = image.height // rows
        if frame_w * columns != image.width or frame_h * rows != image.height:
            raise ValueError("grid does not divide sprite dimensions")
        rgba = image.convert("RGBA")
        frames = [
            rgba.crop((col * frame_w, row * frame_h, (col + 1) * frame_w, (row + 1) * frame_h))
            for row in range(rows)
            for col in range(columns)
        ]
        return frames, None

    return [image.convert("RGBA")], None


def _corner_key(frame: Image.Image) -> Rgb | None:
    arr = np.asarray(frame)
    height, width = arr.shape[:2]
    patch = max(4, min(12, width // 8, height // 8))
    samples: list[np.ndarray] = []
    for y in (0, height - patch):
        for x in (0, width - patch):
            block = arr[y : y + patch, x : x + patch]
            visible = block[block[..., 3] > 8][:, :3]
            if len(visible):
                samples.append(visible)
    if not samples:
        return None
    merged = np.concatenate(samples, axis=0)
    return tuple(int(value) for value in np.median(merged, axis=0))


def _parse_key(value: str | None, frame: Image.Image) -> Rgb | None:
    if not value:
        return None
    value = value.strip().lower()
    if value == "auto":
        return _corner_key(frame)
    if value == "green":
        return (0, 255, 0)
    if value.startswith("#") and len(value) == 7:
        return tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))  # type: ignore[return-value]
    raise ValueError(f"invalid chroma key: {value}")


def chroma_key(frame: Image.Image, key: Rgb | None, tolerance: float, feather: int) -> Image.Image:
    if key is None:
        return frame.convert("RGBA")

    arr = np.asarray(frame.convert("RGBA")).astype(np.int16)
    rgb = arr[..., :3]
    source_alpha = arr[..., 3].astype(np.float32)
    distance = np.sqrt(
        (((rgb.astype(np.int32) - np.array(key, dtype=np.int32)) ** 2).sum(axis=2)).astype(
            np.float64
        )
    )
    threshold = max(0.0, min(100.0, tolerance)) / 100.0 * 441.67
    keep = distance > threshold

    mask = Image.fromarray((keep.astype(np.uint8) * 255), mode="L")
    if feather > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(radius=min(3, max(0, feather))))
    mask_alpha = np.asarray(mask).astype(np.float32)
    out_alpha = np.minimum(source_alpha, mask_alpha)

    # 绿幕去溢色：压掉边缘残留的绿色高光。
    if key[1] > max(key[0], key[2]) + 20:
        red, green, blue = rgb[..., 0], rgb[..., 1], rgb[..., 2]
        ceiling = np.maximum(red, blue)
        green = np.where(green > ceiling + 4, ceiling, green)
        rgb = np.stack([red, green, blue], axis=2)

    out = np.dstack([np.clip(rgb, 0, 255), np.clip(out_alpha, 0, 255)]).astype(np.uint8)
    return Image.fromarray(out, mode="RGBA")


def _alpha_bbox(frame: Image.Image) -> tuple[int, int, int, int] | None:
    alpha = frame.getchannel("A").point(lambda value: 255 if value > 8 else 0)
    return alpha.getbbox()


def _union_bbox(frames: Iterable[Image.Image]) -> tuple[int, int, int, int]:
    left = top = math.inf
    right = bottom = -math.inf
    for frame in frames:
        bbox = _alpha_bbox(frame)
        if bbox is None:
            continue
        left = min(left, bbox[0])
        top = min(top, bbox[1])
        right = max(right, bbox[2])
        bottom = max(bottom, bbox[3])
    if left is math.inf:
        raise ValueError("all frames are fully transparent")
    return int(left), int(top), int(right), int(bottom)


def _norm(value: float) -> float:
    return round(max(0.0, min(1.0, value)), 3)


def compute_hitboxes(content: tuple[int, int, int, int], frame_size: tuple[int, int]) -> dict:
    width, height = frame_size
    left, top, right, bottom = content
    bw = max(1, right - left)
    bh = max(1, bottom - top)
    nx1, ny1 = left / width, top / height
    nx2, ny2 = right / width, bottom / height

    head = [
        _norm(nx1 + 0.16 * (nx2 - nx1)),
        _norm(ny1 + 0.04 * (ny2 - ny1)),
        _norm(nx2 - 0.16 * (nx2 - nx1)),
        _norm(ny1 + 0.48 * (ny2 - ny1)),
    ]
    body = [
        _norm(nx1 + 0.10 * (nx2 - nx1)),
        _norm(ny1 + 0.44 * (ny2 - ny1)),
        _norm(nx2 - 0.10 * (nx2 - nx1)),
        _norm(ny1 + 0.94 * (ny2 - ny1)),
    ]
    return {"head": head, "body": body}


def _parse_loop_count(value: tuple[int, int]) -> list[int]:
    low, high = int(value[0]), int(value[1])
    if low < 1 or high < low:
        raise ValueError("loop_count must be 1 <= min <= max")
    return [low, high]


def pack_action(options: ActionOptions, source: Path) -> PackAction:
    raw_frames, source_fps = load_frames(source, options.grid)
    if not raw_frames:
        raise ValueError("no frames loaded")
    expected_size = raw_frames[0].size
    if any(frame.size != expected_size for frame in raw_frames):
        raise ValueError("all frames must share the same dimensions")

    key = _parse_key(options.chroma_key, raw_frames[0])
    frames = [chroma_key(frame, key, options.tolerance, options.feather) for frame in raw_frames]
    frame_w, frame_h = options.frame_size
    if frame_w < 8 or frame_h < 8:
        raise ValueError("frame size too small")
    padding = max(0.0, min(0.3, options.padding))
    baseline = max(0, min(frame_h // 2, int(options.baseline)))

    union = _union_bbox(frames)
    bw, bh = union[2] - union[0], union[3] - union[1]
    available_w = frame_w * (1 - 2 * padding)
    available_h = frame_h * (1 - 2 * padding)
    scale = min(available_w / max(1, bw), available_h / max(1, bh))
    if scale <= 0:
        raise ValueError("cannot fit frames")

    content_w = max(1, round(bw * scale))
    content_h = max(1, round(bh * scale))
    offset_x = (frame_w - content_w) // 2
    offset_y = frame_h - baseline - content_h

    normalized: list[Image.Image] = []
    for frame in frames:
        crop = frame.crop(union)
        resized = crop.resize((content_w, content_h), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (frame_w, frame_h), (0, 0, 0, 0))
        canvas.alpha_composite(resized, (offset_x, offset_y))
        normalized.append(canvas)

    count = len(normalized)
    segments = options.segments or {"loop": [0, count - 1]}
    segments = validate_segments(segments, count)
    fps = float(options.fps if options.fps > 0 else (source_fps or 12.0))
    columns = max(1, min(8, int(options.columns), count))
    rows = math.ceil(count / columns)
    sprite = Image.new("RGBA", (columns * frame_w, rows * frame_h), (0, 0, 0, 0))
    for index, frame in enumerate(normalized):
        sprite.alpha_composite(frame, ((index % columns) * frame_w, (index // columns) * frame_h))

    manifest = {
        "id": options.id,
        "name": options.name,
        "category": options.category,
        "fps": round(fps, 3),
        "frame_size": [frame_w, frame_h],
        "columns": columns,
        "segments": segments,
        "loop_count_range": _parse_loop_count(options.loop_count),
        "weight": float(options.weight),
        "cooldown_sec": max(0, int(options.cooldown)),
        "enabled": True,
        "interruptible": bool(options.interruptible),
        "hitboxes": compute_hitboxes(
            (offset_x, offset_y, offset_x + content_w, offset_y + content_h),
            (frame_w, frame_h),
        ),
    }
    return PackAction(manifest=manifest, frames=normalized, sprite=sprite)


def write_action(pack_action_result: PackAction, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    sprite_path = out_dir / "sprite.webp"
    pack_action_result.sprite.save(
        sprite_path, "WEBP", lossless=True, quality=100, method=6
    )
    (out_dir / "manifest.json").write_text(
        json.dumps(pack_action_result.manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
