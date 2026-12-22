"""Serve the project on this computer only: python serve.py [port], then open http://localhost:8765/web/

The same as `python -m http.server`, but with room for 128 waiting connections instead of 5. The page asks for about
60 files at once, and with 5 places the computer turns some of them away, so the page sometimes did not load. It also tells the browser to check for newer
files every time; otherwise it can mix old and new scripts after an update, and the page breaks.
"""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Server(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        if self.path.split("?")[0].endswith(("/", ".html")):
            self.send_header("Clear-Site-Data", '"cache"')  # drops copies kept from before this rule
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = partial(Handler, directory=str(Path(__file__).resolve().parent))
    with Server(("127.0.0.1", port), handler) as server:
        print(f"http://localhost:{port}/web/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
