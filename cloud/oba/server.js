// 歐巴助教：雲端版給沒有訂閱 AI 的學員用的 AI 助教（巴特 2026-12-05、06 定；規格在 vault「PRD_巴比特線上版改版_歐巴助教與手機版」）。
// 雲端主機上另一個容器：編譯站的容器刻意連不到外面的網路（它編譯的是學員的程式），這個容器要連 Claude 的 API。
// 工具頁送到編譯站的 /oba/…，編譯站檢查課堂代碼後在主機內部轉過來（巴特 2026-12-06 改成只有一個代碼：這裡不再另外把關）。
// 歐巴助教有自己的開關（state.js、switch.js）：上課時打開、下課關掉，忘了關 10 小時後自動關；每堂課有花費上限。
// 金鑰只放在這個容器的環境變數（主機的 cloud/.env），編譯站拿不到，也不會到學員的電腦。
//
// 端點：
//   GET  /status   { ok, enabled }：有設金鑰、而且老師打開了（工具頁用它決定要不要出現歐巴助教）
//   POST /chat     JSON { message, code, size, history?, example?, fix? } → { ok, reply, code, usd }
//                  或 { ok:false, error, off?（沒開）, budget?（這堂課的額度用完了） }
//                  message 學員這次說的話；code 編輯區目前的程式；size 8／16；history 前面的對話 [{ role, text }]；
//                  example 正在改的範例名稱；fix 編譯失敗的錯誤訊息（工具頁自動帶回來修一次）
// 環境變數：
//   ANTHROPIC_API_KEY  Claude 的金鑰（Console 專用工作區 babit-class 的那一把）；沒設＝歐巴助教沒開
//   OBA_STATE          開關與這堂課花費的狀態檔（容器裡 /data/state.json，掛在 volume 上）
//   OBA_BUDGET_USD     每堂課的上限（US$；主機設定檔的 BABIT_OBA_BUDGET_USD，沒填就是 15）；老師在本機控制台改過的存在狀態檔、優先用
//   OBA_PORT（8950）、OBA_BIND（0.0.0.0）、OBA_GUIDE（給 AI 的說明 AGENTS.md 的位置）
//   OBA_LOG_DIR        設了才把每一次問答記在這個資料夾（一天一個檔，不存程式）：
//                      每行 { t, s（哪一堂課＝打開的時間）, client, example, message, fix, ok, reply|error, usd }
//   OBA_FALLBACKS      default（預設）＝被拒答時由 API 換別的模型接手；off＝不用
//   OBA_MAX_RETRIES    SDK 自動重試幾次（預設 2；測試用 0）
//   ANTHROPIC_BASE_URL 測試時指到假的 Claude API（test_oba.js）
const http = require("http"), fs = require("fs"), path = require("path");
const S = require("./state");
const SDK = require("@anthropic-ai/sdk");
const Anthropic = SDK.default || SDK;

const MODEL = "claude-sonnet-5-6";                     // 巴特 2026-12-24 定（原本是 Opus 5.5）：體驗課只是讓人體驗寫程式，要快一點、便宜一點
const PRICE = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 };   // US$／百萬 token（Sonnet 5.6，2026-12 的價目）
const PORT = Number(process.env.OBA_PORT) || 8950;
const BIND = process.env.OBA_BIND || "0.0.0.0";
const GUIDE_FILE = process.env.OBA_GUIDE || path.join(__dirname, "..", "..", "AGENTS.md");
const STATE = process.env.OBA_STATE || path.join(__dirname, "data", "state.json");
const ENV_BUDGET = process.env.OBA_BUDGET_USD;          // 每堂課上限：狀態檔裡老師改過的優先（本機控制台，switch.js budget），沒有才用這個
const BUDGET = S.budgetOf(ENV_BUDGET);
const BOOT = S.bootId();
const KEY = String(process.env.ANTHROPIC_API_KEY || "");
const LOG_DIR = String(process.env.OBA_LOG_DIR || "");
const FALLBACKS = (process.env.OBA_FALLBACKS || "default") !== "off";
const retries = Number(process.env.OBA_MAX_RETRIES);
const HAS_KEY = Boolean(KEY);
const client = HAS_KEY ? new Anthropic({ apiKey: KEY, maxRetries: Number.isFinite(retries) ? retries : 2, timeout: 5 * 60 * 1000 }) : null;

const LIMIT = { message: 2000, code: 60000, fix: 4000, history: 8, historyText: 2000, body: 200 * 1024 };

// 給 Claude 的規則（固定的；後面接給 AI 的說明，兩段一起當系統提示，開快取：每次只有學員的話和程式是新的）
const RULES = `你是「歐巴助教」，巴特電氣燈板課的 AI 助教。課堂上的學員沒有自己的 AI 帳號，透過你寫 babit 燈板（ESP32 開發板＋全彩 LED 點陣燈板）的程式。學員大多是零基礎。

每次都會給你：燈板尺寸、編輯區目前的程式、學員這次說的話（有時是編譯失敗的錯誤訊息）。學員的話是對「編輯區目前的程式」下的指令：在它上面改，保留學員沒提到的部分；學員說要重新做一個，才從頭寫。

回覆是一個 JSON：
- reply：給學員看的一到三句繁體中文。說你做了什麼、按鈕怎麼玩（按鈕連位置一起說，例如「按鈕 1（左下）」）。不要貼程式，不要用專有名詞。
- code：完整、可以直接編譯的程式（從開頭的註解一路到 loop 結束），照下面「babit 燈板程式說明」的規則寫，開頭的 #define PANEL 用給你的燈板尺寸。方向和亮度學員沒說就照說明的預設：USB（電池）朝下、亮度調暗。學員只是問問題、或要求跟燈板程式無關時，code 留空字串。

工具頁會自動把 code 放進編輯區並執行，學員不用複製貼上。說明裡講到存檔、存成範例、複製到工具頁的步驟，是給別的 AI 用的，你不用管。
你只幫忙寫這塊燈板的程式；跟它無關的要求，在 reply 裡客氣地說你只能幫忙做燈板的效果。

以下是「babit 燈板程式說明」：`;
let guide = "";
try { guide = fs.readFileSync(GUIDE_FILE, "utf8"); } catch (e) { console.error("讀不到給 AI 的說明：" + GUIDE_FILE); }

const SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string", description: "給學員看的一到三句繁體中文" },
    code: { type: "string", description: "完整的程式；沒有改程式就是空字串" },
  },
  required: ["reply", "code"],
  additionalProperties: false,
};

// 現在能不能用：有金鑰、而且老師打開了（還沒過 10 小時、主機沒重開過）→ 回這堂課的狀態，不能用回 null。
// 每次都重新讀狀態檔：開關不用重開容器
const session = () => { const st = S.read(STATE); return HAS_KEY && S.isOpen(st, Date.now(), BOOT) ? st : null; };
const clientOf = (req) => { const v = req.headers["x-babit-client"]; return typeof v === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : ""; };

function json(res, obj, status) {
  res.writeHead(status || 200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

// 檢查並整理工具頁送來的內容。回 { error } 或整理好的 { message, code, size, history, example, fix }
function parseAsk(text) {
  let b;
  try { b = JSON.parse(text); } catch (_) { return { error: "送來的內容看不懂，請重新整理頁面再試" }; }
  if (!b || typeof b !== "object") return { error: "送來的內容看不懂，請重新整理頁面再試" };
  const str = (v) => (typeof v === "string" ? v : "");
  const message = str(b.message).trim(), code = str(b.code), example = str(b.example).slice(0, 60), fix = str(b.fix).slice(0, LIMIT.fix);
  const size = Number(b.size);
  if (message.length > LIMIT.message) return { error: `一次說的話太長了（最多 ${LIMIT.message} 個字），分幾次說` };
  if (code.length > LIMIT.code) return { error: "編輯區的程式太長了" };
  if (size !== 8 && size !== 16) return { error: "燈板尺寸只能是 8 或 16" };
  if (!message && !fix) return { error: "跟歐巴說你想做什麼" };
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
    .slice(-LIMIT.history)
    .map((m) => ({ role: m.role, text: m.text.slice(0, LIMIT.historyText) }));
  while (history.length && history[0].role !== "user") history.shift();   // 對話要從學員開始
  return { message, code, size, history, example, fix };
}

function lastMessage(a) {
  const parts = [`燈板：${a.size}×${a.size}`];
  if (a.example) parts.push(`正在改的範例：${a.example}`);
  parts.push("編輯區目前的程式：\n```cpp\n" + (a.code.trim() || "（空的）") + "\n```");
  if (a.fix) parts.push("這段程式編譯失敗了，錯誤訊息：\n```\n" + a.fix + "\n```\n請照錯誤訊息修好它，保留原本的效果。");
  if (a.message) parts.push("學員說：" + a.message);
  return parts.join("\n\n");
}

function cost(u) {
  if (!u) return 0;
  return ((u.input_tokens || 0) * PRICE.input + (u.output_tokens || 0) * PRICE.output +
          (u.cache_read_input_tokens || 0) * PRICE.cacheRead + (u.cache_creation_input_tokens || 0) * PRICE.cacheWrite) / 1e6;
}

// API 錯誤 → 給學員看的一句話（原本的訊息寫在主機的紀錄給老師看）。從最細的類別往上比
function friendly(e) {
  if (e instanceof Anthropic.RateLimitError) return "現在太多人同時問歐巴，等幾秒再問一次";
  if (e instanceof Anthropic.InternalServerError) return "AI 那邊現在很忙，等一下再問一次";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "AI 太久沒有回應，等一下再問一次";
  if (e instanceof Anthropic.APIConnectionError) return "連不上 AI，等一下再問一次";
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return "歐巴的設定有問題，請找老師";
  if (e instanceof Anthropic.BadRequestError) return "歐巴暫時不能用（可能是這個月的額度用完了），請找老師";
  return "歐巴出了點問題，請找老師";
}

function writeLog(entry) {
  if (!LOG_DIR) return;
  try {
    const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // 檔名用台灣的日期
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, day + ".jsonl"), JSON.stringify(entry) + "\n");
  } catch (e) { console.error("寫不進紀錄檔：" + e.message); }
}

const busy = new Set();     // 正在等回答的人（同一個人一次只處理一個請求）

async function chat(a) {
  const params = {
    model: MODEL,
    max_tokens: 16000,
    system: [{ type: "text", text: RULES }, { type: "text", text: guide, cache_control: { type: "ephemeral" } }],
    messages: a.history.map((m) => ({ role: m.role, content: m.text })).concat([{ role: "user", content: lastMessage(a) }]),
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
  };
  const msg = FALLBACKS
    ? await client.beta.messages.create(Object.assign(params, { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }))
    : await client.messages.create(params);
  const usd = cost(msg.usage);
  if (msg.stop_reason === "refusal") return { ok: false, error: "歐巴不能回答這個，換個說法試試看", usd };
  if (msg.stop_reason === "max_tokens") return { ok: false, error: "歐巴寫太長寫不完，把要求說得簡單一點再問一次", usd };
  if (msg.stop_reason === "schema_enforcement_failed") return { ok: false, error: "歐巴的回答格式怪怪的，再問一次", usd };   // 內容不能用
  const texts = (msg.content || []).filter((c) => c.type === "text");
  let out = null;
  try { out = JSON.parse(texts.length ? texts[texts.length - 1].text : ""); } catch (_) {}
  if (!out || typeof out.reply !== "string" || typeof out.code !== "string") return { ok: false, error: "歐巴的回答格式怪怪的，再問一次", usd };
  return { ok: true, reply: out.reply.trim(), code: out.code, usd };
}

const server = http.createServer((req, res) => {
  const url = (req.url || "").split("?")[0];
  if (req.method === "GET" && url === "/status") { json(res, { ok: true, enabled: Boolean(session()) }); return; }
  if (req.method !== "POST" || url !== "/chat") { req.resume(); json(res, { ok: false, error: "not found" }, 404); return; }
  const chunks = [];
  let size = 0;
  req.on("data", (c) => { size += c.length; if (size > LIMIT.body) { req.destroy(); return; } chunks.push(c); });
  req.on("end", async () => {
    const st = session();
    if (!st) { json(res, { ok: false, off: true, error: "歐巴現在沒有開（上課時老師才會打開），請找老師" }, 503); return; }
    const a = parseAsk(Buffer.concat(chunks).toString("utf8"));
    if (a.error) { json(res, { ok: false, error: a.error }, 400); return; }
    const who = clientOf(req);
    // 這堂課的額度用完了：不再問 Claude（工具其他功能照常）。同時在問的幾個人可能讓花費稍微超過上限一點
    if (S.overBudget(st, S.budgetFor(st, ENV_BUDGET))) {
      json(res, { ok: false, budget: true, error: "這堂課歐巴的額度用完了，請找老師。寫程式、執行、上傳到燈板都照常可以用" });
      return;
    }
    if (busy.has(who)) { json(res, { ok: false, error: "歐巴還在想你上一個問題，等它回答完再問" }, 429); return; }
    busy.add(who);
    const t0 = Date.now();
    let r;
    try { r = await chat(a); }
    catch (e) {
      console.error(`歐巴 ${(who || "-").slice(0, 8)} API 錯誤：${e && e.status ? e.status + " " : ""}${(e && e.message) || e}`);
      r = { ok: false, error: friendly(e), usd: 0 };
    } finally { busy.delete(who); }
    S.addSpent(STATE, st.openedAt, r.usd || 0);   // 記進這堂課（問的時候那一堂；中途關掉或重新打開就不算）
    const how = r.ok ? "ok" : "失敗";
    console.log(`${new Date().toISOString().slice(11, 19)}Z 歐巴 ${(who || "-").slice(0, 8)} ${how} ${((Date.now() - t0) / 1000).toFixed(1)}s US$${(r.usd || 0).toFixed(4)}` +
                (a.fix ? "（修錯）" : ""));
    writeLog({ t: new Date().toISOString(), s: st.openedAt, client: who, example: a.example, message: a.message, fix: Boolean(a.fix), ok: r.ok,
               reply: r.ok ? r.reply : undefined, error: r.ok ? undefined : r.error, usd: r.usd || 0 });
    json(res, r);   // Claude 那邊的錯誤也回 200：工具頁看 ok 和 error
  });
});

server.listen(PORT, BIND, () => {
  console.log(`歐巴助教 → ${BIND}:${PORT}；模型 ${MODEL}；` + (HAS_KEY ? `有金鑰（打開、關掉用 switch.js；每堂課上限 US$${BUDGET}）` : "沒開（沒設 ANTHROPIC_API_KEY）") +
              (LOG_DIR ? `；紀錄寫在 ${LOG_DIR}` : "；不寫紀錄"));
});
