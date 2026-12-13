// 雲端模式下無線上傳的端點也要課堂代碼：node station/test_ota_cloud.js（自己開一個雲端模式的編譯站在 8959，跑完關掉；不編譯）
// 置物櫃指到一個沒人在聽的位址：帶對代碼的請求會走到「連不上置物櫃」，代表把關已經過了
const fs = require("fs"), path = require("path"), http = require("http"), os = require("os");
const { spawn } = require("child_process");
const PORT = 8959, CODE = "abc123";
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function req(method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers);
    if (body != null) h["Content-Length"] = Buffer.byteLength(body);
    const r = http.request({ hostname: "127.0.0.1", port: PORT, method, path: p, headers: h, agent: false, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { let json = null; try { json = JSON.parse(Buffer.concat(chunks).toString("utf8").trim()); } catch (_) {} resolve({ status: res.statusCode, json }); });
    });
    r.on("error", (e) => resolve({ status: 0, json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}
(async () => {
  if ((await req("GET", "/version")).status) { console.log(`連接埠 ${PORT} 已經有程式在用`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-cloud-"));
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "cloud", BATOPIXEL_ORIGINS: "",
      BATOPIXEL_CLASS_CODE: CODE, BATOPIXEL_BEAT_MS: "0", BABIT_OTA_URL: "http://127.0.0.1:1", BABIT_OTA_CODE: "x", TMP: tmp, TEMP: tmp }) });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) { up = (await req("GET", "/version")).status === 200; if (!up) await sleep(300); }
    if (!up) { say(false, "編譯站沒有啟動"); return; }
    let r = await req("GET", "/ota/config");
    say(r.status === 200 && r.json.enabled === true, "/ota/config 不用代碼");
    say(r.json.askCode === false, "雲端版：askCode false（代碼在主機上，工具頁不問）");
    r = await req("POST", "/ota/code", { headers: { "X-Babit-Code": CODE }, body: "whatever" });
    say(r.status === 403 && r.json.ok === false, "雲端版：POST /ota/code 帶對課堂代碼也不收（403）");
    r = await req("POST", "/ota/send?pair=4827", { body: "x" });
    say(r.status === 401 && r.json.needCode === true, "/ota/send 沒帶代碼：401");
    r = await req("POST", "/ota/send?pair=4827", { headers: { "X-Babit-Code": "nope" }, body: "x" });
    say(r.status === 401, "/ota/send 代碼不對：401");
    r = await req("GET", "/ota/status?pair=4827");
    say(r.status === 401 && r.json.needCode === true, "/ota/status 沒帶代碼：401（雲端版問進度也要代碼）");
    r = await req("GET", "/ota/status?pair=4827", { headers: { "X-Babit-Code": CODE, "Sec-Fetch-Site": "same-origin" } });
    say(r.status === 502 && /連不上/.test(r.json.error || ""), "/ota/status 帶對代碼：過了把關（置物櫃連不上 → 502）");
    r = await req("GET", "/ota/status?pair=4827", { headers: { "X-Babit-Code": CODE, "Sec-Fetch-Site": "cross-site" } });
    say(r.status === 403, "/ota/status 別的網站送的：403");
  } finally {
    child.kill();
    await sleep(300);
    fs.rmSync(path.join(__dirname, "tmp", String(PORT)), { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
