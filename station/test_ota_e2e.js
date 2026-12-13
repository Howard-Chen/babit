// 無線上傳（試做）的端到端驗收：node station/test_ota_e2e.js（電腦要有工具鏈；第一次用無線版的 FQBN 編要 2–4 分鐘）
// 自己開三個東西、跑完自己關：
//   本機的置物櫃（wrangler dev，連接埠 8953）
//   無線版開著的編譯站（8958，BABIT_OTA_URL 指到本機的置物櫃）
//   沒開的編譯站（8959）：行為要跟以前完全一樣
// 兩段式（2026-12-07）：學員作品照一般設定編（不等更新程式），USB 上傳的映像＝更新程式（編譯站自己編、有快取）＋作品，分段送
// 驗的是「編譯 → 送進置物櫃 → 假的燈板拿到一樣的內容」這條路，不是燈板真的換上新程式（那要函式庫的更新模式與實機）
const fs = require("fs"), path = require("path"), http = require("http"), os = require("os"), crypto = require("crypto");
const { spawn, execFileSync } = require("child_process");
const { LAYOUT } = require("./ota.js");
// 五段的位址（2026-12-09 起作品放第一格：作品在 ota_0 0x10000、更新程式在 factory 0x270000；寫的順序是更新程式在作品前面）
const ADDRS = JSON.stringify([0, 0x8000, 0xe000, LAYOUT.factory.offset, LAYOUT.ota0.offset]);

const ROOT = path.join(__dirname, "..");
const LOCKER_PORT = 8953, ON_PORT = 8958, OFF_PORT = 8959;
const LOCKER = `http://127.0.0.1:${LOCKER_PORT}`;
const CODE = "e2e-" + crypto.randomBytes(8).toString("hex");
const PROG = (tag) => `// 測試\n#define PANEL 16\n#include "BatoPixel.h"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  dot(seconds() * 4, 0, RED);\n  show();\n}\n// ${tag}\n`;

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

function listening(port) {
  const q = `@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue).Count`;
  return Number(execFileSync("powershell", ["-NoProfile", "-Command", q], { encoding: "utf8" }).trim()) > 0;
}
function killPort(port) {
  const q = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }`;
  try { execFileSync("powershell", ["-NoProfile", "-Command", q]); } catch (_) {}
}
const killTree = (pid) => { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch (_) {} };

function req(port, method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers);
    if (body != null) h["Content-Length"] = Buffer.byteLength(body);
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 600000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString("utf8")); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, buf: Buffer.alloc(0), json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}
// 編譯站行程用自己的暫存資料夾：同一台電腦有別的編譯同時在跑時，arduino-cli 的 ctags 暫存檔才不會撞名
function station(port, extra) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-e2e-" + port + "-"));
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^(?:tmp|temp|tmpdir|babit_ota_url|babit_ota_code)$/i.test(k)) env[k] = process.env[k];
  Object.assign(env, { BATOPIXEL_PORT: String(port), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_ORIGINS: "", BATOPIXEL_CLASS_CODE: "",
                       TMP: tmp, TEMP: tmp, TMPDIR: tmp }, extra);
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.log = "";
  child.stdout.on("data", (c) => { child.log += c; });
  child.stderr.on("data", (c) => { child.log += c; });
  child.tmp = tmp;
  return child;
}
const upStation = async (port) => { for (let i = 0; i < 80; i++) { if ((await req(port, "GET", "/version")).status === 200) return true; await sleep(300); } return false; };
// 分割表（0x8000）裡 app0 的大小：min_spiffs 是 0x1E0000，預設的分割表是 0x140000
function app0Size(merged) {
  for (let at = 0x8000; at + 32 <= Math.min(merged.length, 0x9000); at += 32) {
    if (merged.readUInt16LE(at) !== 0x50aa) break;
    if (merged.toString("latin1", at + 12, at + 28).replace(/\0+$/, "") === "app0") return merged.readUInt32LE(at + 8);
  }
  return null;
}

// 分割表（0x8000）：每筆 32 位元組，0xAA50 開頭；type(1) subtype(1) offset(4) size(4) label(16)
function partTable(merged) {
  const out = [];
  for (let at = 0x8000; at + 32 <= Math.min(merged.length, 0x9000) && merged.readUInt16LE(at) === 0x50aa; at += 32)
    out.push({ type: merged[at + 2], sub: merged[at + 3], off: merged.readUInt32LE(at + 4), size: merged.readUInt32LE(at + 8),
               label: merged.toString("latin1", at + 12, at + 28).replace(/\0+$/, "") });
  return out;
}

(async () => {
  for (const p of [LOCKER_PORT, ON_PORT, OFF_PORT]) if (listening(p)) { console.log(`連接埠 ${p} 已經有程式在用：先關掉再跑`); process.exitCode = 2; return; }
  const persist = fs.mkdtempSync(path.join(os.tmpdir(), "ota-e2e-locker-"));
  const wargs = ["--yes", "wrangler@4", "dev", "--port", String(LOCKER_PORT), "--ip", "127.0.0.1", "--persist-to", JSON.stringify(persist),
                 "--var", "OTA_CODE:" + CODE, "--show-interactive-dev-session=false"];
  const wrangler = spawn("npx " + wargs.join(" "), [], { cwd: path.join(ROOT, "cloud", "ota-locker"), shell: true,
    env: Object.assign({}, process.env, { WRANGLER_SEND_METRICS: "false", CI: "1" }), stdio: ["ignore", "pipe", "pipe"] });
  let wlog = "";
  wrangler.stdout.on("data", (c) => { wlog += c; });
  wrangler.stderr.on("data", (c) => { wlog += c; });
  const on = station(ON_PORT, { BABIT_OTA_URL: LOCKER, BABIT_OTA_CODE: CODE });
  const off = station(OFF_PORT, { BABIT_OTA_URL: "off", BABIT_OTA_CODE: "" });
  const ONTMP = path.join(__dirname, "tmp", String(ON_PORT)), OFFTMP = path.join(__dirname, "tmp", String(OFF_PORT));
  try {
    let up = false;
    for (let i = 0; i < 240 && !up; i++) { try { up = (await fetch(LOCKER + "/")).status === 200; } catch (_) { await sleep(500); } }
    if (!up) { say(false, "置物櫃（wrangler dev）沒有起來：\n" + wlog.slice(-1500)); return; }
    if (!(await upStation(ON_PORT)) || !(await upStation(OFF_PORT))) { say(false, "編譯站沒有啟動：\n" + on.log.slice(-800) + "\n" + off.log.slice(-800)); return; }

    console.log("── 沒開無線版的編譯站：跟以前一樣");
    let r = await req(OFF_PORT, "GET", "/ota/config");
    say(r.status === 200 && r.json && r.json.enabled === false, "/ota/config → enabled false");
    r = await req(OFF_PORT, "POST", "/ota/send?pair=4827", { body: PROG("off") });
    say(r.json && r.json.ok === false && /BABIT_OTA_URL/.test(r.json.error || ""), "/ota/send → 說明沒開「" + ((r.json || {}).error || "") + "」");
    let t = Date.now();
    r = await req(OFF_PORT, "POST", "/compile/firmware", { body: PROG("off " + t) });
    say(r.json && r.json.ok === true, `/compile/firmware 照常（${Math.round((Date.now() - t) / 1000)} 秒）` + (r.json && !r.json.ok ? "：" + String(r.json.log || r.json.error).slice(0, 400) : ""));
    say(fs.existsSync(path.join(OFFTMP, "fw", "sketch", "sketch.ino")) && !fs.existsSync(path.join(OFFTMP, "fw-radio")) &&
        !fs.existsSync(path.join(OFFTMP, "fw", "sketch", "bp_ota_config.h")) && !fs.existsSync(path.join(OFFTMP, "fw", "sketch", "bp_ota_app.h")),
        "編在原本的 fw 資料夾、沒有 bp_ota_config.h 也沒有 bp_ota_app.h");
    const offBin = r.json && r.json.ok ? (await req(OFF_PORT, "GET", "/firmware/" + r.json.key)).buf : Buffer.alloc(0);
    say(app0Size(offBin) === 0x140000, "分割表是預設的（app0 0x" + (app0Size(offBin) || 0).toString(16) + "）");

    console.log("── 無線版開著的編譯站（兩段式）");
    r = await req(ON_PORT, "GET", "/ota/config");
    say(r.status === 200 && r.json && r.json.enabled === true, "/ota/config → enabled true");

    console.log("── 編譯 → 送進置物櫃 → 假的燈板拿到一樣的內容（學員作品照一般的設定編，不用等更新程式）");
    t = Date.now();
    const sentProg = PROG("ota " + t);
    r = await req(ON_PORT, "POST", "/ota/send?pair=4827", { body: sentProg });
    const sent = r.json || {}, sendSec = (Date.now() - t) / 1000;
    say(r.status === 200 && sent.ok === true && Number.isInteger(sent.seq) && sent.size > 100000 && sent.size < 700000,
        `/ota/send → ${JSON.stringify(sent).slice(0, 200)}（${sendSec.toFixed(1)} 秒，作品 ${(sent.size || 0).toLocaleString()} 位元組）`);
    say(fs.existsSync(path.join(ONTMP, "fw", "sketch", "bp_ota_app.h")) && !fs.existsSync(path.join(ONTMP, "fw", "sketch", "bp_ota_config.h")) &&
        !fs.existsSync(path.join(ONTMP, "fw-radio")), "學員作品編在一般的 fw 資料夾，放的是 bp_ota_app.h（沒有 bp_ota_config.h）");
    const appPath = path.join(ONTMP, "fw", "out", "sketch.ino.bin");
    const app = fs.existsSync(appPath) ? fs.readFileSync(appPath) : Buffer.alloc(0);
    say(app.length > 0 && !app.includes(Buffer.from(LOCKER)), "作品裡沒有置物櫃的網址（沒有編進 Wi-Fi 那一套）");
    const meta = await (await fetch(LOCKER + "/ota/4827/meta")).json();
    say(meta.ready === true && meta.seq === sent.seq && meta.size === app.length && meta.sha256 === sha(app), "燈板問 meta：大小與 sha256 跟 sketch.ino.bin 一樣");
    const got = await fetch(LOCKER + "/ota/4827/bin"), gotBuf = Buffer.from(await got.arrayBuffer());
    say(got.status === 200 && got.headers.get("content-length") === String(app.length) && Buffer.compare(gotBuf, app) === 0, "燈板下載：逐位元組相同（" + gotBuf.length + " 位元組）");
    say(app[0] === 0xe9, "送的是只有應用程式的 sketch.ino.bin（開頭 0xE9），不是 merged");

    console.log("── USB 上傳：更新程式＋學員作品");
    t = Date.now();
    r = await req(ON_PORT, "POST", "/compile/firmware", { body: PROG("usb " + t) });
    const usbSec = (Date.now() - t) / 1000;
    say(r.json && r.json.ok === true, `/compile/firmware（第一次要連更新程式一起編）：${usbSec.toFixed(1)} 秒` + (r.json && !r.json.ok ? "：" + String(r.json.log || r.json.error).slice(0, 600) : ""));
    const parts = (r.json && r.json.parts) || [];
    // 2026-12-09 起五段、每段帶 kind 與 md5（工具頁寫之前問燈板，一樣的不寫）
    say(JSON.stringify(parts.map((x) => x.address)) === ADDRS && parts.map((x) => x.kind).join(",") === "boot,ptable,otadata,updater,app",
        "回 parts：開機程式 0x0、分割表 0x8000、otadata 0xE000、更新程式 0x270000、作品 0x10000：" + JSON.stringify(parts.map((x) => [x.kind, x.address, x.size])));
    const onBin = r.json && r.json.ok ? (await req(ON_PORT, "GET", "/firmware/" + r.json.key)).buf : Buffer.alloc(0);
    say(onBin.length > 0 && onBin.length === parts.reduce((n, x) => n + x.size, 0) && onBin.length === r.json.size,
        `/firmware/<key> 是各段接在一起：${onBin.length.toLocaleString()} 位元組（中間的空白不送）`);
    const tbl = partTable(onBin), fac = tbl.find((x) => x.type === 0 && x.sub === 0x00), o0 = tbl.find((x) => x.type === 0 && x.sub === 0x10);
    say(!!fac && fac.off === LAYOUT.factory.offset && fac.size === LAYOUT.factory.size && !!o0 && o0.off === LAYOUT.ota0.offset && o0.size === LAYOUT.ota0.size &&
        !tbl.some((x) => x.type === 0 && x.sub === 0x11),
        "分割表是兩段式：" + tbl.map((x) => x.label + "@0x" + x.off.toString(16)).join("、"));
    const seg = (i) => { const off = parts.slice(0, i).reduce((n, x) => n + x.size, 0); return onBin.subarray(off, off + (parts[i] ? parts[i].size : 0)); };
    const usbApp = fs.existsSync(appPath) ? fs.readFileSync(appPath) : Buffer.alloc(1);
    say(parts.length === 5 && Buffer.compare(seg(4), usbApp) === 0, "最後一段就是學員作品的 sketch.ino.bin");
    say(parts.length === 5 && seg(2).readUInt32LE(0) === 1 && seg(3)[0] === 0xe9 && seg(3).includes(Buffer.from(LOCKER)),
        "otadata 指向 ota_0（boot_app0），寫在 factory 的那一段是更新程式（有置物櫃的網址）");
    say(parts.length === 5 && parts[3].size <= LAYOUT.factory.size, "更新程式放得進 factory：" + (parts[3] || { size: 0 }).size.toLocaleString() + " 位元組");
    const md5 = (b) => crypto.createHash("md5").update(b).digest("hex");
    say(parts.length === 5 && parts.every((x, i) => x.md5 === md5(seg(i))), "每段帶的 md5 就是那一段位元組算的");
    t = Date.now();
    r = await req(ON_PORT, "POST", "/compile/firmware", { body: PROG("usb2 " + t) });
    const usb2Sec = (Date.now() - t) / 1000;
    say(r.json && r.json.ok === true && usb2Sec < 60 && JSON.stringify((r.json.parts || []).map((x) => x.address)) === ADDRS,
        `換一份作品再 USB 上傳：更新程式用快取，${usb2Sec.toFixed(1)} 秒`);
    r = await req(ON_PORT, "POST", "/compile/firmware", { body: PROG("usb2 " + t) });
    say(r.json && r.json.ok === true && r.json.cached === true && Array.isArray(r.json.parts) && r.json.parts.length === 5 && r.json.parts.every((x) => /^[0-9a-f]{32}$/.test(x.md5 || "")),
        "同一份再按一次：快取也帶 parts（含 md5）");
    console.log(`  （量測）作品冷編譯＋放進置物櫃 ${sendSec.toFixed(1)} 秒、第一次 USB（含更新程式）${usbSec.toFixed(1)} 秒、之後的 USB ${usb2Sec.toFixed(1)} 秒`);

    await fetch(LOCKER + "/ota/4827/progress", { method: "POST", body: JSON.stringify({ state: "downloading", pct: 80 }) });
    r = await req(ON_PORT, "GET", "/ota/status?pair=4827");
    say(r.status === 200 && r.json && r.json.ready === true && r.json.seq === sent.seq && r.json.board.state === "downloading" && r.json.board.pct === 80,
        "/ota/status 轉問置物櫃：" + JSON.stringify(r.json));
    await fetch(LOCKER + "/ota/4827/progress", { method: "POST", body: JSON.stringify({ state: "done", pct: 100 }) });
    r = await req(ON_PORT, "GET", "/ota/status?pair=4827");
    say(r.json && r.json.ready === false && r.json.board.state === "done", "燈板回報 done：status 看得到，櫃子空了");
    r = await req(ON_PORT, "POST", "/ota/send?pair=4827", { body: sentProg });
    say(r.json && r.json.ok === true && r.json.seq === sent.seq + 1, "同一份再送一次：用快取、seq 加一（" + (r.json || {}).seq + "）");

    console.log("── 擋下的情況");
    r = await req(ON_PORT, "POST", "/ota/send?pair=48a7", { body: PROG("x") });
    say(r.status === 400 && r.json && r.json.ok === false, "配對碼不對：400");
    r = await req(ON_PORT, "GET", "/ota/status?pair=1");
    say(r.status === 400, "status 配對碼不對：400");
    r = await req(ON_PORT, "POST", "/ota/send?pair=4827", { body: PROG("bad").replace("show();", "show()") });
    say(r.json && r.json.ok === false && /error/.test(r.json.log || ""), "編譯失敗：照 /compile/firmware 的格式回 log");
    r = await req(ON_PORT, "POST", "/ota/send?pair=4827", { headers: { Origin: "https://evil.example" }, body: PROG("x") });
    say(r.status === 403, "別的網站送來的：403（跟 /compile/firmware 一樣把關）");
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    on.kill(); off.kill();
    killTree(wrangler.pid);
    await sleep(500);
    for (const p of [LOCKER_PORT, ON_PORT, OFF_PORT]) if (listening(p)) killPort(p);
    await sleep(500);
    say([LOCKER_PORT, ON_PORT, OFF_PORT].every((p) => !listening(p)), `收尾：${LOCKER_PORT}、${ON_PORT}、${OFF_PORT} 都沒人在聽了`);
    for (const d of [ONTMP, OFFTMP, on.tmp, off.tmp, persist]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
  }
  console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
