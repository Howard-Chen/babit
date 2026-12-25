// 歐巴助教的部署檔與開關批次檔（靜態檢查，不連主機）：node cloud/oba/test_deploy.js
// - compose／env.example／up.sh／Dockerfile：沒有歐巴代碼；每堂課上限的欄位（沒填 15）；狀態檔放在 volume；開關的程式有進映像
// - 開關都在 Babit 控制台（dev/cloud-console）：啟動檔純 ASCII＋CRLF（cp950 的 cmd 才不會讀錯）、goto 都有標籤，舊的批次檔不留
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

let bad = 0;
const say = (ok, msg) => { if (!ok) bad++; console.log((ok ? "  ok   " : "  FAIL ") + msg); };

try {
  console.log("── 主機設定（cloud/compose.yaml、env.example、up.sh、oba/Dockerfile）");
  const compose = read("cloud/compose.yaml"), env = read("cloud/env.example"), upSh = read("cloud/up.sh"), docker = read("cloud/oba/Dockerfile");
  const all = compose + env + upSh + docker;
  say(!/OBA_CODE/.test(all), "沒有歐巴代碼（BABIT_OBA_CODE、OBA_CODE）");
  say(/OBA_BUDGET_USD:\s*\$\{BABIT_OBA_BUDGET_USD:-15\}/.test(compose), "compose：每堂課上限 OBA_BUDGET_USD 從設定檔的 BABIT_OBA_BUDGET_USD 來，沒填是 15");
  say(/^#?\s*BABIT_OBA_BUDGET_USD=/m.test(env), "env.example 有 BABIT_OBA_BUDGET_USD 這一欄");
  say(/^BABIT_CLAUDE_KEY=/m.test(env), "env.example 還有金鑰那一欄");
  say(/oba-data:\/data/.test(compose) && /^volumes:\s*\n\s+oba-data:/m.test(compose), "compose：歐巴助教的狀態放在 volume oba-data（重新部署、容器重開都還在）");
  say(/OBA_STATE=\/data\/state\.json/.test(docker) || /OBA_STATE:\s*\/data\/state\.json/.test(compose), "狀態檔在 /data/state.json");
  say(/OBA_LOG_DIR:\s*\/data\/log/.test(compose), "compose：問答紀錄寫在 /data/log（PRD：留下學員問了什麼）");
  say(/COPY[^\n]*state\.js/.test(docker) && /COPY[^\n]*switch\.js/.test(docker), "Dockerfile：state.js、switch.js 有進映像");
  say(/chown[^\n]*node[^\n]*\/data/.test(docker), "Dockerfile：/data 交給 node 使用者（不用 root 跑也寫得進去）");
  say(/Babit 控制台/.test(upSh) && !/BABIT_OBA_CODE/.test(upSh), "up.sh：提醒上課時在 Babit 控制台打開");

  console.log("── 無線上傳經轉送站（ota-relay，2026-12-10）");
  // compose 的一個服務：從「  名稱:」到下一個同層的服務（或下一個最上層的段落）
  const service = (name) => { const m = compose.match(new RegExp("^  " + name + ":\\n([\\s\\S]*?)(?=^  [\\w-]+:|^\\S)", "m")); return m ? m[1] : ""; };
  const envOf = (block, key) => { const m = block.match(new RegExp("^\\s+" + key + ":\\s*(\\S+)", "m")); return m ? m[1] : ""; };
  const station = service("station"), relay = service("ota-relay");
  say(/^\s+networks:\s*\[inside\]\s*(#.*)?$/m.test(station) && !/outside/.test(station), "station 仍然只接 inside（連不到外面）");
  say(/^\s+inside:\s*\n\s+internal:\s*true/m.test(compose), "inside 仍然是內部網路（internal: true）");
  say(!!relay && /^\s+networks:\s*\[inside,\s*outside\]/m.test(relay), "ota-relay 接 inside 和 outside");
  say(/^\s+image:\s*babit-oba:\$\{BABIT_VERSION/m.test(relay) && /^\s+command:\s*\["node",\s*"relay\.js"\]/m.test(relay),
      "ota-relay 用歐巴助教的映像、換啟動指令 node relay.js（不另建映像）");
  say(/cap_drop:\s*\[ALL\]/.test(relay) && /no-new-privileges:true/.test(relay) && /mem_limit:/.test(relay), "ota-relay 只給最少的權限、有記憶體上限");
  say(/COPY[^\n]*relay\.js/.test(docker), "Dockerfile：relay.js 有進映像");
  const url = envOf(station, "BABIT_OTA_URL"), up = envOf(relay, "OTA_UPSTREAM"), via = envOf(station, "BABIT_OTA_VIA");
  let manUrl = "";
  try { manUrl = JSON.parse(read("station/updater/manifest.json")).url; } catch (_) {}
  say(url === "https://ota.bato.tw" && up === url, `燈板看到的（station 的 BABIT_OTA_URL ${url}）＝轉送站轉去的（OTA_UPSTREAM ${up}）`);
  say(url === manUrl, `BABIT_OTA_URL 跟 repo 附的更新程式一樣（${manUrl}）：USB 上傳不用現編更新程式`);
  const relayPort = envOf(relay, "OTA_RELAY_PORT") || "8090";
  say(via === "http://ota-relay:" + relayPort, `station 的 BABIT_OTA_VIA（${via}）指到 ota-relay 的連接埠 ${relayPort}`);
  say(/^\s+BABIT_OTA_CODE:\s*\$\{BABIT_OTA_CODE:-\}/m.test(station), "station 的 BABIT_OTA_CODE 從 .env 來，沒填照樣啟動（${BABIT_OTA_CODE:-}）");
  say(/^BABIT_OTA_CODE=$/m.test(env), "env.example 有 BABIT_OTA_CODE= 這一欄（空的）");
  say(/BABIT_OTA_CODE/.test(upSh) && /無線上傳/.test(upSh) && !/(sed|cut|awk|cat)[^\n]*BABIT_OTA_CODE/.test(upSh) && !/\$\{?BABIT_OTA_CODE/.test(upSh),
      "up.sh：印無線上傳有沒有開，不讀出、不印代碼");

  console.log("── 開關都在 Babit 控制台（dev/cloud-console），舊的批次檔拿掉（巴特 2026-12-25 統整）");
  for (const f of ["cloud_on.bat", "cloud_off.bat", "oba_on.bat", "oba_off.bat", "oba_console.bat"]) say(!fs.existsSync(path.join(ROOT, "dev", f)), "dev/" + f + " 不在了");
  for (const f of ["babit_console.bat", "install_console.bat", "install_console.ps1"]) {
    const buf = fs.readFileSync(path.join(ROOT, "dev", f)), text = buf.toString("latin1");
    say(buf.every((x) => x < 0x80) && text.split("\n").slice(0, -1).every((l) => l.endsWith("\r")), "dev/" + f + "：純 ASCII、每一行都是 CRLF");
    if (!f.endsWith(".bat")) continue;
    const labels = new Set((text.match(/^:(\w+)/gm) || []).map((l) => l.slice(1).toLowerCase()));
    const gotos = (text.match(/goto\s+:?(\w+)/gi) || []).map((g) => g.replace(/goto\s+:?/i, "").toLowerCase()).filter((g) => g !== "eof");
    say(gotos.every((g) => labels.has(g)), "dev/" + f + "：goto 都有對應的標籤");
  }
} catch (e) {
  say(false, "測試中斷：" + ((e && e.stack) || e));
}
console.log(bad ? "\n" + bad + " 項不符 → FAIL" : "\n全部通過 → PASS");
process.exitCode = bad ? 1 : 0;
