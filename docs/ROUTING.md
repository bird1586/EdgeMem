# Routing rules for the calling model

Paste these into your assistant's instructions once the MCP server is mounted.
They tell the model when to call EdgeMem and which tool to use.

## 1. Hot memory first

- At the start of every session, call `get_core_profile` (no category = all
  rows) and treat the result as standing context. Do not re-ask for facts that
  are already in the profile.
- If the user asks about the last 7 days, read the `recent_7d_digest` row
  before searching events.

## 2. Search before answering memory questions

- Any question about the past ("what / when / how many / how often") goes
  through `search_life_footprints` first. Never answer from training data or
  from a guess.
- Pass `domain` when the question names one (food -> `dining`, workouts ->
  `fitness`, trips -> `mobility` or `leisure`). Pass `is_holiday: 1` when the
  question says "holiday" / "weekend".
- Quote the returned rows: title, date, amount. An answer without a receipt
  is a guess.

## 3. Tech decisions are searchable, not hidden

- `search_life_footprints` with `domain=tech_dev` returns both dated events
  and dateless decisions (stored in `memories`, `type=decision`). Read both
  sections before saying "we never decided that".

## 4. Write through ingest, never raw

- New facts go through `ingest_memory`. `kind=event` for dated footprints,
  `kind=memory` for durable facts / preferences / decisions.
- Never invent a `tag_id`. Use `manage_tag_pool` to check the pool first; if
  no tag fits, write without tags and let the pool grow by alias, not by
  invention.
- Fix a wrong memory with a new row (supersede), never by editing the old one
  in place.

## 5. Respect the token boundary

- On the dev token, only `tech_dev` exists. Do not ask it about health,
  dining or family, and do not try to work around the 403 — it is the feature.
