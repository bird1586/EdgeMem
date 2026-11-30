# EdgeMem（繁中說明）

**免向量庫、零月費、零冷啟動的個人 MCP 記憶中樞——受控標籤路由 + Cloudflare D1 上的 SQLite FTS5。**

完整說明請看英文版 [README.md](README.md)。這裡只列重點。

## 為什麼不用向量庫

你真正會問記憶的問題，大多是結構化的：

- 「上個月假日吃了幾次日式料理？」
- 「這週比上週多運動幾次？」
- 「之前 CAD 核心重構決定了什麼？」

這些問題要的是日期區間、假日旗標、標籤、計數——是 SQL 的工作，不是 embedding
的工作。EdgeMem 用「標籤路由 + SQL + FTS5」回答，確定性、可稽核、沒有 embedding
漂移。語意交給呼叫端模型解析，Worker 只做別名比對。

## 架構

- **熱記憶**：`core_profile`（耐久事實）+ 7 日摘要，每次對話開場推入，約 300 tokens。
- **冷記憶**：`life_events`（FTS5 全文檢索）+ `memories`（事實／偏好／決定）+ `measurements`（量測），按需查詢。
- **夜間作夢**：每天 03:00 cron 歸檔 90 天未檢索的低價值記憶、重算摘要、寫本週 vs 上週洞見。

## 快速開始

```bash
git clone https://github.com/bird1586/EdgeMem.git && cd EdgeMem
wrangler d1 create edgemem-db
# 把 database_id 填進 wrangler.toml
wrangler d1 execute edgemem-db --file=schema.sql
wrangler d1 execute edgemem-db --file=seed.sql
wrangler secret put MUSE_FULL_TOKEN
wrangler secret put CLAUDE_DEV_TOKEN
wrangler deploy
```

或不用 wrangler：`python3 deploy.py --account-id <id> --db-id <uuid>`。

Claude Code 掛載（dev token 只能看 `tech_dev`，量測會被擋）：

```bash
claude mcp add --transport http edgemem https://edgemem.<你>.workers.dev/mcp \
  --header "Authorization: Bearer <CLAUDE_DEV_TOKEN>"
```

## 隱私規則（寫在程式裡，不是寫在文件裡）

- 精確 GPS、門牌、卡號在 ingest 階段直接拒收；`location` 只存行政區／商圈。
- 六大固定分類，寫錯分類就拒寫。
- FTS5 一律走綁定參數，不拼 SQL 字串。
- 歸檔可逆，不硬刪。
