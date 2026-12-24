// 歐巴助教的驗收：node cloud/oba/test_oba.js（先在 cloud/oba 跑一次 npm ci；不用金鑰、不花錢）
// 自己開一個假的 Claude API（記下收到的請求、照劇本回答），再開歐巴助教連過去：
//   開關（switch.js on／off、10 小時自動關、主機重開）、每堂課的上限、送給 Claude 的內容（模型、說明書快取、目前的程式、對話、結構化輸出）、
//   回給工具頁的內容、拒答與額度用完的訊息、同一個人一次一個請求、紀錄檔（有開才寫、不存程式）
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os");
const { spawn, spawnSync } = require("child_process");

const OBA_PORT = 8951, OFF_PORT = 8952, FAKE_PORT = 8953, TIGHT_PORT = 8954;
const GUIDE = path.join(__dirname, "..", "..", "AGENTS.md");
const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "oba-log-"));
const STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "oba-state-"));
const STATE = path.join(STATE_DIR, "main.json"), STATE_OFF = path.join(STATE_DIR, "off.json"), STATE_TIGHT = path.join(STATE_DIR, "tight.json");
const CODE16 = '// 彩虹\n#define PANEL 16\n#include "BatoPixel.h"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  show();\n}\n';
const NEW_CODE = '// 煙火\n#define PANEL 16\n#include "BatoPixel.h"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  dot(1, 1, RED);\n  show();\n}\n';

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 假的 Claude API：每個請求照「劇本」的下一項回答 ──
const seen = [];          // 收到的 { headers, body }
const script = [];        // 每一項 { status, body, delay }
const message = (text, extra = {}) => Object.assign({
  id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-6",
  content: [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text }],
  stop_reason: "end_turn", stop_sequence: null, stop_details: null,
  usage: { input_tokens: 6000, output_tokens: 8000, cache_creation_input_tokens: 0, cache_read_input_tokens: 20000 },
}, extra);
const ok = (reply, code) => ({ status: 200, body: message(JSON.stringify({ reply, code })) });
const apiError = (status, type, msg) => ({ status, body: { type: "error", error: { type, message: msg } } });
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) {}
    seen.push({ path: req.url, headers: req.headers, body });
    const step = script.shift() || apiError(500, "api_error", "劇本沒有寫到這一步");
    if (step.delay) await sleep(step.delay);
    res.writeHead(step.status, { "Content-Type": "application/json", "request-id": "req_test" });
    res.end(JSON.stringify(step.body));
  });
});

function start(port, env) {
  return spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: Object.assign({}, process.env, {
      OBA_PORT: String(port), OBA_BIND: "127.0.0.1", OBA_GUIDE: GUIDE, OBA_MAX_RETRIES: "0",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${FAKE_PORT}`, ANTHROPIC_API_KEY: "", OBA_LOG_DIR: "", OBA_BUDGET_USD: "",
    }, env),
    stdio: ["ignore", "pipe", "inherit"],
  });
}
function call(port, method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve) => {
    const data = body == null ? null : (typeof body === "string" ? body : JSON.stringify(body));
    const h = Object.assign({}, headers, data == null ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) });
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 30000 }, (res) => {
      const out = [];
      res.on("data", (c) => out.push(c));
      res.on("end", () => {
        const text = Buffer.concat(out).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, json: null, text: "", error: e.message }));
    if (data != null) r.write(data);
    r.end();
  });
}
const up = async (port) => {
  for (let i = 0; i < 50; i++) { if ((await call(port, "GET", "/status")).status === 200) return true; await sleep(200); }
  return false;
};
// 開關（批次檔在主機上跑的就是這個：docker exec … node switch.js on／off／status）
function flip(cmd, env, more = []) {
  const r = spawnSync(process.execPath, [path.join(__dirname, "switch.js"), cmd].concat(more), {
    env: Object.assign({}, process.env, { ANTHROPIC_API_KEY: "sk-test", OBA_BUDGET_USD: "" }, env), encoding: "utf8" });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
const enabled = async (port) => { const j = (await call(port, "GET", "/status")).json; return Boolean(j && j.enabled); };
const H = (client = "abc123") => ({ "X-Babit-Client": client });
const ask = (body, headers = H()) => call(OBA_PORT, "POST", "/chat", { headers, body });
const BASE = { message: "做一個放煙火", code: CODE16, size: 16 };

(async () => {
  await new Promise((r) => fake.listen(FAKE_PORT, "127.0.0.1", r));
  const oba = start(OBA_PORT, { ANTHROPIC_API_KEY: "sk-test", OBA_LOG_DIR: LOG_DIR, OBA_STATE: STATE });
  const off = start(OFF_PORT, { OBA_STATE: STATE_OFF });
  const tight = start(TIGHT_PORT, { ANTHROPIC_API_KEY: "sk-test", OBA_STATE: STATE_TIGHT, OBA_BUDGET_USD: "0.2" });
  let out = "";
  oba.stdout.on("data", (c) => { out += c; });
  try {
    if (!(await up(OBA_PORT)) || !(await up(OFF_PORT)) || !(await up(TIGHT_PORT))) { say(false, "歐巴助教沒有啟動"); return; }
    const S = { OBA_STATE: STATE };
    const line1 = (t) => t.trim().replace(/\n/g, "｜");

    console.log("── 開關：還沒打開");
    const st = (await call(OBA_PORT, "GET", "/status")).json;
    say(st.enabled === false && !("logging" in st), "有金鑰、還沒打開：/status 說沒開（也不再告訴工具頁有沒有記問答）");
    let r = await ask(BASE);
    say(r.status === 503 && r.json.ok === false && r.json.off === true && /沒有開/.test(r.json.error), "還沒打開就問：503，說歐巴助教沒有開（" + r.json.error + "）");
    say(seen.length === 0, "沒開時的請求沒有送去 Claude");

    console.log("── 開關：打開（批次檔 oba_on.bat 在主機上跑 node switch.js on）");
    let f = flip("on", S);
    say(f.code === 0 && /開著/.test(f.out) && /US\$15\b/.test(f.out) && /自動關/.test(f.out), "switch.js on：印出開著、上限 US$15（沒填）、幾點自動關（" + line1(f.out) + "）");
    say(await enabled(OBA_PORT), "打開後 /status 說有開（不用重開容器）");
    f = flip("on", { OBA_STATE: STATE_OFF, ANTHROPIC_API_KEY: "" });
    say(/BABIT_CLAUDE_KEY/.test(f.out), "沒填金鑰還按打開：提醒主機設定檔沒有填 BABIT_CLAUDE_KEY（" + line1(f.out) + "）");
    say(!(await enabled(OFF_PORT)), "沒設金鑰：打開了 /status 還是說沒開");
    const o2 = await call(OFF_PORT, "POST", "/chat", { headers: H(), body: BASE });
    say(o2.status === 503 && o2.json && o2.json.ok === false && /沒有開/.test(o2.json.error), "沒設金鑰：問問題回 503，說歐巴助教沒有開（" + (o2.json && o2.json.error) + "）");

    console.log("── 問一次：送給 Claude 的內容");
    script.push(ok("做好了：旋鈕調密度，按鈕 1 馬上放一發。", NEW_CODE));
    r = await ask(Object.assign({}, BASE, {
      example: "彩虹流動",
      history: [{ role: "user", text: "先做彩虹" }, { role: "assistant", text: "好了，旋鈕調速度。" }],
    }));
    say(r.status === 200 && r.json.ok === true && r.json.reply.startsWith("做好了") && r.json.code === NEW_CODE, "回給工具頁：一兩句話＋完整的程式");
    say(typeof r.json.usd === "number" && Math.abs(r.json.usd - (6000 * 2 + 8000 * 10 + 20000 * 0.1) / 1e6) < 1e-9, `照用量算這次花多少錢：US$${r.json.usd}`);
    const q = seen[seen.length - 1], b = q.body || {};
    say(q.path.startsWith("/v1/messages") && b.model === "claude-sonnet-5-6", "模型是 claude-sonnet-5-6（" + b.model + "）");
    // SDK 1.x 把金鑰放在 Authorization: Bearer（舊版是 x-api-key），兩種都算
    say(q.headers["x-api-key"] === "sk-test" || q.headers.authorization === "Bearer sk-test", "金鑰放在標頭裡送出（工具頁拿不到）");
    say(b.output_config && b.output_config.effort === "medium" && b.output_config.format && b.output_config.format.type === "json_schema" &&
        JSON.stringify(b.output_config.format.schema.required) === JSON.stringify(["reply", "code"]), "結構化輸出 reply＋code，effort 寫明 medium");
    say(!("thinking" in b) && !("temperature" in b) && !("tool_choice" in b), "沒送 thinking、temperature、tool_choice（Sonnet 5.6 不收）");
    const sys = Array.isArray(b.system) ? b.system : [];
    const guide = fs.readFileSync(GUIDE, "utf8");
    say(sys.length === 2 && /歐巴助教/.test(sys[0].text) && sys[1].text.includes(guide.slice(0, 200)) && sys[1].cache_control && sys[1].cache_control.type === "ephemeral",
        "系統提示：歐巴的規則在前，給 AI 的說明（AGENTS.md）在後並開快取");
    say(/server-side-fallback-2026-07-01/.test(q.headers["anthropic-beta"] || "") && b.fallbacks === "default", "被拒答時由 API 換別的模型接手（fallbacks: default）");
    const ms = b.messages || [];
    const last = ms[ms.length - 1] || {}, lastText = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
    say(ms.length === 3 && ms[0].role === "user" && ms[0].content === "先做彩虹" && ms[1].role === "assistant" && ms[1].content === "好了，旋鈕調速度。" && last.role === "user",
        "前面的對話照順序帶上（學員的話、歐巴的回覆），最後一則是這次的");
    say(lastText.includes(CODE16.trim().split("\n")[3]) && lastText.includes("16×16") && lastText.includes("彩虹流動") && lastText.includes("做一個放煙火"),
        "最後一則有：燈板尺寸、正在改的範例、編輯區目前的程式、學員這次說的話");

    console.log("── 編譯失敗，帶錯誤訊息回去修");
    script.push(ok("修好了。", NEW_CODE));
    r = await ask(Object.assign({}, BASE, { message: "", fix: "sketch.ino:9:3: error: 'dott' was not declared in this scope" }));
    const fixText = JSON.stringify((seen[seen.length - 1].body.messages || []).slice(-1));
    say(r.json.ok === true && fixText.includes("dott") && /編譯失敗/.test(fixText), "修錯：錯誤訊息送給 Claude、請它照著改");

    console.log("── 只是問問題（沒有改程式）");
    script.push(ok("按鈕 1 在燈板上緣左邊。", ""));
    r = await ask(Object.assign({}, BASE, { message: "按鈕 1 在哪裡？" }));
    say(r.json.ok === true && r.json.code === "", "沒改程式：code 是空的，工具頁就不動編輯區");

    console.log("── 拒答、額度用完、太忙、Claude 連不上");
    script.push({ status: 200, body: message("", { content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: "x" } }) });
    r = await ask(BASE);
    say(r.json.ok === false && /換個說法/.test(r.json.error), "被拒答：請學員換個說法（" + r.json.error + "）");
    script.push(apiError(400, "invalid_request_error", "Your credit balance is too low to access the Anthropic API."));
    r = await ask(BASE);
    say(r.json.ok === false && /老師/.test(r.json.error), "額度用完（400）：請學員找老師（" + r.json.error + "）");
    script.push(apiError(429, "rate_limit_error", "Number of request tokens has exceeded your per-minute rate limit"));
    r = await ask(BASE);
    say(r.json.ok === false && /等.*再/.test(r.json.error), "太多人同時問（429）：等一下再問（" + r.json.error + "）");
    script.push(apiError(529, "overloaded_error", "Overloaded"));
    r = await ask(BASE);
    say(r.json.ok === false && /等.*再/.test(r.json.error), "Claude 太忙（529）：等一下再問（" + r.json.error + "）");
    script.push({ status: 200, body: message("這不是 JSON") });
    r = await ask(BASE);
    say(r.json.ok === false && /再問一次/.test(r.json.error), "回來的不是約定的格式：請學員再問一次（" + r.json.error + "）");
    script.push({ status: 200, body: message(JSON.stringify({ reply: "寫到一半", code: NEW_CODE }), { stop_reason: "schema_enforcement_failed" }) });
    r = await ask(BASE);
    say(r.json.ok === false && !r.json.code && /再問一次/.test(r.json.error), "Claude 說格式沒對上（schema_enforcement_failed）：不用那份程式，請學員再問一次");

    console.log("── 同一個人一次一個請求");
    script.push(Object.assign(ok("第一個。", NEW_CODE), { delay: 1200 }), ok("別人的。", NEW_CODE));
    const first = ask(BASE, H("same"));
    await sleep(300);
    const second = await ask(BASE, H("same"));
    say(second.status === 429 && second.json.ok === false && /還在想/.test(second.json.error), "同一個人上一個還沒回來又問：馬上回「還在想」（" + second.json.error + "）");
    const other = await ask(BASE, H("other"));
    say(other.json.ok === true && other.json.reply === "別人的。", "別人照常可以問");
    say((await first).json.ok === true, "第一個照常回來");

    console.log("── 不收的內容");
    r = await ask({ message: "", code: CODE16, size: 16 });
    say(r.status === 400 && r.json.ok === false, "沒有話也沒有錯誤訊息：400");
    r = await ask(Object.assign({}, BASE, { size: 12 }));
    say(r.status === 400, "燈板尺寸不是 8 或 16：400");
    r = await ask(Object.assign({}, BASE, { message: "很".repeat(3000) }));
    say(r.status === 400 && /太長/.test(r.json.error), "一次說太多字：400（" + r.json.error + "）");
    r = await call(OBA_PORT, "POST", "/chat", { headers: H(), body: "{不是 JSON" });
    say(r.status === 400, "送來的不是 JSON：400");

    console.log("── 紀錄檔（有設 OBA_LOG_DIR 才寫）");
    const files = fs.readdirSync(LOG_DIR);
    const lines = files.length ? fs.readFileSync(path.join(LOG_DIR, files[0]), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    const one = lines.find((l) => l.message === "做一個放煙火" && l.ok);
    say(files.length === 1 && /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(files[0]), "一天一個檔（" + files.join("、") + "）");
    say(one && one.reply && one.example === "彩虹流動" && one.client && typeof one.usd === "number" && !JSON.stringify(lines).includes("#include"),
        "每問一次一行：學員的話、回覆、範例、匿名代號、花費；不存程式");
    say(one && one.s === JSON.parse(fs.readFileSync(STATE, "utf8")).openedAt, "每一行記著是哪一堂課（s＝這堂課打開的時間），本機控制台用來分堂");
    say(/歐巴 abc123 ok/.test(out) && /US\$0\.\d+/.test(out), "主機的紀錄（docker logs）看得到每一次花多少錢");

    console.log("── 這堂課花了多少（記在狀態檔，switch.js status 看得到）");
    const spent = JSON.parse(fs.readFileSync(STATE, "utf8")).spent;
    say(spent > 0.5, `前面每一次的花費都加進這堂課：US$${spent.toFixed(4)}`);
    f = flip("status", S);
    say(f.code === 0 && /開著/.test(f.out) && f.out.includes("US$" + spent.toFixed(2)), "switch.js status：開著、花了多少（" + line1(f.out) + "）");

    console.log("── 每堂課的上限（這台設 OBA_BUDGET_USD=0.2；假的 Claude 每次算 US$0.094）");
    f = flip("on", { OBA_STATE: STATE_TIGHT, OBA_BUDGET_USD: "0.2" });
    say(/US\$0\.2\b/.test(f.out), "打開時印出上限 US$0.2（" + line1(f.out) + "）");
    const tAsk = () => call(TIGHT_PORT, "POST", "/chat", { headers: H("t1"), body: BASE });
    let okCount = 0;
    for (let i = 0; i < 3; i++) { script.push(ok("好。", NEW_CODE)); if ((await tAsk()).json.ok) okCount++; }
    say(okCount === 3, "還沒到上限（0.094、0.188 都小於 0.2）：照常回答，第三次花完超過上限");
    const n0 = seen.length;
    r = await tAsk();
    say(r.status === 200 && r.json.ok === false && r.json.budget === true && /這堂課/.test(r.json.error) && /額度用完/.test(r.json.error), "到上限：回一句「這堂課的額度用完了」（" + r.json.error + "）");
    say(seen.length === n0, "到上限之後的請求不送去 Claude");
    say(await enabled(TIGHT_PORT), "額度用完時 /status 照樣說有開（分頁還在，問了才說用完）");
    flip("on", { OBA_STATE: STATE_TIGHT, OBA_BUDGET_USD: "0.2" });
    script.push(ok("新的一堂。", NEW_CODE));
    r = await tAsk();
    say(r.json.ok === true && r.json.reply === "新的一堂。", "再打開一次（下一堂課）：花費從 0 算，又可以問");

    console.log("── 改上限（本機控制台跑 switch.js budget）：存在狀態檔，不用重開容器");
    const T = { OBA_STATE: STATE_TIGHT, OBA_BUDGET_USD: "0.2" };
    for (const bad of ["abc", "0", "1000", "5;reboot"]) {
      f = flip("budget", T, [bad]);
      say(f.code === 2 && /上限/.test(f.out), `budget ${bad}：不收，結束碼 2（${line1(f.out)}）`);
    }
    say(!("budget" in JSON.parse(fs.readFileSync(STATE_TIGHT, "utf8"))) || !JSON.parse(fs.readFileSync(STATE_TIGHT, "utf8")).budget, "不收的上限沒有寫進狀態檔");
    for (let i = 0; i < 2; i++) { script.push(ok("好。", NEW_CODE)); await tAsk(); }
    r = await tAsk();
    say(r.json.budget === true, "這一堂又花到主機設定檔的上限 0.2：額度用完");
    f = flip("budget", T, ["1", "--json"]);
    let j = null;
    try { j = JSON.parse(f.out); } catch (_) {}
    say(f.code === 0 && j && j.budget === 1 && j.budgetFrom === "state" && j.on === true, "budget 1 --json：回 JSON，上限 1、來自狀態檔（" + line1(f.out).slice(0, 160) + "）");
    script.push(ok("加碼了。", NEW_CODE));
    r = await tAsk();
    say(r.json.ok === true && r.json.reply === "加碼了。", "歐巴助教下一個請求就用新的上限（沒重開容器）");
    f = flip("status", T, ["--json"]);
    try { j = JSON.parse(f.out); } catch (_) { j = null; }
    say(j && j.on === true && j.budget === 1 && j.spent > 0.3 && typeof j.autoOffAt === "number", "status --json：開著、花了多少、上限、幾點自動關");
    f = flip("on", T, ["--json"]);
    try { j = JSON.parse(f.out); } catch (_) { j = null; }
    say(j && j.on === true && j.spent === 0 && j.budget === 1, "再打開一堂：上限沿用 1、花費從 0 算");

    console.log("── 開、關各記一行（sessions.jsonl，跟狀態檔同一個資料夾）");
    const evs = fs.readFileSync(path.join(STATE_DIR, "sessions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const tightOpen = JSON.parse(fs.readFileSync(STATE_TIGHT, "utf8")).openedAt;
    say(evs.some((e) => e.ev === "on" && e.s === tightOpen && e.budget === 1), "打開：記下這堂課的代號（打開的時間）和上限");
    say(evs.some((e) => e.ev === "budget" && e.budget === 1), "改上限：也記一行");
    f = flip("off", T, ["--json"]);
    const evs2 = fs.readFileSync(path.join(STATE_DIR, "sessions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const offEv = evs2.find((e) => e.ev === "off" && e.s === tightOpen);
    say(offEv && typeof offEv.spent === "number" && typeof offEv.t === "number", "關掉：記下關的時間、這堂課花了多少");

    console.log("── 下載紀錄（本機控制台跑 switch.js dump）");
    const D = { OBA_STATE: STATE, OBA_LOG_DIR: LOG_DIR };
    f = flip("dump", D, ["-"]);
    try { j = JSON.parse(f.out); } catch (_) { j = null; }
    const day = fs.readdirSync(LOG_DIR)[0], logName = "log/" + day, hostLog = fs.readFileSync(path.join(LOG_DIR, day), "utf8");
    say(j && /^[0-9a-f]{16}$/.test(j.id) && j.status && typeof j.status.on === "boolean", "回這份資料的代號和現在的狀態");
    say(j && j.files[logName] && j.files[logName].from === 0 && j.files[logName].text === hostLog && j.files["sessions.jsonl"] && j.files["sessions.jsonl"].text.length > 0,
        "沒給位置：每個紀錄檔從頭給（" + (j ? Object.keys(j.files).join("、") : "") + "）");
    const size = Buffer.byteLength(hostLog);
    f = flip("dump", D, [j.id, logName + ":" + size]);
    let j2 = null;
    try { j2 = JSON.parse(f.out); } catch (_) {}
    say(j2 && !j2.files[logName], "給了已經下載到的位置：那個檔沒有新的就不給");
    f = flip("dump", D, ["0123456789abcdef", logName + ":" + size]);
    try { j2 = JSON.parse(f.out); } catch (_) { j2 = null; }
    say(j2 && j2.files[logName] && j2.files[logName].from === 0, "代號對不上（主機重建過）：位置不算數，從頭給");
    for (const badArg of ["../state.json:0", "log/../../etc/passwd:0", "log/2026-12-10.jsonl:-1", "log/2026-12-10.jsonl:abc"]) {
      f = flip("dump", D, [j.id, badArg]);
      say(f.code === 2, `dump ${badArg}：不收，結束碼 2`);
    }

    console.log("── 忘了關：打開 10 小時後自動關；主機重新開機也算關");
    const raw = JSON.parse(fs.readFileSync(STATE, "utf8"));
    fs.writeFileSync(STATE, JSON.stringify(Object.assign({}, raw, { openedAt: Date.now() - 10 * 3600e3 - 60e3 })));
    r = await ask(BASE);
    say(!(await enabled(OBA_PORT)) && r.status === 503 && r.json.off === true, "打開超過 10 小時：/status 說沒開，問了回沒有開");
    say(/自動關/.test(flip("status", S).out), "switch.js status 說已經自動關了");
    fs.writeFileSync(STATE, JSON.stringify(Object.assign({}, raw, { openedAt: Date.now() - 9.9 * 3600e3 })));
    say(await enabled(OBA_PORT), "9.9 小時：還開著");
    fs.writeFileSync(STATE, JSON.stringify(Object.assign({}, raw, { openedAt: Date.now(), boot: "上一次開機" })));
    say(!(await enabled(OBA_PORT)), "主機重新開機過（打開時記下的開機代號不同）：關著");

    console.log("── 關掉（批次檔 oba_off.bat 在主機上跑 node switch.js off）");
    flip("on", S);
    f = flip("off", S);
    say(f.code === 0 && /關著/.test(f.out) && /花了/.test(f.out), "switch.js off：說關了、這堂課花了多少（" + line1(f.out) + "）");
    say(!(await enabled(OBA_PORT)), "關掉後 /status 說沒開");
    say(flip("亂打", S).code !== 0, "switch.js 看不懂的指令：結束碼不是 0");
  } catch (e) {
    say(false, "測試中斷：" + ((e && e.stack) || e));
  } finally {
    oba.kill(); off.kill(); tight.kill(); fake.close();
    fs.rmSync(LOG_DIR, { recursive: true, force: true });
    fs.rmSync(STATE_DIR, { recursive: true, force: true });
  }
  console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
