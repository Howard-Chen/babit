// 無線上傳（試做）燈板那一側的韌體編譯驗證：node preview/test_ota_fw.js
// 不需要編譯站、不碰序列埠：直接用 arduino-cli 編，只看編不編得過、用了哪些函式庫、韌體多大。
//   有 bp_ota_config.h（無線版）：PANEL 8 與 16 各一份，用無線版的 FQBN（兩個程式槽），大小不能超過一個程式槽（1,966,080）
//   沒有 bp_ota_config.h：PANEL 8 與 16 各一份，用編譯站現在的 FQBN，不能把 WiFi／HTTPClient／Update 拉進來，
//     大小要跟改之前的函式庫（git 的 BASE 那一版）差不多
// 每一份在 station/tmp/otafw/<名稱>/ 底下自己的資料夾編（不進版控），TMP、TEMP 也指到自己的資料夾：
// 這台電腦可能同時有別的編譯在跑，ctags 的暫存檔會撞名。
// 第一次把無線的函式庫編進去要 2–4 分鐘。
// 兩段式（2026-12-07）：
//   app8／app16／appwand8：學員作品（sketch 資料夾放 bp_ota_app.h，一般的 FQBN）：不能拉進 Wi-Fi／HTTPClient／Update，
//     大小跟沒開無線版的差不多（只多「按住按鈕 1 切到更新程式」那一小段），韌體裡沒有置物櫃的網址
//   applink8／applink16：有寫 #define LINK（燈板互傳）的學員作品（體驗會的遊戲程式放在這一格）：要編得過、放得進 ota_0，
//     有 WiFi（ESP-NOW 要用）但沒有 HTTPClient／Update（更新程式才有），韌體裡沒有置物櫃的網址。程式用 docs/link-test 的兩份實機測試程式
//   upd8／upd16：更新程式（updaterSketch、bp_ota_config.h、partitions.csv，無線版的 FQBN）：有無線與更新的函式庫、
//     放得進 factory 分割，merged.bin 的分割表是兩段式的那一份
// 選項：--only <名稱>（只編某一份）、BASE 環境變數（比較大小用的那一版，預設 HEAD）
const fs = require("fs"), path = require("path"), { execFile, execFileSync } = require("child_process");
const { resolveTools } = require("../station/toolpaths.js");
const { LAYOUT, PARTITIONS_CSV, appHeader, updaterSketch } = require("../station/ota.js");

const ROOT = path.join(__dirname, "..");
const TOOLS = resolveTools({ root: path.join(ROOT, "station"), exists: fs.existsSync, readdir: fs.readdirSync });
const LIB = path.join(ROOT, "firmware", "BatoPixelS0", "BatoPixel.h");
const WORK = path.join(ROOT, "station", "tmp", "otafw");
const FQBN_NOW = "esp32:esp32:esp32s3:CDCOnBoot=cdc";
const FQBN_OTA = "esp32:esp32:esp32s3:CDCOnBoot=cdc,PartitionScheme=min_spiffs";
const SLOT = 1966080;                       // min_spiffs 一個程式槽的大小（0x1E0000）
const OTA_URL = "https://babit-ota.example.workers.dev";
const EX8 = path.join(ROOT, "examples", "8x8", "1_基本", "01_彩虹流動.ino");
const EX16 = path.join(ROOT, "examples", "16x16", "2_感測器", "02_FFT頻譜.ino");
const RADIO_LIBS = /^(WiFi|HTTPClient|NetworkClientSecure|Update|Networking|Preferences)\b/;

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };

function compile(name, { code, lib, config, fqbn, files = {} }) {
  const dir = path.join(WORK, name), sketch = path.join(dir, "sketch"), out = path.join(dir, "out"), tmp = path.join(dir, "temp");
  fs.rmSync(sketch, { recursive: true, force: true });
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(sketch, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(sketch, "sketch.ino"), code, "utf8");
  fs.writeFileSync(path.join(sketch, "BatoPixel.h"), lib, "utf8");
  if (config) fs.writeFileSync(path.join(sketch, "bp_ota_config.h"), config, "utf8");
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(sketch, n), c, "utf8");
  const env = {};
  for (const k of Object.keys(process.env)) if (!/^(?:tmp|temp|tmpdir)$/i.test(k)) env[k] = process.env[k];
  Object.assign(env, { TMP: tmp, TEMP: tmp, TMPDIR: tmp });
  const args = TOOLS.cliArgs.concat(["compile", "--no-color", "--format", "json", "--fqbn", fqbn, "--output-dir", out, sketch]);
  const t0 = Date.now();
  return new Promise((resolve) => {
    execFile(TOOLS.cli, args, { env, maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 }, (err, stdout, stderr) => {
      const ms = Date.now() - t0;
      fs.writeFileSync(path.join(dir, "log.txt"), (stdout || "") + "\n--- stderr ---\n" + (stderr || ""), "utf8");
      const bin = path.join(out, "sketch.ino.bin");
      const size = fs.existsSync(bin) ? fs.statSync(bin).size : 0;
      // --format json：用了哪些函式庫在 builder_result.used_libraries（一般的輸出是中文、沒有這張表）
      let libs = [];
      try { libs = (JSON.parse(stdout).builder_result.used_libraries || []).map((l) => l.name); } catch (_) {}
      const merged = path.join(out, "sketch.ino.merged.bin");
      resolve({ ok: !err && size > 0, ms, size, libs, log: (stderr || "") + "\n" + (stdout || ""),
                bin: size ? fs.readFileSync(bin) : Buffer.alloc(0), merged: fs.existsSync(merged) ? fs.readFileSync(merged) : Buffer.alloc(0) });
    });
  });
}

const firstErrors = (log) => log.split(/\r?\n/).filter((l) => /error/i.test(l)).slice(0, 8).join("\n");

(async () => {
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  const base = process.env.BASE || "HEAD";
  const libNow = fs.readFileSync(LIB, "utf8");
  const libBase = execFileSync("git", ["show", base + ":firmware/BatoPixelS0/BatoPixel.h"], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 << 20 });
  const ex8 = fs.readFileSync(EX8, "utf8"), ex16 = fs.readFileSync(EX16, "utf8");
  const config = `#define BP_OTA_URL "${OTA_URL}"\n`;
  // 魔杖（#define WAND）的程式也要編得過：更新模式結束時不能把魔杖的無線弄壞
  const linkRecv = fs.readFileSync(path.join(ROOT, "docs", "link-test", "link_receiver.ino"), "utf8");
  const linkSend = fs.readFileSync(path.join(ROOT, "docs", "link-test", "link_sender.ino"), "utf8").replace(/#define PANEL 8\b/,"#define PANEL 16");
  const wand8 = ex8.replace(/#include "BatoPixel.h"/, '#define WAND ""\n#include "BatoPixel.h"');
  const jobs = [
    ["base8", { code: ex8, lib: libBase, fqbn: FQBN_NOW }],
    ["base16", { code: ex16, lib: libBase, fqbn: FQBN_NOW }],
    ["plain8", { code: ex8, lib: libNow, fqbn: FQBN_NOW }],
    ["plain16", { code: ex16, lib: libNow, fqbn: FQBN_NOW }],
    ["ota8", { code: ex8, lib: libNow, config, fqbn: FQBN_OTA }],
    ["ota16", { code: ex16, lib: libNow, config, fqbn: FQBN_OTA }],
    ["otawand8", { code: wand8, lib: libNow, config, fqbn: FQBN_OTA }],
    ["app8", { code: ex8, lib: libNow, fqbn: FQBN_NOW, files: { "bp_ota_app.h": appHeader() } }],
    ["app16", { code: ex16, lib: libNow, fqbn: FQBN_NOW, files: { "bp_ota_app.h": appHeader() } }],
    ["appwand8", { code: wand8, lib: libNow, fqbn: FQBN_NOW, files: { "bp_ota_app.h": appHeader() } }],
    ["applink8", { code: linkRecv, lib: libNow, fqbn: FQBN_NOW, files: { "bp_ota_app.h": appHeader() } }],
    ["applink16", { code: linkSend, lib: libNow, fqbn: FQBN_NOW, files: { "bp_ota_app.h": appHeader() } }],
    ["upd8", { code: updaterSketch(8), lib: libNow, config, fqbn: FQBN_OTA, files: { "partitions.csv": PARTITIONS_CSV } }],
    ["upd16", { code: updaterSketch(16), lib: libNow, config, fqbn: FQBN_OTA, files: { "partitions.csv": PARTITIONS_CSV } }],
  ].filter(([n]) => !only || n === only);
  const res = {};
  for (const [name, job] of jobs) {
    process.stdout.write(`編 ${name}…\n`);
    const r = await compile(name, job);
    res[name] = r;
    say(r.ok, `${name}：${r.ok ? "編得過" : "編不過"}，${(r.ms / 1000).toFixed(1)} 秒，${r.size.toLocaleString()} 位元組，函式庫 ${r.libs.join("、") || "（沒有）"}`);
    if (!r.ok) console.log(firstErrors(r.log));
  }
  for (const n of ["plain8", "plain16"]) if (res[n] && res[n].ok)
    say(!res[n].libs.some((l) => RADIO_LIBS.test(l)), `${n}：沒有 bp_ota_config.h 時沒有拉進無線的函式庫`);
  for (const [p, b] of [["plain8", "base8"], ["plain16", "base16"]]) if (res[p] && res[b] && res[p].ok && res[b].ok) {
    const d = res[p].size - res[b].size;
    say(Math.abs(d) <= 2048, `${p}：跟改之前（${base}）差 ${d} 位元組（容許 ±2048）`);
  }
  for (const n of ["ota8", "ota16", "otawand8"]) if (res[n] && res[n].ok) {
    say(res[n].libs.some((l) => /^WiFi\b/.test(l)) && res[n].libs.some((l) => /^Update\b/.test(l)), `${n}：有 bp_ota_config.h 時編進了無線與更新的函式庫`);
    say(res[n].size <= SLOT, `${n}：${res[n].size.toLocaleString()} 位元組，放得進一個程式槽（${SLOT.toLocaleString()}）`);
  }
  // 兩段式
  const hasUrl = (b) => b.includes(Buffer.from(OTA_URL, "latin1"));
  for (const [a, p] of [["app8", "plain8"], ["app16", "plain16"]]) if (res[a] && res[a].ok) {
    say(!res[a].libs.some((l) => RADIO_LIBS.test(l)), `${a}：學員作品沒有拉進無線的函式庫`);
    say(!hasUrl(res[a].bin), `${a}：韌體裡沒有置物櫃的網址`);
    say(res[a].bin.includes(Buffer.from("[ota] 切到更新程式")), `${a}：編進了「按住按鈕 1 切到更新程式」（韌體裡有那一行訊息）`);
    if (res[p] && res[p].ok) {
      const d = res[a].size - res[p].size;
      say(d >= 0 && d <= 16384, `${a}：比沒開無線版（${p}）多 ${d.toLocaleString()} 位元組（容許 0–16,384）`);
    }
    say(res[a].size <= LAYOUT.ota0.size, `${a}：放得進 ota_0（${LAYOUT.ota0.size.toLocaleString()}）`);
  }
  for (const n of ["applink8", "applink16"]) if (res[n] && res[n].ok) {
    say(res[n].libs.some((l) => /^WiFi\b/.test(l)) && !res[n].libs.some((l) => /^(HTTPClient|Update|NetworkClientSecure)\b/.test(l)),
        `${n}：有 WiFi（ESP-NOW），沒有 HTTPClient／Update（${res[n].libs.join("、")}）`);
    say(!hasUrl(res[n].bin), `${n}：韌體裡沒有置物櫃的網址`);
    say(res[n].bin.includes(Buffer.from("[ota] 切到更新程式")) && res[n].bin.includes(Buffer.from("[link] ")), `${n}：學員作品（按住按鈕 1 切到更新程式）裡有互傳`);
    say(res[n].size <= LAYOUT.ota0.size, `${n}：${res[n].size.toLocaleString()} 位元組，放得進 ota_0（${LAYOUT.ota0.size.toLocaleString()}）`);
  }
  for (const n of ["upd8", "upd16"]) if (res[n] && res[n].ok) {
    say(res[n].libs.some((l) => /^WiFi\b/.test(l)) && res[n].libs.some((l) => /^Update\b/.test(l)), `${n}：更新程式編進了無線與更新的函式庫`);
    say(hasUrl(res[n].bin), `${n}：韌體裡有置物櫃的網址`);
    say(res[n].bin.includes(Buffer.from("[ota] 更新程式")) && !res[n].bin.includes(Buffer.from("[ota] 切到更新程式")),
        `${n}：是更新程式（開機直接進更新模式的那一版），不是學員作品`);
    say(res[n].size <= LAYOUT.factory.size, `${n}：${res[n].size.toLocaleString()} 位元組，放得進 factory（${LAYOUT.factory.size.toLocaleString()}）`);
    // merged.bin 0x8000 的分割表：每筆 32 位元組，0xAA50 開頭；type(1) subtype(1) offset(4) size(4) label(16)
    const m = res[n].merged, parts = [];
    for (let at = 0x8000; at + 32 <= Math.min(m.length, 0x9000) && m.readUInt16LE(at) === 0x50aa; at += 32)
      parts.push({ type: m[at + 2], sub: m[at + 3], off: m.readUInt32LE(at + 4), size: m.readUInt32LE(at + 8) });
    const f = parts.find((x) => x.type === 0 && x.sub === 0x00), o = parts.find((x) => x.type === 0 && x.sub === 0x10);
    say(!!f && f.off === LAYOUT.factory.offset && !!o && o.off === LAYOUT.ota0.offset && o.size === LAYOUT.ota0.size && !parts.some((x) => x.type === 0 && x.sub === 0x11),
        `${n}：merged.bin 的分割表是兩段式（factory 0x${f ? f.off.toString(16) : "?"}、ota_0 0x${o ? o.off.toString(16) : "?"}，沒有 ota_1）`);
  }
  // 巴特 2026-12-08：不要「新程式跑滿 10 秒才算換好」那個機制（10 秒內拔電會被當成當掉）。新程式一開機就算數（Arduino 核心預設的做法），
  // 作品當掉就按住按鈕 1 插電進更新模式。延後確認的那一段有自己的序列埠訊息，韌體裡不能再有
  for (const n of ["ota8", "ota16", "otawand8", "app8", "app16", "appwand8", "applink8", "applink16", "upd8", "upd16"]) if (res[n] && res[n].ok)
    say(!res[n].bin.includes(Buffer.from("跑滿 10 秒")), `${n}：韌體裡沒有「跑滿 10 秒才算換好」那一段`);
  console.log(bad ? `\n${bad} 項沒過` : "\n全部通過");
  process.exitCode = bad ? 1 : 0;
})();
