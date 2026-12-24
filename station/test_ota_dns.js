// 無線上傳：編譯站的備用 DNS（ota.js 的 withDnsFallback）：node station/test_ota_dns.js（不用開編譯站、不用工具鏈、不連外面）
// 場地的路由器 DNS 時好時壞：系統查不到置物櫃的網址（ENOTFOUND）時改問公用 DNS。測試在本機開一個小 DNS（UDP）和一個假的置物櫃（HTTP），
// 「系統的 DNS」用假的 fetch 丟跟 Node 一樣的錯誤（TypeError("fetch failed")，cause.code＝ENOTFOUND）
const dgram = require("dgram"), http = require("http");
const { withDnsFallback, publicLookup, createOta, PUBLIC_DNS } = require("./ota.js");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const dnsError = (code = "ENOTFOUND", host = "x") => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(`getaddrinfo ${code} ${host}`), { code }) });
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

// 小 DNS：names 裡有的名稱回 A 記錄，沒有的回 NXDOMAIN；AAAA 一律回「有這個名稱、沒有位址」。asked 記下問過的名稱
function dnsServer(names) {
  const s = dgram.createSocket("udp4");
  s.asked = [];
  s.on("message", (q, from) => {
    let o = 12;
    const labels = [];
    while (q[o]) { labels.push(q.subarray(o + 1, o + 1 + q[o]).toString()); o += q[o] + 1; }
    o += 1;
    const type = q.readUInt16BE(o);
    o += 4;
    const name = labels.join(".").toLowerCase(), ip = names[name];
    s.asked.push(name);
    const ans = ip && type === 1 ? Buffer.concat([Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]), Buffer.from(ip.split(".").map(Number))]) : Buffer.alloc(0);
    const h = Buffer.alloc(12);
    h.writeUInt16BE(q.readUInt16BE(0), 0);
    h.writeUInt16BE(0x8180 | (ip ? 0 : 3), 2);
    h.writeUInt16BE(1, 4);
    h.writeUInt16BE(ans.length ? 1 : 0, 6);
    s.send(Buffer.concat([h, q.subarray(12, o), ans]), from.port, from.address);
  });
  return new Promise((resolve) => s.bind(0, "127.0.0.1", () => resolve(s)));
}

(async () => {
  console.log("── 什麼時候改走公用 DNS（假的 fetch、假的請求）");
  say(JSON.stringify(PUBLIC_DNS) === JSON.stringify(["8.8.8.8", "1.1.1.1"]), "公用 DNS 是 Google 8.8.8.8、Cloudflare 1.1.1.1");
  {
    let t = 0, sys = 0, pub = 0, sysErr = null, pubDo = null;
    const f = withDnsFallback(async () => { sys++; if (sysErr) throw sysErr; return json({ via: "sys" }); },
      { now: () => t, stickyMs: 1000, request: async (lookup, url, opts) => { pub++; return pubDo(lookup, url, opts); } });
    const via = async (url) => (await (await f(url)).json()).via;
    say(await via("https://ota.bato.tw/ota/1234/status") === "sys" && pub === 0, "系統查得到：照舊，不碰公用 DNS");
    sysErr = dnsError();
    pubDo = async (lookup, url, opts) => json({ via: "pub", url, method: opts.method || "GET", lookup: typeof lookup });
    const r = await f("https://ota.bato.tw/ota/1234/bin", { method: "PUT" });
    const b = await r.json();
    say(r.status === 200 && b.via === "pub" && b.url === "https://ota.bato.tw/ota/1234/bin" && b.method === "PUT" && b.lookup === "function",
        "系統查不到（ENOTFOUND）：改走公用 DNS，網址與方法照原樣");
    sys = 0; pub = 0;
    say(await via("https://ota.bato.tw/ota/1234/status") === "pub" && sys === 0 && pub === 1, "查到之後的一段時間：直接走公用 DNS，不再先等系統的");
    say(await via("https://other.example.com/x") === "pub" && sys === 1, "直接走只限查不到過的那個網址名稱，別的網址先問系統");
    t = 1000; sys = 0; sysErr = null;
    say(await via("https://ota.bato.tw/ota/1234/status") === "sys" && sys === 1, "過了那段時間：回到先問系統（路由器可能好了）");
    for (const code of ["EAI_AGAIN", "EAI_FAIL"]) {
      sysErr = dnsError(code);
      say(await via("https://ota.bato.tw/x") === "pub", `${code} 也算查不到`);
      t += 1000;
    }
    sysErr = dnsError("ECONNREFUSED"); pub = 0;
    let e = null;
    try { await f("https://ota.bato.tw/x"); } catch (x) { e = x; }
    say(e === sysErr && pub === 0, "不是 DNS 的錯（連得到位址、連線被拒）：照原樣丟，不改走公用 DNS");
    sysErr = dnsError(); pub = 0; t += 1000;
    for (const url of ["https://127.0.0.1:8958/x", "http://localhost:8954/x", "http://ota-relay:8090/ota/1/status", "http://[::1]:8954/x"]) {
      e = null;
      try { await f(url); } catch (x) { e = x; }
      say(e === sysErr && pub === 0, "不改走公用 DNS：" + url);
    }
    const lookupFail = Object.assign(new Error("queryA ETIMEOUT ota.bato.tw"), { code: "ETIMEOUT", bpLookup: true });
    pubDo = async () => { throw lookupFail; };
    e = null;
    try { await f("https://ota.bato.tw/x"); } catch (x) { e = x; }
    say(e === sysErr, "公用 DNS 也查不到（被擋、逾時）：報原本的錯（ENOTFOUND）");
    sysErr = null; sys = 0;
    say(await via("https://ota.bato.tw/x") === "sys" && sys === 1, "公用 DNS 查不到的那一次不算「走公用的那段時間」");
    const reset = Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    sysErr = dnsError(); pubDo = async () => { throw reset; };
    e = null;
    try { await f("https://ota.bato.tw/x"); } catch (x) { e = x; }
    say(e === reset, "公用 DNS 查到了、可是連線斷了：報連線的錯");
    // 走公用 DNS 的那段時間裡公用 DNS 查不到了：回到系統的
    t += 1000; sysErr = dnsError(); pubDo = async () => json({ via: "pub" });
    await f("https://ota.bato.tw/x");
    sysErr = null; sys = 0; pubDo = async () => { throw lookupFail; };
    say(await via("https://ota.bato.tw/x") === "sys" && sys === 1, "走公用 DNS 的那段時間裡公用 DNS 也查不到：改問系統");
  }

  console.log("── 真的問 DNS、真的連（本機的小 DNS 與假的置物櫃）");
  const dns = await dnsServer({ "locker.babit.test": "127.0.0.1" });
  const servers = ["127.0.0.1:" + dns.address().port];
  const seen = [];
  const web = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      seen.push({ method: req.method, url: req.url, host: req.headers.host, len: req.headers["content-length"], code: req.headers["x-babit-code"], body });
      if (req.url.endsWith("/nobody")) { res.writeHead(204); return res.end(); }
      if (req.headers["x-babit-code"] !== "sekrit") { res.writeHead(401, { "content-type": "application/json" }); return res.end('{"ok":false,"error":"代碼不對"}'); }
      if (req.method === "PUT") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ ok: true, seq: 42, size: body.length })); }
      res.writeHead(200, { "content-type": "application/json", "x-test": "yes" });
      res.end(JSON.stringify({ ok: true, state: "waiting" }));
    });
  });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  const base = "http://locker.babit.test:" + web.address().port;
  {
    const lk = publicLookup(servers);
    const one = await new Promise((r) => lk("locker.babit.test", {}, (e, a, fam) => r({ e, a, fam })));
    const all = await new Promise((r) => lk("locker.babit.test", { all: true }, (e, list) => r({ e, list })));
    const miss = await new Promise((r) => lk("nobody.babit.test", {}, (e) => r(e)));
    say(!one.e && one.a === "127.0.0.1" && one.fam === 4, "lookup：問指定的 DNS，回位址與 IPv4");
    say(!all.e && JSON.stringify(all.list) === JSON.stringify([{ address: "127.0.0.1", family: 4 }]), "lookup（all）：回清單（net 自動挑 IPv4／IPv6 時用這個）");
    say(miss && miss.bpLookup === true && /ENOTFOUND|ENODATA/.test(miss.code || ""), "lookup：沒有這個名稱 → 錯誤標成「查不到」" + (miss && miss.code));
  }
  {
    const f = withDnsFallback(async (url) => { throw dnsError("ENOTFOUND", new URL(url).hostname); }, { servers });
    const r = await f(base + "/ota/1234/status", { headers: { "X-Babit-Code": "sekrit" }, signal: AbortSignal.timeout(5000) });
    const b = await r.json();
    say(r.status === 200 && b.state === "waiting" && r.headers.get("x-test") === "yes", "系統查不到 → 問小 DNS 拿到位址、連上假的置物櫃、回應照 fetch 的樣子讀");
    const last = seen[seen.length - 1];
    say(last.host === "locker.babit.test:" + web.address().port && last.code === "sekrit", "送出去的 Host 是網址名稱（不是 IP）、標頭照帶");
    const app = Buffer.alloc(300000, 7);
    const p = await f(base + "/ota/1234/bin", { method: "PUT", body: app, headers: { "X-Babit-Code": "sekrit", "Content-Type": "application/octet-stream" } });
    const pb = await p.json();
    const put = seen[seen.length - 1];
    say(p.status === 200 && pb.seq === 42 && put.len === "300000" && put.body.equals(app), "PUT 韌體：位元組一個不差、帶 Content-Length");
    const no = await f(base + "/ota/1234/status", { headers: { "X-Babit-Code": "wrong" } });
    say(no.status === 401 && (await no.json()).error === "代碼不對", "置物櫃回 401：狀態碼與內容照原樣");
    const nb = await f(base + "/nobody", { headers: { "X-Babit-Code": "sekrit" } });
    say(nb.status === 204 && (await nb.text()) === "", "沒有內容的回應（204）也接得住");
    let e = null;
    try { await f("http://nobody.babit.test:" + web.address().port + "/x"); } catch (x) { e = x; }
    say(e && e.cause && e.cause.code === "ENOTFOUND", "公用 DNS 也沒有這個名稱：報原本的 ENOTFOUND");
  }

  console.log("── 編譯站（createOta）經過備用 DNS");
  {
    const failing = async (url) => { throw dnsError("ENOTFOUND", new URL(url).hostname); };
    const ota = createOta({ config: { url: base, code: "sekrit" }, compileApp: async () => ({ ok: true, app: Buffer.from("firmware!") }),
                            fetch: withDnsFallback(failing, { servers }) });
    const s = await ota.send("1234", "void setup(){}", null);
    say(s.ok === true && s.seq === 42 && s.size === 9, "無線上傳：路由器的 DNS 查不到也送得進置物櫃" + JSON.stringify(s));
    const st = await ota.status("1234");
    say(st.status === 200 && st.body.state === "waiting", "查進度：照樣問得到");
    const lost = createOta({ config: { url: "http://nobody.babit.test:" + web.address().port, code: "sekrit" },
                             compileApp: async () => ({ ok: true, app: Buffer.from("x") }), fetch: withDnsFallback(failing, { servers }) });
    const ls = await lost.send("1234", "x", null);
    say(ls.ok === false && ls.error === "連不上置物櫃（ENOTFOUND）：電腦有連網嗎？", "兩邊都查不到：錯誤訊息跟原本一樣 " + ls.error);
  }
  say(dns.asked.includes("locker.babit.test"), "真的有問到本機的小 DNS");

  web.close();
  dns.close();
  console.log(bad ? `\n${bad} 項沒過` : "\n全部通過");
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
