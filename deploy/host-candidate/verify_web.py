"""Check the real Next-to-API BFF against the empty, isolated PostgreSQL fixture."""
import json
import ssl
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, HTTPSHandler, ProxyHandler, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


trusted = ssl.create_default_context(cafile="/fixture-tls/ca.crt")
client = build_opener(ProxyHandler({}), NoRedirect(), HTTPSHandler(context=trusted))
web = "http://web:3000"
api = "https://api:8443"


def get(url):
    try:
        reply = client.open(url, timeout=10)
    except HTTPError as error:
        reply = error
    with reply:
        body = reply.read(512_001)
        if len(body) > 512_000:
            raise RuntimeError("fixture response exceeded expected bound")
        return reply.code, reply.headers, body


def wait_auth():
    end_at = time.monotonic() + 55
    while time.monotonic() < end_at:
        try:
            status, headers, body = get(web + "/auth")
            if status == 200 and "text/html" in headers.get("Content-Type", ""):
                if "ورود به حنا".encode() not in body:
                    raise RuntimeError("expected real Next /auth document")
                return
        except (URLError, TimeoutError):
            pass
        time.sleep(1)
    raise RuntimeError("Next web did not start listening")


def catalog(origin, path):
    return get(origin + path)


def main():
    phase = sys.argv[1]
    if phase not in {"ready", "tls-untrusted", "db-down"}:
        raise ValueError("unknown web fixture phase")
    wait_auth()
    direct_status, upstream_headers, direct_payload = catalog(api, "/api/v1/catalog/categories")
    public_status, public_headers, payload = catalog(web, "/api/catalog/categories")
    if phase == "ready":
        if direct_status != 200 or public_status != 200:
            raise RuntimeError("real API or Next catalog did not respond successfully")
        if "application/json" not in upstream_headers.get("Content-Type", ""):
            raise RuntimeError("upstream returned unexpected type")
        if json.loads(direct_payload) != {"items": []} or json.loads(payload) != {"items": []}:
            raise RuntimeError("unexpected data in the unseeded fixture")
    else:
        if phase == "tls-untrusted":
            if direct_status != 200 or json.loads(direct_payload) != {"items": []}:
                raise RuntimeError("trusted probe could not independently verify the healthy API")
            if public_status != 503:
                raise RuntimeError("Next BFF did not reject an untrusted upstream certificate")
        elif direct_status != 503 or public_status != 503:
            raise RuntimeError("Next BFF did not fail closed when PostgreSQL stopped")
        expected_error = {
            "message": "دریافت اطلاعات کاتالوگ از سرور حنا تأیید نشد؛ دوباره تلاش کنید."
        }
        if json.loads(payload) != expected_error:
            raise RuntimeError("expected the generic BFF message without internal details")
    if public_headers.get("Cache-Control") != "no-store":
        raise RuntimeError("catalog BFF did not retain no-store")
    print(f"Host web candidate checks passed: {phase}")


if __name__ == "__main__":
    main()
