// 自己的範例縮圖全黑時改用執行過的畫面（puppeteer）：node station/test_ui_thumb_run.js
// 巴特 2026-12-13：學員「我的範例」很多縮圖是黑的——工具自動算縮圖時沒有人按按鈕、沒有聲音，要互動才會亮的程式拍到的就是全黑。
// 定案的規則（巴特：「可以做，只有全黑的時候再換」）：
//   1. 自動算出的縮圖全黑（28 格裡每個點的紅綠藍都小於 10）→ 卡片照樣顯示這張黑的（巴特：不要寫「按按鈕或有聲音才會動」，維持全黑就好）；編不過的寫「程式有錯」
//   2. 學員執行那個範例時，從預覽畫面第一次亮起來開始每 0.1 秒拍一格、拍滿 28 格，換成這張（存起來，下次直接用）
//   3. 只有自動算出的是全黑才換：自動縮圖有畫面的不動
//   4. 只有編輯區的程式跟存起來的範例一字不差時才拍：改了還沒存，跑的是另一份程式，不拿來當這個範例的縮圖
// 第一部分自己開一個開發版的編譯站（8929，範例存在編譯站的資料夾）；第二部分開一個雲端模式的編譯站（8919，範例存在瀏覽器的 IndexedDB）。
// 不用先啟動編譯站；電腦要有工具鏈。puppeteer 的來源跟 test_ui.js 一樣。
const { createRequire } = require("module");
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawn } = require("child_process");
const puppeteer = createRequire(process.env.BATOPIXEL_PUPPETEER || "D:/CSH/Design/package.json")("puppeteer");

const PORT = Number(process.env.BATOPIXEL_THUMB_RUN_PORT) || 8929, CPORT = Number(process.env.BATOPIXEL_THUMB_RUN_CLOUD_PORT) || 8919;
const STATION = "http://127.0.0.1:" + PORT, CLOUD = "http://127.0.0.1:" + CPORT, CODE = "縮圖abc123";
const MY16 = path.join(__dirname, "..", "examples", "16x16", "我的範例");
const TH = "縮圖執行測試";
const HINT_ERROR = "程式有錯";

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (port) => new Promise((resolve) => {
  const r = http.get({ hostname: "127.0.0.1", port, path: "/version", agent: false }, (res) => { res.resume(); resolve(res.statusCode === 200); });
  r.on("error", () => resolve(false));
});
const uniq = "// " + Date.now() + "\n";                 // 內容每次都不一樣：縮圖照程式內容認，才不會拿到以前存的
const prog = (body) => `// 測試\n#define PANEL 16\n#include "BatoPixel.h"\n\n${body}${uniq}`;
// 按了按鈕 1 才亮（之後一直亮著、橫線往下跑）
const BUTTON = prog("bool on = false;\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  clear();\n  if (button1.pressed()) on = true;\n" +
  "  if (on) for (int x = 0; x < 16; x++) dot(x, (int)(seconds() * 8) % 16, RED);\n  show();\n}\n");
// 自己會亮（綠色的點在跑）；按了按鈕 1 整面變藍——縮圖如果被換掉，看得出來
const SELF = prog("bool blue = false;\n\nvoid setup() {\n  begin();\n}\n\nvoid loop() {\n  clear();\n  if (button1.pressed()) blue = true;\n" +
  "  if (blue) { for (int y = 0; y < 16; y++) for (int x = 0; x < 16; x++) dot(x, y, BLUE); }\n  else dot((int)(seconds() * 8) % 16, 3, GREEN);\n  show();\n}\n");
const BROKEN = prog("void setup() {\n  begin();\n}\n\nvoid loop() {\n  dot(0, 0, RED)\n  show();\n}\n");     // 少一個分號

function cleanFiles() {
  let list = [];
  try { list = fs.readdirSync(MY16); } catch (_) {}
  for (const f of list) if (f.startsWith(TH)) fs.rmSync(path.join(MY16, f), { force: true });
}

// 頁面裡的小工具
const card = (page, name) => page.evaluate((n) => {
  const c = [...document.querySelectorAll(".card")].find((x) => x.querySelector(".cname").textContent === n);
  if (!c) return null;
  const th = c.querySelector(".thumb");
  return { bg: th.style.backgroundImage, frames: th.style.getPropertyValue("--frames"), hint: th.classList.contains("hint"), text: th.textContent.trim() };
}, name);
const waitCard = (page, name, test, timeout = 30000) => page.waitForFunction((n, src) => {
  const c = [...document.querySelectorAll(".card")].find((x) => x.querySelector(".cname").textContent === n);
  if (!c) return false;
  const th = c.querySelector(".thumb");
  const info = { bg: th.style.backgroundImage, hint: th.classList.contains("hint"), text: th.textContent.trim() };
  return new Function("c", "return " + src)(info);
}, { timeout }, name, test).then(() => true, () => false);
const clickCard = (page, name) => page.evaluate((n) => {
  const c = [...document.querySelectorAll(".card")].find((x) => x.querySelector(".cname").textContent === n);
  c.click();
}, name);
const running = (page) => page.waitForFunction(() => window.__bp && window.__bp.mod && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 });
// 按一下預覽下方的「按鈕 1」（按住 0.3 秒再放開：預覽一格一格問，按太快可能剛好沒問到）
async function pressButton1(page) {
  const b = await page.$("#btn1");
  const box = await b.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await sleep(300);
  await page.mouse.up();
}
// 圖片的像素（在頁面裡解碼）：{ w, h, max（所有像素紅綠藍裡最大的值） }
const pngInfo = (page, url) => page.evaluate(async (u) => {
  const im = new Image();
  im.src = u;
  try { await im.decode(); } catch (_) { return null; }
  const c = document.createElement("canvas");
  c.width = im.naturalWidth; c.height = im.naturalHeight;
  const g = c.getContext("2d");
  g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let max = 0;
  for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
  return { w: c.width, h: c.height, max };
}, url);
const bgUrl = (bg) => (String(bg).match(/^url\("?(.*?)"?\)$/) || [])[1] || "";
// 卡片現在的縮圖：card() 的內容再加上 max（縮圖所有像素紅綠藍裡最大的值；沒有圖是 -1）、w、h
async function cardLight(page, name) {
  const c = await card(page, name);
  if (!c) return null;
  const info = c.bg ? await pngInfo(page, bgUrl(c.bg)) : null;
  return Object.assign(c, { max: info ? info.max : -1, w: info ? info.w : 0, h: info ? info.h : 0 });
}
// 等卡片有縮圖：lit＝true 等到有亮的點，false 等到有圖就好（全黑的也算）
async function waitLight(page, name, lit, timeout = 30000) {
  const end = Date.now() + timeout;
  let c = null;
  while (Date.now() < end) {
    c = await cardLight(page, name);
    if (c && c.max >= 0 && (!lit || c.max >= 10)) return c;
    await sleep(250);
  }
  return c;
}

async function openPage(browser, url, errors, size16 = true) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on("dialog", (d) => d.dismiss());
  page.on("pageerror", (e) => errors.push(e.message));
  if (size16) await page.evaluateOnNewDocument(() => { if (window === window.top) try { localStorage.setItem("babit.size", "16"); } catch (_) {} });
  await page.goto(url, { waitUntil: "load" });
  return page;
}

// ── 第一部分：開發版／離線版（範例在編譯站的資料夾，縮圖存在編譯站） ─────────────────
async function partStation(browser) {
  console.log("第一部分：範例存在編譯站（開發版、離線版）");
  const errors = [];
  cleanFiles();
  fs.mkdirSync(MY16, { recursive: true });
  const put = (name, code) => fs.writeFileSync(path.join(MY16, TH + name + ".ino"), code);
  put("_按鈕", BUTTON); put("_自己亮", SELF); put("_編不過", BROKEN); put("_改過沒存", BUTTON.replace("RED", "YELLOW"));
  const thumbOf = async (name) => {
    const r = await fetch(STATION + "/thumb?id=" + encodeURIComponent("16x16/我的範例/" + TH + name));
    return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null;
  };
  const page = await openPage(browser, STATION, errors);
  try {
    await running(page);
    // 規則 1：自動算出全黑 → 照樣顯示黑的縮圖、不寫提示；編不過 → 程式有錯；自己會亮的照常顯示縮圖
    const b0 = await waitLight(page, TH + "_按鈕", false);
    say(!!b0 && b0.max >= 0 && b0.max < 10 && !b0.hint && b0.text === "", `要按按鈕才亮的範例：卡片照樣顯示自動算的縮圖（全黑），不寫提示（最亮 ${b0 ? b0.max : "?"}、文字「${b0 ? b0.text : ""}」）`);
    await waitCard(page, TH + "_編不過", "c.hint");
    const e0 = await card(page, TH + "_編不過");
    say(!!e0 && e0.hint && e0.text === HINT_ERROR && !e0.bg, `編不過的範例：卡片顯示「${HINT_ERROR}」（${JSON.stringify(e0)}）`);
    await waitCard(page, TH + "_自己亮", "c.bg !== ''");
    const s0 = await card(page, TH + "_自己亮");
    say(!!s0 && !s0.hint && !!s0.bg && s0.text === "", "自己會亮的範例：照常顯示自動算的縮圖，沒有提示");
    await waitLight(page, TH + "_改過沒存", false);
    // 等自動縮圖都上傳給編譯站
    let selfPng0 = null;
    for (let i = 0; i < 40 && !selfPng0; i++) { selfPng0 = await thumbOf("_自己亮"); if (!selfPng0) await sleep(250); }

    // 規則 2：執行那個範例、按按鈕讓它亮 → 拍下來換掉，卡片變成有畫面的縮圖，編譯站也存了這一張
    await clickCard(page, TH + "_按鈕");
    await page.waitForFunction((n) => window.__bp && window.__bp.code && window.__bp.code.includes("bool on = false") && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 }, TH);
    await sleep(800);
    const before = await cardLight(page, TH + "_按鈕");
    say(!!before && before.max >= 0 && before.max < 10, "還沒按按鈕：畫面一直是黑的，卡片還是黑的縮圖");
    await pressButton1(page);
    const b1 = await waitLight(page, TH + "_按鈕", true, 10000);
    say(!!b1 && b1.max >= 10 && b1.frames === "28" && b1.w === 16 * 28 && b1.h === 16 && !b1.hint,
        "按了按鈕、畫面亮了：卡片換成執行時拍的縮圖（28 格、有亮的點）" + (b1 ? `（${b1.w}×${b1.h}，最亮 ${b1.max}）` : ""));
    let up = null;
    for (let i = 0; i < 20; i++) {
      up = await thumbOf("_按鈕");
      const info = up ? await pngInfo(page, "data:image/png;base64," + up.toString("base64")) : null;
      if (info && info.max >= 10) { up = info; break; }
      up = info; await sleep(250);
    }
    say(!!up && up.max >= 10 && up.w === 16 * 28, "編譯站存的也換成這一張（下次開頁直接用）" + (up ? `（最亮 ${up.max}）` : "（沒拿到）"));

    // 規則 3：自動縮圖有畫面的不換——執行、按按鈕（整面變藍），編譯站存的那張一個位元組都沒變
    await clickCard(page, TH + "_自己亮");
    await page.waitForFunction(() => window.__bp && window.__bp.code && window.__bp.code.includes("bool blue = false") && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 });
    await sleep(500);
    await pressButton1(page);
    await sleep(4500);
    const selfPng1 = await thumbOf("_自己亮");
    say(!!selfPng0 && !!selfPng1 && selfPng0.equals(selfPng1), "自動縮圖有畫面的範例：執行時按了按鈕，縮圖也不換");

    // 規則 4：改了程式還沒存 → 跑的是另一份程式，不拍
    await clickCard(page, TH + "_改過沒存");
    await page.waitForFunction(() => window.__bp && window.__bp.code && window.__bp.code.includes("YELLOW") && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 });
    await page.evaluate(() => {
      const el = document.getElementById("code");
      el.value = el.value.replace("YELLOW", "BLUE");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.click("#run");
    await page.waitForFunction(() => window.__bp && window.__bp.code && window.__bp.code.includes("BLUE") && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 });
    await sleep(500);
    await pressButton1(page);
    await sleep(4500);
    const d1 = await cardLight(page, TH + "_改過沒存");
    const dPng = await thumbOf("_改過沒存");
    const dInfo = dPng ? await pngInfo(page, "data:image/png;base64," + dPng.toString("base64")) : null;
    say(!!d1 && d1.max >= 0 && d1.max < 10 && (!dInfo || dInfo.max < 10), "改了程式還沒存：執行時亮了也不拍，卡片還是黑的（編譯站存的也還是黑的）");

    // 重新整理：換過的那張直接跟編譯站拿
    await page.reload({ waitUntil: "load" });
    await running(page);
    const again = await waitCard(page, TH + "_按鈕", "c.bg !== ''", 15000);
    const b2 = await card(page, TH + "_按鈕");
    const b2px = b2 && b2.bg ? await pngInfo(page, bgUrl(b2.bg)) : null;
    say(again && !b2.hint && b2.bg.includes("thumb?id=") && !!b2px && b2px.max >= 10, "重新整理之後：直接用編譯站存的那一張（有亮的點）");
    say(!errors.length, "頁面沒有 JavaScript 錯誤" + (errors.length ? "：" + errors.join("；") : ""));
  } finally {
    try {
      const list = await (await fetch(STATION + "/examples?size=16")).json();
      for (const e of list) if (e.title.startsWith(TH) && e.thumbKey) fs.rmSync(path.join(__dirname, "cache", "thumbs", e.thumbKey + ".png"), { force: true });
    } catch (_) {}
    cleanFiles();
    await page.close();
  }
}

// ── 第二部分：雲端版（範例在瀏覽器的 IndexedDB，縮圖跟範例存在一起） ─────────────────
async function partCloud(browser) {
  console.log("第二部分：範例存在瀏覽器（雲端版）");
  const errors = [];
  const page = await openPage(browser, CLOUD + "/#c=" + encodeURIComponent(CODE), errors);
  try {
    await running(page);
    // 直接放一筆進 IndexedDB（跟「存成我的範例」存的格式一樣），重新整理讓清單讀到
    await page.evaluate((name, code) => new Promise((ok, no) => {
      const q = indexedDB.open("babit.tool", 1);
      q.onupgradeneeded = () => q.result.createObjectStore("examples", { keyPath: "key" });
      q.onsuccess = () => {
        const tx = q.result.transaction("examples", "readwrite");
        tx.objectStore("examples").put({ key: "16:" + name, size: 16, name, code, updated: Date.now(), thumb: null, thumbFor: 0 });
        tx.oncomplete = () => { q.result.close(); ok(); };
        tx.onerror = () => no(tx.error);
      };
      q.onerror = () => no(q.error);
    }), TH + "_雲端按鈕", BUTTON);
    await page.reload({ waitUntil: "load" });
    await running(page);
    const c0 = await waitLight(page, TH + "_雲端按鈕", false);
    say(!!c0 && c0.max >= 0 && c0.max < 10 && !c0.hint && c0.text === "", "雲端版：要按按鈕才亮的範例照樣顯示全黑的縮圖，不寫提示");
    await clickCard(page, TH + "_雲端按鈕");
    await page.waitForFunction(() => window.__bp && window.__bp.code && window.__bp.code.includes("bool on = false") && /執行中/.test(document.getElementById("status").textContent), { timeout: 60000 });
    await sleep(500);
    await pressButton1(page);
    const c1 = await waitLight(page, TH + "_雲端按鈕", true, 10000);
    say(!!c1 && c1.max >= 10, "雲端版：按了按鈕、畫面亮了，卡片換成執行時拍的縮圖");
    await sleep(500);
    await page.reload({ waitUntil: "load" });
    await running(page);
    const c2 = await waitLight(page, TH + "_雲端按鈕", true, 15000);
    say(!!c2 && c2.max >= 10, "雲端版：重新整理之後還是那一張（跟範例一起存在瀏覽器裡）");
    say(!errors.length, "雲端版頁面沒有 JavaScript 錯誤" + (errors.length ? "：" + errors.join("；") : ""));
  } finally {
    await page.close();
  }
}

(async () => {
  if ((await alive(PORT)) || (await alive(CPORT))) {
    console.log(`連接埠 ${PORT} 或 ${CPORT} 已經有編譯站在用：換沒人用的再跑，例如 BATOPIXEL_THUMB_RUN_PORT=8916 BATOPIXEL_THUMB_RUN_CLOUD_PORT=8918 node station/test_ui_thumb_run.js`);
    process.exitCode = 2; return;
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ui-thumb-run-"));
  const base = { BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_ORIGINS: "", BABIT_OTA_URL: "off", BABIT_OTA_CODE: "", TMP: tmp, TEMP: tmp };
  const station = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, base, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_TARGET: "", BATOPIXEL_CLASS_CODE: "" }) });
  const cloud = spawn(process.execPath, [path.join(__dirname, "server.js")], { stdio: ["ignore", "ignore", "inherit"],
    env: Object.assign({}, process.env, base, { BATOPIXEL_PORT: String(CPORT), BATOPIXEL_TARGET: "cloud", BATOPIXEL_CLASS_CODE: CODE }) });
  let browser = null;
  try {
    for (let i = 0; i < 60 && !((await alive(PORT)) && (await alive(CPORT))); i++) await sleep(300);
    if (!(await alive(PORT)) || !(await alive(CPORT))) { say(false, "編譯站沒有啟動"); return; }
    browser = await puppeteer.launch({ headless: true });
    await partStation(browser);
    await partCloud(browser);
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    if (browser) await browser.close();
    for (const s of [station, cloud]) {
      const exited = s.exitCode !== null ? Promise.resolve() : new Promise((r) => s.once("exit", r));
      s.kill();
      await Promise.race([exited, sleep(5000)]);
    }
    const rm = (f) => { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { console.log("（清不掉 " + f + "：" + e.code + "）"); } };
    for (const p of [PORT, CPORT]) {
      rm(path.join(__dirname, "tmp", String(p)));
      try { for (const f of fs.readdirSync(path.join(__dirname, "tmp"))) if (f.startsWith(p + ".")) rm(path.join(__dirname, "tmp", f)); } catch (_) {}
    }
    rm(tmp);
    cleanFiles();
    console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
    process.exitCode = bad ? 1 : 0;
  }
})();
