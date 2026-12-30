# PARTYVERSE

One Room. 19 Games. Infinite Chaos.

多人派對遊戲平台：一支手機就能開場。掃描 QR code 就能立即加入，免下載、免註冊。

- **大螢幕主持**：電視或電腦當主畫面，手機就是控制器（預設）。
- **手機主持**：沒有電視也沒關係，主持手機就是舞台，主持人還能同時下場一起玩。
  詳見 [docs/phone-host-mode.md](docs/phone-host-mode.md)。

## Quick Start

```bash
npm install
cp .env.example .env.local  # 填入 Firebase 設定
npm run dev
```

### Scripts

- `npm run dev` — 啟動開發伺服器
- `npm run build` — 正式環境編譯（靜態預渲染 + 類型驗證）
- `npm run lint` — ESLint 靜態檢查
- `npm run typecheck` — TypeScript 嚴格模式全專案類型檢查
- `npm run test` — Vitest 單元測試（遊戲引擎與工具函式）

## Firebase Setup

1. 前往 [Firebase Console](https://console.firebase.google.com/)
2. 建立新專案
3. 啟用 **Realtime Database**
4. 啟用 **Authentication** → **Anonymous（匿名登入）**
5. 將專案金鑰複製到 `.env.local`

## 環遊世界猜猜看（GeoGuess）— 免 API 金鑰

**每個人在自己的手機上逛 360° 街景**（環顧、沿著道路到處走），切到「地圖」分頁插旗，依距離給分（原地 100 分，差 1000 公里約 51 分）。**大螢幕負責看結果**：作答時顯示倒數和誰已插旗，揭曉時公布答案、地點照片和所有人的落點。預設不需要任何金鑰。

**運作方式**
- 引擎只把不透明的 `sceneId`（地點 id）、起始朝向和照片編號放進公開 `gameState`；座標、地名、題庫順序都只在主機端。
- 每支手機用 `sceneId` 呼叫 `/api/geo/scene`，伺服器查題庫、找最近的全景，只回傳全景 id、備援照片和線索卡。
- 手機用 `src/components/geo/KeylessStreetView.tsx`（WebGL，參考上傳的 WorldGuessr clone）顯示全景。全景資料由 `/api/sv/meta`（圖磚尺寸、道路連結）和 `/api/sv/tile`（同源圖磚代理，參數嚴格驗證）提供。

**畫面依序退回**

| 順序 | 畫面 | 說明 |
| --- | --- | --- |
| 1 | 免金鑰 360° 街景 | 預設 |
| 2 | Wikimedia Commons 照片 | 115 個地標、219 張 CC／公有領域照片 |
| 3 | 線索卡 | 每過三分之一時間多揭露一條提示 |

- 設 `NEXT_PUBLIC_GEO_STREETVIEW=off` 時只用照片和線索卡，而且只出有照片的地點。
- 預設每題 90 秒，可以調整為 30–180 秒；全員送出後會提早揭曉。

> ⚠️ 免金鑰街景用的是 Google Maps JS 內部、沒有公開文件的端點，不屬於官方 API，違反 Google Maps Platform 服務條款，Google 隨時可能改版或封鎖（例如封鎖 Vercel 的伺服器 IP）。遇到問題時會自動退回照片；要完全關掉，設 `NEXT_PUBLIC_GEO_STREETVIEW=off`。

- **題庫：**
  - `src/engine/geoLocations.ts`：手寫的城市街頭。
  - `src/engine/geoPhotoSpots.ts`：由 `python3 scripts/build-geo-photos.py` 從 `scripts/geo-commons-photos.json` 產生。
  - 兩者 5 公里內的同一地點會合併成一題。
- **地圖：** 手機和大螢幕都用 Leaflet 細節地圖（參考上傳的 WorldGuessr clone），免金鑰：
  - 主要底圖：[OpenFreeMap](https://openfreemap.org) Liberty 向量地圖（OpenStreetMap 資料，用 MapLibre 繪製），不需金鑰、不是 Google 地圖，可以一路放大到街道和建築物（zoom 19）。
  - 裝置不支援 WebGL 或 OpenFreeMap 連不上時，改用 OpenStreetMap 官方圖磚 `tile.openstreetmap.org`（只適合輕量使用，需要 Referer，見 [圖磚使用政策](https://operations.osmfoundation.org/policies/tiles/)）。
  - 兩者都連不上時，自動改用內建的離線 SVG 地圖 `public/geo/world-110m.svg`（Natural Earth 1:110m，公有領域）。
  - 不再使用 CARTO：2026 年 9 月 25 日起，CARTO 圖磚沒有金鑰只會顯示「API KEY REQUIRED」。
  - 設定在 `src/components/geo/mapTiles.ts`；地圖右下角的版權標示必須保留。

## 派對搶答王（Party Quiz）

Kahoot 風格的即時搶答：大螢幕出題、全場手機同時作答，越快答對分越高（+500 基本分 + 0–500 速度分 + 連勝加成），每題揭曉後公布排行榜，題數玩完直接頒獎。

- **內建題庫開箱即玩**：330 題、九大分類（台灣、美食、娛樂、世界奇觀、網路時代、冷知識、萬事通、陷阱題、2026 年度回顧），預設混合出題；建立房間時也可只抽單一分類或只抽陷阱題。跨年夜特別推薦「2026 年度回顧」，用 30 題回顧這年的世足、冬奧、亞運、金曲獎與網路流行語。
- **自訂題庫**：建立房間時新增/上傳題庫（3–20 題，多選或是非，可附解析），存這台裝置的題庫庫（localStorage，最多 30 份，可 JSON 匯入匯出）；大廳「設定」隨時換題庫，同遊戲重玩會保留房間題庫。
- **防作弊**：題目順序、答案與未出的題目只存在主持端，手機只在揭曉後看到全场分布；自己的答案即時回饋。
- 實作：`src/engine/partyQuiz.ts`、題庫 `src/engine/partyQuizQuestions.ts`、自訂題庫 `src/lib/quizDeck.ts` + `src/lib/quizStorage.ts`、編輯器 `src/components/game/QuizEditor.tsx`。

## Database Rules

**Deployable rules live in [`database.rules.json`](database.rules.json).**  
See [docs/firebase-rules.md](docs/firebase-rules.md) for what they allow, how to deploy, and the remaining anti-cheat roadmap.

> Do **not** open the database to public read/write to “fix” join. If phones still get `PERMISSION_DENIED`, read [跨裝置加入修正與部署排錯](docs/firebase-join-fix.md) and confirm the deployed rules match the JSON in this repo.

## 隨機派對模式

不想挑遊戲時，可選 3 / 5 / 10 分鐘時間盒，或挑戰 **決戰模式**：隨機抽 8 款不同遊戲，每款最高分換算 100 分、其他人依比例換算後相加（8 款一樣重要），等八款全部玩完才公布總排名。決戰模式至少需要 4 位玩家。建議設定會自動套用，大廳仍可自由調整；全場不用重新掃碼。

- 入口：首頁、`/random`、`/create` 模式卡、大廳與結算畫面
- 抽選邏輯：`src/lib/playlist.ts`；玩過什麼：`src/lib/playHistory.ts`
- 詳細說明：[docs/play-modes.md](docs/play-modes.md)

## Gameplay/mobile implementation update

See [the first-pass implementation and verification notes](docs/gameplay-implementation.md).

Latest: [Gameplay fairness](docs/gameplay-fairness.md) — mashing no longer wins Whack-a-Mole, Musical Chairs stops by surprise, speed is judged by tap time (not network luck), player phones keep the clock when the host goes quiet, and battle mode weighs all 8 games equally.

Previous: [隨機派對模式](docs/play-modes.md) — 3/5/10-minute time boxes plus an 8-game battle mode that reveals the final ranking only after all eight games.

Previous: [2026-09-24 room re-entry fix](docs/room-reentry-fix.md) — creating a second room on the same device no longer dropped the host from the big-screen view into `/join/<code>` (the create and room segments mount different providers, and the room gate treated "still opening this room" as "not a member").

Previous: [2026-09-23 gameplay foundation](docs/gameplay-foundation.md) — all 15 games now have readiness-based briefings and in-game rules reminders; Poker and Word Chain have fairness/pacing fixes. Includes verification results and the remaining roadmap.

The host device can be a TV (display-only, the default) or a phone. In the new
[phone-host mode](docs/phone-host-mode.md) the host phone is the stage, and the host can play
from that same phone by switching between 「主持畫面」 and 「我的手把」 — a complete party with
no projector, TV or computer. **Local demo mode only shares rooms between ordinary tabs in the same browser** — use the lobby's “開新分頁當玩家” link. Physical phones and separate/incognito browser profiles require configured Firebase.

Browser regressions: `npx playwright install chromium && npm run test:e2e` (local/demo data only).
