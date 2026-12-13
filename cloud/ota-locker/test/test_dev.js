// 置物櫃的整合測試：對本機的 wrangler dev（真的 Durable Object，本機模擬）跑一個假的燈板。
//   node cloud/ota-locker/test/test_dev.js
// 自己開 wrangler dev（連接埠 8953）、跑完自己關（連同 wrangler 開的 workerd）。不登入、不動 Cloudflare 帳號。
// 代碼與過期秒數用 --var 傳進去（不讀 .dev.vars），儲存放在暫存資料夾，跑完刪掉
import { spawn, execFileSync } from "node:child_process";
import { webcrypto, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_BYTES } from "../src/locker.js";

const HERE = path.dirname(fileURLToPath(import.meta.url)), DIR = path.join(HERE, "..");
const PORT = 8953, BASE = `http://127.0.0.1:${PORT}`;
const CODE = "dev-" + randomBytes(8).toString("hex"), TTL = 6;
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = async (u8) => Buffer.from(await webcrypto.subtle.digest("SHA-256", u8)).toString("hex");
const fw = (n, seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 13 + seed * 7 + (i >> 9)) & 255; return b; };

async function call(method, p, { headers = {}, body } = {}) {
  const res = await fetch(BASE + p, { method, headers, body, duplex: "half" });
  const buf = new Uint8Array(await res.arrayBuffer());
  let json = null;
  try { json = JSON.parse(new TextDecoder().decode(buf)); } catch (_) {}
  return { status: res.status, headers: res.headers, buf, json };
}
const put = async (pair, data, { code = CODE, sha } = {}) =>
  call("PUT", `/ota/${pair}/bin`, { headers: { "X-Babit-Code": code, "X-Babit-Sha256": sha || await hex(data) }, body: data });

// 連接埠上有人在聽嗎（Windows 查 Get-NetTCPConnection）
function listening(port) {
  if (process.platform !== "win32") return false;
  const q = `@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue).Count`;
  return Number(execFileSync("powershell", ["-NoProfile", "-Command", q], { encoding: "utf8" }).trim()) > 0;
}
function killPort(port) {
  if (process.platform !== "win32") return;
  const q = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }`;
  try { execFileSync("powershell", ["-NoProfile", "-Command", q]); } catch (_) {}
}
function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch (_) {} }
  else { try { process.kill(-pid, "SIGKILL"); } catch (_) {} }
}

if (listening(PORT)) { console.log(`連接埠 ${PORT} 已經有程式在用：先關掉再跑`); process.exit(2); }
const persist = fs.mkdtempSync(path.join(os.tmpdir(), "ota-locker-"));
// Windows 的 npx 是 .cmd，要經過 cmd 才跑得起來：整行自己組好（參數都是英數字，沒有要跳脫的）
const args = ["--yes", "wrangler@4", "dev", "--port", String(PORT), "--ip", "127.0.0.1", "--persist-to", JSON.stringify(persist),
  "--var", "OTA_CODE:" + CODE, "--var", "OTA_TTL_SEC:" + TTL, "--show-interactive-dev-session=false"];
const wrangler = spawn("npx " + args.join(" "), [],
  { cwd: DIR, shell: true, env: Object.assign({}, process.env, { WRANGLER_SEND_METRICS: "false", CI: "1" }),
    stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
let wlog = "";
wrangler.stdout.on("data", (c) => { wlog += c; });
wrangler.stderr.on("data", (c) => { wlog += c; });

try {
  let up = false;
  for (let i = 0; i < 240 && !up; i++) { try { up = (await fetch(BASE + "/")).status === 200; } catch (_) { await sleep(500); } }
  if (!up) { say(false, "wrangler dev 沒有起來：\n" + wlog.slice(-2000)); throw new Error("stop"); }

  console.log("── 假的燈板：放 → meta → bin → progress → status → done");
  const A = fw(1_100_000, 1);
  let r = await put("4827", A);
  say(r.status === 200 && r.json.ok === true && Number.isInteger(r.json.seq), "編譯站放 1.1 MB：" + r.status + " seq " + (r.json || {}).seq);
  const seq1 = r.json.seq;
  r = await call("GET", "/ota/4827/meta");
  say(r.json && r.json.ready === true && r.json.seq === seq1 && r.json.size === A.length && r.json.sha256 === await hex(A), "燈板問 meta：ready、seq、size、sha256 都對");
  r = await call("GET", "/ota/4827/bin");
  say(r.status === 200 && r.headers.get("content-type") === "application/octet-stream" && r.headers.get("content-length") === String(A.length) &&
      Buffer.compare(Buffer.from(r.buf), Buffer.from(A)) === 0, `燈板下載：逐位元組相同，Content-Length ${r.headers.get("content-length")}`);
  r = await call("POST", "/ota/4827/progress", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "downloading", pct: 60 }) });
  say(r.status === 200 && r.json.ok === true, "回報 downloading 60%");
  r = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": CODE } });
  say(r.json && r.json.ready === true && r.json.seq === seq1 && r.json.board.state === "downloading" && r.json.board.pct === 60 && r.json.board.ago <= 1,
      "編譯站問 status：" + JSON.stringify(r.json));
  r = await call("POST", "/ota/4827/progress", { body: JSON.stringify({ state: "done", pct: 100 }) });
  const m = await call("GET", "/ota/4827/meta"), b = await call("GET", "/ota/4827/bin"), s = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": CODE } });
  say(r.status === 200 && m.json.ready === false && b.status === 404 && s.json.board.state === "done" && s.json.ready === false, "done 之後沒東西了（meta ready false、bin 404、status done）");

  console.log("── 擋下的情況");
  say((await put("4827", A, { code: "wrong" })).status === 401, "代碼不對：401");
  say((await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "wrong" } })).status === 401, "status 代碼不對：401");
  say((await put("4827", fw(MAX_BYTES + 1, 2))).status === 413, `${(MAX_BYTES + 1).toLocaleString("en-US")} 位元組：413`);
  const big = fw(MAX_BYTES + 100, 3);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < big.length; i += 65536) c.enqueue(big.subarray(i, i + 65536)); c.close(); } });
  r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": CODE, "X-Babit-Sha256": "0".repeat(64) }, body: stream });
  say(r.status === 413, "太大而且沒有 Content-Length（串流）：" + r.status);
  say((await put("4827", A, { sha: "b".repeat(64) })).status === 400, "sha256 不合：400");
  for (const p of ["482", "48271", "abcd"]) say((await call("GET", `/ota/${p}/meta`)).status === 400, `配對碼「${p}」：400`);

  console.log("── 後放的蓋掉先放的、seq 加一");
  const B = fw(400_000, 4), C = fw(70_000, 5);
  const sB = (await put("1234", B)).json.seq, sC = (await put("1234", C)).json.seq;
  r = await call("GET", "/ota/1234/bin");
  say(sC === sB + 1 && Buffer.compare(Buffer.from(r.buf), Buffer.from(C)) === 0, `seq ${sB} → ${sC}，拿到的是後放的那份`);

  // 撞號偵測（2026-12-09）：Worker 版跟 node 版同一份邏輯（locker.js），記在這個號碼的 Durable Object 的記憶體裡
  console.log("── 撞號偵測：兩塊不同的燈板用同一個號碼問 meta");
  const chipMeta = (chip) => call("GET", "/ota/2468/meta", { headers: { "X-Babit-Chip": chip } });
  const conflict = async () => (await call("GET", "/ota/2468/status", { headers: { "X-Babit-Code": CODE } })).json.conflict;
  await chipMeta("aaaa0001");
  await chipMeta("aaaa0001");
  say(await conflict() === false, "同一塊問兩次：conflict false");
  await chipMeta("bbbb0002");
  say(await conflict() === true, "另一塊用同一個號碼來問：conflict true");

  console.log(`── 過期（這次測試設 ${TTL} 秒）`);
  await put("9999", C);
  say((await call("GET", "/ota/9999/meta")).json.ready === true, "剛放：在");
  await sleep((TTL + 1.5) * 1000);
  say((await call("GET", "/ota/9999/meta")).json.ready === false && (await call("GET", "/ota/9999/bin")).status === 404, `${TTL + 1.5} 秒後：過期了`);
} catch (e) {
  if (e.message !== "stop") say(false, "測試中斷：" + (e.stack || e));
} finally {
  killTree(wrangler.pid);
  killPort(PORT);
  await sleep(500);
  if (listening(PORT)) { killPort(PORT); await sleep(500); }
  say(!listening(PORT), `收尾：連接埠 ${PORT} 沒人在聽了`);
  try { fs.rmSync(persist, { recursive: true, force: true }); } catch (_) {}
}
console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
