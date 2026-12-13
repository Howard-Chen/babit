// 置物櫃轉送站（雲端版 compose 的 ota-relay，2026-12-10）：編譯站的容器只接內部網路、連不到外面，
// 它對無線上傳置物櫃（cloud/ota-locker，https://ota.bato.tw）的請求送到這裡，原樣轉過去、原樣回。
// 只放行編譯站實際會送的兩種（station/ota.js 的 send、status、setCode）：
//   PUT /ota/{4 位數字}/bin      放學員作品（內容最多 MAX_BODY 位元組＝燈板放作品的分割 ota_0 那麼大）
//   GET /ota/{4 位數字}/status   問燈板的進度；驗代碼也是這一個（配對碼 0000）
// 其他路徑、方法、查詢字串一律擋（404／405）、不轉。燈板那三個端點（meta、GET bin、progress）燈板自己連置物櫃，不經過這裡。
// 標頭只轉白名單（FORWARD_HEADERS，Content-Length 照內容重算）；回應只回狀態碼、Content-Type、內容。等置物櫃有上限（逾時回 504、連不上回 502）。
// 用歐巴助教的映像跑（compose 的 ota-relay 換啟動指令 node relay.js），不另建映像、不用套件（node 內建的 http 與 fetch）。
// 設定（環境變數）：
//   OTA_UPSTREAM          置物櫃的網址（預設 https://ota.bato.tw；只收 https，本機測試可以用 http://127.0.0.1:連接埠）
//   OTA_RELAY_PORT        聽哪個連接埠（預設 8090；只在 docker 的內部網路，不對外開）
//   OTA_RELAY_BIND        綁哪個位址（預設 0.0.0.0：容器裡要讓編譯站連得到）
//   OTA_RELAY_TIMEOUT_MS  等置物櫃多久（預設 50000：編譯站自己放程式等 60 秒、問進度等 15 秒，這裡比它短才回得到看得懂的錯誤）
// 測試：node cloud/oba/test_relay.js
"use strict";
const http = require("http");

const DEFAULT_UPSTREAM = "https://ota.bato.tw";
// 燈板放作品的分割 ota_0 的大小（station/ota.js 的 LAYOUT.ota0.size；這個映像裡沒有 station/，寫死在這裡，test_relay.js 核對兩邊一樣）
const MAX_BODY = 0x260000;
const ROUTE = /^\/ota\/(\d{4})\/(bin|status)$/;
const METHOD = { bin: "PUT", status: "GET" };
// 轉過去的標頭（小寫）：置物櫃看的只有這幾個（代碼、編譯站編號、內容的 sha256、內容的種類）
const FORWARD_HEADERS = ["content-type", "x-babit-code", "x-babit-station", "x-babit-sha256"];

// 置物櫃的網址 → origin（https://網域）。代碼放在標頭裡送：只收 https，例外是本機測試的 http://127.0.0.1／localhost；不能有路徑、查詢字串
function parseUpstream(raw) {
  const s = String(raw == null ? "" : raw).trim() || DEFAULT_UPSTREAM;
  let u = null;
  try { u = new URL(s); } catch (_) {}
  const local = u && u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname);
  if (!u || !(u.protocol === "https:" || local) || u.username || u.password || u.search || u.hash || u.pathname !== "/" || /[?#]/.test(s))
    throw new Error(`OTA_UPSTREAM 看不懂：要寫成 https://網域（不能有路徑、? #；本機測試可以用 http://127.0.0.1:連接埠），現在是「${s}」`);
  return u.origin;
}

const reply = (res, status, error) => {
  const body = JSON.stringify({ ok: false, error });
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
};

// 讀整份內容；超過 max 回 TOO_BIG（還是把剩下的收完才回：沒收完就回應，對方還在送時連線被關掉，只看到連線斷掉、看不到 413）。
// 大到離譜（超過 max 的 4 倍）就直接斷線、回 HUNG_UP；對方中途斷線也是 HUNG_UP
const TOO_BIG = Symbol("too big"), HUNG_UP = Symbol("hung up");
function readBody(req, max) {
  return new Promise((resolve) => {
    let parts = [], total = 0, settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolve(v); } };
    const hangUp = () => { req.destroy(); finish(HUNG_UP); };
    if (Number(req.headers["content-length"]) > max * 4) return hangUp();
    req.on("data", (c) => {
      total += c.length;
      if (total > max * 4) return hangUp();
      if (total > max) parts = null;
      else if (parts) parts.push(c);
    });
    req.on("end", () => finish(parts ? Buffer.concat(parts) : TOO_BIG));
    req.on("error", () => finish(HUNG_UP));
    req.on("close", () => finish(HUNG_UP));        // 'end' 之後也會來，那時已經回過了
  });
}

// 回 http.Server（還沒 listen）。log(text)：每個請求一行（不印代碼、不印內容）
function createRelay({ upstream = DEFAULT_UPSTREAM, timeoutMs = 50000, log = () => {}, fetch = globalThis.fetch } = {}) {
  const base = parseUpstream(upstream);
  const short = (s) => String(s || "").slice(0, 80).replace(/[^\x20-\x7e]/g, "?");
  return http.createServer(async (req, res) => {
    const t0 = Date.now();
    const m = ROUTE.exec(req.url || "");
    if (!m) { req.resume(); log(`擋下 ${short(req.method)} ${short(req.url)} → 404`); return reply(res, 404, "轉送站只轉放程式（PUT /ota/配對碼/bin）、查進度（GET /ota/配對碼/status）"); }
    const action = m[2];
    if (req.method !== METHOD[action]) { req.resume(); log(`擋下 ${short(req.method)} ${req.url} → 405`); return reply(res, 405, "方法不對"); }
    const headers = {};
    for (const k of FORWARD_HEADERS) if (typeof req.headers[k] === "string") headers[k] = req.headers[k];
    let body;
    if (req.method === "PUT") {
      body = await readBody(req, MAX_BODY);
      if (body === HUNG_UP) { log(`${req.method} ${req.url} 對方斷線或內容大到離譜`); return; }
      if (body === TOO_BIG) { log(`擋下 ${req.method} ${req.url} → 413（太大）`); return reply(res, 413, `程式太大：上限 ${MAX_BODY.toLocaleString("en-US")} 位元組（燈板放作品的地方那麼大）`); }
    } else req.resume();
    let status, type, out;
    try {
      const up = await fetch(base + req.url, { method: req.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      out = Buffer.from(await up.arrayBuffer());
      status = up.status;
      type = up.headers.get("content-type");
    } catch (e) {
      const timedOut = e && (e.name === "TimeoutError" || e.name === "AbortError");
      const why = timedOut ? `轉送站等置物櫃逾時（${Math.round(timeoutMs / 1000)} 秒）`
                           : "轉送站連不上置物櫃（" + ((e && (e.cause && e.cause.code || e.message)) || "網路") + "）";
      log(`${req.method} ${req.url} → ${timedOut ? 504 : 502}（${why}，${Date.now() - t0} 毫秒）`);
      return reply(res, timedOut ? 504 : 502, why);
    }
    const h = { "Content-Length": out.length, "Cache-Control": "no-store" };
    if (type) h["Content-Type"] = type;
    res.writeHead(status, h);
    res.end(out);
    log(`${req.method} ${req.url} → ${status}（${Date.now() - t0} 毫秒${body ? "，送出 " + body.length.toLocaleString("en-US") + " 位元組" : ""}）`);
  });
}

module.exports = { DEFAULT_UPSTREAM, MAX_BODY, FORWARD_HEADERS, parseUpstream, createRelay };

if (require.main === module) {
  let upstream;
  try { upstream = parseUpstream(process.env.OTA_UPSTREAM); } catch (e) { console.error(e.message); process.exit(1); }
  const port = Number(process.env.OTA_RELAY_PORT) || 8090;
  const bind = process.env.OTA_RELAY_BIND || "0.0.0.0";
  const t = Number(process.env.OTA_RELAY_TIMEOUT_MS);
  const timeoutMs = t > 0 ? t : 50000;
  const server = createRelay({ upstream, timeoutMs, log: (s) => console.log(new Date().toISOString() + " " + s) });
  server.listen(port, bind, () => console.log(`置物櫃轉送站 → ${bind}:${port}，轉到 ${upstream}（只放行 PUT /ota/配對碼/bin、GET /ota/配對碼/status；逾時 ${timeoutMs} 毫秒）`));
  // docker compose down 送 SIGTERM：馬上停（手上的請求編譯站那邊會看到連不上）
  process.on("SIGTERM", () => process.exit(0));
}
