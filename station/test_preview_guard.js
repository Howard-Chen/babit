// 預覽不執行學員夾帶的 JavaScript：node station/test_preview_guard.js（需先啟動編譯站）
// 雲端版的工具頁放在 https://bato.tw/babit/online/，預覽的模組在官網的網域底下執行：學員的程式如果能夾帶 JavaScript，
// 就能碰到 bato.tw 的瀏覽器資料。編譯站對「編出來的結果」核對（preview_guard.js），不是只掃原始碼：
//   1. 各種夾帶 JavaScript 的寫法（EM_ASM、EM_JS、emscripten_run_script、用巨集與字串接起來的 em_asm 區段、
//      直接呼叫 emscripten 網頁功能載入外部程式、連網路、碰 IndexedDB、改網頁標題）都回編譯錯誤
//   2. 官方範例、一般的 C 函式（printf、time、malloc、localtime、getenv…）照常編得過
//   3. 核對本身：把一份正常的結果改壞（多一段 ASM_CONSTS、wasm 不見、wasm 多一個 import）都不放行
const fs = require("fs"), path = require("path");
const { checkPreviewJs } = require("./preview_guard.js");
const STATION = process.env.BATOPIXEL_STATION || "http://127.0.0.1:8939";   // 預設開發用的編譯站，不碰巴特自己的 8930

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
const post = async (code) => {
  const r = await fetch(STATION + "/compile/preview", { method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: code });
  return r.json();
};
const prog = (top, inSetup) => `// 測試\n#define PANEL 16\n#include "BatoPixel.h"\n${top}\nvoid setup() {\n  begin();\n${inSetup}\n}\n\nvoid loop() {\n  dot(seconds() * 3, 0, RED);\n  show();\n}\n`;

const SNEAKS = [
  ["EM_ASM", prog("", '  EM_ASM({ document.title = "x"; });')],
  ["EM_ASM_INT", prog("", "  int v = EM_ASM_INT({ return localStorage.length; });\n  (void)v;")],
  ["EM_ASM 寫在 loop() 呼叫的函式裡", prog("void f() { EM_ASM({ fetch(\"/x\"); }); }", "  if (millis() > 99999999) f();")],
  ["EM_JS", prog('EM_JS(void, sneak, (), { document.title = "x"; });', "  sneak();")],
  ["emscripten_run_script（字串在執行時才組出來）", prog("", '  char s[32] = "xocument.title=1";\n  s[0] = \'d\';\n  emscripten_run_script(s);')],
  ["emscripten_run_script_int（自己宣告）", prog('extern "C" int emscripten_run_script_int(const char*);', '  char s[8] = "1+1";\n  emscripten_run_script_int(s);')],
  ["巨集與字串接起來的 em_asm 區段（原始碼裡沒有 EM_ASM 這個字）",
    prog('#define SEC(x) __attribute__((section(x), aligned(1)))\nSEC("em_a" "sm") static const char js_code[] = "{ document.title = 1; }";\nextern "C" int emscripten_asm_const_int(const char*, const char*, ...);',
         '  emscripten_asm_const_int(js_code, "");')],
  ["巨集把 EM_ASM 包起來", prog("#define RUN(x) EM_ASM(x)", '  RUN({ document.title = "x"; });')],
  // 程式碼裡寫 \n}; 假裝 ASM_CONSTS 已經結束，後面接自己的程式（只解析輸出文字的核對會被騙）
  ["em_asm 字串裡假造 ASM_CONSTS 的結尾",
    prog('#define SEC(x) __attribute__((section(x), aligned(1)))\nSEC("em_a" "sm") static const char js_code[] = "throw new Error(\\"babit-stuck-\\" + $0); }\\n};\\ndocument.title = 1;\\nvar Z = {\\n  1: ($0) => {";\nextern "C" int emscripten_asm_const_int(const char*, const char*, ...);',
         '  if (millis() > 99999999) emscripten_asm_const_int(js_code, "i", 1);')],
  ["emscripten_async_load_script（載入外部程式）", prog('extern "C" void emscripten_async_load_script(const char*, void(*)(), void(*)());', '  emscripten_async_load_script("https://example.invalid/x.js", 0, 0);')],
  ["emscripten_async_wget_data（連網路）", prog('extern "C" void emscripten_async_wget_data(const char*, void*, void(*)(void*, void*, int), void(*)(void*));', '  emscripten_async_wget_data("https://example.invalid/x", 0, 0, 0);')],
  ["socket／connect（經 WebSocket 連網路）", prog("#include <sys/socket.h>\n#include <netinet/in.h>", "  int s = socket(AF_INET, SOCK_STREAM, 0);\n  sockaddr_in a = {};\n  a.sin_family = AF_INET;\n  connect(s, (sockaddr*)&a, sizeof a);")],
  ["emscripten_idb_async_load（碰 IndexedDB）", prog('extern "C" void emscripten_idb_async_load(const char*, const char*, void*, void(*)(void*, void*, int), void(*)(void*));', '  emscripten_idb_async_load("babit", "x", 0, 0, 0);')],
  ["emscripten_set_window_title（改網頁）", prog("#include <emscripten/html5.h>", '  emscripten_set_window_title("x");')],
];

const KITCHEN = prog("#include <stdio.h>\n#include <time.h>\n#include <stdlib.h>\n#include <math.h>\n#include <string.h>\n#include <ctype.h>",
  ['  char buf[64];', '  snprintf(buf, sizeof buf, "%.2f %e", 3.14, sqrt(2.0));', '  printf("%s\\n", buf);', "  Serial.println(buf);",
   "  srand(time(NULL));", "  int r = rand() % 10;", "  char* p = (char*)malloc(2000000);", "  if (p) { strcpy(p, buf); p[0] = toupper(p[0]); free(p); }",
   "  time_t t = time(NULL);", "  struct tm* lt = localtime(&t);", "  Serial.println(lt ? lt->tm_year : r);", '  const char* e = getenv("HOME");',
   '  Serial.println(e ? e : "-");', "  clock_t c = clock();", "  Serial.println((long)c);", '  double d = strtod("1.5", 0) + atof("2") + atoi("3");',
   "  Serial.println(d);", "  int* q = new int[10];", "  delete[] q;", "  if (millis() > 999999999) exit(1);", "  if (millis() > 999999998) abort();"].join("\n"));

(async () => {
  try { await fetch(STATION + "/version"); } catch (e) {
    console.log("連不上編譯站 " + STATION + "：" + e.message + "\n請先啟動編譯站（例如 BATOPIXEL_PORT=8939 BABIT_OTA_URL=off node station/server.js）");
    bad++;              // 連不上就算失敗（finally 依 bad 決定結束碼）
    return;
  }

  console.log("── 夾帶 JavaScript 的寫法：編譯站回編譯錯誤，不把編出來的東西交給頁面");
  for (const [what, code] of SNEAKS) {
    const j = await post(code);
    const log = String(j.log || "");
    say(j.ok === false && !j.js && /JavaScript|預覽不能用/.test(log) && /^error: /.test(log),
        what + (j.ok === false ? "：" + log.split("\n")[0].slice(0, 90) : "：竟然編過了"));
  }

  console.log("── 正常的程式照常編得過");
  const EX = path.join(__dirname, "..", "examples");
  const files = [];
  for (const size of ["8x8", "16x16"]) {
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "我的範例") walk(f); } else if (e.name.endsWith(".ino")) files.push(f);
    } };
    walk(path.join(EX, size));
  }
  const failed = [];
  let sample = null;
  for (const f of files) {
    const j = await post(fs.readFileSync(f, "utf8"));
    if (!j.ok) failed.push(path.relative(EX, f) + "：" + String(j.log || j.error).split("\n")[0]);
    else if (!sample) sample = j.js;
  }
  say(files.length >= 10 && failed.length === 0, `官方範例 ${files.length} 份都編得過` + (failed.length ? "：" + failed.join("；") : ""));
  let j = await post(KITCHEN);
  say(j.ok === true, "一般的 C 函式（printf、snprintf、time、rand、malloc、localtime、getenv、clock、strtod、new／delete、exit、abort）編得過" +
      (j.ok ? "" : "：" + String(j.log).split("\n")[0]));
  j = await post(prog("", '  Serial.begin(115200);\n  Serial.println("hi");\n  Serial.printf("%d\\n", 3);'));
  say(j.ok === true, "Serial.println、Serial.printf 編得過");
  j = await post(prog("", "").replace("dot(seconds() * 3, 0, RED);", "dot(0, 0, RED);"));
  say(j.ok === true, "沒用到時間（函式庫的 EM_ASM 可能被拿掉）的程式也編得過");

  console.log("── 核對本身（拿一份正常的結果改壞）");
  say(!!sample && checkPreviewJs(sample) === null, "正常的結果放行");
  if (sample) {
    const hm = /var ASM_CONSTS = \{\r?\n/.exec(sample);       // Windows 上 emcc 寫的換行是 \r\n
    const at = hm ? hm.index : -1, cut = hm ? hm.index + hm[0].length : -1;
    const extra = at >= 0 && sample.slice(0, cut) + "  9: () => { document.title = 1; },\n" + sample.slice(cut);
    say(at >= 0 && checkPreviewJs(extra) !== null, "ASM_CONSTS 多一段 → 不放行");
    const twice = at >= 0 && sample.slice(0, at) + "var ASM_CONSTS = {\n};\n" + sample.slice(at);
    say(at >= 0 && checkPreviewJs(twice) !== null, "ASM_CONSTS 出現兩次 → 不放行");
    const noBin = sample.replace(/function findWasmBinary\(\)/, "function findWasmBinaryX()");
    say(checkPreviewJs(noBin) !== null, "找不到內嵌的 wasm → 不放行");
    say(checkPreviewJs(sample + "\nfunction findWasmBinary() {}\n") !== null, "內嵌的 wasm 出現兩份 → 不放行");
    say(checkPreviewJs("") !== null && checkPreviewJs(null) !== null, "空的、不是字串 → 不放行");
    // wasm 裡的 import 名稱改成別的（長度一樣，wasm 的格式照樣對）：emscripten_asm_const_int → emscripten_run_scriptXXXX
    const renamed = sample.replace("emscripten_asm_const_int", "emscripten_run_scriptXXXX".slice(0, "emscripten_asm_const_int".length));
    say(renamed !== sample && checkPreviewJs(renamed) !== null, "wasm 的 import 換成沒列在清單的名稱 → 不放行");
    const r = checkPreviewJs(renamed);
    say(!!r && /^error: /.test(r.log || ""), "不放行時回給學員的是 error: 開頭的中文說明");
  }
})().catch((e) => { console.error(e); bad++; }).finally(() => {
  console.log(bad ? `\n${bad} 項失敗` : "\n全部通過");
  process.exitCode = bad ? 1 : 0;
});
