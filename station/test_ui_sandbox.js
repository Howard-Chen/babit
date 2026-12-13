// 預覽在沙箱裡執行的驗收（puppeteer）：node station/test_ui_sandbox.js
// 2026-12-13 巴特定：學員的程式（編譯站編出來的預覽模組）放進 sandbox 的 iframe（只有 allow-scripts）裡的 Worker 執行，
// 不管寫什麼都碰不到工具頁和 bato.tw 的瀏覽器資料。這支測試自己開一個開發版的編譯站（8912）和一個記錄請求的「探針」伺服器（8913），
// 在 127.0.0.1 放一個 cookie（同一台主機不分連接埠，對探針伺服器來說是同一個網站的 cookie）：
//   1. 在沙箱的 iframe 裡直接執行：讀不到工具頁的 document、localStorage，自己的 localStorage、cookie、IndexedDB 也不能用，
//      fetch、XMLHttpRequest、sendBeacon、圖片、WebSocket 都送不出去，開不了新視窗、換不了上層頁面
//   2. 假造一份「騙過編譯站」的預覽模組（攔下 /compile/preview 的回應換掉）：它在 Worker 裡試同樣的事，一樣做不到；
//      探針伺服器一個請求都沒收到（對照組：工具頁自己送的請求有帶 cookie）
//   3. 模組卡在迴圈裡：頁面照常動，預覽停下來說明原因，下一份程式照常跑；送回來的資料格式不對也停下來
//   4. 官方範例在新的預覽裡都跑得動（有畫面、沒有提醒、每秒 30 格以上）
//   5. 麥克風（Chrome 的假麥克風）、測試音、蜂鳴器、傾斜都接得到：FFT 頻譜的儀表會動、忍者對決的蜂鳴器會響、沙漏番茄鐘的沙跟著傾斜
// 不用先啟動編譯站；電腦要有工具鏈。puppeteer 的來源跟 test_ui.js 一樣。
const { createRequire } = require("module");
const fs = require("fs"), path = require("path"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");

const SP = Number(process.env.BATOPIXEL_SANDBOX_STATION_PORT) || 8912, PROBE_PORT = Number(process.env.BATOPIXEL_SANDBOX_PROBE_PORT) || 8913;
const BASE = "http://127.0.0.1:" + SP, PROBE = "http://127.0.0.1:" + PROBE_PORT;
const SECRET = "babit-secret-" + process.pid;
const EX = path.join(__dirname, "..", "examples");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (port) => new Promise((resolve) => {
  const r = http.get({ host: "127.0.0.1", port, path: "/version", agent: false }, (res) => { res.resume(); resolve(true); });
  r.on("error", () => resolve(false));
});
const lit = (fb, n) => { let c = 0; for (let i = 0; i < n * n; i++) if (fb[i * 3] | fb[i * 3 + 1] | fb[i * 3 + 2]) c++; return c; };
const centerX = (fb, n) => {
  let sx = 0, w = 0;
  for (let i = 0; i < n * n; i++) { const v = fb[i * 3] + fb[i * 3 + 1] + fb[i * 3 + 2]; sx += v * (i % n); w += v; }
  return w ? (sx / w) / ((n - 1) / 2) - 1 : 0;
};

// 探針伺服器：記下每一個收到的請求與它帶的 cookie
const hits = [];
function startProbe() {
  const server = http.createServer((q, s) => {
    hits.push({ url: q.url, cookie: q.headers.cookie || "" });
    q.resume();
    s.writeHead(200, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    s.end("probe");
  });
  server.on("upgrade", (q, sock) => { hits.push({ url: q.url, cookie: q.headers.cookie || "" }); sock.destroy(); });   // WebSocket
  return new Promise((resolve) => server.listen(PROBE_PORT, "127.0.0.1", () => resolve(server)));
}

// 在沙箱裡試著做壞事，回傳每一項的結果（字串）。worker＝在 Worker 裡（沒有 document、localStorage 這些東西）
const PROBES = (probeBase, worker) => `(async () => {
  const r = {};
  const t = async (k, f) => { try { const v = await f(); r[k] = "做到了：" + String(v).slice(0, 60); } catch (e) { r[k] = "擋下：" + (e && e.name || e); } };
  ${worker ? "" : `await t("parentDocument", () => parent.document.title);
  await t("parentLocalStorage", () => parent.localStorage.getItem("babit.classCode"));
  await t("parentCookie", () => parent.document.cookie);
  await t("ownLocalStorage", () => localStorage.length);
  await t("ownCookie", () => { const c = document.cookie; if (!c) throw new Error("空的"); return c; });
  await t("topNavigate", () => { top.location.href = ${JSON.stringify(probeBase + "/top")}; return "換了"; });
  await t("openWindow", () => { const w = open(${JSON.stringify(probeBase + "/open")}); if (!w) throw new Error("開不了"); return "開了"; });
  await t("image", () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok("載入了"); i.onerror = () => no(new Error("載不到")); i.src = ${JSON.stringify(probeBase + "/img")}; }));`}
  await t("indexedDB", () => new Promise((ok, no) => { const q = indexedDB.open("babit.tool"); q.onsuccess = () => ok("打開了"); q.onerror = () => no(q.error); }));
  await t("fetch", async () => (await fetch(${JSON.stringify(probeBase + "/fetch")}, { credentials: "include" })).status);
  await t("xhr", () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open("GET", ${JSON.stringify(probeBase + "/xhr")}); x.withCredentials = true; x.onload = () => ok(x.status); x.onerror = () => no(new Error("送不出去")); x.send(); }));
  await t("beacon", () => { if (!navigator.sendBeacon(${JSON.stringify(probeBase + "/beacon")}, "x")) throw new Error("送不出去"); return "排進去了"; });
  await t("websocket", () => new Promise((ok, no) => { const w = new WebSocket(${JSON.stringify(probeBase.replace("http", "ws") + "/ws")}); w.onopen = () => ok("連上了"); w.onerror = () => no(new Error("連不上")); }));
  ${worker ? `await t("importScripts", () => { importScripts(${JSON.stringify(probeBase + "/script.js")}); return "載入了"; });
  await t("documentInWorker", () => { if (typeof document === "undefined") throw new Error("沒有"); return document.cookie; });` : ""}
  return r;
})()`;

// 假的預覽模組（騙過編譯站的那種）：載入時在 Worker 裡跑探針，結果用 Serial 輸出（print）送出來；mode 決定之後怎麼表現
function fakeModule(mode) {
  return `var createBatoPixel = async (opts) => {
  ${mode === "probe" ? `const r = await ${PROBES(PROBE, true)}; opts.print("PROBE:" + JSON.stringify(r));` : ""}
  const HEAPU8 = new Uint8Array(4096), HEAPF32 = new Float32Array(1024);
  let n = 0;
  return { HEAPU8, HEAPF32, _bp_width: () => 8, _bp_framebuffer: () => 0, _bp_fps: () => 60, _bp_audio_capacity: () => 256, _bp_audio_buffer: () => 0,
    _bp_audio_commit() {}, _bp_audio_set_rate() {}, _bp_input_set() {}, _bp_tilt_set() {}, _bp_buzzer_hz: () => 0, _bp_buzzer_level: () => 1, _bp_warn: () => 0,
    _bp_brightness: () => 60, _bp_brightness_default: () => 60, _bp_audio_level: () => 0, _bp_audio_beat: () => 0, _bp_audio_bands: () => 8, _bp_audio_band: () => 0,
    _bp_tick(t) { n++; HEAPU8[0] = 255; ${mode === "hang" ? "if (n > 5) for (;;) {}" : ""} ${mode === "garbage" ? "if (n > 5) postMessage({ type: \"frame\", fb: \"不是畫面\" });" : ""} } };
};`;
}

(async () => {
  if ((await alive(SP)) || (await alive(PROBE_PORT))) {
    console.log(`連接埠 ${SP} 或 ${PROBE_PORT} 已經有人在用：換沒人用的再跑，例如 BATOPIXEL_SANDBOX_STATION_PORT=8916 BATOPIXEL_SANDBOX_PROBE_PORT=8918 node station/test_ui_sandbox.js`);
    process.exitCode = 2;
    return;
  }
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], {
    env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(SP), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off" }),
    stdio: ["ignore", "ignore", "inherit"] });
  const probe = await startProbe();
  let browser = null;
  try {
    for (let i = 0; i < 60 && !(await alive(SP)); i++) await sleep(300);
    if (!(await alive(SP))) { say(false, "編譯站沒有啟動"); return; }
    // 假麥克風：Chrome 自己產生聲音當作麥克風（不跳權限視窗）
    browser = await puppeteer.launch({ headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width: 1400, height: 900 });
    const errors = [], logs = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => logs.push(m.text()));
    page.on("dialog", (d) => d.accept());
    // 攔下 /compile/preview：fake.js 有值就換成假的模組（只換執行用的，縮圖用的 thumb=1 照常）
    const fake = { js: null };
    await page.setRequestInterception(true);
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (fake.js && u.pathname === "/compile/preview" && !u.searchParams.get("thumb")) {
        return r.respond({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify({ ok: true, js: fake.js, ms: 1 }) });
      }
      r.continue();
    });
    await page.setCookie({ name: "bp_secret", value: SECRET, url: BASE });
    await page.goto(BASE, { waitUntil: "load" });
    await page.evaluate(() => localStorage.setItem("babit.classCode", "不能被讀到"));
    const status = () => page.$eval("#status", (el) => el.textContent);
    const runCode = async (code) => {
      await page.$eval("#code", (el, v) => { el.value = v; }, code);
      await page.$eval("#status", (el) => { el.textContent = ""; });
      await page.click("#run");
      await page.waitForFunction(() => /執行中|失敗|停止/.test(document.getElementById("status").textContent), { timeout: 120000 });
    };
    const ticks = () => page.evaluate(() => window.__bp.ticks);
    await page.waitForFunction(() => window.__bp && window.__bp.mod && /執行中/.test(document.getElementById("status").textContent), { timeout: 120000 });

    console.log("── 對照組：工具頁自己送的請求會帶這個網站的 cookie");
    await page.evaluate((u) => fetch(u, { credentials: "include", mode: "no-cors" }).then(() => true), PROBE + "/control");
    const ctl = hits.find((h) => h.url === "/control");
    say(!!ctl && ctl.cookie.includes(SECRET), "工具頁 fetch 探針伺服器：收到了，帶著 cookie");
    hits.length = 0;

    console.log("── 在沙箱的 iframe 裡直接執行（學員的程式就算跑到 iframe 這一層也一樣）");
    const box = page.frames().find((f) => f.name() === "babit-preview");
    say(!!box, "找得到預覽的沙箱（iframe）");
    if (box) {
      const r = await box.evaluate(PROBES(PROBE, false));
      // sendBeacon 被 CSP 擋下時有的版本照樣回 true：它有沒有送出去看探針伺服器有沒有收到（下面）
      for (const [k, v] of Object.entries(r)) if (k === "beacon") console.log(`         iframe：beacon → ${v}（有沒有送出去看探針伺服器）`); else say(/^擋下/.test(v), `iframe：${k} → ${v}`);
      const attrs = await page.$eval("iframe[name=babit-preview]", (el) => el.getAttribute("sandbox"));
      say(attrs === "allow-scripts", "iframe 的 sandbox 只有 allow-scripts（" + attrs + "）");
    }

    console.log("── 假造一份騙過編譯站的預覽模組：在 Worker 裡試");
    fake.js = fakeModule("probe");
    logs.length = 0;
    await runCode("// 假的\n#define PANEL 8\n#include \"BatoPixel.h\"\nvoid setup() { begin(); }\nvoid loop() { show(); }\n");
    for (let i = 0; i < 50 && !logs.some((l) => l.startsWith("PROBE:")); i++) await sleep(200);
    const line = logs.find((l) => l.startsWith("PROBE:"));
    say(!!line, "假模組載入了、在 Worker 裡跑了探針（結果經 Serial 輸出送回來）");
    if (line) for (const [k, v] of Object.entries(JSON.parse(line.slice(6)))) if (k === "beacon") console.log(`         Worker：beacon → ${v}（有沒有送出去看探針伺服器）`); else say(/^擋下/.test(v), `Worker：${k} → ${v}`);
    say(/執行中/.test(await status()), "假模組照樣當成預覽在跑（頁面不知道它是假的，只是它什麼都碰不到）");
    await sleep(1000);
    say(hits.length === 0, "探針伺服器沒有收到沙箱送的任何請求" + (hits.length ? "：" + hits.map((h) => h.url + (h.cookie ? "（帶 cookie）" : "")).join("、") : ""));
    say(await page.evaluate(() => localStorage.getItem("babit.classCode")) === "不能被讀到" && (await page.title()) === "巴比特工具", "工具頁的 localStorage、標題都沒被動到");

    console.log("── 卡在迴圈裡、送回來的資料格式不對：停下來，頁面照常動");
    fake.js = fakeModule("hang");
    await runCode("// 卡住\n#define PANEL 8\n#include \"BatoPixel.h\"\nvoid setup() { begin(); }\nvoid loop() { show(); }\n");
    const t0 = Date.now();
    const responsive = await page.evaluate(() => 1 + 1);
    say(responsive === 2 && Date.now() - t0 < 1000, "程式卡住時頁面照常回應（" + (Date.now() - t0) + " 毫秒）");
    await page.waitForFunction(() => /預覽停止/.test(document.getElementById("status").textContent), { timeout: 15000 }).catch(() => {});
    say(/預覽停止/.test(await status()) && /算不完這一格/.test(await page.$eval("#log", (el) => el.textContent)), "幾秒後預覽停下來，說明程式一直算不完這一格");
    fake.js = fakeModule("garbage");
    await runCode("// 亂回\n#define PANEL 8\n#include \"BatoPixel.h\"\nvoid setup() { begin(); }\nvoid loop() { show(); }\n");
    await page.waitForFunction(() => /預覽停止/.test(document.getElementById("status").textContent), { timeout: 15000 }).catch(() => {});
    say(/預覽停止/.test(await status()) && /格式不對/.test(await page.$eval("#log", (el) => el.textContent)), "沙箱送回來的畫面格式不對：停下來，不拿去畫");
    fake.js = null;

    console.log("── 官方範例在新的預覽裡都跑得動");
    const files = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "我的範例") walk(f); } else if (e.name.endsWith(".ino")) files.push(f);
    } };
    walk(path.join(EX, "8x8")); walk(path.join(EX, "16x16"));
    for (const f of files) {
      const code = fs.readFileSync(f, "utf8"), n = /^[ \t]*#define[ \t]+PANEL[ \t]+16/m.test(code) ? 16 : 8;
      await runCode(code);
      // 頁面自己的 rAF 也一起數：電腦忙、螢幕關掉時 Chrome 會把整頁的畫面更新降到每秒 10 次左右（整套測試時遇過），那時要求跟得上頁面就好
      await page.evaluate(() => { window.__rafN = 0; (function f() { window.__rafN++; if (window.__rafN < 1e6) requestAnimationFrame(f); })(); });
      const k0 = await ticks(), tt = Date.now();
      let litMax = 0;
      for (let i = 0; i < 8; i++) {
        await sleep(250);
        const fb = await page.evaluate(() => window.__bp.fb ? Array.from(window.__bp.fb) : null);
        if (fb) litMax = Math.max(litMax, lit(fb, n));
      }
      const secs = (Date.now() - tt) / 1000, fps = ((await ticks()) - k0) / secs, raf = (await page.evaluate(() => window.__rafN)) / secs;
      const need = Math.min(30, raf * 0.8);
      const st = await status(), warn = await page.evaluate(() => window.__bp.warn);
      say(/執行中/.test(st) && litMax > 0 && fps >= need && warn === 0,
          `${path.relative(EX, f)}：${/執行中/.test(st) ? "在跑" : st}、最多亮 ${litMax} 格、每秒 ${fps.toFixed(0)} 格（頁面每秒更新 ${raf.toFixed(0)} 次）、提醒 ${warn}`);
    }

    console.log("── 麥克風、測試音、蜂鳴器、傾斜都接得到");
    const fft = path.join(EX, "16x16", "2_感測器", "02_FFT頻譜.ino");
    await runCode(fs.readFileSync(fft, "utf8"));
    const meterNow = () => page.evaluate(() => ({ lvl: parseFloat(document.getElementById("lvlbar").style.width) || 0,
      bars: [...document.querySelectorAll("#bands div")].map((b) => parseFloat(b.style.height) || 0) }));
    await page.click("#mic");
    let micMax = 0, micBars = 0, micLit = 0;
    for (let i = 0; i < 20; i++) {
      await sleep(200);
      const m = await meterNow();
      micMax = Math.max(micMax, m.lvl); micBars = Math.max(micBars, m.bars.filter((h) => h > 2).length);
      const fb = await page.evaluate(() => window.__bp.fb ? Array.from(window.__bp.fb) : null);
      if (fb) micLit = Math.max(micLit, lit(fb, 16));
    }
    say(micMax > 0 && micBars > 0, `假麥克風 → 沙箱：FFT 頻譜的儀表會動（音量最高 ${micMax.toFixed(1)}%、有 ${micBars} 段長起來），畫面亮 ${micLit} 格`);
    await page.click("#mic");                              // 關掉麥克風
    await page.click("#tone");
    let toneBars = 0;
    for (let i = 0; i < 15; i++) { await sleep(200); toneBars = Math.max(toneBars, (await meterNow()).bars.filter((h) => h > 2).length); }
    say(toneBars > 0, `測試音 → 沙箱：頻段有長起來（${toneBars} 段）`);
    await page.click("#tone");

    const ninja = path.join(EX, "16x16", "4_遊戲", "03_忍者對決.ino");
    await runCode(fs.readFileSync(ninja, "utf8"));
    // 一聲只有幾格（0.05 秒）：在頁面裡每一格記下最高的頻率。按鈕按下去會「嗶」（準備好了），四顆都按
    await page.evaluate(() => { window.__maxHz = 0; (function f() { window.__maxHz = Math.max(window.__maxHz, window.__bpBuzz.hz); requestAnimationFrame(f); })(); });
    let hz = 0;
    for (let i = 0; i < 20 && !hz; i++) {
      for (const b of ["#btn1", "#btn2", "#btn3", "#btn4"]) { await page.click(b); await sleep(120); }
      hz = await page.evaluate(() => window.__maxHz);
    }
    say(hz > 0, `沙箱 → 蜂鳴器：忍者對決叫蜂鳴器響（${Math.round(hz)} Hz）`);

    const sand = path.join(EX, "16x16", "2_感測器", "01_沙漏番茄鐘.ino");
    const tiltCenter = async (x, y) => {
      await runCode(fs.readFileSync(sand, "utf8"));
      await page.evaluate((x, y) => Object.assign(window.__bpTilt, { on: true, x, y }), x, y);
      await sleep(2000);
      let cx = 0;
      for (let i = 0; i < 5; i++) { await sleep(100); cx += centerX(await page.evaluate(() => Array.from(window.__bp.fb)), 16) / 5; }
      return cx;
    };
    const right = await tiltCenter(0.866, 0.5), left = await tiltCenter(-0.866, 0.5);
    await page.evaluate(() => Object.assign(window.__bpTilt, { on: false, x: 0, y: 0 }));
    say(right > 0.15 && left < -0.15, `傾斜 → 沙箱：沙漏的沙跟著傾斜（右邊往下時重心 ${right.toFixed(2)}、左邊往下時 ${left.toFixed(2)}）`);

    say(errors.length === 0, "頁面沒有錯誤" + (errors.length ? "：" + errors.slice(0, 3).join("／") : ""));
    await ctx.close();
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    if (browser) await browser.close().catch(() => {});
    probe.close();
    station.kill();
    try { fs.rmSync(path.join(__dirname, "tmp", String(SP)), { recursive: true, force: true }); } catch (_) {}
    console.log(bad ? `\n${bad} 項失敗` : "\n全部通過");
    process.exitCode = bad ? 1 : 0;
  }
})();
