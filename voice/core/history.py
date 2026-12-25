"""Read only complete exported projects. Never follow browser-visible symlinks."""

import json
import re

def projects(video_dir):
    items = []
    for path in video_dir.glob("*/project.json"):
        uid = path.parent.name
        if (
            not re.fullmatch("[a-f0-9]{16}", uid)
            or path.is_symlink()
            or path.parent.is_symlink()
        ):
            continue
        try:
            data = json.loads(path.read_text())
            voices = list(dict.fromkeys(row["voice"] for row in data["lines"]))
            voice = voices[0]
            if (
                not all(isinstance(v, str) for v in [*voices, data["title"]])
                or not 0 < data["duration"] < 86400
            ):
                continue
            items.append(
                {
                    "id": uid,
                    "engine": "local",
                    "voice": voice,
                    "voices": voices,
                    "saved": int(path.stat().st_mtime * 1000),
                    "duration": data["duration"],
                    "title": data["title"],
                }
            )
        except (OSError, IndexError, KeyError, ValueError, TypeError):
            continue
    return sorted(items, key=lambda item: -item["saved"])
