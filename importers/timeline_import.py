#!/usr/bin/env python3
"""Import Google Takeout Timeline JSON into EdgeMem.

Supports both export formats:
  * Classic Location History: {"locations": [{"timestampMs", "latitudeE7", "longitudeE7", ...}]}
  * New Timeline: {"semanticSegments": [{"startTime", "endTime", "visit": {...}, "activity": {...}}]}

What it does:
  * Clusters raw location points into stays (same ~200 m area for >= 10 min).
  * Turns Timeline "visit" segments into stays with the place type as the title.
  * Sends each stay to POST /v1/ingest with domain=mobility.

Privacy: precise coordinates NEVER leave this machine. The location field only
carries rounded coordinates (2 decimals, ~1 km) — and the Worker rejects any
payload that contains precise GPS keys anyway.

Usage:
    python3 importers/timeline_import.py takeout.json --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN
    python3 importers/timeline_import.py takeout.json --dry-run   # print payloads, send nothing
"""
import argparse
import json
import math
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone


def haversine_m(lat1, lon1, lat2, lon2):
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def cluster_stays(points, radius_m=200, min_minutes=10):
    """points: sorted [(epoch_s, lat, lon)]. Returns stays [(start, end, lat, lon)]."""
    stays, cur = [], None
    for ts, lat, lon in points:
        if cur is None:
            cur = [ts, ts, lat, lon]
            continue
        d = haversine_m(cur[2], cur[3], lat, lon)
        if d <= radius_m:
            cur[1] = ts
        else:
            if (cur[1] - cur[0]) >= min_minutes * 60:
                stays.append(tuple(cur))
            cur = [ts, ts, lat, lon]
    if cur and (cur[1] - cur[0]) >= min_minutes * 60:
        stays.append(tuple(cur))
    return stays


def iso(epoch_s):
    return datetime.fromtimestamp(epoch_s, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def stay_payload(start, end, lat, lon, title=None):
    mins = max(1, round((end - start) / 60))
    return {
        "source_id": f"timeline_{start}",
        "source_app": "google-timeline",
        "event_time": iso(start),
        "domain": "mobility",
        "title": title or f"Stay near {lat:.2f}, {lon:.2f}",
        "location": f"{lat:.2f}, {lon:.2f}",
        "summary": f"Stay of {mins} min (Google Timeline).",
    }


def parse_classic(data):
    pts = []
    for loc in data.get("locations", []):
        try:
            ts = int(loc["timestampMs"]) // 1000
            pts.append((ts, loc["latitudeE7"] / 1e7, loc["longitudeE7"] / 1e7))
        except (KeyError, TypeError, ValueError):
            continue
    pts.sort()
    return [stay_payload(s, e, la, lo) for s, e, la, lo in cluster_stays(pts)]


def parse_semantic(data):
    out = []
    for seg in data.get("semanticSegments", []):
        visit = seg.get("visit")
        if not visit:
            continue
        top = visit.get("topCandidate") or {}
        place = top.get("semanticType") or top.get("placeId") or "visit"
        try:
            start = datetime.fromisoformat(seg["startTime"].replace("Z", "+00:00")).timestamp()
            end = datetime.fromisoformat(seg["endTime"].replace("Z", "+00:00")).timestamp()
        except (KeyError, ValueError):
            continue
        loc = seg.get("timelinePath", [{}])[0]
        lat = loc.get("latitudeE7", 0) / 1e7 if loc.get("latitudeE7") else None
        lon = loc.get("longitudeE7", 0) / 1e7 if loc.get("longitudeE7") else None
        payload = stay_payload(int(start), int(end), lat or 0.0, lon or 0.0,
                               title=f"Visit: {place}")
        if lat is None:
            payload.pop("location", None)
        out.append(payload)
    return out


def post_ingest(worker_url, token, payload):
    req = urllib.request.Request(
        worker_url.rstrip("/") + "/v1/ingest",
        data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}"},
        method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    ap = argparse.ArgumentParser(description="Import Google Takeout Timeline into EdgeMem")
    ap.add_argument("file", help="Takeout Timeline JSON (Location History or Timeline export)")
    ap.add_argument("--worker-url", default=os.environ.get("EDGEMEM_WORKER_URL"), help="e.g. https://edgemem.<you>.workers.dev")
    ap.add_argument("--token", default=os.environ.get("EDGEMEM_TOKEN"), help="MUSE_FULL_TOKEN (or EDGEMEM_TOKEN env)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    if not args.dry_run and (not args.worker_url or not args.token):
        ap.error("need --worker-url and --token (or EDGEMEM_WORKER_URL / EDGEMEM_TOKEN)")

    data = json.load(open(args.file, encoding="utf-8"))
    payloads = parse_classic(data) if "locations" in data else parse_semantic(data)
    print(f"{len(payloads)} stays found")
    sent, rejected = 0, 0
    for p in payloads:
        if args.dry_run:
            print(json.dumps(p, ensure_ascii=False))
            continue
        try:
            post_ingest(args.worker_url, args.token, p)
            sent += 1
        except urllib.error.HTTPError as exc:
            rejected += 1
            print(f"rejected {p['source_id']}: HTTP {exc.code} {exc.read().decode()[:200]}", file=sys.stderr)
    if not args.dry_run:
        print(f"sent {sent}, rejected {rejected}")


if __name__ == "__main__":
    main()
