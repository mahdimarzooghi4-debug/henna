"""Offline regression for release probe; fixtures exchange only synthetic health data."""
import importlib.util
import json
import threading
import unittest
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


spec = importlib.util.spec_from_file_location(
    "henna_release_preflight",
    Path(__file__).resolve().parents[1] / "tools" / "ci" / "henna_release_preflight.py",
)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)
def ready(modules):
    return json.dumps({"ready": True, "modules": sorted(modules)}).encode()


@contextmanager
def fixture(ready_data, live_data=(200, "text/plain", b"Healthy"), location=None):
    seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            seen.append((self.path, self.headers.get("Authorization"), self.headers.get("Cookie")))
            if self.path == "/health/live":
                status, content_type, body = live_data
            elif self.path == "/health/ready":
                status, content_type, body = ready_data
            else:
                status, content_type, body = 404, "text/plain", b""
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            if location:
                self.send_header("Location", location)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, fmt, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", seen
        finally:
            server.shutdown()
            thread.join()


class PreflightTests(unittest.TestCase):
    def test_exact_anonymous_readiness_paths(self):
        with fixture((200, "application/json", ready(probe.REQUIRED))) as (url, requests):
            probe.verify(url)
            self.assertEqual(requests, [("/health/live", None, None), ("/health/ready", None, None)])

    def test_missing_commerce_or_enabled_learning_fails(self):
        with fixture((200, "application/json", ready(probe.REQUIRED - {"commerce"}))) as (url, _):
            with self.assertRaisesRegex(probe.GateFailure, "missing required modules: commerce"):
                probe.verify(url)
        with fixture((200, "application/json", ready(probe.REQUIRED))) as (url, _):
            with self.assertRaisesRegex(probe.GateFailure, "missing required modules: allocation-learning"):
                probe.verify(url, require_learning=True)

    def test_fails_closed_for_wrong_content_and_no_body_leaks(self):
        for result in [(503, "text/plain", b"never-print"), (200, "text/html", b"never-print"),
                       (200, "application/json", b"never-print"),
                       (200, "application/json", b"x" * (probe.MAX_BYTES + 1))]:
            with self.subTest(status=result[0], media=result[1]):
                with fixture(result) as (url, _):
                    with self.assertRaises(probe.GateFailure) as outcome:
                        probe.verify(url)
                    self.assertNotIn("never-print", str(outcome.exception))

    def test_does_not_follow_redirect_or_accept_green_proxy_html(self):
        with fixture((200, "application/json", ready(probe.REQUIRED)),
                     live_data=(302, "text/plain", b""), location="/redirected") as (url, requests):
            with self.assertRaisesRegex(probe.GateFailure, "HTTP 302"):
                probe.verify(url)
            self.assertEqual(requests, [("/health/live", None, None)])
        with fixture((200, "application/json", ready(probe.REQUIRED)),
                     live_data=(200, "text/html", b"Healthy")) as (url, _):
            with self.assertRaisesRegex(probe.GateFailure, "unexpected liveness"):
                probe.verify(url)

    def test_rejects_wrong_origin_without_connecting(self):
        for source in ["http://example.test", "https://user:test@example.test",
                       "https://example.test/path", "https://example.test?test=x",
                       "https://example.test#fragment", " https://example.test"]:
            with self.subTest(source=source):
                with self.assertRaises(probe.GateFailure):
                    probe.origin(source)


if __name__ == "__main__":
    unittest.main()
