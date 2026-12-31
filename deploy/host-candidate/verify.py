"""Check only existing anonymous health contracts on the isolated Docker network."""
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


client = build_opener(ProxyHandler({}), NoRedirect())
base = "http://api:8080"
modules = {"identity", "seller", "catalog", "geography", "commerce"}


def get(path):
    try:
        with client.open(base + path, timeout=7) as reply:
            body = reply.read(4097)
            if len(body) > 4096:
                raise RuntimeError(f"oversized response on {path}")
            return reply.status, body
    except HTTPError as error:
        return error.code, b""


def expect_live():
    until = time.monotonic() + 55
    while time.monotonic() < until:
        try:
            if get("/health/live")[0] == 200:
                return
        except (URLError, TimeoutError):
            pass
        time.sleep(1)
    raise RuntimeError("API did not start listening")


def main():
    phase = sys.argv[1]
    if phase not in {"before", "after", "restart", "db-down"}:
        raise ValueError("unknown fixture phase")
    expect_live()
    status, body = get("/health/ready")
    if phase in {"before", "db-down"}:
        if status != 503:
            raise RuntimeError(f"expected unready during {phase}; got {status}")
    else:
        if status != 200:
            raise RuntimeError(f"expected ready during {phase}; got {status}")
        result = json.loads(body)
        if result.get("ready") is not True:
            raise RuntimeError("unexpected readiness state")
        reported = result.get("modules")
        if not isinstance(reported, list) or set(reported) != modules or len(reported) != len(modules):
            raise RuntimeError("candidate readiness modules changed unexpectedly")
    if get("/openapi/v1.json")[0] != 404:
        raise RuntimeError("development OpenAPI exposure in Production environment")
    print(f"Host candidate health checks passed: {phase}")


if __name__ == "__main__":
    main()
