// 置物櫃的 Worker 入口：Workers 規定主模組只能匯出處理器與 Durable Object 類別，邏輯都在 locker.js
import { handler, OtaLocker } from "./locker.js";
export { OtaLocker };
export default handler;
