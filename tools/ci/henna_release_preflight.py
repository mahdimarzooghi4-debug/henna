"""Read-only startup gate for a candidate Henna API deployment."""
import argparse
import http.client
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

REQUIRED = frozenset({"identity", "seller", "catalog", "geography", "commerce"})
MAX_BYTES = 4096
TIMEOUT_SECONDS = 8


class GateFailure(Exception):
    """Fixed diagnostic only; response bodies and URLs are not echoed."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def origin(raw):
    try:
        parts = urllib.parse.urlsplit(raw)
        parts.port
    except ValueError:
        raise GateFailure("Provide a valid HTTPS origin without a path.") from None
    local = parts.hostname in {"localhost", "127.0.0.1", "::1"}
    if (
        not parts.hostname or parts.username is not None or parts.password is not None
        or parts.path not in ("", "/") or parts.query or parts.fragment
        or any(ord(char) <= 32 or ord(char) == 127 for char in raw)
        or not (parts.scheme == "https" or (local and parts.scheme == "http"))
    ):
        raise GateFailure("Provide an HTTPS origin (loopback HTTP allowed for local CI).")
    return f"{parts.scheme}://{parts.netloc}"


def read_health(opener, base, path):
    request = urllib.request.Request(
        base + path, headers={"Accept": "application/json, text/plain"}, method="GET"
    )
    try:
        with opener.open(request, timeout=TIMEOUT_SECONDS) as response:
            if response.status != 200:
                raise GateFailure(f"{path}: expected HTTP 200.")
            body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise GateFailure(f"{path}: response exceeded its limit.")
            return body, response.headers.get_content_type()
    except urllib.error.HTTPError as error:
        error.close()
        raise GateFailure(f"{path}: HTTP {error.code}, expected 200.") from None
    except (OSError, ValueError, http.client.HTTPException):
        raise GateFailure(f"{path}: connection or response failed.") from None


def verify(raw_origin, require_learning=False):
    base = origin(raw_origin)
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}), NoRedirect()
    )
    body, media = read_health(opener, base, "/health/live")
    if body.strip() != b"Healthy" or media != "text/plain":
        raise GateFailure("/health/live: unexpected liveness response.")
    body, media = read_health(opener, base, "/health/ready")
    try:
        status = json.loads(body) if media == "application/json" else None
    except (ValueError, RecursionError):
        status = None
    if not isinstance(status, dict) or status.get("ready") is not True:
        raise GateFailure("/health/ready: valid ready=true JSON required.")
    modules = status.get("modules")
    if not isinstance(modules, list) or not all(isinstance(item, str) for item in modules):
        raise GateFailure("/health/ready: invalid module list.")
    required = REQUIRED | ({"allocation-learning"} if require_learning else set())
    missing = required.difference(modules)
    if missing:
        raise GateFailure("/health/ready: missing required modules: " + ", ".join(sorted(missing)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("api_origin", help="HTTPS API origin (loopback HTTP for local CI)")
    parser.add_argument("--require-allocation-learning", action="store_true")
    args = parser.parse_args()
    try:
        verify(args.api_origin, args.require_allocation_learning)
    except GateFailure as error:
        print(f"Henna API preflight failed: {error}", file=sys.stderr)
        return 1
    print("Henna API preflight passed: process and required database modules are ready.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
