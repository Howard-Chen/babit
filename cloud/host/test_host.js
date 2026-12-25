// 主機大小切換的主機端（cloud/host）：node cloud/host/test_host.js（不連主機、不用 Docker；要有 bash）
// 驗：看記憶體決定小主機／上課主機的設定、寫進 .env 時只動那三行（金鑰、代碼原樣）、寫兩次結果一樣、暖機程式送對的東西、安裝腳本裝了該裝的
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { spawnSync, spawn } = require("child_process");
const HERE = __dirname, SIZE = path.join(HERE, "babit-size.sh");
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const slash = (p) => p.replace(/\\/g, "/");
const sh = (...args) => { const r = spawnSync("bash", [slash(SIZE), ...args.map(String)], { encoding: "utf8" }); return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() }; };

(async () => {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "babit-host-"));
  try {
    console.log("── 看記憶體決定設定");
    let r = sh("plan", 2014500);
    say(r.code === 0 && r.out === "daily 1 1 1400m 180000 900000 60000", "e2-small（2 GB）：daily，韌體、預覽各同時 1 份，編譯站最多 1400m；慢，所以時間上限放寬（無線 15 分鐘）（" + (r.out || r.err) + "）");
    r = sh("plan", 32870000);
    say(r.out === "class 3 2 10g 90000 240000 20000", "e2-standard-8（32 GB）：class，3 份韌體、2 份預覽、10g、時間上限＝原本上課的設定（" + r.out + "）");
    r = sh("plan", 16380000);
    say(r.out === "class 3 2 10g 90000 240000 20000", "e2-standard-4（16 GB，上課主機開不起來時的備用）：同上課的設定");
    say(sh("plan", "abc").code !== 0 && sh("plan").code !== 0, "記憶體看不懂：結束碼不是 0");

    console.log("── 寫進 .env：只動那幾行");
    const env = path.join(TMP, "a.env");
    const orig = "# 註解\nBABIT_VERSION=b30cb7f\nCLOUDFLARE_TUNNEL_TOKEN=eyJ/a+b=&\\x|\nBABIT_CLAUDE_KEY=sk-ant-x\n#BABIT_FW_SLOTS=3\nBABIT_MEM=10g";   // 最後一行故意沒換行
    fs.writeFileSync(env, orig);
    r = sh("env", slash(env), 1, 1, "1400m", 180000, 900000, 60000);
    const a = fs.readFileSync(env, "utf8");
    say(r.code === 0 && r.out === "", "成功，而且什麼都不印（設定檔裡有金鑰）" + (r.err ? "：" + r.err : ""));
    say(/^BABIT_FW_SLOTS=1$/m.test(a) && /^BABIT_PREVIEW_SLOTS=1$/m.test(a) && /^BABIT_MEM=1400m$/m.test(a), "同時幾份、記憶體都寫進去");
    say(/^BABIT_FW_TIMEOUT=180000$/m.test(a) && /^BABIT_FW_TIMEOUT_RADIO=900000$/m.test(a) && /^BABIT_PREVIEW_TIMEOUT=60000$/m.test(a), "三個時間上限也寫進去");
    const compose = fs.readFileSync(path.join(HERE, "..", "compose.yaml"), "utf8");
    say(["FW_TIMEOUT", "FW_TIMEOUT_RADIO", "PREVIEW_TIMEOUT"].every((k) => compose.includes("BATOPIXEL_" + k + ": ${BABIT_" + k + ":-}")), "compose 有把時間上限交給編譯站（沒填就用編譯站自己的）");
    say(/TUNNEL_URL: http:\/\/station:8930\r?\n/.test(compose), "通道一接上就知道要轉給編譯站（不用等 Cloudflare 把設定送來，那一瞬間進來的請求會回 503）");
    {
    const read = (...f) => fs.readFileSync(path.join(HERE, ...f), "utf8"), num = (text, re) => Number((text.match(re) || [])[1] || 0);
    const grace = num(compose, /TUNNEL_GRACE_PERIOD: (\d+)m/) * 60, stop = Math.min(...[...read("babit-size.sh").matchAll(/docker stop -t (\d+)/g)].map((m) => Number(m[1])));
    const unit = num(read("babit-tunnel.service"), /^TimeoutStopSec=(\d+)/m), ssh = num(read("..", "..", "dev", "cloud-console", "hosts.js"), /serve: (\d+)e3/);
    say(grace === 180 && stop > grace && unit > stop && ssh > unit, "放掉網址時等手上的編完，最多 3 分鐘（小主機一份可能要一兩分鐘）；外面幾層的時限一層比一層長（" + [grace, stop, unit, ssh].join("、") + "）");
    }
    say((a.match(/^BABIT_MEM=/gm) || []).length === 1 && /^#BABIT_FW_SLOTS=3$/m.test(a), "原本有的那一行改掉、不重複；註解掉的範例留著");
    say(a.startsWith("# 註解\nBABIT_VERSION=b30cb7f\nCLOUDFLARE_TUNNEL_TOKEN=eyJ/a+b=&\\x|\nBABIT_CLAUDE_KEY=sk-ant-x\n"), "其他行（版本、通道金鑰、Claude 金鑰）一個字都沒動");
    sh("env", slash(env), 1, 1, "1400m", 180000, 900000, 60000);
    say(fs.readFileSync(env, "utf8") === a, "再寫一次一樣的：檔案不變");
    sh("env", slash(env), 3, 2, "10g", 90000, 240000, 20000);
    const c = fs.readFileSync(env, "utf8");
    say(/^BABIT_FW_SLOTS=3$/m.test(c) && /^BABIT_PREVIEW_SLOTS=2$/m.test(c) && /^BABIT_MEM=10g$/m.test(c) && c.length < a.length + 8, "換回上課的設定");
    say(sh("env", slash(path.join(TMP, "沒有.env")), 1, 1, "1400m", 180000, 900000, 60000).code !== 0, "找不到設定檔：結束碼不是 0，不自己生一份");
    say(sh("env", slash(env), "1;reboot", 1, "1400m", 180000, 900000, 60000).code !== 0 && fs.readFileSync(env, "utf8") === c, "值不是數字：不寫");

    console.log("── 暖機（warm.js 在編譯站的容器裡跑）");
    const got = [];
    const srv = http.createServer((req, res) => {
      let b = ""; req.on("data", (x) => (b += x));
      req.on("end", () => { got.push({ url: req.url, code: req.headers["x-babit-code"], client: req.headers["x-babit-client"], body: b });
        if (req.url === "/version") { res.end("{}"); return; }
        res.write("  "); setTimeout(() => res.end(JSON.stringify(req.headers["x-babit-code"] === "abc12345" ? { ok: true } : { ok: false, needCode: true })), 50); });
    });
    await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
    const ino = path.join(TMP, "s.ino"); fs.writeFileSync(ino, "void setup(){}\nvoid loop(){}\n");
    const warmSrc = fs.readFileSync(path.join(HERE, "warm.js"));
    const warm = (code, n) => new Promise((ok) => {
      const p = spawn(process.execPath, ["-", String(n)], { env: Object.assign({}, process.env, { BATOPIXEL_PORT: String(srv.address().port), BATOPIXEL_CLASS_CODE: code, BABIT_WARM_SKETCH: ino }) });
      let out = ""; p.stdout.on("data", (x) => (out += x)); p.stderr.on("data", (x) => (out += x));
      p.on("close", (rc) => ok({ rc, out }));
      p.stdin.end(warmSrc);
    });
    let w = await warm("abc12345", 3);
    const fw = got.filter((x) => x.url === "/compile/firmware"), pv = got.filter((x) => x.url === "/compile/preview");
    const radio = fw.filter((x) => /^#define LINK/m.test(x.body));
    say(w.rc === 0 && pv.length === 1 && fw.length === 6 && radio.length === 3, "預覽 1 份；韌體照同時幾份就送幾份，一般的和有無線的各一輪（" + pv.length + "、" + fw.length + "）");
    say(new Set(fw.map((x) => x.body)).size === 6 && new Set(fw.map((x) => x.client)).size === 6, "每一份內容、學員代號都不同（不會拿到同一份快取，也不會互相取消）");
    say(!w.out.includes("abc12345"), "課堂代碼不印出來");
    w = await warm("wrong-code", 1);
    say(w.rc !== 0, "編譯站不收：結束碼不是 0");
    srv.close();

    console.log("── 誰接網址（docker、systemctl、curl 換成假的，檔案寫在暫存資料夾）");
    const FAKE = path.join(TMP, "bin"), VAR = path.join(TMP, "var"), LOG = path.join(TMP, "calls.txt");
    fs.mkdirSync(FAKE); fs.mkdirSync(VAR);
    const fake = (name, body) => fs.writeFileSync(path.join(FAKE, name), "#!/usr/bin/env bash\necho \"" + name + " $*\" >> \"$FAKE_LOG\"\n" + body + "\n", { mode: 0o755 });
    fake("docker", 'case "$1 $2" in "ps -aq") echo tun1;; "logs --since") [ -e "$FAKE_VAR/noconn" ] || echo "INF Registered tunnel connection connIndex=0";; esac; true');
    fake("systemctl", 'case "$1" in start) touch "$FAKE_VAR/run";; stop) rm -f "$FAKE_VAR/run";; is-active) [ -e "$FAKE_VAR/run" ];; esac');
    fake("curl", '[ ! -e "$FAKE_VAR/down" ]');
    fake("sleep", "true");
    const run2 = (...args) => {
      fs.writeFileSync(LOG, "");
      const r = spawnSync("bash", ["-c", 'export PATH="$(cd "$1" && pwd):$PATH"; shift; exec bash "$@"', "x", slash(FAKE), slash(SIZE), ...args.map(String)],
        { encoding: "utf8", env: Object.assign({}, process.env, { BABIT_VAR: slash(VAR), FAKE_VAR: slash(VAR), FAKE_LOG: slash(LOG) }) });
      return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim(), calls: fs.readFileSync(LOG, "utf8") };
    };
    const serving = () => fs.existsSync(path.join(VAR, "serving")), running = () => fs.existsSync(path.join(VAR, "run"));
    let v = run2("identity", "111", "daily");
    say(v.code === 0 && v.out === "new" && serving(), "小主機第一次：記下自己的編號、由它接網址" + (v.err ? "：" + v.err : ""));
    v = run2("identity", "111", "daily");
    say(v.out === "same" && serving(), "小主機重開機：還是它，接網址的狀態不變");
    v = run2("serve", "off");
    say(v.code === 0 && !serving() && !running() && /systemctl stop babit-tunnel/.test(v.calls), "serve off：停通道，記住不接");
    v = run2("identity", "111", "daily");
    say(v.out === "same" && !serving(), "上課時小主機自己重開機：不會搶回網址");
    v = run2("serve", "on");
    say(v.code === 0 && serving() && running() && /docker logs --since/.test(v.calls), "serve on：開通道，等到 Cloudflare 登記好才算成功");
    v = run2("identity", "222", "class");
    say(v.out === "new" && !serving(), "複製出來的大主機（編號不同）：先不接網址，等暖機好、控制台切過來");
    fs.writeFileSync(path.join(VAR, "noconn"), "");
    v = run2("serve", "on");
    say(v.code !== 0 && !serving() && !running(), "通道登記不上：結束碼不是 0，而且收回來，不會留一條半通的");
    fs.rmSync(path.join(VAR, "noconn"));

    console.log("── 小主機的看門狗：上課的大主機不見了就自己接回來");
    run2("identity", "111", "daily"); run2("serve", "off");
    v = run2("watch", "daily");
    say(!serving() && v.code === 0, "網址還通：不動");
    fs.writeFileSync(path.join(VAR, "down"), "");
    run2("watch", "daily"); run2("watch", "daily");
    say(!serving(), "連續兩次不通：再等等（可能只是切換中）");
    run2("watch", "daily");
    say(serving() && running(), "連續三次不通：小主機接回來");
    run2("serve", "off"); fs.rmSync(path.join(VAR, "down")); fs.writeFileSync(path.join(VAR, "down"), "");
    run2("watch", "daily"); run2("watch", "daily"); fs.rmSync(path.join(VAR, "down")); run2("watch", "daily");
    fs.writeFileSync(path.join(VAR, "down"), ""); run2("watch", "daily");
    say(!serving(), "中間通過一次就重新算");
    v = run2("watch", "class"); run2("watch", "class"); run2("watch", "class");
    say(!serving(), "大主機不做這件事（還沒暖機好不能自己接）");

    console.log("── 開機服務與安裝腳本");
    const size = fs.readFileSync(SIZE, "utf8"), inst = fs.readFileSync(path.join(HERE, "install.sh"), "utf8"), unit = fs.readFileSync(path.join(HERE, "babit-size.service"), "utf8");
    say(/After=.*docker\.service/.test(unit) && /ExecStart=\/usr\/local\/sbin\/babit-size boot/.test(unit) && /Type=oneshot/.test(unit) && /WantedBy=multi-user\.target/.test(unit), "開機、Docker 起來之後跑一次 babit-size boot");
    say(/com\.docker\.compose\.project\.working_dir/.test(size), "從容器的標籤找現在部署的資料夾（換版本不用改這支）");
    say(/up -d --no-deps station/.test(size), "只重開編譯站，通道和歐巴助教不動");
    say(/babit-size\.json/.test(size) && /systemctl enable/.test(inst) && /max-size/.test(inst), "寫準備好了沒的狀態檔；安裝時設開機啟動、限制紀錄檔大小（一直開著才不會塞滿硬碟）");
    const tun = fs.readFileSync(path.join(HERE, "babit-tunnel.service"), "utf8"), tim = fs.readFileSync(path.join(HERE, "babit-watch.timer"), "utf8");
    say(/Restart=always/.test(tun) && /babit-size tunnel/.test(tun) && !/WantedBy/.test(tun), "通道由系統顧著（當掉自動重開），但不會開機就自己跑：要不要接由 babit-size 決定");
    say(/update --restart=no/.test(size), "通道的容器不讓 Docker 自己開：複製出來的大主機才不會一開機就搶到學員");
    say(/OnUnitActiveSec=1min/.test(tim) && /babit-watch\.timer/.test(inst) && /babit-tunnel\.service/.test(inst), "每分鐘看一次；安裝腳本都有裝");
    for (const f of ["babit-size.sh", "install.sh"]) {
      const b = fs.readFileSync(path.join(HERE, f));
      say(!b.includes(0x0d) && spawnSync("bash", ["-n", slash(path.join(HERE, f))]).status === 0, f + "：LF、bash 語法沒問題");
      say(!/cat[^\n]*\.env|echo[^\n]*(TOKEN|KEY|CODE)=/.test(b.toString("utf8")), f + "：不印設定檔內容");
    }
  } catch (e) { say(false, "測試中斷：" + ((e && e.stack) || e)); }
  finally { fs.rmSync(TMP, { recursive: true, force: true }); }
  console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
  process.exit(bad ? 1 : 0);
})();
