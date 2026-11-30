#!/usr/bin/env python3
"""Deploy the EdgeMem Worker via the Cloudflare API (no wrangler needed).

Usage:
    export CLOUDFLARE_API_TOKEN="..."   # Workers Scripts:Edit + D1:Edit
    python3 deploy.py --account-id <id> --db-id <d1-uuid> [--script edgemem]

Steps: bundle index.js + lib.js into one ES module -> upload the script with
the D1 binding -> set MUSE_FULL_TOKEN + CLAUDE_DEV_TOKEN secrets (generated
here, printed once at the end for you to save) -> set the daily 03:00 dream
cron -> verify /health, the MCP handshake, an ingest->search round trip and
dev-token isolation.

No secret is written to disk. Tokens live only in this process memory and in
the one-time printout at the end. Re-running the script regenerates both
tokens; always use the ones from the latest run.
"""
import argparse
import json
import os
import re
import secrets
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def api_token():
    tok = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not tok:
        print("Set CLOUDFLARE_API_TOKEN first (Workers Scripts:Edit + D1:Edit).", file=sys.stderr)
        raise SystemExit(2)
    return tok


def cf(method, path, body=None, content_type="application/json"):
    url = "https://api.cloudflare.com" + path
    data = body if isinstance(body, bytes) else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": content_type, "User-Agent": UA, "Accept": "application/json",
                 "Authorization": f"Bearer {api_token()}"},
        method=method)
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=60) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        payload = json.loads(exc.read().decode("utf-8"))
        print(f"!! {method} {path} -> HTTP {exc.code}", file=sys.stderr)
        print(json.dumps(payload, indent=2), file=sys.stderr)
        raise SystemExit(1)
    if payload.get("success") is False:
        print(f"!! {method} {path} -> success=false", file=sys.stderr)
        print(json.dumps(payload, indent=2), file=sys.stderr)
        raise SystemExit(1)
    return payload


def plain_get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def plain_post(url, body, headers=None):
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data,
                                 headers={"Content-Type": "application/json", **(headers or {})},
                                 method="POST")
    with urllib.request.build_opener(NoRedirect()).open(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def multipart(metadata, filename, file_bytes):
    # The module file part must use application/javascript+module, otherwise
    # Cloudflare treats it as a classic service worker script and returns
    # error 10021 "Main module must be an ES module".
    boundary = "----edgemem-" + uuid.uuid4().hex
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"metadata\"\r\n"
        f"Content-Type: application/json\r\n\r\n{json.dumps(metadata)}\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"{filename}\"; filename=\"{filename}\"\r\n"
        f"Content-Type: application/javascript+module\r\n\r\n".encode() + file_bytes + b"\r\n",
        f"--{boundary}--\r\n".encode(),
    ]
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def bundle():
    src = (HERE / "index.js").read_text(encoding="utf-8")
    lib = (HERE / "lib.js").read_text(encoding="utf-8")
    lib = re.sub(r"^export\s+", "", lib, flags=re.M)
    src = re.sub(r"^import \{[^}]*\} from [\"']\./lib\.js[\"'];?\s*$", "", src, flags=re.M)
    return (lib + "\n" + src).encode()


def main():
    ap = argparse.ArgumentParser(description="Deploy EdgeMem to Cloudflare Workers")
    ap.add_argument("--account-id", default=os.environ.get("CLOUDFLARE_ACCOUNT_ID"), required=False)
    ap.add_argument("--db-id", default=os.environ.get("CLOUDFLARE_D1_DATABASE_ID"), required=False)
    ap.add_argument("--script", default=os.environ.get("EDGEMEM_SCRIPT", "edgemem"))
    ap.add_argument("--cron", default=os.environ.get("EDGEMEM_CRON", "0 19 * * *"),
                    help="dream cron in UTC, default 0 19 * * * (= 03:00 CST)")
    args = ap.parse_args()
    if not args.account_id or not args.db_id:
        ap.error("need --account-id and --db-id (or CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_D1_DATABASE_ID)")

    account_id, db_id, script = args.account_id, args.db_id, args.script

    print("== 1. bundle ==")
    code = bundle()
    print("bundle bytes:", len(code))

    print("== 2. upload script ==")
    metadata = {
        "main_module": "index.mjs",
        "compatibility_date": "2026-11-30",
        "bindings": [{"type": "d1", "name": "DB", "id": db_id}],
    }
    body, ctype = multipart(metadata, "index.mjs", code)
    r = cf("PUT", f"/client/v4/accounts/{account_id}/workers/scripts/{script}", body=body, content_type=ctype)
    print("uploaded, id:", r["result"]["id"], "etag:", r["result"].get("etag"))

    print("== 3. secrets ==")
    full_token = secrets.token_hex(16)
    dev_token = secrets.token_hex(16)
    for name, value in [("MUSE_FULL_TOKEN", full_token), ("CLAUDE_DEV_TOKEN", dev_token)]:
        cf("PUT", f"/client/v4/accounts/{account_id}/workers/scripts/{script}/secrets",
           body={"name": name, "text": value, "type": "secret_text"})
        print("secret set:", name)

    print("== 4. dream cron ==")
    # The schedules body is a bare JSON array, not {"crons": [...]}.
    cf("PUT", f"/client/v4/accounts/{account_id}/workers/scripts/{script}/schedules",
       body=[{"cron": args.cron}])
    print("cron set:", args.cron)

    sub = cf("GET", f"/client/v4/accounts/{account_id}/workers/subdomain")["result"]["subdomain"]
    worker_url = f"https://{script}.{sub}.workers.dev"
    print("worker url:", worker_url)

    print("== 5. verify (waiting 8s for propagation) ==")
    time.sleep(8)
    health = plain_get(worker_url + "/health")
    print("health:", health)
    auth = {"Authorization": f"Bearer {full_token}"}
    init = plain_post(worker_url + "/mcp",
                      {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                       "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "deploy", "version": "1.0.0"}}},
                      headers=auth)
    print("mcp initialize:", json.dumps(init, ensure_ascii=False))
    tools = plain_post(worker_url + "/mcp",
                       {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                       headers=auth)
    names = [t["name"] for t in tools["result"]["tools"]]
    print("mcp tools:", names)

    print("== 6. round trip (ingest -> search -> delete) ==")
    def tool_call(tid, name, arguments):
        r = plain_post(worker_url + "/mcp",
                       {"jsonrpc": "2.0", "id": tid, "method": "tools/call",
                        "params": {"name": name, "arguments": arguments}}, headers=auth)
        if "error" in r:
            raise SystemExit(f"tools/call {name} failed: {r['error']}")
        return json.loads(r["result"]["content"][0]["text"])

    profile = tool_call(3, "get_core_profile", {})
    print("core_profile rows:", len(profile["results"]))
    ing = tool_call(4, "ingest_memory", {"kind": "memory", "type": "decision", "domain": "tech_dev",
                                          "title": "Deploy verification test", "content": "Test decision, deleted after verification",
                                          "source": "deploy-verify"})
    test_id = ing["id"]
    print("ingested test memory id:", test_id)
    found = tool_call(5, "search_life_footprints", {"q": "Deploy verification test", "domain": "tech_dev"})
    hit = any(d["id"] == test_id for d in found.get("decisions", []))
    print("search hit:", hit)
    assert hit, "round trip search did not find the test memory"
    cf("POST", f"/client/v4/accounts/{account_id}/d1/database/{db_id}/query",
       body={"sql": "DELETE FROM memories WHERE id = ?", "params": [test_id]})
    print("test memory deleted")

    print("== 7. dev-token isolation ==")
    dev_auth = {"Authorization": f"Bearer {dev_token}"}
    dev_profile = plain_get(worker_url + "/v1/profile", headers=dev_auth)
    print("dev profile categories:", sorted({r["category"] for r in dev_profile["results"]}), "(want ['tech_dev'])")
    try:
        plain_get(worker_url + "/v1/measurements", headers=dev_auth)
        print("!! dev measurements NOT blocked")
    except urllib.error.HTTPError as exc:
        print("dev measurements blocked:", exc.code, "(want 403)")

    print("== TOKENS (save these, then delete this output) ==")
    print("MUSE_FULL_TOKEN=" + full_token)
    print("CLAUDE_DEV_TOKEN=" + dev_token)


if __name__ == "__main__":
    main()
