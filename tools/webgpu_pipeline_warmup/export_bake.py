"""One local, browser-independent WebGPU capture for HTML5 Fast exports."""
import gzip
import http.server
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile
import threading
import urllib.parse
import webbrowser

MAX_SIZE = 64 * 1024 * 1024


def save_capture(body, target):
    data = json.loads(body)
    for name in ("shaders", "bgls", "layouts", "compute", "render"):
        if not isinstance(data.get(name), list):
            raise ValueError(name)
    if not data["shaders"] or not (data["render"] or data["compute"]):
        raise ValueError("No WebGPU pipelines")
    # These are portable WebGPU descriptors. Do not copy the host's OS tag,
    # adapter information, user agent or any GPU driver binaries.
    data["meta"] = {"portable": True}
    target.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as out:
        tmp = Path(out.name)
    try:
        with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=3) as out:
            json.dump(data, out, separators=(",", ":"), ensure_ascii=False)
        tmp.chmod(target.parent.parent.stat().st_mode & 0o644)
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            tmp.unlink()


def capture(page):
    done = threading.Event()
    prefix = "/" + secrets.token_hex(24) + "/"
    base = page.stem
    files = {base + suffix for suffix in (
        ".html", ".js", ".loader.js", ".engine.js", ".pck", ".wasm", ".png",
        ".icon.png", ".apple-touch-icon.png", ".audio.worklet.js",
        ".audio.position.worklet.js", ".worker.js")}
    files.update(("grit_warmup.js", "grit_warmup_config.js", page.name))
    target = page.parent / "warmup" / "grit_manifest_portable.json.gz"

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def end_headers(self):
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            super().end_headers()

        def do_GET(self):
            path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
            name = path[len(prefix):]
            if not path.startswith(prefix) or name not in files:
                return self.send_error(404)
            if name == "grit_warmup_config.js":
                # Only this temporary loopback page can submit a recording.
                body = b'window.__GRIT_WARMUP_CONFIG = {mode:"capture"};'
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            file = page.parent / name
            if not file.is_file() or file.is_symlink():
                return self.send_error(404)
            types = {".html": "text/html", ".js": "application/javascript",
                     ".wasm": "application/wasm", ".png": "image/png"}
            with file.open("rb") as stream:
                self.send_response(200)
                self.send_header("Content-Type", types.get(file.suffix, "application/octet-stream"))
                self.send_header("Content-Length", str(file.stat().st_size))
                self.end_headers()
                while chunk := stream.read(1024 * 1024):
                    self.wfile.write(chunk)

        def do_POST(self):
            if self.path != prefix + "capture" or self.headers.get("Origin") != origin:
                return self.send_error(403)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_SIZE:
                    return self.send_error(413)
                save_capture(self.rfile.read(size), target)
            except (OSError, ValueError, AttributeError):
                return self.send_error(400)
            self.send_response(204)
            self.end_headers()
            done.set()

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        origin = "http://127.0.0.1:%d" % server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            if not webbrowser.open_new_tab(origin + prefix + urllib.parse.quote(page.name)):
                return False
            return done.wait(150)
        finally:
            server.shutdown()


if __name__ == "__main__":
    try:
        sys.exit(0 if capture(Path(sys.argv[1]).resolve()) else 1)
    except (OSError, webbrowser.Error) as exc:
        sys.exit("WebGPU preview unavailable: " + str(exc))
