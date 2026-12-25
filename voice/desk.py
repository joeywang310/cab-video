"""CAB Video local voice desk commands."""
import base64
import json
import re
from typing import ClassVar

import studio
import video
from core import bundles, datasets
from core.diagnostics import check, model_status
from core.history import projects
from core.jobs import CharacterJobs, recordings
from core.paths import DESIGN, MODEL, ROOT, SAMPLES

JOBS = CharacterJobs()


class Desk(studio.Handler):
    workbench = True
    limits: ClassVar = {
        **studio.Handler.limits,
        "/desk/unpack": 18 * 1024**2,
        "/desk/dataset/export": 25 * 1024**2,
        "/desk/dataset/import": 25 * 1024**2,
        "/desk/characters": 25 * 1024**2,
        "/desk/cancel": 256,
        "/desk/release": 256,
    }
    serialized = studio.Handler.serialized | {"/desk/release"}

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.send_error(403)
        path = self.path
        if path == "/desk/info":
            catalog = video.characters.catalog()
            return self.reply(
                {
                    "history": projects(video.VIDEO),
                    **catalog,
                    "local": model_status(MODEL)["ready"],
                    "design": model_status(DESIGN)["ready"],
                    "samples": [k for k, p in SAMPLES.items() if p.is_file()]
                    + [
                        item["id"]
                        for item in catalog["items"]
                        if item["kind"] != "builtin"
                    ],
                    "job": JOBS.status(),
                }
            )
        match = re.fullmatch(r"/desk/pack/([a-z][a-z0-9_-]{0,39})\.zip", path)
        if match:
            try:
                return self.reply(bundles.pack(match[1]), "application/zip")
            except ValueError as exc:
                return self.reply({"error": str(exc)}, status=400)
        if path == "/desk/example":
            base = ROOT / "audio/yuzu"
            rows = json.loads((base / "manifest.json").read_text())
            return self.reply(
                {"clips": [{"id": row["id"], "text": row["text"]} for row in rows]}
            )
        if re.fullmatch(
            r"/desk/example/(warm|night|curious|adventure|gentle)\.wav", path
        ):
            file = ROOT / "audio/yuzu" / path.rsplit("/", 1)[1]
            if file.is_file() and not file.is_symlink():
                return self.send_file(file, "audio/wav")
            return self.send_error(404)
        if path == "/desk/job":
            return self.reply(JOBS.status())
        if path == "/desk/doctor":
            return self.reply({**check(), "loaded": studio.MODEL is not None})
        if path.startswith("/sample/"):
            file = SAMPLES.get(path[8:])
            if not file:
                try:
                    file = video.characters.profile(path[8:])[1]
                except ValueError:
                    return self.send_error(404)
            if file and file.is_file() and not file.is_symlink():
                return self.send_file(file, "audio/wav")
            return self.send_error(404)
        return super().do_GET()

    def action(self, body):
        if self.path == "/desk/dataset/export":
            return datasets.pack(recordings(body.get("clips")))
        if self.path == "/desk/dataset/import":
            rows = datasets.unpack(base64.b64decode(body["bundle"], validate=True))
            return {
                "clips": [
                    {
                        "text": row["text"],
                        "audio": base64.b64encode(row["file"].read()).decode("ascii"),
                    }
                    for row in rows
                ]
            }
        if self.path == "/desk/unpack":
            raw = base64.b64decode(body["bundle"], validate=True)
            data = bundles.unpack(raw, key=body.get("id"), name=body.get("name"))
            return {"id": data["id"]}
        if self.path == "/desk/characters":
            return JOBS.start(body, studio.get_model, studio.release_model)
        if self.path == "/desk/cancel":
            return JOBS.cancel(body.get("task"))
        if self.path == "/desk/release":
            studio.release_model()
            return {"loaded": False}
        return super().action(body)
