// EdgeMem — pure helpers (no Worker APIs, unit-testable with node --test)
//
// Holidays are configurable: fill HOLIDAY_RANGES with your country's public
// holidays as [start, end] date ranges (inclusive). Weekends are always
// holidays. See holidays.example.json for a filled-in example (Taiwan 2026).
// Default is weekends only, which already covers most "weekend" queries.
export const HOLIDAY_RANGES = [
  // ["2026-01-01", "2026-01-01"],
  // ["2026-12-25", "2026-12-27"],
];

export function buildHolidaySet(ranges) {
  const out = new Set();
  for (const [s, e] of ranges) {
    const d = new Date(s + "T00:00:00Z");
    const end = new Date(e + "T00:00:00Z");
    while (d <= end) {
      out.add(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
  }
  return out;
}

const HOLIDAYS = buildHolidaySet(HOLIDAY_RANGES);

// iso: 'YYYY-MM-DD' or an ISO8601 timestamp. Assumes the recorded date is
// local time; takes the first 10 chars. Holiday = weekend or a configured
// public-holiday date. Pass a custom set to test with other calendars.
export function isHoliday(iso, holidays = HOLIDAYS) {
  const date = String(iso).slice(0, 10);
  if (holidays.has(date)) return true;
  const d = new Date(date + "T00:00:00Z");
  const dow = d.getUTCDay();
  return dow === 0 || dow === 6;
}

// Meal slot from the local hour: 05-10 breakfast, 11-14 lunch, 17-21 dinner.
export function mealSlot(iso) {
  const m = String(iso).match(/T(\d{2}):/);
  const h = m ? Number(m[1]) : 12;
  if (h >= 5 && h < 11) return "breakfast";
  if (h >= 11 && h < 15) return "lunch";
  if (h >= 17 && h < 22) return "dinner";
  return "other";
}

// ---- Tag matching (deterministic, no LLM; the calling model parses semantics,
// the Worker only matches aliases) ----
// query: natural language; rows: tag_pool rows {tag_id, aliases}. Returns tag_ids by score.
export function matchTags(query, rows) {
  const q = String(query || "");
  const scored = [];
  for (const row of rows) {
    const aliases = String(row.aliases || "").split(/\s+/).filter(Boolean);
    let score = 0;
    for (const a of aliases) {
      if (!a) continue;
      if (q.includes(a)) score += 3; // query contains the full alias
      if (a.length >= 2 && q.includes(a.slice(0, 2))) score += 1; // first-two-chars hit (common for CJK)
    }
    // keyword inside the tag_id itself (e.g. 'food:日式料理' -> '日式料理')
    const tagWord = String(row.tag_id).split(":")[1] || "";
    if (tagWord && q.includes(tagWord)) score += 4;
    if (score > 0) scored.push({ tag_id: row.tag_id, domain: row.domain, score });
  }
  scored.sort((x, y) => y.score - x.score || String(x.tag_id).localeCompare(String(y.tag_id)));
  return scored;
}

// ---- FTS5 safety ----
// In FTS5 MATCH syntax, quotes, parens, * and ^ are operators; wrap every
// keyword as a "..." phrase and double any inner quotes.
export function ftsPhrase(word) {
  return '"' + String(word).replace(/"/g, '""') + '"';
}

export function buildFtsQuery(keywords) {
  const words = String(keywords || "")
    .split(/[\s,，。、；;]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0)
    .slice(0, 8);
  if (words.length === 0) return null;
  return words.map(ftsPhrase).join(" OR ");
}

// ---- Two-stage retrieval SQL ----
// Stage 1: tag_ids from matchTags. Stage 2: SQL structural filters + FTS5.
// When no tag matches, fallback=true and the raw keywords run an FTS5 fuzzy match.
export function buildSearchSql({ q, domain, is_holiday, from, to, tagIds, limit = 20 }) {
  const where = ["status = 'active'"];
  const params = [];
  if (domain) {
    where.push("domain = ?");
    params.push(domain);
  }
  if (is_holiday === 1 || is_holiday === 0) {
    where.push("is_holiday = ?");
    params.push(is_holiday);
  }
  if (from) {
    where.push("event_time >= ?");
    params.push(from);
  }
  if (to) {
    where.push("event_time <= ?");
    params.push(to);
  }
  let fts = null;
  let fallback = false;
  if (tagIds && tagIds.length > 0) {
    fts = tagIds.map(ftsPhrase).join(" OR ");
  } else if (q) {
    fts = buildFtsQuery(q);
    fallback = true;
  }
  if (fts) {
    where.push("id IN (SELECT rowid FROM life_events_fts WHERE life_events_fts MATCH ?)");
    params.push(fts);
  }
  const lim = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const sql =
    "SELECT id, source_id, source_app, event_time, is_holiday, meal_slot, domain, " +
    "title, location, amount, tag_ids, summary, importance " +
    "FROM life_events WHERE " + where.join(" AND ") +
    " ORDER BY event_time DESC LIMIT ?";
  params.push(lim);
  return { sql, params, fallback };
}

// ---- Ingest sanitizing and de-identification ----
// Rejects precise GPS/coordinates, card numbers and carrier barcodes, and
// missing required fields. Returns {ok, errors, cleaned}.
const FORBIDDEN_KEYS = ["latitude", "longitude", "lat", "lng", "gps", "coords", "coordinates", "card_number", "card_no", "carrier_barcode", "barcode"];
const CARD_RE = /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/;

export function sanitizeIngest(body) {
  const errors = [];
  if (!body || typeof body !== "object") return { ok: false, errors: ["body must be an object"], cleaned: null };
  for (const k of Object.keys(body)) {
    if (FORBIDDEN_KEYS.includes(k.toLowerCase())) errors.push(`rejected field ${k} (precise location / card numbers never go to the cloud)`);
  }
  for (const v of Object.values(body)) {
    if (typeof v === "string" && CARD_RE.test(v)) errors.push("content looks like a card number, rejected");
  }
  for (const f of ["source_app", "event_time", "domain", "title", "summary"]) {
    if (!body[f] || String(body[f]).trim() === "") errors.push(`missing required field ${f}`);
  }
  if (body.domain && !["dining", "fitness", "mobility", "family", "tech_dev", "leisure"].includes(body.domain)) {
    errors.push(`domain not in the six fixed categories: ${body.domain}`);
  }
  if (errors.length > 0) return { ok: false, errors, cleaned: null };
  const cleaned = {
    source_id: body.source_id || `ingest_${Date.now()}`,
    source_app: String(body.source_app),
    event_time: String(body.event_time),
    is_holiday: body.is_holiday !== undefined ? (body.is_holiday ? 1 : 0) : (isHoliday(body.event_time) ? 1 : 0),
    meal_slot: body.meal_slot || mealSlot(body.event_time),
    domain: String(body.domain),
    title: String(body.title).slice(0, 200),
    location: body.location ? String(body.location).slice(0, 100) : null, // district / neighborhood only, never a street address
    amount: body.amount === undefined || body.amount === null ? null : Number(body.amount),
    tag_ids: body.tag_ids || "",
    semantic_tags: body.semantic_tags || "",
    summary: String(body.summary).slice(0, 1000),
    importance: Math.min(Math.max(Number(body.importance) || 5, 1), 10),
  };
  return { ok: true, errors: [], cleaned };
}
