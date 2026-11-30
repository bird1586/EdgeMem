-- EdgeMem seed: 60 starter tags (6 domains x 10).
-- Apply after schema.sql: wrangler d1 execute edgemem-db --file=seed.sql
-- Tags are the controlled skeleton: humans define tag_ids, the AI only
-- appends aliases (see manage_tag_pool). Add your own rows, keep the
-- six domains fixed — the Worker validates domain on every ingest.

-- core_profile examples (uncomment and fill in your own facts):
-- INSERT INTO core_profile (key, category, value, updated_at) VALUES
--   ('work_role', 'personal', 'Senior Engineer at Acme, promoted to Team Lead in 2027', '2026-11-30 00:00:00'),
--   ('diet_breakfast', 'lifestyle', 'Oats + protein powder + seeds + nuts, every morning', '2026-11-30 00:00:00');

INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:japanese', 'dining', '日式 日本料理 壽司 拉麵 燒肉 生魚片 japanese sushi ramen yakiniku sashimi', 'Japanese food', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:taiwanese-snacks', 'dining', '台式 小吃 滷肉飯 麵攤 夜市 taiwanese night-market braised-pork-rice', 'Taiwanese snacks and night-market food', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:coffee-dessert', 'dining', '咖啡 甜點 蛋糕 手沖 拿鐵 coffee dessert cake latte', 'Coffee and dessert', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:home-cooking', 'dining', '自煮 健康 料理 便當 home-cooking healthy bento', 'Home cooking', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:korean', 'dining', '韓式 韓國料理 烤肉 石鍋拌飯 korean bbq bibimbap', 'Korean food', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:american', 'dining', '美式 速食 漢堡 炸雞 american fast-food burger fried-chicken', 'American fast food', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:italian', 'dining', '義式 義大利麵 披薩 italian pasta pizza', 'Italian food', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:hotpot', 'dining', '火鍋 麻辣 鴛鴦 hotpot shabu', 'Hotpot', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:brunch', 'dining', '早午餐 brunch breakfast', 'Brunch', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('food:vegetarian', 'dining', '素食 蔬食 vegetarian vegan', 'Vegetarian / vegan', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:strength', 'fitness', '健身 重訓 啞鈴 槓鈴 肌力 strength gym dumbbell barbell', 'Strength training', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:spin', 'fitness', '飛輪 有氧 單車 Zone2 間歇 spin cycling cardio', 'Indoor cycling / spin', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:running', 'fitness', '跑步 路跑 馬拉松 running marathon', 'Running', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:swimming', 'fitness', '游泳 swim', 'Swimming', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:yoga', 'fitness', '瑜伽 yoga', 'Yoga', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:pilates', 'fitness', '皮拉提斯 pilates', 'Pilates', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:baseball', 'fitness', '棒球 壘球 baseball softball', 'Baseball / softball', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:hiking', 'fitness', '登山 健行 爬山 hiking trekking', 'Hiking', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:badminton', 'fitness', '羽球 badminton', 'Badminton', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('act:basketball', 'fitness', '籃球 basketball', 'Basketball', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:car-maintenance', 'mobility', '汽車保養 換機油 輪胎 car maintenance oil-change', 'Car maintenance', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:motorcycle', 'mobility', '機車 維修 保養 motorcycle scooter', 'Motorcycle / scooter', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:transit', 'mobility', '大眾運輸 捷運 公車 客運 transit metro bus', 'Public transit', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:fuel-charging', 'mobility', '加油 充電 充電站 fuel charging ev', 'Fuel / EV charging', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:parking', 'mobility', '停車 parking', 'Parking', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:hsr', 'mobility', '高鐵 hsr bullet-train', 'High-speed rail', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:flight', 'mobility', '航班 飛機 出差 flight airplane', 'Flights', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:rental-car', 'mobility', '租車 rental-car', 'Rental car', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:cycling', 'mobility', '腳踏車 單車 騎車 cycling bicycle', 'Cycling', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('move:car-wash', 'mobility', '洗車 鍍膜 car-wash', 'Car wash', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:family-trip', 'family', '親子出遊 家庭旅遊 family-trip', 'Family trip', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:family-dinner', 'family', '家庭聚餐 family-dinner', 'Family dinner', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:groceries', 'family', '居家採買 超市 採買 groceries supermarket', 'Grocery shopping', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:home-renovation', 'family', '房產 裝潢 修繕 renovation', 'Home renovation', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:school', 'family', '學校活動 school', 'School events', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:festival', 'family', '節慶 過年 聖誕 festival holiday', 'Festivals', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:visit-relatives', 'family', '探親 visit-relatives', 'Visiting relatives', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:pet', 'family', '寵物 pet', 'Pets', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:childcare', 'family', '保母 托育 childcare', 'Childcare', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fam:home-appliance', 'family', '家電 appliance', 'Home appliances', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:ai-cloud', 'tech_dev', 'AI 雲端 模型 雲端服務 ai cloud llm', 'AI and cloud', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:cad', 'tech_dev', 'CAD ODB Gerber CAM PCB', 'CAD / CAM development', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:hardware', 'tech_dev', '硬體 設備 伺服器 hardware server', 'Hardware and servers', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:coding', 'tech_dev', '程式開發 coding programming', 'Coding', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:open-source', 'tech_dev', '開源專案 open-source oss', 'Open-source projects', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:tech-talk', 'tech_dev', '技術分享 tech-talk', 'Tech talks and sharing', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:meeting', 'tech_dev', '會議 meeting', 'Meetings', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:code-review', 'tech_dev', '程式碼審查 code-review pr', 'Code review', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:devops', 'tech_dev', '部署維運 devops deploy ci-cd', 'DevOps and deployment', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('dev:business-trip', 'tech_dev', '出差商務 business-trip', 'Business trips', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:gaming', 'leisure', '電玩 遊戲 gaming game', 'Gaming', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:movie', 'leisure', '電影 藝文 movie cinema', 'Movies', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:domestic-travel', 'leisure', '國內旅遊 domestic-travel', 'Domestic travel', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:overseas-travel', 'leisure', '海外旅遊 overseas-travel', 'Overseas travel', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:reading', 'leisure', '閱讀 書 reading book', 'Reading', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:music', 'leisure', '音樂 music concert', 'Music', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:photography', 'leisure', '攝影 photography', 'Photography', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:camping', 'leisure', '露營 camping', 'Camping', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:exhibition', 'leisure', '展覽 exhibition museum', 'Exhibitions and museums', '2026-11-30 00:00:00');
INSERT OR IGNORE INTO tag_pool (tag_id, domain, aliases, description, created_at) VALUES ('fun:sports-event', 'leisure', '運動賽事 sports-event mlb', 'Sports events', '2026-11-30 00:00:00');
