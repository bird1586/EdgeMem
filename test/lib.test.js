import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHoliday, buildHolidaySet, mealSlot, matchTags, ftsPhrase, buildFtsQuery, buildSearchSql, sanitizeIngest } from "../lib.js";

const TAGS = [
  { tag_id: "food:日式料理", domain: "dining", aliases: "日式 日本料理 壽司 拉麵 燒肉 生魚片" },
  { tag_id: "food:台式小吃", domain: "dining", aliases: "台式 小吃 滷肉飯 麵攤 夜市" },
  { tag_id: "act:健身重訓", domain: "fitness", aliases: "重訓 健身 啞鈴 槓鈴 肌力" },
  { tag_id: "act:有氧飛輪", domain: "fitness", aliases: "飛輪 有氧 單車 Zone2 間歇" },
  { tag_id: "dev:CAD開發", domain: "tech_dev", aliases: "CAD ODB Gerber CAM PCB" },
];

// Example ranges from holidays.example.json (Taiwan 2026). The default
// HOLIDAY_RANGES is empty, so isHoliday falls back to weekends only.
const tw2026 = buildHolidaySet([
  ["2026-01-01", "2026-01-01"],
  ["2026-02-14", "2026-02-22"],
  ["2026-06-19", "2026-06-21"],
  ["2026-10-09", "2026-10-11"],
]);

describe("isHoliday", () => {
  it("configured public-holiday ranges are holidays", () => {
    assert.equal(isHoliday("2026-02-17T12:00:00+08:00", tw2026), true);
    assert.equal(isHoliday("2026-02-23", tw2026), false);
    assert.equal(isHoliday("2026-02-20", tw2026), true);
    assert.equal(isHoliday("2026-06-19", tw2026), true);
  });
  it("weekends are holidays, weekdays are not (default set)", () => {
    assert.equal(isHoliday("2026-11-28"), true); // Saturday
    assert.equal(isHoliday("2026-11-30"), false); // Monday
    assert.equal(isHoliday("2026-10-10"), true); // Saturday
  });
});

describe("mealSlot", () => {
  it("依小時分餐段", () => {
    assert.equal(mealSlot("2026-11-28T07:30:00+08:00"), "breakfast");
    assert.equal(mealSlot("2026-11-28T12:30:00+08:00"), "lunch");
    assert.equal(mealSlot("2026-11-28T18:30:00+08:00"), "dinner");
    assert.equal(mealSlot("2026-11-28T23:00:00+08:00"), "other");
  });
});

describe("matchTags", () => {
  it("「過去假日吃的日式料理」命中 food:日式料理", () => {
    const hits = matchTags("過去假日吃的日式料理", TAGS);
    assert.equal(hits[0].tag_id, "food:日式料理");
  });
  it("「飛輪」命中 act:有氧飛輪", () => {
    const hits = matchTags("今天飛輪 30 分鐘", TAGS);
    assert.equal(hits[0].tag_id, "act:有氧飛輪");
  });
  it("無關查詢回傳空陣列", () => {
    assert.deepEqual(matchTags("今天天氣很好", TAGS), []);
  });
});

describe("FTS5", () => {
  it("關鍵字包成短語，雙引號加倍", () => {
    assert.equal(ftsPhrase('a"b'), '"a""b"');
    assert.equal(buildFtsQuery("壽司 拉麵"), '"壽司" OR "拉麵"');
    assert.equal(buildFtsQuery("   "), null);
  });
});

describe("buildSearchSql", () => {
  it("有標籤時用標籤查，參數順序與 SQL 一致", () => {
    const { sql, params, fallback } = buildSearchSql({ q: "日式料理", domain: "dining", is_holiday: 1, tagIds: ["food:日式料理"], limit: 20 });
    assert.equal(fallback, false);
    assert.ok(sql.includes("domain = ?"));
    assert.ok(sql.includes("is_holiday = ?"));
    assert.ok(sql.includes("MATCH ?"));
    assert.deepEqual(params, ["dining", 1, '"food:日式料理"', 20]);
  });
  it("無標籤時 fallback 用原始關鍵字", () => {
    const { fallback, params } = buildSearchSql({ q: "奇怪關鍵字", limit: 5 });
    assert.equal(fallback, true);
    assert.ok(String(params[0]).includes("奇怪關鍵字"));
    assert.equal(params[params.length - 1], 5);
  });
  it("limit 上限 50", () => {
    const { params } = buildSearchSql({ q: "x", limit: 999 });
    assert.equal(params[params.length - 1], 50);
  });
});

describe("sanitizeIngest", () => {
  it("拒收 GPS、卡號、缺欄位", () => {
    assert.equal(sanitizeIngest({ latitude: 25.0, event_time: "2026-11-28T18:00:00+08:00", domain: "dining", title: "x", summary: "y" }).ok, false);
    assert.equal(sanitizeIngest({ event_time: "2026-11-28T18:00:00+08:00", domain: "dining", title: "x", summary: "卡號 1234 5678 9012 3456" }).ok, false);
    assert.equal(sanitizeIngest({ domain: "dining", title: "x" }).ok, false);
    assert.equal(sanitizeIngest({ event_time: "2026-11-28T18:00:00+08:00", domain: "unknown", title: "x", summary: "y" }).ok, false);
  });
  it("合法輸入自動算假日與餐段", () => {
    const { ok, cleaned } = sanitizeIngest({ source_app: "dawarich", event_time: "2026-11-28T18:30:00+08:00", domain: "dining", title: "日式料理店", summary: "假日晚餐" });
    assert.equal(ok, true);
    assert.equal(cleaned.is_holiday, 1); // 週六
    assert.equal(cleaned.meal_slot, "dinner");
    assert.equal(cleaned.importance, 5);
  });
});
