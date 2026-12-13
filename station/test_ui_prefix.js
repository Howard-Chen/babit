// 工具頁放在網址前綴底下的驗收（puppeteer）：node station/test_ui_prefix.js
// 2026-12-13 起雲端版的工具頁在 https://bato.tw/babit/online/：官網的 Worker 把 /babit/online/… 去掉前綴轉給上課主機。
// 這支測試自己開一個雲端模式的編譯站（8914）和一個學 Worker 的假代理（8915，只轉 /babit/online/…，其他一律 404），
// 用瀏覽器從 http://127.0.0.1:8915/babit/online/ 打開工具頁，做一輪載入、執行、編譯、USB 上傳、無線上傳、歐巴助教、匯出、匯入、
// 存成我的範例、換範例、除錯模式、複製給 AI 的說明，記下頁面送出的每一個請求：沒有一個是從網站根目錄開始的。
// 無線上傳與歐巴助教的回應由假代理直接回（只看工具頁的請求送到哪裡，不測置物櫃與歐巴助教本身）。
// 另外測：舊網址（通道的網域）存在瀏覽器裡的「我的範例」與草稿，在新網址第一次打開時搬過來（交接頁 /handoff）。
// 不用先啟動編譯站；電腦要有工具鏈。puppeteer 的來源跟 test_ui.js 一樣。
const { createRequire } = require("module");
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");
const { packSketch } = require("./arduino_export.js");

const SP = Number(process.env.BATOPIXEL_PREFIX_STATION_PORT) || 8914, PP = Number(process.env.BATOPIXEL_PREFIX_PROXY_PORT) || 8915;
const PREFIX = "/babit/online", SITE = "http://127.0.0.1:" + PP, TOOL = SITE + PREFIX + "/", OLD = "http://127.0.0.1:" + SP;
const CODE = "前綴abc123";

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (port) => new Promise((resolve) => {
  const r = http.get({ host: "127.0.0.1", port, path: "/version", agent: false }, (res) => { res.resume(); resolve(true); });
  r.on("error", () => resolve(false));
});

// 學 Worker 的假代理：/babit/online/… 去掉前綴轉給編譯站（拿掉 cookie、加 X-Babit-Via、Host 換成編譯站的），回應原樣回
const outside = [], fakeHits = [];
function startProxy() {
  const json = (s, obj) => { s.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }); s.end(JSON.stringify(obj)); };
  const FAKE = {                                           // 無線上傳、歐巴助教：只看請求送到哪，回應假的
    "/ota/config": () => ({ enabled: true, twoStage: true, askCode: false }),
    "/ota/send": () => ({ ok: true, seq: 1, size: 1000 }),
    "/ota/status": () => ({ ready: false, seq: 0, board: { state: "done", pct: 100, err: "", ago: 0 } }),
    "/oba/status": () => ({ ok: true, enabled: true }),
    "/oba/chat": () => ({ ok: true, reply: "好的，我看看。" }),
  };
  const server = http.createServer((q, s) => {
    const u = new URL(q.url, SITE);
    if (u.pathname === PREFIX) { s.writeHead(301, { Location: PREFIX + "/" + u.search }); s.end(); return; }
    if (!u.pathname.startsWith(PREFIX + "/")) { outside.push(q.method + " " + q.url); q.resume(); s.writeHead(404); s.end("not found"); return; }
    const rest = q.url.slice(PREFIX.length), p = rest.split("?")[0];
    if (FAKE[p]) { fakeHits.push(p); q.resume(); q.on("end", () => json(s, FAKE[p]())); return; }
    const h = Object.assign({}, q.headers, { host: "127.0.0.1:" + SP, "x-babit-via": "bato.tw" });
    delete h.cookie;
    const up = http.request({ host: "127.0.0.1", port: SP, method: q.method, path: rest, headers: h, agent: false }, (r) => {
      const rh = Object.assign({}, r.headers, { "x-robots-tag": "noindex" });
      delete rh["set-cookie"];
      s.writeHead(r.statusCode, rh);
      r.pipe(s);
    });
    up.on("error", () => { if (!s.headersSent) s.writeHead(502); s.end(); });
    q.pipe(up);
  });
  return new Promise((resolve) => server.listen(PP, "127.0.0.1", () => resolve(server)));
}

(async () => {
  if ((await alive(SP)) || (await alive(PP))) {
    console.log(`連接埠 ${SP} 或 ${PP} 已經有人在用：換沒人用的再跑，例如 BATOPIXEL_PREFIX_STATION_PORT=8916 BATOPIXEL_PREFIX_PROXY_PORT=8918 node station/test_ui_prefix.js`);
    process.exitCode = 2;
    return;
  }
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(SP), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "cloud",
      BATOPIXEL_ORIGINS: OLD, BATOPIXEL_PUBLIC_URL: TOOL, BATOPIXEL_CLASS_CODE: CODE, BATOPIXEL_BEAT_MS: "300", BABIT_OTA_URL: "off" }),
    stdio: ["ignore", "ignore", "inherit"] });
  const proxy = await startProxy();
  let browser = null;
  const zipFile = path.join(os.tmpdir(), `babit_prefix_${process.pid}.zip`);
  try {
    for (let i = 0; i < 60 && !(await alive(SP)); i++) await sleep(300);
    if (!(await alive(SP))) { say(false, "編譯站沒有啟動"); return; }
    browser = await puppeteer.launch({ headless: true });

    console.log("── 從 " + TOOL + " 打開，做一輪所有動作");
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    const reqs = [], errors = [];
    page.on("request", (r) => reqs.push(r.url()));
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (d) => { if (d.type() === "prompt") d.accept(CODE); else d.accept(); });
    // 假的 Web Serial：「USB 上傳」照常出現；選序列埠時當成學員按了取消（韌體已經下載了，看得到請求）
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, "serial", { configurable: true, value: {
        requestPort: () => Promise.reject(new DOMException("沒有選", "NotFoundError")), getPorts: async () => [],
        addEventListener() {}, removeEventListener() {} } });
    });
    const running = () => page.waitForFunction(() => /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 });
    const saw = (sub) => reqs.some((u) => u.startsWith(SITE + PREFIX + "/" + sub));
    const waitReq = async (sub, timeout = 60000) => {
      for (let t = 0; t < timeout && !saw(sub); t += 200) await sleep(200);
      return saw(sub);
    };
    await page.goto(TOOL + "#c=" + encodeURIComponent(CODE), { waitUntil: "load" });
    await running();
    say(await page.evaluate(() => location.pathname + location.hash) === PREFIX + "/", "打開了，網址列還是 " + PREFIX + "/（#c= 讀完就拿掉）");
    await page.waitForFunction(() => window.__bpFw && window.__bpFw.key, { timeout: 180000 }).catch(() => {});
    say(saw("compile/firmware"), "執行之後在背景編韌體");

    // 換一個範例
    await page.evaluate(() => { const c = [...document.querySelectorAll("#cards .card:not(.blank)")][1]; if (c) c.click(); });
    await running();
    say(saw("example?id="), "換範例：讀範例的程式");

    // USB 上傳（假的序列埠：下載韌體之後選序列埠時取消）
    await page.click("#flash");
    say(await waitReq("firmware/", 180000), "USB 上傳：下載編好的韌體");

    // 無線上傳
    await page.waitForFunction(() => !document.getElementById("ota").hidden, { timeout: 10000 }).catch(() => {});
    await page.click("#ota");
    await page.waitForFunction(() => !document.getElementById("pairbox").hidden, { timeout: 5000 }).catch(() => {});
    await page.$eval("#pairin", (el) => { el.value = "4827"; });
    await page.click("#pairok");
    say(await waitReq("ota/status", 30000) && fakeHits.includes("/ota/send"), "無線上傳：送出、問進度");

    // 歐巴助教
    await page.waitForFunction(() => !document.getElementById("taboba").hidden, { timeout: 10000 }).catch(() => {});
    await page.click("#taboba");
    await page.$eval("#obamsg", (el) => { el.value = "可以幫我看一下嗎"; });
    await page.focus("#obamsg");
    await page.keyboard.press("Enter");
    say(await waitReq("oba/chat", 20000), "歐巴助教：問一句");
    await page.click("#tabcode");

    // 匯出、匯入
    await page.click("#exexport");
    say(await waitReq("export/arduino", 30000), "匯出 Arduino 資料夾");
    fs.writeFileSync(zipFile, packSketch({ name: "prefix_test", code: await page.$eval("#code", (el) => el.value), title: "前綴測試" }));
    const input = await page.$("#eximportfile");
    await input.uploadFile(zipFile);
    say(await waitReq("import/arduino", 30000), "匯入 zip");
    say(await waitReq("examples/check", 30000), "存成我的範例前問編譯站名稱能不能用（匯入的作品存進瀏覽器）");

    // 複製給 AI 的說明、除錯模式（載入零件檢查）
    await page.click("#aiguide");
    say(await waitReq("ai-guide", 10000), "複製給 AI 的說明");
    await page.click("#debug");
    say(await waitReq("debug-sketch", 10000), "除錯模式：載入零件檢查程式");
    await sleep(1500);

    console.log("── 頁面送出的請求");
    // /favicon.ico 是瀏覽器自己去要的（不是工具頁送的；在 bato.tw 上拿到的是官網的圖示）
    const mine = reqs.filter((u) => u.startsWith(SITE + "/") && u !== SITE + "/favicon.ico");
    const root = mine.filter((u) => !u.startsWith(SITE + PREFIX + "/"));
    say(root.length === 0, `送到這個網站的 ${mine.length} 個請求都在 ${PREFIX}/ 底下` + (root.length ? "：從根目錄開始的有 " + [...new Set(root)].slice(0, 8).join("、") : ""));
    const strays = outside.filter((x) => x !== "GET /favicon.ico");
    say(strays.length === 0, "假代理沒有收到 " + PREFIX + "/ 以外的請求（瀏覽器自己要的 /favicon.ico 不算）" + (strays.length ? "：" + strays.slice(0, 8).join("、") : ""));
    const kinds = ["vendor/esptool-bundle.js", "version", "examples?size=", "thumb?id=", "compile/preview", "ota/config", "oba/status"];
    const miss = kinds.filter((k) => !saw(k));
    say(miss.length === 0, "開頁會用到的都經過前綴（" + kinds.join("、") + "）" + (miss.length ? "：沒看到 " + miss.join("、") : ""));
    say(errors.length === 0, "頁面沒有錯誤" + (errors.length ? "：" + errors.slice(0, 3).join("／") : ""));
    await ctx.close();

    console.log("── 舊網址（通道的網域）存在瀏覽器裡的「我的範例」與草稿：新網址第一次打開時搬過來");
    {
      const c2 = await browser.createBrowserContext();
      const p2 = await c2.newPage();
      await p2.setViewport({ width: 1400, height: 900 });
      const r2 = [], e2 = [];
      p2.on("request", (r) => r2.push(r.url()));
      p2.on("pageerror", (e) => e2.push(e.message));
      p2.on("dialog", (d) => { if (d.type() === "prompt") d.accept(CODE); else d.accept(); });
      const OLDPROG = "// 舊網址的作品\n// @desc 搬家測試\n#define PANEL 16\n#include \"BatoPixel.h\"\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  dot(1, 1, BLUE);\n  show();\n}\n";
      const DRAFT = OLDPROG.replace("dot(1, 1, BLUE);", "dot(2, 2, GREEN);   // 舊網址的草稿");
      // 舊網址的頁面（直接開 / 會被轉到新網址，所以在 /version 這一頁上寫）：舊版工具頁存資料的樣子（IndexedDB babit、localStorage babit.draft）
      const seed = (name, draft) => p2.evaluate((name, code, draft) => new Promise((ok, no) => {
        if (draft) localStorage.setItem("babit.draft", JSON.stringify({ code: draft, loaded: "", id: null }));
        const q = indexedDB.open("babit", 1);
        q.onupgradeneeded = () => q.result.createObjectStore("examples", { keyPath: "key" });
        q.onsuccess = () => {
          const tx = q.result.transaction("examples", "readwrite");
          tx.objectStore("examples").put({ key: "16:" + name, size: 16, name, code, updated: 1700000000000, thumb: "javascript:alert(1)", thumbFor: 1700000000000 });
          tx.oncomplete = () => ok(true); tx.onerror = () => no(tx.error);
        };
        q.onerror = () => no(q.error);
      }), name, OLDPROG, draft);
      await p2.goto(OLD + "/version", { waitUntil: "load" });
      await seed("舊網址的作品", DRAFT);
      // 離線版（學員電腦）記過的舊名稱：靜音鍵的 babit-buzz-muted 改名成 babit.buzzMuted 之後照樣讀得到
      await p2.goto(SITE + "/nothing", { waitUntil: "load" }).catch(() => {});
      await p2.evaluate(() => localStorage.setItem("babit-buzz-muted", "1"));
      await p2.goto(TOOL, { waitUntil: "load" });
      await p2.waitForFunction(() => /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 }).catch(() => {});
      await p2.waitForFunction(() => [...document.querySelectorAll("#cards .card .cname")].some((e) => e.textContent === "舊網址的作品"), { timeout: 20000 }).catch(() => {});
      const titles = await p2.$$eval("#cards .card .cname", (els) => els.map((e) => e.textContent));
      say(titles.includes("舊網址的作品"), "舊網址存的範例出現在新網址的「我的範例」");
      say((await p2.$eval("#code", (el) => el.value)).includes("舊網址的草稿"), "舊網址的草稿也搬過來，打開就是它");
      const after = await p2.evaluate(() => new Promise((ok) => {
        const q = indexedDB.open("babit.tool");
        q.onsuccess = () => { const g = q.result.transaction("examples").objectStore("examples").getAll(); g.onsuccess = () => ok(g.result); };
        q.onerror = () => ok(null);
      }));
      const rec = (after || []).find((r) => r.name === "舊網址的作品");
      say(!!rec && rec.thumb === null, "存進新網址的 IndexedDB（babit.tool）；格式不對的縮圖（不是 PNG 的 data: 網址）丟掉");
      say(r2.some((u) => u === OLD + "/handoff") && r2.filter((u) => u.startsWith(SITE + "/") && u !== SITE + "/favicon.ico" && u !== SITE + "/nothing").every((u) => u.startsWith(SITE + PREFIX + "/")),
          "交接頁從舊網址載入（" + OLD + "/handoff），其他請求照樣在前綴底下");
      say(await p2.evaluate(() => localStorage.getItem("babit.handoffDone")) === "1", "搬過了記在 babit.handoffDone");
      say(await p2.evaluate(() => localStorage.getItem("babit.buzzMuted") === "1" && localStorage.getItem("babit-buzz-muted") === null && window.__bpBuzz.muted),
          "舊名稱 babit-buzz-muted 記的靜音搬到 babit.buzzMuted，照樣是靜音");
      // 舊網址之後又多一個範例：已經搬過了，不再載入交接頁
      await p2.goto(OLD + "/version", { waitUntil: "load" });
      await seed("後來才存的", null);
      const before = r2.filter((u) => u === OLD + "/handoff").length;
      await p2.goto(TOOL, { waitUntil: "load" });
      await p2.waitForFunction(() => /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 }).catch(() => {});
      await sleep(1500);
      const t2 = await p2.$$eval("#cards .card .cname", (els) => els.map((e) => e.textContent));
      say(r2.filter((u) => u === OLD + "/handoff").length === before && !t2.includes("後來才存的"), "搬過一次之後不再載入交接頁");
      await p2.goto(OLD + "/version", { waitUntil: "load" });
      const oldStill = await p2.evaluate(() => new Promise((ok) => {
        const q = indexedDB.open("babit");
        q.onsuccess = () => { const g = q.result.transaction("examples").objectStore("examples").count(); g.onsuccess = () => ok(g.result); };
        q.onerror = () => ok(-1);
      }));
      say(oldStill === 2, "舊網址的資料留著沒刪（" + oldStill + " 筆）");
      say(e2.length === 0, "頁面沒有錯誤" + (e2.length ? "：" + e2.slice(0, 3).join("／") : ""));
      await c2.close();
    }
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    if (browser) await browser.close().catch(() => {});
    proxy.close();
    station.kill();
    try { fs.rmSync(zipFile, { force: true }); } catch (_) {}
    try { fs.rmSync(path.join(__dirname, "tmp", String(SP)), { recursive: true, force: true }); } catch (_) {}
    console.log(bad ? `\n${bad} 項失敗` : "\n全部通過");
    process.exitCode = bad ? 1 : 0;
  }
})();
