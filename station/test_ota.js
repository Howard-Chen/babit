// 無線上傳（試做）編譯站那一側的邏輯：node station/test_ota.js（不用開編譯站、不用工具鏈）
// 設定怎麼讀（環境變數優先、沒有才讀 dev/ota.env）、bp_ota_config.h 的內容、配對碼、送進置物櫃、轉問進度
const crypto = require("crypto");
const fs = require("fs"), os = require("os"), path = require("path");
const { OTA_FQBN, parseEnvFile, loadOtaConfig, configHeader, validPair, createOta,
        LAYOUT, PARTITIONS_CSV, APP_HEADER, appHeader = () => "", updaterSketch = () => "", usbImage = () => ({ bin: [], parts: [] }), appTooBig = () => null,
        DEFAULT_OTA_URL, updaterKey = () => "", bundledUpdater = () => null, MERGED_APP_OFFSET = null } = require("./ota.js");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

(async () => {
  console.log("── 設定");
  say(OTA_FQBN === "esp32:esp32:esp32s3:CDCOnBoot=cdc,PartitionScheme=min_spiffs", "無線版的 FQBN 照約定");
  say(JSON.stringify(parseEnvFile("# 註解\n\nBABIT_OTA_URL=https://a.b.workers.dev/\r\nBABIT_OTA_CODE = \"x y\"\nJUNK\n")) ===
      JSON.stringify({ BABIT_OTA_URL: "https://a.b.workers.dev/", BABIT_OTA_CODE: "x y" }), "dev/ota.env：一行一個 KEY=VALUE，跳過註解與空行、拿掉引號與 \\r");
  // 2026-12-08 起兩段式預設開著（學員版的 USB 上傳也要連更新程式一起寫）：只要置物櫃的網址（公開的），送進置物櫃才要代碼
  say(DEFAULT_OTA_URL === "https://ota.bato.tw", "預設的置物櫃網址是 https://ota.bato.tw");
  let d0 = loadOtaConfig({ env: {}, file: null });
  say(d0 && d0.url === "https://ota.bato.tw" && d0.code === "", "環境變數與 dev/ota.env 都沒有：兩段式照樣開（預設網址、沒有代碼）" + JSON.stringify(d0));
  say(loadOtaConfig({ env: { BABIT_OTA_URL: "" }, file: "" }) === null, "設成空字串：沒開");
  // 這台電腦的 dev/ota.env 寫著真的置物櫃時，測試還是要開得出「沒開無線版」的編譯站：環境變數明講不開，就不看檔案
  const real = "BABIT_OTA_URL=https://file.workers.dev\nBABIT_OTA_CODE=f";
  say(loadOtaConfig({ env: { BABIT_OTA_URL: "" }, file: real }) === null && loadOtaConfig({ env: { BABIT_OTA_URL: "off" }, file: real }) === null,
      "環境變數設成空字串或 off：dev/ota.env 有寫也不開");
  const c0 = loadOtaConfig({ env: { BABIT_OTA_CODE: "" }, file: real });
  say(c0 && c0.url === "https://file.workers.dev" && c0.code === "f", "只有代碼的環境變數是空的：照樣讀 dev/ota.env");
  let c = loadOtaConfig({ env: {}, file: "BABIT_OTA_URL=https://locker.x.workers.dev/\nBABIT_OTA_CODE=abc" });
  say(c && c.url === "https://locker.x.workers.dev" && c.code === "abc", "從 dev/ota.env 讀到，網址結尾的 / 拿掉");
  c = loadOtaConfig({ env: { BABIT_OTA_URL: "https://env.workers.dev", BABIT_OTA_CODE: "e" }, file: "BABIT_OTA_URL=https://file.workers.dev\nBABIT_OTA_CODE=f" });
  say(c.url === "https://env.workers.dev" && c.code === "e", "環境變數優先於 dev/ota.env");
  c = loadOtaConfig({ env: { BABIT_OTA_URL: "http://127.0.0.1:8953", BABIT_OTA_CODE: "t" }, file: null });
  say(c && c.url === "http://127.0.0.1:8953", "本機測試的置物櫃可以是 http://127.0.0.1");
  say(throws(() => loadOtaConfig({ env: { BABIT_OTA_URL: "http://evil.example", BABIT_OTA_CODE: "t" } }), /https/), "別的主機用 http：不收（代碼會明碼送出去）");
  let nc = null;
  try { nc = loadOtaConfig({ env: { BABIT_OTA_URL: "https://a.workers.dev" } }); } catch (e) { nc = { threw: e.message }; }
  say(nc && nc.url === "https://a.workers.dev" && nc.code === "", "有網址沒有代碼：兩段式開著、不能送進置物櫃（不再算設定錯）" + JSON.stringify(nc));
  // 測試要開出「有網址、沒有代碼」的編譯站，不能被這台電腦真的 dev/ota.env 影響：BABIT_OTA_CODE=off＝明講沒有代碼，不看檔案裡的
  const nf = loadOtaConfig({ env: { BABIT_OTA_URL: "https://ota.bato.tw", BABIT_OTA_CODE: "off" }, file: real });
  say(nf && nf.url === "https://ota.bato.tw" && nf.code === "", "BABIT_OTA_CODE=off：dev/ota.env 寫著代碼也不用");
  const nf2 = loadOtaConfig({ env: { BABIT_OTA_CODE: "off" }, file: real });
  say(nf2 && nf2.url === "https://file.workers.dev" && nf2.code === "", "BABIT_OTA_CODE=off、網址沒設：網址照樣讀 dev/ota.env，代碼不讀");
  say(throws(() => loadOtaConfig({ env: { BABIT_OTA_URL: "https://a.workers.dev/x\"y", BABIT_OTA_CODE: "t" } }), /BABIT_OTA_URL/) &&
      throws(() => loadOtaConfig({ env: { BABIT_OTA_URL: "https://a.workers.dev/?q=1", BABIT_OTA_CODE: "t" } }), /BABIT_OTA_URL/) &&
      throws(() => loadOtaConfig({ env: { BABIT_OTA_URL: "nope", BABIT_OTA_CODE: "t" } }), /BABIT_OTA_URL/), "網址看不懂、帶查詢字串或引號：不收");
  say(throws(() => loadOtaConfig({ env: { BABIT_OTA_URL: "https://a.workers.dev", BABIT_OTA_CODE: "中文" } }), /BABIT_OTA_CODE/), "代碼要能放進標頭（只收英數字與符號）");
  say(configHeader("https://locker.x.workers.dev") === '#define BP_OTA_URL "https://locker.x.workers.dev"\n', "bp_ota_config.h：一行 #define BP_OTA_URL \"…\"");

  console.log("── 兩段式：分割表");
  say(!!LAYOUT && !!PARTITIONS_CSV, "ota.js 有 LAYOUT 與 PARTITIONS_CSV");
  const rows = String(PARTITIONS_CSV || "").split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#"))
    .map((l) => l.split(",").map((x) => x.trim())).map(([name, type, sub, off, size]) => ({ name, type, sub, off: Number(off), size: Number(size) }));
  const row = (sub) => rows.find((r) => r.sub === sub) || {};
  const L = LAYOUT || { ota0: {}, factory: {} };
  say(row("nvs").off === 0x9000 && row("nvs").size === 0x5000, "NVS 留在 0x9000–0xE000（燈板存的 Wi-Fi 在這裡，不能動）");
  say(row("ota").off === 0xe000 && row("ota").size === 0x2000, "otadata 在 0xE000（8 KB）");
  // 2026-12-09 巴特定：作品放第一格、更新程式放後面。Arduino IDE 上傳一定把程式寫到 0x10000、在 0xE000 寫核心的 boot_app0.bin
  // （開機跑 ota_0）：作品在 0x10000，學員回家用 Arduino IDE 上傳就只換掉作品，更新程式留著
  say(row("ota_0").type === "app" && row("ota_0").off === 0x10000 && row("ota_0").size === 0x260000 && L.ota0.offset === 0x10000 && L.ota0.size === 0x260000,
      "ota_0（學員作品）在 0x10000（Arduino IDE 上傳寫程式的位置），" + (L.ota0.size || 0).toLocaleString() + " 位元組");
  say(row("factory").type === "app" && row("factory").off === 0x270000 && row("factory").size === 0x180000 && L.factory.offset === 0x270000 && L.factory.size === 0x180000,
      "factory（更新程式）緊接在 0x270000，1.5 MB");
  say(row("coredump").off === 0x3f0000 && row("coredump").size === 0x10000, "coredump 照舊在最後 64 KB（0x3F0000）");
  say(rows.length > 0 && !rows.some((r) => r.sub === "ota_1" || r.sub === "spiffs"), "沒有第二個程式槽、沒有 SPIFFS（專案沒用到）");
  say(rows.length > 0 && rows.every((r) => r.type !== "app" || r.off % 0x10000 === 0), "程式分割都對齊 64 KB");
  const sorted = rows.slice().sort((a, b) => a.off - b.off);
  say(rows.length > 0 && sorted.every((r, i) => i === 0 || sorted[i - 1].off + sorted[i - 1].size <= r.off) && sorted[sorted.length - 1].off + sorted[sorted.length - 1].size <= 0x400000,
      "分割不重疊、全部放得進 4 MB");
  say(rows.length > 0 && rows.every((r, i) => i === 0 || rows[i - 1].off < r.off), "分割表照位址由小到大寫（ESP32 核心的 gen_esp32part.py 要這樣）");
  say(MERGED_APP_OFFSET === 0x10000, "arduino-cli 的 merged.bin 一律把程式放在 0x10000（MERGED_APP_OFFSET）：更新程式的 merged.bin 從這裡切出來");
  say(/BP_OTA_APP|學員作品/.test(appHeader()) && APP_HEADER === "bp_ota_app.h", "學員作品的 sketch 資料夾放 bp_ota_app.h");
  const us = updaterSketch(16);
  say(/#define BP_OTA_UPDATER/.test(us) && /#define PANEL 16/.test(us) && /#include "BatoPixel.h"/.test(us) && us.indexOf("BP_OTA_UPDATER") < us.indexOf("#include"),
      "更新程式的 sketch：#define BP_OTA_UPDATER、PANEL 照燈板，寫在 #include 前面");
  say(/#define PANEL 8/.test(updaterSketch(8)) && /#define PANEL 16/.test(updaterSketch(null)), "PANEL 8 也有；看不出來的當 16");

  console.log("── 兩段式：USB 上傳的映像");
  // 假的更新程式 merged.bin（已裁掉尾端的 0xFF）：開機程式、分割表、otadata、更新程式
  const merged = Buffer.alloc(0x10000 + 0x50000, 0xff);
  merged.fill(1, 0, 0x5000); merged.fill(2, 0x8000, 0x8c00); merged.fill(3, 0xe000, 0xe020); merged.fill(4, 0x10000);
  const app2 = Buffer.alloc(0x61234, 5);
  let img = { bin: [], parts: [] };
  try { img = usbImage(merged, app2); } catch (e) { say(false, "usbImage 丟錯：" + e.message); }
  const pp = img.parts.map((p) => [p.address, p.size]);
  // 2026-12-09 起切成五段（USB 上傳前工具頁一段一段問燈板，一樣的不寫）：otadata 跟更新程式分開——燈板進過更新模式、
  // 無線上傳過，otadata 就變了，更新程式還是同一份。
  // 同一天換順序（作品放第一格）：merged.bin 裡的更新程式在 0x10000（arduino-cli 一律放那裡），USB 上傳時寫到 factory（0x270000）；
  // 作品寫到 ota_0（0x10000）。寫的順序是更新程式在作品前面：中途拔掉的話作品那一格是壞的，燈板會開進更新程式
  say(JSON.stringify(pp) === JSON.stringify([[0, 0x8000], [0x8000, 0x1000], [0xe000, 0x2000], [0x270000, merged.length - 0x10000], [0x10000, app2.length]]),
      "五段：開機程式 [0, 0x8000)、分割表 [0x8000, 0x9000)、otadata [0xE000, 0x10000)、更新程式寫在 0x270000、學員作品寫在 0x10000：" +
      JSON.stringify(pp.map(([a, s]) => ["0x" + a.toString(16), s])));
  say(img.parts.map((p) => p.kind).join(",") === "boot,ptable,otadata,updater,app", "每段標明是什麼（kind），更新程式在作品前面：" + img.parts.map((p) => p.kind).join(","));
  const kindAt = Object.fromEntries(img.parts.map((p) => [p.kind, p.address]));
  say(kindAt.updater === L.factory.offset && kindAt.app === L.ota0.offset, "位址跟著 LAYOUT 走：更新程式寫在 factory、作品寫在 ota_0");
  const digest = (alg, b) => crypto.createHash(alg).update(b).digest("hex");
  let at = 0;
  const hashOk = img.parts.length === 5 && img.parts.every((p) => {
    const d = img.bin.subarray(at, at + p.size);
    at += p.size;
    return p.md5 === digest("md5", d) && p.sha256 === digest("sha256", d);
  });
  say(hashOk, "每段帶 md5 與 sha256（就是 bin 裡那一段算的）：工具頁拿 md5 跟燈板上的比、sha256 核對下載的那份");
  say(img.bin.length > 0 && img.bin.length === img.parts.reduce((n, p) => n + p.size, 0), "bin 就是各段接在一起（" + img.bin.length.toLocaleString() + " 位元組），中間的空白不送");
  say(img.bin[0] === 1 && img.bin[0x8000] === 2 && img.bin[0x9000] === 3 && img.bin[0x9000 + 0x2000] === 4 &&
      img.bin[0x9000 + merged.length - 0xe000] === 5 && img.bin[img.bin.length - 1] === 5, "每一段的內容都對得上");
  say(img.parts.length > 0 && !img.parts.some((p) => p.address < 0xe000 && p.address + p.size > 0x9000), "沒有一段碰到 NVS");
  say(throws(() => usbImage(Buffer.alloc(0x10000 + 0x180000 + 16, 4), app2), /更新程式/), "更新程式超過 factory（1.5 MB）：說是更新程式太大");
  say(!throws(() => usbImage(Buffer.alloc(0x10000 + 0x180000, 4), app2), /./), "更新程式剛好放滿 factory：不擋");
  say(throws(() => usbImage(Buffer.alloc(0x10000, 4), app2), /更新程式/), "merged.bin 沒有到 0x10000 之後（沒有更新程式）：說是更新程式不完整");
  say(throws(() => usbImage(merged, Buffer.alloc((L.ota0.size || 0) + 1, 5)), /作品/), "學員作品超過 ota_0：說作品太大");
  say(appTooBig(L.ota0.size) === null && /作品太大/.test(appTooBig(L.ota0.size + 1) || "") && /位元組/.test(appTooBig(L.ota0.size + 1) || ""),
      "作品大小檢查：剛好放得下不擋；超過的說「作品太大」與上限「" + appTooBig(L.ota0.size + 1) + "」");

  console.log("── 兩段式：repo 附的 8×8、16×16 更新程式組出來的映像");
  const realImg = {};
  for (const pn of [8, 16]) {
    let u = null;
    try { u = fs.readFileSync(path.join(__dirname, "updater", `updater-p${pn}.bin`)); } catch (_) {}
    if (!u) { say(false, `repo 裡沒有 station/updater/updater-p${pn}.bin`); continue; }
    try { realImg[pn] = usbImage(u, app2); } catch (e) { say(false, `${pn}×${pn}：usbImage 丟錯：` + e.message); continue; }
    const byKind = Object.fromEntries(realImg[pn].parts.map((p) => [p.kind, p]));
    say(!!byKind.updater && byKind.updater.address === L.factory.offset && byKind.updater.size === u.length - 0x10000 && byKind.updater.md5 === digest("md5", u.subarray(0x10000)),
        `${pn}×${pn}：更新程式那一段是 updater-p${pn}.bin 從 0x10000 到結尾，寫在 factory（0x${(byKind.updater || { address: 0 }).address.toString(16)}），md5 對得上`);
    say(!!byKind.app && byKind.app.address === L.ota0.offset, `${pn}×${pn}：作品寫在 ota_0（0x${(byKind.app || { address: 0 }).address.toString(16)}）`);
    say(!!byKind.boot && byKind.boot.md5 === digest("md5", u.subarray(0, 0x8000)) && !!byKind.otadata && byKind.otadata.md5 === digest("md5", u.subarray(0xe000, 0x10000)),
        `${pn}×${pn}：開機程式、otadata 的 md5 也對得上`);
  }
  const updOf = (pn) => ((realImg[pn] && realImg[pn].parts.find((p) => p.kind === "updater")) || {}).md5;
  say(!!updOf(8) && !!updOf(16) && updOf(8) !== updOf(16), "8×8 與 16×16 的更新程式不一樣（換燈板大小時工具頁會重寫更新程式）");

  console.log("── 兩段式：更新程式的鍵與 repo 附的更新程式");
  const lib = "// 函式庫\nint a;\n";
  const k16 = updaterKey(lib, 16, "https://ota.bato.tw");
  say(/^[0-9a-f]{40}$/.test(k16), "鍵是 40 位 16 進位（sha1）");
  say(updaterKey(lib.replace(/\n/g, "\r\n"), 16, "https://ota.bato.tw") === k16, "函式庫的換行是 CRLF 還是 LF 都一樣（Windows 與 Mac 拿到的檔案行尾不同）");
  say(updaterKey(lib, 8, "https://ota.bato.tw") !== k16 && updaterKey(lib + " ", 16, "https://ota.bato.tw") !== k16 &&
      updaterKey(lib, 16, "https://x.example") !== k16, "燈板大小、函式庫、置物櫃網址任一個不同，鍵就不同");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "updater-"));
  const blob = Buffer.alloc(0x20000, 7);
  const k8 = updaterKey(lib, 8, "https://ota.bato.tw");
  fs.writeFileSync(path.join(dir, "updater-p8.bin"), blob);
  const sha = crypto.createHash("sha256").update(blob).digest("hex");
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ url: "https://ota.bato.tw", p8: { key: k8, file: "updater-p8.bin", size: blob.length, sha256: sha } }));
  const got = bundledUpdater(dir, 8, k8);
  say(got && Buffer.compare(got, blob) === 0, "repo 附的更新程式：鍵對得上就用");
  say(bundledUpdater(dir, 8, k16) === null, "鍵對不上（函式庫改過、網址不同）：不用");
  say(bundledUpdater(dir, 16, k16) === null, "清單裡沒有這種燈板：不用");
  fs.writeFileSync(path.join(dir, "updater-p8.bin"), Buffer.alloc(0x20000, 8));
  say(bundledUpdater(dir, 8, k8) === null, "檔案內容跟清單的 sha256 不合（壞掉或被換掉）：不用");
  say(bundledUpdater(path.join(dir, "沒有"), 8, k8) === null, "沒有這個資料夾：不用（也不丟錯）");
  fs.rmSync(dir, { recursive: true, force: true });

  console.log("── 配對碼");
  say(["0000", "4827", "9999"].every(validPair) && !["482", "48270", "abcd", "", null, " 482", "4827\n"].some(validPair), "只收 4 位數字");

  console.log("── 送進置物櫃（假的置物櫃）");
  const calls = [];
  let lockerReply = () => new Response(JSON.stringify({ ok: true, seq: 7 }), { status: 200 });
  const fakeFetch = async (url, opts = {}) => { calls.push({ url, opts }); return lockerReply(url, opts); };
  const app = Buffer.from(Array.from({ length: 5000 }, (_, i) => i & 255));
  let compileResult = { ok: true, app };
  const compiled = [];
  const ota = createOta({ config: { url: "https://locker.example.test", code: "sekrit" }, compileApp: async (code) => { compiled.push(code); return compileResult; }, fetch: fakeFetch });
  say(JSON.stringify(ota.configReply()) === JSON.stringify({ enabled: true, twoStage: true, askCode: false }), "有網址有代碼：/ota/config 回 enabled（能送）、twoStage 都是 true（askCode false：沒開輸入代碼）");
  let r = await ota.send("4827", "程式");
  const put = calls[0] || { opts: { headers: {} } };
  say(r.ok === true && r.seq === 7 && r.size === app.length, "送出：回 ok、seq、size " + JSON.stringify(r));
  say(put.url === "https://locker.example.test/ota/4827/bin" && put.opts.method === "PUT" && put.opts.headers["X-Babit-Code"] === "sekrit" &&
      put.opts.headers["X-Babit-Sha256"] === crypto.createHash("sha256").update(app).digest("hex") && Buffer.compare(Buffer.from(put.opts.body), app) === 0,
      "PUT 到置物櫃：帶代碼與整份的 sha256，內容就是 sketch.ino.bin");
  say(compiled[0] === "程式", "用學員的程式編");
  r = await ota.send("48a7", "程式");
  say(r.ok === false && /4 位數/.test(r.error) && compiled.length === 1, "配對碼不對：不編、回說明");
  compileResult = { ok: false, log: "error: 壞掉了" };
  r = await ota.send("4827", "程式");
  say(r.ok === false && r.log === "error: 壞掉了" && calls.length === 1, "編譯失敗：照 /compile/firmware 的格式回 log，不上傳");
  compileResult = { ok: true, superseded: false, app: null };
  r = await ota.send("4827", "程式");
  say(r.ok === false && !!r.error && calls.length === 1, "編好了卻拿不到 sketch.ino.bin：回錯誤、不上傳");
  compileResult = { ok: true, app };
  lockerReply = () => new Response(JSON.stringify({ ok: false, error: "代碼不對" }), { status: 401 });
  r = await ota.send("4827", "程式");
  say(r.ok === false && /代碼/.test(r.error), "置物櫃回 401：說是代碼的問題「" + r.error + "」");
  lockerReply = () => { throw new TypeError("fetch failed"); };
  r = await ota.send("4827", "程式");
  say(r.ok === false && /連不上/.test(r.error), "連不上置物櫃：「" + r.error + "」");

  console.log("── 轉問進度");
  const st = { ready: true, seq: 7, board: { state: "downloading", pct: 50, err: "", ago: 1 } };
  lockerReply = () => new Response(JSON.stringify(st), { status: 200 });
  calls.length = 0;
  r = await ota.status("4827");
  say(r.status === 200 && JSON.stringify(r.body) === JSON.stringify(st) && calls[0].url === "https://locker.example.test/ota/4827/status" &&
      calls[0].opts.headers["X-Babit-Code"] === "sekrit", "GET 置物櫃的 status（帶代碼），原樣回給工具頁");
  // 撞號偵測（2026-12-09）：置物櫃回的 conflict 照原樣給工具頁
  const stc = { ready: true, seq: 7, conflict: true, board: { state: "waiting", pct: 0, err: "", ago: 1 } };
  lockerReply = () => new Response(JSON.stringify(stc), { status: 200 });
  r = await ota.status("4827");
  say(r.status === 200 && r.body.conflict === true, "置物櫃說這個號碼撞號（conflict true）：原樣給工具頁");
  r = await ota.status("12");
  say(r.status === 400 && r.body.ok === false, "配對碼不對：400");
  lockerReply = () => { throw new TypeError("fetch failed"); };
  r = await ota.status("4827");
  say(r.status === 502 && r.body.ok === false && /連不上/.test(r.body.error), "連不上置物櫃：502");

  console.log("── 有網址、沒有代碼（學員版）：USB 上傳照樣兩段式，不能送進置物櫃");
  calls.length = 0;
  const nocode = createOta({ config: { url: "https://ota.bato.tw", code: "" }, compileApp: async () => { throw new Error("不該編"); }, fetch: fakeFetch });
  say(JSON.stringify(nocode.configReply()) === JSON.stringify({ enabled: false, twoStage: true, askCode: false }), "/ota/config 回 enabled false、twoStage true（沒開 askCode）");
  r = await nocode.send("4827", "程式");
  say(r.ok === false && /代碼/.test(r.error) && /USB/.test(r.error) && calls.length === 0, "/ota/send 不編、不連置物櫃，說是沒有代碼「" + r.error + "」");
  r = await nocode.status("4827");
  say(r.body.ok === false && /代碼/.test(r.body.error) && calls.length === 0, "/ota/status 也是");

  console.log("── 沒開無線版");
  const off = createOta({ config: null, compileApp: async () => { throw new Error("不該編"); }, fetch: fakeFetch });
  say(JSON.stringify(off.configReply()) === JSON.stringify({ enabled: false, twoStage: false, askCode: false }), "/ota/config 回 enabled、twoStage 都是 false");
  r = await off.send("4827", "程式");
  say(r.ok === false && /BABIT_OTA_URL/.test(r.error), "/ota/send 回說明「" + r.error + "」");
  r = await off.status("4827");
  say(r.body.ok === false && /BABIT_OTA_URL/.test(r.body.error), "/ota/status 也是");

  console.log("── 代碼的第三個來源：local/ota_code.txt（2026-12-09，隨身碟的安裝包複製進來、或學員在工具頁輸入的）");
  {
    const devFile = "BABIT_OTA_CODE=DevCode";
    let k = loadOtaConfig({ env: {}, file: null, localCode: "  Class-Code-9 \r\n" });
    say(k && k.code === "Class-Code-9" && k.codeSource === "local", "只有 local/ota_code.txt：讀進來，去空白、大小寫照原樣（不轉小寫） " + JSON.stringify(k));
    k = loadOtaConfig({ env: {}, file: devFile, localCode: "local-code" });
    say(k.code === "DevCode" && k.codeSource === "dev", "dev/ota.env 優先於 local/ota_code.txt（大小寫照原樣）");
    k = loadOtaConfig({ env: { BABIT_OTA_CODE: " EnvCode " }, file: devFile, localCode: "local-code" });
    say(k.code === "EnvCode" && k.codeSource === "env", "環境變數最優先（去空白、大小寫照原樣）");
    k = loadOtaConfig({ env: { BABIT_OTA_CODE: "off" }, file: null, localCode: "local-code" });
    say(k.code === "" && k.codeSource === "", "BABIT_OTA_CODE=off：local/ota_code.txt 也不讀");
    say(loadOtaConfig({ env: { BABIT_OTA_URL: "off" }, file: null, localCode: "local-code" }) === null, "BABIT_OTA_URL=off：整個關掉");
    k = loadOtaConfig({ env: {}, file: null, localCode: "\n\n  second-line-is-ignored? \nxx" });
    say(k.code === "second-line-is-ignored?", "檔案前面的空行跳過，只讀第一個有字的那一行");
    k = loadOtaConfig({ env: {}, file: null, localCode: "中文代碼" });
    say(k && k.code === "" && k.codeSource === "", "local/ota_code.txt 寫壞（不能放進標頭）：當成沒有代碼，編譯站照樣開（不丟錯）");
    k = loadOtaConfig({ env: {}, file: null, localCode: "" });
    say(k.code === "" && k.codeSource === "", "空檔案：沒有代碼");
    k = loadOtaConfig({ env: {}, file: null });
    say(k.code === "" && k.codeSource === "", "沒有檔案：沒有代碼");
  }

  console.log("── 學員在工具頁輸入代碼（POST /ota/code）");
  {
    const saved = [];
    const seen = [];
    let reply = () => new Response(JSON.stringify({ ready: false, seq: 0, board: {} }), { status: 200 });
    const f2 = async (url, opts = {}) => { seen.push({ url, opts }); return reply(url, opts); };
    const cfg = { url: "https://locker.example.test", code: "", codeSource: "" };
    const o = createOta({ config: cfg, compileApp: async () => ({ ok: true, app: Buffer.from("x") }), fetch: f2, askCode: true, saveCode: (c) => saved.push(c) });
    say(JSON.stringify(o.configReply()) === JSON.stringify({ enabled: false, twoStage: true, askCode: true }), "沒有代碼、可以輸入：/ota/config 回 askCode true " + JSON.stringify(o.configReply()));
    reply = () => new Response(JSON.stringify({ ok: false, error: "代碼不對" }), { status: 401 });
    let q = await o.setCode("Wrong-One");
    say(q.ok === false && /代碼不對，請跟老師確認/.test(q.error) && saved.length === 0 && cfg.code === "", "置物櫃回 401：「" + q.error + "」，不存");
    say(seen[0] && /\/ota\/\d{4}\/status$/.test(seen[0].url) && seen[0].opts.headers["X-Babit-Code"] === "Wrong-One", "拿代碼去問置物櫃一個要代碼的端點（status），代碼照原樣（不轉小寫）");
    reply = () => { throw new TypeError("fetch failed"); };
    q = await o.setCode("abc");
    say(q.ok === false && /連不上置物櫃/.test(q.error) && !/代碼不對/.test(q.error) && saved.length === 0, "連不上置物櫃：另一句「" + q.error + "」，不存");
    reply = () => new Response(JSON.stringify({ ok: false, error: "代碼錯太多次，先鎖 5 分鐘，請過一下再試" }), { status: 429 });
    q = await o.setCode("abc");
    say(q.ok === false && /5 分鐘/.test(q.error) && saved.length === 0, "置物櫃說試太多次：照它的話說「" + q.error + "」，不存");
    q = await o.setCode("   ");
    say(q.ok === false && /輸入/.test(q.error), "空的：「" + q.error + "」");
    q = await o.setCode("中文");
    say(q.ok === false && saved.length === 0, "不能放進標頭的字：不收「" + q.error + "」");
    reply = () => new Response(JSON.stringify({ ready: false, seq: 0, board: {} }), { status: 200 });
    q = await o.setCode("  Class-Code-9 ");
    say(q.ok === true && saved.length === 1 && saved[0] === "Class-Code-9", "代碼對：存進去（去空白、大小寫照原樣）" + JSON.stringify(saved));
    say(cfg.code === "Class-Code-9" && JSON.stringify(o.configReply()) === JSON.stringify({ enabled: true, twoStage: true, askCode: true }),
        "之後就當成有代碼：enabled true（askCode 還是 true：代碼換了可以再輸入）");
    say(!JSON.stringify(q).toLowerCase().includes("class-code-9"), "回應裡沒有代碼本身");
    // 送出去的也是原樣：放程式、查進度都帶 "Class-Code-9"
    seen.length = 0;
    await o.send("4827", "程式");
    await o.status("4827");
    say(seen.length === 2 && seen.every((x) => x.opts.headers["X-Babit-Code"] === "Class-Code-9"), "存好的代碼送出去：大小寫照原樣 " + JSON.stringify(seen.map((x) => x.opts.headers["X-Babit-Code"])));
    // 存好的代碼後來不對了（老師換了代碼）：送的時候說清楚，工具頁再問一次
    reply = () => new Response(JSON.stringify({ ok: false, error: "代碼不對" }), { status: 401 });
    q = await o.send("4827", "程式");
    say(q.ok === false && q.badCode === true && /代碼/.test(q.error) && /老師/.test(q.error), "存的代碼被換掉了：送出回 badCode「" + q.error + "」");
    reply = () => new Response(JSON.stringify({ ok: false, error: "這個月的無線上傳額度用完了，請用 USB 上傳" }), { status: 503 });
    q = await o.send("4827", "程式");
    say(q.ok === false && q.error === "這個月的無線上傳額度用完了，請用 USB 上傳", "置物櫃回 503 的中文：原樣給學員看「" + q.error + "」");
    reply = () => new Response(JSON.stringify({ ok: false, error: "這台電腦 10 分鐘內送給太多個配對碼了，請過幾分鐘再試" }), { status: 429 });
    q = await o.send("4827", "程式");
    say(q.ok === false && /太多個配對碼/.test(q.error) && !q.badCode, "置物櫃回 429：原樣給學員看「" + q.error + "」");

    // 代碼寫在設定裡（環境變數、dev/ota.env）的編譯站、雲端版：不能從工具頁輸入
    const fixed = createOta({ config: { url: "https://locker.example.test", code: "teacher", codeSource: "env" }, compileApp: async () => ({ ok: false }), fetch: f2, askCode: true, saveCode: (c) => saved.push(c) });
    say(fixed.configReply().askCode === false, "代碼寫在環境變數：askCode false");
    q = await fixed.setCode("abc");
    say(q.ok === false && saved.length === 1, "代碼寫在環境變數：不能從工具頁改「" + q.error + "」");
    const cloud = createOta({ config: { url: "https://locker.example.test", code: "", codeSource: "" }, compileApp: async () => ({ ok: false }), fetch: f2, askCode: false, saveCode: (c) => saved.push(c) });
    say(cloud.configReply().askCode === false && cloud.configReply().enabled === false, "雲端版（askCode: false）：沒有代碼就不出現、也不問");
    q = await cloud.setCode("abc");
    say(q.ok === false && saved.length === 1, "雲端版：setCode 不收");
    const offc = createOta({ config: null, compileApp: async () => ({ ok: false }), fetch: f2, askCode: true, saveCode: (c) => saved.push(c) });
    say(offc.configReply().askCode === false, "沒開無線版：askCode false");
  }

  // 2026-12-09：置物櫃數代碼猜錯改成「IP＋編譯站編號」一台一台數（教室全班共用一個 IP，不能一個人錯就全班鎖）。
  // 編譯站自己產生一個隨機編號、只產生一次（local/station_id.txt），帶代碼去問置物櫃時都放在標頭 X-Babit-Station
  console.log("── 編譯站編號（X-Babit-Station）");
  {
    const { STATION_HEADER, validStationId = () => false, loadStationId = () => ({ id: "" }) } = require("./ota.js");
    say(STATION_HEADER === "X-Babit-Station", "標頭名稱 X-Babit-Station");
    const seen = [];
    const f3 = async (url, opts = {}) => { seen.push({ url, opts }); return new Response(JSON.stringify(url.endsWith("/bin") ? { ok: true, seq: 1 } : { ready: false, seq: 0, board: {} }), { status: 200 }); };
    const ID = "0123456789abcdef0123456789abcdef";
    const cfg = { url: "https://locker.example.test", code: "", codeSource: "" };
    const o = createOta({ config: cfg, compileApp: async () => ({ ok: true, app: Buffer.from("x") }), fetch: f3, askCode: true, saveCode: () => {}, stationId: ID });
    await o.setCode("abc");
    await o.send("4827", "程式");
    await o.status("4827");
    const hs = seen.map((c) => (c.opts.headers || {})[STATION_HEADER]);
    say(seen.length === 3 && hs.every((h) => h === ID), "驗代碼、放程式、查進度三種請求都帶編號：" + JSON.stringify(hs));
    const noId = createOta({ config: { url: "https://locker.example.test", code: "c" }, compileApp: async () => ({ ok: true, app: Buffer.from("x") }), fetch: f3 });
    seen.length = 0;
    await noId.status("4827");
    say(seen.length === 1 && !(STATION_HEADER in seen[0].opts.headers), "沒給編號：不帶這個標頭");

    // loadStationId：read／write 換成假的，看「只產生一次」與「檔案壞掉也開得起來」
    let file = null, writes = 0;
    const read = () => { if (file === null) { const e = new Error("ENOENT"); e.code = "ENOENT"; throw e; } return file; };
    const write = (t) => { writes++; file = t; };
    const a = loadStationId({ read, write });
    say(validStationId(a.id) && writes === 1 && String(file).trim() === a.id, "第一次：產生一個隨機編號（" + String(a.id).length + " 個字）、寫進檔案");
    const b = loadStationId({ read, write });
    say(b.id === a.id && writes === 1, "第二次：讀檔案裡的，不再產生");
    const c2 = loadStationId({ read, write: () => { throw new Error("不該寫"); } });
    say(c2.id === a.id, "檔案裡有合格的編號：不寫");
    say(loadStationId({ read: () => { const e = new Error("ENOENT"); e.code = "ENOENT"; throw e; }, write }).id !== a.id, "每台電腦（沒有檔案）產生的都不一樣");
    file = "壞掉的 內容\n";
    writes = 0;
    const d = loadStationId({ read, write });
    say(validStationId(d.id) && writes === 1 && String(file).trim() === d.id, "檔案內容壞掉：重新產生、寫回去");
    const e2 = loadStationId({ read: () => { throw new Error("EACCES"); }, write: () => { throw new Error("EACCES"); } });
    say(validStationId(e2.id) && e2.saved === false, "讀不到也寫不了：照樣有編號（這次執行期間用），不丟錯");
    say(validStationId(ID) && !validStationId("short") && !validStationId("a".repeat(65)) && !validStationId("abc def 0123456789") && !validStationId(""), "編號的格式：16–64 個英數字（跟置物櫃一樣）");
  }

  // 巴特 2026-12-09 拍到：無線上傳下載的那幾秒，燈板會整片亂閃（半片變綠、整片全白、整片暗掉）。
  // 原因是寫 flash 的時候 CPU 會暫停幾毫秒，剛好正在送給燈珠的資料就斷掉、後面的燈讀到亂的。
  // 規矩：更新程式裡每一次動 flash（Update.begin／write／end）都要先拿鎖，更新模式送燈板資料（bp_ota_show）也拿同一把鎖。
  // 這件事在電腦上重現不出來（要真的 flash 和燈珠），這裡只檢查函式庫照規矩寫，免得以後有人直接呼叫 Update.write 或 bp_show。
  console.log("── 函式庫：更新程式寫 flash 跟送燈板資料互相排開");
  {
    const lib = fs.readFileSync(path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h"), "utf8").replace(/\r\n/g, "\n");
    const a = lib.indexOf("#ifdef BP_OTA\n// ── 無線上傳（試做）：更新模式（板子）");
    const b = lib.indexOf("// ── 學員用：begin()／show()／seconds()");
    const ota = a >= 0 && b > a ? lib.slice(a, b) : "";
    say(ota.length > 5000, "找得到更新模式那一段（" + ota.length + " 字）");
    const code = ota.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");         // 拿掉註解再找
    const calls = [...code.matchAll(/Update\.(begin|write|end)\s*\(/g)].map((m) => m.index);
    const guarded = (at) => { const before = code.slice(Math.max(0, at - 160), at), after = code.slice(at, at + 260);
      return /bp_ota_flash_lock\(\);[^;{}]*$/.test(before.replace(/\s+/g, " ")) && /bp_ota_flash_unlock\(\);/.test(after); };
    say(calls.length >= 3 && calls.every(guarded), "Update.begin／write／end 共 " + calls.length + " 處，每一處前面都先 bp_ota_flash_lock()、後面 bp_ota_flash_unlock()");
    say(/inline void bp_ota_show\(\)\s*\{\s*bp_ota_flash_lock\(\);\s*bp_show\(\);\s*bp_ota_flash_unlock\(\);\s*\}/.test(code), "bp_ota_show()：拿同一把鎖才送燈板資料");
    // 只看「網路的工作開著」的那個迴圈：離開更新模式之後、begin() 裡的 bp_show() 那時候沒有人在寫 flash
    const la = code.indexOf("xTaskCreatePinnedToCore(bp_ota_net_task"), lb = code.indexOf("if (bp_ota_ended) break;", la);
    const loop = la >= 0 && lb > la ? code.slice(la, lb) : "";
    say(loop.length > 300 && /bp_ota_show\(\)/.test(loop) && !/[^_a-z]bp_show\(\)/.test(loop), "網路工作開著的那個迴圈只用 bp_ota_show()，不直接呼叫 bp_show()");
    say(/bp_ota_flash_mx\s*=\s*xSemaphoreCreateMutex\(\)/.test(code) && code.indexOf("xSemaphoreCreateMutex") < code.indexOf("xTaskCreatePinnedToCore(bp_ota_net_task"),
        "鎖在開網路工作之前就建好");
    // 巴特 2026-12-09：加了鎖之後還是會閃。壞掉的那幾格是「送到一半斷掉，後面的燈全部變成剛剛那個顏色」，代表下載時（收資料、解密很忙）
    // 送燈板資料本身就會被拖慢而壞掉，不只是寫 flash 那一下。規矩改成：下載期間主程式不自己重畫（bp_ota_hold），
    // 只有網路那邊停下來的時間點（開始下載前、每 25%）叫它畫一格（bp_ota_sync_frame），畫的時候網路是停的
    say(/if\s*\(\s*!bp_ota_hold\s*\|\|\s*bp_ota_draw_req\s*\)/.test(loop), "迴圈：下載中（bp_ota_hold）不自己重畫，網路那邊叫了（bp_ota_draw_req）才畫");
    const dl = code.slice(code.indexOf("inline bool bp_ota_download("), code.indexOf("static void bp_ota_net_task"));
    const net = code.slice(code.indexOf("static void bp_ota_net_task"), code.indexOf("inline void bp_ota_mode()"));
    say(/bp_ota_hold\s*=\s*true;[\s\S]{0,200}bp_ota_sync_frame\(\);[\s\S]{0,400}bp_ota_download\(/.test(net), "開始下載前：先停住、畫好「下載中」那一格，才去下載");
    say(/bp_ota_sync_frame\(\);[\s\S]{0,200}bp_ota_report\(api, apiTls, BP_OTA_DOWNLOADING/.test(dl), "每 25%：網路停下來的時候畫一格，再回報進度");
    say(/bp_ota_hold\s*=\s*false;/.test(net.slice(net.indexOf("下載失敗"))), "下載失敗：放開，燈板恢復自己重畫");
    say(/ led=%lu/.test(dl), "燈板回報的診斷多一項 led=（下載期間送了幾次燈板資料）");
  }

  // 2026-12-09 分割表換順序（作品放第一格）：舊排法（factory 0x10000、ota_0 0x190000）的燈板也要照樣能用——
  // 函式庫一律用種類找 factory／ota_0，不寫死位址；無線上傳寫作品用核心的 Update（從 factory 跑時它自己挑 ota_0）
  console.log("── 函式庫：用種類找分割，不寫死位址（新舊排法的燈板都能用）");
  {
    const lib = fs.readFileSync(path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h"), "utf8").replace(/\r\n/g, "\n");
    const code = lib.split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
    say(/esp_partition_find_first\(ESP_PARTITION_TYPE_APP,\s*ESP_PARTITION_SUBTYPE_APP_FACTORY/.test(code), "作品找更新程式：用種類（factory）找");
    say(/esp_partition_find_first\(ESP_PARTITION_TYPE_APP,\s*ESP_PARTITION_SUBTYPE_APP_OTA_0/.test(code), "更新程式找作品：用種類（ota_0）找");
    say(!/0x(?:0*190000|0*270000|0*3f0000)\b/i.test(code), "函式庫裡沒有寫死分割的位址（0x190000、0x270000、0x3F0000）");
    say(/Update\.begin\(\(size_t\)len,\s*U_FLASH\)/.test(code), "無線上傳寫作品用核心的 Update（自己挑下一個程式槽），不寫死位址");
  }

  // 2026-12-09 巴特定：配對碼可以改（預設照舊用晶片序號算；備案是替單一塊燈板改號碼）。板子那一側（NVS、序列埠、更新模式的流程）
  // 在電腦上跑不了，純函式在 preview/test_ota.js 測；這裡核對函式庫照規矩寫
  console.log("── 函式庫：改過的配對碼存在 NVS、清掉 Wi-Fi 不會清掉它、更新模式用改過的號碼");
  {
    const lib = fs.readFileSync(path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h"), "utf8").replace(/\r\n/g, "\n");
    const a = lib.indexOf("#ifdef BP_OTA\n// ── 無線上傳（試做）：更新模式（板子）");
    const b = lib.indexOf("// ── 學員用：begin()／show()／seconds()");
    const code = (a >= 0 && b > a ? lib.slice(a, b) : "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
    const fn = (head) => { const i = code.indexOf(head); if (i < 0) return ""; const j = code.indexOf("\n}\n", i); return code.slice(i, j < 0 ? undefined : j); };
    const lineDone = fn("inline void bp_ota_line_done()");
    say(/bp_ota_pair_line\(/.test(lineDone) && lineDone.indexOf("bp_ota_pair_line(") < lineDone.indexOf("bp_ota_wifi_cmd("),
        "序列埠的每一行先看是不是配對碼的指令（BPPAIR），不是才交給 Wi-Fi 的指令");
    const pairStore = fn("inline bool bp_ota_pair_store("), pairLoad = fn("inline int bp_ota_pair_load(");
    say(/pr\.begin\("bpwifi"/.test(pairStore) && /"pair"/.test(pairStore) && /pr\.begin\("bpwifi"/.test(pairLoad) && /"pair"/.test(pairLoad),
        "改過的號碼存在 NVS 的 bpwifi 命名空間（跟 Wi-Fi 同一個地方），鍵是 pair");
    const save = fn("inline bool bp_ota_save(");
    say(/remove\("nets"\)/.test(save) && !/"pair"/.test(save) && !/\bpr\.clear\(\)|nvs_erase_all/.test(code),
        "清掉 Wi-Fi（BPWIFI-）只刪 nets 那個鍵，不碰配對碼；整個更新模式沒有清掉整個命名空間的寫法");
    const mode = fn("inline void bp_ota_mode()");
    const loopAt = mode.indexOf("xTaskCreatePinnedToCore(bp_ota_net_task");
    say(loopAt > 0 && /bp_ota_pair_load\(\)/.test(mode.slice(0, loopAt)) && /bp_ota_chip_hash\(/.test(mode.slice(0, loopAt)),
        "進更新模式先算晶片的雜湊、讀改過的號碼，才開網路的工作（畫面、去置物櫃都用改過的那個）");
    say(/inline String bp_ota_url[\s\S]{0,400}xSemaphoreTake\(bp_ota_lock/.test(code), "去置物櫃的網址拿號碼時先拿鎖（序列埠那邊可能正在改號碼）");
    const pl = fn("inline bool bp_ota_pair_line(");
    say(/bp_ota_pair_store\(/.test(pl) && /xSemaphoreTake\(bp_ota_lock/.test(pl),
        "改號碼：先存進 NVS，成功才在鎖裡換掉現在用的號碼");
    // 更新模式不會自己離開（2026-12-24 巴特定：無線上傳比較好上，重開機才回到作品）：沒有兩分鐘的計時、沒有地方叫網路收工；
    // 兩段式的更新程式一進來，燈板裡有作品就先把下次開機改回作品（不重開），所以拔電再插就回到遊戲
    say(!/BP_OTA_IDLE_MS|bp_ota_idle_from/.test(code) && !/bp_ota_stop\s*=\s*true/.test(code),
        "更新模式不會自己離開：沒有兩分鐘的計時，也沒有地方叫網路那邊收工");
    const modeHead = mode.slice(0, loopAt);
    say(/#ifdef BP_OTA_UPDATER[\s\S]*?bp_ota_app_ready\(\)[\s\S]{0,300}esp_ota_set_boot_partition\(bp_ota_app_part\(\)\)/.test(modeHead),
        "兩段式的更新程式一進來：燈板裡有作品就先把下次開機改回作品（重開機就回到遊戲）");
    // 撞號偵測（2026-12-09，第三件）：更新程式問置物櫃有沒有新程式（meta）時多帶標頭 X-Babit-Chip＝晶片序號的雜湊
    const net = fn("static void bp_ota_net_task(");
    say(/api\.begin\(\*tls,\s*bp_ota_url\("\/meta"\)\)\)\s*\{\s*api\.addHeader\("X-Babit-Chip",\s*bp_ota_chip\);\s*code\s*=\s*api\.GET\(\)/.test(net),
        "問 meta 時帶標頭 X-Babit-Chip（晶片序號的雜湊，跟工具頁讀到的同一個）");
  }

  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
