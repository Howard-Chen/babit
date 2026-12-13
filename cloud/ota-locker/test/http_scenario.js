// 置物櫃的 HTTP 劇本：對一個已經在跑的置物櫃（網址 base）跑假的編譯站＋假的燈板，照 docs/ota-mvp-contract.md 一項一項檢查。
// test_server.js（本機的 node 版，Cloud Run 用的那一份）與 test_remote.js（已經部署的）共用。
//   runScenario({ base, code, ttl, say })
//     ttl   這個置物櫃的過期秒數；0＝不測過期（已經部署的是 600 秒，等不了）
//     回傳之前會把自己放的東西清掉（回報 done），不留在櫃子裡
import { webcrypto } from "node:crypto";
import { MAX_BYTES } from "../src/locker.js";

const hex = async (u8) => Buffer.from(await webcrypto.subtle.digest("SHA-256", u8)).toString("hex");
const fw = (n, seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 13 + seed * 7 + (i >> 9)) & 255; return b; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function runScenario({ base, code, ttl = 0, say }) {
  async function call(method, p, { headers = {}, body } = {}) {
    const res = await fetch(base + p, { method, headers, body, duplex: "half" });
    const buf = new Uint8Array(await res.arrayBuffer());
    let json = null;
    try { json = JSON.parse(new TextDecoder().decode(buf)); } catch (_) {}
    return { status: res.status, headers: res.headers, buf, json };
  }
  const put = async (pair, data, { c = code, sha } = {}) =>
    call("PUT", `/ota/${pair}/bin`, { headers: { "X-Babit-Code": c, "X-Babit-Sha256": sha || await hex(data) }, body: data });
  const done = (pair) => call("POST", `/ota/${pair}/progress`, { body: JSON.stringify({ state: "done", pct: 100 }) });

  console.log("── 首頁");
  let r = await call("GET", "/");
  say(r.status === 200 && /babit ota locker/.test(new TextDecoder().decode(r.buf)), "GET / 回 babit ota locker");

  console.log("── 假的燈板：放 → meta → bin → progress → status → done");
  const A = fw(1_100_000, 1);
  r = await put("4827", A);
  say(r.status === 200 && r.json && r.json.ok === true && Number.isInteger(r.json.seq) && r.json.seq > 0, "編譯站放 1.1 MB：" + r.status + " seq " + (r.json || {}).seq);
  const seq1 = (r.json || {}).seq;
  r = await call("GET", "/ota/4827/meta");
  say(r.json && r.json.ready === true && r.json.seq === seq1 && r.json.size === A.length && r.json.sha256 === await hex(A), "燈板問 meta：ready、seq、size、sha256 都對");
  r = await call("GET", "/ota/4827/bin");
  say(r.status === 200 && r.headers.get("content-type") === "application/octet-stream" && r.headers.get("content-length") === String(A.length) &&
      Buffer.compare(Buffer.from(r.buf), Buffer.from(A)) === 0, `燈板下載：逐位元組相同，Content-Length ${r.headers.get("content-length")}`);
  r = await call("POST", "/ota/4827/progress", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state: "downloading", pct: 60 }) });
  say(r.status === 200 && r.json.ok === true, "回報 downloading 60%");
  r = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": code } });
  say(r.json && r.json.ready === true && r.json.seq === seq1 && r.json.board.state === "downloading" && r.json.board.pct === 60 && r.json.board.ago <= 2,
      "編譯站問 status：" + JSON.stringify(r.json));
  r = await done("4827");
  const m = await call("GET", "/ota/4827/meta"), b = await call("GET", "/ota/4827/bin"), s = await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": code } });
  say(r.status === 200 && m.json.ready === false && b.status === 404 && s.json.board.state === "done" && s.json.ready === false, "done 之後沒東西了（meta ready false、bin 404、status done）");

  console.log("── 擋下的情況");
  say((await put("4827", A, { c: "wrong" })).status === 401, "代碼不對：401");
  say((await call("GET", "/ota/4827/status", { headers: { "X-Babit-Code": "wrong" } })).status === 401, "status 代碼不對：401");
  say((await call("GET", "/ota/4827/status")).status === 401, "status 沒帶代碼：401");
  say((await put("4827", fw(MAX_BYTES + 1, 2))).status === 413, `${(MAX_BYTES + 1).toLocaleString("en-US")} 位元組：413`);
  const big = fw(MAX_BYTES + 100, 3);
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < big.length; i += 65536) c.enqueue(big.subarray(i, i + 65536)); c.close(); } });
  r = await call("PUT", "/ota/4827/bin", { headers: { "X-Babit-Code": code, "X-Babit-Sha256": "0".repeat(64) }, body: stream });
  say(r.status === 413, "太大而且沒有 Content-Length（串流）：" + r.status);
  say((await put("4827", A, { sha: "b".repeat(64) })).status === 400, "sha256 不合：400");
  for (const p of ["482", "48271", "abcd"]) say((await call("GET", `/ota/${p}/meta`)).status === 400, `配對碼「${p}」：400`);
  say((await call("GET", "/ota/4827/nothing")).status === 404 && (await call("POST", "/ota/4827/meta")).status === 405, "沒有的路徑 404、方法不對 405");
  say((await call("GET", "/ota/4827/meta")).json.ready === false, "被擋下的那幾次都沒有放進櫃子");

  console.log("── 後放的蓋掉先放的、seq 加一");
  const B = fw(400_000, 4), C = fw(70_000, 5);
  const sB = (await put("1234", B)).json.seq, sC = (await put("1234", C)).json.seq;
  r = await call("GET", "/ota/1234/bin");
  say(sC === sB + 1 && Buffer.compare(Buffer.from(r.buf), Buffer.from(C)) === 0, `seq ${sB} → ${sC}，拿到的是後放的那份`);

  console.log("── 兩個配對碼互不相干、同時來也不會亂");
  const D = fw(300_000, 6), E = fw(310_000, 7);
  const [pd, pe] = await Promise.all([put("5678", D), put("8765", E)]);
  const [gd, ge] = await Promise.all([call("GET", "/ota/5678/bin"), call("GET", "/ota/8765/bin")]);
  say(pd.status === 200 && pe.status === 200 && Buffer.compare(Buffer.from(gd.buf), Buffer.from(D)) === 0 && Buffer.compare(Buffer.from(ge.buf), Buffer.from(E)) === 0,
      "5678 與 8765 同時放、同時拿：各自拿到自己的");
  const polls = await Promise.all(Array.from({ length: 20 }, () => call("GET", "/ota/5678/meta")));
  say(polls.every((x) => x.status === 200 && x.json.ready === true && x.json.size === D.length), "同一個配對碼連問 20 次 meta：每次都對");

  if (ttl > 0) {
    console.log(`── 過期（這次測試設 ${ttl} 秒）`);
    await put("9999", C);
    say((await call("GET", "/ota/9999/meta")).json.ready === true, "剛放：在");
    await sleep((ttl + 1.5) * 1000);
    say((await call("GET", "/ota/9999/meta")).json.ready === false && (await call("GET", "/ota/9999/bin")).status === 404, `${ttl + 1.5} 秒後：過期了`);
  }

  for (const p of ["1234", "5678", "8765", "9999"]) await done(p);
  const left = await Promise.all(["4827", "1234", "5678", "8765", "9999"].map((p) => call("GET", `/ota/${p}/meta`)));
  say(left.every((x) => x.json && x.json.ready === false), "收尾：測試放的東西都清掉了");
}
