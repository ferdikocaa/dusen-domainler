import base64
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import shlex
import sqlite3
import subprocess
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = DATA_DIR / "envanter.db"

SAFE_DOMAIN_RE = re.compile(r"^(?=.{3,253}$)(?!-)[a-zA-Z0-9-]{1,63}(?<!-)(\.(?!-)[a-zA-Z0-9-]{1,63}(?<!-))+$")
SAFE_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_ssl_tables() -> None:
    with _conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value) VALUES ('offline_mode', '1')"
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS servers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                host TEXT NOT NULL,
                port INTEGER DEFAULT 22 NOT NULL,
                username TEXT NOT NULL,
                key_path TEXT,
                webserver TEXT DEFAULT 'nginx' NOT NULL,
                ssl_mode TEXT DEFAULT 'offline_ca' NOT NULL,
                acme_url TEXT,
                email TEXT NOT NULL,
                created_at TEXT NOT NULL
            )
            """
        )
        # Mevcut veritabanı için eksik kolon migration
        cols = [r[1] for r in conn.execute("PRAGMA table_info(servers)").fetchall()]
        if "ssl_mode" not in cols:
            conn.execute("ALTER TABLE servers ADD COLUMN ssl_mode TEXT DEFAULT 'offline_ca' NOT NULL")
        if "acme_url" not in cols:
            conn.execute("ALTER TABLE servers ADD COLUMN acme_url TEXT")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS server_domains (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
                domain TEXT NOT NULL,
                source TEXT DEFAULT 'manual',
                ssl_status TEXT DEFAULT 'pending',
                last_result TEXT,
                last_installed_at TEXT,
                UNIQUE(server_id, domain)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS ssl_deploy_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id INTEGER NOT NULL,
                server_name TEXT NOT NULL,
                domains_json TEXT NOT NULL,
                status TEXT NOT NULL,
                exit_code INTEGER,
                stdout TEXT,
                stderr TEXT,
                started_at TEXT NOT NULL,
                finished_at TEXT
            )
            """
        )
        conn.commit()


def _build_ssh_cmd(server: sqlite3.Row, remote_cmd: str) -> List[str]:
    cmd = [
        "ssh",
        "-o", "BatchMode=yes",
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "ConnectTimeout=10",
        "-p", str(server["port"] or 22),
    ]
    key_path = (server["key_path"] or "").strip()
    if key_path:
        expanded = str(Path(key_path).expanduser())
        cmd.extend(["-i", expanded])
    cmd.append(f"{server['username']}@{server['host']}")
    cmd.append(remote_cmd)
    return cmd


def _run_ssh(server: sqlite3.Row, remote_cmd: str, timeout: int = 120) -> Tuple[int, str, str]:
    cmd = _build_ssh_cmd(server, remote_cmd)
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
        return proc.returncode, (proc.stdout or "").strip(), (proc.stderr or "").strip()
    except subprocess.TimeoutExpired:
        return -1, "", f"SSH komutu zaman aşımına uğradı ({timeout}s)."
    except FileNotFoundError:
        return -1, "", "Sistemde 'ssh' komutu bulunamadı."
    except Exception as e:
        return -1, "", str(e)


def get_offline_mode() -> bool:
    with _conn() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = 'offline_mode'").fetchone()
        if not row:
            return True
        return row["value"] == "1"


def set_offline_mode(enabled: bool) -> bool:
    with _conn() as conn:
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('offline_mode', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            ("1" if enabled else "0",),
        )
        conn.commit()
    return enabled


def list_servers() -> List[Dict[str, Any]]:
    with _conn() as conn:
        servers = conn.execute("SELECT * FROM servers ORDER BY id DESC").fetchall()
        result = []
        for s in servers:
            doms = conn.execute(
                "SELECT * FROM server_domains WHERE server_id = ? ORDER BY domain ASC",
                (s["id"],),
            ).fetchall()
            result.append({
                "id": s["id"],
                "name": s["name"],
                "host": s["host"],
                "port": s["port"],
                "username": s["username"],
                "key_path": s["key_path"],
                "webserver": s["webserver"],
                "ssl_mode": s["ssl_mode"] or "offline_ca",
                "acme_url": s["acme_url"],
                "email": s["email"],
                "created_at": s["created_at"],
                "domains": [dict(d) for d in doms],
            })
        return result


def create_server(payload: Dict[str, Any]) -> Dict[str, Any]:
    name = (payload.get("name") or "").strip()
    host = (payload.get("host") or "").strip()
    port = int(payload.get("port") or 22)
    username = (payload.get("username") or "").strip()
    key_path = (payload.get("key_path") or "").strip() or None
    webserver = (payload.get("webserver") or "nginx").strip().lower()
    ssl_mode = (payload.get("ssl_mode") or "offline_ca").strip().lower()
    acme_url = (payload.get("acme_url") or "").strip() or None
    email = (payload.get("email") or "admin@local.internal").strip()

    if not name or not host or not username:
        raise ValueError("Sunucu adı, host/IP ve kullanıcı adı zorunludur.")
    if webserver not in ("nginx", "apache", "standalone", "iis"):
        raise ValueError("Web sunucusu nginx, apache, standalone veya iis olmalıdır.")
    if ssl_mode not in ("offline_ca", "internal_acme", "online_le"):
        raise ValueError("SSL modu offline_ca, internal_acme veya online_le olmalıdır.")
    if ssl_mode == "internal_acme" and not acme_url:
        raise ValueError("Kurum içi ACME modu için ACME sunucu URL'si gereklidir.")
    if not SAFE_EMAIL_RE.match(email):
        raise ValueError("Geçerli bir e-posta adresi girin.")

    now = datetime.now(timezone.utc).isoformat()
    with _conn() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO servers (name, host, port, username, key_path, webserver, ssl_mode, acme_url, email, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (name, host, port, username, key_path, webserver, ssl_mode, acme_url, email, now),
            )
            conn.commit()
            sid = cur.lastrowid
        except sqlite3.IntegrityError:
            raise ValueError("Bu isimde bir sunucu zaten kayıtlı.")

        row = conn.execute("SELECT * FROM servers WHERE id = ?", (sid,)).fetchone()
        return {**dict(row), "domains": []}


def delete_server(server_id: int) -> bool:
    with _conn() as conn:
        cur = conn.execute("DELETE FROM servers WHERE id = ?", (server_id,))
        conn.commit()
        return cur.rowcount > 0


def _ps_encoded_cmd(ps_script: str) -> str:
    encoded = base64.b64encode(ps_script.encode("utf-16-le")).decode("ascii")
    return f"powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand {encoded}"


def test_server_ssh(server_id: int) -> Dict[str, Any]:
    with _conn() as conn:
        srv = conn.execute("SELECT * FROM servers WHERE id = ?", (server_id,)).fetchone()
        if not srv:
            return {"ok": False, "message": "Sunucu bulunamadı."}

    if srv["webserver"] == "iis":
        ps = """
Write-Output ("USER=" + $env:USERNAME)
Write-Output ("HOST=" + $env:COMPUTERNAME)
try { Write-Output ("OS=" + (Get-CimInstance Win32_OperatingSystem).Caption) } catch { Write-Output "OS=Windows" }
if (Get-Command wacs -ErrorAction SilentlyContinue) {
  Write-Output "WIN_ACME=kurulu"
} elseif (Test-Path "C:\\win-acme\\wacs.exe") {
  Write-Output "WIN_ACME=C:\\win-acme\\wacs.exe"
} else {
  Write-Output "WIN_ACME=kurulu_degil (kurulumda otomatik indirilir)"
}
if (Get-Module -ListAvailable WebAdministration) {
  Write-Output "IIS=var"
} else {
  Write-Output "IIS=yok"
}
"""
        check_cmd = _ps_encoded_cmd(ps)
    else:
        check_cmd = (
            "echo USER=$(whoami); "
            "echo HOST=$(hostname); "
            "OS_ID=$(. /etc/os-release 2>/dev/null && echo \"${ID:-unknown} ${VERSION_ID:-}\" || uname -s); "
            "echo OS=$OS_ID; "
            "command -v certbot >/dev/null 2>&1 && echo CERTBOT=$(certbot --version 2>&1 | head -1) || echo CERTBOT=kurulu_degil; "
            "([ -x \"$HOME/.acme.sh/acme.sh\" ] && echo ACME_SH=kurulu) || (command -v acme.sh >/dev/null 2>&1 && echo ACME_SH=kurulu) || echo ACME_SH=yok; "
            "command -v nginx >/dev/null 2>&1 && echo NGINX=var || echo NGINX=yok; "
            "(command -v apache2 >/dev/null 2>&1 || command -v httpd >/dev/null 2>&1) && echo APACHE=var || echo APACHE=yok"
        )
    code, out, err = _run_ssh(srv, check_cmd, timeout=20)
    return {
        "ok": code == 0,
        "message": "SSH bağlantısı başarılı!" if code == 0 else f"SSH bağlantı hatası (kod {code})",
        "output": out,
        "error": err,
    }


def add_server_domains(server_id: int, raw_domains: List[str], source: str = "manual") -> List[Dict[str, Any]]:
    cleaned: List[str] = []
    for d in raw_domains:
        val = d.strip().lower().replace("https://", "").replace("http://", "").split("/")[0].strip(".")
        if SAFE_DOMAIN_RE.match(val) and val not in cleaned:
            cleaned.append(val)

    if not cleaned:
        raise ValueError("Geçerli en az bir domain girin.")

    with _conn() as conn:
        srv = conn.execute("SELECT id FROM servers WHERE id = ?", (server_id,)).fetchone()
        if not srv:
            raise ValueError("Sunucu bulunamadı.")
        for dom in cleaned:
            conn.execute(
                """
                INSERT OR IGNORE INTO server_domains (server_id, domain, source, ssl_status)
                VALUES (?, ?, ?, 'pending')
                """,
                (server_id, dom, source),
            )
        conn.commit()
        rows = conn.execute(
            "SELECT * FROM server_domains WHERE server_id = ? ORDER BY domain ASC",
            (server_id,),
        ).fetchall()
    return [dict(r) for r in rows]


def delete_server_domain(domain_row_id: int) -> bool:
    with _conn() as conn:
        cur = conn.execute("DELETE FROM server_domains WHERE id = ?", (domain_row_id,))
        conn.commit()
        return cur.rowcount > 0


def discover_server_domains(server_id: int) -> Dict[str, Any]:
    """SSH ile sunucudaki Nginx, Apache veya Windows IIS configlerinden domainleri otomatik keşfeder."""
    with _conn() as conn:
        srv = conn.execute("SELECT * FROM servers WHERE id = ?", (server_id,)).fetchone()
        if not srv:
            raise ValueError("Sunucu bulunamadı.")

    if srv["webserver"] == "iis":
        ps = """
Import-Module WebAdministration -ErrorAction SilentlyContinue
Get-WebBinding | ForEach-Object {
  $h = ($_.bindingInformation -split ':')[-1]
  if ($h -and $h -ne '*') { Write-Output $h }
} | Sort-Object -Unique
"""
        code, out, err = _run_ssh(srv, _ps_encoded_cmd(ps), timeout=25)
        if code != 0 and not out:
            return {"ok": False, "found": [], "message": err or "Windows IIS sunucusuna bağlanılamadı."}
        found: List[str] = []
        for line in out.splitlines():
            tok = line.strip().lower().lstrip("*.")
            if SAFE_DOMAIN_RE.match(tok) and tok not in found:
                found.append(tok)
    else:
        discover_cmd = (
            "grep -hE '^[[:space:]]*(server_name|ServerName|ServerAlias)[[:space:]]+' "
            "/etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf "
            "/etc/apache2/sites-enabled/*.conf /etc/httpd/conf.d/*.conf 2>/dev/null || true"
        )
        code, out, err = _run_ssh(srv, discover_cmd, timeout=20)
        if code != 0 and not out:
            return {"ok": False, "found": [], "message": err or "Sunucuya bağlanılamadı."}

        found = []
        for line in out.splitlines():
            line = line.split("#", 1)[0].replace(";", " ").strip()
            tokens = line.split()
            for tok in tokens[1:]:
                tok = tok.strip().lower().lstrip("*.")
                if tok in ("_", "localhost") or not SAFE_DOMAIN_RE.match(tok):
                    continue
                if tok not in found:
                    found.append(tok)

    if found:
        add_server_domains(server_id, found, source="discovered")

    return {
        "ok": True,
        "found": found,
        "message": f"{len(found)} domain sunucu configlerinden keşfedildi." if found else "Config dosyalarında yeni domain bulunamadı.",
    }


def deploy_ssl_bulk(server_id: int, domains: List[str], include_www: bool = False) -> Dict[str, Any]:
    """Seçilen domainlere SSH üzerinden Certbot ile toplu SSL kurulumu yapar."""
    valid_domains: List[str] = []
    for d in domains:
        val = d.strip().lower()
        if SAFE_DOMAIN_RE.match(val) and val not in valid_domains:
            valid_domains.append(val)

    if not valid_domains:
        raise ValueError("SSL kurulacak geçerli domain seçilmedi.")

    with _conn() as conn:
        srv = conn.execute("SELECT * FROM servers WHERE id = ?", (server_id,)).fetchone()
        if not srv:
            raise ValueError("Sunucu bulunamadı.")

    webserver = srv["webserver"]
    ssl_mode = (srv["ssl_mode"] or "offline_ca").lower()
    acme_url = (srv["acme_url"] or "").strip()
    raw_email = srv["email"]
    email = shlex.quote(raw_email)
    started_at = datetime.now(timezone.utc).isoformat()

    if get_offline_mode() and ssl_mode == "online_le":
        raise ValueError(
            "Çevrimdışı Güvenlik Modu aktif! Dış ağa (Let's Encrypt) çıkış engellendi. "
            "Sunucu SSL modunu 'İnternetsiz Dahili CA (Offline)' veya 'Kurum İçi ACME' seçin."
        )

    if ssl_mode == "offline_ca":
        if webserver == "iis":
            # Windows Server IIS: %100 internetsiz yerel sertifika üretimi + IIS 443 binding
            ps_lines = [
                "$ErrorActionPreference = 'Continue'",
                "Import-Module WebAdministration -ErrorAction SilentlyContinue",
                "Write-Output 'Mod: Tam Cevrimdisi (Windows IIS Yerel Sertifika - Sifir Dis Baglanti)'",
                "$failed = 0",
            ]
            for dom in valid_domains:
                dns_names = f"'{dom}','www.{dom}'" if (include_www and not dom.startswith("www.") and dom.count(".") == 1) else f"'{dom}'"
                ps_lines.extend([
                    f"Write-Output '=== OFFLINE SSL KURULUMU (IIS): {dom} ==='",
                    f"$cert = New-SelfSignedCertificate -DnsName @({dns_names}) -CertStoreLocation 'cert:\\LocalMachine\\My' -NotAfter (Get-Date).AddDays(825) -FriendlyName 'LocalSSL-{dom}'",
                    "if ($cert) {",
                    f"  $binding = Get-WebBinding -Protocol 'https' -HostHeader '{dom}' -ErrorAction SilentlyContinue",
                    "  if ($binding) { $binding.AddSslCertificate($cert.Thumbprint, 'My') }",
                    f"  Write-Output ('THUMBPRINT:' + $cert.Thumbprint)",
                    f"  Write-Output 'OK:{dom}'",
                    "} else {",
                    f"  Write-Output 'FAIL:{dom}'; $failed = 1",
                    "}",
                ])
            ps_lines.append("exit $failed")
            full_script = _ps_encoded_cmd("\n".join(ps_lines))
        else:
            # Linux / POSIX: %100 internetsiz yerel Dahili Root CA + OpenSSL SAN sertifikası
            cmd_parts = [
                "set +e",
                'SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"',
                'echo "Mod: Tam Çevrimdışı (Dahili OpenSSL CA - Sıfır Dış Bağlantı)"',
                'if ! command -v openssl >/dev/null 2>&1; then echo "HATA: Sunucuda openssl kurulu değil."; exit 127; fi',
                'CA_DIR="/etc/ssl/local-ca"',
                'CERT_BASE="/etc/ssl/local-certs"',
                '$SUDO mkdir -p "$CA_DIR" "$CERT_BASE"',
                'if [ ! -f "$CA_DIR/ca.key" ] || [ ! -f "$CA_DIR/ca.crt" ]; then',
                '  echo "Yerel Dahili Root CA oluşturuluyor ($CA_DIR/ca.crt)..."',
                '  $SUDO openssl genrsa -out "$CA_DIR/ca.key" 4096 2>/dev/null',
                '  $SUDO openssl req -x509 -new -nodes -key "$CA_DIR/ca.key" -sha256 -days 3650 -subj "/CN=Local Internal Root CA" -out "$CA_DIR/ca.crt"',
                'fi',
                "FAILED=0",
            ]
            for dom in valid_domains:
                sdom = shlex.quote(dom)
                san = f"DNS:{dom},DNS:www.{dom}" if (include_www and not dom.startswith("www.") and dom.count(".") == 1) else f"DNS:{dom}"
                cmd_parts.extend([
                    f"echo '=== OFFLINE SSL KURULUMU: {dom} ==='",
                    f'DDIR="$CERT_BASE/{dom}"',
                    '$SUDO mkdir -p "$DDIR"',
                    '$SUDO openssl genrsa -out "$DDIR/privkey.pem" 2048 2>/dev/null',
                    f'$SUDO openssl req -new -key "$DDIR/privkey.pem" -subj "/CN={dom}" -out "$DDIR/cert.csr"',
                    f'printf "subjectAltName={san}\\nbasicConstraints=CA:FALSE\\nkeyUsage=digitalSignature,keyEncipherment\\nextendedKeyUsage=serverAuth\\n" | $SUDO tee "$DDIR/ext.cnf" >/dev/null',
                    '$SUDO openssl x509 -req -in "$DDIR/cert.csr" -CA "$CA_DIR/ca.crt" -CAkey "$CA_DIR/ca.key" -CAcreateserial -out "$DDIR/cert.pem" -days 825 -sha256 -extfile "$DDIR/ext.cnf" 2>/dev/null',
                    'if [ $? -eq 0 ]; then',
                    '  $SUDO sh -c "cat \'$DDIR/cert.pem\' \'$CA_DIR/ca.crt\' > \'$DDIR/fullchain.pem\'"',
                    '  $SUDO chmod 600 "$DDIR/privkey.pem"',
                    f'  echo "SERTIFIKA: $DDIR/fullchain.pem | KEY: $DDIR/privkey.pem"',
                    f'  echo "OK:{dom}"',
                    'else',
                    f'  echo "FAIL:{dom}"; FAILED=1',
                    'fi',
                ])
            if webserver == "nginx":
                cmd_parts.append("$SUDO nginx -t && ($SUDO systemctl reload nginx 2>/dev/null || $SUDO service nginx reload 2>/dev/null || $SUDO nginx -s reload 2>/dev/null || true)")
            elif webserver == "apache":
                cmd_parts.append("$SUDO systemctl reload apache2 2>/dev/null || $SUDO systemctl reload httpd 2>/dev/null || $SUDO apachectl graceful 2>/dev/null || true")
            cmd_parts.append("exit $FAILED")
            full_script = "\n".join(cmd_parts)

    elif ssl_mode == "internal_acme":
        if webserver == "iis":
            safe_ps_email = raw_email.replace("'", "''")
            safe_acme = acme_url.replace("'", "''")
            ps_lines = [
                "$ErrorActionPreference = 'Continue'",
                "$wacs = $null",
                "if (Get-Command wacs -ErrorAction SilentlyContinue) { $wacs = (Get-Command wacs).Source }",
                "elseif (Test-Path 'C:\\win-acme\\wacs.exe') { $wacs = 'C:\\win-acme\\wacs.exe' }",
                "if (-not $wacs) { Write-Output 'HATA: Cevrimdisi modda C:\\win-acme\\wacs.exe sunucuda onceden kurulu olmalidir.'; exit 127 }",
                "$failed = 0",
            ]
            for dom in valid_domains:
                hosts_arg = f"{dom},www.{dom}" if (include_www and not dom.startswith("www.") and dom.count(".") == 1) else dom
                ps_lines.append(f"Write-Output '=== KURUM ICI ACME SSL (IIS): {dom} ==='")
                ps_lines.append(
                    f"& $wacs --baseuri '{safe_acme}' --source manual --host '{hosts_arg}' --validation selfhosting "
                    f"--installation iis --emailaddress '{safe_ps_email}' --accepttos --unattended"
                )
                ps_lines.append(f"if ($LASTEXITCODE -eq 0) {{ Write-Output 'OK:{dom}' }} else {{ Write-Output 'FAIL:{dom}'; $failed = 1 }}")
            ps_lines.append("exit $failed")
            full_script = _ps_encoded_cmd("\n".join(ps_lines))
        else:
            safe_acme = shlex.quote(acme_url)
            cmd_parts = [
                "set +e",
                'SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"',
                'if ! command -v certbot >/dev/null 2>&1; then echo "HATA: Kurum içi ACME modu için sunucuda certbot önceden kurulu olmalıdır."; exit 127; fi',
                "FAILED=0",
            ]
            for dom in valid_domains:
                d_flags = f"-d {shlex.quote(dom)}"
                if include_www and not dom.startswith("www.") and dom.count(".") == 1:
                    d_flags += f" -d {shlex.quote('www.' + dom)}"
                mode_flag = "--nginx --redirect" if webserver == "nginx" else "--apache --redirect" if webserver == "apache" else "certonly --standalone"
                cmd_parts.append(f"echo '=== KURUM ICI ACME SSL: {dom} ==='")
                cmd_parts.append(
                    f"if $SUDO certbot {mode_flag} --server {safe_acme} {d_flags} --non-interactive --agree-tos -m {email}; "
                    f"then echo 'OK:{dom}'; else echo 'FAIL:{dom}'; FAILED=1; fi"
                )
            cmd_parts.append("exit $FAILED")
            full_script = "\n".join(cmd_parts)

    elif webserver == "iis":
        # Windows Server (IIS) için PowerShell + win-acme (wacs.exe) otomatik kurulumu
        ps_lines = [
            "$ErrorActionPreference = 'Continue'",
            "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12",
            "$wacs = $null",
            "if (Get-Command wacs -ErrorAction SilentlyContinue) { $wacs = (Get-Command wacs).Source }",
            "elseif (Test-Path 'C:\\win-acme\\wacs.exe') { $wacs = 'C:\\win-acme\\wacs.exe' }",
            "if (-not $wacs) {",
            "  Write-Output 'win-acme bulunamadi, GitHub releases uzerinden indiriliyor...'",
            "  New-Item -ItemType Directory -Force -Path 'C:\\win-acme' | Out-Null",
            "  $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/win-acme/win-acme/releases/latest' -Headers @{'User-Agent'='AutoSSL'}",
            "  $asset = $rel.assets | Where-Object { $_.name -like '*x64.trimmed.zip' } | Select-Object -First 1",
            "  if (-not $asset) { $asset = $rel.assets | Where-Object { $_.name -like '*x64*.zip' } | Select-Object -First 1 }",
            "  $zipPath = 'C:\\win-acme\\win-acme.zip'",
            "  Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zipPath",
            "  Expand-Archive -Path $zipPath -DestinationPath 'C:\\win-acme' -Force",
            "  Remove-Item $zipPath -Force -ErrorAction SilentlyContinue",
            "  if (Test-Path 'C:\\win-acme\\wacs.exe') { $wacs = 'C:\\win-acme\\wacs.exe' }",
            "}",
            "if (-not $wacs) { Write-Output 'HATA: win-acme indirilemedi.'; exit 127 }",
            'Write-Output ("Kullanilacak SSL araci: " + $wacs)',
            "$failed = 0",
        ]
        safe_ps_email = raw_email.replace("'", "''")
        for dom in valid_domains:
            hosts_arg = dom
            if include_www and not dom.startswith("www.") and dom.count(".") == 1:
                hosts_arg = f"{dom},www.{dom}"
            ps_lines.append(f"Write-Output '=== SSL KURULUMU (IIS): {dom} ==='")
            ps_lines.append(
                f"& $wacs --source manual --host '{hosts_arg}' --validation selfhosting "
                f"--installation iis --emailaddress '{safe_ps_email}' --accepttos --unattended"
            )
            ps_lines.append(
                f"if ($LASTEXITCODE -eq 0) {{ Write-Output 'OK:{dom}' }} else {{ Write-Output 'FAIL:{dom}'; $failed = 1 }}"
            )
        ps_lines.append("exit $failed")
        full_script = _ps_encoded_cmd("\n".join(ps_lines))
    else:
        # Linux / POSIX platform bağımsız kurulum scripti:
        # 1) Root / sudo otomatik algıla
        # 2) OS + paket yöneticisi (apt / dnf / yum / apk) otomatik algıla
        # 3) certbot yoksa otomatik kur; kurulamazsa saf shell acme.sh fallback kullan
        # 4) Web sunucusunu platform bağımsız reload et
        cmd_parts = [
            "set +e",
            'SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"',
            'OS_ID="unknown"; [ -f /etc/os-release ] && . /etc/os-release && OS_ID="${ID:-unknown}"',
            'echo "Algılanan sistem: $OS_ID ($(uname -s))"',
            'ACME_TOOL=""',
            'if command -v certbot >/dev/null 2>&1; then',
            '  ACME_TOOL="certbot"',
            'else',
            '  echo "certbot bulunamadı, otomatik kurulum deneniyor..."',
            f'  WEB="{webserver}"',
            '  if command -v apt-get >/dev/null 2>&1; then',
            '    $SUDO apt-get update -qq && $SUDO DEBIAN_FRONTEND=noninteractive apt-get install -y -qq certbot '
            + ("python3-certbot-nginx" if webserver == "nginx" else "python3-certbot-apache" if webserver == "apache" else ""),
            '  elif command -v dnf >/dev/null 2>&1; then',
            '    $SUDO dnf install -y -q certbot '
            + ("python3-certbot-nginx" if webserver == "nginx" else "python3-certbot-apache" if webserver == "apache" else ""),
            '  elif command -v yum >/dev/null 2>&1; then',
            '    $SUDO yum install -y -q epel-release >/dev/null 2>&1; $SUDO yum install -y -q certbot '
            + ("python3-certbot-nginx" if webserver == "nginx" else "python3-certbot-apache" if webserver == "apache" else ""),
            '  elif command -v apk >/dev/null 2>&1; then',
            '    $SUDO apk add --no-cache -q certbot '
            + ("certbot-nginx" if webserver == "nginx" else "certbot-apache" if webserver == "apache" else ""),
            '  fi',
            '  if command -v certbot >/dev/null 2>&1; then',
            '    ACME_TOOL="certbot"',
            '  else',
            '    echo "certbot kurulamadı, platform bağımsız acme.sh kuruluyor..."',
            '    if [ ! -x "$HOME/.acme.sh/acme.sh" ]; then',
            f'      curl -fsSL https://get.acme.sh | sh -s email={email} >/dev/null 2>&1',
            '    fi',
            '    [ -x "$HOME/.acme.sh/acme.sh" ] && ACME_TOOL="acme.sh"',
            '  fi',
            'fi',
            'if [ -z "$ACME_TOOL" ]; then echo "HATA: Ne certbot ne de acme.sh kurulabildi."; exit 127; fi',
            'echo "Kullanılacak SSL aracı: $ACME_TOOL"',
            "FAILED=0",
        ]

        for dom in valid_domains:
            d_flags = f"-d {shlex.quote(dom)}"
            if include_www and not dom.startswith("www.") and dom.count(".") == 1:
                d_flags += f" -d {shlex.quote('www.' + dom)}"

            if webserver == "nginx":
                certbot_cmd = f"$SUDO certbot --nginx {d_flags} --non-interactive --agree-tos -m {email} --redirect"
                acme_cmd = f'"$HOME/.acme.sh/acme.sh" --issue --nginx {d_flags} --server letsencrypt'
            elif webserver == "apache":
                certbot_cmd = f"$SUDO certbot --apache {d_flags} --non-interactive --agree-tos -m {email} --redirect"
                acme_cmd = f'"$HOME/.acme.sh/acme.sh" --issue --apache {d_flags} --server letsencrypt'
            else:
                certbot_cmd = f"$SUDO certbot certonly --standalone {d_flags} --non-interactive --agree-tos -m {email}"
                acme_cmd = f'"$HOME/.acme.sh/acme.sh" --issue --standalone {d_flags} --server letsencrypt'

            cmd_parts.append(f"echo '=== SSL KURULUMU: {dom} ==='")
            cmd_parts.append(
                f'if [ "$ACME_TOOL" = "certbot" ]; then {certbot_cmd}; else {acme_cmd}; fi; '
                f'if [ $? -eq 0 ]; then echo "OK:{dom}"; else echo "FAIL:{dom}"; FAILED=1; fi'
            )

        if webserver == "nginx":
            cmd_parts.append(
                "$SUDO nginx -t && ("
                "$SUDO systemctl reload nginx 2>/dev/null || "
                "$SUDO service nginx reload 2>/dev/null || "
                "$SUDO nginx -s reload 2>/dev/null || true)"
            )
        elif webserver == "apache":
            cmd_parts.append(
                "$SUDO systemctl reload apache2 2>/dev/null || "
                "$SUDO systemctl reload httpd 2>/dev/null || "
                "$SUDO service apache2 reload 2>/dev/null || "
                "$SUDO apachectl graceful 2>/dev/null || true"
            )

        cmd_parts.append("exit $FAILED")
        full_script = "\n".join(cmd_parts)

    code, out, err = _run_ssh(srv, full_script, timeout=max(120, len(valid_domains) * 45))
    finished_at = datetime.now(timezone.utc).isoformat()

    ok_set = set(re.findall(r"^OK:(.+)$", out, re.MULTILINE))
    fail_set = set(re.findall(r"^FAIL:(.+)$", out, re.MULTILINE))

    if code == 0:
        overall_status = "success"
    elif ok_set and fail_set:
        overall_status = "partial"
    else:
        overall_status = "failed"

    with _conn() as conn:
        for dom in valid_domains:
            if dom in ok_set:
                dom_status = "installed"
                dom_msg = "SSL başarıyla kuruldu"
            elif dom in fail_set:
                dom_status = "failed"
                dom_msg = "Certbot kurulumu başarısız"
            else:
                dom_status = "failed" if code != 0 else "installed"
                dom_msg = err[:200] if code != 0 else "Tamamlandı"

            conn.execute(
                """
                UPDATE server_domains
                SET ssl_status = ?, last_result = ?, last_installed_at = ?
                WHERE server_id = ? AND domain = ?
                """,
                (dom_status, dom_msg, finished_at, server_id, dom),
            )

        cur = conn.execute(
            """
            INSERT INTO ssl_deploy_logs
            (server_id, server_name, domains_json, status, exit_code, stdout, stderr, started_at, finished_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                server_id,
                srv["name"],
                json.dumps(valid_domains),
                overall_status,
                code,
                out[-12000:],
                err[-8000:],
                started_at,
                finished_at,
            ),
        )
        conn.commit()
        log_row = conn.execute("SELECT * FROM ssl_deploy_logs WHERE id = ?", (cur.lastrowid,)).fetchone()

    return {
        "id": log_row["id"],
        "server_id": log_row["server_id"],
        "server_name": log_row["server_name"],
        "domains": valid_domains,
        "succeeded": sorted(ok_set),
        "failed": sorted(fail_set),
        "status": overall_status,
        "exit_code": code,
        "stdout": log_row["stdout"],
        "stderr": log_row["stderr"],
        "started_at": started_at,
        "finished_at": finished_at,
    }


def list_deploy_logs(limit: int = 30) -> List[Dict[str, Any]]:
    with _conn() as conn:
        rows = conn.execute(
            "SELECT * FROM ssl_deploy_logs ORDER BY id DESC LIMIT ?",
            (min(limit, 100),),
        ).fetchall()
    res = []
    for r in rows:
        try:
            doms = json.loads(r["domains_json"] or "[]")
        except Exception:
            doms = []
        res.append({
            "id": r["id"],
            "server_id": r["server_id"],
            "server_name": r["server_name"],
            "domains": doms,
            "status": r["status"],
            "exit_code": r["exit_code"],
            "stdout": r["stdout"],
            "stderr": r["stderr"],
            "started_at": r["started_at"],
            "finished_at": r["finished_at"],
        })
    return res
