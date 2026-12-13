// 編譯站轉給歐巴助教（/oba/…）的驗收：node station/test_oba_proxy.js（自己開編譯站和假的歐巴助教，不用金鑰）
//   BATOPIXEL_OBA_URL  歐巴助教在主機內部的網址（雲端版 compose 設 http://oba:8950）；沒設＝沒有歐巴助教
// 檢查：有沒有開、課堂代碼照樣由編譯站把關（巴特 2026-12-06 起只有這一個代碼，沒有歐巴代碼）、轉過去的內容與標頭、
// 等很久時持續送空白、歐巴助教連不上、只有雲端版有歐巴助教（離線版、開發版設了也不轉）
// 連接埠避開 8955（147 的 BabitOTA 開發站；原本用 8955–8957，跟它撞到時這支測試一直跑不了；8941 起有別的預覽在用）
const http = require("http"), path = require("path");
const { spawn } = require("child_process");

const ON_PORT = 8934, OFF_PORT = 8935, OBA_PORT = 8936, LOCAL_PORT = 8937;
const PUBLIC = "https://class.example.test", CODE = "abc123";
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假的歐巴助教：記下收到的請求，照劇本回答
const seen = [];
let delay = 0, enabled = true;
const oba = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    const body = Buffer.concat(chunks).toString("utf8");
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (req.url === "/status") { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ok: true, enabled })); return; }
    if (delay) await sleep(delay);
    let b = {};
    try { b = JSON.parse(body); } catch (_) {}
    const status = b.message === "沒開" ? 503 : 200;
    const out = b.message === "額度" ? { ok: false, budget: true, error: "這堂課歐巴助教的額度用完了，請找老師" }
      : status === 503 ? { ok: false, off: true, error: "歐巴助教現在沒有開" } : { ok: true, reply: "收到：" + b.message, code: "", usd: 0.01 };
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(out));
  });
});

function start(port, env) {
  return spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(port), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "cloud",
      BATOPIXEL_ORIGINS: PUBLIC, BATOPIXEL_CLASS_CODE: CODE, BATOPIXEL_BEAT_MS: "300", BATOPIXEL_OBA_URL: "" }, env),
    stdio: ["ignore", "ignore", "inherit"],
  });
}
function req(port, method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({ Host: "class.example.test", Origin: PUBLIC }, headers);
    if (body != null) { h["Content-Type"] = "application/json"; h["Content-Length"] = Buffer.byteLength(body); }
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, text, json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, text: "", json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}
const LOCALH = (port) => ({ Host: "127.0.0.1:" + port, Origin: "http://127.0.0.1:" + port });   // 離線版只收本機網址送來的
const up = async (port, headers) => {
  for (let i = 0; i < 60; i++) { if ((await req(port, "GET", "/version", { headers })).status === 200) return true; await sleep(300); }
  return false;
};
const ASK = JSON.stringify({ message: "做一個煙火", code: "", size: 16 });
const H = (extra) => Object.assign({ "X-Babit-Code": CODE, "X-Babit-Client": "stu1" }, extra);

(async () => {
  for (const port of [ON_PORT, OFF_PORT, OBA_PORT, LOCAL_PORT]) {
    if ((await req(port, "GET", "/version")).status !== 0) { console.log(`連接埠 ${port} 已經有人在用：這支測試要自己開 ${ON_PORT}、${OFF_PORT}、${OBA_PORT}、${LOCAL_PORT}`); process.exitCode = 2; return; }
  }
  await new Promise((r) => oba.listen(OBA_PORT, "127.0.0.1", r));
  const on = start(ON_PORT, { BATOPIXEL_OBA_URL: `http://127.0.0.1:${OBA_PORT}` });
  const off = start(OFF_PORT, {});
  // 離線版（學員自己的電腦）：就算設了歐巴助教的網址也不轉（巴特 2026-12-06：歐巴助教只在線上版）
  const local = start(LOCAL_PORT, { BATOPIXEL_TARGET: "offline", BATOPIXEL_ORIGINS: "", BATOPIXEL_CLASS_CODE: "", BATOPIXEL_OBA_URL: `http://127.0.0.1:${OBA_PORT}` });
  try {
    if (!(await up(ON_PORT)) || !(await up(OFF_PORT)) || !(await up(LOCAL_PORT, LOCALH(LOCAL_PORT)))) { say(false, "編譯站沒有啟動"); return; }

    console.log("── 有沒有開（GET /oba/status，不用課堂代碼）");
    let r = await req(ON_PORT, "GET", "/oba/status");
    say(r.status === 200 && r.json && r.json.enabled === true && !("logging" in r.json), "設了 BATOPIXEL_OBA_URL、歐巴助教有開：enabled true（不再回 logging：不告訴學員有記問答）");
    enabled = false;
    r = await req(ON_PORT, "GET", "/oba/status");
    say(r.json && r.json.enabled === false, "歐巴助教那邊沒開（老師還沒打開、沒設金鑰）：enabled false");
    enabled = true;
    r = await req(OFF_PORT, "GET", "/oba/status");
    say(r.status === 200 && r.json && r.json.enabled === false, "沒設 BATOPIXEL_OBA_URL：enabled false");
    const nLocal = seen.length;
    r = await req(LOCAL_PORT, "GET", "/oba/status", { headers: LOCALH(LOCAL_PORT) });
    say(r.status === 200 && r.json && r.json.enabled === false, "離線版設了 BATOPIXEL_OBA_URL：enabled false");
    r = await req(LOCAL_PORT, "POST", "/oba/chat", { headers: Object.assign(LOCALH(LOCAL_PORT), { "X-Babit-Client": "stu1" }), body: ASK });
    say(r.json && r.json.ok === false && /沒有開/.test(r.json.error) && seen.length === nLocal, "離線版問問題：說沒有開，沒有轉給歐巴助教（" + (r.json && r.json.error) + "）");

    console.log("── 課堂代碼照樣由編譯站把關");
    const before = seen.length;
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H({ "X-Babit-Code": "" }), body: ASK });
    say(r.status === 401 && r.json && r.json.needCode === true, "沒帶課堂代碼：401 needCode（" + (r.json && r.json.error) + "）");
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H({ Origin: "https://evil.example" }), body: ASK });
    say(r.status === 403, "別的網站送來的：403");
    say(seen.length === before, "被擋下的請求沒有轉給歐巴助教");

    console.log("── 轉過去、轉回來");
    // 舊版工具頁（瀏覽器快取）可能還送歐巴代碼的標頭：不轉過去
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H({ "X-Babit-Oba": encodeURIComponent("舊的歐巴碼") }), body: ASK });
    const got = seen[seen.length - 1];
    say(r.json && r.json.ok === true && r.json.reply === "收到：做一個煙火", "回答原樣回給工具頁（" + (r.json && r.json.reply) + "）");
    say(got.url === "/chat" && got.method === "POST" && got.body === ASK, "轉到歐巴助教的 POST /chat，內容不變");
    say(got.headers["x-babit-client"] === "stu1", "學員代號轉過去（同一個人一次一個請求、紀錄的匿名代號）");
    say(!("x-babit-code" in got.headers) && !("x-babit-oba" in got.headers), "課堂代碼、舊的歐巴代碼標頭都不轉過去");
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H(), body: JSON.stringify({ message: "額度", code: "", size: 16 }) });
    say(r.json && r.json.ok === false && r.json.budget === true && /額度用完/.test(r.json.error), "這堂課額度用完：budget 和那句話原樣回來");
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H(), body: JSON.stringify({ message: "沒開", code: "", size: 16 }) });
    say(r.json && r.json.ok === false && r.json.off === true, "歐巴助教說沒開：off 原樣回來");

    console.log("── 等很久：先持續送空白（中間的代理伺服器才不會切斷），最後才是回答");
    delay = 1200;
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H(), body: ASK });
    delay = 0;
    say(r.status === 200 && /^ +\{/.test(r.text) && r.json && r.json.ok === true, `前面有 ${(r.text.match(/^ */) || [""])[0].length} 個空白，後面是回答`);

    console.log("── 歐巴助教連不上");
    await new Promise((res) => oba.close(res));
    r = await req(ON_PORT, "POST", "/oba/chat", { headers: H(), body: ASK });
    say(r.json && r.json.ok === false && /歐巴/.test(r.json.error), "回一句看得懂的話（" + (r.json && r.json.error) + "）");
    r = await req(ON_PORT, "GET", "/oba/status");
    say(r.json && r.json.enabled === false, "/oba/status 說沒開");
    r = await req(OFF_PORT, "POST", "/oba/chat", { headers: H(), body: ASK });
    say(r.json && r.json.ok === false && /沒有開/.test(r.json.error), "沒設 BATOPIXEL_OBA_URL 時問問題：說歐巴助教沒有開");
  } catch (e) {
    say(false, "測試中斷：" + ((e && e.stack) || e));
  } finally {
    on.kill(); off.kill(); local.kill();
    try { oba.close(); } catch (_) {}
    await sleep(300);
    for (const p of [ON_PORT, OFF_PORT, LOCAL_PORT]) require("fs").rmSync(path.join(__dirname, "tmp", String(p)), { recursive: true, force: true });
  }
  console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
