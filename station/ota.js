// 無線上傳（試做）編譯站那一側：把學員的程式編好、送進雲端的置物櫃（cloud/ota-locker），替工具頁問燈板的進度。
// 約定在 docs/ota-mvp-contract.md。server.js 只做轉接：
//   GET  /ota/config          → {enabled, twoStage}：enabled＝能不能送進置物櫃（工具頁要不要出現「無線上傳」）；
//                                twoStage＝燈板裡放不放更新程式（USB 上傳連更新程式一起寫、工具頁出現「Wi-Fi 設定」）
//   POST /ota/send?pair=…     → 編譯（無線版）→ PUT 進置物櫃 → {ok, seq, size}；編譯失敗 {ok:false, log}（跟 /compile/firmware 一樣）
//   GET  /ota/status?pair=…   → 轉問置物櫃的 status，原樣回
// 設定：環境變數 BABIT_OTA_URL、BABIT_OTA_CODE、BABIT_OTA_VIA；環境變數沒設的那一項讀 repo 根目錄的 dev/ota.env（一行一個 KEY=VALUE，不進版控）。
// BABIT_OTA_VIA（2026-12-10，雲端版）：編譯站自己送請求（放程式、查進度、驗代碼）走的網址。雲端版的編譯站連不到外面，
// 經過同一台主機上的轉送站（cloud/oba/relay.js，compose 的 ota-relay）。只改「送到哪裡」：燈板看到的置物櫃還是 BABIT_OTA_URL
// （寫進更新程式、算 updaterKey、對 repo 附的更新程式）。沒設＝直接送 BABIT_OTA_URL。
// 2026-12-08 起（巴特定：學員版的 USB 上傳也要兩格一起寫）把兩件事拆開：
//   兩段式（燈板裡有更新程式）：預設開著，只要置物櫃的網址（公開的，沒設就是 DEFAULT_OTA_URL）；
//   送進置物櫃（無線上傳）：還要代碼 BABIT_OTA_CODE。沒有代碼＝USB 上傳照樣寫兩格，「無線上傳」不出現，/ota/send 回說明。
// BABIT_OTA_URL=off（或空字串）＝明講不開，連 dev/ota.env 都不看，USB 上傳回到舊的單一映像（測試與 dev/suite.sh 靠這個）。
// BABIT_OTA_CODE=off＝明講沒有代碼，不看 dev/ota.env 裡的（測試要開出「有網址、沒有代碼」的編譯站）。
// 代碼的第三個來源（2026-12-09 巴特定）：repo 根目錄的 local/ota_code.txt（不進版控）。學員用隨身碟安裝時，安裝程式從「babit安裝包」
// 的 ota_code.txt 複製過來；沒有的學員第一次按「無線上傳」時在工具頁輸入（POST /ota/code：先拿去問置物櫃對不對，對了才寫進這個檔）。
// 順序：環境變數 → dev/ota.env → local/ota_code.txt。代碼只去頭尾空白、大小寫照原樣送（2026-12-09）：「不分大小寫」只在置物櫃那邊做
// （新版兩邊都轉小寫再比）；雲端上還在跑的舊版置物櫃（12-07）分大小寫，編譯站轉小寫送過去會被當成代碼不對。
// 兩段式（2026-12-07 起）：燈板上分兩個程式——
//   更新程式（factory 分割，0x270000；2026-12-09 以前在 0x10000）：固定內容（updaterSketch），開機直接進更新模式，連 Wi-Fi 去置物櫃拿作品、寫進 ota_0。
//     學員的電腦不現編（8×8、16×16 各要 2–3 分鐘）：repo 的 station/updater/ 附了編好的兩份（node dev/build_updater.js 產生），
//     鍵（updaterKey：函式庫＋sketch＋分割表＋FQBN＋網址）對得上就用；對不上（函式庫改過、網址換了）才由編譯站自己編。
//   學員作品（ota_0 分割，0x10000）：照一般的設定編（不含 Wi-Fi／HTTPS／Update，跟沒開無線版一樣快、一樣小），
//     sketch 資料夾多放 bp_ota_app.h（appHeader）：開機按住按鈕 1 → 切到 factory 重開，就進了更新程式。
// 送進置物櫃的是學員作品的 sketch.ino.bin；USB 上傳寫的是 usbImage 組出來的映像（更新程式＋學員作品，跳過 NVS）。

// 更新程式用的 FQBN（min_spiffs 只是為了讓 arduino-cli 的大小上限夠寬；真正的分割表是 sketch 資料夾裡的 partitions.csv）
const OTA_FQBN = "esp32:esp32:esp32s3:CDCOnBoot=cdc,PartitionScheme=min_spiffs";
// 置物櫃的網址（公開的，寫進更新程式裡；代碼不寫進去）
const DEFAULT_OTA_URL = "https://ota.bato.tw";
const crypto = require("crypto");
const fs = require("fs"), path = require("path");
const dns = require("dns"), net = require("net"), http = require("http"), https = require("https");

// 4 MB flash 的分割（兩段式）。NVS 的位置不能動：燈板存的 Wi-Fi 在那裡。coredump 照原本的分割表留在最後 64 KB
// （核心預設把當機紀錄寫進 flash，沒有這個分割開機會印錯誤）。沒有 SPIFFS：專案沒用到。
// 作品放第一格、更新程式放後面（2026-12-09 巴特定；原本更新程式在 0x10000、作品在 0x190000）：Arduino IDE 上傳一定把程式寫到 0x10000、
// 在 0xE000 寫核心的 boot_app0.bin（開機跑 ota_0），草稿資料夾裡有 partitions.csv 就自動用它（核心 platform.txt 的 recipe.hooks.prebuild.3）。
// 作品在 0x10000，學員回家用 Arduino IDE 上傳（匯出的資料夾帶這份 partitions.csv）就只換掉作品，更新程式留著。
// 函式庫一律用種類找 factory／ota_0（不寫死位址），舊排法的燈板照樣能用；工具 USB 上傳一次就整個換成新排法
const LAYOUT = {
  nvs:      { offset: 0x9000,   size: 0x5000 },
  otadata:  { offset: 0xe000,   size: 0x2000 },
  ota0:     { offset: 0x10000,  size: 0x260000 },   // 學員作品（2,490,368 位元組）
  factory:  { offset: 0x270000, size: 0x180000 },   // 更新程式（1.5 MB；現在約 1.2 MB）
  coredump: { offset: 0x3f0000, size: 0x10000 },
};
// arduino-cli 的 merged.bin 一律把程式放在 0x10000（核心 platform.txt 的 merge-bin 寫死的），跟分割表無關：
// 更新程式的 merged.bin 從這裡切出更新程式本體，USB 上傳時寫到 factory
const MERGED_APP_OFFSET = 0x10000;
const hex = (n) => "0x" + n.toString(16).toUpperCase();
// 照位址由小到大寫（核心的 gen_esp32part.py 要這樣）
const PARTITIONS_CSV = [
  "# 巴比特燈板無線上傳（兩段式）：station/ota.js 的 LAYOUT 產生，不要手改",
  "# 作品（ota_0）放在 0x10000、更新程式（factory）放在後面：Arduino IDE 上傳只會換掉作品",
  "# Name,   Type, SubType,  Offset,   Size",
  `nvs,      data, nvs,      ${hex(LAYOUT.nvs.offset)},   ${hex(LAYOUT.nvs.size)}`,
  `otadata,  data, ota,      ${hex(LAYOUT.otadata.offset)},   ${hex(LAYOUT.otadata.size)}`,
  `ota_0,    app,  ota_0,    ${hex(LAYOUT.ota0.offset)},  ${hex(LAYOUT.ota0.size)}`,
  `factory,  app,  factory,  ${hex(LAYOUT.factory.offset)}, ${hex(LAYOUT.factory.size)}`,
  `coredump, data, coredump, ${hex(LAYOUT.coredump.offset)}, ${hex(LAYOUT.coredump.size)}`,
  "",
].join("\n");

// 學員作品的 sketch 資料夾多放的檔：函式庫用 __has_include 判斷要不要編進「按住按鈕 1 → 切到更新程式」那一小段。
// 匯出的 Arduino 資料夾也帶這一份（arduino_export.js）
const APP_HEADER = "bp_ota_app.h";
const appHeader = () => "// 無線上傳（兩段式）：有這個檔，函式庫就編進 BP_OTA_APP——開機按住按鈕 1 切到更新程式。不要刪\n";

// 更新程式的 sketch（固定內容）。PANEL 照學員作品：更新模式的畫面 8×8 與 16×16 不一樣
const updaterSketch = (panel) => [
  "// 巴比特燈板的更新程式（無線上傳兩段式）：編譯站自己編，USB 上傳時寫在 factory 分割。開機直接進更新模式",
  "#define BP_OTA_UPDATER 1",
  `#define PANEL ${panel === 8 ? 8 : 16}`,
  '#include "BatoPixel.h"',
  "void setup() { begin(); }",
  "void loop() { show(); }",
  "",
].join("\n");

const fmt = (n) => n.toLocaleString("en-US");
// 學員作品放不放得進 ota_0：放得下回 null，放不下回看得懂的錯誤
function appTooBig(size) {
  if (size <= LAYOUT.ota0.size) return null;
  return `error: 作品太大：編出來 ${fmt(size)} 位元組，燈板放作品的地方只有 ${fmt(LAYOUT.ota0.size)} 位元組。` +
    "請 AI 把程式改小一點（少用很大的陣列、圖片或字型）。";
}

// 分割表在 merged.bin 裡的位置（ESP32-S3 的開機程式在 0、分割表固定在 0x8000，到 NVS 的開頭為止）
const PTABLE_OFFSET = 0x8000;

// USB 上傳的映像：更新程式的 merged.bin（裁掉尾端 0xFF 的；含開機程式、分割表、otadata＝核心附的 boot_app0.bin 指向 ota_0、
// 更新程式在 merged.bin 的 0x10000）＋學員作品。回 { bin, parts }：bin＝各段接在一起，parts＝[{address, size, kind, md5, sha256}] 照順序。
// 跳過 NVS（0x9000–0xE000，存 Wi-Fi 的地方）與各段之間的空白。
// 2026-12-09 起切成五段、每段帶 md5（巴特：每次 USB 上傳都重寫 1.2 MB 的更新程式太慢）：工具頁寫之前一段一段問燈板
// （esptool-js 的 flashMd5sum），燈板上已經一樣的不寫。kind 是給工具頁寫狀態文字用的；sha256 讓工具頁核對下載到的位元組
// 就是算 md5 的那一份（瀏覽器沒有 md5，有 sha256）。otadata 跟更新程式分開：燈板進過更新模式、無線上傳過，otadata 就變了。
// 同一天作品改放第一格：更新程式從 merged.bin 的 0x10000 切出來、寫到 factory；作品寫到 ota_0。
// 順序是更新程式在作品前面（位址不是由小到大）：USB 上傳中途拔掉時作品那一格是壞的，開機程式會改開 factory，燈板進得了更新程式
function usbImage(updaterMerged, app) {
  const m = Buffer.from(updaterMerged), a = Buffer.from(app);
  if (m.length <= MERGED_APP_OFFSET) throw new Error("更新程式的 merged.bin 不完整（沒有到 0x10000）");
  if (m.length - MERGED_APP_OFFSET > LAYOUT.factory.size) throw new Error(`更新程式太大：放不進 factory 分割（${fmt(LAYOUT.factory.size)} 位元組）`);
  const tooBig = appTooBig(a.length);
  if (tooBig) throw new Error(tooBig.replace(/^error: /, ""));
  const segs = [
    { kind: "boot",    address: 0,                     data: m.subarray(0, PTABLE_OFFSET) },
    { kind: "ptable",  address: PTABLE_OFFSET,         data: m.subarray(PTABLE_OFFSET, LAYOUT.nvs.offset) },
    { kind: "otadata", address: LAYOUT.otadata.offset, data: m.subarray(LAYOUT.otadata.offset, LAYOUT.otadata.offset + LAYOUT.otadata.size) },
    { kind: "updater", address: LAYOUT.factory.offset, data: m.subarray(MERGED_APP_OFFSET) },
    { kind: "app",     address: LAYOUT.ota0.offset,    data: a },
  ];
  const digest = (alg, d) => crypto.createHash(alg).update(d).digest("hex");
  return {
    bin: Buffer.concat(segs.map((s) => s.data)),
    parts: segs.map((s) => ({ address: s.address, size: s.data.length, kind: s.kind, md5: digest("md5", s.data), sha256: digest("sha256", s.data) })),
  };
}

// dev/ota.env：一行一個 KEY=VALUE，# 開頭是註解；值可以加引號
function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i <= 0) continue;
    let v = line.slice(i + 1).trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) v = v.slice(1, -1);
    out[line.slice(0, i).trim()] = v;
  }
  return out;
}

// 代碼的正規化：只去掉前後空白，不轉小寫（理由見檔案開頭：舊版置物櫃分大小寫）
const normCode = (s) => String(s == null ? "" : s).trim();
const codeOk = (c) => /^[\x21-\x7e]{1,200}$/.test(c);
// local/ota_code.txt 的內容 → 代碼（第一個有字的那一行；寫壞了回空字串，不丟錯：學員的電腦上檔案壞掉不能讓編譯站開不起來）
function localCodeOf(text) {
  const line = String(text || "").split(/\r?\n/).map((l) => l.trim()).find((l) => l) || "";
  const c = normCode(line);
  return codeOk(c) ? c : "";
}

// 讀設定：回 {url, code, codeSource} 或 null（沒開）。code 是空字串＝兩段式開著、不能送進置物櫃。
// codeSource：代碼從哪裡來，"env"（環境變數）、"dev"（dev/ota.env）、"local"（local/ota_code.txt）、""（沒有）。
// 寫錯就丟錯誤，編譯站啟動時就停下來（設定錯了要在開機時發現，不是上課才發現）；local/ota_code.txt 寫壞例外，當成沒有代碼
function loadOtaConfig({ env = {}, file = null, localCode = null }) {
  // 環境變數明講不開（BABIT_OTA_URL 設成 off 或空字串）：不看 dev/ota.env。這台電腦的 dev/ota.env 寫著真的置物櫃時，
  // 測試（與 dev/suite.sh）靠這個開出「沒開無線版」的編譯站
  if (env.BABIT_OTA_URL !== undefined && ["", "off"].includes(String(env.BABIT_OTA_URL).trim().toLowerCase())) return null;
  const f = parseEnvFile(file);
  const pick = (k) => (env[k] !== undefined && env[k] !== "" ? String(env[k]) : (f[k] || "")).trim();
  const noCode = env.BABIT_OTA_CODE !== undefined && String(env.BABIT_OTA_CODE).trim().toLowerCase() === "off";
  const url = pick("BABIT_OTA_URL") || DEFAULT_OTA_URL;
  let code = "", codeSource = "";
  if (!noCode) {
    const fromEnv = env.BABIT_OTA_CODE !== undefined ? normCode(env.BABIT_OTA_CODE) : "";
    if (fromEnv) { code = fromEnv; codeSource = "env"; }
    else if (normCode(f.BABIT_OTA_CODE)) { code = normCode(f.BABIT_OTA_CODE); codeSource = "dev"; }
    else if (localCodeOf(localCode)) { code = localCodeOf(localCode); codeSource = "local"; }
  }
  let u = null;
  try { u = new URL(url); } catch (_) {}
  // 代碼放在標頭裡送：只收 https，例外是本機測試用的 wrangler dev。網址會寫進韌體的 C 字串，不能有引號、反斜線
  const local = u && u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname);
  if (!u || !(u.protocol === "https:" || local) || u.search || u.hash || u.username || u.password || /["\\\s]/.test(url))
    throw new Error(`BABIT_OTA_URL 看不懂：要寫成 https://名稱.帳號.workers.dev（不能有 ? # 引號；本機測試可以用 http://127.0.0.1:連接埠）`);
  if (code && !/^[\x21-\x7e]+$/.test(code)) throw new Error("BABIT_OTA_CODE 只能用英數字與符號（要放進 HTTP 標頭）");
  return { url: url.replace(/\/+$/, ""), code, codeSource, via: viaOf(pick("BABIT_OTA_VIA")) };
}

// BABIT_OTA_VIA → origin（沒設回空字串）。代碼放在標頭裡送：http 只收本機與 docker 的服務名（沒有點的主機名，只在 compose 的內部網路裡，
// 例如 http://ota-relay:8090），其他要 https。只能是網址的開頭（不能有路徑、查詢字串）：編譯站在後面接 /ota/配對碼/…
function viaOf(raw) {
  if (!raw) return "";
  let v = null;
  try { v = new URL(raw); } catch (_) {}
  const near = v && v.protocol === "http:" && /^[a-z0-9-]+$/i.test(v.hostname);   // 127.0.0.1 有點，另外列
  const local = v && v.protocol === "http:" && v.hostname === "127.0.0.1";
  if (!v || !(v.protocol === "https:" || near || local) || v.username || v.password || v.search || v.hash || v.pathname !== "/" || /[?#]/.test(raw))
    throw new Error(`BABIT_OTA_VIA 看不懂：要寫成 http://轉送站的服務名:連接埠（例如 http://ota-relay:8090），不能有路徑、? #；別的主機要用 https`);
  return v.origin;
}

// sketch 資料夾裡多放的那個檔：函式庫用 __has_include("bp_ota_config.h") 判斷要不要編進更新模式
const configHeader = (url) => `#define BP_OTA_URL "${url}"\n`;

const validPair = (p) => typeof p === "string" && /^\d{4}$/.test(p);
const NOT_ON = "這台編譯站沒有開無線上傳（BABIT_OTA_URL 設成 off）";
const NO_CODE = "這台編譯站沒有置物櫃的代碼（BABIT_OTA_CODE），不能無線上傳：請用 USB 上傳（燈板裡的更新程式照樣會寫進去）";

// 更新程式的鍵：函式庫＋sketch＋分割表＋FQBN＋置物櫃網址，任一個變了就要重編。函式庫的換行先統一成 LF：
// repo 附的更新程式在 147（Windows，檔案是 CRLF）算的鍵，學員的 Mac 拿到的是 LF，也要對得上
function updaterKey(libText, panel, url) {
  const lib = String(libText || "").replace(/\r\n/g, "\n");
  return crypto.createHash("sha1").update(["updater", lib, updaterSketch(panel), PARTITIONS_CSV, OTA_FQBN, url || ""].join("\0")).digest("hex");
}
// repo 附的更新程式（station/updater/：manifest.json＋updater-p8.bin、updater-p16.bin，node dev/build_updater.js 產生）。
// 清單裡這種燈板的鍵跟 key 一樣、檔案的 sha256 也對才回內容（Buffer），不然回 null（不丟錯）
const BUNDLE_MANIFEST = "manifest.json";
function bundledUpdater(dir, panel, key) {
  try {
    const man = JSON.parse(fs.readFileSync(path.join(dir, BUNDLE_MANIFEST), "utf8"));
    const e = man && man["p" + panel];
    if (!e || e.key !== key || typeof e.file !== "string" || path.basename(e.file) !== e.file) return null;
    const buf = fs.readFileSync(path.join(dir, e.file));
    if (buf.length !== e.size || crypto.createHash("sha256").update(buf).digest("hex") !== e.sha256) return null;
    return buf;
  } catch (_) { return null; }
}
// merged.bin 是整顆 4MB flash 映像，尾端幾乎全是 0xFF——裁到實際內容（4KB 對齊）
function trimFF(buf) {
  let end = buf.length;
  while (end > 0 && buf[end - 1] === 0xff) end--;
  end = Math.min(buf.length, Math.ceil(end / 4096) * 4096);
  return buf.subarray(0, end);
}

// 編譯站編號（2026-12-09）：置物櫃數「代碼錯幾次」是一台一台數的（IP＋編號；教室全班共用一個對外 IP，不能一個人錯就全班鎖），
// 所以編譯站帶代碼去問置物櫃（放程式、查進度、驗代碼）時都放這個標頭。隨機產生、只產生一次，存在 repo 根目錄的
// local/station_id.txt（不進版控）。只是用來分開計數，不是身分證明
const STATION_HEADER = "X-Babit-Station";
const validStationId = (s) => typeof s === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(s);
// read() → 檔案內容（讀不到就丟錯）；write(text) 寫檔（寫不了就丟錯）。回 {id, saved}：
// 檔案裡有合格的就用它；沒有或壞掉就產生新的、試著寫回去；寫不了（saved false）就用這次執行期間的。一律不丟錯：
// 學員的電腦上檔案壞掉不能讓編譯站開不起來
function loadStationId({ read, write }) {
  try {
    const t = String(read()).trim();
    if (validStationId(t)) return { id: t, saved: true };
  } catch (_) {}
  const id = crypto.randomBytes(16).toString("hex");
  try { write(id + "\n"); return { id, saved: true }; } catch (_) { return { id, saved: false }; }
}

// 置物櫃回的錯誤翻成看得懂的話
function lockerError(status, body, typed) {
  const why = body && typeof body.error === "string" ? body.error : "";
  if (status === 401) return typed ? "無線上傳的代碼不對了（老師可能換了代碼）：請跟老師要新的代碼，再按一次「無線上傳」輸入"
                                   : "置物櫃不收：代碼不對（檢查 BABIT_OTA_CODE 跟置物櫃的 secret OTA_CODE 一不一樣）";
  if (status === 413) return "程式太大，置物櫃放不下（上限 2,000,000 位元組）";
  // 置物櫃的把關（同一台電腦號碼太多、代碼錯太多次、這個月額度用完）：它的話是寫給學員看的，照原樣給
  if ((status === 429 || status === 503) && why) return why;
  return `置物櫃回 ${status}${why ? "：" + why : ""}`;
}
// 錯誤的代號：fetch 丟的是 TypeError("fetch failed")、真正的原因（ENOTFOUND 之類）在 cause；http(s).request 丟的直接帶 code
const errCode = (e) => (e && ((e.cause && e.cause.code) || e.code)) || "";
const whyOf = (e) => errCode(e) || (e && e.message) || "網路";
const unreachable = (e) => "連不上置物櫃（" + whyOf(e) + "）：電腦有連網嗎？";

// 備用 DNS（2026-12-18）：場地的路由器 DNS 時好時壞（查到一半逾時，Windows 回 ENOTFOUND），電腦明明有網路卻「連不上置物櫃」，
// 路由器又是場地的、不能改。系統查不到網址時，改問公用 DNS（Google 8.8.8.8、Cloudflare 1.1.1.1）拿到位址，
// 照樣用網址名稱做 HTTPS（憑證照樣驗）。查到之後 5 分鐘內同一個網址直接走公用 DNS（工具頁每秒問一次進度，不用每次先等系統的 DNS 逾時）；
// 公用 DNS 也查不到（有的學校擋外面的 DNS）就回到系統的，錯誤照原本的報（ENOTFOUND）。
// 只管有點的網址名稱：IP、localhost、docker 的服務名（雲端版的 ota-relay）照舊。燈板那一側的備用 DNS 在 BatoPixel.h（bp_ota_dns_slot）
const PUBLIC_DNS = ["8.8.8.8", "1.1.1.1"];
const DNS_STICKY_MS = 5 * 60 * 1000;
const DNS_FAIL = new Set(["ENOTFOUND", "EAI_AGAIN", "EAI_FAIL", "EAI_NONAME"]);
const fallbackHost = (h) => !!h && h.includes(".") && !net.isIP(h) && h !== "localhost" && !h.endsWith(".localhost");

// 給 net／tls 用的 lookup（跟 dns.lookup 同一個樣子）：問 servers。查不到的錯誤標 bpLookup，呼叫的人才分得出是「查不到」還是「連不上」
function publicLookup(servers) {
  const r = new dns.promises.Resolver({ timeout: 2000, tries: 1 });
  r.setServers(servers);
  const find = async (host, family) => {
    let err = null;
    if (family !== 6) {
      try { const a = await r.resolve4(host); if (a.length) return a.map((address) => ({ address, family: 4 })); } catch (e) { err = e; }
      // 公用 DNS 本身問不到（逾時、被擋）：不再問 IPv6，免得多等一輪
      if (family === 4 || (err && !["ENODATA", "ENOTFOUND"].includes(err.code))) throw err || Object.assign(new Error("沒有 IPv4 位址"), { code: "ENODATA" });
    }
    const a6 = await r.resolve6(host);
    if (!a6.length) throw Object.assign(new Error("沒有位址"), { code: "ENODATA" });
    return a6.map((address) => ({ address, family: 6 }));
  };
  return (host, options, cb) => {
    if (typeof options === "function") { cb = options; options = {}; }
    const o = typeof options === "number" ? { family: options } : (options || {});
    find(host, o.family === 4 || o.family === 6 ? o.family : 0).then(
      (list) => (o.all ? cb(null, list) : cb(null, list[0].address, list[0].family)),
      (e) => cb(Object.assign(e instanceof Error ? e : new Error(String(e)), { bpLookup: true })));
  };
}

// 用指定的 lookup 送一個請求，回 fetch 的 Response（只用到 method、headers、body、signal，跟這個檔案裡的 fetch 一樣）
function requestWith(lookup, url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const b = opts.body;
    if (b != null && typeof b !== "string" && !(b instanceof Uint8Array)) return reject(new Error("備用 DNS 的請求只收字串或位元組"));
    const body = b == null ? null : Buffer.from(b);
    const headers = Object.assign({}, opts.headers || {});
    if (body && !Object.keys(headers).some((k) => k.toLowerCase() === "content-length")) headers["Content-Length"] = String(body.length);
    let req;
    try {
      req = (u.protocol === "https:" ? https : http).request(u, { method: opts.method || "GET", headers, lookup, signal: opts.signal, agent: false }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          try {
            const h = new Headers();
            for (const [k, v] of Object.entries(res.headers)) if (v != null) h.set(k, Array.isArray(v) ? v.join(", ") : String(v));
            const empty = [101, 204, 205, 304].includes(res.statusCode);
            resolve(new Response(empty ? null : Buffer.concat(chunks), { status: res.statusCode, statusText: res.statusMessage || "", headers: h }));
          } catch (e) { reject(e); }
        });
      });
    } catch (e) { return reject(e); }
    req.on("error", reject);
    req.end(body || undefined);
  });
}

// 把 fetch 包一層：系統的 DNS 查不到網址時改走公用 DNS（見上面「備用 DNS」）。servers、stickyMs、now、request 給測試換
function withDnsFallback(fetchImpl, { servers = PUBLIC_DNS, stickyMs = DNS_STICKY_MS, now = Date.now, request = requestWith } = {}) {
  const lookup = publicLookup(servers);
  const until = new Map();                     // 網址名稱 → 這個時間之前直接走公用 DNS
  return async function fetchWithFallback(url, opts = {}) {
    let host = "";
    try { host = new URL(url).hostname; } catch (_) {}
    if (!fallbackHost(host)) return fetchImpl(url, opts);
    if (now() < (until.get(host) || 0)) {
      try { return await request(lookup, url, opts); }
      catch (e) { if (!e || !e.bpLookup) throw e; until.delete(host); }   // 公用 DNS 也查不到了：回到系統的
    }
    try { return await fetchImpl(url, opts); }
    catch (e) {
      if (!DNS_FAIL.has(errCode(e))) throw e;
      let r;
      try { r = await request(lookup, url, opts); }
      catch (e2) { throw e2 && e2.bpLookup ? e : e2; }               // 公用 DNS 也查不到：報原本的錯（ENOTFOUND）
      until.set(host, now() + stickyMs);
      return r;
    }
  };
}

// compileApp(code, client) → Promise：編譯站用無線版設定編好的結果；成功時帶 app（sketch.ino.bin 的內容）
// askCode：能不能從工具頁輸入代碼（雲端版 false：代碼在主機上）；saveCode(code)：代碼對了寫進 local/ota_code.txt
// stationId：編譯站編號（loadStationId），有就放在 X-Babit-Station
// fetch 沒給就用 globalThis.fetch 加上備用 DNS（withDnsFallback）；測試給假的 fetch
function createOta({ config, compileApp, fetch = withDnsFallback(globalThis.fetch), askCode = false, saveCode = () => {}, stationId = "" }) {
  // 請求送到哪裡：有轉送站（config.via，雲端版）就送它，不然直接送置物櫃。燈板看到的網址（config.url）不受影響
  const base = config ? (config.via || config.url) : null;
  const withStation = (h) => (stationId ? Object.assign(h, { [STATION_HEADER]: stationId }) : h);
  // 工具頁可以輸入代碼：兩段式開著、不是雲端版、代碼不是寫在設定裡的（環境變數、dev/ota.env 是老師自己設的，不從工具頁改）
  const canAsk = () => !!(askCode && config && (config.codeSource === "local" || !config.code));
  const typed = () => !!(config && config.codeSource === "local");
  async function send(pair, code, client) {
    if (!config) return { ok: false, error: NOT_ON };
    if (!config.code) return { ok: false, error: NO_CODE };
    if (!validPair(pair)) return { ok: false, error: "配對碼要是燈板上顯示的 4 位數字" };
    const c = await compileApp(code, client);
    if (!c.ok) return c;                                        // 編譯失敗（log）、被取代、很忙：照原樣回，工具頁跟燒錄一樣處理
    if (!c.app || !c.app.length) return { ok: false, error: "編好了卻找不到 sketch.ino.bin（esp32 核心的版本行為改變？）" };
    const sha = crypto.createHash("sha256").update(c.app).digest("hex");
    let res, body = null;
    try {
      res = await fetch(base + "/ota/" + pair + "/bin", {
        method: "PUT", body: c.app, signal: AbortSignal.timeout(60000),
        headers: withStation({ "X-Babit-Code": config.code, "X-Babit-Sha256": sha, "Content-Type": "application/octet-stream" }),
      });
      try { body = await res.json(); } catch (_) {}
    } catch (e) { return { ok: false, error: unreachable(e) }; }
    if (res.status !== 200 || !body || body.ok !== true) {
      const r = { ok: false, error: lockerError(res.status, body, canAsk()) };
      if (res.status === 401 && canAsk()) r.badCode = true;     // 工具頁：下一次按「無線上傳」先問新的代碼
      return r;
    }
    return { ok: true, seq: body.seq, size: c.app.length };
  }
  // 學員在工具頁輸入的代碼：拿去問置物櫃一個要代碼的端點（status，配對碼 0000，只讀不改），200＝對、401＝不對。
  // 對了才存（saveCode）、之後就當成有代碼；回 {ok, error}，回應裡不放代碼本身
  async function setCode(raw) {
    if (!config) return { ok: false, error: NOT_ON };
    if (!canAsk()) return { ok: false, error: "這台編譯站不能從工具頁輸入代碼" };
    const c = normCode(raw);
    if (!c) return { ok: false, error: "請輸入代碼（跟老師要）" };
    if (!codeOk(c)) return { ok: false, error: "代碼只會有英文字母、數字和符號，請再看一次" };
    let res, body = null;
    try {
      res = await fetch(base + "/ota/0000/status", { headers: withStation({ "X-Babit-Code": c }), signal: AbortSignal.timeout(15000) });
      try { body = await res.json(); } catch (_) {}
    } catch (e) { return { ok: false, error: "連不上置物櫃，代碼還沒存（" + whyOf(e) + "）：電腦有連網嗎？" }; }
    if (res.status === 401) return { ok: false, error: "代碼不對，請跟老師確認" };
    if (res.status !== 200) {
      const why = body && typeof body.error === "string" ? body.error : "";
      return { ok: false, error: (res.status === 429 || res.status === 503) && why ? why : `置物櫃回 ${res.status}，代碼還沒存${why ? "：" + why : ""}` };
    }
    try { saveCode(c); } catch (e) { return { ok: false, error: "代碼是對的，但存不進這台電腦（" + (e.code || e.message) + "）" }; }
    config.code = c;
    config.codeSource = "local";
    return { ok: true };
  }
  // 回 { status, body }：置物櫃回什麼就照原樣給工具頁
  async function status(pair) {
    if (!config) return { status: 200, body: { ok: false, error: NOT_ON } };
    if (!config.code) return { status: 200, body: { ok: false, error: NO_CODE } };
    if (!validPair(pair)) return { status: 400, body: { ok: false, error: "配對碼要是燈板上顯示的 4 位數字" } };
    try {
      const res = await fetch(base + "/ota/" + pair + "/status", { headers: withStation({ "X-Babit-Code": config.code }), signal: AbortSignal.timeout(15000) });
      let body = null;
      try { body = await res.json(); } catch (_) {}
      if (res.status !== 200 || !body) return { status: 502, body: { ok: false, error: lockerError(res.status, body) } };
      return { status: 200, body };
    } catch (e) { return { status: 502, body: { ok: false, error: unreachable(e) } }; }
  }
  return { configReply: () => ({ enabled: !!(config && config.code), twoStage: !!config, askCode: canAsk() }), send, status, setCode };
}

module.exports = { OTA_FQBN, DEFAULT_OTA_URL, parseEnvFile, loadOtaConfig, normCode, localCodeOf, configHeader, validPair, createOta,
                   STATION_HEADER, validStationId, loadStationId, PUBLIC_DNS, withDnsFallback, publicLookup,
                   LAYOUT, MERGED_APP_OFFSET, PARTITIONS_CSV, APP_HEADER, appHeader, updaterSketch, usbImage, appTooBig,
                   updaterKey, bundledUpdater, BUNDLE_MANIFEST, trimFF };
