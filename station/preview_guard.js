// 預覽模組交給頁面之前的核對：學員的程式不能夾帶 JavaScript（2026-12-13，雲端版搬到 https://bato.tw/babit/online/）。
//
// 預覽是 emcc 編出來的一段 JavaScript（wasm 內嵌在裡面），工具頁拿去執行。學員的程式（包含別人給的 zip、網路上抄來的）
// 可以用這些方法讓它多做 JavaScript 的事：
//   EM_ASM／EM_ASM_INT…        程式碼放在 wasm 的 em_asm 區段，emcc 搬進輸出的 ASM_CONSTS
//   EM_JS                       變成一個 JavaScript 函式，wasm 用 import 呼叫
//   emscripten_run_script…      emscripten 內建的函式，把執行時才組出來的字串當 JavaScript 執行
//   emscripten 內建的網頁功能    載入外部程式（emscripten_async_load_script）、連網路（wget、socket 走 WebSocket）、
//                               碰 IndexedDB（emscripten_idb_*）、改網頁（html5.h）…，自己宣告一下就呼叫得到
// 只掃原始碼擋不完（巨集、字串接起來、自己寫 section 屬性都繞得過），所以核對「編出來的結果」，而且看 wasm 本身，
// 不去解析輸出的 JavaScript 文字（EM_ASM 的字串可以寫進 \n}; 這種字，騙過文字的解析）：
//   1. wasm 的每一個 import 都要在 ALLOWED_IMPORTS 裡（emscripten 內建的 JavaScript 功能都是經 import 呼叫的；EM_JS 也是）。
//      清單＝官方範例與一般 C 函式（printf、time、malloc、localtime…）會用到的，都不碰網頁、網路、儲存空間
//   2. wasm 的 em_asm 區段（emcc 產生 ASM_CONSTS 的來源，讀法照 emscripten 的 tools/extract_metadata.py）
//      只能有函式庫自己的那一段（BatoPixel.h 的 bp_stuck）；沒有 em_js 區段
// 預覽另外在沙箱的 iframe 裡執行（工具頁），這裡是第一道。
// 函式庫或 wrapper.cpp 新增 EM_ASM、用到新的 import：把它加進下面的清單（test_preview_guard.js 會編全部官方範例確認）

// wasm 可以 import 的函式（模組.名稱）。都是 emscripten 的 C 執行環境用的，不碰網頁、網路、儲存空間
const ALLOWED_IMPORTS = new Set([
  "env.emscripten_asm_const_int",          // EM_ASM 的入口；只能叫 ASM_CONSTS 裡的程式碼，那裡只有函式庫的（第 2 項）
  "env.emscripten_resize_heap",            // malloc 要更多記憶體
  "env.emscripten_date_now",               // time()
  "env.emscripten_get_now",                // 高精度時間
  "env._abort_js", "env.exit",             // abort()、exit()
  "env._tzset_js", "env._localtime_js", "env._gmtime_js", "env._mktime_js", "env._timegm_js",   // localtime() 這一類
  "wasi_snapshot_preview1.fd_write",       // printf、Serial（送到工具頁的文字視窗）
  "wasi_snapshot_preview1.fd_close", "wasi_snapshot_preview1.fd_seek",
  "wasi_snapshot_preview1.clock_time_get", // clock()、clock_gettime()
  "wasi_snapshot_preview1.environ_sizes_get", "wasi_snapshot_preview1.environ_get",   // getenv()（假的環境變數）
  "wasi_snapshot_preview1.proc_exit",
]);
// 函式庫自己的 EM_ASM（BatoPixel.h 的 bp_stuck：預覽卡住時丟出例外，工具頁顯示原因），em_asm 區段裡存的原樣
const ALLOWED_ASM = new Set(['{ throw new Error("babit-stuck-" + $0); }']);

const JS_MSG = "error: 預覽不能執行程式裡夾帶的 JavaScript（EM_ASM、EM_JS 這類寫法）：燈板上沒有 JavaScript，請把這一段拿掉。";
const importMsg = (name) => `error: 這段程式用到了預覽不能用的功能「${name}」（網頁、網路或執行 JavaScript 的功能，燈板上也沒有），請把用到它的那一段拿掉。`;
const VERIFY_MSG = "error: 編譯站沒辦法核對這段程式編出來的結果，沒有辦法預覽。請找老師。";
const no = (log, why) => ({ log, why });

// 出現幾次（不重疊）
function count(s, sub) { let n = 0; for (let i = s.indexOf(sub); i >= 0; i = s.indexOf(sub, i + sub.length)) n++; return n; }

// 取出內嵌的 wasm：emcc 6 的 SINGLE_FILE 把它寫成 binaryDecode('…')（tools/link.py 的 binary_encode：每個位元組是一個 0–255 的字，
// 只有引號、\、\r、\n 用反斜線跳脫），舊版是 base64 的 data: 網址。看不懂就回 null（當成不放行）。
// findWasmBinary 只能有一份：學員的字串不會出現在它前面（EM_ASM 的程式碼在輸出的後半段），出現第二份就是有人在模仿
function wasmOf(js) {
  if (count(js, "function findWasmBinary()") !== 1) return null;
  const at = js.indexOf("function findWasmBinary()");
  const m = /^function findWasmBinary\(\) \{\s*return (binaryDecode\(|base64Decode\(|)(['"])/.exec(js.slice(at, at + 200));
  if (!m) return null;
  let i = at + m[0].length;
  const q = m[2];
  if (m[1] !== "binaryDecode(") {                      // base64（data: 網址或 base64Decode 的參數）
    const end = js.indexOf(q, i);
    if (end < 0) return null;
    const s = js.slice(i, end).replace(/^data:application\/octet-stream;base64,/, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null;
    return Buffer.from(s, "base64");
  }
  const out = Buffer.alloc(js.length - i);
  let n = 0;
  for (;;) {
    if (i >= js.length) return null;
    const c = js.charCodeAt(i++);
    if (c === q.charCodeAt(0)) break;
    if (c === 92) {                                     // 反斜線
      const e = js[i++];
      if (e === "n") out[n++] = 10;
      else if (e === "r") out[n++] = 13;
      else if (e === "\\" || e === "'" || e === '"') out[n++] = e.charCodeAt(0);
      else return null;
    } else if (c < 256) out[n++] = c;
    else return null;
  }
  if (js[i] !== ")") return null;
  return out.subarray(0, n);
}

// 讀 wasm：import、export、全域變數的初始值、資料段。格式不對丟錯
function readWasm(w) {
  if (w.length < 8 || w.readUInt32LE(0) !== 0x6d736100 || w.readUInt32LE(4) !== 1) throw new Error("不是 wasm");
  let p = 8;
  const byte = () => { if (p >= w.length) throw new Error("讀過頭"); return w[p++]; };
  const u = () => { let r = 0, s = 0, b; do { b = byte(); r += (b & 0x7f) * 2 ** s; s += 7; } while (b & 0x80); return r; };
  const sleb = () => {                                  // 有號的 LEB128（i32.const 的值）
    let r = 0n, s = 0n, b;
    do { b = byte(); r |= BigInt(b & 0x7f) << s; s += 7n; } while (b & 0x80);
    if (b & 0x40) r -= 1n << s;
    return Number(BigInt.asUintN(32, r));
  };
  const str = () => { const n = u(); if (p + n > w.length) throw new Error("讀過頭"); const s = w.toString("utf8", p, p + n); p += n; return s; };
  const limits = () => { const fl = u(); u(); if (fl & 1) u(); };
  // 常數運算式：只認 i32.const（其他的當成沒有值）
  const constExpr = () => {
    let v = null;
    for (;;) {
      const op = byte();
      if (op === 0x0b) return v;
      if (op === 0x41) v = sleb();
      else if (op === 0x42) { sleb(); v = null; }
      else if (op === 0x23) { u(); v = null; }
      else throw new Error("看不懂的常數運算式");
    }
  };
  const imports = [], exports = [], globals = [], segments = [];
  let importedGlobals = 0;
  while (p < w.length) {
    const id = byte(), size = u(), end = p + size;
    if (end > w.length) throw new Error("區段超過檔尾");
    if (id === 2) {
      for (let k = u(); k > 0; k--) {
        const mod = str(), name = str(), kind = byte();
        imports.push({ mod, name, kind });
        if (kind === 0) u();                             // 函式：型別編號
        else if (kind === 1) { byte(); limits(); }       // 表
        else if (kind === 2) limits();                   // 記憶體
        else if (kind === 3) { p += 2; importedGlobals++; }   // 全域變數
        else if (kind === 4) { byte(); u(); }            // 例外標籤
        else throw new Error("看不懂的 import");
      }
    } else if (id === 6) {
      for (let k = u(); k > 0; k--) { byte(); byte(); globals.push(constExpr()); }
    } else if (id === 7) {
      for (let k = u(); k > 0; k--) { const name = str(), kind = byte(), index = u(); exports.push({ name, kind, index }); }
    } else if (id === 11) {
      for (let k = u(); k > 0; k--) {
        const flags = u();
        let at = null;
        if (flags === 0) at = constExpr();
        else if (flags === 2) { u(); at = constExpr(); }
        else if (flags !== 1) throw new Error("看不懂的資料段");
        const n = u();
        if (p + n > end) throw new Error("資料段超過區段");
        segments.push({ at, bytes: w.subarray(p, p + n) });
        p += n;
      }
    }
    if (id === 2 || id === 6 || id === 7 || id === 11) { if (p !== end) throw new Error("區段長度不對（" + id + "）"); }
    p = end;
  }
  // 匯出的全域變數的值（__start_em_asm 這種）
  const globalValue = (name) => {
    const e = exports.find((x) => x.name === name && x.kind === 3);
    if (!e) return null;
    const v = globals[e.index - importedGlobals];
    return typeof v === "number" ? v : undefined;
  };
  return { imports, exports, segments, globalValue };
}

// em_asm 區段裡的字串（照 emscripten 的 get_section_strings：從 __start 到 __stop，以 NUL 分開）。
// 沒有這個區段回 []；有卻讀不出來丟錯
function sectionStrings(wasm, name) {
  const start = wasm.globalValue("__start_" + name), stop = wasm.globalValue("__stop_" + name);
  if (start === null && stop === null) return [];
  if (typeof start !== "number" || typeof stop !== "number" || stop < start) throw new Error(name + " 區段的位置看不懂");
  const seg = wasm.segments.find((s) => s.at !== null && start >= s.at && stop <= s.at + s.bytes.length);
  if (!seg) throw new Error(name + " 區段不在資料段裡");
  const data = seg.bytes.subarray(start - seg.at, stop - seg.at), out = [];
  for (let i = 0; i < data.length;) {
    let j = data.indexOf(0, i);
    if (j < 0) j = data.length;
    out.push(data.toString("utf8", i, j));
    i = j + 1;
  }
  return out;
}

// 核對 emcc 編出來的預覽模組。放行回 null；不放行回 { log（給學員看的，error: 開頭）, why（記在編譯站的紀錄裡）}
function checkPreviewJs(js) {
  if (typeof js !== "string" || !js) return no(VERIFY_MSG, "沒有內容");
  const bin = wasmOf(js);
  if (!bin) return no(VERIFY_MSG, "找不到內嵌的 wasm");
  let wasm, asm, emjs;
  try {
    wasm = readWasm(bin);
    asm = sectionStrings(wasm, "em_asm");
    emjs = sectionStrings(wasm, "em_js");
  } catch (e) { return no(VERIFY_MSG, "wasm 看不懂：" + e.message); }
  if (emjs.length || wasm.exports.some((e) => e.name.startsWith("__em_js__"))) return no(JS_MSG, "有 EM_JS");
  for (const im of wasm.imports) {
    const key = im.mod + "." + im.name;
    if (im.kind !== 0 || !ALLOWED_IMPORTS.has(key)) return no(importMsg(im.name), "import 不在清單裡：" + key);
  }
  for (const s of asm) if (!ALLOWED_ASM.has(s.replace(/\\\\/g, "\\").trim())) return no(JS_MSG, "em_asm 區段有函式庫以外的程式碼");
  // 輸出的 ASM_CONSTS 是從上面那個區段產生的，段數要對得上（多出來的就是不是從 wasm 來的）
  const n = count(js, "var ASM_CONSTS");
  if (n > 1 || (n === 0 && asm.length)) return no(VERIFY_MSG, "ASM_CONSTS 跟 wasm 對不上");
  if (n === 1) {
    // Windows 上 emcc 寫出來的換行是 \r\n
    const m = /var ASM_CONSTS = \{\r?\n([\s\S]*?)\r?\n\};/.exec(js);
    if (!m) return no(VERIFY_MSG, "ASM_CONSTS 的格式看不懂");
    const entries = ("\n" + m[1]).match(/\n\s*\d+: /g) || [];
    if (entries.length !== asm.length) return no(JS_MSG, "ASM_CONSTS 的段數跟 wasm 對不上");
  }
  return null;
}

module.exports = { checkPreviewJs, ALLOWED_IMPORTS, ALLOWED_ASM };
