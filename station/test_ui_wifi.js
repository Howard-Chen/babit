// 工具頁的「Wi-Fi 設定」（巴特 2026-12-08）操作驗收（puppeteer）：node station/test_ui_wifi.js
// 自己開一個開發版的編譯站在 8927（BABIT_OTA_URL=off，只用來給頁面），跑完自己關。/ota/config 在瀏覽器裡攔下來假造，
// navigator.serial 換成假的（記下寫出去的位元組、照劇本回 BPWIFI OK／ERR／LIST），不碰這台電腦真的序列埠。檢查：
//   什麼時候出現（兩段式開著＋有 Web Serial；在「無線上傳」那一組的右邊）、打開時其他元件不動、密碼遮住、加一組／拿掉、最多 10 組、
//   送出去的指令（BPWIFI+、115200、每段最多 64 位元組、中文寫成 \u）、沒回答每 3 秒重送、成功與失敗的訊息、成功後清掉輸入、
//   燈板裡有哪幾組與「全部清掉」、密碼不進 localStorage／console／狀態列、一行太長不送、等不到回答
//   配對碼（2026-12-09）：連上燈板後顯示這塊的配對碼（改過的標明）、這一批不同的燈板同號就提醒並給改號的地方（帶還沒用過的號碼）、
//   同一塊接兩次不算、手動改號與恢復原本的號碼、清除這一批的紀錄、舊的更新程式（不回 BPPAIR）
// 設 REVAMP_SHOTS＝資料夾：存 Wi-Fi 框的截圖（電腦版 1400×900）
const { createRequire } = require("module");
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const PORT = 8927, STATION = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.REVAMP_SHOTS || "";

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = () => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port: PORT, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});

// 假的 Web Serial：一塊 Espressif 的板子。寫出去的每一段記在 __fs.chunks，湊成一行就照 __fs.replies 回答
// （key＝指令開頭「BPWIFI+」「BPWIFI?」「BPWIFI-」「BPWIFI 」，值＝依序回的那幾行，用完一直回最後一個；null＝不回答）。
// __fs.ignore＝前幾行不理（燈板還沒進更新模式）
// 配對碼的指令（BPPAIR?、BPPAIR <4 位數>、BPPAIR-）照 __fs.board 回答：{ auto（序號算的）, code（改過的；null＝沒改）, chip（晶片雜湊）,
// old（舊的更新程式：不認得 BPPAIR、不回答） }
function fakeSerial() {
  const F = window.__fs = { chunks: [], lines: [], replies: {}, ignore: 0, opened: 0, closed: 0, requested: 0, granted: false, baud: 0, signals: [],
                            board: { auto: "4827", code: null, chip: "aaaa0001", old: false } };
  const enc = new TextEncoder(), dec = new TextDecoder();
  const pairAnswer = (line) => {
    const b = F.board, t = line.trim();
    if (!b || b.old) return null;
    const cur = () => `BPPAIR CODE ${b.code || b.auto} ${b.code ? "SET" : "AUTO"} ${b.chip}`;
    if (t === "BPPAIR?") return cur();
    if (t === "BPPAIR-") { b.code = null; return cur(); }
    const m = /^BPPAIR (.*)$/.exec(t);
    if (!m) return null;
    if (!/^\d{4}$/.test(m[1].trim())) return "BPPAIR ERR 配對碼要 4 位數字（0000 到 9999）";
    b.code = m[1].trim() === b.auto ? null : m[1].trim();
    return cur();
  };
  const answer = (line) => {
    if (F.ignore > 0) { F.ignore--; return null; }
    if (line.startsWith("BPPAIR")) return pairAnswer(line);
    const key = ["BPWIFI+", "BPWIFI?", "BPWIFI-", "BPWIFI "].find((k) => line.startsWith(k));
    const q = key && F.replies[key];
    if (!q || !q.length) return null;
    return q.length > 1 ? q.shift() : q[0];
  };
  const port = {
    readable: null, writable: null,
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    async open(o) {
      if (this.readable) throw new Error("已經開著");
      F.opened++; F.baud = o && o.baudRate;
      let ctrl, acc = "";
      this.readable = new ReadableStream({ start: (c) => { ctrl = c; } });
      this._ctrl = ctrl;
      this.writable = new WritableStream({ write: (chunk) => {
        F.chunks.push(Array.from(chunk));
        acc += dec.decode(chunk, { stream: true });
        let i;
        while ((i = acc.indexOf("\n")) >= 0) {
          const line = acc.slice(0, i).replace(/\r$/, "");
          acc = acc.slice(i + 1);
          F.lines.push(line);
          const a = answer(line);
          if (a != null) setTimeout(() => { try { ctrl.enqueue(enc.encode("[ota] 雜訊\r\n" + a + "\r\n")); } catch (_) {} }, 30);
        }
      } });
    },
    async setSignals(s) { F.signals.push(s); },
    async close() { F.closed++; try { this._ctrl.close(); } catch (_) {} this.readable = this.writable = null; },
  };
  F.port = port;
  Object.defineProperty(navigator, "serial", { configurable: true, value: {
    getPorts: async () => (F.granted ? [port] : []),
    requestPort: async () => { F.requested++; F.granted = true; return port; },
    addEventListener() {}, removeEventListener() {},
  } });
}

(async () => {
  if (await alive()) { console.log(`連接埠 ${PORT} 已經有編譯站在用：等它結束再跑`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-wifi-"));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "",
      BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp }) });
  const browser = await puppeteer.launch({ headless: true });
  const errors = [], logs = [];
  const shot = async (page, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + ".png") }); } };
  const open = async ({ w = 1400, h = 900, config = { enabled: false, twoStage: true }, serial = true } = {}) => {
    const page = await (await browser.createBrowserContext()).newPage();
    await page.setViewport({ width: w, height: h, isMobile: w < 720, hasTouch: w < 720 });
    const s = { page, dialogs: [] };
    page.on("dialog", (d) => { s.dialogs.push(d.message()); d.accept(); });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => logs.push(m.text()));
    if (serial) await page.evaluateOnNewDocument(fakeSerial);
    else await page.evaluateOnNewDocument(() => { try { delete Navigator.prototype.serial; } catch (_) {} try { delete navigator.serial; } catch (_) {} });
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (u.pathname === "/ota/config") return r.respond({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(config) });
      r.continue();
    });
    await page.goto(STATION, { waitUntil: "load" });
    await page.waitForFunction(() => window.__bpOta !== undefined && document.querySelectorAll(".card").length > 0, { timeout: 60000 });
    await sleep(400);
    return s;
  };
  const shown = (p, sel) => p.$eval(sel, (el) => !el.hidden && el.offsetParent !== null && getComputedStyle(el).display !== "none").catch(() => false);
  const box = (p, sel) => p.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }).catch(() => null);
  const text = (p, sel) => p.$eval(sel, (el) => el.textContent).catch(() => "");
  const rows = (p) => p.$$eval("#wifirows .wfrow", (a) => a.length);
  const fill = (p, list) => p.evaluate((list) => {
    const rs = document.querySelectorAll("#wifirows .wfrow");
    list.forEach(([ss, pw], i) => {
      const a = rs[i].querySelector(".wfssid"), b = rs[i].querySelector(".wfpass");
      a.value = ss; a.dispatchEvent(new Event("input", { bubbles: true }));
      b.value = pw; b.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }, list);
  const addRows = async (p, n) => { for (let i = 0; i < n; i++) await p.click("#wifiadd"); };
  const msgWait = (p, re, timeout = 15000) => p.waitForFunction((s) => new RegExp(s).test(document.getElementById("wifimsg").textContent), { timeout }, re.source)
    .then(() => true, () => false);
  // 上一次操作（寫進去之後會再問一次名稱）做完、按鈕可以按了
  const idle = (p) => p.waitForFunction(() => !document.getElementById("wifiwrite").disabled, { timeout: 15000 }).catch(() => {});
  const fsState = (p) => p.evaluate(() => { const F = window.__fs; return { chunks: F.chunks, lines: F.lines, opened: F.opened, closed: F.closed, baud: F.baud, requested: F.requested, signals: F.signals }; });
  const setReplies = async (p, r, ignore = 0) => { await idle(p); return p.evaluate((r, ignore) => { window.__fs.replies = r; window.__fs.ignore = ignore; window.__fs.lines = []; window.__fs.chunks = []; }, r, ignore); };

  try {
    console.log("── 什麼時候出現");
    let s = await open({ config: { enabled: false, twoStage: true } });
    let p = s.page;
    say(await shown(p, "#wifi") && !(await shown(p, "#ota")) && await shown(p, "#otabox"), "兩段式開著、不能無線上傳（學員版）：有「Wi-Fi 設定」，沒有「無線上傳」");
    say(/Wi.?Fi 設定/.test(await text(p, "#wifi")), "按鈕叫「" + (await text(p, "#wifi")).trim() + "」");
    say(await p.evaluate(() => { const b = document.getElementById("wifi"); return b.parentElement.id === "otabox" && b === b.parentElement.lastElementChild; }),
        "放在 #otabox（無線上傳那一組）的最右邊");
    await p.close();
    s = await open({ config: { enabled: true } });                   // 舊的編譯站只回 enabled
    p = s.page;
    const ob = await box(p, "#ota"), pb = await box(p, "#pair"), wb = await box(p, "#wifi");
    say(await shown(p, "#wifi") && ob && wb && pb && wb.x > ob.x && wb.x > pb.x && Math.abs((wb.y + wb.h / 2) - (ob.y + ob.h / 2)) < 8,
        "可以無線上傳時：在「無線上傳」和配對碼的右邊、同一排");
    await p.click("#pair");
    const hidWhileAsk = await shown(p, "#pairbox") && !(await shown(p, "#wifi"));
    await p.click("#paircancel");
    say(hidWhileAsk && await shown(p, "#wifi"), "配對碼的輸入框打開時先收起來（輸入框比較寬，動作列才不會擠成兩行），收起輸入框又回來");
    await p.close();
    s = await open({ config: { enabled: false, twoStage: false } });
    say(!(await shown(s.page, "#wifi")) && !(await shown(s.page, "#otabox")), "兩段式沒開（BABIT_OTA_URL=off）：不出現");
    await s.page.close();
    s = await open({ config: { enabled: true, twoStage: true }, serial: false });
    say(!(await shown(s.page, "#wifi")) && await shown(s.page, "#ota"), "瀏覽器沒有 Web Serial（手機）：不出現（無線上傳照樣在）");
    await s.page.close();

    console.log("── 打開：浮在上面，其他元件不動");
    s = await open({ config: { enabled: false, twoStage: true } });
    p = s.page;
    const before = { run: await box(p, "#run"), code: await box(p, "#code"), gallery: await box(p, "#gallery"), wifi: await box(p, "#wifi") };
    await p.click("#wifi");
    await sleep(300);
    const after = { run: await box(p, "#run"), code: await box(p, "#code"), gallery: await box(p, "#gallery"), wifi: await box(p, "#wifi") };
    say(await p.$eval("#wifidlg", (d) => d.open === true && getComputedStyle(d).display !== "none" && d.getBoundingClientRect().width > 200),
        "按了打開 Wi-Fi 設定的框（" + JSON.stringify(await box(p, "#wifidlg")) + "）");
    say(JSON.stringify(before) === JSON.stringify(after), "打開前後 #run、#code、#gallery（和按鈕本身）的位置大小都一樣" + (JSON.stringify(before) === JSON.stringify(after) ? "" : "：" + JSON.stringify({ before, after })));
    say(/按住按鈕 1/.test(await text(p, "#wifidlg")) && /拔掉再插上/.test(await text(p, "#wifidlg")) && /4 位數/.test(await text(p, "#wifidlg")),
        "有一行說明：燈板要先進更新模式（按住按鈕 1、拔掉再插上、出現 4 位數）");
    say(await rows(p) === 1, "一開始一組");
    say(await p.$eval("#wifirows .wfpass", (el) => el.type) === "password", "密碼預設遮住（type=password）");
    await p.click("#wifirows .wfeye");
    const vis = await p.$eval("#wifirows .wfpass", (el) => el.type);
    await p.click("#wifirows .wfeye");
    say(vis === "text" && await p.$eval("#wifirows .wfpass", (el) => el.type) === "password", "按一下顯示密碼、再按一下遮回去");
    say(!(await shown(p, "#wifirows .wfdel")), "只有一組時沒有「拿掉」");
    await shot(p, "wifi_open");

    console.log("── 加一組、拿掉、最多 10 組");
    await addRows(p, 1);
    say(await rows(p) === 2 && (await p.$$eval("#wifirows .wfdel", (a) => a.filter((b) => !b.hidden && b.offsetParent).length)) === 2, "按「＋ 加一組」：兩組，每組都可以拿掉");
    await addRows(p, 8);
    say(await rows(p) === 10 && await p.$eval("#wifiadd", (b) => b.disabled), "加到 10 組：「＋ 加一組」不能再按");
    await p.click("#wifiadd").catch(() => {});
    say(await rows(p) === 10, "最多 10 組");
    await fill(p, [["第一組", "aaaaaaaa"], ["第二組", "bbbbbbbb"], ["第三組", "cccccccc"]]);
    await p.evaluate(() => document.querySelectorAll("#wifirows .wfdel")[1].click());
    say(await rows(p) === 9 && !(await p.$eval("#wifiadd", (b) => b.disabled)), "拿掉一組：剩 9 組，又可以加");
    say(JSON.stringify(await p.$$eval("#wifirows .wfssid", (a) => a.slice(0, 2).map((x) => x.value))) === JSON.stringify(["第一組", "第三組"]), "拿掉的是那一組，其他的留著");
    for (let i = 0; i < 8; i++) await p.evaluate(() => { const d = document.querySelectorAll("#wifirows .wfdel"); d[d.length - 1].click(); });
    say(await rows(p) === 1 && !(await shown(p, "#wifirows .wfdel")), "拿到剩一組：沒有「拿掉」");

    console.log("── 填錯：不送");
    await fill(p, [["", "12345678"]]);
    await p.click("#wifiwrite");
    say(await msgWait(p, /名稱/, 3000) && (await fsState(p)).lines.length === 0, "有密碼沒有名稱：說明、不送「" + await text(p, "#wifimsg") + "」");
    await fill(p, [["家裡", "1234567"]]);
    await p.click("#wifiwrite");
    say(await msgWait(p, /8 到 63/, 3000) && (await fsState(p)).lines.length === 0, "密碼不到 8 個字：說明、不送「" + await text(p, "#wifimsg") + "」");

    console.log("── 寫進燈板（成功）");
    await addRows(p, 1);
    await fill(p, [["家裡的 Wi-Fi", "homepass1"], ["教室", ""]]);
    await setReplies(p, { "BPWIFI+": ["BPWIFI OK 2"], "BPWIFI?": ['BPWIFI LIST ["家裡的 Wi-Fi","教室"]'] });
    await p.click("#wifiwrite");
    say(await msgWait(p, /✓ 寫進燈板了/), "寫進去了：「" + await text(p, "#wifimsg") + "」");
    let st = await fsState(p);
    const sent = st.lines.find((l) => l.startsWith("BPWIFI+ ")) || "";
    let body = null;
    try { body = JSON.parse(sent.slice(8)); } catch (_) {}
    say(!!body && JSON.stringify(body) === JSON.stringify({ networks: [{ ssid: "家裡的 Wi-Fi", pass: "homepass1" }, { ssid: "教室", pass: "" }] }),
        "送「BPWIFI+ <JSON>」：兩組、照順序、沒有密碼的寫空字串（" + sent.length + " 個字）");
    const allBytes = [].concat(...st.chunks);
    say(st.chunks.length > 1 && st.chunks.every((c) => c.length <= 64) && allBytes.every((b) => b < 0x80) && /\\u5bb6/.test(sent),
        `分小段送（${st.chunks.length} 段、每段最多 ${Math.max(...st.chunks.map((c) => c.length))} 位元組）、整行都是 ASCII（中文寫成 \\u）`);
    say(st.baud === 115200 && st.requested === 1, "115200、第一次跳出選序列埠（假的）");
    say(st.signals.some((x) => x.dataTerminalReady === false && x.requestToSend === false), "開序列埠後把 DTR、RTS 都放開（不讓燈板重開，跟 dev/ota_wifi.py 一樣）");
    say(/2/.test(await text(p, "#wifimsg")), "訊息說燈板裡有幾組");
    await p.waitForFunction(() => /教室/.test(document.getElementById("wifinames").textContent), { timeout: 5000 }).catch(() => {});
    say(await shown(p, "#wifinow") && /家裡的 Wi-Fi/.test(await text(p, "#wifinames")) && /教室/.test(await text(p, "#wifinames")) && await shown(p, "#wificlear"),
        "顯示燈板裡現在有哪幾組（問 BPWIFI?）和「全部清掉」：「" + await text(p, "#wifinames") + "」");
    say(await rows(p) === 1 && (await p.$eval("#wifirows .wfssid", (el) => el.value)) === "" && (await p.$eval("#wifirows .wfpass", (el) => el.value)) === "",
        "成功後輸入框清掉（剩一組空的）");
    await idle(p);                     // 寫好、問完名稱之後還會順便問配對碼（2026-12-09）：等這一次整個做完
    st = await fsState(p);
    say(st.opened >= 1 && st.opened === st.closed, `用完把序列埠關掉（開 ${st.opened} 次、關 ${st.closed} 次）`);
    await shot(p, "wifi_written");

    console.log("── 密碼不留下來");
    const ls = await p.evaluate(() => JSON.stringify(Object.assign({}, localStorage)));
    say(!/homepass1/.test(ls), "localStorage 裡沒有密碼");
    say(!logs.some((l) => /homepass1/.test(l)), "console 沒有印出密碼");
    say(!/homepass1/.test(await text(p, "body")) && !(await p.$$eval("input", (a) => a.some((i) => i.value === "homepass1"))), "頁面上（狀態列、訊息、輸入框）都沒有密碼");

    console.log("── 燈板不收");
    await fill(p, [["n10", "password"]]);
    await setReplies(p, { "BPWIFI+": ["BPWIFI ERR 最多 10 組：燈板裡已經有 10 組，先清掉一些再加"] });
    await p.click("#wifiwrite");
    say(await msgWait(p, /最多 10 組/), "說燈板回的原因：「" + await text(p, "#wifimsg") + "」");
    say((await p.$eval("#wifirows .wfssid", (el) => el.value)) === "n10", "失敗時輸入框留著（可以改了再送）");

    console.log("── 燈板還沒進更新模式：每 3 秒重送");
    await setReplies(p, { "BPWIFI+": ["BPWIFI OK 3"], "BPWIFI?": ['BPWIFI LIST ["家裡的 Wi-Fi","教室","n10"]'] }, 1);
    const t0 = Date.now();
    await p.click("#wifiwrite");
    say(await msgWait(p, /等燈板|更新模式/, 2500), "等的時候提示怎麼進更新模式：「" + await text(p, "#wifimsg") + "」");
    const ok3 = await msgWait(p, /✓ 寫進燈板了/, 10000);
    const sec = (Date.now() - t0) / 1000;
    st = await fsState(p);
    say(ok3 && st.lines.filter((l) => l.startsWith("BPWIFI+ ")).length === 2 && sec > 2.5, `第一次沒回答，3 秒後重送一次就成功（${sec.toFixed(1)} 秒）`);

    console.log("── 全部清掉");
    await setReplies(p, { "BPWIFI-": ["BPWIFI OK 0"], "BPWIFI?": ["BPWIFI LIST []"] });
    s.dialogs.length = 0;
    await p.click("#wificlear");
    say(await msgWait(p, /清掉/), "清掉了：「" + await text(p, "#wifimsg") + "」");
    st = await fsState(p);
    say(st.lines.includes("BPWIFI-") && s.dialogs.length === 1, "先問一次、再送「BPWIFI-」");
    await p.waitForFunction(() => !/教室/.test(document.getElementById("wifinames").textContent), { timeout: 5000 }).catch(() => {});
    say(!/教室/.test(await text(p, "#wifinames")), "燈板裡的清單跟著更新：「" + await text(p, "#wifinames") + "」");

    console.log("── 配對碼（2026-12-09）：顯示、這一批同號提醒、改號、恢復、清除這一批的紀錄");
    {
      const board = (b) => p.evaluate((b) => { window.__fs.board = Object.assign({ code: null, old: false }, b); }, b);
      const pc = () => text(p, "#pcnow");
      const lines = async () => (await fsState(p)).lines;
      const readBoard = async () => { await idle(p); await p.evaluate(() => { window.__fs.lines = []; }); await p.click("#wifiread"); await idle(p); };
      await setReplies(p, { "BPWIFI?": ['BPWIFI LIST ["教室"]'] });
      await p.evaluate(() => localStorage.removeItem("babit.pairBatch"));
      await board({ auto: "4827", chip: "aaaa0001" });
      await readBoard();
      say(await shown(p, "#pcnow") && /這塊燈板的配對碼：\s*4827/.test(await pc()) && !/改過/.test(await pc()), "連上燈板後顯示「" + (await pc()).replace(/\s+/g, " ").trim() + "」");
      say((await lines()).includes("BPPAIR?"), "問燈板「BPPAIR?」（跟 Wi-Fi 一起問）");
      say(!(await shown(p, "#pcwarn")), "這一批的第一塊：沒有提醒");
      await readBoard();
      say(!(await shown(p, "#pcwarn")) && /1 塊/.test(await text(p, "#pcseen")), "同一塊燈板接兩次：不算撞號（這一批還是「" + await text(p, "#pcseen") + "」）");
      await board({ auto: "4827", chip: "bbbb0002" });
      await readBoard();
      const warn = await text(p, "#pcwarn");
      say(await shown(p, "#pcwarn") && /4827/.test(warn), "不同的燈板、同一個號碼：當場提醒「" + warn.trim() + "」");
      const sug = await p.$eval("#pcnew", (el) => el.value).catch(() => "");
      say(await shown(p, "#pcset") && /^\d{4}$/.test(sug) && sug !== "4827", "給改號的地方，預設帶這一批還沒用過的號碼：" + sug);
      await shot(p, "wifi_pair_clash");
      await p.click("#pcsave");
      await idle(p);
      say((await lines()).includes("BPPAIR " + sug), "送「BPPAIR " + sug + "」");
      say(new RegExp("配對碼：\\s*" + sug).test(await pc()) && /改過/.test(await pc()) && !(await shown(p, "#pcwarn")) && !(await shown(p, "#pcset")),
          "改好了：顯示新的號碼、標明改過的、提醒收起來「" + (await pc()).replace(/\s+/g, " ").trim() + "」");
      say(new RegExp(sug).test(await text(p, "#wifimsg")), "訊息：「" + await text(p, "#wifimsg") + "」");
      await board({ auto: "4827", chip: "aaaa0001" });
      await readBoard();
      say(!(await shown(p, "#pcwarn")) && /4827/.test(await pc()) && /2 塊/.test(await text(p, "#pcseen")), "第一塊再接一次：照樣 4827、不提醒（另一塊已經改號）");
      await p.click("#pcedit");
      say(await shown(p, "#pcset"), "沒有撞號也可以按「改號碼」");
      await p.$eval("#pcnew", (el) => { el.value = "１２３４"; });
      await p.click("#pcsave");
      await idle(p);
      say((await lines()).includes("BPPAIR 1234") && /1234/.test(await pc()) && /改過/.test(await pc()) && await shown(p, "#pcauto"),
          "手動改成 1234（全形數字也收）：顯示改過的、出現「恢復原本的號碼」");
      await p.evaluate(() => { window.__fs.lines = []; });
      await p.click("#pcedit");
      await p.$eval("#pcnew", (el, v) => { el.value = v; }, sug);
      await p.click("#pcsave");
      say(await msgWait(p, /這一批已經有/, 3000) && !(await lines()).some((l) => l.startsWith("BPPAIR ")), "改成這一批別塊燈板在用的號碼：不送、說明「" + await text(p, "#wifimsg") + "」");
      await p.$eval("#pcnew", (el) => { el.value = "12"; });
      await p.click("#pcsave");
      say(await msgWait(p, /4 位數字/, 3000) && !(await lines()).some((l) => l.startsWith("BPPAIR ")), "不是 4 位數字：不送「" + await text(p, "#wifimsg") + "」");
      await p.click("#pccancel");
      say(!(await shown(p, "#pcset")), "按「取消」收起來");
      await p.click("#pcauto");
      await idle(p);
      say((await lines()).includes("BPPAIR-") && /4827/.test(await pc()) && !/改過/.test(await pc()) && !(await shown(p, "#pcauto")),
          "恢復原本的號碼：送「BPPAIR-」、顯示 4827、不再標改過的");
      await board({ auto: "4827", code: sug, chip: "bbbb0002" });
      await readBoard();
      say(new RegExp(sug).test(await pc()) && /改過/.test(await pc()) && !(await shown(p, "#pcwarn")), "另一塊接上：顯示它改過的號碼 " + sug);
      await p.click("#pcauto");
      await idle(p);
      say(await shown(p, "#pcwarn") && /4827/.test(await text(p, "#pcwarn")), "它也恢復成 4827：又撞號了，當場提醒");
      const ls = await p.evaluate(() => localStorage.getItem("babit.pairBatch") || "");
      say(/aaaa0001/.test(ls) && /bbbb0002/.test(ls) && !/password|homepass/.test(ls), "這一批的紀錄存在瀏覽器（號碼＋晶片雜湊）：" + ls);
      await p.click("#pcforget");
      await sleep(200);
      const ls2 = await p.evaluate(() => localStorage.getItem("babit.pairBatch"));
      say(!(ls2 && /aaaa0001|bbbb0002/.test(ls2)) && !(await shown(p, "#pcwarn")) && /清掉/.test(await text(p, "#wifimsg")), "清除這一批的紀錄：「" + await text(p, "#wifimsg") + "」");
      await readBoard();
      say(!(await shown(p, "#pcwarn")) && /1 塊/.test(await text(p, "#pcseen")), "清除之後再接：不提醒（這一批只剩這一塊）");
      await board({ old: true });
      await readBoard();
      say(!(await shown(p, "#pcnow")) && /USB 上傳一次/.test(await text(p, "#wifimsg")), "舊的更新程式（不回 BPPAIR）：「" + await text(p, "#wifimsg") + "」");
      await board({ auto: "4827", chip: "aaaa0001" });
      await shot(p, "wifi_pair");
    }

    console.log("── 一行太長、等不到回答");
    await addRows(p, 9);
    const emoji = "😀".repeat(8), quotes = '"'.repeat(63);
    await fill(p, Array.from({ length: 10 }, () => [emoji, quotes]));
    await setReplies(p, {});
    await p.click("#wifiwrite");
    say(await msgWait(p, /太長/, 3000) && (await fsState(p)).lines.length === 0, "整行超過燈板一行的上限：不送、說太長「" + await text(p, "#wifimsg") + "」");
    for (let i = 0; i < 9; i++) await p.evaluate(() => { const d = document.querySelectorAll("#wifirows .wfdel"); d[d.length - 1].click(); });
    await fill(p, [["沒人回", "password"]]);
    await p.evaluate(() => window.__bpWifi.timing({ wait: 2500, resend: 1000 }));
    await p.click("#wifiwrite");
    say(await msgWait(p, /沒有回答|等不到/, 8000), "等不到燈板回答：「" + await text(p, "#wifimsg") + "」");
    await p.evaluate(() => window.__bpWifi.timing({}));

    console.log("── 關閉");
    await p.click("#wificlose");
    await sleep(200);
    const closed = { run: await box(p, "#run"), code: await box(p, "#code"), gallery: await box(p, "#gallery"), wifi: await box(p, "#wifi") };
    say(!(await p.$eval("#wifidlg", (d) => d.open)) && JSON.stringify(closed) === JSON.stringify(before), "按「關閉」：框收起來，其他元件還在原位");
    say(!logs.some((l) => /password|homepass1|aaaaaaaa/.test(l)), "整個過程 console 沒有出現任何密碼");
    say(errors.length === 0, "頁面沒有錯誤" + (errors.length ? "：" + errors.join("；") : ""));
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    await browser.close();
    const exited = station.exitCode !== null ? Promise.resolve() : new Promise((r) => station.once("exit", r));
    station.kill();
    await Promise.race([exited, sleep(5000)]);
    const rm = (f) => { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log("（清不掉 " + f + "：" + e.code + "）"); } };
    rm(path.join(__dirname, "tmp", String(PORT)));
    rm(tmp);
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
