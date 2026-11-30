-- EdgeMem schema v1
-- Run once against your D1 database, e.g.:
--   wrangler d1 execute <database-name> --file=schema.sql
-- or apply the statements one by one through the Worker SQL gateway.

-- 1. 核心狀態表：高保真、低頻變動的絕對事實（對話開場常駐注入，約 300 tokens）
CREATE TABLE IF NOT EXISTS core_profile (
    key TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 2. 受控標籤池：人定骨架 + AI 維護別名，防止長期標籤發散
CREATE TABLE IF NOT EXISTS tag_pool (
    tag_id TEXT PRIMARY KEY,
    domain TEXT NOT NULL,
    aliases TEXT NOT NULL,
    description TEXT,
    usage_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

-- 3. 複合生活足跡表：Timeline 停留點與消費紀錄合併後的事實
--    同時取代草稿的 events 索引表：source_id + source_app 就是回指正本的鍵。
CREATE TABLE IF NOT EXISTS life_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_id TEXT UNIQUE NOT NULL,
    source_app TEXT NOT NULL,
    event_time TEXT NOT NULL,
    is_holiday INTEGER NOT NULL DEFAULT 0,
    meal_slot TEXT,
    domain TEXT NOT NULL,
    title TEXT NOT NULL,
    location TEXT,
    amount REAL,
    tag_ids TEXT NOT NULL,
    semantic_tags TEXT NOT NULL,
    summary TEXT NOT NULL,
    importance INTEGER DEFAULT 5,
    last_accessed_at TEXT,
    status TEXT DEFAULT 'active'
);

CREATE INDEX IF NOT EXISTS idx_events_filter ON life_events(status, is_holiday, domain, event_time DESC);

-- 4. FTS5 全文檢索虛擬表與自動同步觸發器（content=外部表，須三個觸發器齊全）
CREATE VIRTUAL TABLE IF NOT EXISTS life_events_fts USING fts5(
    title,
    location,
    tag_ids,
    semantic_tags,
    summary,
    content='life_events',
    content_rowid='id',
    tokenize='unicode61'
);

CREATE TRIGGER IF NOT EXISTS life_events_ai AFTER INSERT ON life_events BEGIN
    INSERT INTO life_events_fts(rowid, title, location, tag_ids, semantic_tags, summary)
    VALUES (new.id, new.title, new.location, new.tag_ids, new.semantic_tags, new.summary);
END;

CREATE TRIGGER IF NOT EXISTS life_events_au AFTER UPDATE OF title, location, tag_ids, semantic_tags, summary ON life_events BEGIN
    INSERT INTO life_events_fts(life_events_fts, rowid, title, location, tag_ids, semantic_tags, summary)
    VALUES ('delete', old.id, old.title, old.location, old.tag_ids, old.semantic_tags, old.summary);
    INSERT INTO life_events_fts(rowid, title, location, tag_ids, semantic_tags, summary)
    VALUES (new.id, new.title, new.location, new.tag_ids, new.semantic_tags, new.summary);
END;

-- mem_mcp 原稿缺這支：沒有 delete 觸發器，刪除 life_events 後 FTS 會留殘影。
CREATE TRIGGER IF NOT EXISTS life_events_ad AFTER DELETE ON life_events BEGIN
    INSERT INTO life_events_fts(life_events_fts, rowid, title, location, tag_ids, semantic_tags, summary)
    VALUES ('delete', old.id, old.title, old.location, old.tag_ids, old.semantic_tags, old.summary);
END;

-- 5. 通用記憶：事實、偏好、決定（草稿的 memories；mem_mcp 沒有，補回來）
--    與 life_events 的分工：memories 是不帶日期的耐久事實／偏好／決定；
--    life_events 是有日期的足跡（何時、何地、多少錢）。core_profile 是 memories
--    裡最常用的一小撮快照，不是第三份正本。
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL,
  source_ref TEXT,
  confidence TEXT NOT NULL DEFAULT 'high',
  valid_from TEXT,
  valid_until TEXT,
  superseded_by INTEGER,
  embedding TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_memories_cat_time ON memories(category, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);

-- 6. 健身時序數字：體重、體脂、訓練重量（草稿的 measurements；mem_mcp 沒有，補回來）
CREATE TABLE IF NOT EXISTS measurements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  measured_at TEXT NOT NULL,
  source TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_measurements_metric_time ON measurements(metric, measured_at DESC);

-- 7. 每日洞見（dream.md 夜間作夢產出；mem_mcp 沒有，雙軌版補上）
--    作夢 cron 每天 03:00 CST 寫入 1–2 條；晨間對話或推播取用。只寫觀察，不寫原始個資。
CREATE TABLE IF NOT EXISTS daily_insights (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_date TEXT NOT NULL,
  domain TEXT NOT NULL,
  text TEXT NOT NULL,
  source_refs TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_insights_date ON daily_insights(insight_date DESC);

-- 8. core_profile 的 recent_7d_digest（dream.md 熱推入）：不需新表，用 key 存放，
--    category='system'，每天凌晨由作夢 cron 重算（200 tokens 內）。
