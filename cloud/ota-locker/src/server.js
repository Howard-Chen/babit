// 置物櫃的 node 入口（Google Cloud Run 用）：邏輯跟 Cloudflare 版是同一份 locker.js，只把 Durable Object 換成這台機器的記憶體。
//   node src/server.js        連接埠 PORT（Cloud Run 會給，預設 8080）、位址 HOST（預設 0.0.0.0；本機測試給 127.0.0.1）
// 設定跟 Cloudflare 版一樣：OTA_CODE（編譯站的代碼，沒設就一律不收）、OTA_TTL_SEC（預設 600）。
// 記憶體版的前提與代價：
//   - 只能開一台（Cloud Run 要設 --max-instances 1）：兩台的話，編譯站放在這一台、燈板問到另一台就拿不到。
//   - 機器被收走或重開，櫃子裡的東西就沒了（韌體本來就只留 10 分鐘；沒了就再按一次上傳）。
//   - seq 從時間算起：重開之後的號碼不會跟重開之前的重複（燈板用 seq 認「同一份失敗過幾次」）。
// 把關（2026-12-09，locker.js 的 Guard）：同一個 IP 能放幾個號碼、代碼猜錯鎖住、每月用量上限，也都在這台機器的記憶體裡；
// 門檻可以用環境變數改（OTA_IP_MAX_PAIRS、OTA_IP_WINDOW_SEC、OTA_BAD_CODE_MAX、OTA_BAD_CODE_IP_MAX、OTA_BAD_CODE_LOCK_SEC、
// OTA_CAP_REQUESTS、OTA_CAP_EGRESS_BYTES、OTA_CAP_FIRMWARES）。機器被收走，計數（包括這個月的用量）就歸零。
import http from "node:http";
import { handler, OtaLocker, MAX_BYTES, Guard, limitsFrom } from "./locker.js";

// 跟 Durable Object 的 ctx.storage 同一組介面（locker.js 用到的那幾個）。沒有 setAlarm：過期在下一次有人來問時清，另外每次放韌體順便掃一遍
class MemStorage {
  constructor() { this.m = new Map(); }
  async get(k) {
    if (Array.isArray(k)) { const r = new Map(); for (const x of k) if (this.m.has(x)) r.set(x, this.m.get(x)); return r; }
    return this.m.get(k);
  }
  async put(k, v) {
    if (typeof k === "object") for (const [a, b] of Object.entries(k)) this.m.set(a, b);
    else this.m.set(k, v);
  }
  async delete(k) { for (const x of [].concat(k)) this.m.delete(x); }
}

const env = { OTA_CODE: process.env.OTA_CODE || "", OTA_TTL_SEC: process.env.OTA_TTL_SEC || "", GUARD: new Guard(limitsFrom(process.env)) };
const lockers = new Map();       // 配對碼 → OtaLocker
const tails = new Map();         // 配對碼 → 排在最後面的那個請求（同一個配對碼一個一個做，跟 Durable Object 一樣）
const SEQ_EPOCH = Date.UTC(2026, 0, 1);
const lockerOf = (pair) => {
  let o = lockers.get(pair);
  if (!o) {
    const storage = new MemStorage();
    storage.m.set("seq", Math.floor((Date.now() - SEQ_EPOCH) / 1000));
    o = new OtaLocker({ storage }, env);
    lockers.set(pair, o);
  }
  return o;
};
env.LOCKER = {
  idFromName: (name) => name,
  get: (pair) => ({
    fetch(request) {
      const run = (tails.get(pair) || Promise.resolve()).then(() => lockerOf(pair).fetch(request));
      tails.set(pair, run.catch(() => {}));
      return run;
    },
  }),
};
// 把過期的清掉（current() 讀到過期的會順便刪）：沒人再來問的配對碼才不會一直佔著記憶體
async function sweep() { for (const o of lockers.values()) { try { await o.current(); } catch (_) {} } }

// 內容先整份收完才交給 locker.js：收的時候不佔同一個配對碼的隊伍，慢慢送的人卡不住別人。
// 上限是約定的 4 倍（locker.js 也是超過這個數就不奉陪）；超過了直接斷線
const BODY_CAP = MAX_BYTES * 4;
// x-forwarded-for：Cloud Run 前端在最後面加上連線來源，locker.js 的 clientIp 取最後一個（理由寫在那裡）。
// 不轉 cf-connecting-ip：在 Cloud Run 上那是送的人自己寫的，轉過去就能偽造 IP
// x-babit-chip：燈板晶片序號的雜湊，更新程式問 meta 時帶（撞號偵測，2026-12-09）
const PASS_HEADERS = ["x-babit-code", "x-babit-sha256", "x-babit-station", "x-babit-chip", "content-type", "x-forwarded-for"];

const server = http.createServer(async (req, res) => {
  try {
    const parts = [];
    let total = 0;
    for await (const c of req) {
      total += c.length;
      if (total > BODY_CAP) { req.socket.destroy(); return; }
      parts.push(c);
    }
    const headers = new Headers();
    for (const h of PASS_HEADERS) if (typeof req.headers[h] === "string") headers.set(h, req.headers[h]);
    // 沒經過 Cloud Run 前端（本機測試）：用連線的來源當 IP
    if (!headers.has("x-forwarded-for") && req.socket.remoteAddress) headers.set("x-forwarded-for", req.socket.remoteAddress);
    const init = { method: req.method, headers };
    if (req.method !== "GET" && req.method !== "HEAD") init.body = Buffer.concat(parts);
    const response = await handler.fetch(new Request("http://locker" + req.url, init), env);
    const out = Buffer.from(await response.arrayBuffer());
    const h = {};
    response.headers.forEach((v, k) => { h[k] = v; });
    h["content-length"] = String(out.length);
    res.writeHead(response.status, h);
    res.end(out);
    if (req.method === "PUT") sweep();
  } catch (e) {
    console.error("[locker] " + ((e && e.stack) || e));
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: "置物櫃出錯了" }));
  }
});

const PORT = Number(process.env.PORT) || 8080, HOST = process.env.HOST || "0.0.0.0";
server.listen(PORT, HOST, () => console.log(`babit ota locker（node／記憶體版）在 ${HOST}:${PORT}` + (env.OTA_CODE ? "" : "；沒設 OTA_CODE：不收韌體")));
// Cloud Run 收機器時先送 SIGTERM：把手上的請求做完再走
process.on("SIGTERM", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); });
