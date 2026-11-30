# Contributing to EdgeMem

## Ground rules

- **No vector DB, no embedding model.** That is the point of the project.
  A PR that adds one needs a very good reason.
- **Tags are controlled.** Humans define `tag_id`s in `seed.sql`. The AI may
  only append aliases through `manage_tag_pool`. Never let a model invent new
  tag_ids.
- **Privacy is code, not docs.** Any new ingest path must reject precise GPS,
  street addresses and card numbers the same way `sanitizeIngest` does.
- **Deterministic first.** Retrieval logic must be unit-testable with
  `npm test` and must not need a network call.

## Good first issues

- Adapter: Apple Shortcuts template for expense ingestion
- Adapter: Obsidian / Notion Markdown sync script
- Feature: Cloudflare Pages UI to inspect and edit the tag pool
- Docs: a holidays example for your country (`holidays.example.json` format)
- Importer: Apple Health export (XML) -> measurements

## Workflow

1. Fork, branch, `npm test` (12 tests, no network).
2. Keep the Worker dependency-free: `index.js` + `lib.js` only, no npm deps.
3. If you change the schema, update `schema.sql` and the version note in
   `docs/ARCHITECTURE.md`.
4. Open a PR with a before/after example of one real query.
