#!/usr/bin/env python3
"""Tiny local server for Plywood Magic.

Serves ./public and appends JSON lines to ./logs:
  POST /api/feedback -> logs/feedback.jsonl   (the "?" button)
  POST /api/log      -> logs/usage.jsonl      (usage events)
  GET  /api/feedback -> list of feedback entries
  GET  /api/health   -> {"ok": true}
  POST /api/update   -> download a release from GitHub over this copy, then restart
Only listens on 127.0.0.1. Standard library only.
"""
import datetime
import json
import os
import re
import ssl
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
LOGS = os.path.join(ROOT, "logs")
PORT = int(os.environ.get("PORT", "8765"))
MAX_BODY = 1_000_000
_lock = threading.Lock()
REPO = "lldanj/plywood-magic"
TAG_RE = re.compile(r"^v\d+\.\d+\.\d+$")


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


class UpdateError(Exception):
    pass


def _ssl_context():
    """Verified HTTPS, also on Pythons that ship without a certificate store (python.org builds on macOS)."""
    ctx = ssl.create_default_context()
    for cafile in ("/etc/ssl/cert.pem", "/usr/local/etc/openssl/cert.pem", "/opt/homebrew/etc/openssl@3/cert.pem"):
        if os.path.exists(cafile):
            try:
                ctx.load_verify_locations(cafile)
            except (OSError, ssl.SSLError):
                pass
    try:
        import certifi
        ctx.load_verify_locations(certifi.where())
    except Exception:
        pass
    return ctx


def _get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "plywood-magic-updater", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=30, context=_ssl_context()) as r:
        return r.read()


def _safe(path):
    parts = path.split("/")
    return path and not path.startswith("/") and ".." not in parts and parts[0] not in ("logs", "docs", ".git")


def _tree(tag):
    data = json.loads(_get(f"https://api.github.com/repos/{REPO}/git/trees/{tag}?recursive=1"))
    return [e["path"] for e in data.get("tree", []) if e.get("type") == "blob" and _safe(e["path"])]


def update_to(tag, from_version):
    """Replace this copy's files with release `tag`. Logs are never touched."""
    if not TAG_RE.match(tag or ""):
        raise UpdateError("bad version tag")
    if os.path.exists(os.path.join(ROOT, ".git")):
        raise UpdateError("This is a development copy (it has a .git folder). Update it with git pull instead.")
    try:
        paths = _tree(tag)
        files = {p: _get(f"https://raw.githubusercontent.com/{REPO}/{tag}/{urllib.parse.quote(p)}") for p in paths}
    except Exception as e:  # network or GitHub error: nothing has been written yet
        raise UpdateError(f"couldn't download {tag}: {e}")
    changed = 0
    for p, data in files.items():
        dest = os.path.join(ROOT, *p.split("/"))
        mode = None
        if os.path.exists(dest):
            with open(dest, "rb") as f:
                if f.read() == data:
                    continue
            mode = os.stat(dest).st_mode & 0o777
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        tmp = dest + ".updating"
        with open(tmp, "wb") as f:
            f.write(data)
        os.chmod(tmp, mode if mode is not None else (0o755 if p.endswith((".command", ".py")) else 0o644))
        os.replace(tmp, dest)
        changed += 1
    old_tag = "v" + str(from_version or "")
    if TAG_RE.match(old_tag):
        try:
            for p in set(_tree(old_tag)) - set(files):
                dest = os.path.join(ROOT, *p.split("/"))
                if os.path.isfile(dest):
                    os.remove(dest)
        except Exception:
            pass  # old file list unavailable: leave old files in place
    return changed


def restart_soon():
    def go():
        time.sleep(0.7)
        os.execv(sys.executable, [sys.executable, os.path.abspath(__file__)])
    threading.Thread(target=go, daemon=True).start()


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

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _update(self):
        origin = self.headers.get("Origin")
        if origin and urllib.parse.urlparse(origin).hostname not in ("127.0.0.1", "localhost"):
            return self._json(403, {"ok": False, "error": "forbidden"})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._json(400, {"ok": False, "error": "expected JSON"})
        length = int(self.headers.get("Content-Length") or 0)
        try:
            data = json.loads(self.rfile.read(min(length, 10000)) or b"{}")
            changed = update_to(data.get("tag"), data.get("from"))
        except UpdateError as e:
            return self._json(400, {"ok": False, "error": str(e)})
        except ValueError:
            return self._json(400, {"ok": False, "error": "bad json"})
        append("usage.jsonl", {"ts": datetime.datetime.now().isoformat(), "event": "update_server", "data": {"to": data.get("tag"), "changed": changed}})
        self._json(200, {"ok": True, "changed": changed})
        restart_soon()

    def do_POST(self):
        if self.path == "/api/update":
            return self._update()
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
    print(f"Plywood Magic running at http://127.0.0.1:{PORT}/")
    server.serve_forever()
