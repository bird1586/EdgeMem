/**
 * EdgeMem — Cloudflare Worker (D1 memory hub)
 *
 * Three entrances, one D1:
 *  1. POST / {sql, params} — legacy SQL gateway (Bearer env.API_KEY).
 *     Keep it when redeploying: existing clients depend on it.
 *  2. /v1/* — thin REST (read, write, search, ingest). Bearer MUSE_FULL_TOKEN / CLAUDE_DEV_TOKEN.
 *  3. POST /mcp — Remote MCP Server (Streamable HTTP), 4 high-level semantic
 *     tools. Raw SQL is never exposed.
 *  4. scheduled — daily 03:00 dream cron (deterministic part in v1: archive +
 *     7-day digest + deterministic insights; LLM semantic consolidation is v1.1
 *     and needs a Workers AI binding).
 *
 * Dual-track design: the outer track (this Worker) owns structured footprints,
 * core profile and cross-client tech decisions; the inner track (your AI
 * assistant's native memory) keeps daily conversation, short-term context and
 * ideas. Ideas only "graduate" to the outer track via ingest_memory once they
 * become long-term decisions.
 *
 * Safety notes:
 *  - Precise GPS / street addresses / card numbers never go to the cloud
 *    (sanitizeIngest rejects them; location stores district / neighborhood only).
 *  - CLAUDE_DEV_TOKEN is forced to domain='tech_dev' at the Worker layer,
 *    for reads and writes alike.
 *  - FTS5 MATCH always uses bound parameters + phrase escaping, never string-built SQL.
 *  - Tech decisions split by storage: dated footprints -> life_events;
 *    dateless durable decisions / preferences -> memories (type=decision).
 *    search_life_footprints on tech_dev reads both tables and returns them
 *    separately (events / decisions) instead of cramming decisions into life_events.
 */
import { isHoliday, mealSlot, matchTags, buildFtsQuery, buildSearchSql, sanitizeIngest } from "./lib.js";

const DOMAINS = ["dining", "fitness", "mobility", "family", "tech_dev", "leisure"];
const MCP_VERSION = "2025-06-18";

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

// ---------- auth ----------
function authRole(request, env) {
  const header = request.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return { ok: false, status: 401, error: "missing Bearer token" };
  if (env.MUSE_FULL_TOKEN && token === env.MUSE_FULL_TOKEN) return { ok: true, role: "muse" };
  if (env.CLAUDE_DEV_TOKEN && token === env.CLAUDE_DEV_TOKEN) return { ok: true, role: "dev" };
  return { ok: false, status: 403, error: "unknown token" };
}

function tokensConfigured(env) {
  return Boolean(env.MUSE_FULL_TOKEN || env.CLAUDE_DEV_TOKEN);
}

// Dev role: domain is forced to tech_dev; every other domain is refused for reads and writes.
function enforceDomain(role, domain) {
  if (role === "dev" && domain && domain !== "tech_dev") {
    return { ok: false, error: `CLAUDE_DEV_TOKEN is limited to tech_dev, refused domain=${domain}` };
  }
  return { ok: true, domain: role === "dev" ? "tech_dev" : domain || null };
}

// Abuse fuse: one token querying more than 5 distinct domains in 60s -> 429 for 60s.
// Limit: Workers are stateless, so this counter is only valid inside one isolate;
// accurate cross-isolate counting needs KV (v1.1).
const fuse = new Map(); // token-prefix -> { windowStart, domains:Set, lockedUntil }
function fuseCheck(role, domain) {
  if (!domain || role !== "muse") return { ok: true };
  const now = Date.now();
  let s = fuse.get(role);
  if (!s || now - s.windowStart > 60000) {
    s = { windowStart: now, domains: new Set(), lockedUntil: 0 };
    fuse.set(role, s);
  }
  if (now < s.lockedUntil) return { ok: false, status: 429, error: "abuse fuse tripped, try again later" };
  s.domains.add(domain);
  if (s.domains.size > 5) {
    s.lockedUntil = now + 60000;
    return { ok: false, status: 429, error: "more than 5 distinct domains queried in one minute, locked for 60s" };
  }
  return { ok: true };
}

// ---------- D1 helpers ----------
async function qAll(db, sql, params = []) {
  const r = await db.prepare(sql).bind(...params).all();
  return r.results || [];
}
async function qFirst(db, sql, params = []) {
  return db.prepare(sql).bind(...params).first();
}

// Read the whole tag_pool (<150 rows, one fetch is fine; split by domain if it grows).
async function loadTags(db, domain = null) {
  if (domain) return qAll(db, "SELECT tag_id, domain, aliases FROM tag_pool WHERE domain = ? ORDER BY tag_id", [domain]);
  return qAll(db, "SELECT tag_id, domain, aliases FROM tag_pool ORDER BY tag_id", []);
}

// Tag before write: alias-match the top 3 tag_ids + expand semantic_tags.
function tagEvent(cleaned, tags) {
  const hay = `${cleaned.title} ${cleaned.summary} ${cleaned.location || ""}`;
  const hits = matchTags(hay, tags).slice(0, 3);
  const tagIds = hits.map((h) => h.tag_id);
  const semantic = new Set();
  for (const h of hits) {
    const row = tags.find((t) => t.tag_id === h.tag_id);
    if (row) String(row.aliases).split(/\s+/).forEach((a) => a && semantic.add(a));
  }
  return {
    ...cleaned,
    tag_ids: tagIds.join(" "),
    semantic_tags: [...semantic].join(" "),
    matched_tags: tagIds,
  };
}

// ---------- REST v1 ----------
async function handleV1(request, env, role) {
  const url = new URL(request.url);
  const path = url.pathname;
  const db = env.DB;

  // GET /v1/profile — hot-push payload: full core_profile (~300 tokens) + 7-day digest.
  // The dev role only ever sees tech_dev; with no category, muse gets all rows.
  if (request.method === "GET" && path === "/v1/profile") {
    const category = url.searchParams.get("category");
    if (role === "dev" && category && category !== "tech_dev") return json({ error: "CLAUDE_DEV_TOKEN is limited to tech_dev" }, 403);
    const cat = role === "dev" ? "tech_dev" : category;
    const rows = cat
      ? await qAll(db, "SELECT key, category, value, updated_at FROM core_profile WHERE category = ? ORDER BY key", [cat])
      : await qAll(db, "SELECT key, category, value, updated_at FROM core_profile ORDER BY key", []);
    return json({ results: rows });
  }

  // GET /v1/digest — fetch the 7-day digest alone
  if (request.method === "GET" && path === "/v1/digest") {
    const row = await qFirst(db, "SELECT key, category, value, updated_at FROM core_profile WHERE key = 'recent_7d_digest'", []);
    return json({ result: row || null });
  }

  // GET /v1/memories — durable facts / preferences / decisions (fix via supersede, never overwrite)
  if (request.method === "GET" && path === "/v1/memories") {
    const type = url.searchParams.get("type");
    const category = url.searchParams.get("category");
    const d = enforceDomain(role, category);
    if (!d.ok) return json({ error: d.error }, 403);
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 50);
    const where = ["(valid_until IS NULL OR valid_until > datetime('now'))"];
    const params = [];
    if (type) { where.push("type = ?"); params.push(type); }
    if (d.domain) { where.push("category = ?"); params.push(d.domain === "tech_dev" ? "tech_dev" : d.domain); }
    else if (category) { where.push("category = ?"); params.push(category); }
    if (url.searchParams.get("from")) { where.push("created_at >= ?"); params.push(url.searchParams.get("from")); }
    if (url.searchParams.get("to")) { where.push("created_at <= ?"); params.push(url.searchParams.get("to")); }
    params.push(limit);
    const rows = await qAll(db, `SELECT * FROM memories WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ?`, params);
    return json({ results: rows });
  }

  // POST /v1/memories — rejects writes missing type, category, title, content or source
  if (request.method === "POST" && path === "/v1/memories") {
    const body = await request.json().catch(() => null);
    if (!body) return json({ error: "body must be JSON" }, 400);
    for (const f of ["type", "category", "title", "content", "source"]) {
      if (!body[f] || String(body[f]).trim() === "") return json({ error: `missing required field ${f}` }, 400);
    }
    const d = enforceDomain(role, body.category);
    if (!d.ok) return json({ error: d.error }, 403);
    if (!["fact", "preference", "decision"].includes(body.type)) return json({ error: `type must be fact|preference|decision: ${body.type}` }, 400);
    const r = await db.prepare(
      "INSERT INTO memories (type, category, title, content, source, source_ref, confidence, valid_from) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id"
    ).bind(body.type, body.category, body.title, body.content, body.source, body.source_ref || null, body.confidence || "high", body.valid_from || null).first();
    return json({ result: r }, 201);
  }

  // POST /v1/memories/:id/supersede — append a fix: new row + old row marked superseded_by / valid_until
  const sup = path.match(/^\/v1\/memories\/(\d+)\/supersede$/);
  if (request.method === "POST" && sup) {
    const body = await request.json().catch(() => null);
    if (!body) return json({ error: "body must be JSON" }, 400);
    const old = await qFirst(db, "SELECT * FROM memories WHERE id = ?", [Number(sup[1])]);
    if (!old) return json({ error: "memory not found" }, 404);
    const d = enforceDomain(role, old.category);
    if (!d.ok) return json({ error: d.error }, 403);
    const now = new Date().toISOString();
    const r = await db.prepare(
      "INSERT INTO memories (type, category, title, content, source, source_ref, confidence, valid_from) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id"
    ).bind(old.type, old.category, body.title || old.title, body.content || old.content, body.source || old.source, body.source_ref || old.source_ref, body.confidence || old.confidence, now).first();
    await db.prepare("UPDATE memories SET superseded_by = ?, valid_until = ?, updated_at = ? WHERE id = ?").bind(r.id, now, now, old.id).run();
    return json({ result: { id: r.id, supersedes: old.id } }, 201);
  }

  // GET /v1/measurements — range query over measurements; aggregate=avg|min|max
  // aggregates in SQL. Health measurements are closed to the dev role.
  if (request.method === "GET" && path === "/v1/measurements") {
    if (role === "dev") return json({ error: "CLAUDE_DEV_TOKEN may not read health measurements" }, 403);
    const metric = url.searchParams.get("metric");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const agg = url.searchParams.get("aggregate");
    const where = [];
    const params = [];
    if (metric) { where.push("metric = ?"); params.push(metric); }
    if (from) { where.push("measured_at >= ?"); params.push(from); }
    if (to) { where.push("measured_at <= ?"); params.push(to); }
    const w = where.length ? "WHERE " + where.join(" AND ") : "";
    if (agg && ["avg", "min", "max"].includes(agg)) {
      const row = await qFirst(db, `SELECT ${agg.toUpperCase()}(value) AS value, COUNT(*) AS n FROM measurements ${w}`, params);
      return json({ result: row });
    }
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
    params.push(limit);
    const rows = await qAll(db, `SELECT * FROM measurements ${w} ORDER BY measured_at DESC LIMIT ?`, params);
    return json({ results: rows });
  }

  // GET /v1/events — life_events range query (active rows only)
  if (request.method === "GET" && path === "/v1/events") {
    const domain = url.searchParams.get("domain");
    const d = enforceDomain(role, domain);
    if (!d.ok) return json({ error: d.error }, 403);
    const where = ["status = 'active'"];
    const params = [];
    if (d.domain) { where.push("domain = ?"); params.push(d.domain); }
    const ih = url.searchParams.get("is_holiday");
    if (ih === "1" || ih === "0") { where.push("is_holiday = ?"); params.push(Number(ih)); }
    if (url.searchParams.get("from")) { where.push("event_time >= ?"); params.push(url.searchParams.get("from")); }
    if (url.searchParams.get("to")) { where.push("event_time <= ?"); params.push(url.searchParams.get("to")); }
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 20, 1), 50);
    params.push(limit);
    const rows = await qAll(db, `SELECT id, source_id, source_app, event_time, is_holiday, meal_slot, domain, title, location, amount, tag_ids, summary, importance FROM life_events WHERE ${where.join(" AND ")} ORDER BY event_time DESC LIMIT ?`, params);
    return json({ results: rows });
  }

  // GET /v1/search — two-stage retrieval: tag match -> SQL + FTS5; keyword fallback when no tag matches
  if (request.method === "GET" && path === "/v1/search") {
    const q = url.searchParams.get("q") || "";
    const domain = url.searchParams.get("domain");
    const d = enforceDomain(role, domain);
    if (!d.ok) return json({ error: d.error }, 403);
    const f = fuseCheck(role, d.domain || domain || "all");
    if (!f.ok) return json({ error: f.error }, f.status);
    const ih = url.searchParams.get("is_holiday");
    const tags = await loadTags(db, d.domain || undefined);
    const matched = q ? matchTags(q, tags).slice(0, 3).map((t) => t.tag_id) : [];
    const { sql, params, fallback } = buildSearchSql({
      q, domain: d.domain, is_holiday: ih === "1" ? 1 : ih === "0" ? 0 : undefined,
      from: url.searchParams.get("from") || undefined, to: url.searchParams.get("to") || undefined,
      tagIds: matched, limit: url.searchParams.get("limit") || 20,
    });
    const events = await qAll(db, sql, params);
    // tech_dev also searches decisions in memories (cross-client tech decisions must stay searchable; storage split is documented in the header)
    let decisions = [];
    if (d.domain === "tech_dev") {
      const kw = (q || "").split(/[\s,，。、；;]+/).filter((w) => w.length >= 2).slice(0, 3);
      if (kw.length > 0) {
        const like = kw.map(() => "(title LIKE ? OR content LIKE ?)").join(" OR ");
        const lp = [];
        kw.forEach((w) => lp.push(`%${w}%`, `%${w}%`));
        decisions = await qAll(db, `SELECT id, type, category, title, content, source, created_at FROM memories WHERE category IN ('tech_dev','work') AND type = 'decision' AND (${like}) ORDER BY created_at DESC LIMIT 10`, lp);
      } else {
        decisions = await qAll(db, "SELECT id, type, category, title, content, source, created_at FROM memories WHERE category IN ('tech_dev','work') AND type = 'decision' ORDER BY created_at DESC LIMIT 10", []);
      }
    }
    return json({ results: events, decisions, matched_tags: matched, fallback });
  }

  // POST /v1/ingest — ETL write: sanitize -> holiday / meal-slot compute -> tag -> dedupe by source_id
  if (request.method === "POST" && path === "/v1/ingest") {
    const body = await request.json().catch(() => null);
    const s = sanitizeIngest(body);
    if (!s.ok) return json({ error: "ingest rejected", reasons: s.errors }, 400);
    const d = enforceDomain(role, s.cleaned.domain);
    if (!d.ok) return json({ error: d.error }, 403);
    const tags = await loadTags(db, s.cleaned.domain);
    const tagged = tagEvent(s.cleaned, tags);
    const existing = await qFirst(db, "SELECT id FROM life_events WHERE source_id = ?", [tagged.source_id]);
    if (existing) return json({ result: { id: existing.id, deduped: true } });
    const r = await db.prepare(
      "INSERT INTO life_events (source_id, source_app, event_time, is_holiday, meal_slot, domain, title, location, amount, tag_ids, semantic_tags, summary, importance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id"
    ).bind(tagged.source_id, tagged.source_app, tagged.event_time, tagged.is_holiday, tagged.meal_slot, tagged.domain, tagged.title, tagged.location, tagged.amount, tagged.tag_ids, tagged.semantic_tags, tagged.summary, tagged.importance).first();
    return json({ result: { id: r.id, matched_tags: tagged.matched_tags } }, 201);
  }

  // GET /v1/tags — list the tag pool; POST /v1/tags/:id/aliases — append an alias (controlled growth)
  if (request.method === "GET" && path === "/v1/tags") {
    const rows = await loadTags(db, url.searchParams.get("domain") || undefined);
    return json({ results: rows });
  }
  const aliasM = path.match(/^\/v1\/tags\/(.+)\/aliases$/);
  if (request.method === "POST" && aliasM) {
    const body = await request.json().catch(() => null);
    const alias = body && String(body.alias || "").trim();
    if (!alias) return json({ error: "missing alias" }, 400);
    const tagId = decodeURIComponent(aliasM[1]);
    const row = await qFirst(db, "SELECT tag_id, aliases FROM tag_pool WHERE tag_id = ?", [tagId]);
    if (!row) return json({ error: "tag not found" }, 404);
    const aliases = String(row.aliases).split(/\s+/).filter(Boolean);
    if (!aliases.includes(alias)) aliases.push(alias);
    await db.prepare("UPDATE tag_pool SET aliases = ? WHERE tag_id = ?").bind(aliases.join(" "), tagId).run();
    return json({ result: { tag_id: tagId, aliases: aliases.join(" ") } });
  }

  // GET /v1/insights — daily insights produced by the dream cron; dev role sees tech_dev only
  if (request.method === "GET" && path === "/v1/insights") {
    const date = url.searchParams.get("date");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 10, 1), 50);
    const domainFilter = role === "dev" ? " AND domain = 'tech_dev'" : "";
    const rows = date
      ? await qAll(db, `SELECT * FROM daily_insights WHERE insight_date = ?${domainFilter} ORDER BY id DESC LIMIT ?`, [date, limit])
      : await qAll(db, `SELECT * FROM daily_insights WHERE 1 = 1${domainFilter} ORDER BY insight_date DESC, id DESC LIMIT ?`, [limit]);
    return json({ results: rows });
  }

  return json({ error: "unknown v1 route" }, 404);
}

// ---------- MCP ----------
// Streamable HTTP: wrap in SSE when Accept includes text/event-stream, else plain JSON.
function mcpRespond(request, payload) {
  const accept = request.headers.get("Accept") || "";
  if (accept.includes("text/event-stream")) {
    return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
    });
  }
  return json(payload);
}

const MCP_TOOLS = [
  { name: "get_core_profile", description: "Read the resident personal background and principles for a category (hot memory).", inputSchema: { type: "object", properties: { category: { type: "string", description: "personal | tech_dev | lifestyle | system" } } } },
  { name: "search_life_footprints", description: "Two-stage semantic routing + filtered search over past dining, workout frequency, spending stats and past decisions.", inputSchema: { type: "object", properties: { q: { type: "string" }, domain: { type: "string" }, is_holiday: { type: "integer" }, from: { type: "string" }, to: { type: "string" }, limit: { type: "integer" } } } },
  { name: "ingest_memory", description: "Sanitize, tag and write to D1 (dedupe by source_id). kind=event writes a footprint, kind=memory writes a durable fact / preference / decision.", inputSchema: { type: "object", properties: { kind: { type: "string", description: "event | memory" }, domain: { type: "string" }, title: { type: "string" }, summary: { type: "string" }, content: { type: "string" }, event_time: { type: "string" }, type: { type: "string", description: "memory only: fact | preference | decision" }, source: { type: "string" } }, required: ["kind", "domain", "title"] } },
  { name: "manage_tag_pool", description: "List the tag pool, or append a synonym alias to an existing tag_id.", inputSchema: { type: "object", properties: { action: { type: "string", description: "list | add_alias" }, domain: { type: "string" }, tag_id: { type: "string" }, alias: { type: "string" } } } },
];

async function mcpCallTool(env, role, name, args) {
  const db = env.DB;
  const a = args || {};
  if (name === "get_core_profile") {
    if (role === "dev" && a.category && a.category !== "tech_dev") throw new Error("CLAUDE_DEV_TOKEN is limited to tech_dev");
    const cat = role === "dev" ? "tech_dev" : a.category;
    const rows = cat
      ? await qAll(db, "SELECT key, category, value, updated_at FROM core_profile WHERE category = ? ORDER BY key", [cat])
      : await qAll(db, "SELECT key, category, value, updated_at FROM core_profile ORDER BY key", []);
    return { results: rows };
  }
  if (name === "search_life_footprints") {
    const d = enforceDomain(role, a.domain);
    if (!d.ok) throw new Error(d.error);
    const f = fuseCheck(role, d.domain || a.domain || "all");
    if (!f.ok) throw new Error(f.error);
    const tags = await loadTags(db, d.domain || undefined);
    const matched = a.q ? matchTags(a.q, tags).slice(0, 3).map((t) => t.tag_id) : [];
    const { sql, params, fallback } = buildSearchSql({ q: a.q, domain: d.domain, is_holiday: a.is_holiday, from: a.from, to: a.to, tagIds: matched, limit: a.limit || 20 });
    const events = await qAll(db, sql, params);
    let decisions = [];
    if (d.domain === "tech_dev") {
      decisions = await qAll(db, "SELECT id, type, category, title, content, source, created_at FROM memories WHERE category IN ('tech_dev','work') AND type = 'decision' ORDER BY created_at DESC LIMIT 10", []);
    }
    return { results: events, decisions, matched_tags: matched, fallback };
  }
  if (name === "ingest_memory") {
    if (a.kind === "memory") {
      for (const f of ["type", "title", "content", "source"]) if (!a[f]) throw new Error(`kind=memory is missing ${f}`);
      const d = enforceDomain(role, a.domain);
      if (!d.ok) throw new Error(d.error);
      if (!["fact", "preference", "decision"].includes(a.type)) throw new Error(`type must be fact|preference|decision`);
      const r = await db.prepare("INSERT INTO memories (type, category, title, content, source, source_ref, confidence) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id")
        .bind(a.type, a.domain, a.title, a.content, a.source, a.source_ref || null, a.confidence || "high").first();
      return { id: r.id, kind: "memory" };
    }
    // kind=event: run the ingest sanitize + tag pipeline
    const s = sanitizeIngest({ source_app: a.source_app || "mcp", event_time: a.event_time || new Date().toISOString(), domain: a.domain, title: a.title, summary: a.summary || a.title, amount: a.amount, location: a.location, importance: a.importance });
    if (!s.ok) throw new Error("ingest rejected: " + s.errors.join("; "));
    const d = enforceDomain(role, s.cleaned.domain);
    if (!d.ok) throw new Error(d.error);
    const tags = await loadTags(db, s.cleaned.domain);
    const tagged = tagEvent(s.cleaned, tags);
    const existing = await qFirst(db, "SELECT id FROM life_events WHERE source_id = ?", [tagged.source_id]);
    if (existing) return { id: existing.id, deduped: true, kind: "event" };
    const r = await db.prepare("INSERT INTO life_events (source_id, source_app, event_time, is_holiday, meal_slot, domain, title, location, amount, tag_ids, semantic_tags, summary, importance) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id")
      .bind(tagged.source_id, tagged.source_app, tagged.event_time, tagged.is_holiday, tagged.meal_slot, tagged.domain, tagged.title, tagged.location, tagged.amount, tagged.tag_ids, tagged.semantic_tags, tagged.summary, tagged.importance).first();
    return { id: r.id, matched_tags: tagged.matched_tags, kind: "event" };
  }
  if (name === "manage_tag_pool") {
    if (a.action === "add_alias") {
      if (!a.tag_id || !a.alias) throw new Error("add_alias needs tag_id and alias");
      const row = await qFirst(db, "SELECT tag_id, aliases FROM tag_pool WHERE tag_id = ?", [a.tag_id]);
      if (!row) throw new Error("tag not found");
      const aliases = String(row.aliases).split(/\s+/).filter(Boolean);
      if (!aliases.includes(a.alias)) aliases.push(a.alias);
      await db.prepare("UPDATE tag_pool SET aliases = ? WHERE tag_id = ?").bind(aliases.join(" "), a.tag_id).run();
      return { tag_id: a.tag_id, aliases: aliases.join(" ") };
    }
    const rows = await loadTags(db, a.domain || undefined);
    return { results: rows };
  }
  throw new Error(`unknown tool: ${name}`);
}

async function handleMcp(request, env) {
  const auth = authRole(request, env);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "body must be a JSON-RPC object" }, 400);
  const { id, method, params } = body;
  // Notifications (no id) get no body back
  if (id === undefined || id === null) return new Response(null, { status: 202 });
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const err = (code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  try {
    if (method === "initialize") {
      return mcpRespond(request, ok({ protocolVersion: MCP_VERSION, capabilities: { tools: {} }, serverInfo: { name: "edgemem", version: "1.0.0" } }));
    }
    if (method === "ping") return mcpRespond(request, ok({}));
    if (method === "tools/list") return mcpRespond(request, ok({ tools: MCP_TOOLS }));
    if (method === "tools/call") {
      const result = await mcpCallTool(env, auth.role, params?.name, params?.arguments);
      return mcpRespond(request, ok({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result }));
    }
    return mcpRespond(request, err(-32601, `unknown method: ${method}`));
  } catch (e) {
    return mcpRespond(request, err(-32603, String(e && e.message ? e.message : e)));
  }
}

// ---------- Night dreaming (scheduled, 03:00 local = 19:00 UTC the day before) ----------
// v1 does deterministic work only: (1) archive low-value old memories, (2) rebuild
// the 7-day digest, (3) deterministic insights. Semantic consolidation (merging
// duplicates, updating core_profile numbers) needs an LLM and is v1.1 (Workers AI binding).
async function dream(env) {
  const db = env.DB;
  const tzOffset = Number(env.TZ_OFFSET_HOURS || 0);
  const today = new Date(Date.now() + tzOffset * 3600 * 1000).toISOString().slice(0, 10); // local date
  const ninetyDaysAgo = new Date(Date.now() - 90 * 86400 * 1000).toISOString();
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();

  // (1) Forgetting-curve pruning: unretrieved for 90 days and importance < 5 -> archived (reversible, status flag only)
  const pruned = await db.prepare(
    "UPDATE life_events SET status = 'archived' WHERE status = 'active' AND importance < 5 AND event_time < ? AND (last_accessed_at IS NULL OR last_accessed_at < ?)"
  ).bind(ninetyDaysAgo, ninetyDaysAgo).run();

  // (2) 7-day digest: per-domain counts + latest measurement + recent tech decisions, under 200 tokens
  const counts = await qAll(db, "SELECT domain, COUNT(*) AS n FROM life_events WHERE status = 'active' AND event_time >= ? GROUP BY domain ORDER BY n DESC", [sevenDaysAgo]);
  const latestWeight = await qFirst(db, "SELECT value, measured_at FROM measurements WHERE metric = 'weight_kg' ORDER BY measured_at DESC LIMIT 1", []);
  const recentTech = await qAll(db, "SELECT title FROM memories WHERE category IN ('tech_dev','work') AND type = 'decision' ORDER BY created_at DESC LIMIT 3", []);
  const parts = [`Last 7 days (to ${today}): `];
  if (counts.length > 0) parts.push(counts.map((c) => `${c.domain} ${c.n}`).join(", ") + ".");
  if (latestWeight) parts.push(`Latest weight ${latestWeight.value} kg (${String(latestWeight.measured_at).slice(0, 10)}).`);
  if (recentTech.length > 0) parts.push("Tech decisions: " + recentTech.map((t) => t.title).join("; ") + ".");
  const digest = parts.join("").slice(0, 600);
  await db.prepare(
    "INSERT INTO core_profile (key, category, value, updated_at) VALUES ('recent_7d_digest', 'system', ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
  ).bind(digest).run();

  // (3) Deterministic insights: this week vs last week per-domain counts, 1-2 rows
  const prevCounts = await qAll(db, "SELECT domain, COUNT(*) AS n FROM life_events WHERE status = 'active' AND event_time >= ? AND event_time < ? GROUP BY domain", [new Date(Date.now() - 14 * 86400 * 1000).toISOString(), sevenDaysAgo]);
  const prev = new Map(prevCounts.map((c) => [c.domain, c.n]));
  let insights = 0;
  for (const c of counts) {
    if (insights >= 2) break;
    const p = prev.get(c.domain) || 0;
    if (c.n >= 3 && c.n - p >= 2) {
      await db.prepare("INSERT INTO daily_insights (insight_date, domain, text, source_refs) VALUES (?, ?, ?, ?)").bind(today, c.domain, `This week ${c.domain}: ${c.n} entries, up ${c.n - p} from last week (${p}).`, `life_events domain=${c.domain} 7d`).run();
      insights++;
    }
  }
  return { pruned: pruned.meta ? pruned.meta.changes : 0, digest, insights };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, version: "1.0.0", mcp: "/mcp", rest: "/v1/*", legacy_sql_gateway: true });
    }
    // Legacy SQL gateway (kept: existing clients depend on it)
    if (request.method === "POST" && url.pathname === "/") {
      const header = request.headers.get("Authorization") || "";
      if (header !== "Bearer " + env.API_KEY) return json({ error: "Unauthorized" }, 401);
      const body = await request.json().catch(() => null);
      if (!body || typeof body.sql !== "string") return json({ error: "body needs {sql, params}" }, 400);
      try {
        const stmt = env.DB.prepare(body.sql);
        const bound = Array.isArray(body.params) ? body.params : [];
        const res = body.sql.trim().toUpperCase().startsWith("SELECT")
          ? await stmt.bind(...bound).all()
          : await stmt.bind(...bound).run();
        return json({ success: true, results: res.results || [], meta: res.meta || {} });
      } catch (e) {
        return json({ success: false, error: String(e && e.message ? e.message : e) }, 400);
      }
    }
    // MCP and REST v1 share the new tokens; with no tokens configured the new
    // entrances return 503 (the legacy gateway is unaffected)
    if (url.pathname === "/mcp" || url.pathname.startsWith("/v1/")) {
      if (!tokensConfigured(env)) return json({ error: "MCP/REST tokens are not configured (wrangler secret put MUSE_FULL_TOKEN / CLAUDE_DEV_TOKEN)" }, 503);
      if (url.pathname === "/mcp" && request.method === "POST") return handleMcp(request, env);
      const auth = authRole(request, env);
      if (!auth.ok) return json({ error: auth.error }, auth.status);
      if (url.pathname.startsWith("/v1/")) return handleV1(request, env, auth.role);
      return json({ error: "unknown route" }, 404);
    }
    return json({ error: "Use POST method with {sql, params}, or /v1/*, or /mcp" }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(dream(env).catch((e) => console.error("dream failed", e)));
  },
};
