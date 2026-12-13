// 工具頁的「無線上傳的代碼」輸入框（2026-12-09）：node station/test_ota_code_ui.js
// 自己開一個編譯站在 8925（沒開無線版，只用來給頁面），/ota/… 的回應由測試在瀏覽器裡攔下來假造：不用置物櫃、不用真的編韌體。
// 檢查：沒有代碼（askCode）時「無線上傳」照樣出現、第一次按先問代碼（樣子跟配對碼的輸入框一樣、長在動作列裡）、
// 點開時 #run、#code、#gallery 的位置不動、對／錯／連不上的訊息、對了才接著問配對碼與送出、之後不再問、
// 代碼不留在頁面上（輸入框清掉、不在狀態列、不印在 console、不存 localStorage）、送出時說代碼換了就再問、雲端版（askCode false）不出現
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const { createRequire } = require("module");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const PORT = 8925, STATION = `http://127.0.0.1:${PORT}`;
const GOOD = "class-code-9";

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = () => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port: PORT, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});

(async () => {
  if (await alive()) { console.log(`連接埠 ${PORT} 已經有編譯站在用`); process.exitCode = 2; return; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-code-ui-"));
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "",
      BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp }) });
  const browser = await puppeteer.launch({ headless: true });
  try {
    for (let i = 0; i < 60 && !(await alive()); i++) await sleep(300);
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    const errors = [], logs = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => logs.push(m.text()));
    const dialogs = [];
    page.on("dialog", (d) => { dialogs.push(d.message()); d.dismiss(); });
    // 假的 /ota/…：fake.config 是 /ota/config 的回應；/ota/code 照 fake.code 回（"good"：代碼對了才 ok、"down"：連不上）
    const fake = { config: { enabled: false, twoStage: true, askCode: true }, code: "good", codes: [], send: { ok: true, seq: 5, size: 400000 }, sent: [] };
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      const reply = (obj, status = 200) => r.respond({ status, contentType: "application/json; charset=utf-8", body: JSON.stringify(obj) });
      if (u.pathname === "/ota/config") return reply(fake.config);
      if (u.pathname === "/ota/code") {
        const body = r.postData() || "";
        fake.codes.push({ body, method: r.method() });
        if (fake.code === "down") return reply({ ok: false, error: "連不上置物櫃，代碼還沒存（ECONNREFUSED）：電腦有連網嗎？" });
        if (body.trim().toLowerCase() !== GOOD) return reply({ ok: false, error: "代碼不對，請跟老師確認" });
        fake.config = { enabled: true, twoStage: true, askCode: true };
        return reply({ ok: true });
      }
      if (u.pathname === "/ota/send") { fake.sent.push({ pair: u.searchParams.get("pair") }); return reply(fake.send); }
      if (u.pathname === "/ota/status") return reply({ ready: false, seq: 0, board: { state: "done", pct: 100, err: "", ago: 0 } });
      r.continue();
    });
    const shown = (sel) => page.$eval(sel, (el) => !el.hidden && el.offsetParent !== null).catch(() => false);
    const text = (sel) => page.$eval(sel, (el) => el.textContent).catch(() => "");
    const box = (sel) => page.$eval(sel, (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }).catch(() => null);
    const pos = async () => ({ run: await box("#run"), code: await box("#code"), gallery: await box("#gallery") });
    const typeCode = async (v) => { await page.$eval("#codein", (el, x) => { el.value = x; }, v); await page.click("#codeok"); await sleep(300); };
    const leaked = () => page.evaluate((c) => {
      const inStorage = Object.keys(localStorage).some((k) => String(localStorage.getItem(k)).toLowerCase().includes(c));
      return { text: document.body.innerText.toLowerCase().includes(c), storage: inStorage, title: (document.getElementById("pill").title || "").toLowerCase().includes(c) };
    }, GOOD);

    console.log("── 沒有代碼、可以輸入（askCode）");
    await page.goto(STATION, { waitUntil: "load" });
    await page.evaluate(() => { localStorage.removeItem("babit.pair"); });
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.__bpOta !== undefined, { timeout: 30000 });
    await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 10000 }).catch(() => {});
    say(await shown("#ota") && /無線上傳/.test(await text("#ota")), "「無線上傳」照樣出現");
    say(!(await shown("#codebox")) && !(await shown("#codenote")), "代碼輸入框一開始收著");

    console.log("── 第一次按：先問代碼");
    const pos0 = await pos();
    await page.click("#ota");
    await page.waitForFunction(() => !document.getElementById("codebox").hidden, { timeout: 5000 }).catch(() => {});
    const pos1 = await pos();
    say(await shown("#codebox") && await shown("#codenote") && /輸入無線上傳的代碼（請跟老師要）/.test(await text("#codenote")) && fake.sent.length === 0,
        "出現輸入框與說明「" + (await text("#codenote")).trim() + "」，還沒送出");
    say(JSON.stringify(pos0) === JSON.stringify(pos1), "點開代碼輸入框：#run、#code、#gallery 的位置大小都不變" + (JSON.stringify(pos0) === JSON.stringify(pos1) ? "" : "：" + JSON.stringify({ pos0, pos1 })));
    // 樣子跟配對碼的輸入框一樣：長在動作列裡（「無線上傳」右邊、同一行），不另外多一塊
    const cb = await box("#codebox"), ob = await box("#ota");
    say(cb && ob && cb.x >= ob.r - 2 && cb.y < ob.b && cb.b > ob.y && cb.h <= 46, "輸入框在「無線上傳」右邊、同一行（" + JSON.stringify(cb) + "）");
    const look = await page.evaluate(() => {
      const a = getComputedStyle(document.getElementById("codein")), b = getComputedStyle(document.getElementById("pairin"));
      return ["fontFamily", "fontSize", "backgroundColor", "color", "borderTopColor", "borderTopWidth", "borderRadius"].every((k) => a[k] === b[k]);
    });
    say(look, "輸入框的字型、底色、框線跟配對碼的一樣");
    say(!(await shown("#pairbox")) && !(await shown("#pair")), "問代碼的時候配對碼那一顆先收起來（不擠）");

    console.log("── 代碼不對");
    await typeCode("nope");
    say(await shown("#codebox") && await shown("#codeerr") && /代碼不對，請跟老師確認/.test(await text("#codeerr")), "不對：「" + (await text("#codeerr")) + "」，輸入框留著");
    say(fake.codes.length === 1 && fake.codes[0].method === "POST" && fake.codes[0].body === "nope", "POST /ota/code，內容就是輸入的代碼");
    say(fake.sent.length === 0, "沒有送出程式");

    console.log("── 連不上置物櫃");
    fake.code = "down";
    await typeCode(GOOD);
    say(await shown("#codebox") && /連不上置物櫃/.test(await text("#codeerr")) && !/代碼不對/.test(await text("#codeerr")), "連不上：「" + (await text("#codeerr")) + "」");
    fake.code = "good";

    console.log("── 代碼對：接著問配對碼、送出");
    await typeCode("  Class-Code-9 ");
    await page.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
    say(!(await shown("#codebox")) && !(await shown("#codenote")), "代碼對：輸入框收起來");
    say(await shown("#pairbox"), "接著問配對碼");
    say((await page.$eval("#codein", (el) => el.value)) === "", "輸入框清掉，不留代碼");
    await page.$eval("#pairin", (el) => { el.value = "4827"; });
    await page.click("#pairok");
    await page.waitForFunction(() => /上傳完成/.test(document.getElementById("otastat").textContent), { timeout: 15000 }).catch(() => {});
    say(fake.sent.length === 1 && fake.sent[0].pair === "4827", "送出 /ota/send?pair=4827（送了 " + fake.sent.length + " 次）");
    let l = await leaked();
    say(!l.text && !l.storage && !l.title && !logs.some((x) => x.toLowerCase().includes(GOOD)), "代碼不在頁面上、狀態列、localStorage、console " + JSON.stringify(l));

    console.log("── 之後不再問");
    const n = fake.codes.length;
    await page.click("#ota");
    await sleep(800);
    say(!(await shown("#codebox")) && fake.codes.length === n && fake.sent.length === 2, "第二次按：不問代碼，直接送出");
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 10000 }).catch(() => {});
    await page.click("#ota");
    await sleep(800);
    say(!(await shown("#codebox")) && fake.sent.length === 3, "重新整理之後（編譯站說 enabled）：也不再問");

    console.log("── 代碼被老師換掉：送出時說了，下一次按再問");
    fake.send = { ok: false, badCode: true, error: "無線上傳的代碼不對了（老師可能換了代碼）：請跟老師要新的代碼，再按一次「無線上傳」輸入" };
    await page.click("#ota");
    await page.waitForFunction(() => /代碼不對了/.test(document.getElementById("otastat").textContent), { timeout: 10000 }).catch(() => {});
    say(/代碼不對了/.test(await text("#otastat")), "送出失敗：「" + (await text("#otastat")) + "」");
    fake.send = { ok: true, seq: 6, size: 400000 };
    await page.click("#ota");
    await page.waitForFunction(() => !document.getElementById("codebox").hidden, { timeout: 5000 }).catch(() => {});
    say(await shown("#codebox"), "再按一次：先問新的代碼");
    await page.click("#codecancel");
    await sleep(200);
    say(!(await shown("#codebox")) && await shown("#pair") && await shown("#ota"), "取消：輸入框收起來，配對碼那一顆回來");

    // 1024 寬（程式區與預覽分左右兩欄、左欄只剩 444 px）：配對碼的框點開時，狀態那一行的說明會換行、程式區變矮（2026-12-08 起就是這樣）。
    // 代碼的框不能比它動得更多
    console.log("── 窄一點的視窗（1024 寬）：不比配對碼的框動得多");
    fake.config = { enabled: false, twoStage: true, askCode: true };
    await page.setViewport({ width: 1024, height: 800 });
    const moved = async (open, cancel, boxSel) => {
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 10000 }).catch(() => {});
      await sleep(300);
      await page.evaluate(() => window.scrollTo(0, 0));
      const a = await pos();
      await page.click(open);
      await page.waitForFunction((s) => !document.querySelector(s).hidden, { timeout: 5000 }, boxSel).catch(() => {});
      await page.evaluate(() => window.scrollTo(0, 0));
      const b = await pos();
      await page.click(cancel);
      return Math.abs(b.code.h - a.code.h) + Math.abs(b.run.y - a.run.y) + Math.abs(b.gallery.y - a.gallery.y);
    };
    const dPair = await moved("#pair", "#paircancel", "#pairbox"), dCode = await moved("#ota", "#codecancel", "#codebox");
    say(dCode <= dPair, `1024 寬：代碼的框讓其他元件動了 ${dCode} px，配對碼的框 ${dPair} px`);
    await page.setViewport({ width: 1400, height: 900 });

    console.log("── 雲端版（askCode false、沒有代碼）：不出現");
    fake.config = { enabled: false, twoStage: true, askCode: false };
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => window.__bpOta !== undefined, { timeout: 30000 });
    await sleep(800);
    say(!(await shown("#ota")) && !(await shown("#codebox")), "「無線上傳」不出現");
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
