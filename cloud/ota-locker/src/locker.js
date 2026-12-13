// 無線上傳（試做）的置物櫃的邏輯（入口是 worker.js；Worker 的主模組只能匯出處理器，常數放這裡給測試用）。介面照 docs/ota-mvp-contract.md「置物櫃的 HTTP 介面」。
//   PUT  /ota/{pair}/bin       編譯站放韌體（X-Babit-Code、X-Babit-Sha256），回 {ok, seq}
//   GET  /ota/{pair}/meta      燈板問有沒有新程式（順便記下燈板來問過）
//   GET  /ota/{pair}/bin       燈板下載
//   POST /ota/{pair}/progress  燈板回報進度；done 就把韌體刪掉
//   GET  /ota/{pair}/status    編譯站替工具頁問進度（X-Babit-Code）
// 一個配對碼一個 Durable Object：同一個配對碼的請求都排在同一個物件裡一個一個處理，讀到的一定是最新的
// （燈板每 3 秒問一次 meta，不能因為讀到舊的「沒有」而多等一輪）。免費方案只能用 SQLite 版的 Durable Object。
// 設定：secret OTA_CODE（編譯站的代碼）；var OTA_TTL_SEC（放進去幾秒沒人拿就過期，預設 600，測試時調短）
// 代碼比對不分大小寫、前後空白不算（2026-12-09 巴特定：學員可能要自己打代碼）。
// 把關（Guard，2026-12-09）：同一個 IP 能放幾個號碼、代碼猜錯鎖住（一台／整個 IP 兩層）、每月用量上限。只有 env.GUARD 有東西才做——
// node 版（server.js，Cloud Run）一定會放；Worker 版沒放（Worker 的記憶體不是全域的一份，數不準，見 README）

export const MAX_BYTES = 2_490_368;        // 上限＝燈板的作品槽（station/ota.js 的 LAYOUT.ota0.size；2026-12-10 從 2,000,000 調上來，跟編譯站、轉送站一致）
// 韌體切塊存：Cloudflare 現在的文件寫 SQLite 版每筆（鍵＋值）最多 8 MB，但 KV 介面以前的上限是 128 KiB，
// 切成 128 KiB 以內不管哪個上限都放得下；2 MB 是 16 塊，加上 meta 等幾個鍵，一次 put（最多 128 個鍵，原子寫入）就寫完
const CHUNK = 128 * 1024;
const STATES = ["scanning", "connecting", "waiting", "downloading", "done", "failed"];
// 燈板來問 meta 的時間先記在記憶體，隔一段時間才寫進儲存：每 3 秒寫一次會吃掉免費方案每天 10 萬次的寫入額度。
// 物件被回收時最多少記這麼久，工具頁只是晚一點才知道燈板在等
const SEEN_PERSIST_MS = 30_000;
// 撞號偵測（2026-12-09 巴特定）：會出問題的只有「兩塊同號的燈板同時在更新模式等程式」——誰先問到誰就拿走學員的程式。
// 更新程式問 meta 時帶標頭 X-Babit-Chip（晶片序號的雜湊，函式庫的 bp_ota_chip_hash：8 個 16 進位字；工具頁「Wi-Fi 設定」讀到的也是它）。
// 這個號碼最近來問過的燈板（雜湊＋時間）記在物件的記憶體，只留最近兩塊不同的（固定大小；號碼只有 1 萬個，不用另外設上限；過期就清掉）。
// CLASH_WINDOW_MS（30 秒）內有兩個不同的雜湊都來問過同一個號碼＝撞號，status 回 conflict true；其中一塊 30 秒沒再來問，標記就拿掉。
// 沒帶標頭（舊的更新程式）、格式不合的：不偵測、不出錯。Worker 版：同一個號碼的請求都進同一個 Durable Object，記憶體裡的照樣準
export const CHIP_HEADER = "x-babit-chip";
export const CLASH_WINDOW_MS = 30_000;
const chipOf = (request) => {
  const v = String(request.headers.get(CHIP_HEADER) || "").trim().toLowerCase();
  return /^[0-9a-f]{8,64}$/.test(v) ? v : "";
};

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const fail = (status, error) => json({ ok: false, error }, status);

// 兩個字串比對的時間不隨「前面幾個字對了」而變：先各自雜湊成一樣長，再逐位元組全部比完
async function sameText(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest("SHA-256", enc.encode(String(s)))));
  const X = new Uint8Array(x), Y = new Uint8Array(y);
  let d = 0;
  for (let i = 0; i < X.length; i++) d |= X[i] ^ Y[i];
  return d === 0;
}

// 讀整份內容，超過 max 回 null。不能只看 Content-Length：串流送（chunked）的請求沒有這個標頭。
// 超過了也把剩下的收完（只收不留）才回：沒收完就回應的話，連線會在對方還在送的時候被關掉，對方只看到連線斷掉、
// 看不到 413（本機 wrangler dev 實測，node 的 fetch 丟 TypeError: terminated）。大到離譜的（超過 max 的 4 倍）就不奉陪，直接斷
async function readLimited(request, max) {
  if (!request.body) return new Uint8Array(0);
  const giveUp = Math.max(max * 4, 65536), cl = Number(request.headers.get("content-length"));
  const reader = request.body.getReader();
  const hangUp = async () => { try { await reader.cancel(); } catch (_) {} return null; };
  if (cl > giveUp) return hangUp();
  let parts = [], total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > giveUp) return hangUp();
    if (total > max) parts = null;
    else if (parts) parts.push(value);
  }
  if (!parts) return null;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

// 不收的請求（代碼不對）：送來的內容照樣收完、丟掉再回應，理由同 readLimited；最多收 cap 位元組，再多就直接斷
async function drain(request, cap = 4 * MAX_BYTES) {
  if (!request.body) return;
  const reader = request.body.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    total += value.byteLength;
    if (total > cap) { try { await reader.cancel(); } catch (_) {} return; }
  }
}

// 代碼一律去掉前後空白、轉小寫再比（兩邊都轉）：學員自己打的代碼不用分大小寫
export const normCode = (s) => String(s).trim().toLowerCase();

const hexOf = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
const chunkKeys = (n) => Array.from({ length: n }, (_, i) => "c" + i);

export class OtaLocker {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.now = () => Date.now();       // 測試換成自己撥的時鐘
    this.seen = null;                  // 燈板最後一次來問 meta 的時間（記憶體，見 SEEN_PERSIST_MS）
    this.chips = null;                 // 撞號偵測：最近來問 meta 的燈板 [{ id: 晶片雜湊, at: 時間 }]，新的在前、最多兩塊（記憶體）
  }

  // 撞號偵測：記下這一次是哪塊燈板來問（見 CHIP_HEADER）
  noteChip(request, t) {
    const id = chipOf(request);
    if (!id) return;
    const other = (this.chips || []).find((c) => c.id !== id && t - c.at < CLASH_WINDOW_MS);
    this.chips = other ? [{ id, at: t }, other] : [{ id, at: t }];
  }
  // 現在算不算撞號；過期的紀錄順便清掉
  clashing(t) {
    const live = (this.chips || []).filter((c) => t - c.at < CLASH_WINDOW_MS);
    this.chips = live.length ? live : null;
    return live.length >= 2;
  }

  get ttlMs() {
    const s = Number(this.env.OTA_TTL_SEC);
    return (s > 0 ? s : 600) * 1000;
  }

  // 代碼對不對。沒設 OTA_CODE 的置物櫃一律不收（部署時忘了設 secret，不能變成誰都能放）
  async authorized(request) {
    const want = String(this.env.OTA_CODE || "");
    if (!want) return fail(503, "置物櫃沒有設定代碼（secret OTA_CODE）");
    const got = request.headers.get("x-babit-code");
    if (got === null || !(await sameText(normCode(got), normCode(want)))) return fail(401, "代碼不對");
    return null;
  }

  // 現在櫃子裡的那一份（過期的順便清掉）
  async current() {
    const meta = await this.ctx.storage.get("meta");
    if (!meta) return null;
    if (this.now() - meta.putAt >= this.ttlMs) { await this.drop(meta); return null; }
    return meta;
  }
  async drop(meta) { await this.ctx.storage.delete(["meta"].concat(chunkKeys(meta.chunks))); }

  async alarm() {
    const meta = await this.ctx.storage.get("meta");
    if (!meta) return;
    if (this.now() - meta.putAt >= this.ttlMs) await this.drop(meta);
    else if (this.ctx.storage.setAlarm) await this.ctx.storage.setAlarm(meta.putAt + this.ttlMs + 1000);
  }

  async fetch(request) {
    const action = new URL(request.url).pathname.split("/")[3];
    if (action === "bin" && request.method === "PUT") return this.putBin(request);
    if (action === "bin") return this.getBin();
    if (action === "meta") return this.getMeta(request);
    if (action === "progress") return this.progress(request);
    if (action === "status") return this.status(request);
    return fail(404, "沒有這個路徑");
  }

  async putBin(request) {
    const no = await this.authorized(request);
    if (no) { await drain(request); return no; }
    const sha = request.headers.get("x-babit-sha256") || "";
    const data = await readLimited(request, MAX_BYTES);
    if (data === null) return fail(413, `韌體太大：上限 ${MAX_BYTES} 位元組`);
    if (!data.length) return fail(400, "沒有內容");
    if (!/^[0-9a-f]{64}$/.test(sha)) return fail(400, "X-Babit-Sha256 要是 64 個小寫 16 進位字");
    if (hexOf(await crypto.subtle.digest("SHA-256", data)) !== sha) return fail(400, "sha256 跟內容不合（傳輸途中壞掉了？）");
    const s = this.ctx.storage;
    const [old, lastSeq, board] = await Promise.all([s.get("meta"), s.get("seq"), s.get("board")]);
    const seq = (lastSeq || 0) + 1, chunks = Math.ceil(data.length / CHUNK), putAt = this.now();
    const write = { seq, meta: { seq, size: data.length, sha256: sha, chunks, putAt } };
    for (let i = 0; i < chunks; i++) write["c" + i] = data.slice(i * CHUNK, (i + 1) * CHUNK);
    // 上一份的進度不留（「來問過的時間」留著）：不然工具頁一送出就看到上一份的「完成」或停在一半的「下載中」
    if (board) write.board = { state: "", pct: 0, err: "", at: board.at };
    await s.put(write);
    // 只留最新一份：上一份比這份多出來的塊刪掉
    if (old && old.chunks > chunks) await s.delete(chunkKeys(old.chunks).slice(chunks));
    if (s.setAlarm) await s.setAlarm(putAt + this.ttlMs + 1000);
    return json({ ok: true, seq });
  }

  async getMeta(request) {
    const t = this.now();
    if (request) this.noteChip(request, t);
    if (this.seen === null || t - this.seen >= SEEN_PERSIST_MS) {
      const stored = await this.ctx.storage.get("seen");
      if (!stored || t - stored >= SEEN_PERSIST_MS) await this.ctx.storage.put("seen", t);
    }
    this.seen = t;
    const meta = await this.current();
    if (!meta) return json({ ready: false });
    return json({ ready: true, seq: meta.seq, size: meta.size, sha256: meta.sha256 });
  }

  async getBin() {
    const meta = await this.current();
    if (!meta) return fail(404, "櫃子裡沒有東西");
    const parts = await this.ctx.storage.get(chunkKeys(meta.chunks));
    const out = new Uint8Array(meta.size);
    let at = 0;
    for (const k of chunkKeys(meta.chunks)) {
      const p = parts.get(k);
      if (!p) return fail(500, "韌體缺了一塊，請重新上傳");
      out.set(p, at);
      at += p.byteLength;
    }
    if (at !== meta.size) return fail(500, "韌體大小不對，請重新上傳");
    return new Response(out, { status: 200, headers: {
      "Content-Type": "application/octet-stream", "Content-Length": String(meta.size), "Cache-Control": "no-store" } });
  }

  async progress(request) {
    let b = null;
    try { b = JSON.parse(new TextDecoder().decode(await readLimited(request, 4096) || new Uint8Array(0))); } catch (_) {}
    if (!b || typeof b !== "object" || !STATES.includes(b.state)) return fail(400, "state 要是 " + STATES.join("／") + " 之一");
    const pct = Math.max(0, Math.min(100, Math.round(Number(b.pct) || 0)));
    const err = typeof b.err === "string" ? b.err.slice(0, 200) : "";
    const t = this.now();
    await this.ctx.storage.put("board", { state: b.state, pct, err, at: t });
    if (b.state === "done") {
      // 燈板可以順便帶 seq（約定沒寫，可省略）：剛好有更新的一份放進來時，不要把新的那份刪掉
      const meta = await this.ctx.storage.get("meta");
      if (meta && (b.seq === undefined || b.seq === meta.seq)) await this.drop(meta);
    }
    return json({ ok: true });
  }

  async status(request) {
    const no = await this.authorized(request);
    if (no) return no;
    const [meta, board, stored] = await Promise.all([this.current(), this.ctx.storage.get("board"), this.ctx.storage.get("seen")]);
    const last = Math.max(board ? board.at : 0, this.seen || 0, stored || 0);
    return json({
      ready: !!meta, seq: meta ? meta.seq : 0,
      board: { state: board ? board.state : "", pct: board ? board.pct : 0, err: board ? board.err : "",
               ago: last ? Math.max(0, Math.floor((this.now() - last) / 1000)) : null },
      conflict: this.clashing(this.now()),    // 撞號偵測（2026-12-09）：這個號碼現在有兩塊不同的燈板在等
    });
  }
}

const METHODS = { bin: ["GET", "PUT"], meta: ["GET"], progress: ["POST"], status: ["GET"] };

// ── 把關（2026-12-09 巴特定）。門檻是常數，可以用環境變數改（測試把它調小）
export const LIMITS = {
  // 同一個 IP 在 IP_WINDOW 內最多對幾個不同的配對碼放韌體：教室全班共用一個對外 IP、雲端版全班由同一台主機代送，
  // 60 個夠一班；想把一萬個號碼都塞一遍要 1,700 分鐘以上
  ipMaxPairs: 60, ipWindowMs: 10 * 60_000,
  // 代碼猜錯分兩層（2026-12-09 改；鎖住時要代碼的請求一律 429；燈板那三個端點照常，教室裡的燈板跟編譯站同一個 IP）：
  //   一台：同一個 IP＋同一個編譯站編號（X-Babit-Station）在 IP_WINDOW 內錯 badCodeMax 次，鎖這一台。
  //         教室全班共用一個對外 IP：老師換了代碼、全班各按一次，不能把已經換好代碼的人一起鎖住。沒帶編號的只用 IP 當鍵
  //   整個 IP：不分編號錯 badCodeIpMax 次，鎖整個 IP。編號是對方自己報的、可以每次亂換，這一層擋暴力猜
  badCodeMax: 30, badCodeIpMax: 300, badCodeLockMs: 5 * 60_000,
  // 每個月（台灣時間）的用量上限，超過任何一項就不收無線上傳、不給燈板下載，下個月自動恢復。
  // Cloud Run 的免費額度每月 200 萬次請求；台灣機房流出的流量沒有免費額度（約每 GiB US$0.12）
  capRequests: 1_500_000, capEgressBytes: 5 * 1024 ** 3, capFirmwares: 20_000,
};
const LIMIT_ENV = {
  ipMaxPairs: ["OTA_IP_MAX_PAIRS", 1], ipWindowMs: ["OTA_IP_WINDOW_SEC", 1000],
  badCodeMax: ["OTA_BAD_CODE_MAX", 1], badCodeIpMax: ["OTA_BAD_CODE_IP_MAX", 1], badCodeLockMs: ["OTA_BAD_CODE_LOCK_SEC", 1000],
  capRequests: ["OTA_CAP_REQUESTS", 1], capEgressBytes: ["OTA_CAP_EGRESS_BYTES", 1], capFirmwares: ["OTA_CAP_FIRMWARES", 1],
};
// 環境變數 → 門檻；沒設或不是正數就用 LIMITS
export function limitsFrom(env = {}) {
  const out = {};
  for (const [k, [name, unit]] of Object.entries(LIMIT_ENV)) {
    const v = Number(env[name]);
    out[k] = Number.isFinite(v) && v > 0 ? v * unit : LIMITS[k];
  }
  return out;
}

export const MSG_TOO_MANY_PAIRS = "這台電腦 10 分鐘內送給太多個配對碼了，請過幾分鐘再試";
export const MSG_BAD_CODE_LOCK = "這台電腦代碼錯太多次，先鎖 5 分鐘，請過一下再試";
export const MSG_BAD_CODE_IP_LOCK = "這個網路代碼錯太多次，先鎖 5 分鐘，請過一下再試";
export const MSG_CAP = "這個月的無線上傳額度用完了，請用 USB 上傳";

// 請求是誰送的（IP）：
// - Cloud Run：前端（Google Front End）會在 X-Forwarded-For 的「最後面」加上它看到的連線來源；送的人自己寫的
//   X-Forwarded-For 會留在前面（2026-12 社群實測：不送 → "來源"；送 "1.2.3.4" → "1.2.3.4, 來源"）。
//   所以只信最後一個：取第一個的話，誰都能每次換一個假位址繞過限制。Google 沒有文件保證直連 run.app／網域對應時的格式；
//   如果哪天前面多了一層負載平衡器（它會再加一個自己的位址在最後），這裡要改成倒數第二個。
// - Cloudflare Worker：CF-Connecting-IP 是 Cloudflare 自己設的（送的人改不了）。node 版不轉這個標頭（server.js 的 PASS_HEADERS），
//   所以在 Cloud Run 上偽造它沒有用。
// 都沒有：空字串，全部算同一組（限制照樣有）
export function clientIp(request) {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (!xff) return "";
  const parts = xff.split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

// 編譯站編號（2026-12-09）：編譯站第一次啟動時產生、存在自己的 local/station_id.txt，帶代碼來問時放在這個標頭。
// 只拿來分開數「哪一台代碼錯幾次」，不是身分證明（對方可以亂填）。格式不合（16–64 個英數字、底線、減號以外）當成沒帶
export const STATION_HEADER = "x-babit-station";
export function stationOf(request) {
  const v = request.headers.get(STATION_HEADER);
  return v && /^[A-Za-z0-9_-]{16,64}$/.test(v) ? v : "";
}
// 計數表（代碼錯的時間、鎖到什麼時候）每一張最多幾筆：編號可以亂換、IP 也可能很多，不能讓人灌爆記憶體。
// 滿了先清過期的，還是滿就丟最舊的那一筆（被丟掉的那一台等於重新數，不影響別人）
export const GUARD_MAX_KEYS = 20_000;

// 台灣時間的年月，例如 "2026-12"
const twMonth = (t) => new Date(t + 8 * 3600_000).toISOString().slice(0, 7);

// 把關的狀態全部放在記憶體：機器被回收（Cloud Run 沒人用縮到 0 台、重新部署）就歸零——
// 同一個 IP 的計數歸零沒關係；每月用量歸零代表這個上限是「這一台機器這次開著的期間」數的，偏低估，只擋得住短時間內的暴量
export class Guard {
  constructor(limits = LIMITS, now = () => Date.now()) {
    this.L = limits;
    this.now = now;
    this.pairs = new Map();     // IP → Map(配對碼 → 最後一次放成功的時間)
    this.bad = new Map();         // 一台（IP＋編號；沒帶編號就是 IP）→ [代碼錯的時間…]
    this.badIp = new Map();       // IP → [代碼錯的時間…]（不分編號）
    this.lockedUntil = new Map(); // 一台 → 鎖到什麼時候
    this.ipLockedUntil = new Map(); // IP → 鎖到什麼時候
    this.month = "";
    this.u = { requests: 0, egressBytes: 0, firmwares: 0 };
    this.ticks = 0;
    this.fullSweptAt = -Infinity;
  }
  rollMonth() {
    const m = twMonth(this.now());
    if (m !== this.month) { this.month = m; this.u = { requests: 0, egressBytes: 0, firmwares: 0 }; }
  }
  usage() { this.rollMonth(); return Object.assign({ month: this.month }, this.u); }
  overCap() {
    this.rollMonth();
    return this.u.requests > this.L.capRequests || this.u.egressBytes > this.L.capEgressBytes || this.u.firmwares >= this.L.capFirmwares;
  }
  countRequest() {
    this.rollMonth();
    this.u.requests++;
    if (++this.ticks % 1000 === 0) this.sweep();
  }
  countEgress(n) { this.rollMonth(); this.u.egressBytes += n; }
  // 太久沒動的 IP 清掉，記憶體才不會一直長
  sweep() {
    const t = this.now(), w = this.L.ipWindowMs;
    for (const [ip, m] of this.pairs) { for (const [p, at] of m) if (t - at >= w) m.delete(p); if (!m.size) this.pairs.delete(ip); }
    for (const m of [this.bad, this.badIp]) for (const [k, a] of m) { const x = a.filter((at) => t - at < w); if (x.length) m.set(k, x); else m.delete(k); }
    for (const m of [this.lockedUntil, this.ipLockedUntil]) for (const [k, until] of m) if (t >= until) m.delete(k);
  }
  // 計數表裡總共幾筆（測試看記憶體有沒有被灌爆）
  size() { return this.bad.size + this.badIp.size + this.lockedUntil.size + this.ipLockedUntil.size; }
  // 放進計數表：先刪再放（最近動過的排到最後面）；滿了先清過期的，還是滿就丟最舊的
  keep(m, k, v) {
    m.delete(k);
    if (m.size >= GUARD_MAX_KEYS) {
      // 整張掃一遍很花時間：被灌的時候每一筆都掃會拖垮機器，所以一秒最多掃一次
      const t = this.now();
      if (!(t - this.fullSweptAt < 1000)) { this.fullSweptAt = t; this.sweep(); }
      while (m.size >= GUARD_MAX_KEYS) m.delete(m.keys().next().value);
    }
    m.set(k, v);
  }
  // 這一台（IP＋編號）被鎖住了嗎：整個 IP 鎖住回 MSG_BAD_CODE_IP_LOCK、這一台鎖住回 MSG_BAD_CODE_LOCK、沒鎖回空字串
  lockedReason(ip, station = "") {
    const t = this.now();
    const until = (m, k) => { const u = m.get(k); if (u === undefined) return false; if (t < u) return true; m.delete(k); return false; };
    if (until(this.ipLockedUntil, ip)) return MSG_BAD_CODE_IP_LOCK;
    if (until(this.lockedUntil, deviceKey(ip, station))) return MSG_BAD_CODE_LOCK;
    return "";
  }
  badCode(ip, station = "") {
    const t = this.now(), w = this.L.ipWindowMs;
    const count = (m, k, max, locks) => {
      const a = (m.get(k) || []).filter((x) => t - x < w);
      a.push(t);
      if (a.length >= max) { m.delete(k); this.keep(locks, k, t + this.L.badCodeLockMs); }
      else this.keep(m, k, a);
    };
    count(this.bad, deviceKey(ip, station), this.L.badCodeMax, this.lockedUntil);
    count(this.badIp, ip, this.L.badCodeIpMax, this.ipLockedUntil);
  }
  // 這個 IP 能不能放到這個配對碼：放過的號碼不重算，新的號碼要 10 分鐘內的號碼數還沒滿
  pairAllowed(ip, pair) {
    const m = this.pairs.get(ip);
    if (!m) return true;
    const t = this.now();
    for (const [p, at] of m) if (t - at >= this.L.ipWindowMs) m.delete(p);
    return m.has(pair) || m.size < this.L.ipMaxPairs;
  }
  putOk(ip, pair) {
    let m = this.pairs.get(ip);
    if (!m) this.pairs.set(ip, (m = new Map()));
    m.delete(pair);
    m.set(pair, this.now());
    this.u.firmwares++;
  }
}

// 一台的鍵：IP＋編號（編號裡不會有換行，跟「只有 IP」的鍵分得開）
const deviceKey = (ip, station) => (station ? ip + "\n" + station : ip);

// 回應大約多少位元組（算流出的流量）：韌體有 Content-Length；JSON 的回應很短，抓個數；再加標頭約 300
const egressOf = (res) => (Number(res.headers.get("content-length")) || 200) + 300;

async function route(request, env, g) {
  const p = new URL(request.url).pathname;
  if (p === "/") return new Response("babit ota locker\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const m = p.match(/^\/ota\/([^/]*)\/([^/]+)$/);
  if (!m) return fail(404, "沒有這個路徑");
  if (!/^\d{4}$/.test(m[1])) return fail(400, "配對碼要是 4 位數字");
  const allow = METHODS[m[2]];
  if (!allow) return fail(404, "沒有這個路徑");
  if (!allow.includes(request.method)) return fail(405, "方法不對");
  const pair = m[1], action = m[2], isPut = action === "bin" && request.method === "PUT";
  const needsCode = isPut || action === "status";
  const ip = g ? clientIp(request) : "", station = g ? stationOf(request) : "";
  if (g) {
    // 擋下來的 PUT 也把送來的內容收完才回（理由見 readLimited）
    if (g.overCap()) {
      if (isPut) { await drain(request); return fail(503, MSG_CAP); }
      if (action === "bin") return fail(503, MSG_CAP);
      if (action === "meta") return json({ ready: false, error: MSG_CAP });
    }
    const lock = needsCode ? g.lockedReason(ip, station) : "";
    if (lock) { if (isPut) await drain(request); return fail(429, lock); }
    if (isPut && !g.pairAllowed(ip, pair)) { await drain(request); return fail(429, MSG_TOO_MANY_PAIRS); }
  }
  const res = await env.LOCKER.get(env.LOCKER.idFromName(pair)).fetch(request);
  if (g) {
    if (needsCode && res.status === 401) g.badCode(ip, station);
    if (isPut && res.status === 200) g.putOk(ip, pair);
  }
  return res;
}

export const handler = {
  async fetch(request, env) {
    const g = env.GUARD || null;
    if (g) g.countRequest();
    const res = await route(request, env, g);
    if (g) g.countEgress(egressOf(res));
    return res;
  },
};
