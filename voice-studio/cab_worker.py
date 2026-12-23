"""Private pipe adapter for CAB Video. No network listener or HTTP server."""
import base64
import io
import json
import os
import sys
import threading
import traceback
from concurrent.futures import ThreadPoolExecutor
from email.message import Message
from types import SimpleNamespace

from desk import Desk

# Reserve a dedicated pipe so native model logs cannot corrupt responses.
output = os.fdopen(3, "wb")
lock = threading.Lock()


class Command(Desk):
    def __init__(self, request):
        self.path = request["path"]
        self.server = SimpleNamespace(host=request["host"], cloud_enabled=False)
        self.headers = Message()
        for key in ("host", "origin", "content-type"):
            if request.get(key):
                self.headers[key] = request[key]
        body = request.get("body", "").encode()
        self.headers["Content-Length"] = str(len(body))
        self.rfile = io.BytesIO(body)

    def reply(self, data, mime="application/json", status=200):
        if isinstance(data, dict):
            data = json.dumps(data, ensure_ascii=False).encode()
        return dict(status=status, mime=mime, data=base64.b64encode(data).decode())

    def send_error(self, code, *args):
        return self.reply({"error": "无法访问此资源"}, status=code)

    def send_file(self, file, mime):
        # Paths are resolved only by the existing allow-listed media handlers.
        return dict(status=200, mime=mime, file=str(file.resolve()))


def dispatch(request):
    try:
        command = Command(request)
        result = command.do_POST() if request["method"] == "POST" else command.do_GET()
        if not result:
            raise RuntimeError("Missing response")
    except Exception:
        traceback.print_exc()
        result = dict(status=500, mime="application/json", data="e30=")
    line = json.dumps(dict(id=request["id"], **result)).encode() + b"\n"
    with lock:
        output.write(line)
        output.flush()


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=6) as pool:
        for line in sys.stdin.buffer:
            pool.submit(dispatch, json.loads(line))
