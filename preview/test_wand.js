// 魔杖（ESP-NOW）的驗證：BATOPIXEL_STATION=http://127.0.0.1:8939 node preview/test_wand.js（需先啟動編譯站）
//
// 魔杖是另一片 ESP32-C3，揮一下就用 ESP-NOW 在頻道 1 廣播三次「我被揮了」（封包開頭是 BWND，見 magic-wand 專案）。
// 燈板的程式開頭寫 #define WAND "…" 就會打開無線接收；wand.waved() 在魔杖揮的那一格是 true。
//   #define WAND ""                      任何一支魔杖都算
//   #define WAND "A1:B2:C3:D4:E5:F6"     只認這一支（配對）；幾支用逗號隔開
// 預覽沒有無線：工具頁的「揮魔杖」按鈕經 bp_wand_wave 傳進來。
// 「這個封包算不算一揮」（認封包、名單、同一揮的三個封包只算一次）是兩端共用的 bp_wand_accept，
// 這裡經 bp_wand_feed 餵假的封包逐項核對，並確認板子端也編得過。
const { loadModule } = require("../station/load_module.js");
const STATION = process.env.BATOPIXEL_STATION || "http://127.0.0.1:8930";

// 第一格：r＝揮了幾次、g＝這一格 waved()、b＝ready()；第二格：r＝同一格問兩次是不是一樣
const sketch = (wand, panel = 8) => `
#define PANEL ${panel}
${wand === null ? "" : "#define WAND " + wand}
#include "BatoPixel.h"

int waves = 0;

void setup() {
  begin();
}

void loop() {
  bool w = wand.waved();
  if (w) waves++;
  clear();
  dot(0, 0, rgb(waves, w ? 1 : 0, wand.ready() ? 1 : 0));
  dot(1, 0, rgb(wand.waved() == w ? 1 : 0, 0, 0));
  show();
}
`;
// 沒寫 WAND 的程式：wand 這個名字沒有被函式庫用掉
const OWN_NAME = `
#define PANEL 8
#include "BatoPixel.h"

int wand = 3;

void setup() {
  begin();
}

void loop() {
  dot(wand, 0, RED);
  show();
}
`;

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const errors = (log) => (log || "").split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 6).join("\n");
async function compile(kind, code) {
  const r = await fetch(STATION + "/compile/" + kind,
    { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: code });
  return r.json();
}
const fn = (m, name) => (typeof m["_" + name] === "function" ? m["_" + name] : () => NaN);
const MAGIC = 0x444E5742;     // 記憶體裡是 B W N D
const A = [0xAABBCC, 0x112233], B = [0xDEADBE, 0xEF0001], C = [0x102030, 0x405060];   // 三支魔杖的編號（前三組、後三組）
const NEW = 1, DUP = 2, UNLISTED = 3, NOT_WAND = 0;

(async () => {
  let j;
  try { j = await compile("preview", sketch('""')); }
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
    // 餵一個封包：哪支魔杖、同一揮的第幾次重送、它被揮醒過幾次、現在幾毫秒；其餘欄位可改來做壞封包
    // 每餵一個就跑一格：一格裡揮好幾次程式只算一次，分開在不同格才數得到每一揮
    const feed = (mac, seq, wake, ms, o = {}) => { const r = fn(m, "bp_wand_feed")(mac[0], mac[1], o.magic === undefined ? MAGIC : o.magic, seq, wake, o.len === undefined ? 12 : o.len, ms); tick(); return r; };
    return { m, tick, px, feed };
  };

  console.log("── 預覽：工具頁的「揮魔杖」按鈕");
  {
    const s = await open(j.js);
    s.tick();
    say(fn(s.m, "bp_wand_on")() === 1, "#define WAND \"\"：預覽知道這份程式有用魔杖（工具頁才會出現「揮魔杖」按鈕）");
    say(s.px(0).join() === "0,0,1", "還沒揮：waved() 是 false；預覽的 ready() 是 true（" + s.px(0).join() + "）");
    fn(s.m, "bp_wand_wave")(); s.tick();
    say(s.px(0).join() === "1,1,1" && s.px(1)[0] === 1, "按一下「揮魔杖」：下一格 waved() 是 true，同一格問兩次答案一樣");
    s.tick();
    say(s.px(0).join() === "1,0,1", "只有那一格是 true（揮一次算一次）");
    fn(s.m, "bp_wand_wave")(); fn(s.m, "bp_wand_wave")(); s.tick(); s.tick();
    say(s.px(0)[0] === 2, "同一格裡按兩下：算一次（" + s.px(0)[0] + "）");
    say(s.m._bp_warn() === 0, "沒有提醒：提醒代碼 " + s.m._bp_warn());
  }

  console.log("── 認封包：魔杖一揮送三個封包，只算一次");
  {
    const s = await open(j.js);
    s.tick();
    say(fn(s.m, "bp_wand_list_size")() === 0, "WAND \"\"：名單是空的＝任何一支魔杖都算");
    say(s.feed(A, 0, 7, 1000) === NEW && s.feed(A, 1, 7, 1008) === DUP && s.feed(A, 2, 7, 1016) === DUP, "同一揮的三個封包（第 7 次被揮醒）：第一個算一揮，後兩個是重送");
    s.tick(); s.tick();
    say(s.px(0)[0] === 1, "程式只看到揮了一次（" + s.px(0)[0] + "）");
    say(s.feed(A, 1, 8, 3000) === NEW, "第一個封包沒收到、從第二個開始收（第 8 次）：照樣算一揮");
    say(s.feed(A, 0, 9, 3400) === NEW, "很快又揮一次（第 9 次，隔 0.4 秒）：算新的一揮");
    say(s.feed(C, 0, 9, 3405) === NEW && s.feed(A, 2, 9, 3410) === DUP, "另一支魔杖同時揮、次數剛好一樣：各算各的");
    say(s.feed(A, 0, 9, 9000) === NEW, "換電池後次數從頭算，剛好跟上次同一個數字（隔了 5 秒以上）：算新的一揮");
    say(s.feed(A, 0, 10, 9500, { magic: 0x12345678 }) === NOT_WAND, "開頭不是 BWND 的封包（別人的 ESP-NOW 裝置）：不理");
    say(s.feed(A, 0, 10, 9600, { len: 8 }) === NOT_WAND, "長度不夠的封包：不理");
    say(s.feed(A, 0, 10, 9700, { len: 16 }) === NEW, "比較長的封包（之後魔杖多帶資料）：開頭對就收");
    s.tick(); s.tick();
    say(s.px(0)[0] === 6, "到這裡程式一共看到 6 揮（" + s.px(0)[0] + "）");
  }

  console.log("── 配對：只認名單上的魔杖");
  {
    const r = await compile("preview", sketch('"AA:BB:CC:11:22:33, de-ad-be-ef-00-01"'));
    if (!r.ok) say(false, "有名單的程式要編得過：" + errors(r.log));
    else {
      const s = await open(r.js);
      s.tick();
      say(fn(s.m, "bp_wand_list_size")() === 2 && fn(s.m, "bp_wand_list_bad")() === 0, "名單兩支：大小寫都可以，用冒號或減號隔開，逗號分開幾支");
      say(s.feed(A, 0, 1, 1000) === NEW && s.feed(B, 0, 1, 1100) === NEW, "名單上的兩支：都算");
      say(s.feed(C, 0, 1, 1200) === UNLISTED, "不在名單上的魔杖：不算（板子會在序列埠印出它的編號，方便複製來配對）");
      s.tick(); s.tick();
      say(s.px(0)[0] === 2, "程式只看到名單上那兩揮（" + s.px(0)[0] + "）");
      fn(s.m, "bp_wand_wave")(); s.tick(); s.tick();
      say(s.px(0)[0] === 3, "預覽的「揮魔杖」按鈕不看名單，照樣算（" + s.px(0)[0] + "）");
    }
    const one = await compile("preview", sketch('"aabbcc112233"'));
    if (!one.ok) say(false, "沒有分隔符號的寫法要編得過：" + errors(one.log));
    else {
      const s = await open(one.js);
      s.tick();
      say(fn(s.m, "bp_wand_list_size")() === 1 && s.feed(A, 0, 1, 1000) === NEW && s.feed(B, 0, 1, 1100) === UNLISTED, "12 個字連在一起（aabbcc112233）也認得");
    }
    // 編譯站會先擋格式不對的 WAND（test_sketch_prep.js）；這裡先寫一個對的再重新定義，繞過那一關，確認函式庫自己也守得住
    // （學員把匯出的資料夾拿到 Arduino IDE 編的時候只有函式庫這一關）
    const junk = await compile("preview", sketch('""\n#undef WAND\n#define WAND "AA:BB:CC, hello"'));
    if (!junk.ok) say(false, "名單寫錯的程式（繞過編譯站的檢查時）要編得過、不能當掉：" + errors(junk.log));
    else {
      const s = await open(junk.js);
      s.tick();
      say(fn(s.m, "bp_wand_list_size")() === 0 && fn(s.m, "bp_wand_list_bad")() === 1 && s.feed(A, 0, 1, 1000) === UNLISTED,
          "名單裡沒有一個看得懂的編號：誰都不算（不會變成任何魔杖都收），板子會印出提醒");
    }
  }

  console.log("── 限流：無線開著多吃的電流算進底數");
  {
    const s = await open(j.js);
    const base = s.m._bp_current_ma(0, 0);
    say(Math.abs(base - (60 + 70)) < 0.01, "8×8 全滅時整台 60 mA，加上無線接收 70 mA＝130 mA（" + base + "；70 是還沒實測的估計值）");
    say(Math.abs(s.m._bp_current_k(base + 1000, 0) - (450 - 130) / 1000) < 0.001, "超過上限時的調暗照新的底數算");
    const prot = await compile("preview", sketch('""').replace('#define WAND ""', '#define WAND ""\n#define BP_WAND_MA 1'));
    say(!prot.ok && /電源上限/.test(prot.log || ""), "無線的電流估計值跟其他電源上限一樣，程式裡不能改");
  }

  console.log("── 沒寫 WAND 的程式不受影響");
  {
    const plain = await compile("preview", OWN_NAME);
    if (!plain.ok) say(false, "沒寫 WAND、自己有變數叫 wand 的程式要編得過：" + errors(plain.log));
    else {
      const m = await loadModule(plain.js);
      m._bp_tick(1 / 60);
      say(fn(m, "bp_wand_on")() === 0 && Math.abs(m._bp_current_ma(0, 0) - 60) < 0.01, "預覽知道沒有用魔杖；wand 這個名字學員可以自己用；全滅時的電流照舊 60 mA");
    }
  }

  console.log("── 板子端");
  const f = await compile("firmware", sketch('""'));
  say(f.ok, "板子端編譯（8×8、任何魔杖）" + (f.ok ? "：韌體 " + Math.round(f.size / 1024) + " KB" : "：\n" + errors(f.log)));
  const f16 = await compile("firmware", sketch('"AA:BB:CC:11:22:33"', 16).replace("#define WAND", "#define STRIP 60\n#define WAND"));
  say(f16.ok, "板子端編譯（16×16、燈條、配對一支）" + (f16.ok ? "：韌體 " + Math.round(f16.size / 1024) + " KB" : "：\n" + errors(f16.log)));
  const fo = await compile("firmware", OWN_NAME);
  say(fo.ok, "沒寫 WAND：板子端照樣編得過" + (fo.ok ? "，韌體 " + Math.round(fo.size / 1024) + " KB（沒有把無線編進去）" : "：\n" + errors(fo.log)));
  if (f.ok && fo.ok) say(fo.size < 600 * 1024 && f.size > fo.size + 200 * 1024, "無線只有寫了 WAND 才編進韌體（沒寫 " + Math.round(fo.size / 1024) + " KB、寫了 " + Math.round(f.size / 1024) + " KB）");

  // 有無線、沒無線的程式在編譯站各用各的建置資料夾：切換時不用把無線的函式庫整個重編（147 上重編一次約 2 分鐘）
  {
    const fs = require("fs"), path = require("path");
    const port = new URL(STATION).port || "80", tmp = path.join(__dirname, "..", "station", "tmp", port);
    const read = (tag) => { try { return fs.readFileSync(path.join(tmp, tag, "sketch", "sketch.ino"), "utf8"); } catch (_) { return null; } };
    if (!fs.existsSync(tmp)) console.log("  －   編譯站不在這台電腦上，略過建置資料夾的檢查");
    else {
      const plain = read("fw"), radio = read("fw-radio");
      say(plain !== null && !/#define WAND/.test(plain) && radio !== null && /#define WAND/.test(radio),
          "建置資料夾分開：沒無線的在 fw（" + (plain === null ? "沒有" : /#define WAND/.test(plain) ? "裡面是魔杖的程式" : "對") +
          "）、有無線的在 fw-radio（" + (radio === null ? "沒有" : "對") + "）");
    }
  }

  console.log("\n" + (bad ? bad + " 項不符 → FAIL" : "全部通過 → PASS"));
  process.exitCode = bad ? 1 : 0;   // 不用 process.exit()：Windows 上 fetch 的連線還在關閉時硬結束，node 會斷言失敗
})();
