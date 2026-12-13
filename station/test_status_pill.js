// 工具頁的狀態標籤（純函式）：node station/test_status_pill.js（不用開編譯站、不用瀏覽器）
// 直接從 app.html 抽出標了「狀態標籤的純函式」那一段來跑。規格見 vault「PRD_巴比特線上版改版_歐巴助教與手機版」的「狀態標籤」：
// 動作列右邊的一顆小標籤，同一時間只顯示一種——灰「編譯中…」、藍「可以上傳」、黃「按住燈板按鈕 1 重新插電」（只有無線）、
// 灰＋進度條「上傳中 62%」、綠「上傳完成」（只有這一個用綠色）、紅「編譯失敗」。上傳失敗也用紅色（「上傳失敗」，原因寫在下面）
const fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "app.html"), "utf8");
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const grab = (name) => {
  const m = html.match(new RegExp("\\/\\/ ── " + name + "的純函式（開始）[^\\n]*\\n([\\s\\S]*?)\\/\\/ ── " + name + "的純函式（結束）"));
  return m ? m[1] : null;
};
const pillSrc = grab("狀態標籤"), otaSrc = grab("無線上傳");
if (!pillSrc) { say(false, "app.html 裡找不到「狀態標籤的純函式」那一段"); process.exit(1); }
const { pillView, fwPill } = new Function(pillSrc + "\nreturn { pillView, fwPill };")();

console.log("── 六種狀態（字、顏色）");
const want = [
  ["busy", "編譯中…", "busy"], ["ready", "可以上傳", "ready"], ["wait", "按住燈板按鈕 1 重新插電", "wait"],
  ["done", "上傳完成", "done"], ["fail", "編譯失敗", "fail"],
];
for (const [k, text, cls] of want) {
  const v = pillView(k);
  say(v && v.text === text && v.cls === cls && v.icon, `${k}：「${v && v.text}」（${v && v.cls}，圖示 ${v && v.icon}）`);
}
let v = pillView("up", 61.6);
say(v && v.text === "上傳中 62%" && v.cls === "up" && v.pct === 62, "上傳中：帶百分比、四捨五入（" + (v && v.text) + "）");
v = pillView("up", 140);
say(v && v.pct === 100 && v.text === "上傳中 100%", "百分比超過 100 當成 100");
v = pillView("up");
say(v && v.pct === 0 && v.text === "上傳中 0%", "還沒有百分比：0%");
v = pillView("upfail");
say(v && v.text === "上傳失敗" && v.cls === "fail", "上傳失敗：紅色（" + (v && v.text) + "）");
say(pillView("") === null && pillView("亂寫") === null && pillView(undefined) === null, "沒有狀態：不顯示（回 null）");
say(["busy", "ready", "wait", "up", "fail", "upfail"].every((k) => pillView(k, 5).cls !== "done"), "只有「上傳完成」用綠色");
say(new Set(["busy", "ready", "wait", "up", "done", "fail"].map((k) => pillView(k, 5).icon)).size === 6, "每種狀態有自己的圖示");

console.log("── 韌體背景編譯的結果 → 狀態");
say(fwPill({ ok: true, key: "k" }) === "ready", "編好了：可以上傳");
say(fwPill({ ok: false, log: "error" }) === "fail", "編不過：編譯失敗");
say(fwPill({ ok: false, busy: true }) === "" && fwPill({ ok: false, needCode: true }) === "" && fwPill({ ok: false, superseded: true }) === "",
    "編譯站忙、要課堂代碼、被新的程式取代：不是程式的錯，標籤收起來");

if (otaSrc) {
  console.log("── 無線上傳的進度 → 狀態（otaView 多回一個 pill）");
  const { otaView } = new Function(otaSrc + "\nreturn { otaView };")();
  const st = (ready, state, pct = 0, ago = 0, err = "") => ({ ready, seq: ready ? 3 : 0, board: { state, pct, err, ago } });
  const p = (x) => x && x.pill ? x.pill.k + (x.pill.pct != null ? " " + x.pill.pct : "") : "（沒有）";
  say(p(otaView(null, 1000)) === "wait", "還沒問到：黃色，叫學員去按燈板（" + p(otaView(null, 1000)) + "）");
  say(p(otaView(st(true, "", 0, null), 3000)) === "wait", "剛送出：黃色「按住燈板按鈕 1 重新插電」");
  say(p(otaView(st(true, "waiting", 0, 12), 30000)) === "wait", "燈板很久沒來問：還是黃色");
  say(p(otaView(st(true, "downloading", 42, 0), 30000)) === "up 42", "下載中：上傳中 42%");
  say(p(otaView(st(false, "done", 100, 0), 30000)) === "done", "燈板說換好了：上傳完成");
  say(p(otaView(st(true, "failed", 10, 0, "sha256 不合"), 30000)) === "upfail", "燈板回報失敗：上傳失敗");
  say(p(otaView({ ok: false, error: "代碼不對" }, 3000)) === "upfail", "編譯站、置物櫃回錯誤：上傳失敗");
  say(p(otaView(st(false, "", 0, 50), 30000)) === "upfail", "程式過期：上傳失敗");
} else say(false, "app.html 裡找不到「無線上傳的純函式」那一段");

console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
