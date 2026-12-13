// 學員版的情況：兩段式開著、沒有置物櫃的代碼（2026-12-08 巴特定：學員版的 USB 上傳也要兩格一起寫）：node station/test_ota_nocode.js
// 自己開一個編譯站在 8958（BABIT_OTA_URL＝預設的置物櫃、BABIT_OTA_CODE=off：這台電腦的 dev/ota.env 寫著真的代碼也不用），跑完關掉。
// 不連置物櫃、不碰序列埠。檢查：
//   /ota/config → enabled false（沒有「無線上傳」）、twoStage true
//   /ota/send → 看得懂的錯誤（沒有代碼），不編譯
//   /compile/firmware → 照樣回五段 parts（開機程式、分割表、otadata、更新程式、作品，每段帶 md5），更新程式用 repo 附的那一份（station/updater/），不現編
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { spawn } = require("child_process");
const { DEFAULT_OTA_URL, updaterKey, bundledUpdater, LAYOUT } = require("./ota.js");

const PORT = 8958;
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PROG = (tag) => `// ${tag}\n#define PANEL 16\n#include "BatoPixel.h"\nvoid setup() { begin(); }\nvoid loop() { dot(1, 1, RED); show(); }\n`;
function req(method, p, body) {
  return new Promise((resolve) => {
    const r = http.request({ hostname: "127.0.0.1", port: PORT, method, path: p, agent: false, timeout: 15 * 60 * 1000,
                             headers: body != null ? { "Content-Type": "text/plain; charset=utf-8" } : {} }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString("utf8")); } catch (_) {}
        resolve({ status: res.statusCode, buf, json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, buf: Buffer.alloc(0), json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}

(async () => {
  if ((await req("GET", "/version")).status) { console.log(`連接埠 ${PORT} 已經有程式在用：先關掉再跑`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-nocode-"));
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^(?:tmp|temp|tmpdir|babit_ota_url|babit_ota_code)$/i.test(k)) env[k] = process.env[k];
  Object.assign(env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_ORIGINS: "", BATOPIXEL_CLASS_CODE: "",
                       BABIT_OTA_URL: DEFAULT_OTA_URL, BABIT_OTA_CODE: "off", TMP: tmp, TEMP: tmp, TMPDIR: tmp });
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (c) => { log += c; });
  child.stderr.on("data", (c) => { log += c; });
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { up = (await req("GET", "/version")).status === 200; if (!up) await sleep(300); }
    if (!up) { say(false, "編譯站沒有啟動：\n" + log.slice(-800)); return; }
    say(/沒有代碼/.test(log) && !/有代碼，可以無線上傳/.test(log), "啟動訊息說：兩段式開著、沒有代碼");

    let r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === false && r.json.twoStage === true, "/ota/config → " + JSON.stringify(r.json));
    r = await req("POST", "/ota/send?pair=4827", PROG("send"));
    say(r.json && r.json.ok === false && /代碼/.test(r.json.error || "") && /USB/.test(r.json.error || ""), "/ota/send → 看得懂的錯誤「" + ((r.json || {}).error || "") + "」");
    r = await req("POST", "/ota/send?pair=48a", PROG("send2"));
    say(r.json && r.json.ok === false && /代碼/.test(r.json.error || ""), "配對碼不對也是先說沒有代碼（不是配對碼的問題）");

    const t = Date.now();
    r = await req("POST", "/compile/firmware", PROG("usb " + t));
    const sec = (Date.now() - t) / 1000;
    say(r.json && r.json.ok === true, `/compile/firmware：${sec.toFixed(1)} 秒` + (r.json && !r.json.ok ? "：" + String(r.json.log || r.json.error).slice(0, 600) : ""));
    const parts = (r.json && r.json.parts) || [];
    const brief = JSON.stringify(parts.map((x) => [x.kind, "0x" + x.address.toString(16), x.size]));
    // 2026-12-09 起作品放第一格：更新程式寫在 factory（0x270000）、作品寫在 ota_0（0x10000）
    say(JSON.stringify(parts.map((x) => x.address)) === JSON.stringify([0, 0x8000, 0xe000, LAYOUT.factory.offset, LAYOUT.ota0.offset]) &&
        parts.map((x) => x.kind).join(",") === "boot,ptable,otadata,updater,app", "回五段 parts（開機程式、分割表、otadata、更新程式、作品）：" + brief);
    say(!/編更新程式/.test(log), "沒有現編更新程式（用 repo 附的）");
    const bin = r.json && r.json.ok ? (await req("GET", "/firmware/" + r.json.key)).buf : Buffer.alloc(0);
    const lib = fs.readFileSync(path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h"), "utf8");
    const key = updaterKey(lib, 16, DEFAULT_OTA_URL);
    const bundled = bundledUpdater(path.join(__dirname, "updater"), 16, key);
    let cached = null;
    try { cached = fs.readFileSync(path.join(__dirname, "tmp", "ota-updater", "p16-" + key + ".bin")); } catch (_) {}
    // 映像的前兩段＝更新程式的 merged.bin 去掉 NVS 那一段
    const img = (m) => m && Buffer.concat([m.subarray(0, 0x9000), m.subarray(0xe000)]);
    const head = bin.subarray(0, parts.length === 5 ? parts.slice(0, 4).reduce((n, x) => n + x.size, 0) : 0);
    say(!!bundled && head.length > 0 && (Buffer.compare(head, img(bundled)) === 0 || (cached && Buffer.compare(head, img(cached)) === 0)),
        "前兩段就是 repo 附的更新程式（或同一個鍵的快取）" + (bundled ? "" : "：repo 裡沒有對得上的更新程式，請跑 node dev/build_updater.js"));
    say(bin.length === parts.reduce((n, x) => n + x.size, 0), `/firmware/<key> 是各段接在一起（${bin.length.toLocaleString()} 位元組）`);
    // USB 上傳前工具頁拿每段的 md5 問燈板（一樣的不寫）：學員版的更新程式那一段，md5 就是 repo 附的那一份從 0x10000 起算的
    const md5 = (b) => require("crypto").createHash("md5").update(b).digest("hex");
    let at = 0;
    const hashOk = parts.length === 5 && parts.every((x) => { const d = bin.subarray(at, at + x.size); at += x.size; return x.md5 === md5(d); });
    const upd = parts.find((x) => x.kind === "updater");
    say(hashOk && !!bundled && !!upd && upd.md5 === md5(bundled.subarray(0x10000)), "每段帶 md5（就是那一段位元組的），更新程式那一段跟 repo 附的一樣");
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r));
    child.kill();
    await Promise.race([exited, sleep(5000)]);
    for (const f of [path.join(__dirname, "tmp", String(PORT)), tmp]) { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (_) {} }
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
