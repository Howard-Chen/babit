// 工具頁改版（2026-12-08）的版面與操作驗收（puppeteer）：node station/test_ui_revamp.js
// 規格：vault「PRD_巴比特線上版改版_歐巴助教與手機版」的「介面與互動」「手機版」；模擬圖在 docs/mockups/online-revamp-20261206/（v4）。
// 自己開一個開發版的編譯站在 8926（不開無線版），跑完自己關。雲端版、無線上傳、歐巴助教都在瀏覽器裡攔下請求假造
// （/version、/ota/…、/oba/…），不用置物櫃、不用金鑰。檢查：
//   電腦版：標題、分頁列（作品名稱、「改過」、存檔鈕兩種叫法）、程式分頁底部兩顆、動作列順序、狀態標籤（六種、只顯示一種、
//          窄視窗換到下一行）、範例區（空白作品、自己的範例可以刪、匯入 zip 與除錯模式的位置）、麥克風與測試音在預覽區、拿掉的按鈕
//   手機版（390×844）：兩頁（範例列表 → 編輯頁）、編輯頁的順序、沒有 Web Serial 就沒有 USB 上傳與除錯模式、配對碼只問一次、
//          歐巴助教的對話跟著作品（正在改、換作品重新開始、重新開始對話）、歐巴改完捲回預覽、傾斜鍵
const { createRequire } = require("module");
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const PORT = 8926, STATION = `http://127.0.0.1:${PORT}`;
const MINE = "改版測試_我的";
const mineFile = path.join(__dirname, "..", "examples", "16x16", "我的範例", MINE + ".ino");
const SHOTS = process.env.REVAMP_SHOTS || "";      // 有設：每個畫面截一張圖存到這個資料夾（核對版面用）

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = () => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port: PORT, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});
const prog = (title, body) => `// ${title}\n#define PANEL 16\n#include "BatoPixel.h"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n${body}\n  show();\n}\n`;
const OBA_CODE = prog("歐巴改的", "  dot(3, 3, BLUE);");

(async () => {
  if (await alive()) { console.log(`連接埠 ${PORT} 已經有編譯站在用：等它結束再跑`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-revamp-"));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "",
      BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp }) });
  const browser = await puppeteer.launch({ headless: true });
  const errors = [];
  const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + ".png") }); } };
  // 開一頁：w×h、要不要假裝是雲端版、無線上傳／歐巴助教有沒有開、瀏覽器有沒有 Web Serial
  const open = async ({ w = 1400, h = 900, cloud = false, ota = false, oba = false, serial = true, hash = "", pair = "" } = {}) => {
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: w, height: h, isMobile: w < 720, hasTouch: w < 720 });
    const s = { page, dialogs: [], answers: [], ota: { send: { ok: true, seq: 5, size: 400000 }, statuses: [], sent: [] }, obaSeen: [], obaScript: [] };
    page.on("dialog", (d) => { s.dialogs.push(d.type() + "：" + d.message()); if (d.type() === "prompt") { const a = s.answers.shift(); if (a == null) d.dismiss(); else d.accept(a); } else d.accept(); });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.evaluateOnNewDocument((serial, pair) => {
      if (!serial) { try { delete Navigator.prototype.serial; } catch (_) {} try { delete navigator.serial; } catch (_) {} }
      else if (!("serial" in navigator)) Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [], requestPort: async () => { throw new Error("測試沒有板子"); } }, configurable: true });
      if (pair && window === window.top) localStorage.setItem("babit.pair", pair);   // （evaluateOnNewDocument 也會在預覽的沙箱 iframe 裡跑，那裡碰 localStorage 會丟錯：只在工具頁本身做）
    }, serial, pair);
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      const reply = (obj) => r.respond({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(obj) });
      if (u.pathname === "/version" && cloud) return reply({ target: "cloud", label: "雲端版", source: null, dirty: null, date: null });
      if (u.pathname === "/ota/config") return reply({ enabled: ota });
      if (u.pathname === "/ota/send") { s.ota.sent.push(u.searchParams.get("pair")); return reply(s.ota.send); }
      if (u.pathname === "/ota/status") return reply(s.ota.statuses.length > 1 ? s.ota.statuses.shift() : s.ota.statuses[0]);
      if (u.pathname === "/oba/status") return reply({ ok: true, enabled: oba });
      if (u.pathname === "/oba/chat") { try { s.obaSeen.push(JSON.parse(r.postData())); } catch (_) {} return reply(s.obaScript.shift() || { ok: false, error: "劇本沒有寫到這一步" }); }
      r.continue();
    });
    await page.goto(STATION + "/" + hash, { waitUntil: "load" });
    await page.waitForFunction(() => window.__bp && window.__bp.mod && /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 });
    await sleep(300);
    return s;
  };
  const shown = (page, sel) => page.$eval(sel, (el) => !el.hidden && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden").catch(() => false);
  const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim()).catch(() => "");
  const box = (page, sel) => page.$eval(sel, (el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom }; }).catch(() => null);
  const inside = (page, sel, outer) => page.$eval(sel, (el, o) => !!el.closest(o), outer).catch(() => false);
  const before = (page, a, b) => page.evaluate((a, b) => {
    const x = document.querySelector(a), y = document.querySelector(b);
    return !!(x && y && (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING));
  }, a, b);
  const pill = (page) => page.evaluate(() => { const p = document.getElementById("pill"); return p && !p.hidden ? { text: p.textContent.trim(), cls: p.dataset.state || "" } : null; });
  const waitPill = (page, re, timeout = 30000) => page.waitForFunction((s) => { const p = document.getElementById("pill"); return p && !p.hidden && new RegExp(s).test(p.textContent); }, { timeout }, re.source).then(() => true, () => false);
  const clickCard = (page, title) => page.evaluate((t) => { const c = [...document.querySelectorAll(".card")].find((e) => e.querySelector(".cname").textContent === t); c && c.click(); return !!c; }, title);
  const setEditor = (page, from, to) => page.$eval("#code", (el, a, b) => { el.value = el.value.replace(a, b); el.dispatchEvent(new Event("input", { bubbles: true })); }, from, to);
  // 配對碼的輸入框（按「無線上傳」或配對碼那一顆時，在動作列裡長出來）
  const typePair = async (page, v) => {
    await page.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
    await page.$eval("#pairin", (el, x) => { el.value = x; }, v);
    await page.click("#pairok");
  };
  const waitRun = (page) => page.waitForFunction(() => /執行中|失敗|停止/.test(document.getElementById("status").textContent), { timeout: 120000 }).catch(() => {});

  try {
    for (let i = 0; i < 60 && !(await alive()); i++) await sleep(300);
    if (!(await alive())) { say(false, "編譯站沒有啟動"); return; }

    console.log("── 電腦版 1400×900（開發版、無線上傳開著、有 Web Serial）");
    const D = await open({ ota: true });
    const p = D.page;
    // 巴特 2026-12-08（介面修改需求 1）：標題改成中文「巴比特工具」，用品牌的 851 字型——字轉成向量外框放在頁面裡，不帶字型檔
    say((await text(p, "h1")) === "巴比特工具" && (await p.title()) === "巴比特工具", "標題是「巴比特工具」（" + await text(p, "h1") + "；瀏覽器分頁「" + await p.title() + "」）");
    const wm = await p.$eval("h1 svg.wm", (el) => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height, d: el.querySelector("path").getAttribute("d").length }; }).catch(() => null);
    say(wm && wm.h >= 18 && wm.w / wm.h > 7 && wm.w / wm.h < 9 && wm.d > 500, "標題是 851 字型的向量外框（" + JSON.stringify(wm) + "）");
    say(/USB 上傳/.test(await text(p, "#flash")) && !/燒錄/.test(await text(p, "#flash")), "「⚡ 燒錄到板子」改名「USB 上傳」（" + await text(p, "#flash") + "）");
    const order = ["#run", "#sz8", "#sz16", "#flash", "#ota", "#pair"];
    let inOrder = true;
    for (let i = 0; i + 1 < order.length; i++) if (!(await before(p, order[i], order[i + 1]))) inOrder = false;
    say(inOrder && (await Promise.all(order.map((s) => inside(p, s, "#actions")))).every(Boolean), "動作列由左到右：執行、8×8｜16×16、USB 上傳、無線上傳、配對碼");
    // 巴特 2026-12-08：無線上傳用品牌的淡紫色（#757EB7），不要跟 USB 上傳同一個橘色
    const faceOf = (sel) => p.$eval(sel, (el) => getComputedStyle(el).getPropertyValue("--face").trim().toLowerCase());
    say((await faceOf("#ota")) === "#757eb7" && (await faceOf("#flash")) !== "#757eb7", "「無線上傳」是品牌的淡紫色 #757EB7（" + await faceOf("#ota") + "），USB 上傳照舊是橘色");
    // 巴特 2026-12-08：這一版要做的都顯示出來，不藏——開發版一直有分頁「程式／歐巴助教」，沒接上歐巴助教時點進去會說明
    say(await shown(p, "#tabs") && await shown(p, "#tabcode") && await shown(p, "#taboba"), "開發版：分頁「程式／歐巴助教」一直都在（歐巴助教沒接上也在）");
    // 介面修改需求 2、9：切換是分頁的樣子，照 Chrome 的分頁畫——沒有框線、沒有色條；選中的那一頁是一塊上面圓角的底色，跟下面的面板同色、接在一起
    const tabLook = await p.evaluate(() => {
      const t = document.getElementById("tabcode"), o = document.getElementById("taboba"), code = document.getElementById("code");
      const st = getComputedStyle(t), so = getComputedStyle(o), tb = t.getBoundingClientRect(), cb = code.getBoundingClientRect();
      const noLine = (s) => ["borderTopWidth", "borderLeftWidth", "borderRightWidth", "borderBottomWidth"].every((k) => parseFloat(s[k]) === 0) && s.boxShadow === "none";
      return { noLine: noLine(st) && noLine(so), topR: parseFloat(st.borderTopLeftRadius), onBg: st.backgroundColor, codeBg: getComputedStyle(code).backgroundColor,
               offBg: so.backgroundColor, join: Math.round(tb.bottom - cb.top),
               dx: Math.round((tb.left - cb.left) * 10) / 10, ring: /0px 0px 0px 1px/.test(getComputedStyle(code).boxShadow), codeBorder: getComputedStyle(code).borderLeftColor };
    });
    // 巴特 2026-12-09 截圖：分頁跟程式區左邊錯開一點點。程式區外面原本多一圈 1 像素的框線，分頁沒有，所以對不齊——有分頁時程式區不要那一圈
    say(tabLook.dx === 0 && !tabLook.ring && tabLook.codeBorder === tabLook.codeBg, "分頁跟程式區左邊對齊、接成一塊（差 " + tabLook.dx + " px，程式區外圈框線 " + (tabLook.ring ? "還在" : "沒有") + "）");
    say(tabLook.noLine && tabLook.topR >= 6 && tabLook.onBg === tabLook.codeBg && tabLook.offBg === "rgba(0, 0, 0, 0)" && tabLook.join >= 0 && tabLook.join <= 3,
        "分頁照 Chrome 的樣子：沒有框線、沒有色條，選中的「程式」跟下面的程式區同色、接在一起（" + JSON.stringify(tabLook) + "）");
    await p.click("#taboba");
    say(await shown(p, "#oba") && await shown(p, "#obaoff") && /還沒接上歐巴助教/.test(await text(p, "#obaoff")) && !(await shown(p, "#code")),
        "點「歐巴助教」：看得到對話框，最上面說明這台電腦還沒接上（" + await text(p, "#obaoff") + "）");
    say(await p.$eval("#taboba", (el) => el.classList.contains("on")) && !(await p.$eval("#tabcode", (el) => el.classList.contains("on"))), "選中的分頁換成「歐巴助教」");
    const obaLook = await p.evaluate(() => { const o = document.getElementById("taboba"), pn = document.getElementById("oba");
      return { tab: getComputedStyle(o).backgroundColor, panel: getComputedStyle(pn).backgroundColor, shadow: getComputedStyle(pn).boxShadow, code: getComputedStyle(document.getElementById("tabcode")).backgroundColor }; });
    say(obaLook.tab === obaLook.panel && obaLook.shadow === "none" && obaLook.code === "rgba(0, 0, 0, 0)",
        "選中的「歐巴助教」跟對話框同色、接在一起，對話框沒有黑色框線（" + JSON.stringify(obaLook) + "）");
    // 介面修改需求 3：切到歐巴助教分頁，右上角那三顆（存檔、複製給 AI 的說明、匯出 Arduino 資料夾）不顯示
    say(!(await shown(p, "#save")) && !(await shown(p, "#aiguide")) && !(await shown(p, "#exexport")), "歐巴助教分頁：右上角的存檔、複製給 AI 的說明、匯出 Arduino 資料夾都不顯示");
    await p.click("#tabcode");
    say(await shown(p, "#code") && !(await shown(p, "#oba")) && await shown(p, "#save") && await shown(p, "#aiguide") && await shown(p, "#exexport"), "點「程式」回到程式區，三顆回來");
    say(await p.evaluate(() => document.getElementById("flash").nextElementSibling && document.getElementById("flash").nextElementSibling.id === "otabox")
        && await inside(p, "#ota", "#otabox") && await inside(p, "#pair", "#otabox"), "無線上傳與配對碼放在 #otabox，緊接在 USB 上傳後面（跟無線燒錄的約定）");
    say(await p.evaluate(() => { const f = document.getElementById("fwstat"), o = document.getElementById("otastat"); return !!(f && o && f.nextElementSibling === o); }),
        "#otastat 留著、緊接在 #fwstat 後面（跟無線燒錄的約定）");
    // 介面修改需求 3：這兩顆從程式區下面搬到右上角，接在存檔鈕後面
    say(await inside(p, "#aiguide", "#workbar") && await inside(p, "#exexport", "#workbar") && await shown(p, "#aiguide") && await shown(p, "#exexport")
        && await before(p, "#aiguide", "#save") && await before(p, "#save", "#exexport") && !(await p.$("#codepanel button"))
        && (await p.$eval("#workbar button", (el) => el.id)) === "aiguide",
        "右上角那一排：「複製給 AI 的說明」排最前面（介面修改需求 13），再來存檔鈕、「匯出 Arduino 資料夾」；程式區下面不再有按鈕");
    // 介面修改需求 8：範例只分「內建範例」和「我的範例」，不再分基本／感測器／聖誕
    const glabels = await p.$$eval(".glabel", (els) => els.map((e) => e.textContent));
    say(glabels[0] === "內建範例" && glabels.every((l) => l === "內建範例" || l === "我的範例") && glabels.filter((l) => l === "內建範例").length === 1,
        "範例只分「內建範例」「我的範例」（" + glabels.join("、") + "）");
    say(/複製給 AI 的說明/.test(await text(p, "#aiguide")) && /匯出 Arduino 資料夾/.test(await text(p, "#exexport")), "兩顆的字照 PRD");
    const lit = await text(p, ".card.on .cname");
    say(lit && (await text(p, "#workname")) === lit && await inside(p, "#workname", "#tabhead"), `分頁列右邊是目前作品的名稱（${await text(p, "#workname")}）`);
    say(/存成我的範例/.test(await text(p, "#save")) && await shown(p, "#save") && await inside(p, "#save", "#tabhead"), "官方範例：存檔鈕叫「存成我的範例」");
    say(!(await shown(p, "#dirty")), "還沒改：沒有「改過」");
    const cardsFirst = await p.$eval("#cards .card", (el) => ({ blank: el.classList.contains("blank"), t: el.textContent.trim() }));
    say(cardsFirst.blank && /空白作品/.test(cardsFirst.t), "範例區第一張卡片是「空白作品」");
    say(!(await p.$(".gtitle")) && !/點一下換成這個作品/.test(await text(p, ".left")), "「範例（點一下換成這個作品）」那一句拿掉了（介面修改需求 11）");
    say(/匯入 zip/.test(await text(p, "#eximport")) && /除錯模式/.test(await text(p, "#debug")), "兩顆的字照 PRD");
    say(await p.evaluate(() => ["addex", "obaedit", "exdelete", "exupdate"].every((id) => !document.getElementById(id))), "拿掉「＋ 新增範例」「我想要改這個範例」，刪除、存回改到卡片與分頁列");
    say(await inside(p, "#mic", ".right") && await inside(p, "#tone", ".right") && await before(p, "#inputs", "#mic"), "麥克風、測試音搬到預覽區，在旋鈕與按鈕下面");
    say(await waitPill(p, /可以上傳/, 240000), "韌體編好：狀態標籤「" + ((await pill(p)) || {}).text + "」");
    say(((await pill(p)) || {}).cls === "ready", "可以上傳是藍色（ready）");
    const runB = await box(p, "#run"), pillB = await box(p, "#pill"), barB = await box(p, "#actions");
    // 巴特 2026-12-08：狀態標籤放在原本寫「✓ 執行中」的那一行（動作列下面、靠左），取代那一句；不再放動作列最右邊
    say(runB && pillB && barB && pillB.y >= barB.b - 2 && Math.abs(pillB.x - runB.x) < 6 && await inside(p, "#pill", ".msgs") && !(await inside(p, "#pill", "#actions")),
        `狀態標籤在動作列下面那一行、靠左（動作列底 ${barB && Math.round(barB.b)}、標籤 y=${pillB && Math.round(pillB.y)} x=${pillB && Math.round(pillB.x)}）`);
    // 介面修改需求 12：「匯入 zip」「除錯模式」跟狀態標籤同一行（靠右）；範例上面那條黑線拿掉，下面直接是範例
    const impB = await box(p, "#eximport"), dbgB = await box(p, "#debug"), galB = await box(p, "#gallery");
    say(await inside(p, "#eximport", ".msgs") && await inside(p, "#debug", ".msgs") && await before(p, "#eximport", "#debug") && pillB && impB && dbgB && barB
        && Math.abs((impB.y + impB.h / 2) - (pillB.y + pillB.h / 2)) < 10 && Math.abs(barB.r - dbgB.r) < 6,
        "「匯入 zip」「除錯模式」跟狀態標籤同一行、靠右");
    say(await p.$eval("#gallery", (el) => parseFloat(getComputedStyle(el).borderTopWidth) === 0) && galB && impB && galB.y - impB.b < 24,
        "範例上面那條黑線拿掉了，狀態那一行下面直接是範例（差 " + (galB && impB ? Math.round(galB.y - impB.b) : "?") + " px；程式區高 " + Math.round((await box(p, "#code")).h) + " px）");
    const statusSeen = await p.$eval("#status", (el) => { const b = el.getBoundingClientRect(); return b.width > 2 && b.height > 2; });
    say(/執行中/.test(await text(p, "#status")) && !statusSeen, "「✓ 執行中」那一句不顯示在畫面上（狀態標籤取代它；字還留著給自動測試等）");
    await shot(p, "desktop-1400-code");
    await setEditor(p, "void loop() {", "void loop() {\n  dott(1, 1, RED);");
    say(await shown(p, "#dirty") && /改過/.test(await text(p, "#dirty")), "改了程式：作品名稱旁邊標「改過」");
    await p.click("#run");
    say(await waitPill(p, /編譯失敗/, 120000) && ((await pill(p)) || {}).cls === "fail", "編譯失敗：紅色標籤");
    say(await shown(p, "#logwrap") && await before(p, "#actions", "#logwrap"), "錯誤訊息照舊在動作列下面展開");
    await shot(p, "desktop-1400-compile-fail");

    console.log("── 空白作品");
    D.dialogs.length = 0;
    await p.click("#cards .card.blank");
    await waitRun(p);
    say(D.dialogs.length === 1 && /還沒存/.test(D.dialogs[0]), "改過還沒存就換作品：先問一次（" + (D.dialogs[0] || "沒有問") + "）");
    say(/#define PANEL 16/.test(await p.$eval("#code", (el) => el.value)) && (await text(p, "#workname")) === "空白作品", "載入空白作品（16×16），名稱是「空白作品」");
    say(await p.$eval("#cards .card.blank", (el) => el.classList.contains("on")), "空白作品的卡片亮著");
    say(/存成我的範例/.test(await text(p, "#save")), "空白作品：存檔鈕叫「存成我的範例」");

    console.log("── 存成我的範例 → 存回 → 刪除（卡片上）");
    try {
      await p.click("#save");
      say(await shown(p, "#addpanel"), "按「存成我的範例」：展開取名字的那一塊");
      await p.$eval("#exname", (el, v) => { el.value = v; }, MINE);
      await p.$eval("#status", (el) => { el.textContent = ""; });
      await p.click("#exsave");
      await p.waitForFunction(() => /已存成/.test(document.getElementById("status").textContent), { timeout: 15000 }).catch(() => {});
      say(fs.existsSync(mineFile) && (await text(p, "#workname")) === MINE && /存回/.test(await text(p, "#save")), "存好了：名稱換成自己取的、存檔鈕變成「存回」");
      say(await p.evaluate((n) => { const c = [...document.querySelectorAll(".card")].find((e) => e.querySelector(".cname").textContent === n); return !!(c && c.parentElement.querySelector(".del")); }, MINE),
          "自己的範例卡片上有刪除");
      // 介面修改需求 7、14：刪除不要用垃圾桶；巴特 2026-12-08 從幾種樣子裡選了 A——右上角掛一顆鏽橘色（#C8481B）的圓形徽章、白色叉叉，凸出卡片角落一點，一直顯示
      const delLook = await p.evaluate((n) => { const c = [...document.querySelectorAll(".card")].find((e) => e.querySelector(".cname").textContent === n);
        const d = c.parentElement.querySelector(".del"), st = getComputedStyle(d), db = d.getBoundingClientRect(), cb = c.getBoundingClientRect();
        return { bg: st.backgroundColor, color: st.color, round: st.borderTopLeftRadius, w: Math.round(db.width), h: Math.round(db.height), svg: !!d.querySelector("svg path"),
                 out: Math.round(db.right - cb.right), up: Math.round(cb.top - db.top), seen: st.opacity === "1" && st.visibility === "visible" && db.width > 0 }; }, MINE);
      say(delLook.bg === "rgb(200, 72, 27)" && delLook.color === "rgb(255, 255, 255)" && delLook.svg && (delLook.round === "50%" || parseFloat(delLook.round) >= 11)
          && delLook.w >= 20 && delLook.w <= 26 && delLook.w === delLook.h && delLook.out >= 4 && delLook.up >= 4 && delLook.seen,
          "刪除是右上角的鏽橘色圓形徽章、白色叉叉，凸出卡片角落、一直顯示（" + JSON.stringify(delLook) + "）");
      say(await p.evaluate(() => [...document.querySelectorAll(".card:not(.blank)")].filter((c) => !c.parentElement.querySelector(".del")).length > 0
          && [...document.querySelectorAll(".del")].length === [...document.querySelectorAll(".card.mine")].length), "官方範例的卡片沒有刪除");
      await setEditor(p, "void setup", "// 改一下\nvoid setup");
      say(await shown(p, "#dirty"), "自己的範例改過：標「改過」");
      await p.$eval("#status", (el) => { el.textContent = ""; });
      await p.click("#save");
      await p.waitForFunction(() => /已存回/.test(document.getElementById("status").textContent), { timeout: 15000 }).catch(() => {});
      say(/改一下/.test(fs.readFileSync(mineFile, "utf8")) && !(await shown(p, "#dirty")), "按「存回」：檔案換成新程式，「改過」不見");
      await shot(p, "desktop-1400-mine");
      D.dialogs.length = 0;
      await p.evaluate((n) => { const c = [...document.querySelectorAll(".card")].find((e) => e.querySelector(".cname").textContent === n); c.parentElement.querySelector(".del").click(); }, MINE);
      await p.waitForFunction((n) => ![...document.querySelectorAll(".card .cname")].some((e) => e.textContent === n), { timeout: 10000 }).catch(() => {});
      say(D.dialogs.length === 1 && D.dialogs[0].includes(MINE) && !fs.existsSync(mineFile), "按卡片上的刪除：先問，確定後檔案與卡片都不見");
    } finally { fs.rmSync(mineFile, { force: true }); }

    console.log("── 無線上傳的狀態交給狀態標籤");
    await clickCard(p, lit);
    await waitRun(p);
    D.ota.statuses = [
      { ready: true, seq: 5, board: { state: "", pct: 0, err: "", ago: null } },
      { ready: true, seq: 5, board: { state: "waiting", pct: 0, err: "", ago: 1 } },
      { ready: true, seq: 5, board: { state: "downloading", pct: 37, err: "", ago: 0 } },
      { ready: true, seq: 5, board: { state: "downloading", pct: 37, err: "", ago: 0 } },
      { ready: false, seq: 0, board: { state: "done", pct: 100, err: "", ago: 0 } },
    ];
    const posOf = () => p.evaluate(() => ["run", "flash", "ota", "code", "pill", "gallery"].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [id, Math.round(b.x), Math.round(b.y), Math.round(b.height)]; }));
    const pos0 = await posOf();
    await p.click("#ota");
    // 介面修改需求 5（電腦版）：輸入框直接在「無線上傳」右邊長出來，同一排
    await p.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
    // 介面修改需求 10：點下去之後其他東西的位置不要變（原本說明多一行，整個畫面會往上晃）；說明出現在狀態那一行、標籤的右邊
    const pos1 = await posOf(), noteB = await box(p, "#pairnote"), pillN = await box(p, "#pill");
    say(JSON.stringify(pos0) === JSON.stringify(pos1), "點開配對碼輸入框：其他東西的位置不變（" + JSON.stringify(pos1) + "）");
    say(await shown(p, "#pairnote") && await inside(p, "#pairnote", ".msgs") && noteB && pillN && noteB.x >= pillN.r - 2 && noteB.y < pillN.b && noteB.b > pillN.y
        && /按住按鈕 1/.test(await text(p, "#pairnote")), "說明出現在狀態那一行、標籤的右邊（" + await text(p, "#pairnote") + "）");
    const db = await box(p, "#pairbox"), dob = await box(p, "#ota"), dfl = await box(p, "#flash");
    say(await shown(p, "#pairbox") && !(await shown(p, "#pair")) && db && dob && dfl && db.x >= dob.r - 2 && db.y < dob.b && db.b > dob.y && db.h <= 46
        && Math.abs(dob.y - dfl.y) < 4 && dob.x > dfl.r,
        `電腦版：輸入框在「無線上傳」右邊、同一排，「無線上傳」留在 USB 上傳旁邊沒有被擠到下一行（無線上傳 x=${dob && Math.round(dob.x)}、輸入框 x=${db && Math.round(db.x)} 高 ${db && Math.round(db.h)}）`);
    await shot(p, "desktop-1400-pair");
    await typePair(p, "4827");
    say(await waitPill(p, /按住燈板按鈕 1 重新插電/) && ((await pill(p)) || {}).cls === "wait", "等燈板：黃色「按住燈板按鈕 1 重新插電」");
    await shot(p, "desktop-1400-ota-wait");
    say(await waitPill(p, /上傳中 37%/) && ((await pill(p)) || {}).cls === "up" && await p.$eval("#pill .pbar", (el) => el.offsetWidth > 0).catch(() => false),
        "下載中：「上傳中 37%」＋進度條");
    say(await waitPill(p, /上傳完成/) && ((await pill(p)) || {}).cls === "done", "完成：綠色「上傳完成」");
    say(/上傳完成/.test(await text(p, "#otastat")), "細節照舊寫在 #otastat（滑鼠移到標籤上看得到）");
    await shot(p, "desktop-1400-ota-done");
    say(await p.$$eval("#pill", (els) => els.length) === 1, "同一時間只有一顆狀態標籤");
    // 介面修改需求 6：上傳失敗怎麼顯示——紅色標籤「上傳失敗」，原因寫在標籤右邊
    D.ota.send = { ok: false, error: "置物櫃連不上，等一下再試" };
    await p.click("#ota");
    const failSeen = await waitPill(p, /上傳失敗/);
    const whyB = await box(p, "#status"), pillF = await box(p, "#pill");
    say(failSeen && ((await pill(p)) || {}).cls === "fail" && /無線上傳失敗：置物櫃連不上/.test(await text(p, "#status")) && whyB && pillF && whyB.w > 50 && whyB.x >= pillF.r - 2,
        "上傳失敗：紅色標籤「上傳失敗」，原因寫在標籤右邊（" + await text(p, "#status") + "）");
    await shot(p, "desktop-1400-upload-fail");
    D.ota.send = { ok: true, seq: 5, size: 400000 };

    console.log("── 窄一點的電腦視窗（1000 寬）：狀態標籤換到下一行");
    await p.setViewport({ width: 1000, height: 900 });
    await sleep(300);
    const r2 = await box(p, "#run"), p2 = await box(p, "#pill");
    say(r2 && p2 && p2.y > r2.y + r2.h / 2, `狀態標籤換到下一行（執行 y=${r2 && Math.round(r2.y)}、標籤 y=${p2 && Math.round(p2.y)}）`);
    await shot(p, "desktop-1000");

    console.log("── 手機 390×844（沒有 Web Serial、無線上傳開著）：兩頁");
    const M = await open({ w: 390, h: 844, ota: true, serial: false, pair: "4827" });
    const m = M.page;
    say(await shown(m, "#gallery") && !(await shown(m, "#code")) && !(await shown(m, "#m")), "第 1 頁是範例列表：沒有程式區和預覽");
    say(await shown(m, "#sz16") && await shown(m, "#sz8") && (await text(m, "h1")) === "巴比特工具", "列表頁有標題、尺寸（8×8｜16×16）");
    say(!(await shown(m, "#eximport")) && !(await shown(m, "#debug")), "窄畫面沒有「匯入 zip」；沒有 Web Serial 就沒有除錯模式");
    say(await m.evaluate(() => document.documentElement.scrollWidth <= 391), "沒有橫向捲動（寬 " + await m.evaluate(() => document.documentElement.scrollWidth) + "）");
    await shot(m, "mobile-390-list");
    const mt = await m.$$eval("#cards .card:not(.blank) .cname", (els) => els[0].textContent);
    await clickCard(m, mt);
    await sleep(500);
    say(await shown(m, "#m") && await shown(m, "#run") && await shown(m, "#code") && !(await shown(m, "#gallery")), "點一個範例：進到編輯頁（預覽、動作列、程式），範例列表收起來");
    say(await shown(m, "#back") && /範例/.test(await text(m, "#back")) && (await text(m, "#workname")) === mt && await shown(m, "#save"), "編輯頁最上面：「‹ 範例」、作品名稱、存檔");
    say(!(await shown(m, "#flash")) && await shown(m, "#ota") && (await text(m, "#pair")) === "燈板 4827", "沒有 Web Serial：只有「無線上傳」和「燈板 4827」");
    say(!(await shown(m, "#exexport")) && !(await shown(m, "#eximport")), "窄畫面不放「匯出 Arduino 資料夾」「匯入 zip」");
    const mb = await box(m, "#m"), rb = await box(m, "#run"), cb = await box(m, "#code"), bb = await box(m, "#back");
    say(bb && mb && rb && cb && bb.y < mb.y && mb.y < rb.y && rb.y < cb.y, "順序：最上面「‹ 範例」→ 燈板預覽 → 動作列 → 程式");
    say(await shown(m, "#btn1") && await shown(m, "#knob") && await shown(m, "#mic") && await shown(m, "#tone"), "預覽旁邊有旋鈕、按鈕 1–4、麥克風、測試音");
    say(await shown(m, "#tilt"), "有「傾斜」鍵（用手機的傾斜感測）");
    say(await m.evaluate(() => document.documentElement.scrollWidth <= 391), "編輯頁也沒有橫向捲動");
    await shot(m, "mobile-390-edit");
    await m.evaluate(() => window.scrollTo(0, 0));
    await m.click("#ota");
    say(await waitPill(m, /按住燈板按鈕 1 重新插電/) && !(await shown(m, "#pairbox")) && M.ota.sent[0] === "4827", "配對碼記過：按「無線上傳」不再問、直接送出");
    await shot(m, "mobile-390-ota-wait");
    // 傾斜：按「📱 傾斜」之後，手機的重力方向（devicemotion）每一格送進預覽（bp_tilt_set）
    await m.$eval("#code", (el, v) => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); },
      prog("傾斜", "  clear();\n  if (tilt.x() > 0.5) dot(0, 0, RED);\n  else if (tilt.x() < -0.5) dot(0, 0, BLUE);\n  else dot(0, 0, GREEN);"));
    await m.$eval("#status", (el) => { el.textContent = ""; });
    await m.click("#run");
    await waitRun(m);
    await m.click("#tilt");
    const tiltPx = async (gx) => {
      for (let i = 0; i < 6; i++) { await m.evaluate((x) => window.dispatchEvent(new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x, y: 0, z: 0 } })), gx); await sleep(50); }
      await sleep(150);
      return m.evaluate(() => Array.from((window.__bp.fb || []).slice(0, 3)).map((v) => v > 0 ? 1 : 0).join(""));
    };
    const right = await tiltPx(-9.81), left = await tiltPx(9.81);
    say(right === "100" && left === "001", `按「傾斜」之後：手機右邊往下 tilt.x()＝1（紅 ${right}）、左邊往下 −1（藍 ${left}）`);
    await m.click("#tilt");
    await m.evaluate(() => window.scrollTo(0, 0));
    await m.click("#back");
    await sleep(300);
    say(await shown(m, "#gallery") && !(await shown(m, "#m")), "按「‹ 範例」回到列表");
    await clickCard(m, mt);
    await sleep(300);
    await m.goBack();
    await sleep(300);
    say(await shown(m, "#gallery") && !(await shown(m, "#m")), "手機的「上一頁」也回到列表");

    console.log("── 手機版第一次按無線上傳：問一次配對碼、記住");
    const F = await open({ w: 390, h: 844, ota: true, serial: false });
    await clickCard(F.page, mt);
    await sleep(300);
    // 介面修改需求 4：還沒輸入配對碼時寫「填入燈板配對碼」，不寫「燈板 ？」
    say((await text(F.page, "#pair")) === "填入燈板配對碼", "還沒輸入過：「" + await text(F.page, "#pair") + "」");
    F.ota.statuses = [{ ready: true, seq: 5, board: { state: "", pct: 0, err: "", ago: null } }];
    await F.page.click("#ota");
    await sleep(300);
    // 介面修改需求 5：輸入框直接在「無線上傳」右邊長出來（原本那一顆的位置），不是下面一大塊；說明和「確定」「取消」留著、小一點
    const fb = await box(F.page, "#pairbox");
    say(await shown(F.page, "#pairbox") && await inside(F.page, "#pairbox", "#actions") && !(await shown(F.page, "#pair")) && fb && fb.h <= 46 && F.ota.sent.length === 0,
        `第一次按：輸入框長在動作列裡（原本那一顆的位置，高 ${fb && Math.round(fb.h)}），不是下面一大塊，還沒送出`);
    const pin = await F.page.$eval("#pairin", (el) => ({ fs: parseFloat(getComputedStyle(el).fontSize), w: el.getBoundingClientRect().width }));
    say(pin.fs <= 18 && pin.w <= 110 && await shown(F.page, "#pairok") && await shown(F.page, "#paircancel") && /4 位數/.test(await F.page.$eval("#pairin", (el) => el.placeholder))
        && await shown(F.page, "#pairnote") && /4 位數/.test(await text(F.page, "#pairnote")) && /按住按鈕 1/.test(await text(F.page, "#pairnote")),
        "輸入框小一點（字 " + pin.fs + "px），「確定」「取消」和說明都留著（" + await text(F.page, "#pairnote") + "）");
    await shot(F.page, "mobile-390-pair");
    await typePair(F.page, "4027");
    await waitPill(F.page, /按住燈板/);
    say(!(await shown(F.page, "#pairbox")) && !(await shown(F.page, "#pairnote")) && await shown(F.page, "#pair") && (await text(F.page, "#pair")) === "燈板 4027" && F.ota.sent[0] === "4027",
        "輸入之後收起來、送出，顯示「燈板 4027」");

    console.log("── 手機版＋雲端版＋歐巴助教");
    const C = await open({ w: 390, h: 844, cloud: true, ota: true, oba: true, serial: false, hash: "#c=abc" });
    const c = C.page;
    say(!/不能把程式燒進板子/.test(await text(c, "#warn")), "有無線上傳：不提醒「這個瀏覽器不能燒錄」");
    await clickCard(c, mt);
    await sleep(300);
    say(await shown(c, "#tabs") && await shown(c, "#taboba"), "編輯頁有分頁「程式／歐巴助教」");
    await c.click("#taboba");
    say(await shown(c, "#oba") && (await text(c, "#obawork")) === "正在改：" + mt, "對話最上面「正在改：" + mt + "」（" + await text(c, "#obawork") + "）");
    await shot(c, "mobile-390-oba");
    C.obaScript.push({ ok: true, reply: "改好了，按鈕 1 放一發。", code: OBA_CODE, usd: 0.1 });
    await c.$eval("#obamsg", (el) => { el.value = "按鈕 1 放煙火"; });
    await c.evaluate(() => window.scrollTo(0, 99999));
    await c.click("#obasend");
    await c.waitForFunction((code) => window.__bp.code === code, { timeout: 120000 }, OBA_CODE).catch(() => {});
    await sleep(800);
    const q = C.obaSeen[0] || {};
    say(q.example === mt && typeof q.code === "string" && q.code.length > 0 && q.size === 16, "送給歐巴：正在改的作品、編輯區目前的程式、尺寸");
    say(await c.evaluate(() => window.scrollY) < 5, "歐巴改完：畫面捲回最上面的預覽（scrollY=" + await c.evaluate(() => window.scrollY) + "）");
    say(await shown(c, "#dirty"), "歐巴改過的程式算「改過」，範例沒有被蓋掉");
    await c.click("#obareset");
    say((await c.$$eval("#obalog .bub", (els) => els.length)) === 0 && (await text(c, "#obareset")).includes("重新開始對話"), "「重新開始對話」：對話清掉");
    C.obaScript.push({ ok: true, reply: "好。", code: "", usd: 0.01 });
    await c.$eval("#obamsg", (el) => { el.value = "按鈕 1 在哪"; });
    await c.click("#obasend");
    await c.waitForFunction(() => !document.getElementById("obasend").disabled, { timeout: 30000 }).catch(() => {});
    say((C.obaSeen[1] || {}).history && C.obaSeen[1].history.length === 0, "重新開始後：不帶前面的對話");
    await c.click("#back");
    await sleep(300);
    const other = await c.$$eval("#cards .card:not(.blank) .cname", (els) => els[1] && els[1].textContent);
    C.dialogs.length = 0;
    await clickCard(c, other);
    await sleep(800);
    say(C.dialogs.length === 1 && /還沒存/.test(C.dialogs[0]), "換作品前先問要不要存（" + (C.dialogs[0] || "沒有問") + "）");
    say((await c.$$eval("#obalog .bub", (els) => els.length)) === 0 && (await text(c, "#obawork")) === "正在改：" + other, "換作品：對話重新開始，「正在改」換成新的作品");

    console.log("── 雲端版、歐巴助教沒開（電腦版）");
    const E = await open({ cloud: true, oba: false, hash: "#c=abc" });
    say(!(await shown(E.page, "#tabs")) && await shown(E.page, "#workname") && await shown(E.page, "#save"), "沒有分頁，但作品名稱和存檔鈕照樣在");
    await shot(E.page, "desktop-1400-cloud-nooba");
    const G = await open({ cloud: true, oba: true, ota: true, hash: "#c=abc" });
    await G.page.click("#taboba");
    await shot(G.page, "desktop-1400-oba");
    say(errors.length === 0, "頁面沒有 JavaScript 錯誤" + (errors.length ? "：" + errors.join("；") : ""));
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    await browser.close();
    // 編譯站關掉之後，它叫起來的編譯程序可能還開著暫存檔：等它結束、清不掉的多試幾次（Windows 會回 EPERM），還是不行就留著，不算失敗
    const exited = station.exitCode !== null ? Promise.resolve() : new Promise((r) => station.once("exit", r));
    station.kill();
    await Promise.race([exited, sleep(5000)]);
    const rm = (f) => { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log("（清不掉 " + f + "：" + e.code + "）"); } };
    rm(mineFile);
    rm(path.join(__dirname, "tmp", String(PORT)));
    try { for (const f of fs.readdirSync(path.join(__dirname, "tmp"))) if (f.startsWith(PORT + ".")) rm(path.join(__dirname, "tmp", f)); } catch (_) {}
    rm(tmp);
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
