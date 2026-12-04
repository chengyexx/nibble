#!/usr/bin/env python3
"""Generate the dev_mochi PNG frames and run them through tools/asset_packer.

Usage (from the repo root):
    uv run --project tools/asset_packer python tools/gen_mochi_pack.py
"""

from __future__ import annotations

import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
PACK_OUT = ROOT / "assets" / "packs" / "dev_mochi"
FRAME = 256
FPS = 12

CREAM = (252, 244, 226, 255)
CREAM_DARK = (238, 224, 198, 255)
OUTLINE = (122, 90, 70, 255)
INNER_EAR = (247, 196, 196, 255)
BLUSH = (244, 152, 152, 150)
EYE = (54, 47, 45, 255)
RICE = (255, 253, 245, 255)
SEAWEED = (47, 72, 58, 255)
MOUTH = (110, 62, 62, 255)


def ear(draw: ImageDraw.ImageDraw, cx: float, cy: float, side: int, squash: float) -> None:
    x = cx + side * 46
    y = cy - 86
    rx, ry = 27, 36 * squash
    draw.ellipse((x - rx, y - ry, x + rx, y + ry), fill=CREAM, outline=OUTLINE, width=5)
    draw.ellipse(
        (x - rx * 0.5, y - ry * 0.45, x + rx * 0.5, y + ry * 0.5),
        fill=INNER_EAR,
    )


def draw_eyes(draw: ImageDraw.ImageDraw, cx: float, cy: float, blink: bool, dizzy: bool) -> None:
    for offset in (-26, 26):
        x = cx + offset
        if dizzy:
            draw.line((x - 7, cy - 7, x + 7, cy + 7), fill=EYE, width=4)
            draw.line((x - 7, cy + 7, x + 7, cy - 7), fill=EYE, width=4)
        elif blink:
            draw.line((x - 8, cy, x + 8, cy), fill=EYE, width=4)
        else:
            draw.ellipse((x - 6, cy - 8, x + 6, cy + 6), fill=EYE)
            draw.ellipse((x - 2, cy - 5, x + 2, cy - 1), fill=(255, 255, 255, 255))


def draw_face(
    draw: ImageDraw.ImageDraw,
    cx: float,
    cy: float,
    blink: bool,
    dizzy: bool,
    chewing: bool,
    happy: bool,
) -> None:
    draw_eyes(draw, cx, cy + 16, blink, dizzy)
    draw.ellipse((cx - 52, cy + 28, cx - 30, cy + 40), fill=BLUSH)
    draw.ellipse((cx + 30, cy + 28, cx + 52, cy + 40), fill=BLUSH)
    if chewing:
        draw.ellipse((cx - 9, cy + 32, cx + 9, cy + 45), fill=MOUTH)
        draw.ellipse((cx - 5, cy + 36, cx + 5, cy + 42), fill=(235, 130, 130, 255))
    elif happy:
        draw.arc((cx - 16, cy + 26, cx + 16, cy + 46), 20, 160, fill=MOUTH, width=4)
    else:
        draw.arc((cx - 10, cy + 32, cx + 10, cy + 44), 15, 165, fill=MOUTH, width=3)


def draw_rice_ball(draw: ImageDraw.ImageDraw, cx: float, cy: float, lift: float) -> None:
    y = cy + 48 - lift
    draw.ellipse((cx - 32, y - 30, cx + 32, y + 30), fill=RICE, outline=(226, 216, 200, 255), width=3)
    draw.rounded_rectangle(
        (cx - 14, y - 28, cx + 14, y + 20),
        radius=4,
        fill=SEAWEED,
    )
    draw.ellipse((cx - 9, y + 2, cx - 4, y + 7), fill=(30, 30, 30, 255))
    draw.ellipse((cx + 4, y + 2, cx + 9, y + 7), fill=(30, 30, 30, 255))


def render(action: str, index: int, total: int) -> Image.Image:
    image = Image.new("RGBA", (FRAME, FRAME), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    cx, cy = 128.0, 154.0
    squash_x, squash_y = 1.0, 1.0
    shift_x, shift_y = 0.0, 0.0
    blink = False
    dizzy = False
    chewing = False
    happy = False
    lift = 0.0

    if action == "idle_stand":
        breathe = math.sin(index / total * math.tau)
        squash_x = 1.0 + 0.018 * breathe
        squash_y = 1.0 - 0.014 * breathe
        blink = index in {8, 9, 20}
    elif action == "idle_eat":
        if index < 6:
            lift = 62 * (1 - index / 5)
        elif index < 18:
            lift = 0
            squash_y = 1.0 + 0.015 * math.sin((index - 6) / 12 * math.tau * 2)
            chewing = True
        else:
            lift = 62 * ((index - 18) / 5)
            chewing = index < 21
        blink = index in {7, 18}
        cy += 4
    elif action == "dock_sit":
        squash_x = 1.10
        squash_y = 0.88
        shift_y = 14
        happy = True
        blink = index in {5, 6}
    elif action == "drag_struggle":
        shift_x = 7 * math.sin(index / total * math.tau * 2)
        squash_x = 1.02
        squash_y = 0.98
        dizzy = True
        chewing = index % 2 == 0
    else:
        raise ValueError(action)

    ear(draw, cx + shift_x, cy + shift_y, -1, squash_y)
    ear(draw, cx + shift_x, cy + shift_y, 1, squash_y)

    rx = 74 * squash_x
    ry = 68 * squash_y
    body = (
        cx - rx + shift_x,
        cy - ry + shift_y,
        cx + rx + shift_x,
        cy + ry + shift_y,
    )
    draw.ellipse(body, fill=CREAM, outline=OUTLINE, width=5)
    draw.ellipse(
        (cx - 46 + shift_x, cy - 52 + shift_y, cx + 6 + shift_x, cy - 12 + shift_y),
        fill=(255, 255, 255, 80),
    )
    draw.ellipse(
        (cx - 58 + shift_x, cy + 50 + shift_y, cx - 26 + shift_x, cy + 76 + shift_y),
        fill=CREAM_DARK,
    )
    draw.ellipse(
        (cx + 26 + shift_x, cy + 50 + shift_y, cx + 58 + shift_x, cy + 76 + shift_y),
        fill=CREAM_DARK,
    )

    draw_face(draw, cx + shift_x, cy + shift_y, blink, dizzy, chewing, happy)
    if action == "idle_eat":
        draw_rice_ball(draw, cx + shift_x, cy + shift_y, lift)
    if action == "dock_sit":
        draw.arc(
            (cx - 22 + shift_x, cy + 30 + shift_y, cx - 6 + shift_x, cy + 42 + shift_y),
            200,
            340,
            fill=MOUTH,
            width=3,
        )
        draw.arc(
            (cx + 6 + shift_x, cy + 30 + shift_y, cx + 22 + shift_x, cy + 42 + shift_y),
            200,
            340,
            fill=MOUTH,
            width=3,
        )
    if action == "drag_struggle":
        draw.ellipse(
            (cx + 58 + shift_x, cy - 40 + shift_y, cx + 70 + shift_x, cy - 28 + shift_y),
            fill=(140, 206, 245, 220),
        )
    return image


ACTIONS = [
    {
        "id": "idle_stand",
        "name": "Mochi 待机",
        "category": "base",
        "frames": 24,
        "segments": {"loop": [0, 23]},
        "loop_count_range": [1, 1],
        "weight": 100,
        "cooldown_sec": 0,
    },
    {
        "id": "idle_eat",
        "name": "Mochi 干饭",
        "category": "idle",
        "frames": 24,
        "segments": {"enter": [0, 5], "loop": [6, 17], "exit": [18, 23]},
        "loop_count_range": [2, 4],
        "weight": 40,
        "cooldown_sec": 8,
    },
    {
        "id": "dock_sit",
        "name": "Mochi 坐边",
        "category": "dock",
        "frames": 12,
        "segments": {"loop": [0, 11]},
        "loop_count_range": [1, 1],
        "weight": 0,
        "cooldown_sec": 0,
    },
    {
        "id": "drag_struggle",
        "name": "Mochi 挣扎",
        "category": "drag",
        "frames": 8,
        "segments": {"loop": [0, 7]},
        "loop_count_range": [1, 1],
        "weight": 0,
        "cooldown_sec": 0,
    },
]


def main() -> int:
    build = Path(tempfile.mkdtemp(prefix="nibble-mochi-"))
    frames_root = build / "frames"
    actions_json = {
        "actions": [
            {
                **action,
                "fps": FPS,
                "frames": action["id"],
            }
            for action in ACTIONS
        ]
    }
    try:
        for action in ACTIONS:
            action_dir = frames_root / action["id"]
            action_dir.mkdir(parents=True)
            for index in range(action["frames"]):
                render(action["id"], index, action["frames"]).save(
                    action_dir / f"frame_{index + 1:02d}.png"
                )
        (frames_root / "actions.json").write_text(
            json.dumps(actions_json, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

        env = os.environ.copy()
        env["PYTHONPATH"] = str(ROOT / "tools" / "asset_packer") + os.pathsep + env.get(
            "PYTHONPATH", ""
        )
        command = [
            sys.executable,
            "-m",
            "asset_packer",
            "pack-pack",
            "--input",
            str(frames_root),
            "--out",
            str(PACK_OUT),
            "--id",
            "dev_mochi",
            "--name",
            "Mochi 团子",
            "--author",
            "nibble",
            "--version",
            "0.1.0",
            "--preview-action",
            "idle_stand",
        ]
        subprocess.run(command, check=True, cwd=ROOT, env=env)
        subprocess.run(
            [sys.executable, "-m", "asset_packer", "validate", str(PACK_OUT)],
            check=True,
            cwd=ROOT,
            env=env,
        )
        print(f"generated {PACK_OUT}")
        return 0
    finally:
        shutil.rmtree(build, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
