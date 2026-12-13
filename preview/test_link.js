// 燈板互傳（ESP-NOW 收與發）的驗證：BATOPIXEL_STATION=http://127.0.0.1:8956 node preview/test_link.js（需先啟動編譯站）
//
// 程式開頭寫 #define LINK "房間名" 就會打開無線：
//   link.send(&pkt, sizeof(pkt))              廣播給同一個房間的所有燈板（一包最多 200 位元組，不重送）
//   while (link.read(&pkt, sizeof(pkt))) {…}  上一格之後收到的，一包一包讀（回傳這一包有幾個位元組，讀完回 0）
//   link.from()  誰送的（4 位數編號）     link.at()  收到當下的 seconds()
//   link.id()    自己這一片的 4 位數編號（跟無線上傳的配對碼同一個）     link.ready()  無線有沒有開成功
// 預覽沒有無線：送出去沒人收、收不到東西。「這一包收不收」（認封包、房間名、長度、收件匣）是兩端共用的 bp_link_accept，
// 這裡經 bp_link_feed 餵假的封包逐項核對（板子收到封包時走同一條路：bp_radio_recv），並確認板子端也編得過。
//
// 封包格式（燈板之間的約定，改了要兩邊一起改）：
//   0–3 'BLNK'、4 版本（1）、5–8 房間名的 FNV-1a 32 位元雜湊（UTF-8，小端序）、9–10 送的那一片的編號（0–9999，小端序）、11– 資料（1–200 位元組）
const zlib = require("zlib");
const { loadModule } = require("../station/load_module.js");
const STATION = process.env.BATOPIXEL_STATION || "http://127.0.0.1:8930";

// 每格：先在第一格試送 201／200／0 位元組，再把收到的一包一包讀出來，結果畫在第一列；最後送一包 4 位元組的（7、9、第幾格）
//   (0,0) r＝這一格讀到幾包、g＝到現在一共幾包（取低 8 位）、b＝ready()
//   (1,0) from() 的高、低位元組，最後一包 read() 回傳的長度
//   (2,0) at() 的毫秒數（三個位元組）
//   (3,0) 最後一包的第 0、1、7 個位元組（緩衝區 8 位元組）
//   (4,0) 第一格送 201、200、0 位元組的結果
//   (5,0) id() 的高、低位元組
//   (6,0) 這一格送 4 位元組的結果
//   (7,0) 這一格讀到的第一包的第 0 個位元組
const sketch = (head = '#define LINK "wuxing"', panel = 8) => `
#define PANEL ${panel}
${head}
#include "BatoPixel.h"

struct Pkt { uint8_t a, b; uint16_t n; };
uint8_t big[201];
int total = 0, sendBig = 9, sendMax = 9, sendZero = 9;
uint16_t frame = 0;

void setup() {
  begin();
}

void loop() {
  frame++;
  if (frame == 1) {
    sendBig = link.send(big, 201);
    sendMax = link.send(big, 200);
    sendZero = link.send(big, 0);
  }
  uint8_t buf[8];
  int n = 0, len = 0, got, from = 0, first = -1;
  long ms = 0;
  while ((got = link.read(buf, sizeof(buf)))) {
    if (n == 0) first = buf[0];
    n++;
    total++;
    len = got;
    from = link.from();
    ms = (long)(link.at() * 1000.0f + 0.5f);
  }
  clear();
  dot(0, 0, rgb(n, total & 255, link.ready() ? 1 : 0));
  if (n > 0) {
    dot(1, 0, rgb(from >> 8, from & 255, len));
    dot(2, 0, rgb((ms >> 16) & 255, (ms >> 8) & 255, ms & 255));
    dot(3, 0, rgb(buf[0], buf[1], buf[7]));
    dot(7, 0, rgb(first, 0, 0));
  }
  dot(4, 0, rgb(sendBig, sendMax, sendZero));
  const int id = link.id();
  dot(5, 0, rgb(id >> 8, id & 255, 0));
  Pkt p = { 7, 9, frame };
  dot(6, 0, rgb(link.send(&p, sizeof(p)) ? 1 : 0, 0, 0));
  show();
}
`;
// 魔杖和互傳同時開：(0,0) 跟上面一樣，(8 的第 2 列) r＝到現在揮了幾次
const both = `
#define PANEL 8
#define WAND ""
#define LINK "wuxing"
#include "BatoPixel.h"

int waves = 0, total = 0;
uint8_t buf[200];

void setup() {
  begin();
}

void loop() {
  if (wand.waved()) waves++;
  int n = 0;
  while (link.read(buf, sizeof(buf))) { n++; total++; }
  clear();
  dot(0, 0, rgb(n, total, (link.ready() ? 1 : 0) + (wand.ready() ? 2 : 0)));
  dot(0, 1, rgb(waves, 0, 0));
  show();
}
`;
// 沒寫 LINK 的程式：沒有無線
const PLAIN = `
#define PANEL 8
#include "BatoPixel.h"

void setup() {
  begin();
}

void loop() {
  dot(0, 0, RED);
  show();
}
`;

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const errors = (log) => (log || "").split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 6).join("\n");
async function compile(kind, code) {
  const t0 = Date.now();
  const r = await fetch(STATION + "/compile/" + kind,
    { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: code });
  const j = await r.json();
  j.ms = Date.now() - t0;
  return j;
}
const fn = (m, name) => (typeof m["_" + name] === "function" ? m["_" + name] : () => NaN);
const fnv = (s) => { let h = 0x811c9dc5; for (const b of Buffer.from(s, "utf8")) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; };
// 照約定組一個封包：送的那一片的編號、資料；o.room／o.ver／o.magic 可改來做別的房間、壞封包
const pkt = (id, payload, o = {}) => {
  const data = Buffer.from(payload), b = Buffer.alloc(11 + data.length);
  b.write(o.magic || "BLNK", 0, "latin1");
  b[4] = o.ver === undefined ? 1 : o.ver;
  b.writeUInt32LE(fnv(o.room === undefined ? "wuxing" : o.room), 5);
  b.writeUInt16LE(id, 9);
  data.copy(b, 11);
  return b;
};
// 魔杖的封包（BWND、版本、第幾次重送、開機到送出幾毫秒、被揮醒幾次）
const wandPkt = (wake) => { const b = Buffer.alloc(12); b.write("BWND", 0, "latin1"); b[4] = 1; b.writeUInt32LE(wake, 8); return b; };
const ACCEPT = 1, OTHER_ROOM = 2, TOO_LONG = 3, NOT_LINK = 0;

(async () => {
  let j;
  try { j = await compile("preview", sketch()); }
  catch (e) { console.log("連不上編譯站 " + STATION + "：" + e.message); process.exitCode = 1; return; }
  if (!j.ok) {
    console.log("預覽編譯失敗：\n" + (j.log || "").split(/\r?\n/).slice(0, 14).join("\n"));
    console.log("\n1 項不符 → FAIL");
    process.exitCode = 1;
    return;
  }
  const open = async (js) => {
    const m = await loadModule(js), fb = m._bp_framebuffer();
    let frame = 0;
    const tick = (n = 1) => { for (let i = 0; i < n; i++) m._bp_tick(++frame / 60); };
    const px = (i) => Array.from(m.HEAPU8.subarray(fb + i * 3, fb + i * 3 + 3));
    // 餵一個收到的封包（跟板子收到時走同一條路）：回傳互傳那邊怎麼判斷（ACCEPT…）
    const feed = (bytes, ms) => { m.HEAPU8.set(bytes, fn(m, "bp_link_buffer")()); return fn(m, "bp_link_feed")(bytes.length, ms); };
    const sent = () => { const n = fn(m, "bp_link_sent_len")(), p = fn(m, "bp_link_sent_buf")(); return n > 0 ? Buffer.from(m.HEAPU8.subarray(p, p + n)) : Buffer.alloc(0); };
    return { m, tick, px, feed, sent };
  };

  console.log("── 預覽：沒有無線也跑得動");
  {
    const s = await open(j.js);
    s.tick();
    say(fn(s.m, "bp_link_on")() === 1, "#define LINK：預覽知道這份程式有用互傳");
    say(s.px(0).join() === "0,0,1", "沒有人送：讀不到東西；預覽的 ready() 是 true（" + s.px(0).join() + "）");
    say(s.px(4).join() === "0,1,0", "送 201 位元組被擋（false）、200 位元組可以（true）、0 位元組被擋（" + s.px(4).join() + "）");
    say(s.px(6)[0] === 1, "每格送一包 4 位元組：send() 回 true（預覽送出去沒人收）");
    say(s.px(5).join() === "0,0,0", "預覽的 id() 是 0（沒有晶片編號）");
    s.tick(5);
    say(s.px(0)[1] === 0, "自己送的不會被自己收到（" + s.px(0)[1] + "）");
    say(s.m._bp_warn() === 0, "沒有提醒：提醒代碼 " + s.m._bp_warn());
  }

  console.log("── 送出去的封包照約定");
  {
    const s = await open(j.js);
    s.tick(3);
    const b = s.sent();
    say(b.length === 15, "4 位元組的資料＋11 位元組的開頭＝15（" + b.length + "）");
    say(b.length === 15 && b.toString("latin1", 0, 4) === "BLNK" && b[4] === 1, "開頭是 BLNK、版本 1");
    say(b.length === 15 && b.readUInt32LE(5) === fnv("wuxing"), "房間名的雜湊（FNV-1a）：" + (b.length ? b.readUInt32LE(5).toString(16) : "?") + "，應為 " + fnv("wuxing").toString(16));
    say(b.length === 15 && b.readUInt16LE(9) === 0 && b[11] === 7 && b[12] === 9 && b.readUInt16LE(13) === 3, "送的那一片的編號（預覽是 0），後面是程式給的資料（7、9、第 3 格）");
    fn(s.m, "bp_link_set_id")(1234);
    s.tick();
    const b2 = s.sent();
    say(s.px(5).join() === "4,210,0" && b2.readUInt16LE(9) === 1234, "測試指定編號 1234：id() 跟送出去的封包都換成 1234（" + s.px(5).join() + "）");
    say(s.feed(b2, 5000) === ACCEPT, "送出去的封包餵回來：收得下（兩端用同一套格式）");
    s.tick();
    say(s.px(0)[0] === 1 && s.px(1).join() === "4,210,4" && s.px(3).join() === "7,9,0", "讀到：from() 是 1234、長度 4、資料 7、9，緩衝區後面補 0（" + s.px(1).join() + "／" + s.px(3).join() + "）");
  }

  console.log("── 收：每一格讀到上一格之後收到的每一包");
  {
    const s = await open(j.js);
    s.tick();
    say(s.feed(pkt(42, [1, 2, 3, 4, 5, 6, 7, 8]), 1000) === ACCEPT, "同一個房間的封包：收");
    say(s.feed(pkt(4321, [11, 12]), 1010) === ACCEPT && s.feed(pkt(9999, [21, 22, 23, 24, 25, 26, 27, 28]), 1020) === ACCEPT, "再收兩包（4321、9999）");
    s.tick();
    say(s.px(0)[0] === 3 && s.px(0)[1] === 3, "下一格一次讀到 3 包（" + s.px(0).join() + "）");
    say(s.px(7)[0] === 1, "照收到的順序讀：第一包是 42 送的那包（" + s.px(7)[0] + "）");
    say(s.px(1).join() === "39,15,8", "最後一包：from() 是 9999、長度 8（" + s.px(1).join() + "）");
    const ms = (p) => (p[0] << 16) | (p[1] << 8) | p[2];
    say(ms(s.px(2)) === 1020, "at() 是收到那一刻的時間 1.020 秒，不是讀的時候（" + ms(s.px(2)) + " 毫秒）");
    say(s.px(3).join() === "21,22,28", "資料照收到的樣子（" + s.px(3).join() + "）");
    s.tick();
    say(s.px(0)[0] === 0 && s.px(0)[1] === 3, "再下一格：讀過的不會再讀到（" + s.px(0).join() + "）");
    say(s.feed(pkt(7, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]), 2000) === ACCEPT, "比緩衝區長的一包（20 位元組，緩衝區 8）：收");
    s.tick();
    say(s.px(1)[2] === 20 && s.px(3).join() === "1,2,8", "read() 回傳這一包真正的長度 20，只抄緩衝區放得下的 8 個（" + s.px(1).join() + "／" + s.px(3).join() + "）");
    const max = pkt(8, Array.from({ length: 200 }, (_, i) => i));
    say(s.feed(max, 2100) === ACCEPT, "200 位元組的一包：收");
    s.tick();
    say(s.px(1)[2] === 200, "長度 200（" + s.px(1)[2] + "）");
  }

  console.log("── 不收的封包");
  {
    const s = await open(j.js);
    s.tick();
    say(s.feed(pkt(42, [1]), 1000) === ACCEPT, "同一個房間：收（對照組）");
    say(s.feed(pkt(42, [1], { room: "wuxing2" }), 1000) === OTHER_ROOM, "別的房間名（wuxing2）：不收");
    say(s.feed(pkt(42, [1], { room: "Wuxing" }), 1000) === OTHER_ROOM, "大小寫不同也是別的房間");
    say(s.feed(wandPkt(7), 1000) === NOT_LINK, "魔杖的封包（BWND）：不收");
    say(s.feed(pkt(42, [1], { magic: "XXXX" }), 1000) === NOT_LINK, "開頭不是 BLNK（別人的 ESP-NOW 裝置）：不收");
    say(s.feed(pkt(42, [1], { ver: 2 }), 1000) === NOT_LINK, "版本不是 1（之後改了格式的燈板）：不收");
    say(s.feed(pkt(42, []), 1000) === NOT_LINK, "沒有資料的封包（只有開頭）：不收");
    say(s.feed(pkt(42, [1]).subarray(0, 9), 1000) === NOT_LINK, "比開頭還短：不收");
    say(s.feed(pkt(42, Array(201).fill(1)), 1000) === TOO_LONG, "201 位元組的資料：太長，不收");
    say(s.feed(pkt(42, Array(239).fill(1)), 1000) === TOO_LONG, "ESP-NOW 一包的上限 250 位元組：太長，不收");
    s.tick();
    say(s.px(0)[0] === 1, "程式只讀到對照組那一包（" + s.px(0)[0] + "）");
  }

  console.log("── 收件匣滿了丟最舊的");
  {
    const s = await open(j.js);
    s.tick();
    const cap = fn(s.m, "bp_link_capacity")();
    say(cap >= 48, "收件匣放得下 " + cap + " 包（至少 48：40 片同時報到）");
    let ok = 0;
    for (let i = 0; i < cap + 6; i++) ok += s.feed(pkt(i, [i, 0, 0]), 1000 + i) === ACCEPT ? 1 : 0;
    say(ok === cap + 6, "一格之內收到 " + (cap + 6) + " 包：每包都收（" + ok + "）");
    say(fn(s.m, "bp_link_dropped")() === 6, "放不下的 6 包：把最舊的丟掉（丟了 " + fn(s.m, "bp_link_dropped")() + " 包）");
    s.tick();
    say(s.px(0)[0] === cap, "下一格讀到 " + cap + " 包（" + s.px(0)[0] + "）");
    say(s.px(7)[0] === 6, "第一包是第 6 包（0–5 被丟掉了，" + s.px(7)[0] + "）");
    say(s.px(3)[0] === cap + 5, "最後一包是最新的第 " + (cap + 5) + " 包（" + s.px(3)[0] + "）");
    s.tick();
    say(s.px(0)[0] === 0, "再下一格沒有東西（" + s.px(0)[0] + "）");
  }

  console.log("── 編號：跟無線上傳的配對碼同一個算法");
  {
    const s = await open(j.js);
    const macs = [[0xAABBCC, 0x112233], [0x3C8427, 0xC51E90], [0x000000, 0x000000], [0xFFFFFF, 0xFFFFFF]];
    let same = 0;
    for (const [hi, lo] of macs) {
      const b = Buffer.from([hi >> 16, (hi >> 8) & 255, hi & 255, lo >> 16, (lo >> 8) & 255, lo & 255]);
      if (fn(s.m, "bp_link_code_of")(hi, lo) === zlib.crc32(b) % 10000) same++;
    }
    say(same === macs.length, "晶片 MAC 的 CRC32 除以 10000 的餘數（" + same + "/" + macs.length + " 個 MAC 對得上）");
  }

  console.log("── 跟魔杖同時用：無線只開一次，封包各收各的");
  {
    const r = await compile("preview", both);
    if (!r.ok) say(false, "WAND 和 LINK 一起寫的程式要編得過：" + errors(r.log));
    else {
      const s = await open(r.js);
      s.tick();
      say(s.px(0)[2] === 3, "link.ready()、wand.ready() 都是 true（" + s.px(0)[2] + "）");
      s.feed(wandPkt(5), 1000);
      s.tick(); s.tick();
      say(s.px(0)[1] === 0 && s.px(8 * 1)[0] === 1, "魔杖的封包：魔杖算一揮，互傳沒有收到（揮 " + s.px(8)[0] + "、收 " + s.px(0)[1] + "）");
      s.feed(pkt(3, [1, 2]), 1100);
      s.tick(); s.tick();
      say(s.px(0)[1] === 1 && s.px(8)[0] === 1, "互傳的封包：互傳收到，魔杖沒有多揮（揮 " + s.px(8)[0] + "、收 " + s.px(0)[1] + "）");
      say(Math.abs(s.m._bp_current_ma(0, 0) - (60 + 70)) < 0.01, "兩個都開，無線的電流只算一次：8×8 全滅 60＋70＝130 mA（" + s.m._bp_current_ma(0, 0) + "）");
    }
  }

  console.log("── 限流：無線開著多吃的電流算進底數");
  {
    const s = await open(j.js);
    say(Math.abs(s.m._bp_current_ma(0, 0) - (60 + 70)) < 0.01, "8×8 全滅時整台 60 mA，加上無線 70 mA＝130 mA（" + s.m._bp_current_ma(0, 0) + "；70 是魔杖那時估的，還沒實測）");
    for (const name of ["BP_RADIO_MA", "BP_WAND_MA"]) {
      const prot = await compile("preview", sketch('#define LINK "wuxing"\n#define ' + name + " 1"));
      say(!prot.ok && /電源上限/.test(prot.log || ""), name + "：無線的電流估計值跟其他電源上限一樣，程式裡不能改");
    }
  }

  console.log("── 房間名的寫法");
  {
    const bare = await compile("preview", sketch("#define LINK"));
    if (!bare.ok) say(false, "只寫 #define LINK（沒有名字）要編得過：" + errors(bare.log));
    else {
      const s = await open(bare.js);
      s.tick();
      say(s.feed(pkt(1, [1], { room: "" }), 1000) === ACCEPT && s.feed(pkt(1, [1]), 1000) === OTHER_ROOM, "只寫 #define LINK：房間名是空的，跟寫 \"wuxing\" 的互相聽不到");
    }
    const zh = await compile("preview", sketch('#define LINK "五行接力球"'));
    if (!zh.ok) say(false, "中文的房間名要編得過：" + errors(zh.log));
    else {
      const s = await open(zh.js);
      s.tick(); s.tick();
      say(s.sent().readUInt32LE(5) === fnv("五行接力球") && s.feed(pkt(1, [1], { room: "五行接力球" }), 1000) === ACCEPT, "中文的房間名：照 UTF-8 算雜湊");
    }
  }

  console.log("── 沒寫 LINK 的程式不受影響");
  {
    const plain = await compile("preview", PLAIN);
    if (!plain.ok) say(false, "沒寫 LINK 的程式要編得過：" + errors(plain.log));
    else {
      const m = await loadModule(plain.js);
      m._bp_tick(1 / 60);
      say(fn(m, "bp_link_on")() === 0 && Math.abs(m._bp_current_ma(0, 0) - 60) < 0.01, "預覽知道沒有用互傳；全滅時的電流照舊 60 mA");
    }
  }

  console.log("── 實機測試程式（docs/link-test）：預覽編得過、跑得動");
  {
    const fs = require("fs"), path = require("path");
    for (const name of ["link_sender.ino", "link_receiver.ino"]) for (const panel of [8, 16]) {
      const code = fs.readFileSync(path.join(__dirname, "..", "docs", "link-test", name), "utf8").replace(/#define PANEL 8\b/, "#define PANEL " + panel);
      const r = await compile("preview", code);
      if (!r.ok) { say(false, name + "（" + panel + "×" + panel + "）要編得過：" + errors(r.log)); continue; }
      const s = await open(r.js);
      s.tick(120);
      if (name === "link_receiver.ino") {
        const sim = (seq, ms) => { const p = Buffer.alloc(8); p.writeUInt32LE(seq, 0); p.writeUInt32LE(ms, 4); return pkt(77, p, { room: "linktest" }); };
        say(s.feed(sim(0, 50000), 2100) === ACCEPT, name + "：房間名是 linktest");
        s.feed(sim(1, 50100), 2201); s.feed(sim(5, 50500), 2601);
        s.tick(10);
      }
      const lit = Array.from({ length: panel * panel }, (_, i) => s.px(i)).filter((p) => p[0] + p[1] + p[2] > 0).length;
      say(s.m._bp_warn() === 0 && lit > 0, name + "（" + panel + "×" + panel + "）：跑 2 秒沒有提醒、畫面有東西（" + lit + " 格亮）");
    }
  }

  // --preview-only：只跑預覽的部分（板子端第一次把無線編進去要好幾分鐘）
  if (process.argv.includes("--preview-only")) { console.log("\n" + (bad ? bad + " 項不符 → FAIL" : "預覽的部分全部通過 → PASS（板子端沒跑）")); process.exitCode = bad ? 1 : 0; return; }
  console.log("── 板子端");
  // 順序：先編魔杖＋互傳，再編只有互傳的（最後留在有無線的建置資料夾的是它，下面才核對得到「只寫 LINK 也算有無線」）
  const f16 = await compile("firmware", sketch('#define STRIP 60\n#define WAND "AA:BB:CC:11:22:33"\n#define LINK "wuxing"', 16));
  say(f16.ok, "板子端編譯（16×16、燈條、魔杖、互傳）" + (f16.ok ? "：韌體 " + Math.round(f16.size / 1024) + " KB，" + (f16.ms / 1000).toFixed(1) + " 秒" : "：\n" + errors(f16.log)));
  const f = await compile("firmware", sketch());
  say(f.ok, "板子端編譯（8×8、互傳）" + (f.ok ? "：韌體 " + Math.round(f.size / 1024) + " KB，" + (f.ms / 1000).toFixed(1) + " 秒" : "：\n" + errors(f.log)));
  const fo = await compile("firmware", PLAIN);
  say(fo.ok, "沒寫 LINK：板子端照樣編得過" + (fo.ok ? "，韌體 " + Math.round(fo.size / 1024) + " KB" : "：\n" + errors(fo.log)));
  if (f.ok && fo.ok) say(fo.size < 600 * 1024 && f.size > fo.size + 200 * 1024, "無線只有寫了 LINK 才編進韌體（沒寫 " + Math.round(fo.size / 1024) + " KB、寫了 " + Math.round(f.size / 1024) + " KB）");
  {
    const fs = require("fs"), path = require("path");
    const port = new URL(STATION).port || "80", tmp = path.join(__dirname, "..", "station", "tmp", port);
    const read = (tag) => { try { return fs.readFileSync(path.join(tmp, tag, "sketch", "sketch.ino"), "utf8"); } catch (_) { return null; } };
    if (!fs.existsSync(tmp)) console.log("  －   編譯站不在這台電腦上，略過建置資料夾的檢查");
    else {
      const plain = read("fw"), radio = read("fw-radio");
      say(radio !== null && /#define LINK/.test(radio) && !/#define WAND/.test(radio) && plain !== null && !/#define LINK/.test(plain),
          "只寫 LINK 的程式放在有無線的建置資料夾（fw-radio），沒無線的在 fw（" + (radio === null ? "fw-radio 沒有" : /#define WAND/.test(radio) ? "fw-radio 裡是魔杖的程式" : "對") + "）");
    }
  }

  console.log("\n" + (bad ? bad + " 項不符 → FAIL" : "全部通過 → PASS"));
  process.exitCode = bad ? 1 : 0;
})();
