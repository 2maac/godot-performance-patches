"""Test the export preview handler without opening a browser or TCP socket."""
import gzip
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

import export_bake


class PreviewTest(unittest.TestCase):
    def test_preview_and_capture(self):
        class Server:
            server_port = 34567

            def __init__(self, address, handler):
                self.handler = handler
                self.address = address
                self.__class__.current = self

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                pass

            def serve_forever(self):
                pass

            def shutdown(self):
                pass

        def browser(url):
            server = Server.current
            self.assertEqual(server.address, ("127.0.0.1", 0))
            path = urlsplit(url).path
            prefix = path.rsplit("/", 1)[0] + "/"

            def request(resource, body=None):
                stream = io.BytesIO()
                handler = object.__new__(server.handler)
                handler.path = resource
                handler.requestline = resource
                handler.headers = {"Origin": "http://127.0.0.1:34567"}
                handler.request_version = "HTTP/1.1"
                handler.command = "GET" if body is None else "POST"
                handler.wfile = stream
                if body is None:
                    handler.do_GET()
                else:
                    handler.rfile = io.BytesIO(body)
                    handler.headers["Content-Length"] = str(len(body))
                    handler.do_POST()
                return stream.getvalue()

            self.assertIn(b"Sample page", request(path))
            self.assertIn(b'mode:"capture"', request(prefix + "grit_warmup_config.js"))
            self.assertIn(b"404", request(prefix + "extra.txt"))
            self.assertIn(b"400", request(prefix + "capture", b"{}"))
            data = dict(meta={"tag": "firefox-linux"}, shaders=[{"code": "shader"}],
                        bgls=[], layouts=[], compute=[], render=[{"layout": "auto"}])
            self.assertIn(b"204", request(prefix + "capture", json.dumps(data).encode()))
            return True

        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "Sample game.html"
            page.write_text("Sample page")
            (page.parent / "extra.txt").write_text("extra")
            with patch.object(export_bake.http.server, "ThreadingHTTPServer", Server), \
                    patch.object(export_bake.webbrowser, "open_new_tab", browser):
                self.assertTrue(export_bake.capture(page))
            with gzip.open(page.parent / "warmup" / "grit_manifest_portable.json.gz") as f:
                data = json.load(f)
            self.assertEqual(data["meta"], {"portable": True})
            self.assertEqual(len(data["render"]), 1)


if __name__ == "__main__":
    unittest.main()
