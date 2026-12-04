from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

from asset_packer.pipeline import ActionOptions, load_frames, pack_action, write_action
from asset_packer.validate import validate_pack


def make_frame(size: int, box: tuple[int, int, int, int], color=(230, 120, 90, 255)) -> Image.Image:
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rectangle(box, fill=color)
    return image


def test_png_sequence_union_alignment(tmp_path: Path) -> None:
    frames_dir = tmp_path / "frames"
    frames_dir.mkdir()
    for index, left in enumerate((8, 14, 20)):
        make_frame(64, (left, 20, left + 16, 50)).save(frames_dir / f"frame_{index + 1}.png")

    result = pack_action(
        ActionOptions(
            id="walk",
            name="走",
            frame_size=(64, 64),
            columns=8,
            padding=0.1,
            baseline=4,
            segments={"loop": [0, 2]},
            loop_count=(1, 1),
            chroma_key=None,
        ),
        frames_dir,
    )
    out = tmp_path / "actions" / "walk"
    write_action(result, out)

    assert result.sprite.width == 3 * 64
    assert result.sprite.height == 64
    assert validate_pack_dir(tmp_path) == []

    bottoms = []
    for index in range(3):
        frame = result.sprite.crop((index * 64, 0, (index + 1) * 64, 64))
        bbox = frame.getchannel("A").point(lambda value: 255 if value > 8 else 0).getbbox()
        assert bbox is not None
        bottoms.append(bbox[3])
    assert len(set(bottoms)) == 1
    assert bottoms[0] == 60


def test_chroma_key_and_despill(tmp_path: Path) -> None:
    source = Image.new("RGBA", (64, 64), (0, 255, 0, 255))
    draw = ImageDraw.Draw(source)
    draw.rectangle((24, 24, 40, 40), fill=(220, 40, 40, 255))
    path = tmp_path / "green.png"
    source.save(path)

    result = pack_action(
        ActionOptions(
            id="keyed",
            name="keyed",
            frame_size=(64, 64),
            chroma_key="auto",
            tolerance=20,
            feather=0,
            segments={"loop": [0, 0]},
            loop_count=(1, 1),
        ),
        path,
    )
    frame = result.frames[0]
    assert frame.getpixel((1, 1))[3] == 0
    assert frame.getpixel((32, 32))[3] > 200


def test_animated_gif_reads_duration(tmp_path: Path) -> None:
    frames = [make_frame(48, (10 + index * 4, 10, 30 + index * 4, 30)) for index in range(3)]
    gif = tmp_path / "anim.gif"
    frames[0].save(gif, save_all=True, append_images=frames[1:], duration=80, loop=0)

    result = pack_action(
        ActionOptions(
            id="gif",
            name="gif",
            frame_size=(48, 48),
            fps=0,
            segments={"loop": [0, 2]},
            loop_count=(1, 1),
        ),
        gif,
    )
    assert result.manifest["fps"] == 12.5
    assert len(result.frames) == 3


def test_sprite_grid_and_hitboxes(tmp_path: Path) -> None:
    sheet = Image.new("RGBA", (96, 48), (0, 0, 0, 0))
    sheet.alpha_composite(make_frame(48, (10, 10, 30, 40)), (0, 0))
    sheet.alpha_composite(make_frame(48, (14, 12, 34, 40)), (48, 0))
    path = tmp_path / "sheet.png"
    sheet.save(path)

    frames, _ = load_frames(path, (2, 1))
    assert len(frames) == 2

    result = pack_action(
        ActionOptions(
            id="grid",
            name="grid",
            frame_size=(48, 48),
            grid=(2, 1),
            segments={"loop": [0, 1]},
            loop_count=(1, 1),
        ),
        path,
    )
    hitboxes = result.manifest["hitboxes"]
    for rect in hitboxes.values():
        x1, y1, x2, y2 = rect
        assert 0 <= x1 < x2 <= 1
        assert 0 <= y1 < y2 <= 1


def test_validate_rejects_bad_segments_and_hitboxes(tmp_path: Path) -> None:
    action_dir = tmp_path / "actions" / "bad"
    action_dir.mkdir(parents=True)
    result = pack_action(
        ActionOptions(
            id="bad",
            name="bad",
            frame_size=(32, 32),
            segments={"loop": [0, 0]},
            loop_count=(1, 1),
        ),
        _write_frame(tmp_path / "source.png", 32),
    )
    write_action(result, action_dir)
    manifest = json.loads((action_dir / "manifest.json").read_text(encoding="utf-8"))
    manifest["segments"] = {"loop": [0, 99]}
    manifest["hitboxes"]["head"] = [0.8, 0.2, 0.2, 0.5]
    (action_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    pack = {
        "id": "bad_pack",
        "name": "bad",
        "actions_dir": "actions",
        "actions": ["bad"],
        "preview_action": "bad",
    }
    (tmp_path / "pack.json").write_text(json.dumps(pack), encoding="utf-8")

    errors = validate_pack(tmp_path)
    assert any("out of range" in error for error in errors)
    assert any("hitboxes" in error for error in errors)


def test_pack_pack_cli(tmp_path: Path) -> None:
    input_dir = tmp_path / "frames"
    for action_id, box in (("idle", (10, 10, 30, 36)), ("eat", (12, 12, 32, 36))):
        action_frames = input_dir / action_id
        action_frames.mkdir(parents=True)
        make_frame(48, box).save(action_frames / "frame_1.png")
    descriptor = {
        "actions": [
            {
                "id": "idle",
                "name": "待机",
                "category": "base",
                "fps": 12,
                "segments": {"loop": [0, 0]},
                "loop_count_range": [1, 1],
                "weight": 100,
                "cooldown_sec": 0,
            },
            {
                "id": "eat",
                "name": "吃",
                "category": "idle",
                "fps": 12,
                "segments": {"loop": [0, 0]},
                "loop_count_range": [1, 1],
                "weight": 40,
                "cooldown_sec": 8,
            },
        ]
    }
    (input_dir / "actions.json").write_text(json.dumps(descriptor), encoding="utf-8")
    out = tmp_path / "pack"

    completed = subprocess.run(
        [
            sys.executable,
            "-m",
            "asset_packer",
            "pack-pack",
            "--input",
            str(input_dir),
            "--out",
            str(out),
            "--id",
            "test_pack",
            "--name",
            "测试包",
            "--author",
            "tests",
        ],
        check=False,
        capture_output=True,
        text=True,
    )
    assert completed.returncode == 0, completed.stderr
    assert validate_pack(out) == []
    pack = json.loads((out / "pack.json").read_text(encoding="utf-8"))
    assert pack["actions"] == ["idle", "eat"]
    assert pack["preview_action"] == "idle"


def _write_frame(path: Path, size: int) -> Path:
    make_frame(size, (8, 8, 24, 28)).save(path)
    return path


def validate_pack_dir(root: Path) -> list[str]:
    pack = {
        "id": "walk",
        "name": "walk",
        "actions_dir": "actions",
        "actions": ["walk"],
        "preview_action": "walk",
    }
    (root / "pack.json").write_text(json.dumps(pack), encoding="utf-8")
    return validate_pack(root)
