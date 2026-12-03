#!/usr/bin/env python3
"""生成 nibble M1 开发用占位动作包 (assets/packs/dev_dummy)。

用法:
    uv run --with pillow tools/gen_dummy_pack.py
    uv run --with pillow tools/gen_dummy_pack.py --out assets/packs/dev_dummy

约束:
- 单帧 256x256，每行最多 8 列，透明底 WebP（无损）。
- 每帧绘制形状 + 阶段/帧号水印，方便肉眼验证 FSM 段切换。
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

FRAME = 256
COLUMNS = 8
FPS = 12
ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "assets" / "packs" / "dev_dummy"

HITBOXES = {
    "head": [0.25, 0.15, 0.75, 0.48],
    "body": [0.22, 0.48, 0.78, 0.88],
}


def load_font(size: int = 30) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in (
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/msyhbd.ttc",
    ):
        try:
            return ImageFont.truetype(candidate, size)
        except OSError:
            continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # Pillow < 10.1
        return ImageFont.load_default()


FONT = load_font(30)


def draw_watermark(draw: ImageDraw.ImageDraw, text: str, y: int = 206) -> None:
    left, top, right, bottom = draw.textbbox((0, 0), text, font=FONT)
    width, height = right - left, bottom - top
    x = (FRAME - width) / 2
    draw.rounded_rectangle(
        [x - 12, y - 6, x + width + 12, y + height + 6],
        radius=9,
        fill=(0, 0, 0, 200),
    )
    draw.text(
        (x, y),
        text,
        font=FONT,
        fill=(255, 255, 255, 255),
        stroke_width=1,
        stroke_fill=(0, 0, 0, 255),
    )


def frame_stand(index: int, total: int) -> Image.Image:
    image = Image.new("RGBA", (FRAME, FRAME), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    phase = index / total
    scale = 1.0 + 0.07 * math.sin(phase * math.tau)
    radius = 78 * scale
    center = (FRAME / 2, 128)
    draw.ellipse(
        [
            center[0] - radius,
            center[1] - radius,
            center[0] + radius,
            center[1] + radius,
        ],
        fill=(76, 175, 80, 238),
        outline=(46, 125, 50, 255),
        width=6,
    )
    # 高光
    draw.ellipse(
        [center[0] - 44, center[1] - 54, center[0] - 4, center[1] - 14],
        fill=(200, 245, 200, 90),
    )
    draw_watermark(draw, f"L-{index:02d}")
    return image


def frame_eat(index: int) -> Image.Image:
    image = Image.new("RGBA", (FRAME, FRAME), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    if index < 6:
        stage = "E"
        progress = index / 5
        offset = 74 * (1 - progress)
        chew = 0.0
    elif index < 18:
        stage = "L"
        offset = 0.0
        chew = math.sin((index - 6) / 12 * math.tau * 2) * 9
    else:
        stage = "X"
        progress = (index - 18) / 5
        offset = 74 * progress
        chew = 0.0

    top = 146 + offset + chew
    # 手臂
    draw.ellipse([56, top + 34, 92, top + 70], fill=(144, 202, 249, 235))
    draw.ellipse([164, top + 34, 200, top + 70], fill=(144, 202, 249, 235))
    # 碗
    draw.rounded_rectangle(
        [70, top, 186, top + 78],
        radius=22,
        fill=(66, 165, 245, 240),
        outline=(25, 118, 210, 255),
        width=6,
    )
    # 米饭
    draw.ellipse(
        [86, top - 16, 170, top + 30],
        fill=(255, 253, 240, 245),
        outline=(224, 224, 224, 255),
        width=3,
    )
    draw_watermark(draw, f"{stage}-{index:02d}")
    return image


def frame_drag(index: int) -> Image.Image:
    image = Image.new("RGBA", (FRAME, FRAME), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    angle = math.radians(12 * math.sin(index / 8 * math.tau))
    dx = 12 * math.sin(index / 8 * math.tau * 2)
    cx, cy = 128.0, 138.0

    def rotate(x: float, y: float) -> tuple[float, float]:
        rx = x - cx
        ry = y - cy
        return (
            cx + rx * math.cos(angle) - ry * math.sin(angle) + dx,
            cy + rx * math.sin(angle) + ry * math.cos(angle),
        )

    points = [rotate(128, 54), rotate(64, 198), rotate(192, 198)]
    draw.polygon(points, fill=(239, 83, 80, 239), outline=(183, 28, 28, 255), width=6)
    draw_watermark(draw, f"D-{index:02d}")
    return image


ACTIONS = [
    {
        "id": "idle_stand",
        "name": "占位站立",
        "category": "base",
        "frames": 12,
        "segments": {"loop": [0, 11]},
        "loop_count_range": [1, 1],
        "weight": 100,
        "cooldown_sec": 0,
        "draw": "stand",
    },
    {
        "id": "idle_eat",
        "name": "占位干饭",
        "category": "idle",
        "frames": 24,
        "segments": {"enter": [0, 5], "loop": [6, 17], "exit": [18, 23]},
        "loop_count_range": [2, 4],
        "weight": 40,
        "cooldown_sec": 8,
        "draw": "eat",
    },
    {
        "id": "drag_struggle",
        "name": "占位挣扎",
        "category": "drag",
        "frames": 8,
        "segments": {"loop": [0, 7]},
        "loop_count_range": [1, 1],
        "weight": 0,
        "cooldown_sec": 0,
        "draw": "drag",
    },
]


def build_sheet(action: dict) -> tuple[Image.Image, int]:
    total = int(action["frames"])
    rows = math.ceil(total / COLUMNS)
    sheet = Image.new("RGBA", (COLUMNS * FRAME, rows * FRAME), (0, 0, 0, 0))

    for index in range(total):
        if action["draw"] == "stand":
            frame = frame_stand(index, total)
        elif action["draw"] == "eat":
            frame = frame_eat(index)
        else:
            frame = frame_drag(index)

        col = index % COLUMNS
        row = index // COLUMNS
        sheet.paste(frame, (col * FRAME, row * FRAME), frame)

    return sheet, rows


def write_action(out: Path, action: dict) -> None:
    action_dir = out / "actions" / action["id"]
    action_dir.mkdir(parents=True, exist_ok=True)

    sheet, rows = build_sheet(action)
    sprite_path = action_dir / "sprite.webp"
    sheet.save(sprite_path, "WEBP", lossless=True, quality=100, method=6)

    manifest = {
        "id": action["id"],
        "name": action["name"],
        "category": action["category"],
        "fps": FPS,
        "frame_size": [FRAME, FRAME],
        "columns": COLUMNS,
        "segments": action["segments"],
        "loop_count_range": action["loop_count_range"],
        "weight": action["weight"],
        "cooldown_sec": action["cooldown_sec"],
        "enabled": True,
        "interruptible": True,
        "hitboxes": HITBOXES,
    }
    (action_dir / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    with Image.open(sprite_path) as check:
        expected = (COLUMNS * FRAME, rows * FRAME)
        if check.size != expected:
            raise RuntimeError(f"{sprite_path} size {check.size} != {expected}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate nibble dev_dummy action pack")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    out: Path = args.out.resolve()

    if (out / "actions").exists():
        shutil.rmtree(out / "actions")
    out.mkdir(parents=True, exist_ok=True)

    for action in ACTIONS:
        write_action(out, action)

    pack = {
        "id": "dev_dummy",
        "name": "开发占位动作包",
        "version": "0.1.0",
        "default_scale": 1.0,
        "anchor": [0.5, 0.94],
        "actions_dir": "actions",
    }
    (out / "pack.json").write_text(
        json.dumps(pack, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print(f"generated {out}")
    for action in ACTIONS:
        sprite = out / "actions" / action["id"] / "sprite.webp"
        print(f"  - {action['id']}: {action['frames']} frames, {sprite.stat().st_size} bytes")


if __name__ == "__main__":
    main()
