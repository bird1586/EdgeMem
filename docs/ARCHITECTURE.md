# Architecture

## Tables (D1 / SQLite)

| Table | Purpose |
| --- | --- |
| `core_profile` | Hot memory. Durable facts, roles, principles. Pushed every session (~300 tokens). Fixed by supersede, never overwritten. |
| `tag_pool` | Controlled skeleton: 60 tags in 6 fixed domains. Humans define tag_ids; the AI only appends aliases. |
| `life_events` | Footprints: Timeline stays + spending, with `is_holiday`, `meal_slot`, `tag_ids`, `importance`. |
| `life_events_fts` | FTS5 (unicode61) index over `life_events`, kept in sync by insert/update/delete triggers. |
| `memories` | Durable facts / preferences / decisions with no date. Tech decisions live here as `type=decision`. |
| `measurements` | Time-series numbers (weight, sleep, ...), with SQL aggregation. |
| `daily_insights` | Dream output: one row per date + domain. |

## Domains

`dining`, `fitness`, `mobility`, `family`, `tech_dev`, `leisure`. Fixed by
design — the Worker rejects any other domain on write. This is what makes
structured questions answerable: a domain is a SQL filter, not a guess.

## Retrieval: two stages, no embeddings

1. The calling model parses the question and the Worker matches it against
   `tag_pool` aliases (`matchTags`, deterministic scoring).
2. Matched tags become an FTS5 phrase query, combined with SQL filters
   (domain, date range, `is_holiday`, `meal_slot`). No tag match -> the raw
   keywords run an FTS5 fuzzy match instead (`fallback=true`).

## Entrances

| Entrance | Auth | Purpose |
| --- | --- | --- |
| `POST / {sql, params}` | `API_KEY` | Legacy SQL gateway (kept for existing clients). |
| `/v1/*` | `MUSE_FULL_TOKEN` / `CLAUDE_DEV_TOKEN` | Thin REST: profile, digest, memories, measurements, events, search, ingest, tags, insights. |
| `POST /mcp` | same tokens | Remote MCP (Streamable HTTP): 4 semantic tools, no raw SQL. |
| `scheduled` | cron | Night dreaming: prune + digest + insights. |

## Token roles

- `MUSE_FULL_TOKEN`: everything, all domains. For your own assistant.
- `CLAUDE_DEV_TOKEN`: forced to `tech_dev` inside the Worker (reads and
  writes), measurements blocked with 403. For coding agents.

## Dream cron (03:00 local)

1. **Prune:** memories 90 days unretrieved with `importance < 5` become
   `archived` (reversible status flag).
2. **Digest:** rebuild the 7-day summary (per-domain counts, latest
   measurement, recent tech decisions).
3. **Insights:** this week vs last week per-domain counts, 1–2 rows.

Semantic consolidation (merging duplicates, updating profile numbers) needs
an LLM and is v1.1 — it needs a Workers AI binding, which v1 does not have.

## Cost

One Worker + one D1 database, both inside the Cloudflare free tier at personal
scale. No embedding API, no vector store, no always-on server, no cold start
beyond the first request after idle (Workers start in milliseconds).
