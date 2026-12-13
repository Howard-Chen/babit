// 置物櫃的邏輯測試（不用 wrangler，直接在 node 跑）：node cloud/ota-locker/test/test_locker.js
// Durable Object 換成記憶體裡的假儲存（同一組 get／put／delete 介面），時間由測試自己撥，過期不用真的等 10 分鐘
import { webcrypto } from "node:crypto";
import worker, { OtaLocker } from "../src/worker.js";
import { MAX_BYTES } from "../src/locker.js";

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };

// 置物櫃收的上限要跟燈板的作品槽一樣大（2026-12-10）：編譯站、轉送站都照作品槽收，置物櫃小了會在最後一關退回
{
  const { createRequire } = await import("node:module");
  const { LAYOUT } = createRequire(import.meta.url)("../../../station/ota.js");
  say(MAX_BYTES === LAYOUT.ota0.size, `置物櫃上限 ${MAX_BYTES} ＝ 作品槽 ${LAYOUT.ota0.size} 位元組`);
}

// 假的 Durable Object 儲存：跟 ctx.storage 的 KV 介面一樣（get 一個或一串鍵、put 一個物件、delete 一串鍵）
class MemStorage {
  constructor() { this.m = new Map(); this.alarm = null; this.puts = 0; }
  async get(k) {
    if (Array.isArray(k)) { const r = new Map(); for (const x of k) if (this.m.has(x)) r.set(x, structuredClone(this.m.get(x))); return r; }
    return this.m.has(k) ? structuredClone(this.m.get(k)) : undefined;
  }
  async put(k, v) {
    this.puts++;
    if (typeof k === "object") { if (Object.keys(k).length > 128) throw new Error("一次最多 128 個鍵"); for (const [a, b] of Object.entries(k)) this.m.set(a, structuredClone(b)); }
    else this.m.set(k, structuredClone(v));
  }
  async delete(k) { for (const x of [].concat(k)) this.m.delete(x); }
  async setAlarm(t) { this.alarm = t; }
}
let clock = 1_700_000_000_000;
const objects = new Map();
const env = {
  OTA_CODE: "test-code-123",
  OTA_TTL_SEC: "600",
  LOCKER: {
    idFromName: (n) => n,
    get: (id) => {
      if (!objects.has(id)) {
        const o = new OtaLocker({ storage: new MemStorage() }, env);
        o.now = () => clock;
        objects.set(id, o);
      }
      return { fetch: (req) => objects.get(id).fetch(req) };
    },
  },
};
const BASE = "https://locker.example.test";
const call = async (method, p, { headers = {}, body } = {}) => {
  const res = await worker.fetch(new Request(BASE + p, { method, headers, body, duplex: "half" }), env);
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(buf)); } catch (_) {}
  return { status: res.status, headers: res.headers, buf, json };
};
const hex = async (u8) => Buffer.from(await webcrypto.subtle.digest("SHA-256", u8)).toString("hex");
const fw = (n, seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255; return b; };
const put = async (pair, data, { code = env.OTA_CODE, sha } = {}) =>
  call("PUT", `/ota/${pair}/bin`, { headers: { "X-Babit-Code": code, "X-Babit-Sha256": sha || await hex(data) }, body: data });

console.log("── 放進去、燈板拿得到一模一樣的");
const A = fw(1_048_577, 7);                // 約 1 MB，不是切塊大小的整數倍
let r = await put("4827", A);
say(r.status === 200 && r.json.ok === true && r.json.seq === 1, "PUT 1 MB：200 seq 1");
r = await call("GET", "/ota/4827/meta");
say(r.status === 200 && r.json.ready === true && r.json.seq === 1 && r.json.size === A.length && r.json.sha256 === await hex(A), "meta：ready、seq、size、sha256 都對");
r = await call("GET", "/ota/4827/bin");
say(r.status === 200 && r.headers.get("content-type") === "application/octet-stream" && Number(r.headers.get("content-length")) === A.length &&
    Buffer.compare(Buffer.from(r.buf), Buffer.from(A)) === 0, "bin：逐位元組相同，有 Content-Length " + r.headers.get("content-length"));
say([...objects.get("4827").ctx.storage.m.values()].every((v) => !(v instanceof Uint8Array) || v.length <= 128 * 1024), "存的時候切成小塊（每塊 ≤ 128 KiB）");

console.log("── 狀態與進度");
r = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
say(r.status === 200 && r.json.ready === true && r.json.seq === 1 && r.json.board && r.json.board.ago === 0, "status：ready、seq，燈板剛剛來問過（ago 0）");
clock += 5000;
r = await call("POST", "/ota/4827/progress", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "downloading", pct: 42 }) });
say(r.status === 200 && r.json.ok === true, "progress downloading 42：200");
clock += 2000;
r = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
say(r.json.board.state === "downloading" && r.json.board.pct === 42 && r.json.board.ago === 2, "status 看得到 downloading 42%，2 秒前");
r = await call("POST", "/ota/4827/progress", { body: JSON.stringify({ state: "nope", pct: 1 }) });
say(r.status === 400, "state 不在清單裡：400");
r = await call("POST", "/ota/4827/progress", { body: "{不是 JSON" });
say(r.status === 400, "progress 不是 JSON：400");
r = await call("POST", "/ota/4827/progress", { body: JSON.stringify({ state: "done", pct: 100 }) });
say(r.status === 200, "progress done：200");
r = await call("GET", "/ota/4827/meta");
const r2 = await call("GET", "/ota/4827/bin");
const st = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
say(r.json.ready === false && r2.status === 404 && st.json.ready === false && st.json.seq === 0 && st.json.board.state === "done",
    "done 之後韌體刪掉：meta ready false、bin 404、status 顯示 done");
say(![...objects.get("4827").ctx.storage.m.keys()].some((k) => k.startsWith("c")), "儲存裡的韌體塊也刪乾淨了");

console.log("── 代碼、大小、sha、配對碼");
r = await put("4827", A, { code: "wrong" });
say(r.status === 401, "代碼不對：401");
r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Sha256": await hex(A) }, body: A });
say(r.status === 401, "沒帶代碼：401");
r = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "wrong" } });
say(r.status === 401, "status 代碼不對：401");
const big = fw(MAX_BYTES + 1, 3);
r = await put("4827", big);
say(r.status === 413, "超過 2,000,000 位元組（有 Content-Length）：413");
// 太大的請求要把送來的內容收完才回 413：沒收完就回的話，連線會在對方還在送的時候被關掉，
// 對方（node 的 fetch）只看到連線斷掉、看不到 413（本機 wrangler dev 實測：TypeError: terminated）
{
  const req = new Request(BASE + "/ota/4827/bin", { method: "PUT", duplex: "half", body: big,
    headers: { "X-Babit-Code": env.OTA_CODE, "X-Babit-Sha256": "0".repeat(64), "Content-Length": String(big.length) } });
  const res = await worker.fetch(req, env);
  say(res.status === 413 && req.bodyUsed === true, `太大（標頭寫明 Content-Length ${req.headers.get("content-length")}）：內容收完才回 413`);
}
// 代碼不對也一樣：內容收完才回 401（編譯站代碼設錯時要看到「代碼不對」，不是「連不上置物櫃」）；收了也不能存
{
  const before = (await call("GET", "/ota/7700/meta")).json.ready;
  const req = new Request(BASE + "/ota/7700/bin", { method: "PUT", duplex: "half", body: A,
    headers: { "X-Babit-Code": "wrong", "X-Babit-Sha256": await hex(A) } });
  const res = await worker.fetch(req, env);
  const after = (await call("GET", "/ota/7700/meta")).json.ready;
  say(res.status === 401 && req.bodyUsed === true && before === false && after === false, "代碼不對：內容收完才回 401，櫃子裡還是空的");
}
// 沒有 Content-Length：用串流送，一塊一塊來
const stream = (u8) => new ReadableStream({ start(c) { for (let i = 0; i < u8.length; i += 65536) c.enqueue(u8.subarray(i, i + 65536)); c.close(); } });
r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": env.OTA_CODE, "X-Babit-Sha256": "0".repeat(64) }, body: stream(big) });
say(r.status === 413, "超過上限、沒有 Content-Length（串流）：413");
r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": env.OTA_CODE, "X-Babit-Sha256": await hex(A) }, body: stream(A) });
say(r.status === 200 && r.json.seq === 2, "沒有 Content-Length 但沒超過：照收（seq 2）");
r = await put("4827", fw(MAX_BYTES, 1));
say(r.status === 200, "剛好 2,000,000 位元組：收");
r = await put("4827", A, { sha: "a".repeat(64) });
say(r.status === 400, "sha256 跟內容不合：400");
r = await put("4827", A, { sha: "XYZ" });
say(r.status === 400, "sha256 格式不對：400");
r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": env.OTA_CODE, "X-Babit-Sha256": await hex(new Uint8Array(0)) }, body: new Uint8Array(0) });
say(r.status === 400, "空的內容：400");
for (const p of ["482", "48270", "abcd", "48%2027", "-123"]) {
  r = await call("GET", `/ota/${p}/meta`);
  say(r.status === 400, `配對碼「${p}」不是四位數字：400`);
}
r = await call("GET", "/ota/4827/whatever");
say(r.status === 404, "不認得的路徑：404");
r = await call("DELETE", "/ota/4827/bin");
say(r.status === 405, "方法不對：405");

console.log("── 後放的蓋掉先放的；別的配對碼不受影響");
const B = fw(300_000, 99), C = fw(5000, 1);
const s1 = (await put("1111", B)).json.seq, s2 = (await put("1111", C)).json.seq;
r = await call("GET", "/ota/1111/bin");
say(s2 === s1 + 1 && r.buf.length === C.length && Buffer.compare(Buffer.from(r.buf), Buffer.from(C)) === 0, `第二份蓋掉第一份，seq ${s1} → ${s2}`);
say(![...objects.get("1111").ctx.storage.m.keys()].some((k) => /^c\d+$/.test(k) && Number(k.slice(1)) > 0), "第一份多出來的韌體塊清掉了（只留最新一份）");
r = await call("GET", "/ota/2222/meta");
say(r.json.ready === false, "別的配對碼：沒東西");
r = await call("GET", "/ota/5555/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
say(r.json.ready === false && r.json.seq === 0 && r.json.board.ago === null, "從來沒來問過的燈板：ago null");

await call("POST", "/ota/1111/progress", { body: JSON.stringify({ state: "downloading", pct: 30 }) });
await put("1111", B);
r = await call("GET", "/ota/1111/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
say(r.json.board.state === "" && r.json.board.pct === 0 && r.json.board.ago === 0, "再放一份：上一份的進度清掉（停在一半的 downloading 不會留著），來問過的時間留著");

console.log("── 10 分鐘沒人拿就過期");
await put("3333", C);
clock += 599_000;
say((await call("GET", "/ota/3333/meta")).json.ready === true, "9 分 59 秒：還在");
clock += 2_000;
r = await call("GET", "/ota/3333/meta");
say(r.json.ready === false && (await call("GET", "/ota/3333/bin")).status === 404, "過了 10 分鐘：沒了（meta ready false、bin 404）");
const seqAfter = (await put("3333", C)).json.seq;
say(seqAfter === 2, "過期之後再放：seq 照樣往上加（" + seqAfter + "）");
say(typeof objects.get("3333").ctx.storage.alarm === "number", "放進去時排了一個鬧鐘（到期自動清掉）");
clock += 700_000;
await objects.get("3333").alarm();
say(!objects.get("3333").ctx.storage.m.has("meta"), "鬧鐘響了：過期的那一份清掉");

console.log("── 沒設代碼的置物櫃不收");
const saved = env.OTA_CODE;
env.OTA_CODE = "";
r = await put("4444", C, { code: "" });
say(r.status === 503 || r.status === 401, "沒設 OTA_CODE：拒收（" + r.status + "）");
env.OTA_CODE = saved;

console.log("── 代碼不分大小寫、前後空白不算（2026-12-09）");
env.OTA_CODE = "Test-Code-ABC";
r = await put("6060", C, { code: "  test-code-abc " });
say(r.status === 200, "代碼全小寫、前後有空白：照收（" + r.status + "）");
r = await put("6060", C, { code: "TEST-CODE-ABC" });
say(r.status === 200, "代碼全大寫：照收（" + r.status + "）");
r = await call("GET", "/ota/6060/status", { headers: { "X-Babit-Code": "test-code-abc" } });
say(r.status === 200, "status 用小寫的代碼：200");
r = await put("6060", C, { code: "test-code-abd" });
say(r.status === 401, "差一個字：照樣 401");
r = await put("6060", C, { code: "test code abc" });
say(r.status === 401, "中間的空白算數：401");
env.OTA_CODE = saved;

// ── 置物櫃的把關（Guard）：同一個 IP 的號碼數、代碼猜錯、每月用量。測試把門檻調小，時間自己撥
const { Guard, limitsFrom, clientIp } = await import("../src/locker.js");
const gEnv = Object.assign({}, env, {
  OTA_IP_MAX_PAIRS: "3", OTA_IP_WINDOW_SEC: "600", OTA_BAD_CODE_MAX: "4", OTA_BAD_CODE_LOCK_SEC: "300",
  OTA_CAP_REQUESTS: "1000000", OTA_CAP_EGRESS_BYTES: String(1024 ** 3), OTA_CAP_FIRMWARES: "1000000",
});
let gclock = Date.UTC(2026, 11, 9, 4, 0, 0);   // 台灣時間 12/09 中午
const newGuard = (over = {}) => { const g = new Guard(limitsFrom(Object.assign({}, gEnv, over)), () => gclock); gEnv.GUARD = g; return g; };
const gcall = async (method, p, { ip = "203.0.113.1", headers = {}, body } = {}) => {
  const h = Object.assign({ "X-Forwarded-For": ip }, headers);
  const res = await worker.fetch(new Request(BASE + p, { method, headers: h, body, duplex: "half" }), gEnv);
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(buf)); } catch (_) {}
  return { status: res.status, buf, json };
};
const gput = async (pair, data, { ip, code = env.OTA_CODE, headers = {} } = {}) =>
  gcall("PUT", `/ota/${pair}/bin`, { ip, headers: Object.assign({ "X-Babit-Code": code, "X-Babit-Sha256": await hex(data) }, headers), body: data });

console.log("── 預設門檻（巴特 2026-12-09 定）");
{
  const L = limitsFrom({});
  say(L.ipMaxPairs === 60 && L.ipWindowMs === 600_000, "同一個 IP 10 分鐘最多 60 個號碼");
  say(L.badCodeMax === 30 && L.badCodeLockMs === 300_000, "代碼錯 30 次鎖 5 分鐘");
  say(L.capRequests === 1_500_000 && L.capEgressBytes === 5 * 1024 ** 3 && L.capFirmwares === 20_000, "每月：150 萬次請求、5 GiB 流出、2 萬份韌體");
  const L2 = limitsFrom({ OTA_IP_MAX_PAIRS: "abc", OTA_CAP_FIRMWARES: "-5" });
  say(L2.ipMaxPairs === 60 && L2.capFirmwares === 20_000, "環境變數寫錯（不是正數）：用預設值");
}

console.log("── IP 從哪裡取");
{
  const req = (h) => new Request(BASE + "/", { headers: h });
  say(clientIp(req({ "X-Forwarded-For": "198.51.100.7" })) === "198.51.100.7", "X-Forwarded-For 只有一個：就是它");
  say(clientIp(req({ "X-Forwarded-For": "1.2.3.4, 198.51.100.7" })) === "198.51.100.7", "前面有別人寫的（偽造的）：取最後一個（Cloud Run 加的）");
  say(clientIp(req({ "X-Forwarded-For": "1.2.3.4,  198.51.100.7 " })) === "198.51.100.7", "有空白也取得到");
  say(clientIp(req({ "CF-Connecting-IP": "192.0.2.9", "X-Forwarded-For": "1.2.3.4" })) === "192.0.2.9", "Cloudflare 的 CF-Connecting-IP 優先");
  say(clientIp(req({})) === "", "都沒有：空字串（算同一組）");
}

console.log("── 同一個 IP 10 分鐘內最多放幾個不同的號碼（測試調成 3）");
{
  const g = newGuard();
  const D = fw(2000, 5);
  for (const p of ["7001", "7002", "7003"]) say((await gput(p, D)).status === 200, `IP 甲放 ${p}：200`);
  r = await gput("7001", D);
  say(r.status === 200, "IP 甲再放已經放過的 7001：照收（同一個號碼不重算）");
  r = await gput("7004", D);
  say(r.status === 429 && /配對碼/.test(r.json.error), "IP 甲放第 4 個號碼：429「" + (r.json && r.json.error) + "」");
  say((await gcall("GET", "/ota/7004/meta")).json.ready === false, "被擋下的沒有放進櫃子");
  r = await gput("7004", D, { ip: "203.0.113.2" });
  say(r.status === 200, "IP 乙放 7004：不受 IP 甲影響");
  r = await gput("7005", D, { ip: "9.9.9.9, 203.0.113.2" });
  say(r.status === 200, "在前面偽造 X-Forwarded-For：還是算 IP 乙（第 2 個號碼）");
  r = await gput("7006", D, { ip: "8.8.8.8, 203.0.113.1" });
  say(r.status === 429, "IP 甲偽造前面的位址：還是擋");
  say((await gcall("GET", "/ota/7001/meta")).status === 200 && (await gcall("GET", "/ota/7001/bin")).status === 200, "燈板那邊（meta、bin）不受影響");
  gclock += 601_000;
  r = await gput("7004", D);
  say(r.status === 200, "過了 10 分鐘：IP 甲又能放新的號碼");
}

console.log("── 代碼猜錯：同一個 IP 10 分鐘內錯 4 次（測試調小）鎖 5 分鐘");
{
  const g = newGuard();
  const D = fw(1000, 6);
  for (let i = 1; i <= 3; i++) say((await gput("7101", D, { code: "guess" + i })).status === 401, `錯第 ${i} 次：401`);
  r = await gcall("GET", "/ota/7101/status", { headers: { "X-Babit-Code": "guess4" } });
  say(r.status === 401, "status 錯也算（第 4 次）：401");
  r = await gput("7101", D);
  say(r.status === 429 && /代碼/.test(r.json.error), "鎖住了：代碼對的也 429「" + (r.json && r.json.error) + "」");
  r = await gcall("GET", "/ota/7101/status", { headers: { "X-Babit-Code": env.OTA_CODE } });
  say(r.status === 429, "鎖住時 status 也 429");
  say((await gput("7101", D, { ip: "203.0.113.50" })).status === 200, "別的 IP 不受影響");
  say((await gcall("GET", "/ota/7101/meta")).status === 200, "同一個 IP 的燈板問 meta 照常（教室共用一個 IP）");
  gclock += 299_000;
  say((await gput("7101", D)).status === 429, "4 分 59 秒：還鎖著");
  gclock += 2_000;
  say((await gput("7101", D)).status === 200, "5 分鐘後：解開");
  // 分散在 10 分鐘之外的錯不累積
  for (let i = 0; i < 3; i++) await gput("7102", D, { code: "x" });
  gclock += 601_000;
  for (let i = 0; i < 3; i++) await gput("7102", D, { code: "x" });
  say((await gput("7102", D)).status === 200, "錯 3 次、隔 10 分鐘又錯 3 次：不鎖");
}

// 2026-12-09 改成兩層：同一個 IP＋同一個編譯站編號（X-Babit-Station）錯 30 次只鎖那一台；同一個 IP 不分編號錯 300 次才鎖整個 IP。
// 教室全班共用一個對外 IP：老師換了代碼，30 個學員各按一次（各錯一次）不能把全班一起鎖住
const { MSG_BAD_CODE_LOCK, MSG_BAD_CODE_IP_LOCK, STATION_HEADER, stationOf = () => "?", GUARD_MAX_KEYS } = await import("../src/locker.js");
const sid = (i) => "st" + String(i).padStart(30, "0");   // 合格的編號（32 個英數字）
console.log("── 代碼猜錯分兩層：一台電腦（IP＋編號）30 次、整個 IP 300 次（預設門檻）");
{
  const L = limitsFrom({});
  say(L.badCodeMax === 30 && L.badCodeIpMax === 300, "預設：一台 30 次、整個 IP 300 次");
  say(limitsFrom({ OTA_BAD_CODE_IP_MAX: "500" }).badCodeIpMax === 500, "OTA_BAD_CODE_IP_MAX 可以改");
  say(STATION_HEADER === "x-babit-station", "編號放在標頭 X-Babit-Station");
  say(/這台電腦/.test(MSG_BAD_CODE_LOCK || "") && /這個網路/.test(MSG_BAD_CODE_IP_LOCK || ""), "兩種鎖的訊息：「" + MSG_BAD_CODE_LOCK + "」「" + MSG_BAD_CODE_IP_LOCK + "」");

  const g = newGuard({ OTA_BAD_CODE_MAX: "30", OTA_BAD_CODE_IP_MAX: "300" });
  const D = fw(1000, 11);
  const IP = "198.51.100.20";
  const st = (i) => ({ "X-Babit-Station": sid(i) });
  let wrong = 0;
  for (let i = 1; i <= 30; i++) if ((await gput("7501", D, { ip: IP, code: "old-code", headers: st(i) })).status === 401) wrong++;
  say(wrong === 30, "同一個 IP 的 30 台電腦各用舊代碼錯一次：30 次都是 401（沒有被鎖）");
  let ok = 0;
  for (let i = 1; i <= 30; i++) if ((await gput("7501", D, { ip: IP, headers: st(i) })).status === 200) ok++;
  say(ok === 30, "換成新代碼之後 30 台都收（" + ok + "/30）");

  // 第 1 台剛才已經用舊代碼錯過 1 次，再錯 28 次＝29 次
  for (let i = 1; i <= 28; i++) await gput("7502", D, { ip: IP, code: "nope", headers: st(1) });
  say((await gput("7502", D, { ip: IP, headers: st(1) })).status === 200, "第 1 台錯 29 次：還沒鎖");
  r = await gcall("GET", "/ota/7502/status", { ip: IP, headers: Object.assign({ "X-Babit-Code": "nope" }, st(1)) });
  say(r.status === 401, "第 1 台錯第 30 次（status 也算）：401");
  r = await gput("7502", D, { ip: IP, headers: st(1) });
  say(r.status === 429 && r.json && r.json.error === MSG_BAD_CODE_LOCK, "第 1 台鎖住：代碼對的也 429「" + (r.json && r.json.error) + "」");
  r = await gcall("GET", "/ota/7502/status", { ip: IP, headers: Object.assign({ "X-Babit-Code": env.OTA_CODE }, st(1)) });
  say(r.status === 429, "第 1 台鎖住時 status 也 429");
  say((await gput("7502", D, { ip: IP, headers: st(2) })).status === 200, "同一個 IP 的第 2 台照常");
  r = await gcall("GET", "/ota/7502/status", { ip: IP, headers: Object.assign({ "X-Babit-Code": env.OTA_CODE }, st(3)) });
  say(r.status === 200, "同一個 IP 的第 3 台問進度照常");
  say((await gput("7502", D, { ip: "198.51.100.21", headers: st(1) })).status === 200, "同一個編號換了 IP：不受影響（鎖的是 IP＋編號）");
  gclock += 301_000;
  say((await gput("7502", D, { ip: IP, headers: st(1) })).status === 200, "5 分鐘後第 1 台解開");
}
console.log("── 同一個 IP 亂換編號：錯到 300 次整個 IP 鎖住");
{
  const g = newGuard({ OTA_BAD_CODE_MAX: "30", OTA_BAD_CODE_IP_MAX: "300" });
  const D = fw(1000, 12);
  const IP = "198.51.100.30";
  let n401 = 0;
  for (let i = 0; i < 299; i++) if ((await gput("7601", D, { ip: IP, code: "guess", headers: { "X-Babit-Station": sid(1000 + i) } })).status === 401) n401++;
  say(n401 === 299, "每次換一個編號錯 299 次：都是 401");
  say((await gput("7601", D, { ip: IP, headers: { "X-Babit-Station": sid(5000) } })).status === 200, "第 299 次之後：別台代碼對的照收");
  await gput("7601", D, { ip: IP, code: "guess", headers: { "X-Babit-Station": sid(5001) } });
  r = await gput("7601", D, { ip: IP, headers: { "X-Babit-Station": sid(5002) } });
  say(r.status === 429 && r.json && r.json.error === MSG_BAD_CODE_IP_LOCK, "第 300 次之後整個 IP 鎖住：新編號、代碼對的也 429「" + (r.json && r.json.error) + "」");
  r = await gput("7601", D, { ip: IP });
  say(r.status === 429, "沒帶編號的也 429");
  r = await gcall("GET", "/ota/7601/status", { ip: IP, headers: { "X-Babit-Code": env.OTA_CODE, "X-Babit-Station": sid(5003) } });
  say(r.status === 429, "status 也 429");
  say((await gcall("GET", "/ota/7601/meta", { ip: IP })).status === 200, "燈板問 meta 照常");
  say((await gput("7601", D, { ip: "198.51.100.31", headers: { "X-Babit-Station": sid(5002) } })).status === 200, "別的 IP 不受影響");
  gclock += 301_000;
  say((await gput("7601", D, { ip: IP, headers: { "X-Babit-Station": sid(5002) } })).status === 200, "5 分鐘後解開");
}
console.log("── 編號的格式：不合格的當成沒帶（只用 IP 當鍵）");
{
  const req = (v) => new Request(BASE + "/", { headers: v === undefined ? {} : { "X-Babit-Station": v } });
  say(stationOf(req(sid(1))) === sid(1), "32 個英數字：收");
  say(stationOf(req("abcdef0123456789")) === "abcdef0123456789", "16 個字：收");
  say(stationOf(req(undefined)) === "" && stationOf(req("")) === "", "沒帶、空的：沒有編號");
  say(stationOf(req("short")) === "", "太短（5 個字）：不收");
  say(stationOf(req("a".repeat(65))) === "", "太長（65 個字）：不收");
  say(stationOf(req("abc def 0123456789")) === "" && stationOf(req("abcdef0123456789;x")) === "", "有空白、符號：不收");

  const g = newGuard();   // OTA_BAD_CODE_MAX 4
  const D = fw(1000, 13);
  const IP = "198.51.100.40";
  for (const bogus of ["x", "a".repeat(80), "bad id!!", "bad;id;0123456789"]) await gput("7701", D, { ip: IP, code: "nope", headers: { "X-Babit-Station": bogus } });
  r = await gput("7701", D, { ip: IP });
  say(r.status === 429, "4 個不合格的編號各錯一次＝同一組（只看 IP）錯 4 次：沒帶編號的也被鎖（" + r.status + "）");
  say((await gput("7701", D, { ip: IP, headers: { "X-Babit-Station": sid(1) } })).status === 200, "同一個 IP、帶合格編號的那台照常");
}
console.log("── 計數表不會無限長");
{
  const g = newGuard({ OTA_BAD_CODE_MAX: "30", OTA_BAD_CODE_IP_MAX: "300" });
  say(Number.isFinite(GUARD_MAX_KEYS) && GUARD_MAX_KEYS > 0 && GUARD_MAX_KEYS <= 100_000, "計數表上限 GUARD_MAX_KEYS＝" + GUARD_MAX_KEYS);
  const N = (GUARD_MAX_KEYS || 0) + 5000;
  for (let i = 0; i < N; i++) g.badCode("10." + (i >> 16) + "." + ((i >> 8) & 255) + "." + (i & 255), sid(i));
  const size = typeof g.size === "function" ? g.size() : Infinity;
  say(size <= 2 * (GUARD_MAX_KEYS || 0), `${N} 組（IP＋編號）各錯一次：計數表 ${size} 筆，沒有超過上限`);
  const IP = "198.51.100.50";
  for (let i = 0; i < 30; i++) g.badCode(IP, sid(1));
  say(typeof g.lockedReason === "function" && g.lockedReason(IP, sid(1)) === MSG_BAD_CODE_LOCK, "灌滿之後新的一台照樣數得到、錯 30 次照樣鎖");
}

console.log("── 每月用量上限（費用防護）");
{
  let g = newGuard({ OTA_CAP_FIRMWARES: "2" });
  const D = fw(3000, 8);
  say((await gput("7201", D)).status === 200 && (await gput("7202", D)).status === 200, "這個月第 1、2 份：收");
  r = await gput("7203", D);
  say(r.status === 503 && /額度用完/.test(r.json.error) && /USB/.test(r.json.error), "第 3 份：503「" + (r.json && r.json.error) + "」");
  r = await gcall("GET", "/ota/7201/meta");
  say(r.status === 200 && r.json.ready === false, "超過之後燈板問 meta：沒有新程式");
  r = await gcall("GET", "/ota/7201/bin");
  say(r.status === 503 && /額度用完/.test(r.json.error), "bin：503");
  const u = g.usage();
  say(u.month === "2026-12" && u.firmwares === 2 && u.requests > 0 && u.egressBytes > 0, "用量記在記憶體：" + JSON.stringify(u));
  gclock = Date.UTC(2026, 11, 31, 15, 59, 0);   // 台灣時間 12/31 23:59
  say((await gput("7203", D)).status === 503, "台灣時間 12/31 23:59：還是這個月，不收");
  gclock = Date.UTC(2026, 11, 31, 16, 0, 1);    // 台灣時間 2027/01/01 00:00
  r = await gput("7203", D);
  say(r.status === 200 && g.usage().month === "2027-01", "台灣時間 1/1 00:00：新的月份，自動恢復");

  g = newGuard({ OTA_CAP_REQUESTS: "5" });
  for (let i = 0; i < 4; i++) await gcall("GET", "/ota/7301/meta");
  say((await gput("7301", D)).status === 200, "請求數第 5 次：還收");
  r = await gput("7301", D);
  say(r.status === 503, "請求數超過 5：不收（" + r.status + "）");

  g = newGuard({ OTA_CAP_EGRESS_BYTES: "50000" });
  const E = fw(40_000, 9);
  await gput("7401", E);
  say((await gcall("GET", "/ota/7401/bin")).status === 200, "流出 40 KB：還給");
  r = await gcall("GET", "/ota/7401/bin");
  say(r.status === 200, "再 40 KB（超過 50 KB 的這一次照給：給之前還沒超過）");
  r = await gcall("GET", "/ota/7401/bin");
  say(r.status === 503, "已經超過 50 KB：bin 503");
  r = await gput("7402", E);
  say(r.status === 503, "已經超過：PUT 也不收");
  gEnv.GUARD = undefined;
}

// 撞號偵測（2026-12-09 巴特定）：會出問題的只有「兩塊同號的燈板同時在更新模式等程式」。更新程式問 meta 時帶 X-Babit-Chip
// （晶片序號的雜湊，8 個 16 進位字）；30 秒內有兩個不同的雜湊都問過同一個號碼＝撞號，status 回 conflict；其中一塊 30 秒沒再來問就拿掉。
// 沒帶標頭的舊更新程式：不偵測、不出錯。走 worker.js 的入口（Worker 版、node 版共用 locker.js 這一份）
console.log("── 撞號偵測：30 秒內兩塊不同的燈板問同一個號碼");
{
  const { CHIP_HEADER, CLASH_WINDOW_MS } = await import("../src/locker.js");
  say(CHIP_HEADER === "x-babit-chip" && CLASH_WINDOW_MS === 30_000, "標頭 X-Babit-Chip、30 秒內");
  const meta = (pair, chip) => call("GET", `/ota/${pair}/meta`, { headers: chip === undefined ? {} : { "X-Babit-Chip": chip } });
  const conflict = async (pair) => (await call("GET", `/ota/${pair}/status`, { headers: { "X-Babit-Code": env.OTA_CODE } })).json.conflict;
  say(await conflict("6100") === false, "沒有燈板來問過：conflict false（一定有這一項）");
  await meta("6100", "aaaa0001");
  clock += 3000; await meta("6100", "aaaa0001");
  clock += 3000; await meta("6100", "aaaa0001");
  say(await conflict("6100") === false, "同一塊燈板每 3 秒問一次：不算撞號");
  clock += 1500;
  r = await meta("6100", "bbbb0002");
  say(r.status === 200 && r.json.ready === false, "另一塊燈板用同一個號碼問 meta：照常回答（不擋燈板）");
  say(await conflict("6100") === true, "1.5 秒前另一塊才問過：標成撞號");
  say(await conflict("6101") === false, "別的號碼不受影響");
  for (let i = 0; i < 10; i++) { clock += 1500; await meta("6100", i % 2 ? "bbbb0002" : "aaaa0001"); }
  say(await conflict("6100") === true, "兩塊輪流問：一直是撞號");
  clock += 10_000; await meta("6100", "aaaa0001");          // 另一塊不見了（拔掉、改了號碼）：只剩一塊在問
  clock += 10_000; await meta("6100", "aaaa0001");
  say(await conflict("6100") === true, "另一塊 20 秒沒來：標記還在（30 秒內兩塊都問過）");
  clock += 11_000; await meta("6100", "aaaa0001");
  say(await conflict("6100") === false, "另一塊超過 30 秒沒來：標記拿掉（不會多留）");
  clock += 31_000; await meta("6100", "bbbb0002");          // 上一塊 31 秒前才問過：不算同時在等
  say(await conflict("6100") === false, "兩塊前後隔 31 秒才問：不算撞號（不是同時在等）");
  // 舊的更新程式不帶標頭：不偵測、不出錯
  r = await meta("6200");
  clock += 1000; await meta("6200", "aaaa0001");
  clock += 1000; const r3 = await meta("6200");
  say(r.status === 200 && r3.status === 200 && await conflict("6200") === false, "沒帶標頭（舊的更新程式）：照常回答，不算撞號");
  // 格式不合的標頭不算（不能拿很長的字串灌記憶體）
  await meta("6300", "aaaa0001");
  clock += 1000; await meta("6300", "x".repeat(5000));
  clock += 1000; await meta("6300", "zz");
  clock += 1000; await meta("6300", "AAAA0001");               // 大寫：當成同一塊
  say(await conflict("6300") === false, "雜湊格式不合（不是 8–64 個 16 進位字）不算；大寫小寫當成同一個");
  say(!JSON.stringify(objects.get("6300").chips || []).includes("xxxx") && (objects.get("6300").chips || []).length === 1, "記的雜湊只有格式合的");
  // 會清：一個號碼只記最近一次（固定大小），過期之後清掉
  clock += 61_000; await conflict("6100");
  say(objects.get("6100").chips === null, "過期後清掉（一個號碼最多記兩塊，號碼只有 1 萬個，不用另外設上限）");
  for (let i = 0; i < 50; i++) { clock += 100; await meta("6500", ("0000000" + i.toString(16)).slice(-8)); }
  say(objects.get("6500").chips.length === 2 && await conflict("6500") === true, "很多塊燈板輪流問同一個號碼：只記最近兩塊（固定大小），照樣是撞號");
  // 撞號時剛好有程式在櫃子裡：照常給，status 一起帶 conflict
  await put("6400", C);
  await meta("6400", "aaaa0001"); clock += 500; await meta("6400", "bbbb0002");
  const s6 = (await call("GET", "/ota/6400/status", { headers: { "X-Babit-Code": env.OTA_CODE } })).json;
  say(s6.ready === true && s6.conflict === true && s6.board && "ago" in s6.board, "櫃子裡有程式時也一樣：ready、board 照舊，多一項 conflict true");
}

console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
