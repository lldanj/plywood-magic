#!/usr/bin/env python3
"""Tiny local server for the Plywood Cut Planner.

Serves ./public and appends JSON lines to ./logs:
  POST /api/feedback -> logs/feedback.jsonl   (the "?" button)
  POST /api/log      -> logs/usage.jsonl      (usage events)
  GET  /api/feedback -> list of feedback entries
  GET  /api/health   -> {"ok": true}
Only listens on 127.0.0.1. Standard library only.
"""
import datetime
import json
import os
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
LOGS = os.path.join(ROOT, "logs")
PORT = int(os.environ.get("PORT", "8765"))
MAX_BODY = 1_000_000
_lock = threading.Lock()


def append(name, record):
    os.makedirs(LOGS, exist_ok=True)
    record["server_ts"] = datetime.datetime.now().isoformat(timespec="seconds")
    with _lock, open(os.path.join(LOGS, name), "a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def read_lines(name):
    path = os.path.join(LOGS, name)
    if not os.path.exists(path):
        return []
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
    return out


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=PUBLIC, **k)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/api/health":
            return self._json(200, {"ok": True})
        if self.path == "/api/feedback":
            return self._json(200, read_lines("feedback.jsonl"))
        page, _, query = self.path.partition("?")
        if page in ("/", "/index.html"):
            self.path = "/Plywood-magic.html" + ("?" + query if query else "")
        return super().do_GET()

    def do_POST(self):
        target = {"/api/feedback": "feedback.jsonl", "/api/log": "usage.jsonl"}.get(self.path)
        if not target:
            return self._json(404, {"ok": False})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self._json(400, {"ok": False, "error": "bad length"})
        try:
            data = json.loads(self.rfile.read(length))
        except ValueError:
            return self._json(400, {"ok": False, "error": "bad json"})
        records = data if isinstance(data, list) else [data]
        for r in records:
            if isinstance(r, dict):
                append(target, r)
        return self._json(200, {"ok": True})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Plywood Cut Planner running at http://127.0.0.1:{PORT}/")
    server.serve_forever()
