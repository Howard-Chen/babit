// 置物櫃轉送站（relay.js，雲端版的 ota-relay 容器）：node cloud/oba/test_relay.js
// 自己開一個假的置物櫃（8933）與轉送站（8932，OTA_UPSTREAM 指到假的置物櫃、逾時調成 1 秒），跑完都關掉。不連真的置物櫃。
// 檢查：放行的兩種請求（PUT /ota/{配對碼}/bin、GET /ota/{配對碼}/status，含驗代碼的 0000）原樣轉過去——路徑、白名單裡的標頭、內容；
//       白名單以外的標頭不轉；回應的狀態碼、Content-Type、內容原樣回；別的路徑、方法、查詢字串、配對碼格式不對、太大的內容一律擋、不轉；
//       置物櫃太久不回 → 504、連不上 → 502；內容上限＝作品槽（station/ota.js 的 LAYOUT.ota0.size）；置物櫃網址只收 https（本機測試例外）
const http = require("http"), path = require("path"), crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");
const relayMod = require("./relay.js");
const { LAYOUT } = require("../../station/ota.js");

const RELAY_PORT = 8932, LOCKER_PORT = 8933;
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

function req(method, p, { headers = {}, body = null, port = RELAY_PORT } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers);
    if (body != null) h["Content-Length"] = Buffer.byteLength(body);
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString("utf8")); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on("timeout", () => r.destroy(new Error("逾時")));
    r.on("error", (e) => resolve({ status: 0, headers: {}, buf: Buffer.alloc(0), json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}

// 假的置物櫃：每個請求記下來（方法、路徑、標頭、內容）。配對碼 9999 不回（測逾時）；
// PUT 回 200 {ok, seq}；status 帶代碼 good 回 200、不然 401（原樣回的內容與 Content-Type 都是特別挑的，看轉送站有沒有改）
const got = [];
const lockerSrv = http.createServer((q, s) => {
  const chunks = [];
  q.on("data", (c) => chunks.push(c));
  q.on("end", () => {
    got.push({ method: q.method, url: q.url, headers: q.headers, body: Buffer.concat(chunks) });
    if (q.url.startsWith("/ota/9999/")) return;            // 不回：轉送站要自己逾時
    if (q.method === "PUT") {
      s.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "X-Locker-Only": "1" });
      s.end(JSON.stringify({ ok: true, seq: 42 }));
      return;
    }
    const ok = q.headers["x-babit-code"] === "good";
    s.writeHead(ok ? 200 : 401, { "Content-Type": "application/json; charset=utf-8" });
    s.end(ok ? '{"ready":false,"seq":0,"board":{"state":"waiting","pct":0,"err":"","ago":3},"conflict":false}' : '{"ok":false,"error":"代碼不對"}');
  });
});

(async () => {
  console.log("── 設定");
  say(relayMod.MAX_BODY === LAYOUT.ota0.size, `內容上限 ${relayMod.MAX_BODY.toLocaleString()} 位元組＝作品槽 ota_0（station/ota.js 的 LAYOUT.ota0.size ${LAYOUT.ota0.size.toLocaleString()}）`);
  say(relayMod.DEFAULT_UPSTREAM === "https://ota.bato.tw", "沒設 OTA_UPSTREAM：預設轉到 https://ota.bato.tw");
  const throws = (f) => { try { f(); return false; } catch (_) { return true; } };
  say(relayMod.parseUpstream("") === "https://ota.bato.tw" && relayMod.parseUpstream("https://ota.bato.tw/") === "https://ota.bato.tw" &&
      relayMod.parseUpstream("http://127.0.0.1:8933") === "http://127.0.0.1:8933", "置物櫃網址：https、本機測試的 http://127.0.0.1 收");
  say(throws(() => relayMod.parseUpstream("http://evil.example")) && throws(() => relayMod.parseUpstream("https://ota.bato.tw/x")) &&
      throws(() => relayMod.parseUpstream("https://ota.bato.tw/?a=1")) && throws(() => relayMod.parseUpstream("nope")),
      "置物櫃網址：別的主機用 http（代碼會明碼送出去）、有路徑、有查詢字串、看不懂的：不收");
  const refuse = spawnSync(process.execPath, [path.join(__dirname, "relay.js")], {
    env: Object.assign({}, process.env, { OTA_UPSTREAM: "http://evil.example", OTA_RELAY_PORT: String(RELAY_PORT), OTA_RELAY_BIND: "127.0.0.1" }),
    encoding: "utf8", timeout: 10000 });
  say(refuse.status !== 0 && /OTA_UPSTREAM/.test(refuse.stderr || ""), "OTA_UPSTREAM 寫錯：轉送站不啟動（exit " + refuse.status + "）");

  if ((await req("GET", "/")).status || (await req("GET", "/", { port: LOCKER_PORT })).status) {
    console.log(`連接埠 ${RELAY_PORT} 或 ${LOCKER_PORT} 已經有程式在用：先關掉再跑`); process.exitCode = 2; return;
  }
  await new Promise((r) => lockerSrv.listen(LOCKER_PORT, "127.0.0.1", r));
  const child = spawn(process.execPath, [path.join(__dirname, "relay.js")], { stdio: ["ignore", "pipe", "pipe"],
    env: Object.assign({}, process.env, { OTA_UPSTREAM: `http://127.0.0.1:${LOCKER_PORT}`, OTA_RELAY_PORT: String(RELAY_PORT),
                                          OTA_RELAY_BIND: "127.0.0.1", OTA_RELAY_TIMEOUT_MS: "1000" }) });
  let log = "";
  child.stdout.on("data", (c) => { log += c; });
  child.stderr.on("data", (c) => { log += c; });
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) { up = (await req("GET", "/")).status > 0; if (!up) await sleep(200); }
    if (!up) { say(false, "轉送站沒有啟動：\n" + log.slice(-800)); return; }

    console.log("── 放行：放程式（PUT /ota/{配對碼}/bin）");
    const fw = crypto.randomBytes(1024 * 1024);
    const H = { "X-Babit-Code": "good", "X-Babit-Station": "station_0123456789abcdef", "X-Babit-Sha256": sha(fw), "Content-Type": "application/octet-stream",
                "X-Forwarded-For": "1.2.3.4", "Cookie": "a=b", "Authorization": "Bearer x", "X-Babit-Chip": "deadbeef", "CF-Connecting-IP": "5.6.7.8" };
    let r = await req("PUT", "/ota/4827/bin", { headers: H, body: fw });
    let g = got[got.length - 1];
    say(got.length === 1 && g.method === "PUT" && g.url === "/ota/4827/bin", "轉到置物櫃的同一個路徑：" + (g ? g.method + " " + g.url : "（沒收到）"));
    say(!!g && Buffer.compare(g.body, fw) === 0, "內容原樣（1 MB，sha256 一樣）");
    say(!!g && g.headers["x-babit-code"] === "good" && g.headers["x-babit-station"] === H["X-Babit-Station"] &&
        g.headers["x-babit-sha256"] === H["X-Babit-Sha256"] && g.headers["content-type"] === "application/octet-stream" &&
        g.headers["content-length"] === String(fw.length),
        "白名單的標頭原樣（X-Babit-Code、X-Babit-Station、X-Babit-Sha256、Content-Type；Content-Length 照內容）");
    const leaked = ["x-forwarded-for", "cookie", "authorization", "x-babit-chip", "cf-connecting-ip"].filter((k) => g && g.headers[k] !== undefined);
    say(!!g && !leaked.length, "白名單以外的標頭不轉" + (leaked.length ? "（轉了 " + leaked.join("、") + "）" : "（X-Forwarded-For、Cookie、Authorization、X-Babit-Chip、CF-Connecting-IP）"));
    say(r.status === 200 && r.json && r.json.ok === true && r.json.seq === 42 && /^application\/json; charset=utf-8$/.test(r.headers["content-type"] || ""),
        "回應原樣：" + r.status + " " + r.buf.toString("utf8") + "（" + r.headers["content-type"] + "）");
    say(r.headers["x-locker-only"] === undefined, "置物櫃回應的其他標頭不轉回去");
    say(!log.includes("good"), "轉送站的記錄裡沒有代碼");

    console.log("── 放行：查進度、驗代碼（GET /ota/{配對碼}/status）");
    r = await req("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "good", "X-Babit-Station": "station_0123456789abcdef" } });
    g = got[got.length - 1];
    say(got.length === 2 && g.method === "GET" && g.url === "/ota/4827/status" && g.headers["x-babit-code"] === "good" && g.headers["x-babit-station"] === "station_0123456789abcdef",
        "查進度轉過去（帶代碼、編譯站編號）");
    say(r.status === 200 && r.buf.toString("utf8") === '{"ready":false,"seq":0,"board":{"state":"waiting","pct":0,"err":"","ago":3},"conflict":false}',
        "回應內容一個字都沒改");
    r = await req("GET", "/ota/0000/status", { headers: { "X-Babit-Code": "wrong" } });
    say(got.length === 3 && got[2].url === "/ota/0000/status" && r.status === 401 && r.json && r.json.error === "代碼不對",
        "驗代碼（配對碼 0000）：置物櫃回 401，原樣回 401「" + ((r.json || {}).error || "") + "」");

    console.log("── 擋下來（不轉）");
    const n0 = got.length;
    const blocked = [
      ["GET", "/ota/4827/meta", 404], ["GET", "/ota/4827/bin", 405], ["POST", "/ota/4827/progress", 404], ["POST", "/ota/4827/bin", 405],
      ["PUT", "/ota/4827/status", 405], ["DELETE", "/ota/4827/bin", 405], ["GET", "/", 404], ["GET", "/ota", 404],
      ["GET", "/ota/48a7/status", 404], ["GET", "/ota/48271/status", 404], ["GET", "/ota/482/status", 404],
      ["GET", "/ota/4827/status?x=1", 404], ["GET", "/ota/4827/status/", 404], ["GET", "//ota/4827/status", 404],
      ["GET", "/ota/4827/../4827/status", 404], ["GET", "/x/../ota/4827/status", 404], ["GET", "http://evil.example/ota/4827/status", 404],
    ];
    for (const [m, p, want] of blocked) {
      r = await req(m, p, { headers: { "X-Babit-Code": "good" }, body: m === "GET" ? null : "x" });
      say(r.status === want && r.json && r.json.ok === false && got.length === n0, `${m} ${p} → ${r.status}（要 ${want}），沒轉`);
    }

    console.log("── 內容大小");
    const big = Buffer.alloc(relayMod.MAX_BODY + 1, 0x5a);
    r = await req("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": "good", "Content-Type": "application/octet-stream" }, body: big });
    say(r.status === 413 && r.json && r.json.ok === false && got.length === n0, `比作品槽大 1 位元組（${big.length.toLocaleString()}）：413，沒轉`);
    const full = Buffer.alloc(relayMod.MAX_BODY, 0x33);
    r = await req("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": "good", "X-Babit-Sha256": sha(full), "Content-Type": "application/octet-stream" }, body: full });
    g = got[got.length - 1];
    say(r.status === 200 && got.length === n0 + 1 && g.body.length === full.length && sha(g.body) === sha(full), `剛好作品槽那麼大（${full.length.toLocaleString()}）：照轉`);

    console.log("── 置物櫃出問題");
    const t = Date.now();
    r = await req("GET", "/ota/9999/status", { headers: { "X-Babit-Code": "good" } });
    const ms = Date.now() - t;
    say(r.status === 504 && r.json && r.json.ok === false && /逾時/.test(r.json.error || "") && ms < 5000,
        `置物櫃不回：${ms} 毫秒後回 504「${(r.json || {}).error || ""}」`);
    const closed = new Promise((res) => lockerSrv.close(res));
    lockerSrv.closeAllConnections();                       // 配對碼 9999 那一條還掛著（假的置物櫃故意不回）
    await closed;
    r = await req("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "good" } });
    say(r.status === 502 && r.json && r.json.ok === false && /連不上/.test(r.json.error || ""), `置物櫃連不上：502「${(r.json || {}).error || ""}」`);
    r = await req("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "good" } });
    say(r.status === 502, "轉送站還活著（出錯之後照樣回應）");
    say(!log.includes("good"), "轉送站的記錄裡沒有代碼");
  } catch (e) {
    say(false, "測試中斷：" + ((e && e.stack) || e));
  } finally {
    const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r));
    child.kill();
    await Promise.race([exited, sleep(3000)]);
    if (lockerSrv.listening) { lockerSrv.close(); lockerSrv.closeAllConnections(); }
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
