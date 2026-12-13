// 歐巴助教的開關與每堂課額度（cloud/oba/state.js）的單元測試：node cloud/oba/test_state.js
// 規格（巴特 2026-12-06）：上課時打開、下課關掉；忘了關的話打開 10 小時後自動關；
// 打開到關掉算一堂課，每次打開從 0 算起；每堂課上限先設 US$15，可以改（沒填就是 15）
const fs = require("fs"), path = require("path"), os = require("os");
const S = require("./state");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oba-state-"));
const file = path.join(dir, "sub", "state.json");
const H = 3600e3, T0 = Date.UTC(2026, 11, 8, 1, 0, 0);   // 台灣時間 09:00

try {
  console.log("── 每堂課的上限（主機設定檔的欄位，沒填就是 15）");
  say(S.budgetOf(undefined) === 15 && S.budgetOf("") === 15 && S.budgetOf("  ") === 15, "沒填：15");
  say(S.budgetOf("20") === 20 && S.budgetOf("7.5") === 7.5, "填 20、7.5：照填的");
  say(S.budgetOf("abc") === 15 && S.budgetOf("0") === 15 && S.budgetOf("-3") === 15, "看不懂、0、負的：當作沒填（15）");

  console.log("── 沒打開過");
  say(S.read(file).on === false && !S.isOpen(S.read(file), T0, "b1"), "沒有狀態檔：關著");

  console.log("── 打開");
  const st = S.turnOn(file, T0, "b1");
  say(st.on === true && st.openedAt === T0 && st.spent === 0 && st.boot === "b1", "打開：記下打開的時間、這次開機的代號，花費從 0 算");
  say(fs.existsSync(file) && S.read(file).on === true, "狀態寫進檔案（資料夾不在就建）");
  say(S.isOpen(S.read(file), T0 + 9.9 * H, "b1"), "9.9 小時後還開著");
  say(!S.isOpen(S.read(file), T0 + 10 * H, "b1"), "10 小時後自動關（忘了關）");
  say(!S.isOpen(S.read(file), T0 + H, "b2"), "主機重新開機過（開機代號不同）：關著，要重新打開");
  say(!S.isOpen({ on: true, openedAt: T0 + 2 * H, boot: "b1", spent: 0 }, T0, "b1"), "打開的時間在未來（時鐘怪怪的）：當作關著");

  console.log("── 記花費");
  S.addSpent(file, T0, 0.25);
  S.addSpent(file, T0, 0.5);
  say(Math.abs(S.read(file).spent - 0.75) < 1e-9, "每問一次加上去：US$0.75");
  S.addSpent(file, T0 - 1, 9);
  say(Math.abs(S.read(file).spent - 0.75) < 1e-9, "上一堂課（打開時間不同）的回答晚回來：不算進這一堂");
  say(!S.overBudget(S.read(file), 0.75 + 0.01) && S.overBudget(S.read(file), 0.75), "花到上限就算用完（0.75 ≥ 0.75）");

  console.log("── 重新打開：從 0 算");
  S.turnOn(file, T0 + 2 * H, "b1");
  say(S.read(file).spent === 0 && S.read(file).openedAt === T0 + 2 * H, "再打開一次：花費歸 0、重新算 10 小時");

  console.log("── 關掉");
  S.addSpent(file, T0 + 2 * H, 1.2);
  const before = S.turnOff(file);
  say(before.on === true && Math.abs(before.spent - 1.2) < 1e-9, "關掉時回傳關之前的狀態（這堂課花了多少）");
  say(!S.isOpen(S.read(file), T0 + 2 * H, "b1"), "關掉了");
  S.addSpent(file, T0 + 2 * H, 1);
  say(S.read(file).on === false, "關掉後才回來的回答：不會把它打開");

  console.log("── 狀態檔壞掉");
  fs.writeFileSync(file, "{不是 JSON");
  say(S.read(file).on === false, "看不懂：當作關著");

  console.log("── 給老師看的說明（批次檔印出來的）");
  S.turnOn(file, T0, "b1");
  S.addSpent(file, T0, 3.456);
  const on = S.describe(S.read(file), T0 + H, "b1", 15);
  say(/開著/.test(on) && /US\$3\.46/.test(on) && /US\$15/.test(on) && /19:00/.test(on), "開著：花了多少、上限、幾點自動關（台灣時間）（" + on.replace(/\n/g, "｜") + "）");
  const auto = S.describe(S.read(file), T0 + 11 * H, "b1", 15);
  say(/關著/.test(auto) && /自動關/.test(auto), "過了 10 小時：說已經自動關了（" + auto.replace(/\n/g, "｜") + "）");
  S.turnOff(file);
  say(/關著/.test(S.describe(S.read(file), T0, "b1", 15)), "關掉：說關著");

  console.log("── 本機控制台改上限（巴特 2026-12-10：存在狀態檔，不用重開容器）");
  say(S.parseBudget("20") === 20 && S.parseBudget("7.5") === 7.5 && S.parseBudget("1") === 1 && S.parseBudget("100") === 100, "合理的數字：照收（1～100）");
  say(["0", "0.5", "-3", "101", "abc", "", "1e2", "5.555", "20;rm -rf /", " 20", "NaN", null, undefined].every((v) => S.parseBudget(v) === null), "0、太小、太大、不是數字、小數超過兩位、夾帶指令：不收");
  say(S.budgetFor({ budget: 0 }, "") === 15 && S.budgetFor({ budget: 0 }, "8") === 8 && S.budgetFor({ budget: 20 }, "8") === 20, "狀態檔有上限就用它；沒有用主機設定檔的；再沒有 15");
  S.turnOn(file, T0, "b1");
  S.setBudget(file, 20);
  say(S.read(file).budget === 20 && S.read(file).on === true, "改上限：寫進狀態檔，開關不動");
  S.turnOn(file, T0 + H, "b1");
  say(S.read(file).budget === 20, "下一堂課打開：上限沿用");
  S.turnOff(file);
  say(S.read(file).budget === 20, "關掉：上限沿用");

  console.log("── 每次開、關記一行（分出以前各堂課）");
  const sf = S.sessionsFile(file);
  say(sf === path.join(path.dirname(file), "sessions.jsonl"), "跟狀態檔放在同一個資料夾的 sessions.jsonl");
  S.appendSession(file, { ev: "on", s: T0, budget: 15 });
  S.appendSession(file, { ev: "off", s: T0, spent: 1.5 });
  const evs = fs.readFileSync(sf, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  say(evs.length === 2 && evs[0].ev === "on" && evs[1].ev === "off" && evs[1].spent === 1.5 && evs.every((e) => typeof e.t === "number"), "一行一筆，有時間（" + evs.map((e) => e.ev).join("、") + "）");

  console.log("── 這份資料的代號（主機刪掉重建＝新的代號，本機備份才分得出來）");
  const id1 = S.volumeId(file);
  say(/^[0-9a-f]{16}$/.test(id1) && S.volumeId(file) === id1, "第一次產生、之後都一樣（" + id1 + "）");

  console.log("── 給本機控制台的狀態（JSON）");
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  S.turnOn(file, T0, "b1");
  S.addSpent(file, T0, 2);
  let snap = S.snapshot(S.read(file), T0 + H, "b1", "", true);
  say(snap.on === true && snap.openedAt === T0 && snap.autoOffAt === T0 + S.AUTO_OFF_MS && snap.spent === 2 && snap.budget === 15 && snap.budgetFrom === "env" && snap.hasKey === true,
      "開著：打開時間、幾點自動關、花了多少、上限（沒改過＝主機設定檔的）");
  S.setBudget(file, 30);
  snap = S.snapshot(S.read(file), T0 + 11 * H, "b1", "", true);
  say(snap.on === false && snap.why === "auto" && snap.budget === 30 && snap.budgetFrom === "state", "過了 10 小時：關著、原因 auto；上限是改過的 30");
  snap = S.snapshot(S.read(file), T0 + H, "b2", "", false);
  say(snap.on === false && snap.why === "reboot" && snap.hasKey === false, "主機重開過：原因 reboot；沒有金鑰也說出來");
} catch (e) {
  say(false, "測試中斷：" + ((e && e.stack) || e));
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
