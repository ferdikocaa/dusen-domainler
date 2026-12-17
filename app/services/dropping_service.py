import csv
from datetime import datetime, timezone
import io
import json
import logging
from pathlib import Path
import re
import sqlite3
import ssl
from typing import Any, Dict, List, Optional, Tuple
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)
DB_PATH = DATA_DIR / "envanter.db"

SSL_CTX = ssl.create_default_context()
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"}

PREMIUM_TLDS = {
    "com": 22, "ai": 20, "io": 18, "co": 15, "net": 14,
    "org": 14, "app": 13, "dev": 13, "tr": 15, "me": 10,
    "gg": 10, "cc": 8, "tv": 10,
}

HIGH_DEMAND_KEYWORDS = {
    "ai", "gpt", "bot", "cloud", "data", "tech", "pay", "fin", "bank", "cash",
    "crypto", "coin", "shop", "store", "market", "deal", "buy", "auto", "car",
    "home", "real", "estate", "health", "med", "fit", "bio", "eco", "solar",
    "energy", "code", "dev", "app", "web", "net", "host", "mail", "news", "media",
    "video", "game", "bet", "travel", "hotel", "fly", "food", "coffee", "smart",
    "pro", "hub", "lab", "labs", "studio", "agency", "digital", "cyber", "sec",
    "haber", "emlak", "oto", "sigorta", "kredi", "tatil", "ucuz", "indirim", "finans",
}

TR_KEYWORDS = {
    "haber", "emlak", "oto", "sigorta", "kredi", "tatil", "ucuz", "indirim", "finans",
    "turk", "turkiye", "ist", "istanbul", "ankara", "izmir", "bursa", "antalya",
    "spor", "oyun", "egitim", "saglik", "yemek", "moda", "ev", "araba", "satis",
    "magaza", "sepet", "hizli", "kolay", "akilli", "dijital", "yazilim", "teknoloji",
    "borsa", "altin", "doviz", "kripto", "banka", "fiyat", "kampanya", "ilan",
    "rehber", "sozluk", "tarif", "kitap", "film", "dizi", "muzik", "canli", "mac",
    "bet", "bahis", "coin", "ai", "pay", "shop", "tech", "cloud", "app", "tv",
    "garibet", "kek", "finansy", "finbanco", "dorma",
}


def _estimate_volumes(
    keyword: str,
    tld: str,
    tld_count: Optional[int],
    appraisal_usd: Optional[int],
    bids: Optional[int],
    age_years: Optional[int],
    tr_suggest_count: Optional[int] = None,
    global_suggest_count: Optional[int] = None,
) -> Dict[str, Any]:
    """Türkiye ve Global tahmini aylık arama hacmi + seviye endeksi (0-100) hesaplar."""
    kw = keyword.lower()
    length = len(kw)
    clean = not any(c.isdigit() for c in kw) and "-" not in kw

    # Global hacim skoru (0-100)
    g_score = 18
    if tld in ("com", "ai", "io", "org", "net", "co"):
        g_score += 12
    if clean and length <= 5:
        g_score += 18
    elif clean and length <= 8:
        g_score += 12
    if tld_count:
        g_score += min(28, int(tld_count * 0.35))
    if appraisal_usd:
        if appraisal_usd >= 15000:
            g_score += 18
        elif appraisal_usd >= 5000:
            g_score += 12
        elif appraisal_usd >= 1500:
            g_score += 6
    if bids and bids >= 20:
        g_score += 10
    elif bids and bids >= 5:
        g_score += 5
    if any(k == kw or (len(k) >= 3 and (kw.startswith(k) or kw.endswith(k))) for k in HIGH_DEMAND_KEYWORDS):
        g_score += 10
    if global_suggest_count is not None:
        g_score = int(g_score * 0.65 + min(10, global_suggest_count) * 4.2)

    g_score = max(5, min(100, g_score))

    # Türkiye hacim skoru (0-100)
    tr_score = int(g_score * 0.42)
    if tld == "tr" or tld.endswith(".tr"):
        tr_score += 28
    if any(k == kw or (len(k) >= 3 and k in kw) for k in TR_KEYWORDS):
        tr_score += 26
    if clean and length <= 6:
        tr_score += 10
    if age_years and age_years >= 10:
        tr_score += 6
    if tr_suggest_count is not None:
        tr_score = int(tr_score * 0.55 + min(10, tr_suggest_count) * 5.2)

    tr_score = max(5, min(100, tr_score))

    def _to_est(score: int, scale: float) -> Tuple[int, str, str]:
        # Logaritmik tahmini aylık arama bandı
        est = int((score ** 2.15) * scale)
        if est >= 10000:
            label = f"~{est/1000:.1f}K/ay"
        elif est >= 1000:
            label = f"~{est/1000:.1f}K/ay"
        else:
            label = f"~{max(100, (est // 50) * 50)}/ay"
        level = "Yüksek" if score >= 70 else "Orta" if score >= 42 else "Düşük"
        return est, label, level

    g_est, g_label, g_level = _to_est(g_score, 2.2)
    t_est, t_label, t_level = _to_est(tr_score, 0.55)

    return {
        "global_volume_score": g_score,
        "global_volume_est": g_est,
        "global_volume_label": g_label,
        "global_volume_level": g_level,
        "tr_volume_score": tr_score,
        "tr_volume_est": t_est,
        "tr_volume_label": t_label,
        "tr_volume_level": t_level,
    }


def _http_get(url: str, params: Optional[Dict[str, str]] = None, headers: Optional[Dict[str, str]] = None, timeout: float = 10.0, max_bytes: Optional[int] = None) -> Tuple[int, bytes]:
    if params:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}{urlencode(params)}"
    req_headers = dict(UA)
    if headers:
        req_headers.update(headers)
    req = Request(url, headers=req_headers)
    try:
        with urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
            data = resp.read(max_bytes) if max_bytes else resp.read()
            return resp.status, data
    except HTTPError as e:
        return e.code, b""


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS dropping_domains (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                tld TEXT NOT NULL,
                keyword TEXT NOT NULL,
                length INTEGER NOT NULL,
                source TEXT NOT NULL,
                drop_date TEXT,
                age_years INTEGER,
                tld_count INTEGER,
                backlinks INTEGER,
                bids INTEGER,
                bid_price TEXT,
                appraisal_usd INTEGER,
                value_score INTEGER DEFAULT 0,
                score_reasons TEXT,
                google_suggestions TEXT,
                google_suggest_count INTEGER,
                wayback_url TEXT,
                wayback_available INTEGER,
                analyzed_at TEXT,
                fetched_at TEXT
            )
            """
        )
        conn.commit()


def _parse_int(val: Any) -> Optional[int]:
    if val is None:
        return None
    s = re.sub(r"[^0-9.]", "", str(val))
    if not s or s == ".":
        return None
    try:
        return int(float(s))
    except ValueError:
        return None


def _compute_value_score(
    keyword: str,
    tld: str,
    age_years: Optional[int],
    tld_count: Optional[int],
    backlinks: Optional[int],
    bids: Optional[int],
    appraisal_usd: Optional[int],
) -> Tuple[int, List[str]]:
    score = 0
    reasons: List[str] = []
    length = len(keyword)
    has_digit = any(c.isdigit() for c in keyword)
    has_hyphen = "-" in keyword

    score += PREMIUM_TLDS.get(tld, 5)
    if tld in ("com", "ai", "io", "co", "net", "org"):
        reasons.append(f"Güçlü uzantı (.{tld})")

    if not has_digit and not has_hyphen:
        score += 12
        if length <= 5:
            score += 18
            reasons.append(f"Çok kısa temiz isim ({length} harf)")
        elif length <= 8:
            score += 14
            reasons.append(f"Kısa marka adayı ({length} harf)")
        elif length <= 12:
            score += 8
    else:
        if length <= 4 and not has_hyphen:
            score += 10
            reasons.append(f"Kısa kod ({length} karakter)")
        elif has_hyphen:
            score -= 8

    if tld_count:
        if tld_count >= 50:
            score += 20
            reasons.append(f"Yüksek marka/kelime talebi ({tld_count} TLD'de kayıtlı)")
        elif tld_count >= 20:
            score += 14
            reasons.append(f"İyi talep ({tld_count} TLD'de kayıtlı)")
        elif tld_count >= 8:
            score += 8

    if appraisal_usd:
        if appraisal_usd >= 10000:
            score += 18
            reasons.append(f"Yüksek değerleme (${appraisal_usd:,})")
        elif appraisal_usd >= 3000:
            score += 12
            reasons.append(f"Güçlü değerleme (${appraisal_usd:,})")
        elif appraisal_usd >= 1000:
            score += 6

    if age_years and age_years >= 10:
        score += 10
        reasons.append(f"Köklü domain ({age_years} yıl)")
    elif age_years and age_years >= 5:
        score += 6
        reasons.append(f"Oturmuş yaş ({age_years} yıl)")

    if backlinks and backlinks >= 10:
        score += 6
        reasons.append(f"{backlinks} backlink")
    if bids and bids >= 20:
        score += 8
        reasons.append(f"Yoğun talep ({bids} teklif)")
    elif bids and bids >= 5:
        score += 4

    for kw in HIGH_DEMAND_KEYWORDS:
        if keyword == kw or (len(kw) >= 3 and (keyword.startswith(kw) or keyword.endswith(kw))):
            score += 8
            reasons.append(f"Popüler niş ({kw})")
            break

    return max(1, min(100, score)), reasons[:4]


def _row_to_dict(row: sqlite3.Row) -> Dict[str, Any]:
    def _jlist(v):
        if not v:
            return []
        try:
            d = json.loads(v)
            return d if isinstance(d, list) else []
        except Exception:
            return []

    sug = _jlist(row["google_suggestions"])
    vol = _estimate_volumes(
        keyword=row["keyword"],
        tld=row["tld"],
        tld_count=row["tld_count"],
        appraisal_usd=row["appraisal_usd"],
        bids=row["bids"],
        age_years=row["age_years"],
        tr_suggest_count=row["google_suggest_count"] if row["analyzed_at"] else None,
        global_suggest_count=row["google_suggest_count"] if row["analyzed_at"] else None,
    )

    return {
        "id": row["id"],
        "name": row["name"],
        "tld": row["tld"],
        "keyword": row["keyword"],
        "length": row["length"],
        "source": row["source"],
        "drop_date": row["drop_date"],
        "age_years": row["age_years"],
        "tld_count": row["tld_count"],
        "backlinks": row["backlinks"],
        "bids": row["bids"],
        "bid_price": row["bid_price"],
        "appraisal_usd": row["appraisal_usd"],
        "value_score": row["value_score"],
        "score_reasons": _jlist(row["score_reasons"]),
        "google_suggestions": sug,
        "google_suggest_count": row["google_suggest_count"],
        "wayback_url": row["wayback_url"],
        "wayback_available": bool(row["wayback_available"]) if row["wayback_available"] is not None else None,
        "analyzed_at": row["analyzed_at"],
        "fetched_at": row["fetched_at"],
        **vol,
    }


def _fetch_dynadot_expired(max_rows: int = 250_000) -> List[Dict[str, Any]]:
    """Dynadot CSV'sini streaming okur; hem teklif verilmemiş (0 teklif) yüksek skorlu fırsatları hem de en popülerleri toplar."""
    zero_bid_items: List[Dict[str, Any]] = []
    with_bid_items: List[Dict[str, Any]] = []
    req = Request("https://www.dynadot.com/market/auction/auctions.csv", headers=UA)
    try:
        with urlopen(req, timeout=25.0, context=SSL_CTX) as resp:
            reader = csv.DictReader(io.TextIOWrapper(resp, encoding="utf-8", errors="ignore"))
            for idx, row in enumerate(reader, 1):
                if idx > max_rows:
                    break
                raw_domain = (row.get("Domain") or "").strip().lower()
                if "." not in raw_domain:
                    continue
                keyword, tld = raw_domain.rsplit(".", 1)
                if not keyword or len(keyword) > 20:
                    continue

                bids = _parse_int(row.get("Bids")) or 0
                # Hızlı ön-eleme: 0 teklifli satırlarda sadece değerli TLD veya kısa/temiz olanları skorla
                if bids == 0 and tld not in PREMIUM_TLDS and len(keyword) > 8:
                    continue

                age_years = _parse_int(row.get("Age"))
                tld_count = _parse_int(row.get(" DotDb Tld Count") or row.get("DotDb Tld Count"))
                backlinks = _parse_int(row.get("Links"))
                bid_price = (row.get("Bid Price") or "").strip() or None
                appraisal_usd = _parse_int(row.get(" Appraisal") or row.get("Appraisal"))
                end_time = (row.get("End Time") or "").strip() or None

                score, reasons = _compute_value_score(
                    keyword, tld, age_years, tld_count, backlinks, bids, appraisal_usd
                )
                if bids == 0:
                    if score < 62:
                        continue
                    zero_bid_items.append({
                        "name": raw_domain, "tld": tld, "keyword": keyword, "length": len(keyword),
                        "source": "dynadot", "drop_date": end_time, "age_years": age_years,
                        "tld_count": tld_count, "backlinks": backlinks, "bids": 0,
                        "bid_price": bid_price, "appraisal_usd": appraisal_usd,
                        "value_score": score, "score_reasons": reasons,
                    })
                else:
                    if score < 55:
                        continue
                    with_bid_items.append({
                        "name": raw_domain, "tld": tld, "keyword": keyword, "length": len(keyword),
                        "source": "dynadot", "drop_date": end_time, "age_years": age_years,
                        "tld_count": tld_count, "backlinks": backlinks, "bids": bids,
                        "bid_price": bid_price, "appraisal_usd": appraisal_usd,
                        "value_score": score, "score_reasons": reasons,
                    })
    except Exception as e:
        logger.warning("Dynadot feed hatası: %s", e)

    zero_bid_items.sort(
        key=lambda x: (x["value_score"], x.get("appraisal_usd") or 0, x.get("tld_count") or 0),
        reverse=True,
    )
    with_bid_items.sort(
        key=lambda x: (x["value_score"], x.get("appraisal_usd") or 0, x.get("tld_count") or 0),
        reverse=True,
    )
    return zero_bid_items[:250] + with_bid_items[:100]


def _fetch_parkio_dropping(limit: int = 120) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    now_year = datetime.now(timezone.utc).year
    try:
        code, raw = _http_get("https://park.io/domains/index/all.json", params={"limit": str(limit)}, timeout=12.0)
        if code != 200 or not raw:
            return items
        data = json.loads(raw.decode("utf-8", errors="ignore"))
        for d in data.get("domains", []):
            raw_domain = (d.get("name") or "").strip().lower()
            if "." not in raw_domain:
                continue
            keyword, tld = raw_domain.rsplit(".", 1)
            if not keyword or len(keyword) > 20:
                continue
            reg_str = d.get("date_registered") or ""
            age_years = max(0, now_year - int(reg_str[:4])) if len(reg_str) >= 4 and reg_str[:4].isdigit() else None
            score, reasons = _compute_value_score(keyword, tld, age_years, None, None, None, None)
            if score < 38:
                continue
            items.append({
                "name": raw_domain, "tld": tld, "keyword": keyword, "length": len(keyword),
                "source": "parkio", "drop_date": d.get("date_available"), "age_years": age_years,
                "tld_count": None, "backlinks": None, "bids": None, "bid_price": None,
                "appraisal_usd": None, "value_score": score, "score_reasons": reasons,
            })
    except Exception as e:
        logger.warning("Park.io feed hatası: %s", e)
    return items


def refresh_dropping_domains() -> int:
    dynadot_items = _fetch_dynadot_expired()
    parkio_items = _fetch_parkio_dropping()
    merged = {it["name"]: it for it in (parkio_items + dynadot_items)}
    ranked = sorted(
        merged.values(),
        key=lambda x: (x["value_score"], x.get("appraisal_usd") or 0, x.get("tld_count") or 0),
        reverse=True,
    )[:400]

    now = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        names = [it["name"] for it in ranked]
        for it in ranked:
            conn.execute(
                """
                INSERT INTO dropping_domains
                (name, tld, keyword, length, source, drop_date, age_years, tld_count,
                 backlinks, bids, bid_price, appraisal_usd, value_score, score_reasons, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(name) DO UPDATE SET
                    tld=excluded.tld, keyword=excluded.keyword, length=excluded.length,
                    source=excluded.source, drop_date=excluded.drop_date, age_years=excluded.age_years,
                    tld_count=excluded.tld_count, backlinks=excluded.backlinks, bids=excluded.bids,
                    bid_price=excluded.bid_price, appraisal_usd=excluded.appraisal_usd,
                    value_score=excluded.value_score, score_reasons=excluded.score_reasons,
                    fetched_at=excluded.fetched_at
                """,
                (
                    it["name"], it["tld"], it["keyword"], it["length"], it["source"],
                    it["drop_date"], it["age_years"], it["tld_count"], it["backlinks"],
                    it["bids"], it["bid_price"], it["appraisal_usd"], it["value_score"],
                    json.dumps(it["score_reasons"], ensure_ascii=False), now,
                ),
            )
        if names:
            placeholders = ",".join("?" for _ in names)
            conn.execute(f"DELETE FROM dropping_domains WHERE name NOT IN ({placeholders})", names)
        conn.commit()
    return len(ranked)


def list_dropping(
    q: str = "", tld: str = "", source: str = "",
    min_score: int = 0, max_length: int = 0, no_bids: bool = False,
    sort: str = "score", limit: int = 250,
) -> List[Dict[str, Any]]:
    where = []
    params: List[Any] = []
    if q.strip():
        where.append("name LIKE ?")
        params.append(f"%{q.strip().lower()}%")
    if tld.strip():
        where.append("tld = ?")
        params.append(tld.strip().lower().lstrip("."))
    if source.strip():
        where.append("source = ?")
        params.append(source.strip().lower())
    if min_score > 0:
        where.append("value_score >= ?")
        params.append(min_score)
    if max_length > 0:
        where.append("length <= ?")
        params.append(max_length)
    if no_bids:
        where.append("(bids IS NULL OR bids = 0)")

    order_map = {
        "appraisal": "COALESCE(appraisal_usd, 0) DESC, value_score DESC",
        "tld_count": "COALESCE(tld_count, 0) DESC, value_score DESC",
        "shortest": "length ASC, value_score DESC",
        "age": "COALESCE(age_years, 0) DESC, value_score DESC",
    }
    order_sql = order_map.get(sort, "value_score DESC, COALESCE(appraisal_usd, 0) DESC, COALESCE(tld_count, 0) DESC")
    where_sql = f"WHERE {' AND '.join(where)}" if where else ""
    params.append(min(limit, 250))

    with get_conn() as conn:
        rows = conn.execute(
            f"SELECT * FROM dropping_domains {where_sql} ORDER BY {order_sql} LIMIT ?",
            params,
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def analyze_dropping_domain(domain_id: int) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute("SELECT * FROM dropping_domains WHERE id = ?", (domain_id,)).fetchone()
        if not row:
            return None
        name = row["name"]
        keyword = row["keyword"].replace("-", " ")
        reasons = json.loads(row["score_reasons"] or "[]")
        value_score = row["value_score"]

    suggestions: List[str] = []
    wayback_url = None
    wayback_available = False

    try:
        code, raw = _http_get("https://suggestqueries.google.com/complete/search", params={"client": "firefox", "q": keyword}, timeout=8.0)
        if code == 200 and raw:
            payload = json.loads(raw.decode("utf-8", errors="ignore"))
            if isinstance(payload, list) and len(payload) > 1 and isinstance(payload[1], list):
                suggestions = [str(s) for s in payload[1][:10]]
    except Exception:
        pass

    try:
        code, raw = _http_get("https://archive.org/wayback/available", params={"url": name}, timeout=8.0)
        if code == 200 and raw:
            closest = (json.loads(raw.decode("utf-8", errors="ignore")).get("archived_snapshots") or {}).get("closest") or {}
            if closest.get("available"):
                wayback_available = True
                wayback_url = closest.get("url")
    except Exception:
        pass

    if len(suggestions) >= 8 and not any("Google arama" in x for x in reasons):
        value_score = min(100, value_score + 6)
        reasons.append(f"Güçlü Google arama önerisi ({len(suggestions)} öneri)")
    if wayback_available and not any("Wayback" in x for x in reasons):
        value_score = min(100, value_score + 4)
        reasons.append("Wayback Machine geçmişi var")

    now = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE dropping_domains
            SET google_suggestions=?, google_suggest_count=?, wayback_available=?,
                wayback_url=?, analyzed_at=?, value_score=?, score_reasons=?
            WHERE id=?
            """,
            (
                json.dumps(suggestions, ensure_ascii=False), len(suggestions),
                1 if wayback_available else 0, wayback_url, now,
                value_score, json.dumps(reasons[:5], ensure_ascii=False), domain_id,
            ),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM dropping_domains WHERE id = ?", (domain_id,)).fetchone()
    return _row_to_dict(updated)


def check_single_domain(raw_domain: str) -> Dict[str, Any]:
    domain = raw_domain.strip().lower()
    if "://" in domain:
        domain = domain.split("://", 1)[1]
    domain = domain.split("/")[0].split(":")[0].strip(".")
    if domain.startswith("www.") and domain.count(".") >= 2:
        domain = domain[4:]

    parts = domain.rsplit(".", 1)
    keyword = parts[0] if len(parts) == 2 else domain
    tld = parts[1] if len(parts) == 2 else ""

    status = "unknown"
    status_label = "Durum belirsiz"
    expires_at_str = None
    days_remaining = None
    registrar = None
    rdap_statuses: List[str] = []
    age_years = None
    suggestions: List[str] = []
    wayback_available = False
    wayback_url = None

    try:
        code, raw = _http_get(f"https://rdap.org/domain/{domain}", headers={"Accept": "application/rdap+json, application/json"}, timeout=8.0)
        if code == 404:
            status = "available"
            status_label = "Boşta / Kayıt Edilebilir!"
        elif code == 200 and raw:
            data = json.loads(raw.decode("utf-8", errors="ignore"))
            rdap_statuses = [str(s) for s in data.get("status", [])]
            now = datetime.now(timezone.utc)
            for ev in data.get("events", []):
                action = (ev.get("eventAction") or "").lower()
                raw_dt = (ev.get("eventDate") or "").strip()
                if not raw_dt:
                    continue
                try:
                    parsed = datetime.fromisoformat(raw_dt.replace("Z", "+00:00"))
                    if not parsed.tzinfo:
                        parsed = parsed.replace(tzinfo=timezone.utc)
                except ValueError:
                    continue
                if action == "expiration":
                    expires_at_str = parsed.strftime("%Y-%m-%d")
                    days_remaining = (parsed - now).days
                elif action in ("registration", "created"):
                    age_years = max(0, now.year - parsed.year)

            for ent in data.get("entities", []):
                roles = [rl.lower() for rl in ent.get("roles", [])]
                if "registrar" in roles:
                    vcard = ent.get("vcardArray")
                    if isinstance(vcard, list) and len(vcard) > 1:
                        for item in vcard[1]:
                            if isinstance(item, list) and len(item) >= 4 and item[0] == "fn":
                                registrar = str(item[3])
                                break
                    break

            lower_statuses = " ".join(rdap_statuses).lower()
            if "pending delete" in lower_statuses or "pendingdelete" in lower_statuses or "redemption" in lower_statuses:
                status = "pending_delete"
                status_label = "Düşmek Üzere (Pending Delete / Redemption)"
            elif days_remaining is not None and days_remaining < 0:
                status = "pending_delete"
                status_label = f"Süresi Dolmuş ({abs(days_remaining)} gün geçti)"
            elif days_remaining is not None and days_remaining <= 30:
                status = "expiring_soon"
                status_label = f"Düşmeye Yakın ({days_remaining} gün kaldı)"
            else:
                status = "active"
                status_label = f"Kayıtlı ({days_remaining} gün kaldı)" if days_remaining is not None else "Kayıtlı"
    except Exception:
        pass

    try:
        code, raw = _http_get("https://suggestqueries.google.com/complete/search", params={"client": "firefox", "q": keyword.replace("-", " ")}, timeout=8.0)
        if code == 200 and raw:
            payload = json.loads(raw.decode("utf-8", errors="ignore"))
            if isinstance(payload, list) and len(payload) > 1 and isinstance(payload[1], list):
                suggestions = [str(s) for s in payload[1][:10]]
    except Exception:
        pass

    try:
        code, raw = _http_get("https://archive.org/wayback/available", params={"url": domain}, timeout=8.0)
        if code == 200 and raw:
            closest = (json.loads(raw.decode("utf-8", errors="ignore")).get("archived_snapshots") or {}).get("closest") or {}
            if closest.get("available"):
                wayback_available = True
                wayback_url = closest.get("url")
    except Exception:
        pass

    score, reasons = _compute_value_score(keyword, tld, age_years, None, None, None, None)
    if len(suggestions) >= 8:
        score = min(100, score + 8)
        reasons.append(f"Güçlü Google arama önerisi ({len(suggestions)} öneri)")
    if wayback_available:
        score = min(100, score + 5)
        reasons.append("Wayback Machine geçmişi var")

    return {
        "domain": domain, "status": status, "status_label": status_label,
        "expires_at": expires_at_str, "days_remaining": days_remaining,
        "registrar": registrar, "rdap_statuses": rdap_statuses,
        "value_score": score, "score_reasons": reasons[:5],
        "google_suggestions": suggestions, "wayback_available": wayback_available,
        "wayback_url": wayback_url,
        **_estimate_volumes(
            keyword=keyword,
            tld=tld,
            tld_count=None,
            appraisal_usd=None,
            bids=None,
            age_years=age_years,
            tr_suggest_count=len(suggestions),
            global_suggest_count=len(suggestions),
        ),
    }
