// 工具頁無線上傳的純函式：node station/test_ota_page.js（不用開編譯站、不用瀏覽器）
// 直接從 app.html 抽出標了「無線上傳的純函式」那一段來跑：
//   usbParts(bin, ota)      USB 上傳要寫哪幾段：無線版開著時跳過 NVS（0x9000–0xE000，存 Wi-Fi 的地方）
//   otaView(st, waitedMs)   置物櫃的進度 → 狀態文字、是不是結束了
//   otaTimes(marks)         這一次各段花了幾秒（接在「上傳完成」後面）
//   sameOnBoard(parts, askMd5, sha256)  USB 上傳前問燈板：哪幾段跟燈板上現有的一樣（一樣的不寫）
//   skipNote(parts, same, error)        跳過了哪幾段 → 接在燒錄狀態後面的說明
//   pairParse(line)／pairCheck(batch, board)／pairFree(batch, rnd)  配對碼（2026-12-09）：燈板回的 BPPAIR CODE 那一行、
//                                       這一批看過的燈板有沒有同號、改號時預設帶的號碼
const fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "app.html"), "utf8");
const m = html.match(/\/\/ ── 無線上傳的純函式（開始）[^\n]*\n([\s\S]*?)\/\/ ── 無線上傳的純函式（結束）/);
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
if (!m) { say(false, "app.html 裡找不到「無線上傳的純函式」那一段"); process.exit(1); }
const { usbParts, otaView, otaTimes, otaDiag, sameOnBoard, skipNote, pairParse, pairCheck, pairFree, otaViewAll, otaAllWait } = new Function(m[1] + "\nreturn { usbParts, otaView, otaTimes: typeof otaTimes === 'function' ? otaTimes : null, otaDiag: typeof otaDiag === 'function' ? otaDiag : null," +
  " sameOnBoard: typeof sameOnBoard === 'function' ? sameOnBoard : null, skipNote: typeof skipNote === 'function' ? skipNote : null," +
  " pairParse: typeof pairParse === 'function' ? pairParse : null, pairCheck: typeof pairCheck === 'function' ? pairCheck : null," +
  " pairFree: typeof pairFree === 'function' ? pairFree : null, otaViewAll: typeof otaViewAll === 'function' ? otaViewAll : null, otaAllWait: typeof otaAllWait === 'function' ? otaAllWait : null };")();

console.log("── USB 上傳分段");
const bin = new Uint8Array(0x60000).map((_, i) => (i * 7) & 255);
let p = usbParts(bin, false);
say(p.length === 1 && p[0].address === 0 && p[0].data.length === bin.length, "無線版沒開：照舊整塊從 0 寫");
p = usbParts(bin, true);
say(p.length === 2 && p[0].address === 0 && p[0].data.length === 0x9000 && p[1].address === 0xe000 && p[1].data.length === bin.length - 0xe000,
    "無線版開著：[0, 0x9000) 寫在 0、[0xE000, 結尾) 寫在 0xE000");
say(p[0].data[0x8fff] === bin[0x8fff] && p[1].data[0] === bin[0xe000] && p[1].data[p[1].data.length - 1] === bin[bin.length - 1], "內容是原檔的那兩段，一個位元組都沒偏");
say(!p.some((x) => x.address < 0xe000 && x.address + x.data.length > 0x9000), "沒有任何一段碰到 NVS（0x9000–0xE000）");
p = usbParts(bin.subarray(0, 0x9000), true);
say(p.length === 1 && p[0].data.length === 0x9000, "整份沒超過 NVS 的開頭：只有第一段");

console.log("── USB 上傳分段（兩段式：編譯站給 parts）");
// 編譯站（新版）的 /compile/firmware 多回 parts：[{address, size}] 照順序，/firmware/<key> 是這幾段接在一起
const layout = [{ address: 0, size: 0x9000 }, { address: 0xe000, size: 0x2000 + 0x30000 }, { address: 0x190000, size: 0x5432 }];
const total = layout.reduce((n, s) => n + s.size, 0);
const img = new Uint8Array(total).map((_, i) => (i * 13) & 255);
let q = [];
try { q = usbParts(img, true, layout); } catch (e) { say(false, "usbParts 丟錯：" + e.message); }
say(q.length === 3 && q.every((x, i) => x.address === layout[i].address && x.data.length === layout[i].size), "照 parts 切三段、寫在各自的位址");
say(q.length === 3 && q[1].data[0] === img[0x9000] && q[2].data[0] === img[0x9000 + 0x32000] && q[2].data[q[2].data.length - 1] === img[total - 1], "每段的內容是接在一起的那份裡對應的位置");
let threw = "";
try { usbParts(img.subarray(0, total - 1), true, layout); } catch (e) { threw = e.message; }
say(/對不起來|不完整/.test(threw), "大小跟 parts 對不起來：丟錯、不寫「" + threw + "」");
threw = "";
try { usbParts(new Uint8Array(0x10000), true, [{ address: 0, size: 0x10000 }]); } catch (e) { threw = e.message; }
say(/NVS|Wi-Fi/.test(threw), "有一段會蓋到 NVS：丟錯、不寫「" + threw + "」");
p = usbParts(bin, true, undefined);
say(p.length === 2 && p[1].address === 0xe000, "沒有 parts（舊的編譯站）：照舊從 0 開始的整塊、跳過 NVS");

console.log("── 各段花了幾秒");
let tm = otaTimes ? otaTimes({ press: 1000, sent: 2400, dl: 5400, done: 36400 }) : "";
say(/編譯與放進置物櫃 1\.4 秒/.test(tm) && /等燈板 3 秒/.test(tm) && /燈板下載 31 秒/.test(tm), "三段分開寫：「" + tm + "」");
tm = otaTimes ? otaTimes({ press: 0, sent: 30500, dl: 0, done: 45500 }) : "";
say(/編譯與放進置物櫃 30\.5 秒/.test(tm) && /等燈板與下載 15 秒/.test(tm) && !/燈板下載/.test(tm), "沒看到「下載中」就完成了：後兩段合在一起「" + tm + "」");

console.log("── 燈板自己量的（done 那一次回報的 err 欄，d1 開頭）");
let dg = otaDiag ? otaDiag("d1 ps=0 rssi=-63 ch=6 heap=84000 meta=180 conn=1900 n=420 read=21000 flash=9800 idle=8000 rpt=1500 end=700") : "";
say(/省電 關/.test(dg) && /訊號 -63/.test(dg) && /頻道 6/.test(dg) && /84 KB/.test(dg), "省電、訊號、頻道、記憶體：「" + dg + "」");
say(/問一次 0\.18 秒/.test(dg) && /連線 1\.9 秒/.test(dg) && /等資料 8\.0 秒/.test(dg) && /收資料 21\.0 秒/.test(dg) && /420 次/.test(dg)
    && /寫入 9\.8 秒/.test(dg) && /回報進度 1\.5 秒/.test(dg) && /收尾 0\.7 秒/.test(dg), "各段秒數都換成看得懂的字");
say(otaDiag && /省電 開/.test(otaDiag("d1 ps=1 rssi=-70")), "ps 不是 0：省電還開著");
say(otaDiag && otaDiag("") === "" && otaDiag("sha256 不合") === "", "不是 d1 開頭的（空的、錯誤訊息）：不顯示");
say(otaDiag && /下載時畫面重畫 5 次/.test(otaDiag("d1 ps=0 rssi=-60 led=5")) && !/畫面重畫/.test(otaDiag("d1 ps=0 rssi=-60")),
    "led=5：顯示「下載時畫面重畫 5 次」（舊的更新程式沒有這一項，就不顯示——看得出燈板裡是不是新的更新程式）");

console.log("── 進度文字");
const st = (ready, state, pct = 0, ago = 0, err = "") => ({ ready, seq: ready ? 3 : 0, board: { state, pct, err, ago } });
let v = otaView(st(true, "", 0, null), 3000);
say(/等燈板/.test(v.text) && !/按鈕 1/.test(v.text) && !v.end, "剛送出、燈板還沒來問：「" + v.text + "」");
v = otaView(st(true, "", 0, null), 11000);
say(/按住燈板的按鈕 1 再插電，等最下面一排變綠色/.test(v.text) && !v.end, "超過 10 秒燈板都沒來問：提示怎麼進更新模式");
v = otaView(st(true, "waiting", 0, 12), 30000);
say(/按鈕 1/.test(v.text), "燈板上次來問是 12 秒前：也提示");
v = otaView(st(true, "waiting", 0, 2), 30000);
say(/等燈板/.test(v.text) && !/按鈕 1/.test(v.text), "燈板 2 秒前來問過：只寫等燈板");
v = otaView(st(true, "downloading", 42, 0), 30000);
say(/上傳中 42%/.test(v.text) && !v.end, "下載中：「" + v.text + "」");
v = otaView(st(false, "done", 100, 0), 30000);
say(/上傳完成/.test(v.text) && v.end === "ok", "done：「" + v.text + "」");
v = otaView(st(true, "failed", 10, 0, "sha256 不合"), 30000);
say(/失敗/.test(v.text) && /sha256 不合/.test(v.text) && v.end === "fail", "燈板回報失敗：說原因「" + v.text + "」");
v = otaView(st(false, "", 0, 50), 30000);
say(/失敗|過期/.test(v.text) && v.end === "fail", "櫃子空了但燈板沒說完成（過期）：「" + v.text + "」");
v = otaView({ ok: false, error: "代碼不對" }, 3000);
say(/代碼不對/.test(v.text) && v.end === "fail", "編譯站／置物櫃回錯誤：「" + v.text + "」");
v = otaView(null, 3000);
say(!v.end, "這一次沒問到（網路一下下斷掉）：不算結束，下一秒再問");
// 撞號偵測（2026-12-09 巴特定）：置物櫃看到兩塊不同的燈板同時用這個號碼在等，status 回 conflict true。
// 一般流程照舊，只是多一句提示（warn：工具頁放在動作列下面那一行，學員看得到）
const cf = (ready, state, pct = 0) => Object.assign(st(ready, state, pct, 1), { conflict: true });
v = otaView(cf(true, "waiting"), 5000);
say(/這個配對碼現在有兩塊燈板在等，請找老師/.test(v.warn || "") && !v.end && v.pill.k === "wait", "撞號、等燈板：提示「" + v.warn + "」，流程照舊（不結束）");
say(/兩塊燈板/.test(v.text), "狀態標籤的說明也寫撞號：「" + v.text + "」");
v = otaView(cf(true, "downloading", 42), 5000);
say(/上傳中 42%/.test(v.text) && /兩塊燈板/.test(v.warn || "") && !v.end, "撞號、下載中：照樣顯示 %，提示還在");
v = otaView(cf(false, "done", 100), 5000);
say(v.end === "ok" && /上傳完成/.test(v.text) && /找老師/.test(v.text), "撞號時燈板說完成：照樣算完成，提醒可能被另一塊拿走「" + v.text + "」");
v = otaView(st(true, "waiting", 0, 1), 5000);
say(!v.warn, "沒有撞號：沒有提示");

// 一次上傳全部（巴特 2026-12-24）：同一份程式送進記住的每一塊燈板，每塊的進度（otaView 的結果）合成一行＋一顆狀態標籤
console.log("── 一次上傳全部：每塊燈板的進度合成一行");
say(Boolean(otaAllWait) && otaAllWait(2) === 3 && otaAllWait(9) === 3 && otaAllWait(12) === 4 && otaAllWait(24) === 8 && otaAllWait(30) === 10 && otaAllWait(80) === 10,
  "一次上傳全部要等幾分鐘：3 分鐘起、一塊 20 秒，最多 10 分鐘（置物櫃只留 10 分鐘）");
if (!otaViewAll) say(false, "app.html 的純函式裡沒有 otaViewAll");
else {
  const W = { pill: { k: "wait" } }, U = (pct) => ({ pill: { k: "up", pct } }), D = { end: "ok", pill: { k: "done" } }, F = { end: "fail", pill: { k: "upfail" }, text: "✗ 無線上傳失敗：燈板說「下載失敗」" };
  let a = otaViewAll([{ pair: "4827", v: W }, { pair: "1234", v: W }]);
  say(!a.end && a.pill.k === "wait" && a.text === "4827 等燈板｜1234 等燈板", `還沒有燈板來拿：等燈板（${a.text}）`);
  a = otaViewAll([{ pair: "4827", v: D }, { pair: "1234", v: U(40) }, { pair: "5512", v: W }]);
  say(!a.end && a.pill.k === "up" && a.pill.pct === 47 && a.text === "4827 ✓｜1234 上傳中 40%｜5512 等燈板",
      `有一塊在下載：上傳中，百分比是全部平均（完成算 100、等的算 0；${a.text}，${a.pill.pct}%）`);
  a = otaViewAll([{ pair: "4827", v: D }, { pair: "1234", v: D }]);
  say(a.end === "ok" && a.pill.k === "done" && a.text === "✓ 2 塊燈板都上傳完成", `全部完成：綠色（${a.text}）`);
  a = otaViewAll([{ pair: "4827", v: D }, { pair: "1234", v: F }]);
  say(a.end === "fail" && a.pill.k === "upfail" && a.text === "4827 ✓｜1234 ✗ 下載失敗｜1 塊沒有成功", `都結束了、有失敗：紅色，寫哪一塊沒成功（${a.text}）`);
  // 超過 8 塊（2026-12-25 拿掉上限之後）：不逐塊列，寫完成幾塊、還差哪幾塊（最多列 12 個號碼），畫面才不會被擠下去
  const many = (n, done, end) => Array.from({ length: n }, (_, i) => ({ pair: String(1001 + i), v: i < done ? D : end }));
  const LATE = { end: "fail", text: "✗ 無線上傳失敗：10 分鐘都沒有來拿" };
  let b = otaViewAll(many(40, 37, W));
  say(b.text === "完成 37／40 塊，還沒好：1038、1039、1040" && !b.end && b.pill.k === "wait", "40 塊、差 3 塊：「" + b.text + "」");
  b = otaViewAll(many(40, 0, W));
  say(b.text === "完成 0／40 塊，還沒好：1001、1002、1003、1004、1005、1006、1007、1008、1009、1010、1011、1012…", "差很多塊：只列前 12 個：「" + b.text + "」");
  b = otaViewAll(many(40, 37, LATE));
  say(b.text === "完成 37／40 塊，沒有成功：1038、1039、1040（10 分鐘都沒有來拿）" && b.end === "fail" && b.pill.k === "upfail", "結束、3 塊沒來拿：「" + b.text + "」");
  b = otaViewAll([...many(10, 9, W), { pair: "7777", v: LATE }]);
  say(b.text === "完成 9／11 塊，還沒好：1010｜沒有成功：7777（10 分鐘都沒有來拿）" && !b.end, "有的還在等、有的失敗：「" + b.text + "」");
  b = otaViewAll(many(12, 12, W));
  say(b.text === "✓ 12 塊燈板都上傳完成" && b.end === "ok", "全部完成照舊：「" + b.text + "」");
  a = otaViewAll([{ pair: "4827", v: F }, { pair: "1234", v: W }]);
  say(!a.end && a.pill.k === "wait" && a.text === "4827 ✗ 下載失敗｜1234 等燈板", `有失敗但還有在等的：繼續等（${a.text}）`);
}

// 2026-12-09 巴特定：配對碼可以改。課前老師用「Wi-Fi 設定」接每一塊燈板時，燈板回 BPPAIR CODE <號碼> <AUTO|SET> <晶片雜湊>，
// 工具頁記住這一批看過的燈板（號碼＋雜湊，存在瀏覽器），不同的燈板同一個號碼就提醒；同一塊接兩次不算
console.log("── 配對碼：燈板回的那一行、這一批有沒有同號、改號時帶哪個號碼");
if (!pairParse || !pairCheck || !pairFree) say(false, "app.html 的純函式裡沒有 pairParse／pairCheck／pairFree");
else {
  say(JSON.stringify(pairParse("BPPAIR CODE 4827 AUTO 1a2b3c4d")) === JSON.stringify({ code: "4827", custom: false, chip: "1a2b3c4d" }), "看得懂序號算的：AUTO");
  say(JSON.stringify(pairParse("BPPAIR CODE 0007 SET 00ff00ff")) === JSON.stringify({ code: "0007", custom: true, chip: "00ff00ff" }), "看得懂改過的：SET");
  say(["", null, "BPPAIR ERR 要 4 位數字", "BPPAIR CODE 482 AUTO 1a2b3c4d", "BPPAIR CODE 4827 MAYBE 1a2b3c4d", "BPPAIR CODE 4827 AUTO", "BPWIFI OK 1"].every((l) => pairParse(l) === null),
      "看不懂的（錯誤、號碼不是 4 位、少了雜湊、別的指令）回 null");
  const A = { code: "4827", chip: "aaaa0001" }, B = { code: "4827", chip: "bbbb0002" }, C = { code: "1234", chip: "cccc0003" };
  let n = pairCheck([], A);
  say(n.clash.length === 0 && n.batch.length === 1 && n.batch[0].chip === "aaaa0001", "第一塊：沒有撞號，記下來");
  n = pairCheck(n.batch, A);
  say(n.clash.length === 0 && n.batch.length === 1, "同一塊燈板再接一次：不算撞號、不重複記");
  n = pairCheck(n.batch, C);
  say(n.clash.length === 0 && n.batch.length === 2, "別的號碼：沒事");
  n = pairCheck(n.batch, B);
  say(n.clash.length === 1 && n.clash[0].chip === "aaaa0001" && n.batch.length === 3, "不同的燈板、同一個號碼：撞號（說是哪一塊）");
  n = pairCheck(n.batch, { code: "5555", chip: "bbbb0002" });
  say(n.clash.length === 0 && n.batch.length === 3 && n.batch.filter((x) => x.chip === "bbbb0002").length === 1 && n.batch.find((x) => x.chip === "bbbb0002").code === "5555",
      "那一塊改了號碼再接：紀錄跟著換（不會留著舊號碼）");
  say(pairCheck(null, A).batch.length === 1 && pairCheck([{ code: "x" }, 5, null, { code: "4827" }], A).clash.length === 0, "瀏覽器裡的紀錄壞掉：當成空的");
  const big = Array.from({ length: 300 }, (_, i) => ({ code: String(i).padStart(4, "0"), chip: "c" + String(i).padStart(7, "0") }));
  say(pairCheck(big, A).batch.length <= 200 && pairCheck(big, A).batch.some((x) => x.chip === "aaaa0001"), "紀錄最多留 200 塊（最新的留著）");
  const used = [A, C, { code: "0000", chip: "d" }];
  let seq = [0.4827, 0.1234, 0.0000001, 0.9999];
  const f = pairFree(used, () => seq.shift());
  say(f === "9999", "改號時帶這一批還沒用過的號碼（亂數抽到用過的就換一個）：" + f);
  const all = Array.from({ length: 9999 }, (_, i) => ({ code: String(i).padStart(4, "0"), chip: "x" + i }));
  say(pairFree(all, () => 0) === "9999" && /^\d{4}$/.test(pairFree([], Math.random)), "幾乎用光也找得到；平常是 4 位數字");
}

// USB 上傳前先問燈板（2026-12-09，巴特：每次都重寫 1.2 MB 的更新程式太慢）：編譯站的 parts 每段多帶
// kind（boot／ptable／otadata／updater／app）、md5、sha256（那一段的位元組算的）。工具頁用 esptool-js 的 flashMd5sum
// （stub 的 SPI_FLASH_MD5）問燈板上同一個範圍的 md5，一樣就不寫；問不到一律當成不一樣、照寫
(async () => {
  console.log("── USB 上傳：燈板上已經一樣的段落跳過");
  const crypto = require("crypto");
  const hash = (alg, u8) => crypto.createHash(alg).update(u8).digest("hex");
  const sha = async (u8) => hash("sha256", u8);
  // 位址照 ota.js 的 LAYOUT（2026-12-09 起作品在 0x10000、更新程式在 0x270000；更新程式排在作品前面，位址不是由小到大）
  const { LAYOUT } = require("./ota.js");
  const UPD = LAYOUT.factory.offset;
  const lay = [["boot", 0, 0x8000], ["ptable", 0x8000, 0x1000], ["otadata", 0xe000, 0x2000], ["updater", UPD, 0x30000], ["app", LAYOUT.ota0.offset, 0x5432]]
    .map(([kind, address, size]) => ({ kind, address, size }));
  const tot = lay.reduce((n, s) => n + s.size, 0);
  const im = new Uint8Array(tot).map((_, i) => (i * 31 + 7) & 255);
  let off = 0;
  for (const s of lay) { const d = im.subarray(off, off + s.size); s.md5 = hash("md5", d); s.sha256 = hash("sha256", d); off += s.size; }
  let ps = [];
  try { ps = usbParts(im, true, lay); } catch (e) { say(false, "usbParts 丟錯：" + e.message); }
  say(ps.length === 5 && ps.every((x, i) => x.kind === lay[i].kind && x.md5 === lay[i].md5 && x.sha256 === lay[i].sha256),
      "usbParts 把編譯站給的 kind、md5、sha256 帶到每一段");
  if (!sameOnBoard || !skipNote) { say(false, "app.html 的純函式裡沒有 sameOnBoard／skipNote"); }
  else {
    // 假的燈板：位址 → 燈板上那一段的 md5（沒寫的當成別的內容）；asked 記下問了哪幾段
    const board = (md5At) => { const asked = []; return { asked, ask: async (a, n) => { asked.push([a, n]); return md5At[a] || "0123456789abcdef0123456789abcdef"; } }; };
    const sameExceptApp = {};
    for (const s of lay) if (s.kind !== "app") sameExceptApp[s.address] = s.md5;

    let b = board(sameExceptApp), r = await sameOnBoard(ps, b.ask, sha);
    say(JSON.stringify(r.same) === "[true,true,true,true,false]" && !r.error, "燈板上開機程式、分割表、otadata、更新程式都一樣，作品不同：只寫作品（" + JSON.stringify(r.same) + "）");
    say(JSON.stringify(b.asked) === JSON.stringify(lay.map((s) => [s.address, s.size])), "每一段都問（位址與大小照 parts）：" + JSON.stringify(b.asked));
    let note = skipNote(ps, r.same, r.error);
    say(/更新程式已經是同一版，跳過/.test(note), "說明寫出更新程式跳過：「" + note + "」");

    b = board(Object.assign({}, sameExceptApp, { [UPD]: hash("md5", new Uint8Array(0x30000)) }));
    r = await sameOnBoard(ps, b.ask, sha);
    say(r.same[3] === false && r.same[0] === true && r.same[4] === false, "燈板上的更新程式不一樣（換了燈板大小、更新程式改版）：更新程式照寫");
    note = skipNote(ps, r.same, r.error);
    say(!/更新程式/.test(note) && /開機程式/.test(note) && /跳過/.test(note), "說明不提更新程式、寫出跳過的是哪幾段：「" + note + "」");

    const allSame = {};
    for (const s of lay) allSame[s.address] = s.md5;
    b = board(allSame);
    r = await sameOnBoard(ps, b.ask, sha);
    note = skipNote(ps, r.same, r.error);
    say(r.same.every(Boolean) && /全部跳過/.test(note), "同一份再上傳一次：每一段都一樣，全部跳過「" + note + "」");
    b = board(Object.fromEntries(lay.map((s) => [s.address, s.md5.toUpperCase()])));
    r = await sameOnBoard(ps, b.ask, sha);
    say(r.same.every(Boolean), "燈板回的 md5 是大寫也算一樣");

    let calls = 0;
    r = await sameOnBoard(ps, async () => { calls++; throw new Error("No serial data received."); }, sha);
    note = skipNote(ps, r.same, r.error);
    say(r.same.every((x) => x === false) && /No serial data/.test(r.error) && calls === 1,
        `MD5 指令沒回應（逾時丟錯）：全部照寫、後面的段不再問（問了 ${calls} 次）、error 帶原因「${r.error}」`);
    say(/問不到/.test(note) && /照寫/.test(note), "說明寫出問不到、全部照寫：「" + note + "」");

    for (const junk of ["", "1234", "zz".repeat(16), null, undefined, 42, { md5: lay[0].md5 }]) {
      calls = 0;
      r = await sameOnBoard(ps, async () => { calls++; return junk; }, sha);
      say(r.same.every((x) => x === false) && !r.error && calls === 5, "回的東西不對（" + JSON.stringify(junk === undefined ? "undefined" : junk) + "）：當成不一樣、照寫");
    }

    // 編譯站說的 md5 不是這些位元組的（sha256 對不上，例如下載的那份跟 parts 不是同一次組的）：那一段不問、照寫
    const tampered = im.slice();
    tampered[0x9000 + 0x2000 + 5] ^= 0xff;                     // 改更新程式裡的一個位元組
    const pt = usbParts(tampered, true, lay);
    b = board(allSame);
    r = await sameOnBoard(pt, b.ask, sha);
    say(r.same[3] === false && !b.asked.some(([a]) => a === UPD) && r.same[0] === true && r.same[4] === true,
        "位元組跟編譯站算 md5 的那一份對不上（sha256 不合）：那一段不問燈板、照寫，其他段照常比");

    calls = 0;
    r = await sameOnBoard(ps, async () => { calls++; return lay[0].md5; }, async () => { throw new Error("crypto.subtle 不能用"); });
    say(r.same.every((x) => x === false) && calls === 0, "算不出 sha256（瀏覽器不給 crypto.subtle）：不問、全部照寫");

    calls = 0;
    const old = usbParts(bin, true);                           // 舊的編譯站：沒有 md5
    r = await sameOnBoard(old, async () => { calls++; return ""; }, sha);
    say(r.same.every((x) => x === false) && calls === 0 && skipNote(old, r.same, r.error) === "", "parts 沒有 md5（舊的編譯站、沒開兩段式）：不問、照寫，不加說明");
  }
  console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
  process.exitCode = bad ? 1 : 0;
})();
