from datetime import datetime, timezone
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.services.dropping_service import (  # noqa: E402
    _estimate_volumes,
    _fetch_dynadot_expired,
    _fetch_parkio_dropping,
)


def main():
    dynadot_items = _fetch_dynadot_expired()
    parkio_items = _fetch_parkio_dropping()

    merged = {it["name"]: it for it in (parkio_items + dynadot_items)}
    ranked = sorted(
        merged.values(),
        key=lambda x: (x["value_score"], x.get("appraisal_usd") or 0, x.get("tld_count") or 0),
        reverse=True,
    )[:400]

    for idx, item in enumerate(ranked, 1):
        item["id"] = idx
        item.update(
            _estimate_volumes(
                keyword=item["keyword"],
                tld=item["tld"],
                tld_count=item.get("tld_count"),
                appraisal_usd=item.get("appraisal_usd"),
                bids=item.get("bids"),
                age_years=item.get("age_years"),
            )
        )

    out_dir = ROOT / "docs" / "data"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_file = out_dir / "domains.json"

    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "count": len(ranked),
        "items": ranked,
    }
    out_file.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    print(f"Güncellendi: {len(ranked)} domain -> {out_file}")


if __name__ == "__main__":
    main()
