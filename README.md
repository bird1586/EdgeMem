![EdgeMem](docs/social-preview-wide.png)

# EdgeMem

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/bird1586/EdgeMem)
[![Tests](https://github.com/bird1586/EdgeMem/actions/workflows/test.yml/badge.svg)](https://github.com/bird1586/EdgeMem/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-orange)](https://workers.cloudflare.com/)
[![MCP](https://img.shields.io/badge/MCP-Remote%20Server-blue)](https://modelcontextprotocol.io/)

**Serverless, $0/mo personal memory hub for MCP — controlled tag routing + SQLite FTS5 on Cloudflare D1.**

> No vector DB. No embedding model. No monthly bill. No cold start.
> Your AI assistant remembers what matters, answers with receipts, and forgets on a schedule.

EdgeMem is the memory layer for a personal digital twin. It runs on one Cloudflare
Worker + one D1 database, inside the Cloudflare free tier, and exposes your
life footprint to any MCP client (Claude Code, Claude Desktop, your own agent)
through 4 semantic tools. It never exposes raw SQL, never stores precise GPS
or card numbers, and keeps a dev token that can only see your tech decisions.

---

## Why not a vector DB?

Vector search is great at "something like this". It is bad at the questions you
actually ask your memory:

- "What Japanese restaurants did I eat at on holidays last month?"
- "How many times did I work out this week vs last week?"
- "What did I decide about the CAD core refactor?"

Those are **structured** questions: a date range, a holiday flag, a tag, a count.
EdgeMem answers them with a tag router + SQL + SQLite FTS5 — deterministic,
auditable, and free of embedding drift. Semantics live where they belong: in the
calling model, which parses your question into tags and filters before the query
ever runs.

## Two-stage retrieval

```mermaid
flowchart LR
    Q["How many times did I eat Japanese food on holidays?"] --> M["Calling model parses intent"]
    M --> T["1. matchTags: japanese -> food:japanese"]
    T --> S["2. SQL + FTS5: domain=dining AND is_holiday=1 AND tag MATCH"]
    S --> A["Rows with receipts: title, date, amount, location"]
    A --> R["Answer: 3 times, $86 total"]
```

1. **Tag routing (deterministic).** A controlled pool of 60 tags across 6 fixed
   domains (`dining`, `fitness`, `mobility`, `family`, `tech_dev`, `leisure`).
   Humans define the tag skeleton; the AI only appends aliases. Tags never
   drift into a thousand near-duplicates.
2. **Structured + FTS5 query.** The matched tags become an FTS5 phrase query,
   combined with SQL filters for domain, date range, holiday flag and meal slot.

## Hot memory, cold memory, dreaming

```mermaid
flowchart TB
    subgraph Hot["Hot memory — pushed every session (~300 tokens)"]
        CP[core_profile: durable facts, roles, principles]
        DG[recent_7d_digest: last 7 days at a glance]
    end
    subgraph Cold["Cold memory — pulled on demand"]
        LE[(life_events + FTS5)]
        MM[(memories: facts, preferences, decisions)]
        MS[(measurements: weight, sleep, ...)]
    end
    subgraph Dream["Night dreaming — 03:00 cron"]
        PR[prune: 90 days unretrieved + low importance -> archived]
        RB[rebuild the 7-day digest]
        IN[deterministic insights: this week vs last week]
    end
    CP --> Client[MCP client]
    DG --> Client
    Client --> LE
    Client --> MM
    Dream --> DG
    Dream --> IN
```

- **Hot memory** is pushed at the start of every session: your core profile and
  a 7-day digest. The model always knows who you are and what just happened.
- **Cold memory** is pulled on demand through `search_life_footprints`, so a
  session only pays tokens for what it actually asks about.
- **Dreaming** runs nightly: it archives what you never retrieve, rebuilds the
  digest, and writes week-over-week insights. Semantic consolidation (merging
  duplicates, updating profile numbers) is planned for v1.1 with Workers AI.

## Quickstart — 5 minutes

**Option A: one click.** Hit the Deploy to Cloudflare button above, create a
D1 database when prompted, and set two secrets (`MUSE_FULL_TOKEN`,
`CLAUDE_DEV_TOKEN` — any random strings, e.g. `openssl rand -hex 16`).

**Option B: wrangler.**

```bash
git clone https://github.com/bird1586/EdgeMem.git && cd EdgeMem
wrangler d1 create edgemem-db
# put the returned database_id into wrangler.toml
wrangler d1 execute edgemem-db --file=schema.sql
wrangler d1 execute edgemem-db --file=seed.sql
wrangler secret put MUSE_FULL_TOKEN
wrangler secret put CLAUDE_DEV_TOKEN
wrangler deploy
```

**Option C: no wrangler.** `python3 deploy.py --account-id <id> --db-id <uuid>`
does the same thing through the Cloudflare API and verifies the deploy
(health check, MCP handshake, ingest → search round trip, dev-token isolation).

Then connect your client:

```bash
# Claude Code (dev token: tech decisions only, measurements blocked)
claude mcp add --transport http edgemem https://edgemem.<you>.workers.dev/mcp \
  --header "Authorization: Bearer <CLAUDE_DEV_TOKEN>"

# Claude Desktop / any MCP client (full token)
# server url: https://edgemem.<you>.workers.dev/mcp
# header: Authorization: Bearer <MUSE_FULL_TOKEN>
```

## MCP tools

| Tool | What it does |
| --- | --- |
| `get_core_profile` | Hot memory: durable facts and principles for a category |
| `search_life_footprints` | Two-stage search over events, measurements and tech decisions |
| `ingest_memory` | Sanitize, tag and write a footprint (`kind=event`) or a durable fact / decision (`kind=memory`) |
| `manage_tag_pool` | List the tag pool, or append a synonym alias to an existing tag |

A thin REST API (`/v1/*`) sits beside MCP for scripts and ETL jobs. Raw SQL
is never exposed to any client.

## Token isolation

| | `MUSE_FULL_TOKEN` | `CLAUDE_DEV_TOKEN` |
| --- | --- | --- |
| Profile / events / insights | all domains | `tech_dev` only |
| Health measurements | yes | **blocked (403)** |
| Write | all domains | `tech_dev` only |

The dev token is forced to `tech_dev` inside the Worker, for reads and writes
alike. The full token is for your own assistant; the dev token is for coding
agents that should never see your health data or your weekend.

## Import your life

```bash
# Google Takeout Timeline -> stays (coordinates rounded to ~1 km, precise GPS never sent)
python3 importers/timeline_import.py takeout.json --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN

# Any spending CSV (date,title,amount,category,location,summary)
python3 importers/csv_import.py spending.csv --worker-url https://edgemem.<you>.workers.dev --token $MUSE_FULL_TOKEN
```

Both importers support `--dry-run`. See [importers/README.md](importers/README.md).

## Privacy rules (enforced in code, not in docs)

- Precise GPS, street addresses and card numbers are **rejected at ingest**.
  `location` stores district / neighborhood only.
- Six fixed domains. A write outside them is refused.
- FTS5 queries use bound parameters and phrase escaping — no string-built SQL.
- Old memories are archived, never hard-deleted, and the archive is reversible.
- One abuse fuse: a token querying 5+ distinct domains in 60 seconds is
  locked out for 60 seconds.

## How it compares

| | EdgeMem | Mem0 | Zep |
| --- | --- | --- | --- |
| Recall core | Controlled tags + SQL + FTS5 | Vector embeddings | Temporal knowledge graph |
| Structured questions (counts, date ranges, holiday filters) | Native SQL | Approximate | Graph queries |
| Infra cost (self-hosted) | $0 on the Cloudflare free tier | Vector store + embedding model | Graph store + embedding model |
| Cold start | None (Workers) | Depends on deployment | Depends on deployment |
| Privacy boundary | Token-level domain isolation built in | App-level | App-level |
| Best for | Personal memory with receipts | Semantic "something like this" recall | Long conversational memory |

Numbers for other projects change; check their pricing pages. EdgeMem's bet is
simple: most personal-memory questions are structured, and structured questions
deserve a database, not an embedding.

## Customize

- **Tags:** edit `seed.sql`, or grow aliases at runtime with `manage_tag_pool`.
  Never let the model invent new tag_ids — that is how pools rot.
- **Holidays:** fill `HOLIDAY_RANGES` in `lib.js` (see `holidays.example.json`).
  Weekends are always holidays.
- **Timezone:** set `TZ_OFFSET_HOURS` (default `8` in `wrangler.toml`).
- **Dream time:** change the cron in `wrangler.toml` or `deploy.py --cron`.

## Contributing

PRs welcome. Start with the issues labeled `good first issue`:

- Adapter: Apple Shortcuts template for expense ingestion
- Adapter: Obsidian / Notion Markdown sync script
- Feature: Cloudflare Pages UI to inspect and edit the tag pool

See [CONTRIBUTING.md](CONTRIBUTING.md). Tests: `npm test` (12 unit tests, no
network needed).

## License

MIT. See [LICENSE](LICENSE).

---

中文說明：[README.zh-TW.md](README.zh-TW.md)
