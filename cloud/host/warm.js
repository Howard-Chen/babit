// 開機後的暖機：在編譯站的容器裡跑（babit-size.sh 用標準輸入餵給容器裡的 node，後面帶同時幾份韌體）。
// 先編一份預覽，再同時編每個韌體槽各一份，然後每個槽再編一份有無線的（#define LINK，多人派對遊戲都是）：
// 無線的函式庫每個槽第一次要整個編過，大主機約一分鐘、小主機五六分鐘；先跑過，學員第一次上傳就不用等這一段。
// 內容每次都不同（時間＋編號），不會只拿到快取。課堂代碼用容器裡現成的環境變數，不印出來。
const fs = require("fs");
const base = "http://127.0.0.1:" + (process.env.BATOPIXEL_PORT || 8930);
const code = process.env.BATOPIXEL_CLASS_CODE || "";
const n = Math.max(1, Math.min(6, Number(process.argv[2]) || 1));
const src = fs.readFileSync(process.env.BABIT_WARM_SKETCH || "/opt/babit/firmware/BatoPixelS0/BatoPixelS0.ino", "utf8");
const stamp = Date.now();
async function one(what, i, radio) {
  const r = await fetch(base + "/compile/" + what, { method: "POST", headers: { "X-Babit-Code": code, "X-Babit-Client": "warm_" + what + (radio ? "r" : "") + i },
    body: (radio ? '#define LINK "warm"\n' : "") + src + "\n// " + stamp + "-" + i + "\n" });
  const j = await r.json();
  if (!j.ok) throw new Error(what + " 編不過：" + String(j.error || j.log || (j.needCode ? "課堂代碼不對" : "")).slice(0, 400));
}
(async () => {
  const t0 = Date.now(), s = () => Math.round((Date.now() - t0) / 1000);
  await one("preview", 0);
  console.log("暖機：預覽 " + s() + " 秒");
  await Promise.all(Array.from({ length: n }, (_, i) => one("firmware", i)));
  console.log("暖機：韌體 " + n + " 份，共 " + s() + " 秒");
  await Promise.all(Array.from({ length: n }, (_, i) => one("firmware", i, true)));
  console.log("暖機：有無線的韌體 " + n + " 份，共 " + s() + " 秒");
})().catch((e) => { console.error("暖機失敗：" + e.message); process.exitCode = 1; });
