// 置物櫃 node 版（Cloud Run 用的那一份，src/server.js）的整合測試：node cloud/ota-locker/test/test_server.js
// 自己在 8954 開一個、跑完自己關。只聽 127.0.0.1（聽 0.0.0.0 的話 Windows 防火牆會跳出來問）。不連雲端、不用任何帳號
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runScenario } from "./http_scenario.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 8954, BASE = `http://127.0.0.1:${PORT}`;
const CODE = "srv-" + randomBytes(8).toString("hex"), TTL = 4;
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listening = () => new Promise((resolve) => {
  const s = net.connect({ host: "127.0.0.1", port: PORT });
  s.once("connect", () => { s.destroy(); resolve(true); });
  s.once("error", () => resolve(false));
});
const start = (env) => {
  const p = spawn(process.execPath, [path.join(HERE, "..", "src", "server.js")],
    { env: Object.assign({}, process.env, { PORT: String(PORT), HOST: "127.0.0.1" }, env), stdio: ["ignore", "pipe", "pipe"] });
  p.log = "";
  p.stdout.on("data", (c) => { p.log += c; });
  p.stderr.on("data", (c) => { p.log += c; });
  return p;
};
const waitUp = async () => { for (let i = 0; i < 50; i++) { if (await listening()) return true; await sleep(100); } return false; };
const stop = async (p) => { p.kill(); for (let i = 0; i < 30 && await listening(); i++) await sleep(100); };

if (await listening()) { console.log(`連接埠 ${PORT} 已經有程式在用：先關掉再跑`); process.exit(2); }
let srv = start({ OTA_CODE: CODE, OTA_TTL_SEC: String(TTL) });
try {
  if (!(await waitUp())) { say(false, "server.js 沒有起來：\n" + srv.log.slice(-2000)); throw new Error("stop"); }
  await runScenario({ base: BASE, code: CODE, ttl: TTL, say });

  console.log("── node 版自己的事");
  // seq 不從 1 開始：機器重開後記憶體清空，從時間算起才不會跟重開前的號碼重複（燈板用 seq 認「同一份失敗過幾次」）
  const body = new Uint8Array(1000).fill(7);
  const sha = Buffer.from(await crypto.subtle.digest("SHA-256", body)).toString("hex");
  let r = await fetch(BASE + "/ota/0001/bin", { method: "PUT", headers: { "X-Babit-Code": CODE, "X-Babit-Sha256": sha }, body });
  const first = (await r.json()).seq;
  say(first > 1000, `新的配對碼第一次放，seq 是從時間算的（${first}），不是 1`);
  // 大到離譜（超過上限的 4 倍）：不收完，直接斷線或回 413 都可以，但不能把機器拖垮
  let outcome = "";
  try {
    r = await fetch(BASE + "/ota/0001/bin", { method: "PUT", headers: { "X-Babit-Code": CODE, "X-Babit-Sha256": "0".repeat(64) }, body: new Uint8Array(9_000_000) });
    outcome = String(r.status);
    await r.arrayBuffer();
  } catch (_) { outcome = "斷線"; }
  say(outcome === "斷線" || outcome === "413", "9 MB：" + outcome);
  r = await fetch(BASE + "/ota/0001/meta");
  say(r.status === 200 && (await r.json()).ready === true, "之後照常回應，原本那一份還在");
  // 撞號偵測（2026-12-09）：X-Babit-Chip 要轉進 locker.js（PASS_HEADERS），不然 node 版偵測不到
  console.log("── 撞號偵測：兩塊不同的燈板用同一個號碼問 meta");
  const chipMeta = (chip) => fetch(BASE + "/ota/0002/meta", { headers: { "X-Babit-Chip": chip } }).then((x) => x.json());
  const conflict = async () => (await (await fetch(BASE + "/ota/0002/status", { headers: { "X-Babit-Code": CODE } })).json()).conflict;
  await chipMeta("aaaa0001");
  await chipMeta("aaaa0001");
  say(await conflict() === false, "同一塊問兩次：conflict false");
  await chipMeta("bbbb0002");
  say(await conflict() === true, "另一塊用同一個號碼來問：conflict true（標頭有轉進去）");
  await stop(srv);

  console.log("── 沒設代碼的置物櫃：一律不收");
  srv = start({ OTA_CODE: "", OTA_TTL_SEC: String(TTL) });
  if (!(await waitUp())) { say(false, "第二次沒有起來：\n" + srv.log.slice(-2000)); throw new Error("stop"); }
  r = await fetch(BASE + "/ota/0001/bin", { method: "PUT", headers: { "X-Babit-Code": "", "X-Babit-Sha256": sha }, body });
  say(r.status === 503, "沒設 OTA_CODE：放韌體回 " + r.status);
  r = await fetch(BASE + "/ota/0001/meta");
  say(r.status === 200 && (await r.json()).ready === false, "重開之後櫃子是空的（記憶體版：不留到下一次）");
  await stop(srv);

  // 把關（2026-12-09）：門檻用環境變數調小。IP 從 X-Forwarded-For 的最後一個取（Cloud Run 前端加的那一個）
  console.log("── 把關：同一個 IP 的號碼數、代碼猜錯、每月用量（門檻調小）");
  srv = start({ OTA_CODE: "Srv-Code-XY", OTA_TTL_SEC: String(TTL), OTA_IP_MAX_PAIRS: "2", OTA_BAD_CODE_MAX: "3",
                OTA_BAD_CODE_LOCK_SEC: "2", OTA_CAP_FIRMWARES: "4" });
  if (!(await waitUp())) { say(false, "第三次沒有起來：\n" + srv.log.slice(-2000)); throw new Error("stop"); }
  const gput = (pair, ip, code = "Srv-Code-XY") =>
    fetch(BASE + `/ota/${pair}/bin`, { method: "PUT", headers: { "X-Babit-Code": code, "X-Babit-Sha256": sha, "X-Forwarded-For": ip }, body });
  say((await gput("0101", "203.0.113.1", "  srv-code-xy ")).status === 200, "代碼小寫、前後空白：收");
  say((await gput("0102", "203.0.113.1", "SRV-CODE-XY")).status === 200, "代碼大寫：收（IP 甲第 2 個號碼）");
  r = await gput("0103", "203.0.113.1");
  let j = await r.json();
  say(r.status === 429 && /配對碼/.test(j.error), "IP 甲第 3 個號碼：429「" + j.error + "」");
  r = await gput("0103", "1.1.1.1, 203.0.113.1");
  say(r.status === 429, "IP 甲在前面加一個假位址：還是 429");
  say((await gput("0103", "203.0.113.2")).status === 200, "IP 乙：收");
  for (let i = 0; i < 3; i++) await gput("0201", "203.0.113.3", "wrong");
  r = await gput("0201", "203.0.113.3");
  j = await r.json();
  say(r.status === 429 && /代碼/.test(j.error), "IP 丙代碼錯 3 次：代碼對的也 429「" + j.error + "」");
  r = await fetch(BASE + "/ota/0201/meta", { headers: { "X-Forwarded-For": "203.0.113.3" } });
  say(r.status === 200, "鎖住時同一個 IP 的燈板問 meta 照常");
  await sleep(2200);
  say((await gput("0201", "203.0.113.3")).status === 200, "2 秒後解鎖：收（這個月第 4 份）");
  r = await gput("0202", "203.0.113.4");
  j = await r.json();
  say(r.status === 503 && /額度用完/.test(j.error), "這個月第 5 份（上限 4）：503「" + j.error + "」");
  r = await fetch(BASE + "/ota/0201/meta");
  j = await r.json();
  say(r.status === 200 && j.ready === false, "用量超過：燈板問 meta 沒有新程式");
  r = await fetch(BASE + "/ota/0201/bin");
  say(r.status === 503, "用量超過：bin 503");
  await stop(srv);

  // 2026-12-09：代碼猜錯分兩層。X-Babit-Station 要轉進 locker.js（PASS_HEADERS），不然全部只看 IP
  console.log("── 代碼猜錯分兩層：一台（IP＋編號）錯 3 次、整個 IP 錯 6 次（門檻調小）");
  srv = start({ OTA_CODE: "Srv-Code-XY", OTA_TTL_SEC: String(TTL), OTA_BAD_CODE_MAX: "3", OTA_BAD_CODE_IP_MAX: "6", OTA_BAD_CODE_LOCK_SEC: "60" });
  if (!(await waitUp())) { say(false, "第四次沒有起來：\n" + srv.log.slice(-2000)); throw new Error("stop"); }
  const sid = (i) => "srvst" + String(i).padStart(27, "0");
  const sput = (pair, ip, station, code = "Srv-Code-XY") =>
    fetch(BASE + `/ota/${pair}/bin`, { method: "PUT", body,
      headers: Object.assign({ "X-Babit-Code": code, "X-Babit-Sha256": sha, "X-Forwarded-For": ip }, station ? { "X-Babit-Station": station } : {}) });
  let n = 0;
  for (let i = 1; i <= 5; i++) if ((await sput("0301", "203.0.113.10", sid(i), "old")).status === 401) n++;
  say(n === 5, "同一個 IP 的 5 台各錯一次：都是 401");
  r = await sput("0301", "203.0.113.10", sid(1));
  say(r.status === 200, "第 1 台換對的代碼：收（" + r.status + "，編號有轉進去，沒有只看 IP）");
  for (let i = 0; i < 3; i++) await sput("0302", "203.0.113.11", sid(1), "wrong");
  r = await sput("0302", "203.0.113.11", sid(1));
  j = await r.json();
  say(r.status === 429 && /這台電腦/.test(j.error), "IP 丁的第 1 台錯 3 次：鎖這一台「" + j.error + "」");
  say((await sput("0302", "203.0.113.11", sid(2))).status === 200, "IP 丁的第 2 台照常");
  for (let i = 10; i < 16; i++) await sput("0303", "203.0.113.12", sid(i), "wrong");
  r = await sput("0303", "203.0.113.12", sid(99));
  j = await r.json();
  say(r.status === 429 && /這個網路/.test(j.error), "IP 戊每次換編號錯 6 次：整個 IP 鎖住「" + j.error + "」");
  say((await sput("0303", "203.0.113.13", sid(99))).status === 200, "別的 IP 照常");
} catch (e) {
  if (e.message !== "stop") say(false, "測試中斷：" + (e.stack || e));
} finally {
  await stop(srv);
  say(!(await listening()), `收尾：連接埠 ${PORT} 沒人在聽了`);
}
console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
