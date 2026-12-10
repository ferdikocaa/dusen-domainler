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
from app.services.ssl_deploy_service import (
    add_server_domains,
    create_server,
    delete_server,
    delete_server_domain,
    deploy_ssl_bulk,
    discover_server_domains,
    get_offline_mode,
    init_ssl_tables,
    list_deploy_logs,
    list_servers,
    set_offline_mode,
    test_server_ssh,
    update_server_domain_target,
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"
ANALYZE_RE = re.compile(r"^/api/dropping/(\d+)/analyze$")
SERVER_ID_RE = re.compile(r"^/api/servers/(\d+)$")
SERVER_ACTION_RE = re.compile(r"^/api/servers/(\d+)/(test|discover|domains|deploy-ssl)$")
SERVER_DOM_ID_RE = re.compile(r"^/api/server-domains/(\d+)$")


class Handler(BaseHTTPRequestHandler):
    def _read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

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
            if get_offline_mode():
                return self._send_json(
                    {"detail": "Çevrimdışı güvenlik modu aktif: dış ağ (RDAP/Google/Wayback) istekleri engellendi."},
                    status=403,
                )
            domain = (qs.get("domain", [""])[0]).strip()
            if len(domain) < 3:
                return self._send_json({"detail": "Geçerli bir domain girin."}, status=400)
            return self._send_json(check_single_domain(domain))

        if path == "/api/settings":
            return self._send_json({"offline_mode": get_offline_mode()})

        if path == "/api/servers":
            return self._send_json(list_servers())

        if path == "/api/ssl-logs":
            return self._send_json(list_deploy_logs())

        self.send_error(404, "Not Found")

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/dropping/refresh":
            if get_offline_mode():
                return self._send_json(
                    {"detail": "Çevrimdışı güvenlik modu aktif: dış kaynaklara (Dynadot/Park.io) bağlantı engellendi."},
                    status=403,
                )
            count = refresh_dropping_domains()
            return self._send_json({"status": "ok", "count": count})

        m = ANALYZE_RE.match(path)
        if m:
            if get_offline_mode():
                return self._send_json(
                    {"detail": "Çevrimdışı güvenlik modu aktif: Google/Wayback istekleri engellendi."},
                    status=403,
                )
            item = analyze_dropping_domain(int(m.group(1)))
            if not item:
                return self._send_json({"detail": "Kayıt bulunamadı."}, status=404)
            return self._send_json(item)

        if path == "/api/settings":
            payload = self._read_json()
            enabled = bool(payload.get("offline_mode", True))
            return self._send_json({"offline_mode": set_offline_mode(enabled)})

        if path == "/api/servers":
            try:
                payload = self._read_json()
                srv = create_server(payload)
                return self._send_json(srv, status=201)
            except ValueError as e:
                return self._send_json({"detail": str(e)}, status=400)

        m_act = SERVER_ACTION_RE.match(path)
        if m_act:
            sid = int(m_act.group(1))
            action = m_act.group(2)
            try:
                if action == "test":
                    return self._send_json(test_server_ssh(sid))
                if action == "discover":
                    return self._send_json(discover_server_domains(sid))
                if action == "domains":
                    payload = self._read_json()
                    raw = payload.get("domains") or []
                    if isinstance(raw, str):
                        raw = re.split(r"[\s,;]+", raw)
                    target_url = payload.get("target_url")
                    doms = add_server_domains(sid, raw, source="manual", target_url=target_url)
                    return self._send_json(doms, status=201)
                if action == "deploy-ssl":
                    payload = self._read_json()
                    domains = payload.get("domains") or []
                    include_www = bool(payload.get("include_www", False))
                    res = deploy_ssl_bulk(sid, domains, include_www=include_www)
                    return self._send_json(res)
            except ValueError as e:
                return self._send_json({"detail": str(e)}, status=400)

        self.send_error(404, "Not Found")

    def do_PUT(self):
        parsed = urlparse(self.path)
        path = parsed.path

        m_dom = SERVER_DOM_ID_RE.match(path)
        if m_dom:
            try:
                payload = self._read_json()
                updated = update_server_domain_target(int(m_dom.group(1)), payload.get("target_url"))
                if not updated:
                    return self._send_json({"detail": "Domain bulunamadı."}, status=404)
                return self._send_json(updated)
            except ValueError as e:
                return self._send_json({"detail": str(e)}, status=400)

        self.send_error(404, "Not Found")

    def do_DELETE(self):
        parsed = urlparse(self.path)
        path = parsed.path

        m_srv = SERVER_ID_RE.match(path)
        if m_srv:
            ok = delete_server(int(m_srv.group(1)))
            if not ok:
                return self._send_json({"detail": "Sunucu bulunamadı."}, status=404)
            return self._send_json({"status": "deleted"})

        m_dom = SERVER_DOM_ID_RE.match(path)
        if m_dom:
            ok = delete_server_domain(int(m_dom.group(1)))
            if not ok:
                return self._send_json({"detail": "Domain bulunamadı."}, status=404)
            return self._send_json({"status": "deleted"})

        self.send_error(404, "Not Found")


def run(host: str = "0.0.0.0", port: int = 8000):
    init_db()
    init_ssl_tables()
    server = ThreadingHTTPServer((host, port), Handler)
    print(f"Sunucu çalışıyor: http://{host}:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    run()
