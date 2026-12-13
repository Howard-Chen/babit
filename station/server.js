// BatoPixel 編譯站 — 零相依 Node HTTP 服務
// GET  /                  → 工具頁 app.html
// GET  /vendor/*          → 本地資產（esptool-js bundle）
// POST /compile/preview   → 學員的 .ino → 補函式原型 → emcc → {ok, js, ms}
//                           ?bg=1＝工具頁按執行送的：排隊中的被更新的作廢，回 {ok:false, superseded:true}（fw_queue.js）
// POST /compile/firmware  → 學員的 .ino → arduino-cli → merged.bin 裁掉 0xFF padding → {ok, key, ms, size}
//                           ?bg=1＝工具頁的背景預編：排隊中的作廢、正在編的也停掉（fw_queue.js）
// GET  /firmware/<key>    → 韌體二進位（快取）
// GET  /examples?size=8   → 範例清單 [{id, title, desc, category, mine, thumb}]（規則見 catalog.js；mine＝在「我的範例」裡）
// GET  /example?id=…      → 範例原始碼
// PUT  /example?id=…      → 存回自己的範例（內容＝程式）；DELETE /example?id=… → 刪除。只限「我的範例」，官方範例回 403
// GET  /thumb?id=…        → 範例縮圖 PNG（官方範例旁邊的，或工具頁上傳過的；沒有回 404，編譯站自己不算）
// PUT  /thumb?id=…&k=…   → 工具頁上傳算好的縮圖（內容＝PNG；k＝清單給的 thumbKey）
// POST /examples          → 新增範例 {size, name, code, overwrite?} → 存到 examples/<尺寸>/我的範例/<name>.ino
// POST /export/arduino    → 把程式打包成 Arduino IDE 可以直接開的資料夾（zip，含函式庫；規則見 arduino_export.js）
//                           ?name=＝資料夾名稱（只能英數字；沒給就自動編號 babit_月日_序號）
//                           ?title=＝作品名稱（匯出當時的範例名稱，可省略；寫進 README.txt，匯入時讀回來）
// POST /import/arduino    → 讀那種 zip（內容＝zip 檔），回 {ok, code, title, size, folder}；只讀不存，存成範例由工具頁再呼叫 POST /examples
// POST /examples/check    → 只檢查 {size, name, code} 能不能存成範例（名稱、燈板尺寸），不存；雲端版的工具頁存進瀏覽器之前用
// GET  /ai-guide          → 給 AI 的說明書（repo 根目錄的 AGENTS.md），工具頁「複製給 AI 的說明」用
// GET  /debug-sketch      → 除錯模式的內建程式「零件檢查」（firmware/panel_tests/sensors.ino）
// GET  /version           → 現在是哪個部署目標、哪一版 {target, label, source, dirty, date}（target.js），工具頁的角落顯示
// GET  /ota/config        → 無線上傳（試做）{enabled（能送進置物櫃）, twoStage（燈板裡放更新程式）, askCode（工具頁可以輸入代碼）}；
//                           POST /ota/code 學員輸入的代碼（問過置物櫃、對了才存進 local/ota_code.txt；雲端版沒有）；POST /ota/send?pair= 編好送進置物櫃；
//                           GET /ota/status?pair= 問燈板的進度（規則見 ota.js 與 docs/ota-mvp-contract.md。兩段式預設開著；
//                           送進置物櫃要 BABIT_OTA_CODE 或 dev/ota.env；BABIT_OTA_URL=off＝整個關掉、跟以前一樣；
//                           BABIT_OTA_VIA＝編譯站自己的請求改送轉送站，雲端版用，燈板看到的網址不變）
// 燈板（#define PANEL）與接口（#define PORT）寫在學員程式裡，編譯站不收硬體參數。
// 編譯前先檢查最常見的格式問題（sketch_prep.js），直接回中文說明；編譯錯誤拿掉暫存路徑與色碼，學員可以整段貼給 AI。
// 啟動：run_station.ps1。連接埠預設 8930，可用 BATOPIXEL_PORT 改（開發時另開一個編譯站用）。
//
// 三個部署目標用同一份程式（見 target.js）。開發版、離線版：只綁 127.0.0.1，只給這台電腦上的工具頁用，自己的範例存在
// examples/<尺寸>/我的範例。雲端版（整班共用的主機）不一樣的地方都在這個檔案裡用 CLOUD 標出來：
//   - 不存任何人的東西：存範例、改範例、刪範例、上傳縮圖一律回 403，清單只列官方範例；自己的範例存在學員的瀏覽器（工具頁做）
//   - 會花力氣的請求要帶課堂代碼、只收對外網址送來的請求（gate.js）
//   - 同時編好幾份、每個人各排各的、排隊的份數有上限（fw_queue.js）；編譯要等的時候持續送空白，中間的代理伺服器才不會切斷
// 雲端版的設定（環境變數；容器的 compose 檔會設好）：
//   BATOPIXEL_TARGET=cloud     部署目標（映像裡的 version.json 已經寫了；在開發的 repo 測雲端模式時用這個指定）
//   BATOPIXEL_BIND             綁哪個位址（預設 127.0.0.1；容器裡是 0.0.0.0，對外只經過 Cloudflare Tunnel）
//   BATOPIXEL_ORIGINS          編譯站在通道上的網址（Cloudflare 通道的網域），例如 https://online.bato.tw（多個用逗號分開）
//   BATOPIXEL_PUBLIC_URL       學員在瀏覽器打的工具頁網址（2026-12-13 起 https://bato.tw/babit/online/；官網的 Worker 去掉前綴轉來，
//                              請求帶 X-Babit-Via）。設了的話：Origin 是這個網站的請求照收（gate.js）；直接開通道網域的工具頁（沒有 X-Babit-Via）
//                              302 到這裡；GET /handoff 是給它框進去的交接頁（舊網址存在瀏覽器裡的範例與草稿，用 postMessage 交給它）
//   BATOPIXEL_CLASS_CODE       課堂代碼（雲端版一定要設）
//   BATOPIXEL_FW_SLOTS、BATOPIXEL_PREVIEW_SLOTS   同時編幾份韌體、幾份預覽（預設各 1）
//   BATOPIXEL_BEAT_MS          編譯要等的時候每隔多久送一個空白（雲端版預設 10000，其他預設 0＝不送）
//   BATOPIXEL_OBA_URL          歐巴助教在主機內部的網址（compose 設 http://oba:8950；沒設＝沒有歐巴助教；只有雲端版會用）。
//                              工具頁的 /oba/… 經過課堂代碼的把關後轉過去（cloud/oba/server.js）
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const { normalize, prepareSketch, checkSketch, panelOf, radioOf } = require("./sketch_prep.js");
const { SIZE_DIRS, MY_DIR, exampleId, listExamples, resolveExample, validName } = require("./catalog.js");
const { resolveTools } = require("./toolpaths.js");
const { createFwQueue } = require("./fw_queue.js");
const { cleanStaleBuilds, buildCacheDirs, pruneSince, findBuildDir } = require("./build_cleanup.js");
const { validSketchName, exportName, packSketch, unpackSketch } = require("./arduino_export.js");
const { FRAMES: THUMB_FRAMES } = require("./thumb.js");      // 縮圖的格數（工具頁算的縮圖要一樣）
const { outsideDeps } = require("./deps_check.js");
const { resolveTarget, resolveVersion, gitInfo } = require("./target.js");
const { createGate, clientOf, parseOrigins, parsePublicUrl } = require("./gate.js");
const { checkPreviewJs } = require("./preview_guard.js");
const { OTA_FQBN, loadOtaConfig, configHeader, validPair, createOta, loadStationId,
        PARTITIONS_CSV, APP_HEADER, appHeader, updaterSketch, usbImage, appTooBig, updaterKey: updaterKeyOf, bundledUpdater, trimFF } = require("./ota.js");

const ROOT = __dirname;
const REPO = path.join(ROOT, "..");
// ── 部署目標 ─────────────────────────────────────────────────────────
// 版本檔（repo 根目錄的 version.json）是發佈離線版、建雲端版映像時寫的；開發的 repo 裡沒有。規則見 target.js
let VERSION_FILE = null;
try { VERSION_FILE = fs.readFileSync(path.join(REPO, "version.json"), "utf8"); } catch (_) {}
const TARGET = resolveTarget({ file: VERSION_FILE, envTarget: process.env.BATOPIXEL_TARGET });
const CLOUD = TARGET === "cloud";
// 設定不對就不啟動：要在開機時發現，不是上課連不上才發現
const fatal = (msg) => { console.error("編譯站沒有啟動：" + msg); process.exit(1); };
if (CLOUD && !process.env.BATOPIXEL_CLASS_CODE) fatal("雲端版一定要設課堂代碼（環境變數 BATOPIXEL_CLASS_CODE），不然網路上任何人都能用這台主機編譯");
const FW = path.join(ROOT, "..", "firmware", "BatoPixelS0");
const WRAPPER = path.join(ROOT, "..", "preview", "wrapper.cpp");
// ── 工具：emsdk（預覽）與 arduino-cli（韌體）──────────────────────────
// 先找 babit 安裝資料夾裡的 tools/（學員電腦，install.ps1／install.sh 放的），再找開發機的位置；見 toolpaths.js。
// 可用環境變數覆寫：BATOPIXEL_EMSDK、BATOPIXEL_ARDUINO_CLI、BATOPIXEL_FQBN、BATOPIXEL_PORT
const TOOLS = resolveTools({ root: ROOT, exists: fs.existsSync, readdir: fs.readdirSync });
const EMSDK = TOOLS.emsdk;
// emcc.exe 只是無輸出的 stub；實際要用 emsdk 內建 python 跑 emcc.py
const EMPY = TOOLS.python, EMNODE = TOOLS.node, EMCC_PY = TOOLS.emcc;

// 不設 EM_CONFIG：emcc 自己找 .emscripten；指定不同路徑格式會被判定為設定變更而清空快取。
// 只替子行程補 PATH——系統 PATH 常逼近 cmd 的 2047 上限，emsdk_env.bat 的 append 會被靜默吃掉。
// python 目錄不可漏：emcc.py 重建系統函式庫時會內部呼叫 emcc.exe stub，該 stub 需要它。
const EM_ENV = {
  PATH: [path.join(EMSDK, "upstream", "emscripten"), path.join(EMSDK, "upstream", "bin"),
         path.dirname(EMNODE), path.dirname(EMPY)].join(TOOLS.delimiter) + TOOLS.delimiter + process.env.PATH,
  EMSDK: EMSDK,
  EMSDK_PYTHON: EMPY,
  EMSDK_NODE: EMNODE,
};

const CLI = TOOLS.cli;
// 韌體編譯的環境：Mac 要能找到 python3（ESP32 核心的 gen_esp32part.py）
const CLI_ENV = TOOLS.firmwarePath
  ? Object.assign({}, process.env, { PATH: TOOLS.firmwarePath + TOOLS.delimiter + process.env.PATH })
  : process.env;
// 無線上傳（試做，ota.js）。兩段式（2026-12-07 起）：學員作品照一般的 FQBN 編（多放 bp_ota_app.h，不含 Wi-Fi），
// USB 上傳時再接上更新程式（OTA_FQBN、兩段式的分割表，見 ensureUpdater），燈板之後才收得到無線上傳。
// 2026-12-08 起兩段式預設開著（OTA 不是 null；沒設網址用預設的置物櫃），三種版本都一樣；OTA.code 是空的＝不能送進置物櫃。
// BABIT_OTA_URL=off＝整個關掉（OTA 是 null），跟以前一樣
// 代碼的第三個來源（2026-12-09）：local/ota_code.txt（不進版控；隨身碟安裝時複製進來，或學員在工具頁輸入、問過置物櫃才存）
let OTA = null;
// 測試用 BABIT_OTA_CODE_FILE 換成暫存檔（不寫到 repo 裡的 local/）
const OTA_CODE_FILE = process.env.BABIT_OTA_CODE_FILE ? path.resolve(process.env.BABIT_OTA_CODE_FILE) : path.join(REPO, "local", "ota_code.txt");
{
  let file = null, localCode = null;
  // 測試用 BABIT_OTA_ENV_FILE 換掉 dev/ota.env（這台電腦的 dev/ota.env 寫著真的代碼；測試要開出「沒有代碼、讀 local/ota_code.txt」的編譯站）
  try { file = fs.readFileSync(process.env.BABIT_OTA_ENV_FILE ? path.resolve(process.env.BABIT_OTA_ENV_FILE) : path.join(REPO, "dev", "ota.env"), "utf8"); } catch (_) {}
  try { localCode = fs.readFileSync(OTA_CODE_FILE, "utf8"); } catch (_) {}
  try { OTA = loadOtaConfig({ env: process.env, file, localCode }); } catch (e) { fatal(e.message); }
}
const FQBN = process.env.BATOPIXEL_FQBN || "esp32:esp32:esp32s3:CDCOnBoot=cdc";
const PORT = Number(process.env.BATOPIXEL_PORT) || 8930;
const BIND = process.env.BATOPIXEL_BIND || "127.0.0.1";
const count = (v, dflt) => { const n = Math.floor(Number(v)); return n >= 1 && n <= 32 ? n : dflt; };
const FW_SLOTS = count(process.env.BATOPIXEL_FW_SLOTS, 1), PREVIEW_SLOTS = count(process.env.BATOPIXEL_PREVIEW_SLOTS, 1);
const BEAT_MS = process.env.BATOPIXEL_BEAT_MS !== undefined && process.env.BATOPIXEL_BEAT_MS !== ""
  ? Math.max(0, Math.floor(Number(process.env.BATOPIXEL_BEAT_MS)) || 0) : (CLOUD ? 10000 : 0);
// 每個人最多排幾份（正在編的不算）。工具頁正常用最多排兩三份；離線版全部請求算同一個人，不設上限
const MAX_WAITING = CLOUD ? 8 : Infinity;
// 一份程式最多編多久（毫秒），超過就連同編譯器開的子程序一起停掉。程式可以讓編譯器在「編譯的時候」做大量計算
// （constexpr、很深的樣板），一份編上幾十秒到幾分鐘（審查時實測）。雲端版整班共用，上限短：最多佔一個槽這麼久；
// 離線版是學員自己的電腦，慢的電腦第一次編比較久，維持原本寬鬆的上限。可用 BATOPIXEL_PREVIEW_TIMEOUT、BATOPIXEL_FW_TIMEOUT 改
const limitMs = (v, dflt) => { const n = Math.floor(Number(v)); return n >= 500 ? n : dflt; };
const PREVIEW_TIMEOUT = limitMs(process.env.BATOPIXEL_PREVIEW_TIMEOUT, CLOUD ? 20000 : 120000);
const FW_TIMEOUT = limitMs(process.env.BATOPIXEL_FW_TIMEOUT, CLOUD ? 90000 : 180000);
// 有無線的程式（魔杖，radioOf）每台電腦第一次編要把無線的函式庫整個編過：147 實測 132 秒，慢的筆電會超過上面的 180 秒。
// 被停掉的話這次寫的檔案會刪掉、下次又從頭來，永遠編不完，所以另外給寬一點的上限（之後每次約 25 秒）
const FW_TIMEOUT_RADIO = limitMs(process.env.BATOPIXEL_FW_TIMEOUT_RADIO, CLOUD ? 240000 : 600000);
const tooSlow = (limit) => `error: 這段程式編譯超過 ${Math.round(limit / 1000)} 秒，編譯站把它停掉了。` +
  "通常是程式在「編譯的時候」做了很大量的計算（constexpr、很深的樣板或巨集）：請 AI 改成在 setup() 裡計算。";
// 誰送來的請求才收（gate.js）
let gate, SITE = null, TUNNEL = { origins: new Set(), hosts: new Set() };
try {
  gate = createGate({ port: PORT, origins: process.env.BATOPIXEL_ORIGINS, classCode: process.env.BATOPIXEL_CLASS_CODE, publicUrl: process.env.BATOPIXEL_PUBLIC_URL });
  TUNNEL = parseOrigins(process.env.BATOPIXEL_ORIGINS);
  if (CLOUD) SITE = parsePublicUrl(process.env.BATOPIXEL_PUBLIC_URL);
} catch (e) { fatal(e.message); }
// 工具頁放在別的網站底下（雲端版、設了 BATOPIXEL_PUBLIC_URL）：舊網址（通道的網域）存在瀏覽器裡的東西搬過去用的交接頁
const HANDOFF = SITE && TUNNEL.origins.size && !TUNNEL.origins.has(SITE.origin) ? [...TUNNEL.origins][0] + "/handoff" : null;
// 歐巴助教（只有雲端版：另一個容器，因為這個容器連不到外面的網路）。離線版、開發版設了也不用
// （巴特 2026-12-06：離線版裝在學員自己的電腦上，不讓它存取歐巴助教的服務）
let OBA_URL = null;
if (process.env.BATOPIXEL_OBA_URL && CLOUD) {
  try { OBA_URL = new URL(process.env.BATOPIXEL_OBA_URL); } catch (_) { fatal("BATOPIXEL_OBA_URL 看不懂：要寫成 http://主機:連接埠"); }
}
// 暫存資料夾依連接埠分開：同一個資料夾開兩個編譯站時，啟動清暫存才不會刪到對方正在編譯的檔案
const TMP = path.join(ROOT, "tmp", String(PORT));
// 韌體照槽分開編（見 compileFirmware）：槽 0 在 tmp/<連接埠>/fw（離線版只有這一個，位置跟以前一樣），其他的在 fw-slot<槽號>。
// 資料夾名稱不能是「fw 加數字」：那是舊版每編一次留一份的樣子，啟動時會被當成舊暫存清掉（build_cleanup.js）
// 有無線的程式（魔杖 #define WAND，見 sketch_prep.js 的 radioOf）另外放在後面加 -radio 的資料夾：兩種輪流在同一個資料夾編的話，
// arduino-cli 每次都把無線的函式庫整個重編（147 實測：沒無線 → 有無線那一次 118 秒，一直編有無線的只要 26 秒）
const fwPlace = (slot, radio) => {
  const tag = (slot ? "fw-slot" + slot : "fw") + (radio ? "-radio" : ""), dir = path.join(TMP, tag);
  // mark＝韌體編到一半的記號（內容＝開始編的時間）：編譯站在編譯中被關掉，下次啟動時補刪那次寫了一半的建置檔案
  return { sketch: path.join(dir, "sketch"), out: path.join(dir, "out"), temp: path.join(dir, "temp"),
           mark: path.join(ROOT, "tmp", PORT + "." + tag + "-compiling") };
};
// 無線上傳的更新程式（兩段式，見 ensureUpdater）：照燈板大小各一個建置資料夾，跟學員作品的分開（FQBN 不同，混著編會一直整個重編）
const updaterPlace = (panel) => {
  const dir = path.join(TMP, "updater-p" + panel);
  return { sketch: path.join(dir, "sketch"), out: path.join(dir, "out"), temp: path.join(dir, "temp"),
           mark: path.join(ROOT, "tmp", PORT + ".updater-p" + panel + "-compiling") };
};
// 同時編好幾份時，每個槽的 arduino-cli 用自己的暫存資料夾（temp）。Windows 上它產生函式原型用的 ctags 會在暫存資料夾開一個
// 名稱不夠獨特的檔案，幾個 ctags 同時起來就撞名：「ctags: cannot open temporary file : File exists」，那一份編譯就失敗
// （147 實測：三份同時編，約三成會有一份失敗）。只有一個槽（離線版）不會同時跑兩個，照舊用系統的暫存資料夾
function fwEnv(place) {
  if (FW_SLOTS < 2) return CLI_ENV;
  fs.rmSync(place.temp, { recursive: true, force: true });       // 上一份留下的暫存順便清掉
  fs.mkdirSync(place.temp, { recursive: true });
  const env = {};
  for (const k of Object.keys(CLI_ENV)) if (!/^(?:tmp|temp|tmpdir)$/i.test(k)) env[k] = CLI_ENV[k];   // Windows 的環境變數不分大小寫
  return Object.assign(env, { TMP: place.temp, TEMP: place.temp, TMPDIR: place.temp });
}
const BUILD_CACHES = buildCacheDirs({ tools: path.join(ROOT, "..", "tools") });
// 啟動時的清理：上次編到一半就被關掉的那一份補刪（FW_MARK）、暫存資料夾清空。
// 一定要等連接埠確定是自己的才做（server.listen 成功之後）：同一個連接埠已經有編譯站在跑時，這裡清的是「它」正在編的檔案——
// 2026-11-30 整套測試在別的對話佔用的 8949 上又開一個站，新站還沒發現連接埠被佔就先清了，對方第一次編魔杖韌體的
// build_opt.h 被刪掉，g++ 回「cannot specify '-o' with '-c', '-S' or '-E' with multiple files」。
function cleanAtStartup() {
  try {
    for (const name of fs.readdirSync(path.join(ROOT, "tmp"))) {
      const m = name.match(/^(\d+)\.fw(?:-slot(\d+))?(-radio)?-compiling$/);
      if (!m || Number(m[1]) !== PORT) continue;
      const place = fwPlace(Number(m[2] || 0), !!m[3]);
      try {
        const since = Number(fs.readFileSync(place.mark, "utf8"));
        const d = since && findBuildDir(BUILD_CACHES, place.sketch);
        if (d) pruneSince(d, since - 2000);
      } catch (_) {}
      fs.rmSync(place.mark, { force: true });
    }
    // 無線上傳的更新程式編到一半被關掉：一樣補刪那次寫了一半的建置檔案
    for (const name of fs.readdirSync(path.join(ROOT, "tmp"))) {
      const m = name.match(/^(\d+)\.updater-p(8|16)-compiling$/);
      if (!m || Number(m[1]) !== PORT) continue;
      const place = updaterPlace(Number(m[2]));
      try {
        const since = Number(fs.readFileSync(place.mark, "utf8"));
        const d = since && findBuildDir(BUILD_CACHES, place.sketch);
        if (d) pruneSince(d, since - 2000);
      } catch (_) {}
      fs.rmSync(place.mark, { force: true });
    }
  } catch (_) {}
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
}

let seq = 0;
// 預覽與韌體各自排隊（韌體慢不擋預覽），規則見 fw_queue.js。回給工具頁的結果帶上用的是第幾個槽
const enqueueFirmware = createFwQueue((code, signal, slot) => compileFirmware(code, signal, slot).then((r) => Object.assign(r, { slot })),
                                      { slots: FW_SLOTS, maxWaiting: MAX_WAITING });
const fwCache = new Map();              // sha1(學員程式＋函式庫) → { bin, app, parts, updater }（app＝sketch.ino.bin，無線版開著才留；
                                        // 無線版開著時 bin、parts 是接上更新程式後的 USB 映像，withUpdater 組好才有）
// 編好的韌體留幾份。雲端版整班共用：太少的話，別人編的會把自己剛編好、還沒下載的那份擠掉
const FW_CACHE_MAX = CLOUD ? 64 : 6;

const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");

// merged.bin 裁掉尾端 0xFF 的 trimFF 在 ota.js（dev/build_updater.js 也要用）

// 錯誤訊息整理成學員（和他的 AI）看得懂的樣子：拿掉色碼、暫存資料夾路徑、編譯指令的回音
function cleanLog(log, dirs) {
  let s = String(log).replace(/\x1b\[[0-9;]*m/g, "");
  for (const d of dirs) for (const v of [d, d.replace(/\\/g, "/")]) s = s.split(v + "\\").join("").split(v + "/").join("");
  s = s.replace(/[A-Za-z]:[\\/][^\r\n:]*?[\\/]sketches[\\/][0-9A-Fa-f]+[\\/]sketch[\\/]/g, "");   // arduino-cli 的建置暫存
  return s.split(/\r?\n/).filter((l) => !/^(Command failed:|emcc: error: ')/.test(l)).join("\n").trim();
}

// 預覽要匯出給網頁的函式（wrapper.cpp 裡標了 EMSCRIPTEN_KEEPALIVE 的那些）
const EXPORTS = ["_bp_tick", "_bp_framebuffer", "_bp_fps", "_bp_width", "_bp_height", "_bp_pin", "_bp_warn",
  "_bp_tilt_set", "_bp_audio_buffer", "_bp_audio_capacity", "_bp_audio_set_rate", "_bp_audio_commit",
  "_bp_audio_level", "_bp_audio_band", "_bp_audio_beat", "_bp_audio_bands", "_bp_audio_sens", "_bp_audio_scale"];

// 預覽：學員的 .ino 補上函式原型（Arduino 編譯時會自動做的事）存成 student.cpp，wrapper.cpp 把它 #include 進來
function compilePreview(code) {
  return new Promise((resolve) => {
    const dir = path.join(TMP, "b" + (++seq));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "student.cpp"), prepareSketch(code), "utf8");
    const out = path.join(dir, "out.js"), deps = path.join(dir, "deps.d");
    // 直接 execFile 呼叫 emcc.py，不經過 shell：
    // cmd /c 對「開頭是引號」的指令有特殊解析規則，會把路徑拆壞。
    // -MD -MF：順便寫出編譯器實際讀了哪些檔案，編完核對（見下面）
    const args = [
      WRAPPER, "-I", dir, "-I", FW, "-O1",
      "-sMODULARIZE=1", "-sEXPORT_NAME=createBatoPixel", "-sSINGLE_FILE=1",
      "-sEXPORTED_FUNCTIONS=" + EXPORTS.join(","),
      "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAPF32", "-MD", "-MF", deps, "-o", out,
    ];
    const t0 = Date.now();
    // 編太久就停掉：emcc 是一支 python 程式，真正在算的是它開的 clang，所以要整串一起停（只停 emcc 的話 clang 會留在背景繼續算）
    let slow = false;
    const timer = setTimeout(() => { slow = true; killTree(child.pid); }, PREVIEW_TIMEOUT);
    const child = execFile(
      EMPY, [EMCC_PY].concat(args),
      // Mac、Linux：自成一個程式群組，停的時候整群一起停
      { maxBuffer: 32 * 1024 * 1024, env: Object.assign({}, process.env, EM_ENV), detached: process.platform !== "win32" },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        let res;
        if (slow) res = { ok: false, log: tooSlow(PREVIEW_TIMEOUT) };
        else if (err) res = { ok: false, log: cleanLog([stderr, stdout, err.message].filter(Boolean).join("\n"), [dir, FW, path.dirname(WRAPPER)]) };
        else {
          // 第二道保險：編出來的東西交給頁面之前，核對編譯器只讀了編譯站自己的檔案（暫存資料夾、函式庫、預覽的外殼、emsdk）。
          // 學員的程式不能讀電腦上的檔案，正常情況在編譯前就被 checkSketch 擋下，走不到這裡
          let strays = null;
          try { strays = outsideDeps(fs.readFileSync(deps, "utf8"), [dir, FW, path.dirname(WRAPPER), EMSDK]); } catch (_) {}
          if (!strays || strays.length) {
            console.error("預覽編譯讀了編譯站以外的檔案，結果不交給頁面：" + (strays ? strays.join("、") : "讀不到相依檔"));
            res = { ok: false, log: "error: 這段程式引用了不能用的檔案，沒有辦法預覽。" };
          } else {
            // 第三道：編出來的東西不能帶學員夾帶的 JavaScript（EM_ASM、EM_JS、emscripten 的網頁功能…，見 preview_guard.js）
            const js = fs.readFileSync(out, "utf8"), bad = checkPreviewJs(js);
            if (bad) { console.error("預覽編出來的東西沒有通過核對，不交給頁面：" + bad.why); res = { ok: false, log: bad.log }; }
            else res = { ok: true, js, ms: Date.now() - t0 };
          }
        }
        fs.rmSync(dir, { recursive: true, force: true });
        resolve(res);
      }
    );
  });
}

// 預覽編譯排隊（離線版一次只跑一個 emcc；雲端版可以同時跑幾個，每份有自己的暫存資料夾）。工具頁按執行送的（bg）只有最新的有用：
// 排隊中的作廢；正在編的照常編完（一份才一兩秒，中途停掉 emcc 可能留下它快取的鎖）。不帶 bg 的（工具頁算縮圖用的）照順序編、不作廢
const enqueuePreview = createFwQueue(compilePreview, { slots: PREVIEW_SLOTS, maxWaiting: MAX_WAITING });

// 快取鍵必須包含函式庫，不能只用學員程式：
// 否則改了 BatoPixel.h（例如色序、腳位）後燒同一段程式，會拿到改之前的舊韌體。
function librarySignature() {
  try { return fs.readFileSync(path.join(FW, "BatoPixel.h"), "utf8"); } catch (_) { return ""; }
}

// 韌體：學員的 .ino 原封不動交給 arduino-cli（它自己會補函式原型），旁邊放一份函式庫。
// 固定放在 station/tmp/<連接埠>/fw/sketch 編：arduino-cli 看 sketch 的位置決定建置資料夾，位置固定就一直用同一個（重開編譯站也一樣）——
// 沿用上次的結果（147：第一次 35 秒、之後約 18 秒），也不會每編一次就在它的快取多一份（舊版每次一份約 18 MB，見 build_cleanup.js）。
// 不用 --build-path：自訂建置資料夾時 arduino-cli 第一次會連 ESP32 核心一起重編（147 上 80 秒）。
// signal 中止（學員已經換了程式，見 fw_queue.js）就停掉整個 arduino-cli 連同它開的編譯器，再刪掉這次寫進建置資料夾的檔案
// （可能只寫了一半；留著的話下次會被當成編好的、連結失敗），之前編好的留著。編到一半編譯站被關掉的，下次啟動時補刪（FW_MARK）。
// 也不用 --clean：它連 ESP32 核心的快取都不用。
// slot＝用第幾個槽（fw_queue.js）：同時編的每一份有自己的 sketch 資料夾（arduino-cli 的建置資料夾也就各自一個，不會互相蓋）。
// 離線版只有槽 0。每個槽第一次編比較久（要建自己的建置資料夾，ESP32 核心是共用的不用重編），之後一樣沿用上次的結果
// 無線版開著（OTA，兩段式）：學員作品照一般的設定編（同一個建置資料夾、同樣快），sketch 資料夾多放 bp_ota_app.h，
// 留著 sketch.ino.bin（送進置物櫃的是這一份；USB 上傳的映像由 withUpdater 接上更新程式再組）
function compileFirmware(code, signal, slot = 0) {
  const radio = radioOf(code), limit = radio ? FW_TIMEOUT_RADIO : FW_TIMEOUT;
  const place = fwPlace(slot, radio), FW_SKETCH = place.sketch, FW_MARK = place.mark;   // arduino-cli 規定：資料夾名稱＝.ino 檔名
  const pruneFwBuild = (since) => { const d = findBuildDir(BUILD_CACHES, FW_SKETCH); if (d) pruneSince(d, since - 2000); };   // 2 秒：檔案時間的精度
  return new Promise((resolve) => {
    // 快取鍵＝學員程式＋函式庫：任一改變都要重編，否則會燒到舊韌體
    // 無線版開著時多編一小段（bp_ota_app.h），一起算進鍵（置物櫃的網址只在更新程式裡，不在作品裡）
    const key = sha1(code + "\0" + librarySignature() + (OTA ? "\0ota-app" : ""));
    const hit = fwCache.get(key);
    if (hit) { resolve({ ok: true, key, ms: 0, cached: true, size: (hit.bin || hit.app).length }); return; }
    if (signal && signal.aborted) { resolve({ ok: false, superseded: true }); return; }
    const out = place.out;
    fs.mkdirSync(FW_SKETCH, { recursive: true });
    fs.rmSync(out, { recursive: true, force: true });  // 這次編失敗時，不能讀到上一次的 merged.bin
    fs.writeFileSync(path.join(FW_SKETCH, "sketch.ino"), code, "utf8");
    fs.copyFileSync(path.join(FW, "BatoPixel.h"), path.join(FW_SKETCH, "BatoPixel.h"));
    // 函式庫看這兩個檔在不在決定要編進什麼（__has_include）：學員作品一定不能有 bp_ota_config.h（那是一段式／更新程式用的，
    // 舊版留在同一個資料夾的也要刪）；bp_ota_app.h 只有無線版開著才放
    fs.rmSync(path.join(FW_SKETCH, "bp_ota_config.h"), { force: true });
    const appHdr = path.join(FW_SKETCH, APP_HEADER);
    if (OTA) fs.writeFileSync(appHdr, appHeader(), "utf8");
    else fs.rmSync(appHdr, { force: true });
    const args = TOOLS.cliArgs.concat(["compile", "--no-color", "--fqbn", FQBN, "--output-dir", out, FW_SKETCH]);
    const t0 = Date.now();
    fs.writeFileSync(FW_MARK, String(t0));
    let stopped = false, slow = false;
    const stop = () => { stopped = true; killTree(child.pid); };
    // 編太久也是整串停掉（arduino-cli 連同它開的編譯器）
    const timer = setTimeout(() => { slow = true; killTree(child.pid); }, limit);
    const child = execFile(
      CLI, args,
      // Mac、Linux：自成一個程式群組，停的時候整群一起停
      { maxBuffer: 32 * 1024 * 1024, env: fwEnv(place), detached: process.platform !== "win32" },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", stop);
        if (stopped || slow) pruneFwBuild(t0);   // 停掉或編太久：這次寫了一半的建置檔案不能留
        fs.rmSync(FW_MARK, { force: true });
        let res;
        if (stopped) {
          res = { ok: false, superseded: true };
        } else if (slow) {
          res = { ok: false, log: tooSlow(limit) };
        } else if (err) {
          res = { ok: false, log: cleanLog((stderr || "") + "\n" + (stdout || ""), [FW_SKETCH]) };
        } else {
          const merged = path.join(out, "sketch.ino.merged.bin");
          if (!fs.existsSync(merged)) {
            res = { ok: false, log: "merged.bin not found（esp32 core 版本行為改變？）" };
          } else {
            let app = null;
            if (OTA) { try { app = fs.readFileSync(path.join(out, "sketch.ino.bin")); } catch (_) {} }
            const big = app && appTooBig(app.length);
            if (OTA && !app) res = { ok: false, log: "編好了卻找不到 sketch.ino.bin（esp32 核心的版本行為改變？）" };
            else if (big) res = { ok: false, log: big };
            else {
              // 無線版開著：USB 上傳的映像（bin）要等接上更新程式才有（withUpdater），這裡先只留作品
              const bin = OTA ? null : Buffer.from(trimFF(fs.readFileSync(merged)));
              fwCache.set(key, OTA ? { bin, app } : { bin });
              while (fwCache.size > FW_CACHE_MAX) fwCache.delete(fwCache.keys().next().value);
              res = { ok: true, key, ms: Date.now() - t0, size: (bin || app).length };
            }
          }
        }
        resolve(res);
      }
    );
    if (signal) signal.addEventListener("abort", stop, { once: true });
  });
}

// ── 無線上傳（兩段式）：更新程式 ─────────────────────────────────────────
// 固定內容的 sketch（ota.js 的 updaterSketch），照燈板大小（PANEL 8／16，更新模式的畫面不一樣）各編一份：
// OTA_FQBN、sketch 資料夾放 bp_ota_config.h（置物櫃的網址）與 partitions.csv（兩段式的分割表）。
// 結果（裁掉尾端 0xFF 的 merged.bin：開機程式、分割表、otadata、更新程式）留在記憶體，也存一份在 station/tmp/ota-updater/
// （各連接埠的編譯站共用、重開編譯站不用重編）。鍵＝函式庫＋sketch＋分割表＋FQBN＋置物櫃網址（ota.js 的 updaterKey）：任一個變了才重編。
// 找的順序：記憶體 → station/tmp/ota-updater/ → repo 附的 station/updater/（node dev/build_updater.js 產生，學員的電腦靠它不用現編）→ 自己編。
// 不排進韌體的佇列（不會被學員換程式取消，同一份同時只編一次）；第一次要把無線的函式庫整個編過（147 約 2–3 分鐘）
const UPDATER_DIR = path.join(ROOT, "tmp", "ota-updater");
const BUNDLED_UPDATER_DIR = path.join(ROOT, "updater");
const updCache = new Map(), updBuilding = new Map();
const updaterKey = (panel) => updaterKeyOf(librarySignature(), panel, OTA ? OTA.url : "");
// 回 { ok, merged, ms }；編不過回 { ok:false, log }
function ensureUpdater(panel) {
  const key = updaterKey(panel), file = path.join(UPDATER_DIR, "p" + panel + "-" + key + ".bin");
  if (updCache.has(key)) return Promise.resolve({ ok: true, merged: updCache.get(key), ms: 0 });
  try { const m = fs.readFileSync(file); updCache.set(key, m); return Promise.resolve({ ok: true, merged: m, ms: 0 }); } catch (_) {}
  const b = bundledUpdater(BUNDLED_UPDATER_DIR, panel, key);
  if (b) { updCache.set(key, b); return Promise.resolve({ ok: true, merged: b, ms: 0, bundled: true }); }
  if (updBuilding.has(key)) return updBuilding.get(key);
  const place = updaterPlace(panel);
  const job = new Promise((resolve) => {
    fs.rmSync(place.sketch, { recursive: true, force: true });
    fs.mkdirSync(place.sketch, { recursive: true });
    fs.rmSync(place.out, { recursive: true, force: true });
    fs.rmSync(place.temp, { recursive: true, force: true });
    fs.mkdirSync(place.temp, { recursive: true });
    fs.writeFileSync(path.join(place.sketch, "sketch.ino"), updaterSketch(panel), "utf8");
    fs.copyFileSync(path.join(FW, "BatoPixel.h"), path.join(place.sketch, "BatoPixel.h"));
    fs.writeFileSync(path.join(place.sketch, "bp_ota_config.h"), configHeader(OTA.url), "utf8");
    fs.writeFileSync(path.join(place.sketch, "partitions.csv"), PARTITIONS_CSV, "utf8");
    // 自己的暫存資料夾：可能跟學員作品同時在編（不在同一條佇列），ctags 的暫存檔才不會撞名（見 fwEnv）
    const env = {};
    for (const k of Object.keys(CLI_ENV)) if (!/^(?:tmp|temp|tmpdir)$/i.test(k)) env[k] = CLI_ENV[k];
    Object.assign(env, { TMP: place.temp, TEMP: place.temp, TMPDIR: place.temp });
    const args = TOOLS.cliArgs.concat(["compile", "--no-color", "--fqbn", OTA_FQBN, "--output-dir", place.out, place.sketch]);
    const t0 = Date.now();
    fs.writeFileSync(place.mark, String(t0));
    let slow = false;
    const timer = setTimeout(() => { slow = true; killTree(child.pid); }, FW_TIMEOUT_RADIO);
    console.log(`  無線上傳：編更新程式（${panel}×${panel}，第一次要幾分鐘）…`);
    const child = execFile(CLI, args, { maxBuffer: 32 * 1024 * 1024, env, detached: process.platform !== "win32" }, (err, stdout, stderr) => {
      clearTimeout(timer);
      if (slow) { const d = findBuildDir(BUILD_CACHES, place.sketch); if (d) pruneSince(d, t0 - 2000); }
      fs.rmSync(place.mark, { force: true });
      if (slow) { resolve({ ok: false, log: "error: 無線上傳的更新程式編太久，編譯站把它停掉了：再按一次試試" }); return; }
      if (err) {
        resolve({ ok: false, log: "error: 無線上傳的更新程式編不過（不是你的程式的問題，請找老師）：\n" + cleanLog((stderr || "") + "\n" + (stdout || ""), [place.sketch]) });
        return;
      }
      let merged;
      try { merged = Buffer.from(trimFF(fs.readFileSync(path.join(place.out, "sketch.ino.merged.bin")))); }
      catch (_) { resolve({ ok: false, log: "error: 更新程式的 merged.bin 不見了（esp32 核心的版本行為改變？）" }); return; }
      updCache.set(key, merged);
      try {
        fs.mkdirSync(UPDATER_DIR, { recursive: true });
        // 同一種燈板的舊版刪掉；先寫暫存檔再改名，別的編譯站同時來讀也不會讀到一半
        for (const n of fs.readdirSync(UPDATER_DIR)) if (n.startsWith("p" + panel + "-") && n !== path.basename(file)) fs.rmSync(path.join(UPDATER_DIR, n), { force: true });
        fs.writeFileSync(file + "." + PORT + ".tmp", merged);
        fs.renameSync(file + "." + PORT + ".tmp", file);
      } catch (_) {}
      const ms = Date.now() - t0;
      console.log(`  無線上傳：更新程式（${panel}×${panel}）編好了，${(ms / 1000).toFixed(1)} 秒，${merged.length.toLocaleString()} 位元組`);
      resolve({ ok: true, merged, ms });
    });
  }).finally(() => updBuilding.delete(key));
  updBuilding.set(key, job);
  return job;
}
// USB 上傳：學員作品（韌體佇列編好的結果 r）接上更新程式，組成 usbImage 的映像，放回同一筆快取（/firmware/<key> 給的就是它）。
// 回給工具頁的多帶 parts（各段的位址、大小、kind、md5、sha256：工具頁照著分段寫，燈板上已經一樣的段落不寫，見 ota.js 的 usbImage）
async function withUpdater(r, code) {
  if (!OTA || !r.ok) return r;
  const hit = fwCache.get(r.key);
  if (!hit || !hit.app) return { ok: false, log: "韌體快取不存在，請重新編譯" };
  const panel = panelOf(code) === 8 ? 8 : 16, uk = updaterKey(panel);
  if (hit.bin && hit.parts && hit.updater === uk) return Object.assign({}, r, { size: hit.bin.length, parts: hit.parts });
  const u = await ensureUpdater(panel);
  if (!u.ok) return { ok: false, log: u.log };
  let img;
  try { img = usbImage(u.merged, hit.app); } catch (e) { return { ok: false, log: "error: " + e.message }; }
  Object.assign(hit, { bin: img.bin, parts: img.parts, updater: uk });
  return Object.assign({}, r, { size: img.bin.length, parts: img.parts, ms: (r.ms || 0) + u.ms });
}

// 停掉一個程式和它開的所有子程式（arduino-cli 會再開好幾個編譯器）
function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
  else { try { process.kill(-pid, "SIGKILL"); } catch (_) { try { process.kill(pid, "SIGKILL"); } catch (_) {} } }
}

function readBody(req, cb) {
  const chunks = [];
  let size = 0;
  req.on("data", (c) => {
    size += c.length;
    if (size > 1e6) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on("end", () => cb(Buffer.concat(chunks).toString("utf8")));
}

// 讀二進位的內容（匯入的 zip）。超過 limit 就不留、把剩下的讀完後回 null（讓呼叫的人回一個看得懂的錯誤）；
// 大到離譜（超過 limit 的 4 倍）直接切斷連線
function readBodyRaw(req, limit, cb) {
  const chunks = [];
  let size = 0, over = false;
  req.on("data", (c) => {
    size += c.length;
    if (size > limit * 4) { req.destroy(); return; }
    if (size > limit) { over = true; chunks.length = 0; return; }
    chunks.push(c);
  });
  req.on("end", () => cb(over ? null : Buffer.concat(chunks)));
}

function json(res, obj, codeNum) {
  res.writeHead(codeNum || 200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

// ── 範例庫 ───────────────────────────────────────────────────────────
// 內容就是 examples/8x8、examples/16x16 資料夾（規則見 catalog.js）：子資料夾＝分類，.ino 檔名＝卡片標題，
// 檔頭 `// @desc 一句話` ＝卡片說明。每次請求都重掃，學員（或他的 AI）新增的檔案重新整理頁面就出現。
const EXAMPLES = path.resolve(ROOT, "..", "examples");

// 縮圖：官方範例在 .ino 旁邊有同名 .png（examples/build_thumbs.js 產生）就直接用。
// 沒有的（學員的範例、AI 直接寫進資料夾的）由工具頁算：編譯站只負責編譯，工具頁在瀏覽器的沙箱裡把預覽跑一遍、
// 排成縮圖再 PUT 上來，存進 station/cache/thumbs，下次開頁直接用。
// 編譯站自己不算縮圖：算縮圖要把那份程式跑一遍，而學員的程式（包含別人給的 zip）可以夾帶 JavaScript，
// 在這裡跑等於讓它在這台電腦上執行任意指令。瀏覽器的沙箱碰不到電腦上的檔案。
// 快取鍵＝程式內容＋函式庫，程式改了自動換新（舊的那張就不再給）。
const THUMB_CACHE = path.join(ROOT, "cache", "thumbs");
const THUMB_MAX = 200 * 1024;                 // 上傳的縮圖上限；16×16、28 格的 PNG 實際只有幾 KB
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// 範例檔的縮圖在哪：{ sib: 旁邊那張官方縮圖（沒有就是 null）, key, cached: 快取檔的路徑 }
function thumbPlace(file) {
  const sib = file.replace(/\.ino$/i, ".png");
  if (fs.existsSync(sib)) return { sib, key: null, cached: null };
  const key = sha1(fs.readFileSync(file, "utf8") + "\0" + librarySignature());
  return { sib: null, key, cached: path.join(THUMB_CACHE, key + ".png") };
}
function readThumb(file) {
  const t = thumbPlace(file);
  const f = t.sib || (CLOUD ? null : t.cached);          // 雲端版只有官方範例旁邊的那張（自己的範例不在主機上，縮圖也不在）
  try { return fs.readFileSync(f); } catch (_) { return null; }
}

// 工具頁上傳算好的縮圖。只收「這個範例現在這份程式」的（k＝清單給的 thumbKey），格式與尺寸要對：
// PNG、8 位元 RGB 或 RGBA、高＝燈板的格數、寬＝高 × 縮圖的格數
function saveThumb(id, k, png) {
  const file = resolveExample(EXAMPLES, id);
  if (!file) return { status: 404, ok: false, error: "找不到這個範例" };
  const t = thumbPlace(file);
  if (t.sib) return { status: 403, ok: false, error: "官方範例的縮圖不能換" };
  if (typeof k !== "string" || k !== t.key) return { status: 409, ok: false, error: "這個範例的程式已經改過了，縮圖要重算" };
  // 燈板格數看範例放在哪個尺寸的資料夾（id 的第一段），不去解析程式：#define PANEL (8) 這種寫法編得過但解析不出來
  const n = Number(Object.keys(SIZE_DIRS).find((size) => String(id).startsWith(SIZE_DIRS[size] + "/")));
  const okPng = png.length >= 33 && png.subarray(0, 8).equals(PNG_MAGIC) && png.readUInt32BE(8) === 13 && png.toString("latin1", 12, 16) === "IHDR" &&
    png[24] === 8 && (png[25] === 2 || png[25] === 6) && png[28] === 0;
  if (!okPng) return { status: 400, ok: false, error: "縮圖要是 PNG（8 位元 RGB 或 RGBA）" };
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (!n || h !== n || w !== n * THUMB_FRAMES) return { status: 400, ok: false, error: `縮圖的尺寸要是 ${(n || 0) * THUMB_FRAMES}×${n || 0}（收到 ${w}×${h}）` };
  fs.mkdirSync(THUMB_CACHE, { recursive: true });
  const tmp = t.cached + "." + process.pid + ".tmp";      // 先寫暫存再改名：另一個編譯站同時在讀也不會讀到一半
  fs.writeFileSync(tmp, png);
  fs.renameSync(tmp, t.cached);
  return { status: 200, ok: true };
}

// ── 新增範例（工具頁「＋ 新增範例」）─────────────────────────────────────
// 能不能存成範例：名稱能不能用、燈板尺寸對不對。回 { status, ok:false, error }，或 { ok:true, size, name, code（整理過換行的）, overwrite }。
// 離線版接著存檔（saveExample）；雲端版的工具頁只問這個（POST /examples/check），過了自己存進瀏覽器——兩邊的規則是同一份
function checkExample(body) {
  let b;
  try { b = JSON.parse(body); } catch (_) { return { status: 400, ok: false, error: "格式錯誤" }; }
  if (!b || typeof b !== "object") return { status: 400, ok: false, error: "格式錯誤" };
  const size = b.size;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const code = typeof b.code === "string" ? b.code : "";
  if (!SIZE_DIRS[size]) return { status: 400, ok: false, error: "燈板只能是 8×8 或 16×16" };
  const bad = validName(name);
  if (bad) return { status: 400, ok: false, error: bad };
  if (!code.trim()) return { status: 400, ok: false, error: "編輯區是空的，沒有程式可以存" };
  const p = panelOf(code);
  if (p == null) return { status: 400, ok: false, error: `程式最前面要寫 #define PANEL ${size}，才知道是哪一種燈板的範例` };
  if (p !== size) return { status: 400, ok: false, error: `這段程式是 ${p}×${p} 燈板的（#define PANEL ${p}），不能存到 ${size}×${size} 的範例；要存請先切換到 ${p}×${p}` };
  return { ok: true, size, name, code: normalize(code), overwrite: b.overwrite === true };
}

// 把編輯區的程式存到 examples/<尺寸>/我的範例/<名稱>.ino。只會寫進「我的範例」，官方範例不會被蓋掉。
function saveExample(body) {
  const c = checkExample(body);
  if (!c.ok) return c;
  const dir = path.join(EXAMPLES, SIZE_DIRS[c.size], MY_DIR);
  const file = path.join(dir, c.name + ".ino");
  if (fs.existsSync(file) && !c.overwrite) return { status: 409, ok: false, error: "已經有同名的範例" };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, c.code, "utf8");
  return { status: 200, ok: true, id: exampleId(EXAMPLES, file) };
}

// 這個範例檔是不是在「我的範例」裡。用解析後的實際路徑判斷（8x8/我的範例/../1_基本/… 這種 id 會繞到官方範例）
function inMyDir(file) {
  const rel = path.relative(EXAMPLES, file).split(path.sep);    // [尺寸資料夾, 我的範例, …, 檔名]
  return rel.length >= 3 && rel[1] === MY_DIR;
}
// 雲端版不存任何人的東西：主機的「我的範例」資料夾裡就算有檔案（不該有），也當成不存在
const shownExample = (id) => { const f = resolveExample(EXAMPLES, id); return f && !(CLOUD && inMyDir(f)) ? f : null; };
const NO_SAVE = "雲端版不把範例存在主機上：自己的範例存在你這台電腦的瀏覽器裡。看到這個訊息請重新整理頁面再試";

// ── 改自己的範例（工具頁「💾 存回」「🗑 刪除」）：只能動「我的範例」裡的，官方範例不會被改到 ──
function myExample(id) {
  const f = resolveExample(EXAMPLES, id);
  if (!f) return { status: 404, error: "找不到這個範例" };
  if (!inMyDir(f)) return { status: 403, error: "官方範例不能改也不能刪；要改請按「＋ 新增範例」存成自己的範例" };
  const size = Number(Object.keys(SIZE_DIRS).find((k) => SIZE_DIRS[k] === path.relative(EXAMPLES, f).split(path.sep)[0]));
  return { file: f, size };
}

function updateExample(id, code) {
  const m = myExample(id);
  if (m.error) return { status: m.status, ok: false, error: m.error };
  if (!code.trim()) return { status: 400, ok: false, error: "編輯區是空的，沒有程式可以存" };
  const p = panelOf(code);
  if (p == null) return { status: 400, ok: false, error: `程式最前面要寫 #define PANEL ${m.size}，才知道是哪一種燈板的範例` };
  if (p !== m.size) return { status: 400, ok: false, error: `這段程式是 ${p}×${p} 燈板的（#define PANEL ${p}），不能存回 ${m.size}×${m.size} 的範例；要存請切換到 ${p}×${p} 再按「＋ 新增範例」` };
  fs.writeFileSync(m.file, normalize(code), "utf8");
  return { status: 200, ok: true, id };
}

function deleteExample(id) {
  const m = myExample(id);
  if (m.error) return { status: m.status, ok: false, error: m.error };
  fs.unlinkSync(m.file);
  return { status: 200, ok: true };
}

function serveExamples(req, res, url, query) {
  if (url === "/examples") {
    const size = Number(query.get("size"));
    if (!SIZE_DIRS[size]) { json(res, { ok: false, error: "size 只能是 8 或 16" }, 400); return true; }
    // thumbKey：沒有官方縮圖的範例才有。工具頁拿不到縮圖（404）時自己算，上傳時帶這把鑰匙（見 saveThumb）
    // 雲端版只列官方範例：自己的範例在學員的瀏覽器裡，由工具頁接在清單後面
    json(res, listExamples(EXAMPLES, size).filter((e) => !(CLOUD && e.mine)).map((e) => {
      const item = { id: e.id, title: e.title, desc: e.desc, category: e.category, mine: e.mine,
                     thumb: "thumb?id=" + encodeURIComponent(e.id) };   // 相對路徑：雲端版的工具頁在 /babit/online/ 底下
      let key = null;
      try { key = thumbPlace(e.file).key; } catch (_) {}        // 剛好被刪掉的檔案：當成沒有鑰匙
      if (key) item.thumbKey = key;
      return item;
    }));
    return true;
  }
  if (url === "/example") {
    const f = shownExample(query.get("id"));
    if (!f) { res.writeHead(404); res.end("no such example"); return true; }
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(fs.readFileSync(f));
    return true;
  }
  if (url === "/thumb") {
    const f = shownExample(query.get("id"));
    const png = f ? readThumb(f) : null;                       // 只讀現成的圖；沒有就是 404，由工具頁算（見上面縮圖那一段）
    if (!png) { res.writeHead(404); res.end(); return true; }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
    res.end(png);
    return true;
  }
  return false;
}

// ── 現在是哪個部署目標、哪一版（GET /version）──────────────────────────────
// 開發的 repo 每次問 git（commit、有沒有還沒 commit 的修改會變），2 秒內不重問；有版本檔的（離線版、雲端版的映像）不用問 git
let versionNow = null, versionAt = 0;
function currentVersion() {
  if (!versionNow || Date.now() - versionAt > 2000) {
    versionAt = Date.now();
    versionNow = resolveVersion({ file: VERSION_FILE, envTarget: process.env.BATOPIXEL_TARGET, git: () => gitInfo(REPO) });
  }
  return versionNow;
}

// ── 交接頁（GET /handoff）─────────────────────────────────────────────
// 雲端版 2026-12-13 從 https://online.bato.tw 搬到 https://bato.tw/babit/online/：瀏覽器的儲存空間照網站分開，舊網址存的「我的範例」
// （IndexedDB babit 的 examples）與草稿（localStorage babit.draft）新網址讀不到。工具頁在新網址第一次打開、自己還沒有資料時，
// 用隱藏的 iframe 載入舊網址的這一頁：它讀自己的儲存空間，用 postMessage 只傳給新網址的網站。兩個網域是同一個 site（bato.tw），
// Chrome 的儲存分割不會把 iframe 裡的舊網址換成另一份空的儲存空間。舊的資料不刪（只讀）；沒有 babit 這個資料庫就不建
function handoffPage(to) {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>Babit 交接</title></head><body><script>
(async () => {
  const out = { babitHandoff: 1, examples: [], draft: null };
  try { out.draft = localStorage.getItem("babit.draft"); } catch (_) {}
  try {
    const has = indexedDB.databases ? (await indexedDB.databases()).some((d) => d.name === "babit") : true;
    if (has) out.examples = await new Promise((ok) => {
      const q = indexedDB.open("babit");
      q.onupgradeneeded = () => q.transaction.abort();           // 沒有這個資料庫：不建
      q.onsuccess = () => {
        try { const g = q.result.transaction("examples").objectStore("examples").getAll(); g.onsuccess = () => ok(g.result || []); g.onerror = () => ok([]); }
        catch (_) { ok([]); }
      };
      q.onerror = q.onblocked = () => ok([]);
    });
  } catch (_) {}
  if (parent !== window) parent.postMessage(out, ${JSON.stringify(to)});
})();
</script></body></html>`;
}

// ── 編譯的回應 ───────────────────────────────────────────────────────
// 編譯站忙的時候要排隊，編韌體本身也要幾秒到幾十秒。雲端版先把回應的開頭送出去，之後每隔 BEAT_MS 送一個空白：
// 中間的代理伺服器（Cloudflare 等 100 秒沒收到資料就切斷）才不會以為斷線。JSON 前面的空白不影響解析。
// BEAT_MS 是 0（開發版、離線版）就跟以前一樣，等到結果一次回。
function replyCompile(req, res, kind, queued) {
  const t0 = Date.now();
  let beat = null;
  if (BEAT_MS) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(" "); }, BEAT_MS);
    res.on("close", () => clearInterval(beat));
  }
  queued.then((r) => {
    if (r.busy) r = Object.assign({}, r, { error: "編譯站現在很忙，等幾秒再按一次" });   // 這個人排隊的份數到上限（fw_queue.js）
    if (CLOUD) {                                                 // 主機上看得到每一份編了多久、等了多久（docker logs）
      const how = r.ok ? (r.cached ? "快取" : "ok") : r.superseded ? "作廢" : r.busy ? "忙" : "錯誤";
      console.log(`${new Date().toISOString().slice(11, 19)}Z ${kind} ${(clientOf(req) || "-").slice(0, 8)} ${how} 共 ${Date.now() - t0}ms` +
                  (r.ms != null ? `（編 ${r.ms}ms）` : "") + (r.slot != null ? ` 槽${r.slot}` : ""));
    }
    if (beat) { clearInterval(beat); res.end(JSON.stringify(r)); }
    else json(res, r);
  });
}

// ── 無線上傳（試做）─────────────────────────────────────────────────────
// 編好的韌體走同一條排隊（燒錄用的那一條，不作廢），編好之後從快取拿 sketch.ino.bin 交給 ota.js 送進置物櫃
// 編譯站編號（ota.js 的 loadStationId）：local/station_id.txt，只產生一次；讀寫不了就用這次執行期間的。沒開無線版就不產生。
// 測試用 BABIT_STATION_ID_FILE 換成暫存檔
const STATION_ID_FILE = process.env.BABIT_STATION_ID_FILE ? path.resolve(process.env.BABIT_STATION_ID_FILE) : path.join(REPO, "local", "station_id.txt");
const STATION_ID = OTA ? loadStationId({
  read: () => fs.readFileSync(STATION_ID_FILE, "utf8"),
  write: (text) => { fs.mkdirSync(path.dirname(STATION_ID_FILE), { recursive: true }); fs.writeFileSync(STATION_ID_FILE, text, "utf8"); },
}).id : "";
const ota = createOta({
  config: OTA,
  stationId: STATION_ID,
  // 雲端版不能從工具頁輸入代碼（代碼在主機上，全班共用）
  askCode: !CLOUD,
  saveCode: (code) => {
    fs.mkdirSync(path.dirname(OTA_CODE_FILE), { recursive: true });
    fs.writeFileSync(OTA_CODE_FILE, code + "\n", "utf8");
  },
  compileApp: (code, client) => enqueueFirmware(code, false, client).then((r) => {
    if (!r.ok) return r;
    const hit = fwCache.get(r.key);
    return Object.assign({}, r, { app: hit && hit.app });
  }),
});

// ── 歐巴助教 ─────────────────────────────────────────────────────────
// 在主機內部轉給歐巴助教的容器（cloud/oba/server.js）。課堂代碼在這之前已經由 gate.js 檢查過；
// 只有一個代碼（巴特 2026-12-06）：歐巴助教不再另外把關，只轉學員代號（課堂代碼、舊版工具頁送的歐巴代碼都不轉）。回答要等一兩分鐘：跟編譯一樣先回 200、持續送空白
// （中間的 Cloudflare 等太久沒有資料會切斷），最後才送回答
function obaRequest(method, p, headers, body, cb) {
  let done = false;
  const finish = (j, status) => { if (!done) { done = true; cb(j, status); } };
  const r = http.request({ hostname: OBA_URL.hostname, port: OBA_URL.port || 80, method, path: p, headers, timeout: 6 * 60 * 1000 }, (up) => {
    const chunks = [];
    up.on("data", (c) => chunks.push(c));
    up.on("end", () => {
      let j = null;
      try { j = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) {}
      finish(j, up.statusCode);
    });
    up.on("error", () => finish(null, 502));
  });
  r.on("timeout", () => r.destroy(new Error("歐巴助教太久沒有回應")));
  r.on("error", () => finish(null, 502));
  if (body != null) r.write(body);
  r.end();
}
function obaStatus(res) {
  if (!OBA_URL) { json(res, { ok: true, enabled: false }); return; }
  obaRequest("GET", "/status", {}, null, (j) => json(res, { ok: true, enabled: Boolean(j && j.enabled) }));
}
function obaChat(req, res) {
  readBodyRaw(req, 256 * 1024, (buf) => {
    if (!OBA_URL) { json(res, { ok: false, error: "歐巴助教沒有開，請找老師" }); return; }
    if (!buf) { json(res, { ok: false, error: "送來的內容太大" }, 413); return; }
    let beat = null;
    if (BEAT_MS) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
      res.flushHeaders();
      beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(" "); }, BEAT_MS);
      res.on("close", () => clearInterval(beat));
    }
    const headers = { "Content-Type": "application/json; charset=utf-8", "Content-Length": buf.length };
    if (typeof req.headers["x-babit-client"] === "string") headers["x-babit-client"] = req.headers["x-babit-client"];
    obaRequest("POST", "/chat", headers, buf, (j, status) => {
      const r = j || { ok: false, error: "連不上歐巴助教，等一下再問一次（還是不行就找老師）" };
      if (beat) { clearInterval(beat); res.end(JSON.stringify(r)); }
      else json(res, r, j ? status : 502);
    });
  });
}

// 一個請求出錯不能拖垮整個編譯站：沒接住的例外在這裡變成 500（已經開始回應的就直接結束），編譯站繼續服務
const server = http.createServer((req, res) => {
  try { handle(req, res); }
  catch (e) {
    console.error("請求處理出錯：" + req.method + " " + req.url + "\n" + ((e && e.stack) || e));
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(res.headersSent && res.writableEnded ? undefined : JSON.stringify({ ok: false, error: "編譯站內部錯誤" }));
  }
});

function handle(req, res) {
  let u;
  try { u = new URL(req.url, "http://localhost"); } catch (_) { u = null; }
  // 網址要是「/路徑?參數」的原樣：絕對網址、帶 .. 或 . 的路徑（會被整理成別的路徑）都不收
  if (!u || u.pathname !== req.url.split("?")[0]) { json(res, { ok: false, error: "網址格式不對" }, 400); return; }
  // 誰送來的請求才收（gate.js）：只給這台電腦上的工具頁；雲端版另外收對外的網址，會花力氣的請求要帶課堂代碼
  const no = gate(req);
  if (no) { const { status, ...rest } = no; req.resume(); json(res, Object.assign({ ok: false }, rest), status); return; }
  const url = u.pathname;
  if (req.method === "GET" && url === "/version") {
    currentVersion().then((v) => {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(HANDOFF ? Object.assign({}, v, { handoff: HANDOFF }) : v));   // handoff：舊網址的交接頁（見 handoffPage）
    });
    return;
  }
  if (req.method === "GET" && url === "/handoff" && HANDOFF) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff",
                         "Content-Security-Policy": `frame-ancestors ${SITE.origin}; default-src 'none'; script-src 'unsafe-inline'` });
    res.end(handoffPage(SITE.origin));
    return;
  }
  // 雲端版不存任何人的東西（存範例、改範例、刪範例、上傳縮圖）
  if (CLOUD && ((url === "/example" && (req.method === "PUT" || req.method === "DELETE")) ||
                (url === "/examples" && req.method === "POST") || (url === "/thumb" && req.method === "PUT"))) {
    req.resume();
    json(res, { ok: false, error: NO_SAVE }, 403);
    return;
  }
  if (req.method === "GET" && (url === "/" || url === "/index.html")) {
    // 工具頁搬到別的網站底下（BATOPIXEL_PUBLIC_URL）：直接開通道網域的頁面（不是官網的 Worker 轉來的，沒有 X-Babit-Via）轉過去。
    // 只看通道的網域：主機自己（localhost）的健康檢查照常拿到頁面。#c=課堂代碼 這種 # 後面的部分瀏覽器轉址時會自己帶著
    if (SITE && !req.headers["x-babit-via"] && TUNNEL.hosts.has(String(req.headers.host || "").toLowerCase())) {
      res.writeHead(302, { Location: SITE.url, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
      res.end();
      return;
    }
    // 工具頁不能被別的網站框進去（iframe）：框它的網站可以把頁面裡的縮圖沙箱換成自己的頁面，攔走送進沙箱的東西、回傳假縮圖。
    // COOP：別的網站開的視窗也拿不到這一頁的控制權。noindex：雲端版在官網底下，不給搜尋引擎收
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY", "X-Robots-Tag": "noindex",
                         "Content-Security-Policy": "frame-ancestors 'none'", "Cross-Origin-Opener-Policy": "same-origin",
                         "X-Content-Type-Options": "nosniff" });
    res.end(fs.readFileSync(path.join(ROOT, "app.html")));
    return;
  }
  if (req.method === "GET" && serveExamples(req, res, url, u.searchParams)) return;
  if (req.method === "GET" && url === "/debug-sketch") {
    fs.readFile(path.join(ROOT, "..", "firmware", "panel_tests", "sensors.ino"), (err, buf) => {
      if (err) { res.writeHead(404); res.end("sensors.ino not found"); return; }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(buf);
    });
    return;
  }
  if (req.method === "GET" && url === "/ai-guide") {
    fs.readFile(path.join(ROOT, "..", "AGENTS.md"), (err, buf) => {
      if (err) { res.writeHead(404); res.end("AGENTS.md not found"); return; }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(buf);
    });
    return;
  }

  if (req.method === "GET" && url.startsWith("/vendor/")) {
    // 只給 station/vendor 資料夾裡現有的檔案（照清單比對名稱，不拿請求的字串去組路徑）
    const name = url.slice("/vendor/".length);
    const have = fs.readdirSync(path.join(ROOT, "vendor"), { withFileTypes: true }).some((e) => e.isFile() && e.name === name);
    if (!have) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    res.end(fs.readFileSync(path.join(ROOT, "vendor", name)));
    return;
  }
  if (req.method === "GET" && url.startsWith("/firmware/")) {
    const key = url.slice("/firmware/".length);
    const hit = fwCache.get(key);
    if (!hit || !hit.bin) { json(res, { ok: false, log: "韌體快取不存在，請重新編譯" }, 404); return; }
    res.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Length": hit.bin.length });
    res.end(hit.bin);
    return;
  }
  if ((req.method === "PUT" || req.method === "DELETE") && url === "/example") {
    const id = u.searchParams.get("id");
    const reply = (fn) => {
      let r;
      try { r = fn(); } catch (e) { r = { status: 500, ok: false, error: (req.method === "PUT" ? "存回" : "刪除") + "失敗：" + e.message }; }
      const { status, ...rest } = r;
      json(res, rest, status);
    };
    if (req.method === "PUT") readBody(req, (code) => reply(() => updateExample(id, code)));
    else reply(() => deleteExample(id));
    return;
  }
  if (req.method === "POST" && url === "/examples") {
    readBody(req, (body) => {
      let r;
      try { r = saveExample(body); } catch (e) { r = { status: 500, ok: false, error: "存檔失敗：" + e.message }; }
      const { status, ...rest } = r;
      json(res, rest, status);
    });
    return;
  }
  if (req.method === "POST" && url === "/examples/check") {
    readBody(req, (body) => {
      let c;
      try { c = checkExample(body); } catch (e) { c = { status: 500, ok: false, error: "檢查失敗：" + e.message }; }
      json(res, c.ok ? { ok: true, name: c.name, code: c.code } : { ok: false, error: c.error }, c.ok ? 200 : c.status);
    });
    return;
  }
  if (req.method === "PUT" && url === "/thumb") {
    readBodyRaw(req, THUMB_MAX, (png) => {
      if (!png) { json(res, { ok: false, error: "縮圖太大" }, 413); return; }
      let r;
      try { r = saveThumb(u.searchParams.get("id"), u.searchParams.get("k"), png); }
      catch (e) { r = { status: 500, ok: false, error: "存縮圖失敗：" + e.message }; }
      const { status, ...rest } = r;
      json(res, rest, status);
    });
    return;
  }
  if (req.method === "POST" && url === "/export/arduino") {
    readBody(req, (code) => {
      const bad = checkSketch(code);
      if (bad) { json(res, { ok: false, error: bad }, 400); return; }
      const name = u.searchParams.get("name") || exportName(new Date(), 1);
      const why = validSketchName(name);
      if (why) { json(res, { ok: false, error: why }, 400); return; }
      // title：匯出當時那張範例卡片的名稱（可省略）。寫進 README.txt，匯入時讀回來；不能當範例名稱的 packSketch 會略過
      let zip;
      try { zip = packSketch({ name, code, title: u.searchParams.get("title") || "" }); }
      catch (e) { json(res, { ok: false, error: "匯出失敗：" + e.message }, 500); return; }
      res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": zip.length,
                           "Content-Disposition": `attachment; filename="${name}.zip"`, "Cache-Control": "no-store" });
      res.end(zip);
    });
    return;
  }
  if (req.method === "POST" && url === "/import/arduino") {
    readBodyRaw(req, 2 * 1024 * 1024, (buf) => {
      if (!buf) { json(res, { ok: false, error: "檔案太大（上限 2 MB）：請選從 Babit 工具匯出的 zip" }, 413); return; }
      let r;
      try { r = unpackSketch(buf); } catch (e) { json(res, { ok: false, error: e.message }, 400); return; }
      json(res, Object.assign({ ok: true }, r));
    });
    return;
  }
  if (req.method === "GET" && url === "/ota/config") { json(res, ota.configReply()); return; }
  // 學員輸入的代碼（只給這台電腦的工具頁：gate.js 已經擋掉別的網站送來的；雲端版不開）
  if (req.method === "POST" && url === "/ota/code") {
    if (CLOUD) { req.resume(); json(res, { ok: false, error: "雲端版不能輸入代碼" }, 403); return; }
    readBody(req, (text) => {
      ota.setCode(text.slice(0, 1000)).then((r) => json(res, r), () => json(res, { ok: false, error: "編譯站內部錯誤" }, 500));
    });
    return;
  }
  if (req.method === "GET" && url === "/ota/status") {
    // 雲端版：問進度也要課堂代碼（gate.js 只替 GET 以外的請求檢查代碼）。當成 POST 問一次同一個把關：工具頁同網站送的 GET 不帶 Origin，照樣過
    if (CLOUD) {
      const no = gate({ method: "POST", headers: req.headers });
      if (no) { const { status, ...rest } = no; json(res, Object.assign({ ok: false }, rest), status); return; }
    }
    ota.status(u.searchParams.get("pair")).then((r) => {
      res.writeHead(r.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(r.body));
    });
    return;
  }
  if (req.method === "POST" && url === "/ota/send") {
    readBody(req, (code) => {
      const pair = u.searchParams.get("pair");
      if (OTA && OTA.code && !validPair(pair)) { json(res, { ok: false, error: "配對碼要是燈板上顯示的 4 位數字" }, 400); return; }
      const bad = checkSketch(code);
      if (bad) { json(res, { ok: false, log: "error: " + bad }); return; }
      replyCompile(req, res, "無線", ota.send(pair, code, clientOf(req)));
    });
    return;
  }
  if (req.method === "GET" && url === "/oba/status") { obaStatus(res); return; }
  if (req.method === "POST" && url === "/oba/chat") { obaChat(req, res); return; }
  if (req.method === "POST" && url === "/compile/preview") {
    readBody(req, (code) => {
      const bad = checkSketch(code);
      if (bad) { json(res, { ok: false, log: "error: " + bad }); return; }
      replyCompile(req, res, "預覽", enqueuePreview(code, u.searchParams.get("bg") === "1", clientOf(req)));
    });
    return;
  }
  if (req.method === "POST" && url === "/compile/firmware") {
    readBody(req, (code) => {
      const bad = checkSketch(code);
      if (bad) { json(res, { ok: false, log: "error: " + bad }); return; }
      replyCompile(req, res, "韌體", enqueueFirmware(code, u.searchParams.get("bg") === "1", clientOf(req)).then((r) => withUpdater(r, code)));
    });
    return;
  }
  res.writeHead(404);
  res.end("not found");
}

// 連接埠被佔用（多半是另一個編譯站還開著）：說清楚就結束，不碰任何檔案
server.on("error", (e) => {
  if (e && e.code === "EADDRINUSE") fatal(`連接埠 ${PORT} 已經有別的程式在用（多半是另一個編譯站還開著）：先關掉它，或用環境變數 BATOPIXEL_PORT 換一個連接埠`);
  throw e;
});
server.listen(PORT, BIND, () => {
  cleanAtStartup();   // 這時連接埠確定是自己的；同步做完才會開始處理請求
  console.log(`Babit 編譯站 → http://localhost:${PORT}`);
  currentVersion().then((v) => console.log(`  部署目標：${v.label}${v.source ? " · " + v.source : ""}${v.dirty ? "（有還沒 commit 的修改）" : ""}`));
  if (CLOUD) console.log(`  雲端模式：綁 ${BIND}:${PORT}；通道的網址 ${process.env.BATOPIXEL_ORIGINS || "（沒設定：只有主機自己連得到）"}；` +
                         (SITE ? `學員打的網址 ${SITE.url}；` : "") +
                         `同時編 ${FW_SLOTS} 份韌體、${PREVIEW_SLOTS} 份預覽；課堂代碼已設定`);
  console.log(`  工具：emsdk ${EMSDK}；arduino-cli ${CLI}${TOOLS.cliArgs.length ? "（" + TOOLS.cliArgs[1] + "）" : ""}`);
  if (OTA) console.log(`  無線上傳（試做，兩段式）：USB 上傳時接上更新程式（置物櫃 ${OTA.url}${OTA.via ? "；編譯站的請求經 " + OTA.via + " 轉送" : ""}）；` +
                      (OTA.code ? "有代碼，可以無線上傳" + (OTA.codeSource === "local" ? "（local/ota_code.txt）" : "")
                                : "沒有代碼（BABIT_OTA_CODE），不能無線上傳" + (!CLOUD ? "；工具頁按「無線上傳」可以輸入" : "")));
  else console.log("  無線上傳關著（BABIT_OTA_URL=off）：USB 上傳照舊寫單一映像");
  // 背景清掉舊版每編一次就留一份的編譯暫存（build_cleanup.js），不擋編譯站
  cleanStaleBuilds(BUILD_CACHES).then(({ n, bytes }) => {
    if (n) console.log(`  清掉 ${n} 份舊的編譯暫存（${Math.round(bytes / 1048576)} MB）`);
  });
});
