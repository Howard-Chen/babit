# 無線上傳（試做）的置物櫃

2026-12-07 起線上跑的是 Google Cloud Run 版（見最下面「Cloud Run」）；Cloudflare Worker 版是同一份邏輯，還留著。

Cloudflare Worker＋Durable Object（SQLite 版，免費方案可用）。用燈板的 4 位數配對碼當櫃號，暫存編譯站編好的韌體（`sketch.ino.bin`，最大 2,490,368 位元組，跟燈板的作品槽一樣，只留最新一份，10 分鐘沒人拿就過期），轉交給燈板、記燈板回報的進度。介面見 `docs/ota-mvp-contract.md`。

- `src/locker.js`：全部的邏輯（`OtaLocker` 類別＋路由）。一個配對碼一個物件，請求在物件裡一個一個處理，燈板讀到的一定是最新的
- `src/worker.js`：Worker 的入口（主模組只能匯出處理器與 Durable Object 類別）
- 韌體切成 128 KiB 一塊存（Cloudflare 現在寫 SQLite 版每筆最多 8 MB；切小塊不管哪個上限都放得下），跟 meta 一次寫入
- 燈板來問 meta 的時間先記在記憶體，30 秒才寫進儲存一次（免費方案每天 10 萬次寫入）

## 設定

| 名稱 | 種類 | 說明 |
| --- | --- | --- |
| `OTA_CODE` | secret | 編譯站的代碼（`X-Babit-Code`）。沒設的話放韌體、問進度一律 503 |
| `OTA_TTL_SEC` | var（`wrangler.toml`） | 放進去幾秒沒人拿就過期，預設 600 |
| `OTA_IP_MAX_PAIRS`／`OTA_IP_WINDOW_SEC` | 環境變數（只有 node 版） | 同一個 IP 在幾秒內最多對幾個不同的配對碼放韌體，預設 60 個／600 秒 |
| `OTA_BAD_CODE_MAX`／`OTA_BAD_CODE_IP_MAX`／`OTA_BAD_CODE_LOCK_SEC` | 環境變數（只有 node 版） | 在上面那段時間內代碼錯幾次就鎖、鎖幾秒：同一台（IP＋編譯站編號）預設 30 次、整個 IP 不分編號預設 300 次；都鎖 300 秒 |
| `OTA_CAP_REQUESTS`／`OTA_CAP_EGRESS_BYTES`／`OTA_CAP_FIRMWARES` | 環境變數（只有 node 版） | 每月（台灣時間）用量上限：請求數 1,500,000、流出位元組 5 GiB（5368709120）、收進來的韌體 20,000 份 |

代碼比對不分大小寫、前後空白不算（2026-12-09）：兩邊都去空白、轉小寫再比。

## 把關（2026-12-09，只有 node 版）

`locker.js` 的 `Guard`，`src/server.js` 一定會開；Worker 版沒開（`env.GUARD` 沒東西就不做）：Worker 的記憶體分散在很多個執行個體，數不準，要做得用另一個 Durable Object，現在線上不是跑 Worker 版，先不做。

- **同一個 IP 的號碼數**：一個 IP 10 分鐘內最多對 60 個不同的配對碼放韌體（放過的號碼再放不重算），超過回 `429`「這台電腦 10 分鐘內送給太多個配對碼了，請過幾分鐘再試」。教室全班共用一個對外 IP、雲端版全班由同一台主機代送，所以不能設太小。
- **代碼猜錯**（放韌體與問進度都算，分兩層）：
  - 一台：同一個 IP＋同一個編譯站編號（標頭 `X-Babit-Station`）10 分鐘內錯 30 次，鎖這一台 5 分鐘，`429`「這台電腦代碼錯太多次，先鎖 5 分鐘，請過一下再試」。沒帶編號（或格式不合：16–64 個英數字、底線、減號以外）的只用 IP 當鍵。教室全班共用一個對外 IP：老師換了代碼、全班各按一次各錯一次，不會把已經換好代碼的人一起鎖住。
  - 整個 IP：不分編號 10 分鐘內錯 300 次，鎖整個 IP 5 分鐘，`429`「這個網路代碼錯太多次，先鎖 5 分鐘，請過一下再試」。編號是對方自己報的、可以亂換，這一層擋暴力猜。
  - 燈板那三個端點不受影響（教室裡燈板跟編譯站是同一個 IP）。計數表每一張最多 20,000 筆（`GUARD_MAX_KEYS`），滿了先清過期的、還是滿就丟最舊的，亂換編號灌不爆記憶體。
- **IP 怎麼取**：`X-Forwarded-For` 的**最後一個**。Cloud Run 的前端會把它看到的連線來源加在最後面，送的人自己寫的留在前面；取第一個的話誰都能換假位址繞過。Google 沒有文件寫死直連時的格式（依據是社群實測），前面哪天多一層負載平衡器要改成倒數第二個。Worker 版用 `CF-Connecting-IP`；node 版不轉這個標頭，在 Cloud Run 上偽造它沒用。
- **每月用量上限（費用防護）**：自己數這個月（台灣時間）的請求數、流出的流量（回應的 `Content-Length`＋標頭約 300 位元組；JSON 回應抓 200）、收進來的韌體份數，超過任何一項：放韌體 `503`、燈板下載 `bin` `503`、`meta` 回 `{"ready":false,"error":"…"}`，訊息是「這個月的無線上傳額度用完了，請用 USB 上傳」；下個月自動恢復。`status`、`progress` 照常。
- **限制**：全部放在記憶體。機器被回收（沒人用縮到 0 台、重新部署）就歸零，所以每月用量是「這台機器這次開著期間」數的，會低估——只擋得住短時間的暴量，不是帳單上的真正數字。真的要準要看 GCP 的帳單（可以另外在 GCP 設預算警示）。

## 撞號偵測（2026-12-09）

更新程式問 `meta` 時帶 `X-Babit-Chip`（燈板晶片序號的雜湊）。`OtaLocker` 在這個號碼的物件記憶體裡記最近來問過的燈板（只留最近兩塊不同的）：30 秒內有兩個不同的雜湊都來問過同一個號碼＝撞號，`status` 回 `conflict: true`；其中一塊 30 秒沒再來問就拿掉。沒帶標頭的舊更新程式不偵測。Worker 版跟 node 版同一份邏輯（同一個號碼的請求都進同一個物件，記憶體裡的照樣準）；node 版的 `server.js` 要把這個標頭轉進來（`PASS_HEADERS`）。部署前線上的置物櫃沒有這一項（`conflict` 不會出現），工具頁照舊。

## 測試

```
node test/test_locker.js     # 邏輯（不用 wrangler，時間自己撥）
node test/test_dev.js        # 對本機的 wrangler dev（8953）跑假的燈板；自己開、自己關
```

## 本機跑

`.dev.vars`（不進版控）放一行 `OTA_CODE=…`，然後：

```
npx --yes wrangler@4 dev --port 8953
```

編譯站要連它：`BABIT_OTA_URL=http://127.0.0.1:8953`、`BABIT_OTA_CODE=` 同一個代碼。

## 部署

```
cd cloud/ota-locker
npx --yes wrangler@4 login                 # 第一次（瀏覽器登入 Cloudflare）
npx --yes wrangler@4 deploy                # 印出網址 https://babit-ota-locker.<帳號>.workers.dev
npx --yes wrangler@4 secret put OTA_CODE   # 貼一段夠長的隨機字串（英數字），之後填進編譯站的 BABIT_OTA_CODE
```

部署後驗：`curl https://babit-ota-locker.<帳號>.workers.dev/` 回 `babit ota locker`；`curl …/ota/0000/meta` 回 `{"ready":false}`。

## Cloud Run（node／記憶體版）

- `src/server.js`：node 的入口。邏輯還是 `src/locker.js`，Durable Object 換成這台機器的記憶體；同一個配對碼的請求一個一個排著做。只能開一台，機器被收走櫃子就清空（韌體本來就只留 10 分鐘）。
- `Dockerfile`、`.gcloudignore`、`.dockerignore`：建映像只帶 `src/*.js`、`package.json`（`.dev.vars` 不會傳上去）。
- `deploy_cloudrun.py`：部署到 GCP 專案 `babit-cloud`、`asia-east1`，服務名 `babit-ota-locker`。代碼從 repo 根目錄的 `dev/ota.env` 讀。
- `domain_mapping.py`：把 `ota.bato.tw` 接到這個服務、看憑證簽好了沒。

```
node test/test_server.js                      # 本機開 node 版（8954）跑假的編譯站與燈板（含把關，門檻用環境變數調小）；自己開、自己關
py deploy_cloudrun.py                         # 部署
node test/test_remote.js https://ota.bato.tw  # 對線上的跑同一套（不測過期）
```
