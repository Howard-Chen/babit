// 工具頁的「📡 無線上傳」（puppeteer）：node station/test_ota_ui.js
// 自己開一個編譯站在 8959（沒開無線版，只用來給頁面），/ota/… 的回應由測試在瀏覽器裡攔下來假造：
// 不用置物櫃、不用真的編韌體。檢查按鈕什麼時候出現、配對碼怎麼問怎麼記、狀態文字一路怎麼變、什麼時候停止輪詢。
// 最後一段是兩段式的 USB 上傳（2026-12-09）：假的 esptool-js＋假的燈板（4 MB flash 在測試這邊），燈板上已經一樣的段落不重寫、
// 換燈板大小重寫更新程式、MD5 問不到（逾時、回的不對）全部照寫
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const { createRequire } = require("module");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const PORT = 8959, STATION = `http://127.0.0.1:${PORT}`;

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = () => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port: PORT, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});

(async () => {
  if (await alive()) { console.log(`連接埠 ${PORT} 已經有編譯站在用`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-ui-"));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "",
      BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp }) });
  const browser = await puppeteer.launch({ headless: true });
  try {
    for (let i = 0; i < 60 && !(await alive()); i++) await sleep(300);
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const dialogs = [];
    let acceptDialog = false;                       // 一次上傳全部會先問一次（confirm）：測試要按「確定」時打開
    page.on("dialog", (d) => { dialogs.push(d.message()); if (acceptDialog) d.accept(); else d.dismiss(); });
    // 配對碼：2026-12-08 改版起是動作列下面展開的輸入框（#pairbox），不是瀏覽器的輸入視窗
    const typePair = async (v) => {
      await page.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
      await page.$eval("#pairin", (el, x) => { el.value = x; }, v);
      await page.click("#pairok");
      await sleep(100);
    };
    // 假的 /ota/…：fake.enabled 決定有沒有開；status 依序回 fake.statuses，用完一直回最後一個
    const fake = { enabled: false, send: { ok: true, seq: 5, size: 400000 }, statuses: [], sent: [], polled: 0 };
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      const reply = (obj, status = 200) => r.respond({ status, contentType: "application/json; charset=utf-8", body: JSON.stringify(obj) });
      if (u.pathname === "/ota/config") return reply({ enabled: fake.enabled });
      if (u.pathname === "/ota/send") { fake.sent.push({ pair: u.searchParams.get("pair"), body: r.postData() }); return reply(fake.send); }
      if (u.pathname === "/ota/status") { fake.polled++; return reply(fake.statuses.length > 1 ? fake.statuses.shift() : fake.statuses[0]); }
      r.continue();
    });
    const shown = (sel) => page.$eval(sel, (el) => !el.hidden && el.offsetParent !== null).catch(() => false);
    const text = (sel) => page.$eval(sel, (el) => el.textContent);
    const waitText = (re, timeout = 15000) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("otastat").textContent), { timeout }, re.source)
      .then(() => true, () => false);

    console.log("── 編譯站沒開無線版");
    await page.goto(STATION, { waitUntil: "load" });
    await page.waitForFunction(() => window.__bpOta !== undefined, { timeout: 30000 });
    await sleep(500);
    say(!(await shown("#ota")) && !(await shown("#pair")), "「無線上傳」和配對碼都不出現");
    say(/^\S* ?USB 上傳$/.test(await text("#flash")) && !(await shown("#otabox")), "USB 那一顆叫「USB 上傳」（2026-12-06 巴特定，原本是「⚡ 燒錄到板子」）；#otabox 整塊收起來");

    console.log("── 有開");
    fake.enabled = true;
    await page.evaluate(() => localStorage.removeItem("babit.pair"));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 30000 }).catch(() => {});
    say(await shown("#ota") && await shown("#pair") && /無線上傳/.test(await text("#ota")), "出現「無線上傳」和配對碼標籤");
    say(await page.evaluate(() => { const n = document.getElementById("flash").nextElementSibling; return n.id === "otabox" && n.firstElementChild.id === "ota"; }),
        "放在 #otabox，就在「USB 上傳」旁邊");
    say((await text("#pair")) === "填入燈板配對碼", "還沒設配對碼：「" + await text("#pair") + "」");

    console.log("── 第一次按：先問配對碼，再送出，跟著進度");
    fake.statuses = [
      { ready: true, seq: 5, board: { state: "", pct: 0, err: "", ago: null } },
      { ready: true, seq: 5, board: { state: "waiting", pct: 0, err: "", ago: 1 } },
      { ready: true, seq: 5, board: { state: "downloading", pct: 37, err: "", ago: 0 } },
      { ready: true, seq: 5, board: { state: "downloading", pct: 37, err: "", ago: 0 } },
      { ready: false, seq: 0, board: { state: "done", pct: 100, err: "d1 ps=0 rssi=-60 ch=6 heap=90000 meta=150 conn=1800 n=300 read=5000 flash=9000 idle=2000 rpt=900 end=600", ago: 0 } },
    ];
    const code = await page.$eval("#code", (el) => el.value);
    await page.click("#ota");
    say(await shown("#pairbox") && /4 位數/.test(await text("#pairnote")) && /按住按鈕 1/.test(await text("#pairnote")) && fake.sent.length === 0,
        "第一次按：動作列下面展開「輸入燈板上的 4 位數」，還沒送出");
    await typePair("12");                          // 第一次答錯（不是 4 位數）：說明、框留著
    const askedAgain = await shown("#pairbox") && await shown("#pairerr") && /4 位數字/.test(await text("#pairerr"));
    await typePair("4827");
    say(await waitText(/等燈板/), "送出後：「" + await text("#otastat") + "」");
    say(askedAgain && !(await shown("#pairbox")) && dialogs.length === 0, "問配對碼（答錯說明、再輸入一次；輸入好就收起來）");
    say(await page.evaluate(() => localStorage.getItem("babit.pair")) === "4827" && (await text("#pair")) === "燈板 4827", "記在瀏覽器（babit.pair），標籤變成「燈板 4827」");
    say(fake.sent.length === 1 && fake.sent[0].pair === "4827" && fake.sent[0].body === code,
        "POST /ota/send?pair=4827，內容是編輯區的程式（送了 " + fake.sent.length + " 次、配對碼 " + (fake.sent[0] || {}).pair + "、內容 " + ((fake.sent[0] || {}).body || "").length + " 字／編輯區 " + code.length + " 字）");
    say(await waitText(/上傳中 37%/), "下載中：「" + await text("#otastat") + "」");
    say(await waitText(/上傳完成/), "完成：「" + await text("#otastat") + "」");
    say(/編譯與放進置物櫃 [\d.]+ 秒、等燈板 \d+ 秒、燈板下載 \d+ 秒/.test(await text("#otastat")), "完成那一行帶各段花了幾秒");
    say(/燈板回報：.*訊號 -60.*寫入 9\.0 秒/.test(await text("#otastat")), "也帶燈板自己量的那幾段");
    const n = fake.polled;
    await sleep(2500);
    say(fake.polled === n, `完成之後就不再問了（問了 ${n} 次）`);

    console.log("── 第二次按不再問；點標籤可以改");
    dialogs.length = 0;
    fake.statuses = [{ ready: true, seq: 6, board: { state: "failed", pct: 12, err: "sha256 不合", ago: 0 } }];
    await page.click("#ota");
    say(await waitText(/失敗.*sha256 不合/), "燈板回報失敗：「" + await text("#otastat") + "」");
    say(dialogs.length === 0 && !(await shown("#pairbox")), "已經記住配對碼：不再問");
    await page.click("#pair");
    say(await shown("#pairbox") && (await page.$eval("#pairin", (el) => el.value)) === "4827", "點「燈板 4827」：展開輸入框，裡面是原本的號碼");
    await typePair("1234");
    say((await text("#pair")) === "燈板 1234" && await page.evaluate(() => localStorage.getItem("babit.pair")) === "1234", "點標籤改成 1234");

    console.log("── 燈板一直沒來問：10 秒後提示怎麼進更新模式");
    fake.statuses = [{ ready: true, seq: 7, board: { state: "", pct: 0, err: "", ago: null } }];
    await page.click("#ota");
    say(await waitText(/等燈板/) && !/按鈕 1/.test(await text("#otastat")), "一開始只寫等燈板");
    say(await waitText(/按住燈板的按鈕 1 再插電，等最下面一排變綠色/, 16000), "超過 10 秒：「" + await text("#otastat") + "」");

    // 撞號偵測（2026-12-09 巴特定）：置物櫃看到兩塊不同的燈板同時用這個號碼在等，status 回 conflict。動作列下面那一行（學員看得到）
    // 提示找老師；標記拿掉之後回到原本的「等燈板」那一句；一般流程照舊（照樣每秒問、照樣等燈板）
    console.log("── 撞號：這個配對碼有兩塊燈板在等");
    const W8 = (conflict) => ({ ready: true, seq: 8, conflict, board: { state: "waiting", pct: 0, err: "", ago: 1 } });
    fake.statuses = [W8(false), W8(true), W8(true), W8(true), W8(false)];
    const waitStatus = (re, timeout = 15000) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById("status").textContent), { timeout }, re.source)
      .then(() => true, () => false);
    await page.click("#ota");
    say(await waitStatus(/這個配對碼現在有兩塊燈板在等，請找老師/), "置物櫃說撞號：動作列下面那一行「" + await text("#status") + "」");
    say(await page.$eval("#pill", (el) => el.dataset.state) === "wait", "狀態標籤照樣是等燈板（流程照舊）");
    say(await waitStatus(/等燈板 1234 來拿/), "標記拿掉之後：回到「" + await text("#status") + "」");

    console.log("── 編譯失敗、置物櫃不收");
    fake.send = { ok: false, log: "sketch.ino:3: error: 測試用的錯誤" };
    await page.click("#ota");
    say(await waitText(/編譯失敗/) && await shown("#logwrap") && /測試用的錯誤/.test(await text("#log")), "編譯失敗：錯誤訊息顯示在下方");
    fake.send = { ok: false, error: "置物櫃不收：代碼不對" };
    await page.click("#ota");
    say(await waitText(/失敗：置物櫃不收：代碼不對/), "其他失敗：說原因「" + await text("#otastat") + "」");

    // 記住輸入過的燈板（巴特 2026-12-14：手上三塊燈板，每次換都要重打配對碼）：標籤「燈板 4827」左邊貼一條窄的直條叉叉（忘掉這塊）、
    // 右邊貼一條窄的直條箭頭（換下一塊，輪流）。記在瀏覽器 babit.pairs（照第一次輸入的順序），目前這塊照舊是 babit.pair
    console.log("── 記住輸入過的燈板：左邊叉叉忘掉、右邊換下一塊");
    {
      const pairs = () => page.evaluate(() => JSON.parse(localStorage.getItem("babit.pairs") || "null"));
      const cur = () => page.evaluate(() => localStorage.getItem("babit.pair"));
      const rect = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height }; });
      const addPair = async (v) => { await page.click("#pair"); await typePair(v); };
      say(JSON.stringify(await pairs()) === '["4827","1234"]' && await cur() === "1234", "輸入過的兩塊都記住（babit.pairs " + JSON.stringify(await pairs()) + "），目前是 1234");
      say(await shown("#pairx") && await shown("#pairnext"), "兩塊以上：標籤左邊有叉叉、右邊有箭頭");
      const bx = await rect("#pairx"), bp = await rect("#pair"), bn = await rect("#pairnext");
      say(bx.w <= 18 && bn.w <= 18 && bx.h > bx.w * 1.5 && bn.h > bn.w * 1.5, `叉叉、箭頭是窄的直條（${Math.round(bx.w)}×${Math.round(bx.h)}、${Math.round(bn.w)}×${Math.round(bn.h)}）`);
      say(Math.abs(bx.r - bp.x) <= 1 && Math.abs(bp.r - bn.x) <= 1 && Math.abs(bx.y - bp.y) <= 1 && Math.abs(bx.b - bp.b) <= 1 && Math.abs(bn.y - bp.y) <= 1 && Math.abs(bn.b - bp.b) <= 1,
          "貼在標籤兩邊、跟標籤一樣高（連成一塊）");
      say(bn.r - bx.x <= 125, `整塊很小（寬 ${Math.round(bn.r - bx.x)}px）`);
      await page.click("#pairnext");
      say((await text("#pair")) === "燈板 4827" && await cur() === "4827", "按箭頭：換到 4827");
      await page.click("#pairnext");
      say((await text("#pair")) === "燈板 1234" && await cur() === "1234", "再按：回到 1234（輪流）");
      await addPair("6650");
      say(JSON.stringify(await pairs()) === '["4827","1234","6650"]' && (await text("#pair")) === "燈板 6650", "點標籤輸入新的 6650：加在最後、換過去");
      await addPair("4827");
      say(JSON.stringify(await pairs()) === '["4827","1234","6650"]' && (await text("#pair")) === "燈板 4827", "輸入記過的 4827：不重複記、順序不變、換過去");
      await page.click("#pairnext");
      await page.click("#pairnext");
      await page.click("#pairnext");
      say((await text("#pair")) === "燈板 4827", "三塊輪流一圈回到 4827");
      // 一次上傳全部（巴特 2026-12-24，老師用）：箭頭右邊再貼一條窄的直條「»」，同一份程式送進記住的每一塊燈板
      say(await shown("#pairall") && (await text("#pairall")).trim() === "»", "兩塊以上：箭頭右邊有「»」（一次上傳全部）");
      {
        const bn2 = await rect("#pairnext"), ba = await rect("#pairall");
        say(ba.w <= 18 && ba.h > ba.w * 1.5 && Math.abs(bn2.r - ba.x) <= 1 && Math.abs(ba.y - bn2.y) <= 1 && Math.abs(ba.b - bn2.b) <= 1,
            `「»」是窄的直條、貼在箭頭右邊（${Math.round(ba.w)}×${Math.round(ba.h)}）`);
      }
      const sentBefore = fake.sent.length, askedBefore = dialogs.length;
      await page.click("#pairall");
      await sleep(300);
      say(dialogs.length === askedBefore + 1 && /3 塊燈板/.test(dialogs[dialogs.length - 1]) && /4827、1234、6650/.test(dialogs[dialogs.length - 1]) && fake.sent.length === sentBefore,
          "按「»」先問要不要送給這 3 塊（寫出號碼）；按取消就不送（" + (dialogs[dialogs.length - 1] || "") + "）");
      fake.send = { ok: true, seq: 11, size: 400000 };
      fake.statuses = [{ ready: false, seq: 0, board: { state: "done", pct: 100, err: "", ago: 0 } }];
      acceptDialog = true;
      const codeNow = await page.$eval("#code", (el) => el.value);
      await page.click("#pairall");
      const allDone = await waitText(/3 塊燈板都上傳完成/);
      acceptDialog = false;
      const got = fake.sent.slice(sentBefore);
      say(got.map((x) => x.pair).join(",") === "4827,1234,6650" && codeNow.length > 0 && got.every((x) => x.body === codeNow),
          "按確定：同一份程式依序送給 4827、1234、6650（" + got.map((x) => x.pair).join(",") + "）");
      say(allDone && (await page.$eval("#pill", (el) => el.dataset.state)) === "done" && /3 塊燈板都上傳完成/.test(await text("#status")),
          "三塊都換好：綠色「上傳完成」，動作列下面寫「" + await text("#status") + "」");
      say((await text("#pair")) === "燈板 4827" && await cur() === "4827", "一次上傳全部不會換掉目前選的那塊（還是 4827）");
      await page.click("#pair");
      say(await shown("#pairbox") && !(await shown("#pairx")) && !(await shown("#pairnext")) && !(await shown("#pairall")), "打開輸入框時叉叉、箭頭、「»」跟著標籤收起來");
      await page.click("#paircancel");
      fake.send = { ok: true, seq: 9, size: 400000 };
      fake.statuses = [{ ready: false, seq: 0, board: { state: "done", pct: 100, err: "", ago: 0 } }];
      await page.click("#pairnext");
      const before = fake.sent.length;
      await page.click("#ota");
      say(await waitText(/上傳完成/) && fake.sent.length === before + 1 && fake.sent[before].pair === "1234", "換到 1234 再按無線上傳：送給 1234（" + (fake.sent[before] || {}).pair + "）");
      await page.click("#pairx");
      say((await text("#pair")) === "燈板 6650" && await cur() === "6650" && JSON.stringify(await pairs()) === '["4827","6650"]', "按叉叉：忘掉 1234，換到下一塊 6650（" + JSON.stringify(await pairs()) + "）");
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 30000 }).catch(() => {});
      say((await text("#pair")) === "燈板 6650" && await shown("#pairnext"), "重新整理：還記得 6650 和 4827");
      await page.click("#pairnext");
      say((await text("#pair")) === "燈板 4827", "按箭頭：6650 的下一塊回到 4827");
      await page.click("#pairx");
      say((await text("#pair")) === "燈板 6650" && await shown("#pairx") && !(await shown("#pairnext")) && !(await shown("#pairall")), "只剩一塊：留叉叉、沒有箭頭和「»」");
      await page.click("#pairx");
      say((await text("#pair")) === "填入燈板配對碼" && !(await shown("#pairx")) && !(await shown("#pairnext")) && !(await cur()) && JSON.stringify(await pairs()) === "[]",
          "全部忘掉：回到「填入燈板配對碼」，叉叉、箭頭都不出現");
      await page.evaluate(() => { localStorage.removeItem("babit.pairs"); localStorage.setItem("babit.pair", "4827"); });
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 30000 }).catch(() => {});
      say((await text("#pair")) === "燈板 4827" && await shown("#pairx") && !(await shown("#pairnext")), "舊版只記一個號碼的瀏覽器：那一塊照樣在、可以忘掉");
      for (const v of ["1001", "1002", "1003", "1004", "1005", "1006", "1007", "1008"]) await addPair(v);
      const p9 = await pairs();
      say(p9.length === 8 && p9[0] === "1001" && p9[7] === "1008" && (await text("#pair")) === "燈板 1008", "最多記 8 塊：再多就擠掉最早的（" + JSON.stringify(p9) + "）");
    }

    console.log("── 分段寫的函式（頁面裡的同一份）");
    const parts = await page.evaluate(() => window.__bpOta.usbParts(new Uint8Array(0x20000), true).map((p) => [p.address, p.data.length]));
    say(JSON.stringify(parts) === JSON.stringify([[0, 0x9000], [0xe000, 0x20000 - 0xe000]]), "usbParts：" + JSON.stringify(parts));
    say(errors.length === 0, "頁面沒有錯誤" + (errors.length ? "：" + errors.join("；") : ""));

    // USB 上傳前先問燈板（2026-12-09，巴特：每次都重寫 1.2 MB 的更新程式太慢）：每一段用 flashMd5sum 問燈板上同一個範圍，
    // 一樣的不寫；問不到一律照寫。另開一頁：esptool-js 換成假的，燈板的 4 MB flash 放在測試這邊（exposeFunction），
    // /compile/firmware 也在瀏覽器裡假造（更新程式用 repo 附的 8×8、16×16 兩份，作品從程式內容算出來），不用真的編
    console.log("── USB 上傳（兩段式）：燈板上已經是同一份的段落不重寫（假的燈板，不碰真的序列埠）");
    {
      const crypto = require("crypto");
      const { usbImage } = require("./ota.js");
      const UPD = {};
      for (const pn of [8, 16]) UPD[pn] = fs.readFileSync(path.join(__dirname, "updater", `updater-p${pn}.bin`));
      const hex = (alg, b) => crypto.createHash(alg).update(b).digest("hex");
      const flash = Buffer.alloc(0x400000, 0xff);               // 燈板的 flash：一開始全空（新的板子）
      const images = new Map();                                 // 假的編譯站：sha1(程式) → usbImage 組的映像
      const FAKE = `export class Transport {
  constructor() { this.reader = { cancel: async () => { window.__up.cancels++; }, releaseLock() {} }; }
  async setDTR() {}
  async setRTS() {}
  async disconnect() {}
}
export class ESPLoader {
  constructor() {}
  get chip() { return { CHIP_NAME: "ESP32-S3" }; }
  async main() {}
  async flashMd5sum(a, n) {
    window.__up.md5calls++;
    if (window.__up.mode === "silent") { await new Promise((r) => setTimeout(r, 200)); throw new Error("No serial data received."); }
    if (window.__up.mode === "garbage") return "";
    return window.__boardMd5(a, n);
  }
  async writeFlash(o) {
    window.__up.files = o.fileArray.map((f) => [f.address, f.data.length]);
    for (let i = 0; i < o.fileArray.length; i++) {
      const f = o.fileArray[i];
      o.reportProgress(i, 0, f.data.length);
      await window.__boardWrite(f.address, btoa(f.data));
      o.reportProgress(i, f.data.length, f.data.length);
    }
  }
}`;
      const up = await ctx.newPage();
      up.on("dialog", (d) => d.accept());                      // 8×8 的程式、選的是 16×16：「確定要上傳嗎」按確定
      const upErrors = [];
      up.on("pageerror", (e) => upErrors.push(e.message));
      await up.exposeFunction("__boardMd5", (a, n) => hex("md5", flash.subarray(a, a + n)));
      await up.exposeFunction("__boardWrite", (a, b64) => { Buffer.from(b64, "base64").copy(flash, a); return true; });
      await up.setRequestInterception(true);
      const json = (r, obj) => r.respond({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(obj) });
      up.on("request", (r) => {
        const u = new URL(r.url());
        if (u.pathname === "/vendor/esptool-bundle.js") return r.respond({ status: 200, contentType: "text/javascript; charset=utf-8", body: FAKE });
        if (u.pathname === "/ota/config") return json(r, { enabled: false, twoStage: true });     // 學員版：兩段式、沒有代碼
        if (u.pathname === "/compile/firmware") {
          const code = r.postData() || "";
          const pn = /^[ \t]*#[ \t]*define[ \t]+PANEL[ \t]+8\b/m.test(code) ? 8 : 16;
          const seed = crypto.createHash("sha256").update(code).digest();
          const app = Buffer.alloc(200000);
          for (let i = 0; i < app.length; i++) app[i] = seed[i % 32] ^ (i & 255);
          const img = usbImage(UPD[pn], app), key = hex("sha1", code);
          images.set(key, img);
          return json(r, { ok: true, key, ms: 5, size: img.bin.length, parts: img.parts });
        }
        if (u.pathname.startsWith("/firmware/")) {
          const img = images.get(u.pathname.slice("/firmware/".length));
          return img ? r.respond({ status: 200, contentType: "application/octet-stream", body: img.bin }) : r.respond({ status: 404, body: "" });
        }
        r.continue();
      });
      await up.goto(STATION, { waitUntil: "load" });
      await up.waitForFunction(() => window.__bpOta && window.__bpOta.twoStage() && /執行中/.test(document.getElementById("status").textContent), { timeout: 30000 });
      await up.evaluate(() => {
        const pick = () => Promise.resolve({});                 // 選到的序列埠：Transport 是假的，用不到
        if (navigator.serial) navigator.serial.requestPort = pick;
        else Object.defineProperty(navigator, "serial", { value: { requestPort: pick } });
      });
      // 燈板上是不是這份程式的映像（每一段都一個位元組不差）
      const onBoard = (code) => {
        const img = images.get(hex("sha1", code));
        let o = 0;
        return !!img && img.parts.every((p) => { const d = img.bin.subarray(o, o + p.size); o += p.size; return Buffer.compare(flash.subarray(p.address, p.address + p.size), d) === 0; });
      };
      const flashUp = async (code, mode = "ok") => {
        await up.evaluate((c, m) => {
          window.__up = { mode: m, files: null, md5calls: 0, cancels: 0 };
          document.getElementById("code").value = c;
          document.getElementById("fwstat").textContent = "";
        }, code, mode);
        await up.click("#flash");
        await up.waitForFunction(() => /燒錄完成|燒錄失敗/.test(document.getElementById("fwstat").textContent) && !document.getElementById("flash").disabled, { timeout: 60000 });
        return up.evaluate(() => Object.assign({ stat: document.getElementById("fwstat").textContent, pill: document.getElementById("pill").dataset.state }, window.__up));
      };
      const at = (files) => JSON.stringify((files || []).map(([a]) => "0x" + a.toString(16)));
      // 位址跟著 LAYOUT 走（2026-12-09 起作品在 0x10000、更新程式在 0x270000）
      const { LAYOUT } = require("./ota.js");
      const H = (n) => '"0x' + n.toString(16) + '"', UPA = H(LAYOUT.factory.offset), APA = H(LAYOUT.ota0.offset);
      const ALL = `["0x0","0x8000","0xe000",${UPA},${APA}]`;
      const P16 = (n) => `// 假的燈板測試 ${n}\nvoid setup() {}\nvoid loop() {}\n`;
      const P8 = (n) => `// 假的燈板測試 ${n}\n#define PANEL 8\nvoid setup() {}\nvoid loop() {}\n`;

      let r = await flashUp(P16("A"));
      say(/燒錄完成/.test(r.stat) && at(r.files) === ALL && onBoard(P16("A")) && !/跳過/.test(r.stat),
          "新的燈板（flash 全空）：五段都寫，寫完燈板上就是這一份：" + at(r.files) + "「" + r.stat + "」");
      r = await flashUp(P16("B"));
      say(/燒錄完成/.test(r.stat) && at(r.files) === `[${APA}]` && onBoard(P16("B")) && r.md5calls === 5,
          `同樣 16×16、換一份作品：五段都問過（${r.md5calls} 次），只寫作品：` + at(r.files));
      say(/更新程式已經是同一版，跳過/.test(r.stat) && r.pill === "done", "狀態文字看得出更新程式跳過：「" + r.stat + "」");
      r = await flashUp(P16("B"));
      say(/燒錄完成/.test(r.stat) && r.files === null && onBoard(P16("B")) && /全部跳過/.test(r.stat) && r.pill === "done",
          "同一份再上傳一次：一段都不寫，照樣完成：「" + r.stat + "」");
      flash.fill(0xff, 0xe000, 0x10000);                        // 燈板進過更新模式（按住按鈕 1 開機）：otadata 被清掉
      r = await flashUp(P16("C"));
      say(at(r.files) === `["0xe000",${APA}]` && onBoard(P16("C")) && /更新程式已經是同一版/.test(r.stat),
          "燈板進過更新模式（otadata 變了）：只寫 otadata 和作品，更新程式照樣跳過：" + at(r.files));
      r = await flashUp(P8("D"));
      say(/燒錄完成/.test(r.stat) && at(r.files) === `[${UPA},${APA}]` && onBoard(P8("D")) && !/更新程式已經是同一版/.test(r.stat),
          "換成 8×8 的程式：更新程式不一樣，重寫更新程式和作品（開機程式、分割表、otadata 跳過）：" + at(r.files) + "「" + r.stat + "」");
      r = await flashUp(P8("E"));
      say(at(r.files) === `[${APA}]` && onBoard(P8("E")) && /更新程式已經是同一版/.test(r.stat), "8×8 再換一份作品：只寫作品");
      r = await flashUp(P16("F"));
      say(at(r.files) === `[${UPA},${APA}]` && onBoard(P16("F")), "換回 16×16：重寫 16×16 的更新程式和作品：" + at(r.files));
      r = await flashUp(P16("G"), "silent");
      say(/燒錄完成/.test(r.stat) && at(r.files) === ALL && onBoard(P16("G")) && r.md5calls === 1 && r.pill === "done",
          `MD5 指令沒回應（逾時丟錯）：不再往下問（問了 ${r.md5calls} 次）、五段全部照寫、上傳照樣成功：` + at(r.files));
      say(r.cancels >= 1, "問 MD5 逾時之後換掉 esptool-js 讀序列埠的 reader（不然下一個指令的回應會被逾時那一次吃掉）");
      say(/問不到/.test(r.stat), "狀態文字說問不到、全部照寫：「" + r.stat + "」");
      r = await flashUp(P16("H"), "garbage");
      say(/燒錄完成/.test(r.stat) && at(r.files) === ALL && onBoard(P16("H")) && r.md5calls === 5 && r.cancels === 0,
          "MD5 回的東西不對（空字串）：五段全部照寫、上傳照樣成功：" + at(r.files));
      say(upErrors.length === 0, "USB 上傳那一頁沒有 JavaScript 錯誤" + (upErrors.length ? "：" + upErrors.join("；") : ""));
      await up.close();
    }
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    await browser.close();
    // 編譯站關掉之後，它叫起來的編譯程序可能還開著暫存檔：等它結束、清不掉的多試幾次（Windows 會回 EPERM），還是不行就留著，不算失敗
    // （原本只等 0.3 秒就刪，刪不掉會整個測試當掉、連結果都印不出來；跟 test_ui_revamp.js 同一種收尾）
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
