// 工具頁的歐巴助教（雲端版）操作驗收（puppeteer）：node station/test_ui_oba.js
// 自己開一個雲端模式的編譯站（8971）和假的歐巴助教（8972）再關掉；不用金鑰、不花錢。電腦要有工具鏈。
// 檢查（巴特 2026-12-06 起只有一個代碼）：網址帶 #c=課堂代碼、而且歐巴助教開著，全班都出現分頁；沒開、沒帶代碼就沒有；
// 分頁切換；對話跟著目前的作品（「正在改：…」、換作品重新開始、「重新開始對話」、空白作品，2026-12-08 改版取代
// 「我想要改這個範例」「重新建一個範例」）；送給歐巴的內容（目前的程式、尺寸、作品名稱、前面的對話，不送歐巴代碼）；
// 回來的程式放進編輯區並執行；編譯失敗自動帶回去修一次；錯誤訊息（這堂課額度用完、老師關掉了）；
// 切回這個分頁時重新問一次開了沒；不告訴學員有記問答
const { createRequire } = require("module");
const http = require("http"), path = require("path"), fs = require("fs");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");

const PORT = 8971, OBA_PORT = 8972, BASE = "http://127.0.0.1:" + PORT, CODE = "課堂abc";
const prog = (title, body) => `// ${title}\n// @desc 歐巴測試\n#define PANEL 16\n#include "BatoPixel.h"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n${body}\n  show();\n}\n`;
const FIRE = prog("煙火", "  dot(seconds() * 3, 2, RED);");
const BROKEN = prog("壞掉的", "  dott(1, 1, RED);");
const FIXED = prog("修好的", "  dot(1, 1, GREEN);");
const NEWONE = prog("新的", "  dot(5, 5, BLUE);");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 假的歐巴助教：記下收到的請求，照劇本回答；obaOn＝老師有沒有打開
const seen = [], script = [];
let obaOn = false;
const oba = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const send = (o) => { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(o)); };
    if (req.url === "/status") { send({ ok: true, enabled: obaOn }); return; }
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) {}
    seen.push({ oba: req.headers["x-babit-oba"], client: req.headers["x-babit-client"], body });
    if (!obaOn) { send({ ok: false, off: true, error: "歐巴現在沒有開（上課時老師才會打開），請找老師" }); return; }
    const next = script.shift() || { ok: false, error: "劇本沒有寫到這一步" };
    const { delay = 0, ...o } = next;                 // delay：假裝歐巴想了這麼久（毫秒）
    setTimeout(() => send(o), delay);
  });
});
const alive = (port) => new Promise((resolve) => {
  const r = http.get(`http://127.0.0.1:${port}/version`, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});

(async () => {
  if (await alive(PORT)) { console.log(`連接埠 ${PORT} 已經有編譯站在用：先關掉再跑`); process.exitCode = 2; return; }
  await new Promise((r) => oba.listen(OBA_PORT, "127.0.0.1", r));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "cloud", BATOPIXEL_ORIGINS: "",
      BATOPIXEL_CLASS_CODE: CODE, BATOPIXEL_FW_SLOTS: "1", BATOPIXEL_PREVIEW_SLOTS: "2", BATOPIXEL_BEAT_MS: "300",
      BATOPIXEL_OBA_URL: `http://127.0.0.1:${OBA_PORT}` }),
    stdio: ["ignore", "ignore", "inherit"] });
  let browser = null;
  try {
    for (let i = 0; i < 60 && !(await alive(PORT)); i++) await sleep(300);
    if (!(await alive(PORT))) { say(false, "編譯站沒有啟動"); return; }
    browser = await puppeteer.launch({ headless: true });
    // ready＝等到範例載入、執行中（沒帶課堂代碼的話編譯站要代碼，等不到，只等歐巴助教問完開了沒）
    const open = async (hash, { answers = [], ready = true, before = null } = {}) => {
      const page = await (await browser.createBrowserContext()).newPage();
      await page.setViewport({ width: 1400, height: 900 });
      const s = { page, dialogs: [], errors: [] };
      page.on("dialog", (d) => { s.dialogs.push(d.message()); if (d.type() === "prompt") { const a = answers.length ? answers.shift() : null; if (a === null) d.dismiss(); else d.accept(a); } else d.accept(); });
      page.on("pageerror", (e) => s.errors.push(e.message));
      if (before) await page.evaluateOnNewDocument(before);
      await page.goto(BASE + "/" + hash, { waitUntil: "load" });
      if (ready) await page.waitForFunction(() => window.__bp && window.__bp.mod && /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 });
      else await page.waitForFunction(() => window.__bpOba && window.__bpOba.checked, { timeout: 30000 });
      await sleep(500);
      return s;
    };
    const visible = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const shown = (page, sel) => page.$eval(sel, (el) => !el.hidden && el.offsetParent !== null).catch(() => false);
    const text = (page, sel) => page.$eval(sel, (el) => el.textContent).catch(() => "");
    const editor = (page) => page.$eval("#code", (el) => el.value);
    const bubbles = (page) => page.$$eval("#obalog .bub", (els) => els.map((e) => e.className.replace("bub ", "") + "：" + e.textContent));
    const say1 = async (page, msg) => {
      await page.$eval("#obamsg", (el, v) => { el.value = v; }, msg);
      await page.focus("#obamsg");
      await page.keyboard.press("Enter");
    };
    const waitIdle = (page) => page.waitForFunction(() => !document.getElementById("obasend").disabled, { timeout: 120000 });

    console.log("── 歐巴助教沒開（老師還沒打開）：畫面跟現在一樣");
    const A = await open("#c=" + encodeURIComponent(CODE));
    say(!(await shown(A.page, "#tabs")) && (await shown(A.page, "#code")) && (await shown(A.page, "#workname")), "帶著課堂代碼也沒有分頁，程式區、作品名稱照常");

    obaOn = true;
    console.log("── 沒帶代碼打開工具頁：沒有歐巴助教");
    const N = await open("", { ready: false });
    say(!(await shown(N.page, "#tabs")), "網址沒有 #c=、瀏覽器也沒記過代碼：沒有分頁");

    console.log("── 歐巴助教開著、網址帶 #c=課堂代碼：全班都有歐巴助教");
    // 舊版的連結（#c=…&o=…）記過歐巴代碼：開頁時清掉，不再用
    const B = await open("#c=" + encodeURIComponent(CODE), { before: () => { if (window === window.top) localStorage.setItem("babit.obaCode", "舊的歐巴碼"); } });   // 只在工具頁本身做（evaluateOnNewDocument 也會在預覽的沙箱 iframe 裡跑）
    const p = B.page;
    say(await shown(p, "#tabs"), "出現分頁「程式／歐巴助教」（只靠課堂代碼）");
    say((await p.evaluate(() => location.hash)) === "" && (await p.evaluate(() => localStorage.getItem("babit.classCode"))) === CODE,
        "課堂代碼記在瀏覽器裡、從網址列拿掉");
    say((await p.evaluate(() => localStorage.getItem("babit.obaCode"))) === null, "舊版記下的歐巴代碼清掉了");
    say(!(await p.$("#obaedit")) && !(await p.$("#obanew")), "沒有「我想要改這個範例」「重新建一個範例」（對話跟著目前的作品）");
    await p.click("#taboba");
    say(!(await shown(p, "#code")) && (await shown(p, "#oba")) && (await shown(p, "#run")) && (await shown(p, "#flash")) && (await shown(p, "#gallery")),
        "切到歐巴助教：程式區換成對話，執行、燒錄、範例區照舊在下面");
    say(!(await p.$("#obanote")) && !/老師看得到/.test(await text(p, "body")), "不告訴學員有記問答（巴特 2026-12-06：記，但不在分頁上說）");
    await p.click("#tabcode");
    say((await shown(p, "#code")) && !(await shown(p, "#oba")), "切回程式：程式區回來");

    console.log("── 對話跟著目前的作品");
    const lit = await p.$eval(".card.on .cname", (el) => el.textContent);
    const before = await editor(p);
    await p.click("#taboba");
    say(await shown(p, "#oba") && (await text(p, "#obawork")) === "正在改：" + lit, `切到歐巴助教，最上面寫「正在改：${lit}」`);
    script.push({ ok: true, reply: "做好了：旋鈕調密度。", code: FIRE, usd: 0.1 });
    await say1(p, "改成放煙火");
    await waitIdle(p);
    let q = seen[seen.length - 1].body || {};
    say(!seen[seen.length - 1].oba && q.message === "改成放煙火" && q.code === before && q.size === 16 && q.example === lit &&
        Array.isArray(q.history) && q.history.length === 0, "送給歐巴：學員的話、編輯區的程式、尺寸 16、正在改的範例，還沒有前面的對話");
    await p.waitForFunction((c) => window.__bp.code === c, { timeout: 120000 }, FIRE);
    const bs = await bubbles(p);
    say(bs.some((b) => b === "me：改成放煙火") && bs.some((b) => b.startsWith("oba：做好了")), "對話裡有學員的話和歐巴的回覆（" + bs.slice(-2).join("｜") + "）");
    say((await editor(p)) === FIRE && /執行中/.test(await text(p, "#status")), "歐巴的程式放進編輯區、自動執行");
    say((await p.$eval(".card.on .cname", (el) => el.textContent)) === lit && (await shown(p, "#dirty")) && /存成我的範例/.test(await text(p, "#save")),
        "範例卡片照樣亮著、標「改過」（歐巴不會蓋掉範例；要留就自己按「存成我的範例」）");
    say(!(await text(p, "#obalog")).includes("#include"), "程式不貼在對話裡");

    console.log("── 接著說：帶上前面的對話");
    script.push({ ok: true, reply: "好了，火花留比較久。", code: FIRE.replace("3, 2", "4, 2"), usd: 0.1 });
    await say1(p, "火花留久一點");
    await waitIdle(p);
    q = seen[seen.length - 1].body || {};
    say(q.code === FIRE && q.history.length === 2 && q.history[0].role === "user" && q.history[0].text === "改成放煙火" &&
        q.history[1].role === "assistant" && q.history[1].text.startsWith("做好了"), "送的是目前的程式＋前面一來一回的對話");

    console.log("── 編譯失敗：自動帶錯誤訊息回去修一次");
    script.push({ ok: true, reply: "加上會動的點。", code: BROKEN, usd: 0.1 }, { ok: true, reply: "修好了。", code: FIXED, usd: 0.1 });
    const n0 = seen.length;
    await say1(p, "加一個會動的點");
    await p.waitForFunction((c) => window.__bp.code === c, { timeout: 120000 }, FIXED);
    await waitIdle(p);
    const fixReq = (seen[n0 + 1] || {}).body || {};
    say(seen.length === n0 + 2 && fixReq.message === "" && /dott/.test(fixReq.fix || "") && fixReq.code === BROKEN, "第二個請求只有錯誤訊息和壞掉的程式，請歐巴照著修");
    say((await editor(p)) === FIXED && /執行中/.test(await text(p, "#status")), "修好的程式放進編輯區、執行中");
    say((await bubbles(p)).some((b) => /編譯失敗/.test(b)), "對話裡說明編譯失敗、請歐巴修");

    console.log("── 歐巴說不行");
    script.push({ ok: false, error: "歐巴不能回答這個，換個說法試試看" });
    await say1(p, "幫我寫作業");
    await waitIdle(p);
    say((await bubbles(p)).some((b) => b === "err：歐巴不能回答這個，換個說法試試看") && (await editor(p)) === FIXED, "錯誤用紅字顯示，編輯區不動");

    console.log("── 只是問問題（code 是空的）");
    script.push({ ok: true, reply: "按鈕 1 在上緣左邊。", code: "", usd: 0.01 });
    await say1(p, "按鈕 1 在哪？");
    await waitIdle(p);
    say((await editor(p)) === FIXED, "沒有程式：編輯區不動");

    console.log("── 重新開始對話");
    await p.click("#obareset");
    say((await bubbles(p)).length === 0 && (await text(p, "#obawork")) === "正在改：" + lit && (await editor(p)) === FIXED, "對話清掉，還是在改同一個作品，程式不變");
    script.push({ ok: true, reply: "好。", code: "", usd: 0.01 });
    await say1(p, "現在是什麼顏色");
    await waitIdle(p);
    q = seen[seen.length - 1].body || {};
    say(q.code === FIXED && q.history.length === 0, "重新開始後：送目前的程式，不帶前面的對話");

    console.log("── 換作品（空白作品）：先問要不要存，對話重新開始");
    B.dialogs.length = 0;
    await p.click("#cards .card.blank");
    await p.waitForFunction(() => /^\/\/ 我的作品/.test(window.__bp.code || ""), { timeout: 120000 }).catch(() => {});
    say(B.dialogs.length === 1 && /還沒存/.test(B.dialogs[0]), "改過還沒存：先問一次（" + (B.dialogs[0] || "沒有問") + "）");
    say((await bubbles(p)).length === 0 && (await text(p, "#obawork")) === "正在改：空白作品", "對話重新開始，「正在改：空白作品」");
    const blank = await editor(p);
    script.push({ ok: true, reply: "做了一顆藍點。", code: NEWONE, usd: 0.1 });
    await say1(p, "做一顆藍色的點");
    await waitIdle(p);
    q = seen[seen.length - 1].body || {};
    say(q.code === blank && q.example === "空白作品" && q.history.length === 0, "第一個請求帶空白作品的骨架、作品名稱「空白作品」，沒有前面的對話");
    await p.waitForFunction((c) => window.__bp.code === c, { timeout: 120000 }, NEWONE);
    script.push({ ok: true, reply: "變大了。", code: NEWONE, usd: 0.1 });
    await say1(p, "大一點");
    await waitIdle(p);
    q = seen[seen.length - 1].body || {};
    say(q.code === NEWONE && q.history.length === 2, "之後就照目前的程式接著改");

    console.log("── 等歐巴的時候：看得出還在想（巴特 2026-12-24）");
    const waitText = () => p.$$eval("#obalog .bub.wait", (els) => els.map((e) => e.textContent));
    script.push({ ok: true, reply: "想好了。", code: "", usd: 0.1, delay: 3600 });
    await say1(p, "想久一點");
    await sleep(300);
    const w0 = await waitText();
    await sleep(2300);
    const w1 = await waitText();
    say(w0.length === 1 && w0[0] === "歐巴想了 0 秒，通常要一分鐘" && w1.length === 1 && w1[0] === "歐巴想了 2 秒，通常要一分鐘", "秒數一直往上加：「" + w0 + "」→「" + w1 + "」");
    await waitIdle(p);
    await sleep(1200);
    say((await waitText()).length === 0, "回答來了：等待那一行收掉");

    console.log("── 這堂課的額度用完了");
    const before2 = await editor(p);
    script.push({ ok: false, budget: true, error: "這堂課歐巴的額度用完了，請找老師。寫程式、執行、上傳到燈板都照常可以用" });
    await say1(p, "再大一點");
    await waitIdle(p);
    say((await bubbles(p)).some((b) => /^err：這堂課歐巴的額度用完了/.test(b)) && (await editor(p)) === before2, "那句話用紅字顯示在對話裡，編輯區不動");
    say(!B.dialogs.some((d) => /歐巴代碼/.test(d)), "從頭到尾沒有問歐巴代碼");

    console.log("── 老師關掉歐巴助教（下課）");
    obaOn = false;
    await say1(p, "還在嗎");
    await waitIdle(p);
    say((await bubbles(p)).some((b) => /^err：歐巴現在沒有開/.test(b)), "問了：對話裡說歐巴助教沒有開");
    await visible(p);
    await p.waitForFunction(() => document.getElementById("tabs").hidden, { timeout: 10000 }).catch(() => {});
    say(!(await shown(p, "#tabs")) && (await shown(p, "#code")), "切回這個分頁（visibilitychange）時重新問：分頁收起來，回到程式區");
    obaOn = true;
    await visible(p);
    await p.waitForFunction(() => !document.getElementById("tabs").hidden, { timeout: 10000 }).catch(() => {});
    say(await shown(p, "#tabs"), "老師又打開：切回分頁時分頁回來（不用重新整理）");

    const errs = A.errors.concat(N.errors, B.errors);
    say(!errs.length, "頁面沒有 JavaScript 錯誤" + (errs.length ? "：" + errs.join("；") : ""));
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.message) || e).split("\n")[0]);
  } finally {
    if (browser) await browser.close();
    station.kill();
    oba.close();
    await sleep(300);
    fs.rmSync(path.join(__dirname, "tmp", String(PORT)), { recursive: true, force: true });
    for (const f of fs.readdirSync(path.join(__dirname, "tmp"))) if (f.startsWith(PORT + ".fw")) fs.rmSync(path.join(__dirname, "tmp", f), { recursive: true, force: true });
  }
  console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
