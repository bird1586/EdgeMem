#!/usr/bin/env python3
"""Import a generic spending CSV into EdgeMem.

Expected columns (case-insensitive, extra columns are ignored):
    date, title, amount, category, location, summary

  * date: YYYY-MM-DD or ISO timestamp.
  * category: free text; mapped to one of the six fixed domains with
    --domain-map (JSON file, e.g. {"dining": ["restaurant", "cafe"]}), or
    everything goes to --domain (default: family).
  * amount: any number; currency is not stored, keep one currency per file.

Usage:
    python3 importers/csv_import.py spending.csv --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN
    python3 importers/csv_import.py spending.csv --domain dining --dry-run
"""
import argparse
import csv
import json
import os
import sys
import urllib.error
import urllib.request

DOMAINS = ["dining", "fitness", "mobility", "family", "tech_dev", "leisure"]
DEFAULT_MAP = {
    "dining": ["restaurant", "cafe", "coffee", "food", "grocery", "supermarket", "dining"],
    "fitness": ["gym", "fitness", "sports", "yoga", "swim", "run"],
    "mobility": ["fuel", "gas", "parking", "taxi", "uber", "transit", "flight", "train", "car"],
    "tech_dev": ["software", "cloud", "server", "domain", "subscription", "app"],
    "leisure": ["movie", "game", "concert", "travel", "hotel", "book", "music"],
}


def map_domain(category, domain_map, fallback):
    cat = (category or "").lower()
    for domain, keys in domain_map.items():
        if any(k in cat for k in keys):
            return domain
    return fallback


def post_ingest(worker_url, token, payload):
    req = urllib.request.Request(
        worker_url.rstrip("/") + "/v1/ingest",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    ap = argparse.ArgumentParser(description="Import a generic spending CSV into EdgeMem")
    ap.add_argument("file", help="CSV with date,title,amount,category,location,summary columns")
    ap.add_argument("--worker-url", default=os.environ.get("EDGEMEM_WORKER_URL"))
    ap.add_argument("--token", default=os.environ.get("EDGEMEM_TOKEN"))
    ap.add_argument("--domain", default="family", choices=DOMAINS, help="fallback domain when no category matches")
    ap.add_argument("--domain-map", help="JSON file mapping domain -> [category keywords]")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if not args.dry_run and (not args.worker_url or not args.token):
        ap.error("need --worker-url and --token (or EDGEMEM_WORKER_URL / EDGEMEM_TOKEN)")

    domain_map = dict(DEFAULT_MAP)
    if args.domain_map:
        domain_map.update(json.load(open(args.domain_map, encoding="utf-8")))

    rows = list(csv.DictReader(open(args.file, encoding="utf-8-sig")))
    print(f"{len(rows)} rows")
    sent, rejected = 0, 0
    for i, row in enumerate(rows):
        row = {str(k).strip().lower(): (v or "").strip() for k, v in row.items() if k}
        date = row.get("date", "")
        title = row.get("title", "") or f"Spending row {i + 1}"
        try:
            amount = float(row["amount"]) if row.get("amount") else None
        except ValueError:
            amount = None
        payload = {
            "source_id": f"csv_{i + 1}_{date}_{title[:20]}",
            "source_app": "csv-import",
            "event_time": date if "T" in date else f"{date}T12:00:00Z",
            "domain": map_domain(row.get("category"), domain_map, args.domain),
            "title": title[:200],
            "location": row.get("location") or None,
            "amount": amount,
            "summary": row.get("summary") or f"{title} ({row.get('category', 'uncategorized')}).",
        }
        if args.dry_run:
            print(json.dumps(payload, ensure_ascii=False))
            continue
        try:
            post_ingest(args.worker_url, args.token, payload)
            sent += 1
        except urllib.error.HTTPError as exc:
            rejected += 1
            print(f"rejected row {i + 1}: HTTP {exc.code} {exc.read().decode()[:200]}", file=sys.stderr)
    if not args.dry_run:
        print(f"sent {sent}, rejected {rejected}")


if __name__ == "__main__":
    main()
