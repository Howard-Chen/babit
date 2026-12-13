// 對已經部署的置物櫃跑同一套劇本：node cloud/ota-locker/test/test_remote.js https://置物櫃的網址
// 代碼從環境變數 BABIT_OTA_CODE 或 dev/ota.env 讀，不印出來。不測過期（線上是 600 秒）。
// 會用到配對碼 4827、1234、5678、8765、9999，跑完會清掉；不要在有燈板正在更新模式等這幾個號碼的時候跑
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runScenario } from "./http_scenario.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const base = String(process.argv[2] || "").replace(/\/+$/, "");
if (!/^https:\/\//.test(base)) { console.log("用法：node test_remote.js https://置物櫃的網址"); process.exit(2); }
let code = process.env.BABIT_OTA_CODE || "";
if (!code) {
  const f = path.join(HERE, "..", "..", "..", "dev", "ota.env");
  for (const raw of (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "").split(/\r?\n/)) {
    const m = raw.trim().match(/^BABIT_OTA_CODE\s*=\s*(.*)$/);
    if (!m) continue;
    code = m[1].trim();
    if (code.length >= 2 && (code[0] === '"' || code[0] === "'") && code[code.length - 1] === code[0]) code = code.slice(1, -1);
  }
}
if (!code) { console.log("沒有代碼：設環境變數 BABIT_OTA_CODE，或寫在 dev/ota.env"); process.exit(2); }

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };
console.log("對象：" + base);
try { await runScenario({ base, code, ttl: 0, say }); } catch (e) { say(false, "測試中斷：" + (e.stack || e)); }
console.log(bad ? `\n${bad} 項不符 → FAIL` : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
