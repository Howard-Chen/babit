// 無線上傳（試做）燈板那一側的純函式驗證：node preview/test_ota.js（不需要編譯站、不需要板子）
// 用 emsdk 直接把 preview/ota_harness.cpp 編成兩份（PANEL 8、16），逐項核對：
//   配對碼（CRC32(MAC 6 個位元組) % 10000，補滿 4 位）
//   更新模式的畫面：8×8 配對碼跑馬燈（字型、每格 100 毫秒、往左移、一輪 30 格）、16×16 兩列、最下面一列的七種狀態燈號
//   序列埠收到的 BPWIFI 那一行怎麼解讀、置物櫃 meta 的回應怎麼解讀、Wi-Fi 斷線原因怎麼分類、要先連哪一組
//   序列埠的 Wi-Fi 指令（2026-12-08，工具頁的「Wi-Fi 設定」用）：BPWIFI+ 加進去、BPWIFI? 只回名稱、BPWIFI- 全部清掉，密碼不回顯
//   回報進度送出去的 JSON
// 板子才有的部分（Wi-Fi、HTTPS、寫進程式槽）不在這裡，韌體編不編得過看 preview/test_ota_fw.js。
const fs = require("fs"), os = require("os"), path = require("path"), zlib = require("zlib");
const { execFileSync } = require("child_process");
const { resolveTools } = require("../station/toolpaths.js");

const ROOT = path.join(__dirname, "..");
const TOOLS = resolveTools({ root: path.join(ROOT, "station"), exists: fs.existsSync, readdir: fs.readdirSync });
const FW = path.join(ROOT, "firmware", "BatoPixelS0");
const OUT = path.join(ROOT, "station", "tmp", "ota_harness");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };

function build(panel) {
  fs.mkdirSync(OUT, { recursive: true });
  const out = path.join(OUT, "ota" + panel + ".js");
  const env = Object.assign({}, process.env, {
    PATH: [path.join(TOOLS.emsdk, "upstream", "emscripten"), path.join(TOOLS.emsdk, "upstream", "bin"),
           path.dirname(TOOLS.node), path.dirname(TOOLS.python)].join(TOOLS.delimiter) + TOOLS.delimiter + process.env.PATH,
    EMSDK: TOOLS.emsdk, EMSDK_PYTHON: TOOLS.python, EMSDK_NODE: TOOLS.node,
  });
  const exports = ["_malloc", "_free", "_t_fb", "_t_w", "_t_crc32", "_t_pair", "_t_draw", "_t_parse_wifi", "_t_net_ssid", "_t_net_pass",
    "_t_wifi_err", "_t_parse_meta", "_t_meta_ready", "_t_meta_seq", "_t_meta_size", "_t_meta_sha", "_t_reason_kind", "_t_hex_eq",
    "_t_pick", "_t_progress_json", "_t_cmd", "_t_cmd_reply", "_t_cmd_count", "_t_cmd_ssid", "_t_cmd_pass",
    "_t_chip", "_t_pair_cmd", "_t_pair_got", "_t_pair_reply", "_t_dns_slot", "_t_dns_slots"];
  execFileSync(TOOLS.python, [TOOLS.emcc, path.join(__dirname, "ota_harness.cpp"), "-I", FW, "-O1", "-DPANEL=" + panel,
    "-sMODULARIZE=1", "-sEXPORT_NAME=createOta", "-sSINGLE_FILE=1", "-sENVIRONMENT=node",
    "-sEXPORTED_FUNCTIONS=" + exports.join(","),
    "-sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP32,UTF8ToString,stringToUTF8,lengthBytesUTF8", "-o", out], { env, stdio: "pipe" });
  return require(out);
}

// 跟巴特 2026-12-06 看過的模擬圖（docs/mockups/…/w_pairing_code_marquee_on_8x8_panel.html）同一套 5×7 字型
const F7 = { 0: ["01110", "10001", "10011", "10101", "11001", "10001", "01110"], 1: ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  2: ["01110", "10001", "00001", "00010", "00100", "01000", "11111"], 3: ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  4: ["00010", "00110", "01010", "10010", "11111", "00010", "00010"], 5: ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  6: ["00110", "01000", "10000", "11110", "10001", "10001", "01110"], 7: ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  8: ["01110", "10001", "10001", "01110", "10001", "10001", "01110"], 9: ["01110", "10001", "10001", "01111", "00001", "00010", "01100"] };
// 跑馬燈的整條：每個數字 5 格寬＋1 格間隔，四個數字後面再空 6 格，一共 30 格；數字在第 1–7 列（最上面 7 列）
function tape(code) {
  const t = [];
  for (let x = 0; x < 30; x++) {
    const col = [0, 0, 0, 0, 0, 0, 0], d = Math.floor(x / 6), cx = x % 6;
    if (d < 4 && cx < 5) for (let r = 0; r < 7; r++) col[r] = F7[code[d]][r][cx] === "1" ? 1 : 0;
    t.push(col);
  }
  return t;
}

const S = { SCANNING: 0, CONNECTING: 1, WAITING: 2, DOWNLOADING: 3, NO_WIFI: 4, BAD_PASS: 5, NO_CLOUD: 6 };

async function run(panel) {
  const m = await build(panel)();
  const W = m._t_w();
  say(W === panel, `PANEL ${panel}：寬 ${W}`);
  const str = (s) => { const n = m.lengthBytesUTF8(s) + 1, p = m._malloc(n); m.stringToUTF8(s, p, n); return p; };
  const draw = (state, ms, pct = 0, code = "4027") => {
    const c = str(code); m._t_draw(state, ms, pct, c); m._free(c);
    const fb = m.HEAPU8.subarray(m._t_fb(), m._t_fb() + W * W * 3);
    return (x, y) => [fb[(y * W + x) * 3], fb[(y * W + x) * 3 + 1], fb[(y * W + x) * 3 + 2]];
  };
  const lit = (p) => p[0] + p[1] + p[2] > 0;
  const isBlue = (p) => p[2] > 0 && p[0] === 0 && p[1] === 0;
  const isGreen = (p) => p[1] > 0 && p[0] === 0 && p[2] === 0;
  const isRed = (p) => p[0] > 0 && p[1] === 0 && p[2] === 0;
  const row = (px, y) => Array.from({ length: W }, (_, x) => px(x, y));
  const bar = (px) => row(px, W - 1);

  // ── 配對碼的數字 ─────────────────────────────────────────────
  if (panel === 8) {
    const t = tape("4027");
    let okAll = true, firstBad = "";
    for (const ms of [0, 100, 250, 1700, 2900, 3000, 3100, 12345]) {
      const px = draw(S.WAITING, ms), off = Math.floor(ms / 100) % 30;
      for (let x = 0; x < 8; x++) for (let y = 0; y < 7; y++) {
        const want = t[(off + x) % 30][y] === 1;
        if (lit(px(x, y)) !== want && okAll) { okAll = false; firstBad = `ms=${ms} (${x},${y}) 應該${want ? "亮" : "暗"}`; }
      }
    }
    say(okAll, "8×8 跑馬燈：每格 100 毫秒往左移一格、一輪 30 格、字型跟模擬圖一樣" + (firstBad ? "（" + firstBad + "）" : ""));
    const px = draw(S.WAITING, 0, 0, "4027");
    const c = px(1, 0);   // 「4」的第一列 00010 → x=3 亮；改看 (3,0)
    const on = px(3, 0);
    say(lit(on) && on[0] === on[1] && on[1] === on[2], `8×8：數字是白色（${on.join(",")}）`);
    void c;
    // 換一組數字也對（0–9 都看過）
    let okDigits = true;
    for (const code of ["0123", "4567", "8901", "9999", "0007"]) {
      const tt = tape(code);
      for (const ms of [0, 600, 1200, 1800, 2400]) {
        const p = draw(S.WAITING, ms, 0, code), off = Math.floor(ms / 100) % 30;
        for (let x = 0; x < 8; x++) for (let y = 0; y < 7; y++) if (lit(p(x, y)) !== (tt[(off + x) % 30][y] === 1)) okDigits = false;
      }
    }
    say(okDigits, "8×8：0–9 每個數字的字型都對");
  } else {
    let okAll = true;
    for (const code of ["4027", "0123", "4567", "8999"]) for (const ms of [0, 777, 5000]) {
      const px = draw(S.WAITING, ms, 0, code);
      const at = [[2, 0, code[0]], [9, 0, code[1]], [2, 8, code[2]], [9, 8, code[3]]];
      const want = Array.from({ length: 15 }, () => new Array(16).fill(false));
      for (const [x0, y0, d] of at) for (let r = 0; r < 7; r++) for (let cx = 0; cx < 5; cx++) if (F7[d][r][cx] === "1") want[y0 + r][x0 + cx] = true;
      for (let y = 0; y < 15; y++) for (let x = 0; x < 16; x++) if (lit(px(x, y)) !== want[y][x]) okAll = false;
    }
    say(okAll, "16×16：四個數字排兩列（左上角在 (2,0)、(9,0)、(2,8)、(9,8)），不會動，其他格子是暗的");
  }

  // ── 最下面一列：狀態 ─────────────────────────────────────────
  {
    // 藍點／紅點來回：每 80 毫秒走一格，0 → W-1 → 0
    const want = [];
    for (let k = 0; k < 2 * (W - 1) * 2; k++) { const p = k % (2 * (W - 1)); want.push(p < W ? p : 2 * (W - 1) - p); }
    for (const [st, isC, name] of [[S.SCANNING, isBlue, "藍點來回（在找 Wi-Fi）"], [S.NO_WIFI, isRed, "紅點來回（找不到存好的 Wi-Fi）"]]) {
      let ok = true;
      want.forEach((x, k) => {
        const b = bar(draw(st, k * 80));
        const on = b.map((p, i) => (lit(p) ? i : -1)).filter((i) => i >= 0);
        if (on.length !== 1 || on[0] !== x || !isC(b[x])) ok = false;
      });
      say(ok, `${W}×${W} ${name}：一次只亮一顆，每 80 毫秒走一格、走到底折回來`);
    }
    for (const [st, isC, name] of [[S.CONNECTING, isBlue, "藍色整排閃（正在連）"], [S.BAD_PASS, isRed, "紅色整排閃（密碼不對）"]]) {
      const a = bar(draw(st, 0)), b = bar(draw(st, 400)), c = bar(draw(st, 800));
      say(a.every(isC) && b.every((p) => !lit(p)) && c.every(isC), `${W}×${W} ${name}：亮 400 毫秒、暗 400 毫秒`);
    }
    say(bar(draw(S.WAITING, 0)).every(isGreen) && bar(draw(S.WAITING, 9999)).every(isGreen), `${W}×${W} 綠色整排（連上了、等新程式）`);
    const fill = (pct) => bar(draw(S.DOWNLOADING, 0, pct)).filter(lit).length;
    const b50 = bar(draw(S.DOWNLOADING, 0, 50));
    say(fill(0) === 0 && fill(100) === W && b50.slice(0, W / 2).every(isGreen) && b50.slice(W / 2).every((p) => !lit(p)) && fill(25) === W / 4,
      `${W}×${W} 綠色由左填到右（下載中）：0% 全暗、25% 亮 ${W / 4} 顆、50% 左半、100% 全亮`);
    const half = bar(draw(S.DOWNLOADING, 0, Math.round(100 / W / 2)));   // 半格：第一顆亮一半
    say(half[0][1] > 0 && half[0][1] < bar(draw(S.DOWNLOADING, 0, 100))[0][1], `${W}×${W} 下載中：還沒滿的那一格亮一半`);
    const n0 = bar(draw(S.NO_CLOUD, 0)), n1 = bar(draw(S.NO_CLOUD, 400));
    say(n0.slice(0, W / 2).every(isRed) && n0.slice(W / 2).every((p) => !lit(p)) && n1.slice(W / 2).every(isRed) && n1.slice(0, W / 2).every((p) => !lit(p)),
      `${W}×${W} 紅色分左右兩段、輪流閃（Wi-Fi 連上了但連不上雲端）`);
    // 狀態列不會蓋到數字、數字不會蓋到狀態列
    const p = draw(S.WAITING, 0, 0, "8888");
    say(row(p, W - 2).every((q) => !isGreen(q)), `${W}×${W}：狀態列只有最下面一列`);
  }

  // ── 這一部分兩種尺寸一樣，只在 8×8 那一份測 ─────────────────
  if (panel !== 8) return;
  const buf = (bytes) => { const p = m._malloc(bytes.length); m.HEAPU8.set(bytes, p); return p; };
  {
    const p = buf(Buffer.from("123456789"));
    say(m._t_crc32(p, 9) >>> 0 === 0xcbf43926, "CRC32 的標準測試值（\"123456789\" → cbf43926）");
    m._free(p);
    let ok = true;
    for (const mac of [[0x24, 0x0a, 0xc4, 0x12, 0x34, 0x56], [0, 0, 0, 0, 0, 0], [0xf4, 0x12, 0xfa, 0x9b, 0xc0, 0x01], [0xff, 0xff, 0xff, 0xff, 0xff, 0xff]]) {
      const q = buf(Buffer.from(mac)), o = m._malloc(8);
      m._t_pair(q, o);
      const got = m.UTF8ToString(o), want = String(zlib.crc32(Buffer.from(mac)) % 10000).padStart(4, "0");
      if (got !== want) { ok = false; console.log(`    MAC ${Buffer.from(mac).toString("hex")}：${got}，應該是 ${want}`); }
      m._free(q); m._free(o);
    }
    say(ok, "配對碼＝CRC32(MAC 6 個位元組，照 esptool 印的順序) % 10000，不足 4 位前面補 0");
  }
  {
    const wifi = (s) => { const p = str(s); const r = m._t_parse_wifi(p); m._free(p); return r; };
    const ss = (i) => m.UTF8ToString(m._t_net_ssid(i)), pw = (i) => m.UTF8ToString(m._t_net_pass(i));
    say(wifi('{"networks":[{"ssid":"Babit","pass":"12345678"},{"pass":"abcdefgh","ssid":"教室 Wi-Fi"}]}') === 2 &&
      ss(0) === "Babit" && pw(0) === "12345678" && ss(1) === "教室 Wi-Fi" && pw(1) === "abcdefgh", "BPWIFI：兩組、名稱與密碼的順序不拘、中文名稱");
    say(wifi(' { "networks" : [ { "ssid" : "\\u6559\\u5ba4 \\"A\\"", "pass" : "a\\\\b\\/cdefg", "note": {"x":[1,2,null,true]} } ] } ') === 1 &&
      ss(0) === '教室 "A"' && pw(0) === "a\\b/cdefg", "BPWIFI：\\u 跳脫（Python 預設的寫法）、引號、反斜線、多的欄位不管");
    say(wifi('{"networks":[{"ssid":"\\ud83d\\ude00cafe","pass":""}]}') === 1 && ss(0) === "😀cafe" && pw(0) === "", "BPWIFI：沒有密碼的開放網路、超出 BMP 的字（成對的 \\u）");
    const many = { networks: Array.from({ length: 11 }, (_, i) => ({ ssid: "n" + i, pass: "password" })) };
    const errs = [
      ["{", "壞掉的 JSON"], ['{"nets":[]}', "沒有 networks"], ['{"networks":[]}', "一組都沒有"],
      ['{"networks":[{"ssid":"","pass":"12345678"}]}', "名稱是空的"],
      ['{"networks":[{"ssid":"' + "x".repeat(33) + '","pass":"12345678"}]}', "名稱超過 32 位元組"],
      ['{"networks":[{"ssid":"a","pass":"1234567"}]}', "密碼不到 8 個字"],
      ['{"networks":[{"ssid":"a","pass":"' + "p".repeat(64) + '"}]}', "密碼超過 63 個字"],
      [JSON.stringify(many), "超過 10 組"],
      ['{"networks":[{"ssid":"a","pass":"12345678"}]} xyz', "後面有多的東西"],
      ['{"networks":[{"ssid":"a","pass":12345678}]}', "密碼不是字串"],
    ];
    for (const [s, why] of errs) {
      const r = wifi(s);
      say(r < 0 && m.UTF8ToString(m._t_wifi_err(r)).length > 0, `BPWIFI 不收：${why}（${r}，${m.UTF8ToString(m._t_wifi_err(r))}）`);
    }
    say(wifi(JSON.stringify({ networks: many.networks.slice(0, 10) })) === 10, "BPWIFI：剛好 10 組可以");
  }
  {
    // ── 序列埠的 Wi-Fi 指令（一次一次接著送，燈板裡存的會留著）
    const cmd = (s) => { const p = str(s); const r = m._t_cmd(p); m._free(p); return [r, m.UTF8ToString(m._t_cmd_reply())]; };
    const names = () => Array.from({ length: m._t_cmd_count() }, (_, i) => m.UTF8ToString(m._t_cmd_ssid(i)));
    const pass = (i) => m.UTF8ToString(m._t_cmd_pass(i));
    const nets = (...a) => JSON.stringify({ networks: a.map(([ssid, p]) => ({ ssid, pass: p })) });
    let [r, rep] = cmd("BPWIFI?");
    say(r === 1 && rep === "BPWIFI LIST []", `BPWIFI?：一組都沒存 →「${rep}」`);
    [r, rep] = cmd("BPWIFI+ " + nets(["家裡", "homepass1"]));
    say(r === 2 && rep === "BPWIFI OK 1" && JSON.stringify(names()) === '["家裡"]' && pass(0) === "homepass1", `BPWIFI+：加一組 →「${rep}」`);
    [r, rep] = cmd("BPWIFI+ " + nets(["教室", "classroom"], ["家裡", "newpass22"]));
    say(r === 2 && rep === "BPWIFI OK 2" && JSON.stringify(names()) === '["家裡","教室"]' && pass(0) === "newpass22" && pass(1) === "classroom",
        `BPWIFI+：同名的換密碼（位置不變）、新的加在後面 →「${rep}」${JSON.stringify(names())}`);
    [r, rep] = cmd("BPWIFI?");
    say(r === 1 && rep.startsWith("BPWIFI LIST ") && JSON.stringify(JSON.parse(rep.slice(12))) === '["家裡","教室"]' && !/newpass22|classroom/.test(rep),
        `BPWIFI?：只回名稱、不回密碼 →「${rep}」`);
    [r, rep] = cmd("BPWIFI+ " + nets(["A", "aaaaaaaa"], ["A", "bbbbbbbb"]));
    say(r === 2 && rep === "BPWIFI OK 3" && names()[2] === "A" && pass(2) === "bbbbbbbb", "BPWIFI+：同一次送兩組同名的，後面那組算數");
    [r, rep] = cmd("BPWIFI+ " + nets(["x", "1234567"]));
    say(r === 1 && /^BPWIFI ERR /.test(rep) && names().length === 3 && !/1234567/.test(rep), `BPWIFI+ 不收（密碼太短）：原本的不動、不回顯密碼 →「${rep}」`);
    [r, rep] = cmd("BPWIFI+ {");
    say(r === 1 && /^BPWIFI ERR /.test(rep) && names().length === 3, "BPWIFI+ 不收（JSON 壞掉）：原本的不動");
    const more = Array.from({ length: 7 }, (_, i) => ["n" + i, "password"]);
    [r, rep] = cmd("BPWIFI+ " + nets(...more));
    say(r === 2 && rep === "BPWIFI OK 10" && names().length === 10, "BPWIFI+：加到剛好 10 組可以");
    [r, rep] = cmd("BPWIFI+ " + nets(["n0", "changed1"], ["第十一組", "password"]));
    say(r === 1 && /^BPWIFI ERR /.test(rep) && /10/.test(rep) && names().length === 10 && pass(3) === "password",
        `BPWIFI+：加完會超過 10 組 → 整個不收、原本的不動 →「${rep}」`);
    [r, rep] = cmd("BPWIFI+ " + nets(["n0", "changed1"]));
    say(r === 2 && rep === "BPWIFI OK 10" && pass(3) === "changed1", "BPWIFI+：已經 10 組，只換密碼可以");
    [r, rep] = cmd("BPWIFI " + nets(["只剩這組", ""]));
    say(r === 2 && rep === "BPWIFI OK 1" && JSON.stringify(names()) === '["只剩這組"]', "BPWIFI（沒有加號）照舊整份換掉（老師的 dev/ota_wifi.py 在用）");
    [r, rep] = cmd("BPWIFI-");
    say(r === 2 && rep === "BPWIFI OK 0" && names().length === 0, `BPWIFI-：全部清掉 →「${rep}」`);
    const odd = ['引號"與\\反斜線', "tab\there"];
    [r, rep] = cmd("BPWIFI+ " + nets([odd[0], "password"], [odd[1], ""]));
    [r, rep] = cmd("BPWIFI?");
    let parsed = null;
    try { parsed = JSON.parse(rep.slice(12)); } catch (_) {}
    say(r === 1 && JSON.stringify(parsed) === JSON.stringify(odd), `BPWIFI?：名稱有引號、反斜線、控制字元也是合法的 JSON →「${rep}」`);
    say(cmd("hello")[0] === 0 && cmd("BPWIFIX")[0] === 0 && cmd("[ota] 什麼")[0] === 0 && cmd("")[0] === 0, "別的字不理（回 0、不回答）");
    [r, rep] = cmd("BPWIFI? ");
    say(r === 1 && rep.startsWith("BPWIFI LIST "), "BPWIFI? 後面多空白也算");
    say(cmd("BPPAIR?")[0] === 0 && cmd("BPPAIR 1234")[0] === 0 && cmd("BPPAIR-")[0] === 0, "配對碼的指令不歸 Wi-Fi 管（BPWIFI 那一套回 0）");
  }
  {
    // ── 配對碼可以改（2026-12-09 巴特定）：預設照舊用晶片序號算；備案是替單一塊燈板改號碼。課前老師用工具頁的「Wi-Fi 設定」接每一塊時，
    // 工具讀配對碼與晶片序號的雜湊（分辨是不是同一塊，不送完整的 MAC），檢查這一批有沒有同號
    const fnv = (bytes) => { let h = 0x811c9dc5; for (const b of bytes) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); };
    const chip = (mac) => { const q = buf(Buffer.from(mac)), o = m._malloc(16); m._t_chip(q, o); const s = m.UTF8ToString(o); m._free(q); m._free(o); return s; };
    const macs = [[0x24, 0x0a, 0xc4, 0x12, 0x34, 0x56], [0x24, 0x0a, 0xc4, 0x12, 0x34, 0x57], [0, 0, 0, 0, 0, 0], [0xf4, 0x12, 0xfa, 0x9b, 0xc0, 0x01]];
    const hs = macs.map(chip);
    say(hs.every((h) => /^[0-9a-f]{8}$/.test(h)), "晶片序號的雜湊：8 個小寫 16 進位字 " + JSON.stringify(hs));
    say(hs.every((h, i) => h === fnv(Buffer.concat([Buffer.from("babit"), Buffer.from(macs[i])]))), "雜湊＝FNV-1a（32 位元）算 \"babit\"＋MAC 6 個位元組");
    say(new Set(hs).size === hs.length, "不同的晶片（MAC 只差最後一個位元組也算）雜湊不一樣");
    say(hs.every((h, i) => !h.includes(Buffer.from(macs[i]).toString("hex").slice(6)) && h !== Buffer.from(macs[i]).toString("hex")), "雜湊裡看不到 MAC 本身");
    const pc = (s) => { const p = str(s); const r = m._t_pair_cmd(p); m._free(p); return [r, m.UTF8ToString(m._t_pair_got()), m.UTF8ToString(m._t_cmd_reply())]; };
    let [r, got, rep] = pc("BPPAIR?");
    say(r === 1 && rep === "", "BPPAIR?：問配對碼（回 1，回答由燈板填現在的號碼）");
    say(pc("BPPAIR?  ")[0] === 1 && pc("BPPAIR-\t")[0] === 3, "BPPAIR?、BPPAIR- 後面多空白也算");
    [r, got] = pc("BPPAIR-");
    say(r === 3, "BPPAIR-：恢復成序號算的（回 3）");
    [r, got] = pc("BPPAIR 1234");
    say(r === 2 && got === "1234", "BPPAIR 1234：改成 1234（回 2，號碼 " + got + "）");
    [r, got] = pc("BPPAIR  0007 ");
    say(r === 2 && got === "0007", "前後多空白、0 開頭的號碼也收（" + got + "）");
    say(pc("BPPAIR 0000")[0] === 2 && pc("BPPAIR 9999")[0] === 2, "範圍跟序號算的一樣：0000–9999 都可以");
    for (const [s, why] of [["BPPAIR 123", "只有 3 位"], ["BPPAIR 12345", "5 位"], ["BPPAIR 12a4", "有英文字"], ["BPPAIR ", "空的"], ["BPPAIR -12", "負號"], ["BPPAIR 12 34", "中間有空白"]]) {
      [r, got, rep] = pc(s);
      say(r === -1 && /^BPPAIR ERR /.test(rep) && /4 位數字/.test(rep), `不收（${why}）：「${rep}」`);
    }
    say(["hello", "BPPAIR", "BPPAIRX", "BPPAIR?x", "BPWIFI?", "bppair?", ""].every((s) => pc(s)[0] === 0), "別的字不理（回 0、不回答）");
    const reply = (code, custom, c) => { const a = str(code), b = str(c); m._t_pair_reply(a, custom ? 1 : 0, b); m._free(a); m._free(b); return m.UTF8ToString(m._t_cmd_reply()); };
    say(reply("4827", false, "1a2b3c4d") === "BPPAIR CODE 4827 AUTO 1a2b3c4d", "回答：BPPAIR CODE <號碼> AUTO <雜湊>（序號算的）");
    say(reply("1234", true, "1a2b3c4d") === "BPPAIR CODE 1234 SET 1a2b3c4d", "回答：BPPAIR CODE <號碼> SET <雜湊>（改過的）");
  }
  {
    const meta = (s) => { const p = str(s); const r = m._t_parse_meta(p); m._free(p); return r; };
    const sha = "0123456789abcdef".repeat(4);
    say(meta('{"ready":false}') === 0 && m._t_meta_ready() === 0, "meta：沒有新程式");
    say(meta(`{"ready":true,"seq":7,"size":1234567,"sha256":"${sha}"}`) === 0 && m._t_meta_ready() === 1 &&
      m._t_meta_seq() === 7 && m._t_meta_size() === 1234567 && m.UTF8ToString(m._t_meta_sha()) === sha, "meta：有新程式（seq、size、sha256）");
    say(meta(` {"sha256":"${sha.toUpperCase()}", "x":{"y":[1]}, "size":10,"ready":true ,"seq":3000000000}`) === 0 && m._t_meta_seq() === 3000000000 &&
      m.UTF8ToString(m._t_meta_sha()) === sha, "meta：順序不拘、多的欄位不管、大寫的 sha256 轉成小寫、很大的 seq");
    for (const [s, why] of [["<html>", "不是 JSON"], ['{"ready":true,"seq":1,"size":10}', "沒有 sha256"],
      [`{"ready":true,"seq":1,"size":10,"sha256":"abc"}`, "sha256 長度不對"], [`{"ready":true,"seq":1,"size":0,"sha256":"${sha}"}`, "大小是 0"],
      [`{"ready":true,"seq":1,"size":2000001,"sha256":"${sha}"}`, "超過 2,000,000 位元組"], [`{"ready":true,"size":10,"sha256":"${sha}"}`, "沒有 seq"],
      [`{"ready":true,"seq":1,"size":10,"sha256":"${sha.slice(0, 63)}g"}`, "sha256 有不是 16 進位的字"]])
      say(meta(s) < 0, `meta 不收：${why}`);
  }
  {
    const kinds = { 201: 2, 210: 2, 211: 2, 212: 2, 15: 1, 202: 1, 204: 1, 14: 1, 1: 0, 8: 0, 200: 0, 203: 0, 205: 0 };
    say(Object.entries(kinds).every(([r, k]) => m._t_reason_kind(Number(r)) === k), "Wi-Fi 斷線原因：找不到（201、210–212）、密碼不對（14、15、202、204）、其他");
  }
  {
    const dig = Buffer.from("00ff10ab".repeat(8), "hex"), p = buf(dig);
    const eq = (h) => { const q = str(h); const r = m._t_hex_eq(p, q); m._free(q); return r; };
    say(eq("00ff10ab".repeat(8)) === 1 && eq("00FF10AB".repeat(8)) === 1 && eq("00ff10ab".repeat(7) + "00ff10ac") === 0 && eq("00ff") === 0, "sha256 比對（大小寫都可、差一個字不行）");
    m._free(p);
  }
  {
    const names = (arr) => { const p = m._malloc(arr.length * 33); m.HEAPU8.fill(0, p, p + arr.length * 33); arr.forEach((s, i) => m.stringToUTF8(s, p + i * 33, 33)); return p; };
    const pick = (stored, seen) => {
      const a = names(stored), b = names(seen.map((s) => s[0])), r = m._malloc(seen.length * 4 + 4), o = m._malloc(64);
      m.HEAP32.set(seen.map((s) => s[1]), r >> 2);
      const n = m._t_pick(a, stored.length, b, r, seen.length, o);
      const got = Array.from(m.HEAP32.subarray(o >> 2, (o >> 2) + n));
      [a, b, r, o].forEach((q) => m._free(q));
      return got;
    };
    // 2026-12-24 巴特定：照存的順序，不照訊號（熱點存第一組，平常不開；場地的 Wi-Fi 不行時開熱點、請大家重開燈板）
    const g = pick(["A", "B", "C"], [["B", -50], ["X", -40], ["A", -80], ["B", -70]]);
    say(JSON.stringify(g) === "[0,1]", `挑要連哪一組：只挑附近有的、存在前面的先（A 訊號比較弱也先連）、同名的只算一次（${JSON.stringify(g)}）`);
    say(pick(["A"], [["X", -40]]).length === 0 && pick([], [["X", -40]]).length === 0, "挑要連哪一組：附近都沒有存好的 → 0 組");
  }
  {
    // 備用 DNS（2026-12-18）：公用 DNS 接在路由器給的後面，中間不能空（lwIP 下一格空的就不換）
    const ip = (s) => s.split(".").reduce((v, b, i) => (v + Number(b) * 2 ** (8 * i)) >>> 0, 0);   // 跟 IPAddress 轉成 uint32 一樣（位元組照網路順序）
    const PUB = [ip("8.8.8.8"), ip("1.1.1.1")], ROUTER = ip("192.168.11.1"), R2 = ip("168.95.1.1"), V6 = 0xffffffff;
    const slot = (cur) => {
      const c = m._malloc(12), p = m._malloc(8);
      m.HEAP32.set(cur, c >> 2);                 // Int32Array 會把 uint32 繞成負數，位元一樣
      m.HEAP32.set(PUB, p >> 2);
      const r = m._t_dns_slot(c, p, 2);
      m._free(c); m._free(p);
      return r;
    };
    say(m._t_dns_slots() === 3, "備用 DNS：3 格（ESP32 的 lwIP DNS_MAX_SERVERS）");
    say(slot([ROUTER, 0, 0]) === 1, "路由器給一個：公用的從第 2 格開始放（8.8.8.8、1.1.1.1）");
    say(slot([ROUTER, R2, 0]) === 2, "路由器給兩個：公用的放第 3 格");
    say(slot([ROUTER, R2, ip("8.8.4.4")]) === 3, "路由器給滿三個：不放");
    say(slot([0, 0, 0]) === 0, "路由器沒給 DNS：公用的從第 1 格放");
    say(slot([ROUTER, PUB[0], PUB[1]]) === 1 && slot([ROUTER, R2, PUB[0]]) === 2, "上一次放的公用 DNS 還在（換了一組 Wi-Fi）：從那一格重新放，不會重複");
    say(slot([PUB[0], PUB[1], 0]) === 0, "前一組 Wi-Fi 留下來、這次路由器沒給：整個重新放");
    say(slot([V6, 0, 0]) === 1, "第 1 格是 IPv6（非 0）：照留");
  }
  {
    const pj = (st, pct, err) => { const e = str(err), o = m._malloc(200); const n = m._t_progress_json(st, pct, e, o, 200); const s = m.UTF8ToString(o); m._free(e); m._free(o); return [n, s]; };
    const ok1 = pj(S.DOWNLOADING, 42, "")[1], j1 = JSON.parse(ok1);
    say(j1.state === "downloading" && j1.pct === 42 && j1.err === "", `progress：${ok1}`);
    const j2 = JSON.parse(pj(7, 0, 'sha256 "x"\\')[1]);
    say(j2.state === "failed" && j2.err === 'sha256 "x"\\', "progress：失敗（state 7）的 err 有引號、反斜線也是合法的 JSON");
    say(JSON.parse(pj(8, 100, "")[1]).state === "done" && JSON.parse(pj(S.WAITING, 0, "")[1]).state === "waiting", "progress：done、waiting");
    say(pj(S.DOWNLOADING, 1, "x".repeat(300))[0] < 0 || JSON.parse(pj(S.DOWNLOADING, 1, "x".repeat(300))[1]).err.length < 200, "progress：放不下時不會寫爆");
  }
}

(async () => {
  try {
    for (const panel of [8, 16]) { console.log(`PANEL ${panel}`); await run(panel); }
  } catch (e) {
    bad++;
    console.log("  FAIL " + (e.stderr ? String(e.stderr).split(/\r?\n/).filter((l) => /error/.test(l)).slice(0, 10).join("\n") : e.stack || e));
  }
  console.log(bad ? `\n${bad} 項沒過` : "\n全部通過");
  process.exitCode = bad ? 1 : 0;
})();
