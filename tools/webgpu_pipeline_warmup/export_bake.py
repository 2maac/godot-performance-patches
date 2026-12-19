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
MAX_WGSL_SIZE = 512 * 1024 * 1024


def _atomic_write(target, writer):
    target.parent.mkdir(exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as out:
        tmp = Path(out.name)
        writer(out)
    try:
        tmp.chmod(target.parent.stat().st_mode & 0o644)
        os.replace(tmp, target)
    finally:
        if tmp.exists():
            tmp.unlink()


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
    def write(out):
        with gzip.GzipFile(fileobj=out, mode="wb", compresslevel=3, mtime=0) as gz:
            gz.write(json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    _atomic_write(target, write)


def save_wgsl(data, target):
    # The browser sends a gzip-compressed "GWSL" binary table when available,
    # or the uncompressed table when CompressionStream is unavailable.
    if len(data) < 12 or not (data[:2] == b"\x1f\x8b" or data[:4] == b"GWSL"):
        raise ValueError("bad WGSL bake")
    def write(out):
        out.write(data)
    _atomic_write(target, write)


def capture(page, capture_manifest=True, capture_wgsl=False):
    if not capture_manifest and not capture_wgsl:
        return False
    done = threading.Event()
    lock = threading.Lock()
    wanted = set()
    received = set()
    if capture_manifest:
        wanted.add("manifest")
    if capture_wgsl:
        wanted.add("wgsl")

    def mark(kind):
        with lock:
            received.add(kind)
            if wanted <= received:
                done.set()

    prefix = "/" + secrets.token_hex(24) + "/"
    base = page.stem
    files = {base + suffix for suffix in (
        ".html", ".js", ".loader.js", ".engine.js", ".pck", ".wasm", ".png",
        ".icon.png", ".apple-touch-icon.png", ".audio.worklet.js",
        ".audio.position.worklet.js", ".worker.js")}
    files.update(("grit_warmup.js", "grit_warmup_config.js", "grit_wgsl_bake.bin", page.name))
    manifest_target = page.parent / "warmup" / "grit_manifest_portable.json.gz"
    wgsl_target = page.parent / "grit_wgsl_bake.bin"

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
                body = ('window.__GRIT_WARMUP_CONFIG = {mode:"capture", capture_manifest:%s, capture_wgsl:%s};%s'
                        % ("true" if capture_manifest else "false",
                           "true" if capture_wgsl else "false",
                           "window.__GRIT_WGSL_CAPTURE = true;" if capture_wgsl else "")).encode()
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
            if self.headers.get("Origin") != origin:
                return self.send_error(403)
            path = urllib.parse.urlsplit(self.path).path
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if path == prefix + "capture":
                    if not capture_manifest:
                        return self.send_error(404)
                    if not 0 < size <= MAX_SIZE:
                        return self.send_error(413)
                    save_capture(self.rfile.read(size), manifest_target)
                    mark("manifest")
                elif path == prefix + "capture_wgsl":
                    if not capture_wgsl:
                        return self.send_error(404)
                    if not 0 < size <= MAX_WGSL_SIZE:
                        return self.send_error(413)
                    save_wgsl(self.rfile.read(size), wgsl_target)
                    mark("wgsl")
                else:
                    return self.send_error(404)
            except (OSError, ValueError, AttributeError):
                return self.send_error(400)
            self.send_response(204)
            self.end_headers()

    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        origin = "http://127.0.0.1:%d" % server.server_port
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            if not webbrowser.open_new_tab(origin + prefix + urllib.parse.quote(page.name)):
                return False
            return done.wait(150)
        finally:
            server.shutdown()


def main(argv):
    if not argv:
        print("usage: export_bake.py <page.html> [--wgsl] [--no-manifest]", file=sys.stderr)
        return 2
    page = Path(argv[0]).resolve()
    flags = set(argv[1:])
    capture_manifest = "--no-manifest" not in flags
    capture_wgsl = "--wgsl" in flags
    try:
        return 0 if capture(page, capture_manifest, capture_wgsl) else 1
    except (OSError, webbrowser.Error) as exc:
        print("WebGPU preview unavailable: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
