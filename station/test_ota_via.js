// 編譯站經轉送站連置物櫃（BABIT_OTA_VIA，2026-12-10 雲端版）：node station/test_ota_via.js
// 雲端版的編譯站連不到外面，對置物櫃的請求送到同一台主機上的轉送站（cloud/oba/relay.js）。分兩個網址：
//   BABIT_OTA_URL：燈板看到的置物櫃（寫進更新程式、算 updaterKey、對 repo 附的更新程式），不變
//   BABIT_OTA_VIA：編譯站自己送請求走的（放程式、查進度、驗代碼），沒設＝直接送 BABIT_OTA_URL
// 一、不開程式：loadOtaConfig 讀得到、寫錯會停；createOta 三種請求都送到轉送網址；鍵還是用 BABIT_OTA_URL 算、對得到 repo 附的兩份更新程式
// 二、整條串起來：假的置物櫃（8922）← 真的轉送站 relay.js（8921）← 雲端模式的編譯站（8920，BABIT_OTA_URL=https://ota.bato.tw）。
//     查進度、USB 上傳（更新程式用 repo 附的、不現編）、無線上傳都走得通。跑完都關掉；不連真的置物櫃
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto");
const { spawn } = require("child_process");
const { DEFAULT_OTA_URL, loadOtaConfig, createOta, updaterKey, bundledUpdater, LAYOUT } = require("./ota.js");

const PORT = 8920, RELAY_PORT = 8921, LOCKER_PORT = 8922;
const CLASS = "class-code-77", OTA_CODE = "Ota-Code-5";
const VIA = `http://127.0.0.1:${RELAY_PORT}`;
const LIB = fs.readFileSync(path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h"), "utf8");
const UPDATER_DIR = path.join(__dirname, "updater");
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const throws = (f) => { try { f(); return false; } catch (_) { return true; } };
const hash = (alg, b) => crypto.createHash(alg).update(b).digest("hex");
const PROG = (tag) => `// ${tag}\n#define PANEL 16\n#include "BatoPixel.h"\nvoid setup() { begin(); }\nvoid loop() { dot(2, 3, BLUE); show(); }\n`;

function req(method, p, { headers = {}, body = null, port = PORT } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers);
    if (body != null) { h["Content-Type"] = "text/plain; charset=utf-8"; h["Content-Length"] = Buffer.byteLength(body); }
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 15 * 60 * 1000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString("utf8").trim()); } catch (_) {}
        resolve({ status: res.statusCode, buf, json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, buf: Buffer.alloc(0), json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}

async function unit() {
  console.log("── 設定（loadOtaConfig）");
  let c = loadOtaConfig({ env: { BABIT_OTA_URL: DEFAULT_OTA_URL, BABIT_OTA_VIA: "http://ota-relay:8090", BABIT_OTA_CODE: "k" }, file: null });
  say(c.url === DEFAULT_OTA_URL && c.via === "http://ota-relay:8090", "雲端版的寫法：url " + c.url + "、via " + c.via);
  c = loadOtaConfig({ env: { BABIT_OTA_VIA: "http://ota-relay:8090/", BABIT_OTA_CODE: "k" }, file: null });
  say(c.url === DEFAULT_OTA_URL && c.via === "http://ota-relay:8090", "沒設 BABIT_OTA_URL：燈板看到的還是預設的置物櫃；via 尾端的 / 去掉");
  c = loadOtaConfig({ env: { BABIT_OTA_URL: DEFAULT_OTA_URL, BABIT_OTA_CODE: "k" }, file: null });
  say(c.via === "", "沒設 BABIT_OTA_VIA：via 是空的（照舊直接送 BABIT_OTA_URL）");
  c = loadOtaConfig({ env: {}, file: "BABIT_OTA_VIA=http://127.0.0.1:8921\nBABIT_OTA_CODE=k" });
  say(c.via === "http://127.0.0.1:8921", "dev/ota.env 裡也讀得到");
  say(loadOtaConfig({ env: { BABIT_OTA_URL: "off", BABIT_OTA_VIA: "http://ota-relay:8090" }, file: null }) === null, "BABIT_OTA_URL=off：照舊整個關掉");
  say(["http://evil.example:8090", "http://ota-relay:8090/x", "http://ota-relay:8090/?a=1", "http://u:p@ota-relay:8090", "ftp://ota-relay", "nope", "http://ota-relay:8090#x"]
        .every((v) => throws(() => loadOtaConfig({ env: { BABIT_OTA_VIA: v, BABIT_OTA_CODE: "k" }, file: null }))),
      "寫錯就停：有點的主機名用 http（代碼會明碼出去）、有路徑、查詢字串、帳密、# 、看不懂的");
  let msg = "";
  try { loadOtaConfig({ env: { BABIT_OTA_VIA: "http://evil.example", BABIT_OTA_CODE: "k" }, file: null }); } catch (e) { msg = e.message; }
  say(/BABIT_OTA_VIA/.test(msg), "錯誤訊息講是哪一個設定：「" + msg + "」");

  console.log("── 送出的請求（createOta）");
  const calls = [];
  const fakeFetch = async (url, opt = {}) => {
    calls.push({ url, method: opt.method || "GET", headers: opt.headers || {} });
    const ok = url.endsWith("/bin") ? { ok: true, seq: 5 } : { ready: false, seq: 0, board: { state: "", pct: 0, err: "", ago: null } };
    return { status: 200, json: async () => ok };
  };
  const app = Buffer.from("app-bytes");
  const cfg = { url: DEFAULT_OTA_URL, via: "http://ota-relay:8090", code: "k", codeSource: "env" };
  const ota = createOta({ config: cfg, compileApp: async () => ({ ok: true, app }), fetch: fakeFetch, stationId: "station_0123456789abcdef" });
  let r = await ota.send("4827", "code", "c1");
  say(r.ok === true && calls[0].url === "http://ota-relay:8090/ota/4827/bin" && calls[0].method === "PUT" && calls[0].headers["X-Babit-Code"] === "k",
      "放程式：PUT " + calls[0].url);
  r = await ota.status("4827");
  say(r.status === 200 && calls[1].url === "http://ota-relay:8090/ota/4827/status", "查進度：GET " + calls[1].url);
  say(JSON.stringify(ota.configReply()) === JSON.stringify({ enabled: true, twoStage: true, askCode: false }), "/ota/config 照舊：" + JSON.stringify(ota.configReply()));
  const typed = createOta({ config: { url: DEFAULT_OTA_URL, via: "http://ota-relay:8090", code: "", codeSource: "" }, askCode: true, saveCode: () => {},
                            compileApp: async () => { throw new Error("不該編"); }, fetch: fakeFetch });
  r = await typed.setCode("k");
  say(r.ok === true && calls[2].url === "http://ota-relay:8090/ota/0000/status", "驗代碼：GET " + calls[2].url);
  const direct = createOta({ config: { url: DEFAULT_OTA_URL, via: "", code: "k", codeSource: "env" }, compileApp: async () => ({ ok: true, app }), fetch: fakeFetch });
  await direct.send("4827", "code", "c1");
  await direct.status("4827");
  say(calls[3].url === DEFAULT_OTA_URL + "/ota/4827/bin" && calls[4].url === DEFAULT_OTA_URL + "/ota/4827/status", "沒有 via：照舊直接送置物櫃");

  console.log("── 更新程式（鍵用 BABIT_OTA_URL 算）");
  c = loadOtaConfig({ env: { BABIT_OTA_URL: DEFAULT_OTA_URL, BABIT_OTA_VIA: "http://ota-relay:8090", BABIT_OTA_CODE: "k" }, file: null });
  for (const panel of [8, 16]) {
    const b = bundledUpdater(UPDATER_DIR, panel, updaterKey(LIB, panel, c.url));
    say(!!b, `${panel}×${panel}：對得到 repo 附的更新程式` + (b ? "" : "（對不上：node dev/build_updater.js）"));
  }
  say(updaterKey(LIB, 16, c.url) !== updaterKey(LIB, 16, c.via), "（對照）拿轉送網址算的鍵不一樣：鍵一定要用 BABIT_OTA_URL 算");
}

// 假的置物櫃：記下每個請求（方法、路徑、標頭、內容）
const got = [];
const lockerSrv = http.createServer((q, s) => {
  const chunks = [];
  q.on("data", (c) => chunks.push(c));
  q.on("end", () => {
    got.push({ method: q.method, url: q.url, headers: q.headers, body: Buffer.concat(chunks) });
    const ok = q.headers["x-babit-code"] === OTA_CODE;
    s.writeHead(ok ? 200 : 401, { "Content-Type": "application/json; charset=utf-8" });
    s.end(JSON.stringify(!ok ? { ok: false, error: "代碼不對" } : q.method === "PUT" ? { ok: true, seq: 77 }
                         : { ready: true, seq: 77, board: { state: "waiting", pct: 0, err: "", ago: 1 }, conflict: false }));
  });
});

function startChild(file, env) {
  const e = {};
  for (const k of Object.keys(process.env)) if (!/^(?:tmp|temp|tmpdir|babit_ota_\w+|babit_station_id_file|batopixel_\w+|ota_\w+)$/i.test(k)) e[k] = process.env[k];
  const child = spawn(process.execPath, [file], { env: Object.assign(e, env), stdio: ["ignore", "pipe", "pipe"] });
  child.log = "";
  child.stdout.on("data", (c) => { child.log += c; });
  child.stderr.on("data", (c) => { child.log += c; });
  return child;
}
async function stop(child) {
  if (!child) return;
  const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r));
  child.kill();
  await Promise.race([exited, sleep(5000)]);
}

async function chain() {
  console.log("── 整條串起來：編譯站 → 轉送站 → 假的置物櫃");
  for (const p of [PORT, RELAY_PORT, LOCKER_PORT])
    if ((await req("GET", "/", { port: p })).status) { console.log(`連接埠 ${p} 已經有程式在用：先關掉再跑`); bad++; return; }
  await new Promise((r) => lockerSrv.listen(LOCKER_PORT, "127.0.0.1", r));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-via-"));
  const relay = startChild(path.join(__dirname, "..", "cloud", "oba", "relay.js"),
                           { OTA_UPSTREAM: `http://127.0.0.1:${LOCKER_PORT}`, OTA_RELAY_PORT: String(RELAY_PORT), OTA_RELAY_BIND: "127.0.0.1" });
  const station = startChild(path.join(__dirname, "server.js"), {
    BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "cloud", BATOPIXEL_ORIGINS: "", BATOPIXEL_CLASS_CODE: CLASS, BATOPIXEL_BEAT_MS: "0",
    BABIT_OTA_URL: DEFAULT_OTA_URL, BABIT_OTA_VIA: VIA, BABIT_OTA_CODE: OTA_CODE, BABIT_STATION_ID_FILE: path.join(tmp, "station_id.txt"),
    BABIT_OTA_ENV_FILE: path.join(tmp, "沒有這個檔.env"), BABIT_OTA_CODE_FILE: path.join(tmp, "ota_code.txt"),   // 不讀這台電腦的 dev/ota.env、local/
    TMP: tmp, TEMP: tmp, TMPDIR: tmp });
  const C = (h = {}) => Object.assign({ "X-Babit-Code": CLASS, "Sec-Fetch-Site": "same-origin" }, h);
  try {
    let up = false;
    for (let i = 0; i < 80 && !up; i++) { up = (await req("GET", "/version")).status === 200; if (!up) await sleep(300); }
    if (!up) { say(false, "編譯站沒有啟動：\n" + station.log.slice(-800)); return; }
    for (let i = 0; i < 20 && !(/轉送站 →/.test(relay.log) && /無線上傳/.test(station.log)); i++) await sleep(200);
    say(/轉送站 →/.test(relay.log), "轉送站啟動了");
    const viaOn = station.log.includes("經 " + VIA + " 轉送");
    say(station.log.includes("置物櫃 " + DEFAULT_OTA_URL) && viaOn && /有代碼，可以無線上傳/.test(station.log),
        "編譯站的啟動訊息：置物櫃 https://ota.bato.tw、經轉送站送、有代碼");
    // 編譯站沒有走轉送站時，下面的請求會直接送到真的 https://ota.bato.tw：不送，直接停
    if (!viaOn) { say(false, "編譯站沒有經轉送站送（BABIT_OTA_VIA 沒生效）：不往下測，免得連到真的置物櫃"); return; }
    let r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === true && r.json.twoStage === true && r.json.askCode === false, "/ota/config → " + JSON.stringify(r.json));

    r = await req("GET", "/ota/status?pair=4827", { headers: C() });
    let g = got[got.length - 1];
    say(r.status === 200 && r.json && r.json.ready === true && r.json.seq === 77, "查進度：置物櫃的回應原樣回到工具頁 " + JSON.stringify(r.json));
    const sid = fs.readFileSync(path.join(tmp, "station_id.txt"), "utf8").trim();
    say(!!g && g.method === "GET" && g.url === "/ota/4827/status" && g.headers["x-babit-code"] === OTA_CODE && g.headers["x-babit-station"] === sid,
        "置物櫃收到 GET /ota/4827/status（帶置物櫃代碼、編譯站編號）");

    const prog = PROG("via " + Date.now());
    const t = Date.now();
    r = await req("POST", "/compile/firmware", { headers: C(), body: prog });
    say(r.json && r.json.ok === true, `USB 上傳的韌體：${((Date.now() - t) / 1000).toFixed(1)} 秒` + (r.json && !r.json.ok ? "：" + String(r.json.log || r.json.error).slice(0, 600) : ""));
    const parts = (r.json && r.json.parts) || [];
    const upd = parts.find((x) => x.kind === "updater");
    const bundled = bundledUpdater(UPDATER_DIR, 16, updaterKey(LIB, 16, DEFAULT_OTA_URL));
    say(!!upd && !!bundled && upd.address === LAYOUT.factory.offset && upd.md5 === hash("md5", bundled.subarray(0x10000)),
        "更新程式那一段就是 repo 附的（網址 https://ota.bato.tw 的那一份）");
    say(!/編更新程式/.test(station.log), "沒有現編更新程式");

    const before = got.length;
    r = await req("POST", "/ota/send?pair=4827", { headers: C(), body: prog });
    g = got[got.length - 1];
    say(r.json && r.json.ok === true && r.json.seq === 77, "無線上傳：" + JSON.stringify(r.json));
    say(got.length === before + 1 && g.method === "PUT" && g.url === "/ota/4827/bin" && g.headers["x-babit-code"] === OTA_CODE &&
        g.headers["x-babit-station"] === sid && g.headers["content-type"] === "application/octet-stream" &&
        g.body.length > 0 && g.headers["x-babit-sha256"] === hash("sha256", g.body) && r.json && r.json.size === g.body.length,
        `置物櫃收到 PUT /ota/4827/bin（${g ? g.body.length.toLocaleString() : 0} 位元組，sha256 對得上）`);
    say(!station.log.includes(OTA_CODE) && !relay.log.includes(OTA_CODE), "編譯站、轉送站的記錄裡都沒有置物櫃代碼");
  } finally {
    await stop(station);
    await stop(relay);
    if (lockerSrv.listening) { lockerSrv.close(); lockerSrv.closeAllConnections(); }
    for (const f of [path.join(__dirname, "tmp", String(PORT)), tmp]) { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (_) {} }
  }
}

(async () => {
  try { await unit(); await chain(); } catch (e) { say(false, "測試中斷：" + ((e && e.stack) || e)); }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
