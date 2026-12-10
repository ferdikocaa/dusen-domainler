from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import re
from urllib.parse import parse_qs, urlparse

from app.services.dropping_service import (
    analyze_dropping_domain,
    check_single_domain,
    init_db,
    list_dropping,
    refresh_dropping_domains,
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
ANALYZE_RE = re.compile(r"^/api/dropping/(\d+)/analyze$")


class Handler(BaseHTTPRequestHandler):
    def _send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, file_path: Path):
        if not file_path.exists() or not file_path.is_file():
            self.send_error(404, "Not Found")
            return
        ctype, _ = mimetypes.guess_type(str(file_path))
        body = file_path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/":
            return self._send_file(STATIC_DIR / "index.html")
        if path.startswith("/static/"):
            rel = path[len("/static/"):]
            target = (STATIC_DIR / rel).resolve()
            if str(target).startswith(str(STATIC_DIR.resolve())):
                return self._send_file(target)
            return self.send_error(403)

        if path == "/api/dropping":
            def _get(k, default=""):
                return qs.get(k, [default])[0]

            items = list_dropping(
                q=_get("q"),
                tld=_get("tld"),
                source=_get("source"),
                min_score=int(_get("min_score", "0") or "0"),
                max_length=int(_get("max_length", "0") or "0"),
                no_bids=_get("no_bids", "0") in ("1", "true", "yes"),
                sort=_get("sort", "score"),
                limit=int(_get("limit", "250") or "250"),
            )
            return self._send_json(items)

        if path == "/api/check":
            domain = (qs.get("domain", [""])[0]).strip()
            if len(domain) < 3:
                return self._send_json({"detail": "Geçerli bir domain girin."}, status=400)
            return self._send_json(check_single_domain(domain))

        self.send_error(404, "Not Found")

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/dropping/refresh":
            count = refresh_dropping_domains()
            return self._send_json({"status": "ok", "count": count})

        m = ANALYZE_RE.match(path)
        if m:
            item = analyze_dropping_domain(int(m.group(1)))
            if not item:
                return self._send_json({"detail": "Kayıt bulunamadı."}, status=404)
            return self._send_json(item)

        self.send_error(404, "Not Found")


def run(host: str = "0.0.0.0", port: int = 8000):
    init_db()
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"Düşen Değerli Domainler çalışıyor: http://{host}:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    run()
