// 歐巴助教的開關與每堂課額度（巴特 2026-12-06 定；規格在 vault「PRD_巴比特線上版改版_歐巴助教與手機版」）：
// - 上課時巴特把歐巴助教打開、下課關掉（桌面兩個批次檔 dev/oba_on.bat、oba_off.bat → ssh 到主機 → node switch.js on／off）；
//   編譯站可以一直開著，歐巴助教只有打開的時候能用
// - 忘了關的話打開 10 小時後自動關（蓋住一整天八小時的課）；主機關機再開也算關掉（開機代號不同）
// - 打開到關掉算一堂課：每次打開花費從 0 算起；到每堂課的上限（主機設定檔 BABIT_OBA_BUDGET_USD，沒填就是 15）就不再問 Claude
// 狀態存在一個小 JSON 檔（容器裡的 /data/state.json，掛在 docker 的 volume 上，重新部署、容器重開都還在）：
//   { on, openedAt（毫秒）, boot（打開時主機的開機代號）, spent（這堂課花了多少 US$）, budget（老師改過的每堂課上限，沒改過是 0） }
// 歐巴助教每個請求都重新讀這個檔，所以開關、改上限都不用重開容器。
// 本機控制台（dev/oba-console，巴特 2026-12-10）另外用到同一個資料夾的兩個檔：
//   sessions.jsonl  每次打開、關掉、改上限記一行 { t, ev: on｜off｜budget, s（那一堂課打開的時間）, budget?, spent? }，分出以前各堂課
//   id              這份資料的代號（第一次用到時產生）：主機刪掉重建＝新的代號，本機的備份才分得出新舊
const fs = require("fs"), path = require("path"), crypto = require("crypto");

const AUTO_OFF_MS = 10 * 3600e3;       // 巴特 2026-12-06：10 小時
const DEFAULT_BUDGET = 15;             // 巴特 2026-12-06：先設 US$15
const MIN_BUDGET = 1, MAX_BUDGET = 100; // 本機控制台改上限時只收這個範圍（US$，最多兩位小數）

// 主機這次開機的代號（Linux 每次開機換一個；容器裡讀到的是主機的）。Windows 上測試時讀不到就是空字串
function bootId() {
  try { return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); } catch (_) { return ""; }
}

// 主機設定檔填的每堂課上限（US$）。沒填、看不懂、0 或負的都當作沒填
function budgetOf(v) {
  const s = v == null ? "" : String(v).trim();
  const n = Number(s);
  return s && Number.isFinite(n) && n > 0 ? n : DEFAULT_BUDGET;
}

// 老師在本機控制台填的上限：只收 1～100、最多兩位小數的純數字；其他（含夾帶的符號）一律回 null
function parseBudget(v) {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_BUDGET && n <= MAX_BUDGET ? n : null;
}

// 這堂課用的上限：狀態檔裡老師改過的優先，沒有就用主機設定檔的（OBA_BUDGET_USD），再沒有就 15
const budgetFor = (st, envValue) => (st && st.budget > 0 ? st.budget : budgetOf(envValue));

function read(file) {
  try {
    const st = JSON.parse(fs.readFileSync(file, "utf8"));
    if (st && typeof st === "object") {
      const budget = Number(st.budget);
      return { on: st.on === true, openedAt: Number(st.openedAt) || 0, boot: String(st.boot || ""), spent: Number(st.spent) || 0,
               budget: Number.isFinite(budget) && budget > 0 ? budget : 0 };
    }
  } catch (_) {}
  return { on: false, openedAt: 0, boot: "", spent: 0, budget: 0 };
}

// 先寫到暫存檔再換名字：寫到一半當機也不會留下半個檔
function write(file, st) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(st));
  fs.renameSync(tmp, file);
}

function isOpen(st, now, boot) {
  return Boolean(st && st.on && st.boot === boot && now >= st.openedAt && now - st.openedAt < AUTO_OFF_MS);
}

const overBudget = (st, budget) => st.spent >= budget;

function turnOn(file, now, boot) {
  const st = { on: true, openedAt: now, boot, spent: 0, budget: read(file).budget };   // 老師改過的上限沿用到下一堂
  write(file, st);
  return st;
}

function setBudget(file, usd) {
  const st = read(file);
  st.budget = usd;
  write(file, st);
  return st;
}

const sessionsFile = (stateFile) => path.join(path.dirname(stateFile), "sessions.jsonl");

// 開、關、改上限時記一行（寫不進去不影響開關本身）
function appendSession(stateFile, ev) {
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.appendFileSync(sessionsFile(stateFile), JSON.stringify(Object.assign({ t: Date.now() }, ev)) + "\n");
  } catch (e) { console.error("寫不進 sessions.jsonl：" + e.message); }
}

// 這份資料的代號（跟狀態檔同一個資料夾的 id 檔；沒有就產生一個）
function volumeId(stateFile) {
  const f = path.join(path.dirname(stateFile), "id");
  try { const v = fs.readFileSync(f, "utf8").trim(); if (/^[0-9a-f]{16}$/.test(v)) return v; } catch (_) {}
  const v = crypto.randomBytes(8).toString("hex");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, v);
  return v;
}

// 給本機控制台的狀態（JSON）。why：關著的原因（auto＝開超過 10 小時自動關、reboot＝主機重開過、空字串＝按了關或沒開過）
function snapshot(st, now, boot, envBudget, hasKey) {
  const open = isOpen(st, now, boot);
  const why = open || !st.on ? "" : st.boot !== boot ? "reboot" : now - st.openedAt >= AUTO_OFF_MS ? "auto" : "";
  return { on: open, why, openedAt: st.openedAt, autoOffAt: st.openedAt ? st.openedAt + AUTO_OFF_MS : 0, spent: st.spent,
           budget: budgetFor(st, envBudget), budgetFrom: st.budget > 0 ? "state" : "env", hasKey: Boolean(hasKey), now };
}

function turnOff(file) {
  const before = read(file);
  write(file, Object.assign({}, before, { on: false }));
  return before;
}

// 一次問答花的錢加進這堂課。openedAt 是問的時候那一堂課的打開時間：關掉或重新打開後才回來的回答不算進新的一堂
function addSpent(file, openedAt, usd) {
  if (!(usd > 0)) return;
  const st = read(file);
  if (!st.on || st.openedAt !== openedAt) return;
  st.spent += usd;
  write(file, st);
}

// 台灣時間的「12/08 19:00」
function twTime(ms) {
  const d = new Date(ms + 8 * 3600e3);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// 給老師看的狀態（批次檔把它印在視窗裡）
function describe(st, now, boot, budget) {
  const money = `這堂課花了 US$${st.spent.toFixed(2)}，上限 US$${budget}`;
  if (isOpen(st, now, boot)) {
    return `歐巴助教：開著（${twTime(st.openedAt)} 打開，${twTime(st.openedAt + AUTO_OFF_MS)} 會自動關）\n${money}` +
           (overBudget(st, budget) ? "\n這堂課的額度已經用完了：學員問了會看到「額度用完了」，要再開一堂就重新打開" : "");
  }
  if (st.on && st.boot === boot && now - st.openedAt >= AUTO_OFF_MS) return `歐巴助教：關著（打開超過 10 小時，${twTime(st.openedAt + AUTO_OFF_MS)} 自動關了）\n${money}`;
  if (st.on && st.boot !== boot) return "歐巴助教：關著（主機重新開機過，要用的話再打開一次）";
  return "歐巴助教：關著";
}

module.exports = { AUTO_OFF_MS, DEFAULT_BUDGET, MIN_BUDGET, MAX_BUDGET, bootId, budgetOf, parseBudget, budgetFor, read, write, isOpen, overBudget,
                   turnOn, turnOff, setBudget, addSpent, describe, twTime, sessionsFile, appendSession, volumeId, snapshot };
