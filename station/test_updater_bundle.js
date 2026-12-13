// repo 附的更新程式（station/updater/）跟現在的函式庫對不對得上：node station/test_updater_bundle.js（不用開編譯站、不用工具鏈）
// 學員的電腦（離線版）、雲端版都靠這兩份更新程式，USB 上傳才能「更新程式＋作品」兩格一起寫又不用現編（8×8、16×16 各要 2–3 分鐘）。
// 函式庫（firmware/BatoPixelS0/BatoPixel.h）一改，鍵就對不上、編譯站會改成現編——這支測試讓它在發佈前就失敗，
// 訊息說要跑 node dev/build_updater.js 重編。另外核對內容：分割表是兩段式（作品在 0x10000、更新程式在 0x270000）、更新程式放得進 factory、置物櫃網址是預設的那一個。
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { DEFAULT_OTA_URL, updaterKey, bundledUpdater, BUNDLE_MANIFEST, LAYOUT, MERGED_APP_OFFSET = 0x10000 } = require("./ota.js");

const DIR = path.join(__dirname, "updater");
const LIB = path.join(__dirname, "..", "firmware", "BatoPixelS0", "BatoPixel.h");
const FIX = "請跑 node dev/build_updater.js 重編附帶的更新程式（約 5 分鐘），再提交 station/updater/";
let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };

// 分割表（0x8000）：每筆 32 位元組，0xAA50 開頭；type(1) subtype(1) offset(4) size(4) label(16)
function partTable(m) {
  const out = [];
  for (let at = 0x8000; at + 32 <= Math.min(m.length, 0x9000) && m.readUInt16LE(at) === 0x50aa; at += 32)
    out.push({ type: m[at + 2], sub: m[at + 3], off: m.readUInt32LE(at + 4), size: m.readUInt32LE(at + 8),
               label: m.toString("latin1", at + 12, at + 28).replace(/\0+$/, "") });
  return out;
}

let man = null;
try { man = JSON.parse(fs.readFileSync(path.join(DIR, BUNDLE_MANIFEST), "utf8")); } catch (e) { say(false, `讀不到 station/updater/${BUNDLE_MANIFEST}：${FIX}`); }
if (man) {
  say(man.url === DEFAULT_OTA_URL, `更新程式裡的置物櫃網址是預設的 ${DEFAULT_OTA_URL}（清單寫 ${man.url}）`);
  const lib = fs.readFileSync(LIB, "utf8");
  for (const panel of [8, 16]) {
    console.log(`── ${panel}×${panel}`);
    const e = man["p" + panel] || {}, key = updaterKey(lib, panel, DEFAULT_OTA_URL);
    say(e.key === key, e.key === key ? "鍵跟現在的函式庫對得上" : `鍵跟現在的函式庫對不上（函式庫改過）：${FIX}`);
    const buf = bundledUpdater(DIR, panel, e.key);
    say(!!buf, buf ? `檔案 ${e.file}：${buf.length.toLocaleString()} 位元組，sha256 對得上` : `檔案 ${e.file} 不見了或內容跟清單不合：${FIX}`);
    if (!buf) continue;
    // 檔案是 arduino-cli 的 merged.bin（裁掉尾端 0xFF）：更新程式在檔案的 0x10000（MERGED_APP_OFFSET），USB 上傳時寫到 factory
    const upd = buf.length - MERGED_APP_OFFSET;
    say(upd > 0 && upd <= LAYOUT.factory.size, `更新程式 ${upd.toLocaleString()} 位元組，放得進 factory（${LAYOUT.factory.size.toLocaleString()}）`);
    const t = partTable(buf), fac = t.find((x) => x.type === 0 && x.sub === 0x00), o0 = t.find((x) => x.type === 0 && x.sub === 0x10);
    const nvs = t.find((x) => x.type === 1 && x.sub === 0x02);
    say(!!fac && fac.off === LAYOUT.factory.offset && fac.size === LAYOUT.factory.size && !!o0 && o0.off === LAYOUT.ota0.offset && o0.size === LAYOUT.ota0.size &&
        !!nvs && nvs.off === LAYOUT.nvs.offset && !t.some((x) => x.type === 0 && x.sub === 0x11),
        "分割表是兩段式：" + t.map((x) => x.label + "@0x" + x.off.toString(16)).join("、"));
    say(buf.readUInt32LE(LAYOUT.otadata.offset) === 1 && buf[MERGED_APP_OFFSET] === 0xe9, "otadata 指向 ota_0（boot_app0）、檔案的 0x10000 是程式映像（0xE9）");
    say(buf.includes(Buffer.from('"' + DEFAULT_OTA_URL)) || buf.includes(Buffer.from(DEFAULT_OTA_URL + "/ota/")) || buf.includes(Buffer.from(DEFAULT_OTA_URL)),
        "更新程式裡有置物櫃的網址");
    say(crypto.createHash("sha256").update(buf).digest("hex") === e.sha256, "sha256 跟清單一樣");
  }
}
console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
