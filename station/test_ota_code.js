// 學員在工具頁輸入無線上傳的代碼（2026-12-09）：node station/test_ota_code.js
// 自己開一個假的置物櫃（8924）與一個編譯站（8923，有網址、沒有代碼，代碼檔換成暫存檔），跑完都關掉。不編譯、不連真的置物櫃。
// 檢查：/ota/config 的 askCode、POST /ota/code 對／錯／連不上、對了才寫進代碼檔、之後 enabled、別的網站送來的不收、
// 啟動時讀得到 local/ota_code.txt（去空白）。代碼送出去一律原樣、不轉小寫：假的置物櫃照舊版（12-07）比對分大小寫
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const { spawn } = require("child_process");

const PORT = 8923, LOCKER_PORT = 8924, GOOD = "Class-Code-9";
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function req(method, p, { headers = {}, body = null, port = PORT } = {}) {
  return new Promise((resolve) => {
    const h = Object.assign({}, headers);
    if (body != null) { h["Content-Type"] = "text/plain; charset=utf-8"; h["Content-Length"] = Buffer.byteLength(body); }
    const r = http.request({ hostname: "127.0.0.1", port, method, path: p, headers: h, agent: false, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => { let json = null; try { json = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch (_) {} resolve({ status: res.statusCode, json }); });
    });
    r.on("error", (e) => resolve({ status: 0, json: null, error: e.message }));
    if (body != null) r.write(body);
    r.end();
  });
}

// 假的置物櫃（照雲端上還在跑的舊版：分大小寫，只去頭尾空白）：GET /ota/xxxx/status 帶對代碼 200、不對 401；mode "down" 時直接斷線（當成連不上）
const locker = { mode: "up", asked: [] };
const lockerSrv = http.createServer((q, s) => {
  locker.asked.push({ url: q.url, code: q.headers["x-babit-code"], station: q.headers["x-babit-station"] });
  if (locker.mode === "down") { q.socket.destroy(); return; }
  const ok = String(q.headers["x-babit-code"] || "").trim() === GOOD;
  s.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
  s.end(JSON.stringify(ok ? { ready: false, seq: 0, board: { state: "", pct: 0, err: "", ago: null } } : { ok: false, error: "代碼不對" }));
});

function startStation(env) {
  const e = {};
  for (const k of Object.keys(process.env)) if (!/^(?:tmp|temp|tmpdir|babit_ota_url|babit_ota_code|babit_ota_code_file|babit_ota_env_file|babit_station_id_file)$/i.test(k)) e[k] = process.env[k];
  Object.assign(e, { BATOPIXEL_PORT: String(PORT), BATOPIXEL_BIND: "127.0.0.1", BATOPIXEL_TARGET: "", BATOPIXEL_ORIGINS: "", BATOPIXEL_CLASS_CODE: "" }, env);
  const child = spawn(process.execPath, [path.join(__dirname, "server.js")], { env: e, stdio: ["ignore", "pipe", "pipe"] });
  child.log = "";
  child.stdout.on("data", (c) => { child.log += c; });
  child.stderr.on("data", (c) => { child.log += c; });
  return child;
}
async function stopStation(child) {
  if (!child) return;
  const exited = child.exitCode !== null ? Promise.resolve() : new Promise((r) => child.once("exit", r));
  child.kill();
  await Promise.race([exited, sleep(5000)]);
}
async function waitUp() { for (let i = 0; i < 80; i++) { if ((await req("GET", "/version")).status === 200) return true; await sleep(300); } return false; }

(async () => {
  if ((await req("GET", "/version")).status || (await req("GET", "/", { port: LOCKER_PORT })).status) {
    console.log(`連接埠 ${PORT} 或 ${LOCKER_PORT} 已經有程式在用：先關掉再跑`); process.exitCode = 2; return;
  }
  await new Promise((r) => lockerSrv.listen(LOCKER_PORT, "127.0.0.1", r));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ota-code-"));
  const codeFile = path.join(tmp, "local", "ota_code.txt");
  const idFile = path.join(tmp, "local", "station_id.txt");
  const base = { BABIT_OTA_URL: `http://127.0.0.1:${LOCKER_PORT}`, BABIT_OTA_CODE_FILE: codeFile, BABIT_OTA_ENV_FILE: path.join(tmp, "沒有這個檔.env"), BABIT_STATION_ID_FILE: idFile, TMP: tmp, TEMP: tmp, TMPDIR: tmp };
  let child = null;
  try {
    console.log("── 沒有代碼：工具頁可以輸入");
    child = startStation(base);
    if (!(await waitUp())) { say(false, "編譯站沒有啟動：\n" + child.log.slice(-800)); return; }
    say(/工具頁按「無線上傳」可以輸入/.test(child.log), "啟動訊息說：沒有代碼、工具頁可以輸入");
    let r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === false && r.json.twoStage === true && r.json.askCode === true, "/ota/config → " + JSON.stringify(r.json));

    r = await req("POST", "/ota/code", { body: "wrong-code" });
    say(r.status === 200 && r.json.ok === false && r.json.error === "代碼不對，請跟老師確認", "代碼不對：「" + (r.json || {}).error + "」");
    say(!fs.existsSync(codeFile), "代碼不對：沒有寫檔");
    say(locker.asked.length === 1 && /^\/ota\/\d{4}\/status$/.test(locker.asked[0].url) && locker.asked[0].code === "wrong-code", "去問置物櫃的 status（帶代碼）");

    locker.mode = "down";
    r = await req("POST", "/ota/code", { body: GOOD });
    say(r.json && r.json.ok === false && /連不上置物櫃/.test(r.json.error) && !fs.existsSync(codeFile), "連不上置物櫃：「" + (r.json || {}).error + "」，不存");
    locker.mode = "up";

    r = await req("POST", "/ota/code", { headers: { Origin: "https://evil.example" }, body: GOOD });
    say(r.status === 403 && !fs.existsSync(codeFile), "別的網站送來的：403，不存");

    r = await req("POST", "/ota/code", { body: "class-code-9" });
    say(r.json && r.json.ok === false && !fs.existsSync(codeFile) && locker.asked[locker.asked.length - 1].code === "class-code-9",
        "全小寫（舊版置物櫃分大小寫）：原樣送出去、置物櫃說不對，不存");
    r = await req("POST", "/ota/code", { body: "  Class-Code-9 \n" });
    say(r.json && r.json.ok === true && !JSON.stringify(r.json).toLowerCase().includes(GOOD.toLowerCase()), "代碼對（前後空白不算）：ok，回應裡沒有代碼");
    say(locker.asked[locker.asked.length - 1].code === GOOD, "送去驗的代碼是原樣（有大寫字母），沒有被轉小寫");
    let saved = "";
    try { saved = fs.readFileSync(codeFile, "utf8"); } catch (_) {}
    say(saved.trim() === GOOD, "寫進代碼檔（原樣）：" + JSON.stringify(saved));
    r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === true && r.json.askCode === true, "之後就有代碼：/ota/config → " + JSON.stringify(r.json));
    r = await req("GET", "/ota/status?pair=4827");
    say(r.status === 200 && r.json && r.json.ready === false && locker.asked[locker.asked.length - 1].code === GOOD, "/ota/status 用存好的代碼去問");
    say(!child.log.toLowerCase().includes(GOOD.toLowerCase()), "編譯站的記錄裡沒有印出代碼");
    let sid = "";
    try { sid = fs.readFileSync(idFile, "utf8").trim(); } catch (_) {}
    say(/^[A-Za-z0-9_-]{16,64}$/.test(sid), "啟動時產生編譯站編號、寫進 local/station_id.txt（" + sid.length + " 個字）");
    say(locker.asked.length > 0 && locker.asked.every((a) => a.station === sid), "問置物櫃（驗代碼、查進度）都帶 X-Babit-Station＝這個編號");
    await stopStation(child);

    console.log("── 重開編譯站：讀 local/ota_code.txt");
    fs.writeFileSync(codeFile, "\r\n  Class-Code-9  \r\n");
    child = startStation(base);
    if (!(await waitUp())) { say(false, "第二次沒有啟動：\n" + child.log.slice(-800)); return; }
    r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === true, "啟動時讀到代碼檔（前面空行、前後空白不算）：" + JSON.stringify(r.json));
    say(/有代碼，可以無線上傳（local\/ota_code\.txt）/.test(child.log), "啟動訊息說代碼從 local/ota_code.txt 來");
    r = await req("GET", "/ota/status?pair=4827");
    say(r.status === 200 && locker.asked[locker.asked.length - 1].code === GOOD, "從代碼檔讀的代碼原樣送出去（有大寫字母，舊版置物櫃回 200）");
    say(locker.asked[locker.asked.length - 1].station === sid && fs.readFileSync(idFile, "utf8").trim() === sid, "重開之後編號不變（只產生一次）");
    await stopStation(child);

    console.log("── 編號檔壞掉、寫不進去：編譯站照樣開");
    fs.writeFileSync(idFile, "壞掉 的\n內容");
    child = startStation(base);
    if (!(await waitUp())) { say(false, "編號檔壞掉：沒有啟動：\n" + child.log.slice(-800)); return; }
    r = await req("GET", "/ota/status?pair=4827");
    const sid2 = fs.readFileSync(idFile, "utf8").trim();
    say(r.status === 200 && /^[A-Za-z0-9_-]{16,64}$/.test(sid2) && sid2 !== sid && locker.asked[locker.asked.length - 1].station === sid2, "內容壞掉：重新產生、寫回去，用新的");
    await stopStation(child);
    // 編號檔的上一層是一個檔案（ota_code.txt）：資料夾建不起來、讀也讀不到
    child = startStation(Object.assign({}, base, { BABIT_STATION_ID_FILE: path.join(codeFile, "station_id.txt") }));
    if (!(await waitUp())) { say(false, "編號檔寫不進去：沒有啟動：\n" + child.log.slice(-800)); return; }
    r = await req("GET", "/ota/status?pair=4827");
    const sid3 = locker.asked[locker.asked.length - 1].station || "";
    say(r.status === 200 && /^[A-Za-z0-9_-]{16,64}$/.test(sid3), "寫不進去：照樣開，用這次執行期間的隨機編號（" + sid3.length + " 個字）");
    await stopStation(child);

    console.log("── 代碼寫在環境變數（老師的電腦）：工具頁不問");
    child = startStation(Object.assign({}, base, { BABIT_OTA_CODE: "Teacher-Code" }));
    if (!(await waitUp())) { say(false, "第三次沒有啟動：\n" + child.log.slice(-800)); return; }
    r = await req("GET", "/ota/config");
    say(r.json && r.json.enabled === true && r.json.askCode === false, "/ota/config → " + JSON.stringify(r.json));
    await req("GET", "/ota/status?pair=4827");
    say(locker.asked[locker.asked.length - 1].code === "Teacher-Code", "環境變數的代碼原樣送出去（不轉小寫）");
    const before = fs.readFileSync(codeFile, "utf8");
    r = await req("POST", "/ota/code", { body: "other" });
    say(r.json && r.json.ok === false && fs.readFileSync(codeFile, "utf8") === before, "POST /ota/code 不收、不改檔：「" + (r.json || {}).error + "」");
  } catch (e) {
    say(false, "測試中斷：" + String((e && e.stack) || e).split("\n").slice(0, 3).join(" ／ "));
  } finally {
    await stopStation(child);
    await new Promise((r) => lockerSrv.close(r));
    for (const f of [path.join(__dirname, "tmp", String(PORT)), tmp]) { try { fs.rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (_) {} }
    say((await req("GET", "/version")).status === 0, `收尾：連接埠 ${PORT} 沒人在聽了`);
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
