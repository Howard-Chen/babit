// 工具頁在中間寬度（720–1400）的版面驗收（puppeteer）：node station/test_ui_midwidth.js
// 巴特 2026-12-10：視窗寬 720–1000 時版面擠在一起；約 1024 時打開代碼或配對碼的輸入框，動作列換行、程式區跟著變矮。
// 自己開一個開發版的編譯站在 8928（不開無線版），跑完自己關。無線上傳、歐巴助教在瀏覽器裡攔下請求假造（/ota/…、/oba/…），
// navigator.serial 換成假的（不碰真的序列埠）。寬度 720、800、900、1000、1024、1100、1280、1366（常見的筆電）、1400（高 800），
// 每個寬度七種狀態：一般、配對碼輸入框打開、代碼輸入框打開、編譯失敗、歐巴助教分頁、「Wi-Fi 設定」視窗打開、除錯模式（還沒接板子）。
// 每一種都檢查：整頁沒有橫向捲動、沒有東西超出畫面或自己那一欄（左邊的東西不跑進預覽區）、按鈕（和輸入框、狀態標籤、作品名稱、
//   燈板預覽）互相不重疊、按鈕和分頁的字不換行、整頁不比視窗高（編譯失敗除外：錯誤訊息本來就會把下面的範例往下推）；
//   一般狀態的程式區至少 170 像素高（巴特：程式區要盡量大）；
//   打開輸入框前後：程式區的位置和高度、動作列裡其他按鈕、狀態那一行、範例區的位置都不變（巴特：「點下去之後位置不要改變」）
// 設 MID_SHOTS＝資料夾：每個寬度、每種狀態截一張圖（檔名 0720-normal.png、0720-pair.png…，給巴特比對改之前／改之後）
const { createRequire } = require("module");
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const PORT = 8928, STATION = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.MID_SHOTS || "";
const WIDTHS = [720, 800, 900, 1000, 1024, 1100, 1280, 1366, 1400], H = 800;
const MIN_CODE = 170;      // 一般狀態的程式區最矮幾像素（1280 寬、高 800 原本是 187）

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = () => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port: PORT, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});

// 在頁面裡量：看得到的按鈕、輸入框、狀態標籤、作品名稱…（範例卡片不算：它們在自己會橫向捲動的範例區裡）。
// Wi-Fi 設定的框開著時只量框裡的東西（框是浮在最上層的，後面被蓋住的不算重疊）
function measure() {
  const dlg = document.getElementById("wifidlg");
  const seen = (el) => {
    if (el.closest("[hidden]")) return false;
    for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === "none" || cs.visibility === "hidden") return false; }
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  };
  const name = (el) => el.id ? "#" + el.id : (el.className ? "." + String(el.className).trim().split(/\s+/).join(".") : el.tagName.toLowerCase()) + "「" + el.textContent.trim().slice(0, 12) + "」";
  const sel = "button, input:not([type=file]), textarea, canvas, #pill, #workname, #dirty, #status, #pairnote, #codenote, #obawork, .ver, h1";
  const all = [...(dlg.open ? dlg : document.body).querySelectorAll(sel)]
    .filter((el) => seen(el) && !el.closest(".cards") && (dlg.open || !el.closest("dialog")));
  const rect = (el) => { const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  // 重疊：兩塊交疊超過 2 像素（選中的分頁故意往下蓋住程式區 2 像素，接成同一塊）
  const overlaps = [];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i], b = all[j];
    if (a.contains(b) || b.contains(a)) continue;
    const p = rect(a), q = rect(b);
    const ox = Math.min(p.r, q.r) - Math.max(p.x, q.x), oy = Math.min(p.b, q.b) - Math.max(p.y, q.y);
    if (ox > 2 && oy > 2) overlaps.push(name(a) + "×" + name(b));
  }
  // 字換行：按鈕（和分頁、狀態標籤）裡的字排成幾行
  const lines = (el) => {
    const rg = document.createRange(); rg.selectNodeContents(el);
    const tops = [];
    for (const r of rg.getClientRects()) { if (r.width < 1 || r.height < 1) continue; if (!tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top); }
    return tops.length;
  };
  const wrapped = all.filter((el) => (el.tagName === "BUTTON" || el.id === "pill") && lines(el) > 1).map(name);
  // 超出：畫面左右；沒有開 Wi-Fi 設定的框時，左欄的東西也不能跑出左欄（跑進右邊的預覽區）、右欄的不能跑出右欄
  const colOf = (el) => dlg.open ? null : el.closest(".left, .right");
  const outside = all.filter((el) => {
    const b = rect(el), c = colOf(el) && colOf(el).getBoundingClientRect();
    return b.x < -1 || b.r > innerWidth + 1 || (c && (b.x < c.left - 1 || b.r > c.right + 1));
  }).map((el) => name(el) + "（" + Math.round(rect(el).x) + "–" + Math.round(rect(el).r) + "）");
  // 位置：有 id 的、看得到的元件（含程式區、範例區）
  const pos = {};
  for (const el of document.querySelectorAll(".left [id], .right [id]")) if (!el.closest("dialog") && seen(el)) { const b = rect(el); pos[el.id] = [Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)]; }
  const code = document.getElementById("code").getBoundingClientRect(), bar = document.getElementById("actions").getBoundingClientRect();
  return { scrollW: document.documentElement.scrollWidth, innerW: innerWidth, scrollH: document.documentElement.scrollHeight, innerH: innerHeight, overlaps, wrapped, outside, pos,
           codeH: Math.round(code.height), barH: Math.round(bar.height), dlgOpen: dlg.open };
}

(async () => {
  if (await alive()) { console.log(`連接埠 ${PORT} 已經有編譯站在用：等它結束再跑`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-mid-"));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "",
      BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp }) });
  const browser = await puppeteer.launch({ headless: true });
  const errors = [];
  const shot = async (page, w, state) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, String(w).padStart(4, "0") + "-" + state + ".png") });
  };
  // 開一頁：ota＝/ota/config 的回應（無線上傳、配對碼、Wi-Fi 設定都出現；askCode＝第一次按先問代碼）；有假的 Web Serial；歐巴助教開著
  const open = async (otaConfig) => {
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: 1400, height: H });
    page.on("dialog", (d) => d.dismiss());
    page.on("pageerror", (e) => errors.push(e.message));
    await page.evaluateOnNewDocument(() => {
      if (!("serial" in navigator)) Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [], requestPort: async () => { throw new Error("測試沒有板子"); } }, configurable: true });
      if (window === window.top) localStorage.removeItem("babit.pair");   // （evaluateOnNewDocument 也會在預覽的沙箱 iframe 裡跑，那裡碰 localStorage 會丟錯：只在工具頁本身做）；          // 還沒輸入過配對碼：那一顆寫「填入燈板配對碼」（最長的樣子）
    });
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      const reply = (obj) => r.respond({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(obj) });
      if (u.pathname === "/ota/config") return reply(otaConfig);
      if (u.pathname === "/ota/code") return reply({ ok: false, error: "測試不存代碼" });
      if (u.pathname === "/ota/send") return reply({ ok: false, error: "測試不送" });
      if (u.pathname === "/oba/status") return reply({ ok: true, enabled: true });
      if (u.pathname === "/oba/chat") return reply({ ok: false, error: "測試不問" });
      r.continue();
    });
    await page.goto(STATION + "/", { waitUntil: "load" });
    await page.waitForFunction(() => window.__bp && window.__bp.mod && /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 });
    await page.waitForFunction(() => !document.getElementById("ota").hidden && !document.getElementById("wifi").hidden, { timeout: 10000 }).catch(() => {});
    // 等韌體編好（狀態標籤「可以上傳」），每張截圖的標籤才一樣
    await page.waitForFunction(() => /可以上傳/.test(document.getElementById("pill").textContent), { timeout: 240000 }).catch(() => {});
    return page;
  };
  const resize = async (page, w) => { await page.setViewport({ width: w, height: H }); await page.evaluate(() => window.scrollTo(0, 0)); await sleep(250); };
  // 按一下：用元件自己的 click()（puppeteer 的 click 會先把畫面捲過去，位置就對不起來了）
  const press = (page, sel) => page.$eval(sel, (el) => el.click());
  // 一般的檢查：沒有橫向捲動、沒有超出畫面、不重疊、不換行、整頁不比視窗高（tall＝false：不檢查高度）
  const basic = (w, state, m, tall = true) => {
    const tag = `${w} ${state}：`;
    say(m.scrollW <= m.innerW, tag + `沒有橫向捲動（頁面寬 ${m.scrollW}、視窗 ${m.innerW}）`);
    if (tall) say(m.scrollH <= m.innerH + 1, tag + `整頁不比視窗高（頁面高 ${m.scrollH}、視窗 ${m.innerH}）`);
    say(m.outside.length === 0, tag + "沒有東西超出畫面左右" + (m.outside.length ? "（" + m.outside.join("、") + "）" : ""));
    say(m.overlaps.length === 0, tag + "按鈕互相不重疊" + (m.overlaps.length ? "（" + m.overlaps.join("、") + "）" : ""));
    say(m.wrapped.length === 0, tag + "按鈕的字不換行" + (m.wrapped.length ? "（" + m.wrapped.join("、") + "）" : ""));
  };
  // 打開輸入框前後：兩邊都看得到的元件位置、大小都不變（差 1 像素以內）。輸入框所在的那一組（#otabox）本來就會變
  const same = (w, what, a, b) => {
    const moved = Object.keys(a.pos).filter((id) => id !== "otabox" && b.pos[id] && a.pos[id].some((v, i) => Math.abs(v - b.pos[id][i]) > 1))
      .map((id) => `#${id} ${a.pos[id].join(",")}→${b.pos[id].join(",")}`);
    say(moved.length === 0 && a.codeH === b.codeH, `${w} ${what}：程式區高度（${a.codeH}→${b.codeH}）和其他元件的位置不變` + (moved.length ? "（" + moved.join("；") + "）" : ""));
  };

  try {
    for (let i = 0; i < 60 && !(await alive()); i++) await sleep(300);
    if (!(await alive())) { say(false, "編譯站沒有啟動"); return; }
    const A = await open({ enabled: true, twoStage: true });                         // 有無線上傳：配對碼、Wi-Fi 設定
    const B = await open({ enabled: false, twoStage: true, askCode: true });         // 沒有代碼：第一次按「無線上傳」先問代碼
    const codeHs = {};
    for (const w of WIDTHS) {
      console.log(`── ${w}×${H}`);
      await resize(A, w);
      const m0 = await A.evaluate(measure);
      basic(w, "一般", m0);
      codeHs[w] = m0.codeH;
      say(m0.codeH >= MIN_CODE, `${w} 一般：程式區夠高（${m0.codeH} 像素，至少 ${MIN_CODE}）`);
      await shot(A, w, "normal");
      // 配對碼輸入框
      await press(A, "#pair");
      await A.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
      const m1 = await A.evaluate(measure);
      say(await A.$eval("#pairbox", (el) => !el.hidden), `${w} 配對碼輸入框打開了`);
      basic(w, "配對碼輸入框", m1);
      same(w, "打開配對碼輸入框", m0, m1);
      await shot(A, w, "pair");
      await press(A, "#paircancel");
      await sleep(100);
      // 代碼輸入框（另一頁：沒有代碼）
      await resize(B, w);
      const n0 = await B.evaluate(measure);
      await press(B, "#ota");
      await B.waitForFunction(() => !document.getElementById("codebox").hidden, { timeout: 5000 }).catch(() => {});
      const n1 = await B.evaluate(measure);
      say(await B.$eval("#codebox", (el) => !el.hidden), `${w} 代碼輸入框打開了`);
      basic(w, "代碼輸入框", n1);
      same(w, "打開代碼輸入框", n0, n1);
      await shot(B, w, "code");
      await press(B, "#codecancel");
      await sleep(100);
      // 歐巴助教分頁
      await press(A, "#taboba");
      await sleep(150);
      basic(w, "歐巴助教", await A.evaluate(measure));
      await shot(A, w, "oba");
      await press(A, "#tabcode");
      // Wi-Fi 設定的框
      await press(A, "#wifi");
      await sleep(250);
      const mw = await A.evaluate(measure);
      say(mw.dlgOpen, `${w} Wi-Fi 設定的框打開了`);
      basic(w, "Wi-Fi 設定", mw);
      await shot(A, w, "wifi");
      await press(A, "#wificlose");
      await sleep(100);
    }
    // 除錯模式（還沒接板子）：右邊換成燈板預覽（小）、零件清單、文字視窗、旋鈕按鈕。用另一頁做（會換掉編輯區的程式，下面編譯失敗那一段照舊用彩虹）
    await press(B, "#debug");
    await B.waitForFunction(() => !document.getElementById("serialwrap").hidden && /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 }).catch(() => {});
    await sleep(500);
    for (const w of WIDTHS) {
      console.log(`── ${w}×${H} 除錯模式`);
      await resize(B, w);
      const md = await B.evaluate(measure);
      say(!!md.pos.serialout, `${w} 除錯模式：文字視窗在`);
      basic(w, "除錯模式", md);
      await shot(B, w, "debug");
    }
    await press(B, "#debug");
    await sleep(500);
    // 編譯失敗：錯誤訊息在動作列下面展開（程式區照舊讓位給它）
    await A.$eval("#code", (el) => { el.value = el.value.replace("void loop() {", "void loop() {\n  dott(1, 1, RED);"); el.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(A, "#run");
    await A.waitForFunction(() => /編譯失敗/.test(document.getElementById("pill").textContent) && !document.getElementById("logwrap").hidden, { timeout: 120000 }).catch(() => {});
    for (const w of WIDTHS) {
      console.log(`── ${w}×${H} 編譯失敗`);
      await resize(A, w);
      const mf = await A.evaluate(measure);
      say(/編譯失敗/.test(await A.$eval("#pill", (el) => el.textContent)) && !!mf.pos.logwrap, `${w} 編譯失敗：紅色標籤和錯誤訊息都在`);
      basic(w, "編譯失敗", mf, false);
      await shot(A, w, "fail");
    }
    console.log("程式區高度（一般）：" + WIDTHS.map((w) => w + "→" + codeHs[w]).join("、"));
    say(errors.length === 0, "頁面沒有 JavaScript 錯誤" + (errors.length ? "：" + errors.join("；") : ""));
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    await browser.close();
    const exited = station.exitCode !== null ? Promise.resolve() : new Promise((r) => station.once("exit", r));
    station.kill();
    await Promise.race([exited, sleep(5000)]);
    const rm = (f) => { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log("（清不掉 " + f + "：" + e.code + "）"); } };
    rm(path.join(__dirname, "tmp", String(PORT)));
    try { for (const f of fs.readdirSync(path.join(__dirname, "tmp"))) if (f.startsWith(PORT + ".")) rm(path.join(__dirname, "tmp", f)); } catch (_) {}
    rm(tmp);
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
