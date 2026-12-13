// 歐巴助教的開關（巴特 2026-12-06）：上課時打開、下課關掉，編譯站可以一直開著。
// 桌面的 dev/oba_on.bat、oba_off.bat 和本機控制台（dev/oba-console，巴特 2026-12-10）用 ssh 連到雲端主機，在歐巴助教的容器裡跑這支：
//   node switch.js on            打開：這堂課的花費從 0 算，10 小時後自動關
//   node switch.js off           關掉：印出這堂課花了多少
//   node switch.js status        只看現在的狀態
//   node switch.js budget 20     改每堂課的上限（US$1～100，最多兩位小數；存在狀態檔，現在這堂和之後都用它，不用重開容器）
//   node switch.js dump <代號|-> [檔名:位置 …]
//                                給本機控制台下載紀錄：回 JSON { ok, id, status, files: { 檔名: { from, to, text } } }。
//                                檔名是 sessions.jsonl 或 log/YYYY-MM-DD.jsonl；位置＝本機已經下載到第幾個位元組，只給後面新的、完整的行。
//                                代號跟這份資料的不一樣（主機刪掉重建過）就不管位置、從頭給
//   上面前四個指令後面加 --json：改印 JSON（狀態，見 state.js 的 snapshot，另外 msg 是給人看的那段話）
// 狀態寫在 OBA_STATE（容器裡是 /data/state.json），歐巴助教每個請求都重新讀，所以不用重開容器。規則在 state.js
// 看不懂的指令或參數：結束碼 2（本機控制台據此說「主機不收」）
const fs = require("fs"), path = require("path");
const S = require("./state");

const FILE = process.env.OBA_STATE || path.join(__dirname, "data", "state.json");
const ENV_BUDGET = process.env.OBA_BUDGET_USD;
const LOG_DIR = String(process.env.OBA_LOG_DIR || "");
const HAS_KEY = Boolean(process.env.ANTHROPIC_API_KEY);
const LOG_NAME = /^\d{4}-\d{2}-\d{2}\.jsonl$/;

const args = process.argv.slice(2);
const asJson = args[args.length - 1] === "--json";
if (asJson) args.pop();
const [cmd, ...rest] = args;
const now = Date.now(), boot = S.bootId();

const snap = () => S.snapshot(S.read(FILE), Date.now(), boot, ENV_BUDGET, HAS_KEY);
function done(text) {
  console.log(asJson ? JSON.stringify(Object.assign({ ok: true }, snap(), { msg: text })) : text);
}
function fail(text) {
  if (asJson || cmd === "dump") console.log(JSON.stringify({ ok: false, error: text }));
  else console.error(text);
  process.exitCode = 2;
}

function dump(given, pairs) {
  if (given !== "-" && !/^[0-9a-f]{16}$/.test(given || "")) return fail("資料代號看不懂");
  const offsets = {};
  for (const p of pairs) {
    const m = /^(sessions\.jsonl|log\/\d{4}-\d{2}-\d{2}\.jsonl):(\d{1,15})$/.exec(p);
    if (!m) return fail("看不懂的檔名或位置：" + p);
    offsets[m[1]] = Number(m[2]);
  }
  const id = S.volumeId(FILE);
  const useOffsets = given === id;
  const names = [["sessions.jsonl", S.sessionsFile(FILE)]];
  if (LOG_DIR) {
    let list = [];
    try { list = fs.readdirSync(LOG_DIR).filter((f) => LOG_NAME.test(f)).sort(); } catch (_) {}
    for (const f of list) names.push(["log/" + f, path.join(LOG_DIR, f)]);
  }
  const files = {};
  for (const [name, p] of names) {
    let buf;
    try { buf = fs.readFileSync(p); } catch (_) { continue; }
    let from = useOffsets ? offsets[name] || 0 : 0;
    if (from > buf.length) from = 0;
    const to = buf.lastIndexOf(0x0a) + 1;          // 只給完整的行：正在寫的那一行下次再給
    if (to <= from) continue;
    files[name] = { from, to, text: buf.subarray(from, to).toString("utf8") };
  }
  console.log(JSON.stringify({ ok: true, id, status: snap(), files }));
}

if (cmd === "on" && !rest.length) {
  const st = S.turnOn(FILE, now, boot);
  S.appendSession(FILE, { ev: "on", s: st.openedAt, budget: S.budgetFor(st, ENV_BUDGET) });
  done(S.describe(S.read(FILE), now, boot, S.budgetFor(st, ENV_BUDGET)) +
       (HAS_KEY ? "" : "\n注意：主機的設定檔（cloud/.env）沒有填 BABIT_CLAUDE_KEY，打開了學員也用不了"));
} else if (cmd === "off" && !rest.length) {
  const before = S.turnOff(FILE);
  const was = S.isOpen(before, now, boot), budget = S.budgetFor(before, ENV_BUDGET);
  if (was) S.appendSession(FILE, { ev: "off", s: before.openedAt, spent: before.spent });
  done("歐巴助教：關著" + (was ? `（這堂課花了 US$${before.spent.toFixed(2)}，上限 US$${budget}）` : "（本來就沒開）"));
} else if (cmd === "status" && !rest.length) {
  const st = S.read(FILE);
  done(S.describe(st, now, boot, S.budgetFor(st, ENV_BUDGET)));
} else if (cmd === "budget" && rest.length === 1) {
  const usd = S.parseBudget(rest[0]);
  if (usd == null) fail(`每堂課的上限只收 US$${S.MIN_BUDGET}～${S.MAX_BUDGET} 的數字（最多兩位小數）`);
  else {
    const st = S.setBudget(FILE, usd);
    const open = S.isOpen(st, now, boot);
    S.appendSession(FILE, Object.assign({ ev: "budget", budget: usd }, open ? { s: st.openedAt } : {}));
    done(`每堂課的上限改成 US$${usd}\n` + S.describe(st, now, boot, usd));
  }
} else if (cmd === "dump" && !asJson) {
  dump(rest[0], rest.slice(1));
} else {
  fail("用法：node switch.js on｜off｜status｜budget <US$>（後面可加 --json）；node switch.js dump <代號|-> [檔名:位置 …]");
}
