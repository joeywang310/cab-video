import contextlib
import gc
import json
import sys
import traceback
from typing import ClassVar

import video_server
from core.compute import Busy, exclusive
from offline import load

MODEL = None


def get_model():
    global MODEL
    if MODEL is None:
        MODEL = load()
    return MODEL


def release_model():
    global MODEL
    MODEL = None
    gc.collect()
    if "mlx.core" in sys.modules:
        sys.modules["mlx.core"].clear_cache()


class Handler:
    workbench = False
    limits: ClassVar = {
        **{
            "/video/" + route: 524288
            for route in ("take", "export", "split", "restore", "character", "segment")
        },
    }
    serialized: ClassVar = {"/video/take", "/video/export"}
    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.send_error(403)
        if self.path == "/favicon.ico":
            return self.reply(b"", "image/x-icon", 204)
        if self.path.startswith("/video"):
            return video_server.read(self)
        return self.send_error(404)

    def do_POST(self):
        host = self.server.host
        if (
            self.path not in self.limits
            or self.headers.get("Host") != host
            or self.headers.get("Origin") != "http://" + host
            or self.headers.get_content_type() != "application/json"
        ):
            return self.send_error(403)
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= self.limits[self.path]:
                return self.reply({"error": "内容为空或超过大小限制。"}, status=413)
            body = json.loads(self.rfile.read(size))
            if not isinstance(body, dict):
                raise TypeError
            with (
                exclusive()
                if self.path in self.serialized
                else contextlib.nullcontext()
            ):
                result = self.action(body)
        except Busy as exc:
            return self.reply({"error": str(exc)}, status=409)
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            message = str(exc) if isinstance(exc, ValueError) else "请检查输入参数。"
            return self.reply({"error": message}, status=400)
        except (Exception, SystemExit):  # noqa: BLE001 - keep the worker alive
            traceback.print_exc()
            return self.reply(
                {"error": "本地处理失败，请查看启动窗口。已完成的句子可继续使用。"},
                status=500,
            )
        if isinstance(result, bytes):
            return self.reply(result, "application/zip")
        return self.reply(result)

    def action(self, body):
        if self.path.startswith("/video/"):
            return video_server.action(self.path, body, get_model)
        raise ValueError("未知操作")
