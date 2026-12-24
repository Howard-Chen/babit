// BatoPixel 函式庫（雙目標版）
// 學員的程式（完整的 .ino）長這樣，規則與可用的函式寫在 AGENTS.md：
//   #define PANEL 8            // 燈板：8（8×8）或 16（16×16）
//   #include "BatoPixel.h"
//   void setup() { begin(); }
//   void loop()  { …用 seconds() 算出這一格的畫面…; show(); }
// 同一份檔案供兩個目標編譯：
//   板子（arduino-cli／xtensa）→ Adafruit_NeoPixel 驅動 WS2812、I²S 讀麥克風、I²C 讀 IMU
//   瀏覽器預覽（emcc／WASM，__EMSCRIPTEN__）→ 純框架緩衝、由 JS 餵 Web Audio 取樣
// 畫圖、聲音分析、傾斜的換算兩端共用同一份實作，杜絕語意漂移。
#pragma once

// 魔杖（#define WAND "…"）：有寫才把無線（Wi-Fi、ESP-NOW）編進來，見下面「魔杖」
#ifdef WAND
#define BP_WAND 1
#endif
// 燈板互傳（#define LINK "房間名"）：有寫才把無線（Wi-Fi、ESP-NOW）編進來，見下面「燈板互傳」
#ifdef LINK
#define BP_LINK 1
#endif
// 魔杖、互傳共用同一套無線：哪個有寫就打開（兩個都寫也只開一次）
#if defined(BP_WAND) || defined(BP_LINK)
#define BP_RADIO 1
#endif
// 無線上傳（試做）：編譯站「無線版開著」時在 sketch 資料夾多放一個 bp_ota_config.h（一行 #define BP_OTA_URL "https://…"），
// 有這個檔才把 Wi-Fi、HTTPS、程式槽更新編進來（開機按住按鈕 1 進更新模式，見下面「無線上傳：更新模式」）；沒有＝跟以前一樣。
// 網頁預覽沒有無線，不管有沒有這個檔都不編
// 兩段式（2026-12-07 起，見 station/ota.js）：
//   更新程式＝sketch 在 #include 前面寫 #define BP_OTA_UPDATER，資料夾也有 bp_ota_config.h：開機直接進更新模式（不用按按鈕）
//   學員作品＝sketch 資料夾有 bp_ota_app.h（BP_OTA_APP）：不編 Wi-Fi，只有「開機按住按鈕 1 → 切到更新程式重開」那一小段
//   只有 bp_ota_config.h、沒有 BP_OTA_UPDATER＝一段式（舊的編譯站），照舊
#if !defined(__EMSCRIPTEN__) && __has_include("bp_ota_config.h")
#define BP_OTA 1
#elif !defined(__EMSCRIPTEN__) && __has_include("bp_ota_app.h")
#define BP_OTA_APP 1
#endif
#if defined(BP_OTA_UPDATER) && !defined(BP_OTA) && !defined(__EMSCRIPTEN__)
#error "更新程式（BP_OTA_UPDATER）的 sketch 資料夾要有 bp_ota_config.h（置物櫃的網址）"
#endif
// 學員的 PANEL、PORT、STRIP、WAND 是很通用的名字：引入系統與核心的標頭檔時先收起來，免得撞到裡面同名的東西
#pragma push_macro("PANEL")
#pragma push_macro("PORT")
#pragma push_macro("STRIP")
#pragma push_macro("WAND")
#pragma push_macro("LINK")
#undef PANEL
#undef PORT
#undef STRIP
#undef WAND
#undef LINK
#include <math.h>
#ifdef __EMSCRIPTEN__
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <emscripten.h>
#else
#include <Arduino.h>
// 用 Arduino IDE 編譯匯出的資料夾時，「工具」選單的設定選錯就在這裡用中文擋下。
// 工具的編譯站設定是固定的（ESP32S3 Dev Module、USB CDC On Boot 開、USB Mode 是預設的 Hardware CDC and JTAG），不會碰到。
//   開發板：要選 ESP32S3 Dev Module。別的 ESP32-S3 板子晶片一樣，但腳位對應、快閃記憶體的設定可能不同，燒進去不一定開得了機。
//     清單裡的「ESP32S3 Dev Module Octal (WROOM2)」名稱幾乎一樣、板子代號也一樣（ARDUINO_ESP32S3_DEV），
//     差在快閃記憶體是八線的接法（CONFIG_ESPTOOLPY_OCT_FLASH）：燈板的晶片是四線的，燒進去開不了機，另外擋。
//     DFRobot FireBeetle 2 ESP32-S3 的板子代號也一樣，從程式分不出來，擋不到
//   USB Mode、USB CDC On Boot：板子靠晶片內建的 USB 序列埠判斷接的是電腦還是充電器（決定限流）。
//     USB Mode 改成 USB-OTG 就判斷不出來（接電腦也會當成充電器、用比較高的電流上限）；CDC On Boot 關掉的組合沒有在實機驗證過
// 要拿別的板子來試：在 #include "BatoPixel.h" 前面寫 #define BP_ANY_BOARD，這些檢查就不做（後果自己負責）
#if !defined(BP_ANY_BOARD)
#if !defined(ARDUINO_ESP32S3_DEV)
#error "開發板選錯了：請在 Arduino IDE 的「工具 → 開發板 → esp32」選 ESP32S3 Dev Module"
#elif defined(CONFIG_ESPTOOLPY_OCT_FLASH)
#error "開發板選錯了：請選「ESP32S3 Dev Module」，不是名稱後面有 Octal 的那一個"
#elif !ARDUINO_USB_MODE
#error "請在 Arduino IDE 的「工具 → USB Mode」選 Hardware CDC and JTAG 再上傳"
#elif !ARDUINO_USB_CDC_ON_BOOT
#error "請在 Arduino IDE 的「工具 → USB CDC On Boot」選 Enabled 再上傳"
#endif
#endif
// 匯出的 Arduino 資料夾把燈條函式庫放在 src/ 裡一起帶著走（學員不用另外裝）；在工具裡編譯時用電腦上裝的那一份
#if __has_include("src/Adafruit_NeoPixel/Adafruit_NeoPixel.h")
#include "src/Adafruit_NeoPixel/Adafruit_NeoPixel.h"
#else
#include <Adafruit_NeoPixel.h>
#endif
#include <ESP_I2S.h>
#include <Wire.h>
#ifdef BP_RADIO
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <esp_mac.h>
#endif
#ifdef BP_OTA
#include "bp_ota_config.h"
#include <WiFi.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <Update.h>
#include <Preferences.h>
#include <esp_ota_ops.h>
#include <esp_mac.h>
#include <esp_wifi.h>
#include <mbedtls/sha256.h>
#endif
#ifdef BP_OTA_APP
#include <esp_ota_ops.h>
#include <esp_partition.h>
#endif
#endif
#pragma pop_macro("LINK")
#pragma pop_macro("WAND")
#pragma pop_macro("STRIP")
#pragma pop_macro("PORT")
#pragma pop_macro("PANEL")
// 互傳的 link：板子上 Arduino.h 帶進來的 unistd.h 已經有一個 POSIX 的 link() 函式，同名的全域物件會撞名。
// 系統的標頭檔都在上面引入完了，這裡把學員寫的 link 換成函式庫內部的 bp_link（見「燈板互傳」）
#ifdef BP_LINK
#define link bp_link
#endif

// ── 燈板：學員程式最前面的 #define PANEL 8 或 16 ─────────────────────────
// 寫錯時也給 BP_W 一個值，錯誤訊息只會有這一行，不會連帶冒出一堆
#if !defined(PANEL)
#error "程式最前面要寫 #define PANEL 8（8×8 燈板）或 #define PANEL 16（16×16 燈板），而且要寫在 #include 那一行的前面"
#define BP_W 8
#elif PANEL == 8 || PANEL == 16
#define BP_W PANEL
#else
#error "PANEL 只能是 8 或 16（#define PANEL 8 或 #define PANEL 16）"
#define BP_W 8
#endif
#define BP_H BP_W
#define BP_N (BP_W * BP_H)
static const int WIDTH  = BP_W;   // 學員用：畫面寬幾格
static const int HEIGHT = BP_H;   // 學員用：畫面高幾格

// ── 燈板接線：畫面座標（左上 (0,0)、x 往右、y 往下）→ 燈條上的第幾顆 ─────────
// 8×8 燈板實測：逐行（第 0 顆在左上，每列方向相同）。
// 16×16 燈板實測（2026-10-21）：第 0 顆在右上、一欄一欄往下（每欄方向相同，不是蛇行）→ 內容要逆時針轉 90° 才是正的。
// 新燈板照 README「新燈板接線測試」用 walk.ino 看第 0 顆在哪、怎麼走，再設這三個旗標。
// 可在 #include 前面用 #define 覆寫（接線測試用）。預覽也編得到這段：測試用 bp_led_index 核對（wrapper.cpp）。
// 拿法：上面說的「正」是 USB 朝左拿。學員程式在 #include 前面寫 #define USB_DOWN＝USB（電池）朝下拿（巴特 2026-12-24 定的統一拿法）：
// 送燈時多轉 270°，跟範例的 TURN = 270 同一個轉法，傾斜也跟著畫面轉（bp_hold_tilt_x／y）；網頁預覽一律畫正的。
// 沒寫的程式照舊；自己用 px() 照 TURN 轉的範例不能再寫這一行（會轉兩次）。
#ifndef BP_ROTATE
#if defined(USB_DOWN) && BP_W == 16
#define BP_ROTATE      0    // 90＋270
#elif defined(USB_DOWN)
#define BP_ROTATE      270
#elif BP_W == 16
#define BP_ROTATE      90   // 送出前把內容逆時針轉幾度（0、90、180、270）
#else
#define BP_ROTATE      0
#endif
#endif
#ifndef BP_TRANSPOSE
#define BP_TRANSPOSE   0    // 1＝行列互換
#endif
#ifndef BP_SERPENTINE
#define BP_SERPENTINE  0    // 1＝蛇行排列；0＝逐行排列
#endif
static inline int bp_index(int x, int y) {
  if (BP_ROTATE == 90)       { int t = x; x = y; y = BP_W - 1 - t; }   // 燈板是正方形，轉了寬高一樣
  else if (BP_ROTATE == 180) { x = BP_W - 1 - x; y = BP_H - 1 - y; }
  else if (BP_ROTATE == 270) { int t = x; x = BP_W - 1 - y; y = t; }
  if (BP_TRANSPOSE) { int t = x; x = y; y = t; }
  if (BP_SERPENTINE && (y & 1)) x = BP_W - 1 - x;
  return y * BP_W + x;                        // 旗標都是 0 時是恆等：逐行（row-major）
}
// 傾斜：把 USB 朝左拿時量到的（x 往右、y 往下）換成照現在拿法看的
#ifdef USB_DOWN
static inline float bp_hold_tilt_x(float x, float y) { (void)x; return y; }
static inline float bp_hold_tilt_y(float x, float y) { (void)y; return -x; }
#else
static inline float bp_hold_tilt_x(float x, float y) { (void)y; return x; }
static inline float bp_hold_tilt_y(float x, float y) { (void)x; return y; }
#endif

// ── 燈板接口：#define PORT B，沒寫＝A。PCB 上燈板 A／B＝GPIO2／3 ──────────────────
// 第一、二版的板子還有 C 接口（GPIO4）；第三版（2026-11）拿掉了，那支腳改接按鈕 4。舊程式寫 PORT C 照樣編得過
// （那時候不讀按鈕 4，見「旋鈕、按鈕、亮度」），說明文件不再提 C。
#define BP_PORT_A 2
#define BP_PORT_B 3
#define BP_PORT_C 4
#define BP_PORT_a 2
#define BP_PORT_b 3
#define BP_PORT_c 4
#define BP_CAT2(a, b) a##b
#define BP_CAT(a, b) BP_CAT2(a, b)
#ifdef PORT
#define BP_PIN BP_CAT(BP_PORT_, PORT)
#else
#define BP_PIN 2
#endif
#if BP_PIN != 2 && BP_PIN != 3 && BP_PIN != 4
#error "PORT 只能是 A 或 B（例：#define PORT B），沒寫就是 A"
#undef BP_PIN
#define BP_PIN 2
#endif

// ── 燈條：#define STRIP 60 ＝ 另一個接口接了一條 60 顆的 WS2812 燈條（2026-11-24，聖誕花圈課用）────────
// 燈條用 A、B 裡燈板沒用的那一個：燈板在 A（沒寫 PORT）燈條就是 B，燈板在 B 燈條就是 A；舊板子燈板接 C 時燈條在 A。
// 沒寫 STRIP 的程式沒有燈條，strip 這個名字也不會被用掉（學員自己開的 Adafruit_NeoPixel 常取名叫 strip）。
// 顆數上限 300：燈條每顆要送 30 微秒，300 顆 9 毫秒；16×16 燈板自己就要 7.7 毫秒，再長一格 1/60 秒送不完。
// STRIP + 0：沒寫數字（#define STRIP）時也能走到下面的中文說明，不會冒出看不懂的英文錯誤
#define BP_STRIP_MAX 300
#ifdef STRIP
#if (STRIP + 0) < 1 || (STRIP + 0) > BP_STRIP_MAX
#error "STRIP 是燈條有幾顆燈，只能是 1 到 300（例：#define STRIP 60）"
#define BP_STRIP_N 1
#else
#define BP_STRIP_N (STRIP)
#endif
#if BP_PIN == 2
#define BP_STRIP_PIN 3
#else
#define BP_STRIP_PIN 2
#endif
#else
#define BP_STRIP_N 0
#define BP_STRIP_PIN (-1)
#endif

// ── 電源上限不能在程式裡改 ─────────────────────────────────────────────
// 學員程式寫在 #include 前面，#define 會蓋掉函式庫的設定。這幾個是保護燈板、電腦 USB 孔與 PD 誘騙器的上限，
// 一律擋下（兩端都擋，按 ▶ 就看得到）。開發者要測全亮時，直接改下面「燈條實際亮度」「電流估算」的數字。
#if defined(BP_USB_MAX_BRI) || defined(BP_PD_MAX_BRI) || defined(BP_USB_MAX_MA) || defined(BP_PD_MAX_MA) || defined(BP_PD_DELAY_MS) || \
    defined(BP_MA_PER_COLOR) || defined(BP_MA_BASE) || defined(BP_STRIP_MA_PER_COLOR) || defined(BP_STRIP_MA_IDLE) || \
    defined(BP_WAND_MA) || defined(BP_RADIO_MA)
#error "電源上限（亮度與電流）是保護燈板和電腦的設定，程式裡不能改：請刪掉 #define BP_… 那一行"
#endif

// 兩端共用的目標畫面更新率：板子的 show() 與網頁播放器都以此節流，預覽與實機的順暢度一致
#define BP_FPS 60

struct Color { uint8_t r, g, b; };

static const Color BLACK   = {0, 0, 0};
static const Color WHITE   = {255, 255, 255};
static const Color RED     = {255, 0, 0};
static const Color GREEN   = {0, 255, 0};
static const Color BLUE    = {0, 0, 255};
static const Color YELLOW  = {255, 255, 0};
static const Color CYAN    = {0, 255, 255};
static const Color MAGENTA = {255, 0, 255};
static const Color ORANGE  = {255, 120, 0};
static const Color PINK    = {255, 60, 120};

static Color bp_fb[BP_N];

static inline float bp_clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline Color rgb(int r, int g, int b) {
  return { (uint8_t)bp_clampf(r, 0, 255),
           (uint8_t)bp_clampf(g, 0, 255),
           (uint8_t)bp_clampf(b, 0, 255) };
}

// h 為角度（0–360，可超出自動繞回）；s、v 為 0–255
inline Color hsv(float h, float s, float v) {
  h = fmodf(h, 360.0f);
  if (h < 0) h += 360.0f;
  float S = bp_clampf(s, 0, 255) / 255.0f;
  float V = bp_clampf(v, 0, 255) / 255.0f;
  float C = V * S;
  float X = C * (1.0f - fabsf(fmodf(h / 60.0f, 2.0f) - 1.0f));
  float m = V - C;
  float r = 0, g = 0, b = 0;
  switch ((int)(h / 60.0f) % 6) {
    case 0: r = C; g = X; break;
    case 1: r = X; g = C; break;
    case 2: g = C; b = X; break;
    case 3: g = X; b = C; break;
    case 4: r = X; b = C; break;
    default: r = C; b = X; break;
  }
  return { (uint8_t)((r + m) * 255.0f),
           (uint8_t)((g + m) * 255.0f),
           (uint8_t)((b + m) * 255.0f) };
}

inline Color dim(Color c, float k) {
  k = bp_clampf(k, 0.0f, 1.0f);
  return { (uint8_t)(c.r * k), (uint8_t)(c.g * k), (uint8_t)(c.b * k) };
}

inline void clear() {
  for (int i = 0; i < BP_N; i++) bp_fb[i] = BLACK;
}

// 整面乘上衰減（殘影用）
inline void fade(float k) {
  for (int i = 0; i < BP_N; i++) bp_fb[i] = dim(bp_fb[i], k);
}

// 接受小數座標，自動取整；超出畫面自動忽略
inline void dot(float fx, float fy, Color c) {
  int x = (int)roundf(fx), y = (int)roundf(fy);
  if (x < 0 || x >= BP_W || y < 0 || y >= BP_H) return;
  bp_fb[y * BP_W + x] = c;
}

// ── 燈條（#define STRIP 幾顆）：學員用 strip.dot()、strip.fill()、strip.clear()、strip.fade()、strip.brightness() ──
// 跟燈板同一套寫法、兩端共用；show() 把燈板和燈條一起送出。亮度跟燈板分開設（燈板的範例常為了 16×16 調得很暗），
// 沒設定是 BP_BRIGHTNESS_PCT（跟燈板的預設一樣），板子上乘的電源亮度上限也跟燈板同一組（bp_led_bri）。
#ifdef STRIP
static Color bp_sfb[BP_STRIP_N];
static float bp_sbright = -1.0f;            // 燈條亮度 0–1；負的＝還沒設定，用預設值（見 bp_strip_bright）
struct BPStrip {
  // 第幾顆（0 是接板子的那一頭）；接受小數、自動取整，超出燈條的忽略
  void dot(float fi, Color c) const {
    int i = (int)roundf(fi);
    if (i < 0 || i >= BP_STRIP_N) return;
    bp_sfb[i] = c;
  }
  void fill(Color c) const { for (int i = 0; i < BP_STRIP_N; i++) bp_sfb[i] = c; }       // 整條同一個顏色
  void clear() const { fill(BLACK); }                                                    // 整條熄滅
  void fade(float k) const { for (int i = 0; i < BP_STRIP_N; i++) bp_sfb[i] = dim(bp_sfb[i], k); }   // 整條變暗成 k 倍（殘影用）
  void brightness(float k) const { bp_sbright = k < 0.0f ? 0.0f : (k > 1.0f ? 1.0f : k); }
};
static BPStrip strip;
#endif

// ===================== 聲音：雙目標共用分析器 =====================
// 麥克風（INMP441）輸出的是「時域波形」——每秒上萬筆振幅，不是頻段。
// FFT 與頻段運算在這裡做，板子與瀏覽器跑同一份數學，數值才會一致。
// 平台差異只在原始取樣來源：板子 ← I²S；瀏覽器 ← Web Audio。
#define BP_FFT_N 1024        // FFT 點數，兩端相同
// 頻段數跟著燈板：8×8 是 8 段、16×16 是 16 段（頻譜一欄一段）。學員用 BANDS。
#if BP_W == 16
#define BP_BANDS 16
#else
#define BP_BANDS 8
#endif
static const int BANDS = BP_BANDS;   // 學員用：有幾個頻段，audio.band(0)～audio.band(BANDS - 1)

// 頻段以 Hz 定義（不是 bin 編號）——兩端取樣率不同時仍指向同一段頻率。
// 60–7500 Hz 對數等分，跟電子音樂節裝置同一套切法（2026-10-18）：16 段每段約半個八度，8 段是 16 段兩兩合併。
// 舊的 8 段是 60/130/260/500/950/1800/3200/5200/7500：高音兩段太窄，音樂在那裡能量少，常常比較矮。
// ⚠️ 上限須低於板子的 Nyquist（16kHz 取樣 → 8kHz），否則最高段在兩端涵蓋範圍不同。
static const float BP_BAND_HZ[BP_BANDS + 1] = {
#if BP_BANDS == 16
  60, 81, 110, 148, 200, 271, 366, 495, 669, 905, 1223, 1654, 2236, 3023, 4087, 5526, 7500
#else
  60, 110, 200, 366, 669, 1223, 2236, 4087, 7500
#endif
};

// 顯示刻度：人耳對音量是對數感受，而自然聲音的能量隨頻率遞減（約每八度 -3dB）。
// 用線性刻度直接畫，低音會吃掉整個畫面、高音永遠貼底——實測就是只有最下面一兩行會亮。
#define BP_DB_RANGE 50.0f    // 動態範圍：低於峰值這麼多 dB 即視為 0
// 頻譜傾斜補償：每往上一段補這麼多 dB。8 段實聽定 7；16 段每段跨度減半 → 3.5（總補償量一樣，同音樂節裝置）
#define BP_TILT_DB  (BP_BANDS == 16 ? 3.5f : 7.0f)
// 雜訊閘（整體音量 rms，0–1）：低於此值視為「沒有聲音」，畫面整個熄掉。
// 沒有它的話，安靜房間的環境噪音會被自動增益放大成滿版。
// 用 rms 判斷而不是用單一頻段：純音把能量集中在一個 bin，寬頻噪音卻分散到
// 幾百個 bin，兩者的「每 bin 振幅」差好幾個數量級，無法共用同一個門檻。
// 滿版參考音量（rms）：比這小聲的聲音，頻譜與音量依比例變矮，不再被自動增益撐滿；旋鈕除在這個值上。
// 沒有它的話，過了雜訊閘的聲音都會被自動增益撐滿，旋鈕轉起來只像一個開關（2026-10-14 實機回報）。
#ifdef __EMSCRIPTEN__
#define BP_GATE        0.01f   // 預覽：筆電麥克風經 Web Audio 的刻度
#define BP_FULL_SCALE  0.0f    // 預覽沒有旋鈕：只用自動增益（照舊）
#else
// 板子：INMP441 靈敏度 −26 dBFS @ 94 dB SPL → 94 dB 的聲音 rms 才約 0.05，一般音樂 70–80 dB SPL 只有 0.003–0.01，
// 用 0.01 會整段被閘門關掉（音樂節原型實測改 0.002，仍遠高於 INMP441 底噪約 0.00004）
#define BP_GATE        0.002f
#define BP_FULL_SCALE  0.02f   // 旋鈕在中間時，約 86 dB 的聲音才會滿版（一般音樂約半高，往上轉才滿）
#endif

// 兩者做成變數而非純常數：預覽端可即時調整（對著真實音樂調手感），
// 板子端維持上面的預設值。調定後把預設值改掉即可。
static float bp_db_range = BP_DB_RANGE;
static float bp_tilt_db  = BP_TILT_DB;
static float bp_gate     = BP_GATE;
static float bp_fs       = BP_FULL_SCALE;
inline void bp_audio_tune(float dbRange, float tiltDb, float gate) {
  if (dbRange > 1.0f) bp_db_range = dbRange;
  bp_tilt_db = tiltDb;
  if (gate >= 0.0f) bp_gate = gate;
}

// 靈敏度倍率：學員程式用 audio.sensitivity(k) 設定（k 0–1，例如 audio.sensitivity(knob.value()) 讓旋鈕調），
// 照音樂節原型對數映射成 1/16–16，k＝0.5 是 1.0；沒設定就是 1.0。
// 除在雜訊閘、滿版參考音量與節拍判定的固定差距上：調大＝小聲也有反應、比較小聲就滿版；調到 0＝等於關閉。
#define BP_SENS_MIN 0.0625f   // k＝0：雜訊閘 0.16、節拍差距 1.9 → 等於關閉
#define BP_SENS_MAX 16.0f     // k＝1（最靈敏）：雜訊閘 0.000625、節拍差距 0.0075
static float bp_sens = 1.0f;
inline void bp_set_sensitivity(float k) { bp_sens = k < 0.05f ? 0.05f : k; }
inline void bp_sensitivity_01(float k) {
  k = k < 0.0f ? 0.0f : (k > 1.0f ? 1.0f : k);
  bp_set_sensitivity(BP_SENS_MIN * powf(BP_SENS_MAX / BP_SENS_MIN, k));
}

// 可在 setup()／loop() 外面寫一行調整聲音處理（進階用，AGENTS.md 不提；靈敏度用 audio.sensitivity()）。
// 省略不寫就用上面的預設值。
//   AUDIO_TUNE(高頻補償, 動態範圍, 雜訊閘);
//   高頻補償 每往上一段補幾 dB（大＝高音更明顯）
//   動態範圍 低於峰值幾 dB 視為 0（大＝小聲的頻段也看得見）
//   雜訊閘   整體音量低於此值視為無聲（大＝要更大聲才有反應）
#define AUDIO_TUNE(tilt, range, gate)   static const bool bp_audio_tuned =      (bp_audio_tune((float)(range), (float)(tilt), (float)(gate)), true)

static float bp_ring[BP_FFT_N];      // 環形緩衝：最新的原始取樣
static int   bp_ring_w = 0;
static float bp_rate = 48000.0f;     // 取樣率（板子與瀏覽器不同）
static float bp_re[BP_FFT_N], bp_im[BP_FFT_N];
static float bp_bands[BP_BANDS];
static float bp_band_peak = 0.0f;   // 全域頻段峰值（單一增益，見 analyze）
static float bp_level = 0.0f;
static float bp_agc_peak = 0.01f;    // 自動增益：慢速衰減的峰值
static float bp_level_avg = 0.0f;
static bool  bp_beat = false;
static int   bp_beat_hold = 0;
static bool  bp_audio_on = false;
static int   bp_audio_idle = 0;     // 連續幾格畫面沒收到新取樣（見 analyze）
static uint32_t bp_audio_frame = 0;  // 第幾格畫面（analyze 每格加一）：audio.pitch() 靠它一格只算一次

inline void bp_audio_push(float s) {
  bp_ring[bp_ring_w] = s;
  bp_ring_w = (bp_ring_w + 1) & (BP_FFT_N - 1);
  bp_audio_on = true;
  bp_audio_idle = 0;
}

inline void bp_audio_rate(float r) { if (r > 0) bp_rate = r; }

// 原地 radix-2 複數 FFT（實數輸入，虛部為 0）
static void bp_fft() {
  const int n = BP_FFT_N;
  for (int i = 1, j = 0; i < n; i++) {
    int bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      float t;
      t = bp_re[i]; bp_re[i] = bp_re[j]; bp_re[j] = t;
      t = bp_im[i]; bp_im[i] = bp_im[j]; bp_im[j] = t;
    }
  }
  for (int len = 2; len <= n; len <<= 1) {
    float ang = -6.28318530718f / (float)len;
    float wr = cosf(ang), wi = sinf(ang);
    for (int i = 0; i < n; i += len) {
      float cr = 1.0f, ci = 0.0f;
      for (int k = 0; k < len / 2; k++) {
        int a = i + k, b = i + k + len / 2;
        float vr = bp_re[b] * cr - bp_im[b] * ci;
        float vi = bp_re[b] * ci + bp_im[b] * cr;
        float ur = bp_re[a], ui = bp_im[a];
        bp_re[a] = ur + vr; bp_im[a] = ui + vi;
        bp_re[b] = ur - vr; bp_im[b] = ui - vi;
        float ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

// 每格畫面呼叫一次：去直流 → Hann 視窗 → FFT → 頻段能量 → 自動增益
inline void bp_audio_analyze() {
  bp_audio_frame++;
  if (!bp_audio_on) return;
  // 超過半秒沒有新取樣（網頁上關掉麥克風或測試音）就當作沒有音源：ready() 變回 false、數值歸零。
  // 否則環形緩衝裡的舊聲音會每格被重算一次，頻譜停在最後一格，範例也回不到示意模式。
  if (++bp_audio_idle > BP_FPS / 2) {
    bp_audio_on = false;
    bp_level = 0.0f;
    bp_beat = false;
    for (int b = 0; b < BP_BANDS; b++) bp_bands[b] = 0.0f;
    for (int i = 0; i < BP_FFT_N; i++) bp_ring[i] = 0.0f;
    return;
  }

  float mean = 0.0f;
  for (int i = 0; i < BP_FFT_N; i++) mean += bp_ring[i];
  mean /= (float)BP_FFT_N;

  float sumsq = 0.0f;
  for (int i = 0; i < BP_FFT_N; i++) {
    int idx = (bp_ring_w + i) & (BP_FFT_N - 1);   // 由舊到新排好
    float v = bp_ring[idx] - mean;                // 去直流偏移
    sumsq += v * v;
    float w = 0.5f * (1.0f - cosf(6.28318530718f * (float)i / (float)(BP_FFT_N - 1)));
    bp_re[i] = v * w;
    bp_im[i] = 0.0f;
  }
  float rms = sqrtf(sumsq / (float)BP_FFT_N);

  // 音量：自動增益讓安靜與吵雜環境都能用（峰值立刻跟上、慢慢衰減）
  if (rms > bp_agc_peak) bp_agc_peak = rms;
  else bp_agc_peak += (rms - bp_agc_peak) * 0.003f;
  const float g0 = bp_gate / bp_sens;                       // 實際的雜訊閘：靈敏度倍率越大門檻越低
  const float fs = bp_fs / bp_sens;                         // 實際的滿版參考音量（0＝只用自動增益）
  float den = bp_agc_peak < g0 ? g0 : bp_agc_peak;          // 下限＝雜訊閘
  if (den < fs) den = fs;                                   // 比滿版參考音量小聲時不再撐滿
  // 閘門增益：低於門檻全關，門檻到兩倍之間平滑淡入（避免邊界閃爍）
  float gate = 1.0f;
  if (rms < g0) gate = 0.0f;
  else if (rms < g0 * 2.0f) gate = (rms - g0) / g0;
  bp_level = bp_clampf(rms / den, 0.0f, 1.0f) * gate;

  // 節拍：超過慢速平均一定幅度即觸發，並設不應期避免連發；固定差距同樣除以靈敏度倍率
  bp_beat = false;
  if (bp_beat_hold > 0) bp_beat_hold--;
  else if (bp_level > bp_level_avg * 1.4f + 0.12f / bp_sens) { bp_beat = true; bp_beat_hold = 8; }
  bp_level_avg += (bp_level - bp_level_avg) * 0.04f;

  bp_fft();
  float binHz = bp_rate / (float)BP_FFT_N;
  float raw[BP_BANDS];
  float mx = 0.0f;
  for (int b = 0; b < BP_BANDS; b++) {
    int lo = (int)(BP_BAND_HZ[b] / binHz + 0.5f);
    int hi = (int)(BP_BAND_HZ[b + 1] / binHz + 0.5f);
    if (lo < 1) lo = 1;                       // bin 0 是直流，跳過
    if (hi > BP_FFT_N / 2) hi = BP_FFT_N / 2;
    if (hi <= lo) hi = lo + 1;
    // 取段內最大值而非平均：頻段是對數分佈，高頻段涵蓋的 bin 數多很多，
    // 取平均會把窄頻訊號稀釋——實測同振幅純音在 100Hz 讀 1.00、7kHz 只剩 0.07。
    float e = 0.0f;
    for (int k = lo; k < hi; k++) {
      float mag = sqrtf(bp_re[k] * bp_re[k] + bp_im[k] * bp_im[k]);
      if (mag > e) e = mag;
    }
    raw[b] = e;
    if (e > mx) mx = e;
  }
  // 單一全域增益，不是每段各自算——每段各自 AGC 會把安靜的頻段也拉到滿格，
  // 頻譜就失去「哪一段比較大聲」的意義。
  // 閘門關閉時凍結峰值追蹤：否則它會衰減到底噪水準，
  // 下次有聲音的瞬間會被過度放大。
  if (gate > 0.0f) {
    if (mx > bp_band_peak) bp_band_peak = mx;
    else bp_band_peak += (mx - bp_band_peak) * 0.01f;
  }
  float d = bp_band_peak < 1e-6f ? 1e-6f : bp_band_peak;
  // 自動增益的上限：最近的音量（agc 峰值）還不到滿版參考音量時，整個頻譜的高度依比例變矮。
  // 直接乘在最後的 0–1 高度上：寬頻聲音的高頻段有傾斜補償，dB 上常常超出滿格好幾十 dB，在 dB 上調整看不出差別。
  // 開根號讓變化平緩：音量每小一半，頻譜約矮三成。
  float fsGain = 1.0f;
  if (fs > 0.0f && bp_agc_peak < fs) fsGain = sqrtf(bp_agc_peak / fs);
  for (int b = 0; b < BP_BANDS; b++) {
    // 相對峰值換算成 dB，再加上隨頻率遞增的傾斜補償，最後映射到 0–1，
    // 最後乘上閘門增益（沒聲音時整面熄掉）與自動增益上限。
    float db = 20.0f * log10f(raw[b] / d + 1e-9f) + bp_tilt_db * (float)b;
    bp_bands[b] = bp_clampf((db + bp_db_range) / bp_db_range, 0.0f, 1.0f) * gate * fsGain;
  }
}

// ── 音高（audio.pitch()）────────────────────────────────────────────
// 回傳現在聽到的音高（基頻，Hz）；太小聲、沒有聲音或聽不出音高（雜音、氣音、拍手）回傳 0。範圍約 70–2000 Hz（人聲、口哨、直笛）；2000–4000 Hz 的音會量成低八度（音名一樣），再高就不準。
// 頻譜（audio.band()）一段約半個八度，分不出差一個音；跟著唱的音高動的作品要靠這個（2026-11-25，每週作品「音高闖關」）。
// 做法是 McLeod Pitch Method：聲音跟「往後挪 τ 筆的自己」比，挪的剛好是一個週期時最像。
//   1. 取最新的 512 筆（16 kHz＝32 毫秒）、去直流，後面補零到 1024
//   2. 自相關 r(τ) 用 FFT 算（FFT → 每個頻率的能量 → 再 FFT 一次），比一筆一筆乘快很多：
//      直接算要十幾萬次乘加（板子上約 5 毫秒，16×16 燈板一格就送不完），這樣只多兩次 1024 點的 FFT
//   3. 正規化：n(τ) = 2·r(τ) ÷ m(τ)，m(τ) 是兩段重疊部分的能量和；一模一樣是 1、完全不像是 0、反相是 −1
//   4. 跳過 τ＝0 附近那一段，之後每一段正的找最高點；取「第一個」夠高（最高的那個的 0.9 倍以上）的當週期。
//      取第一個而不是最高的：週期的 2 倍、3 倍也一樣像，直接取最高的常會低八度
//   5. 那個最高點不到 BP_PITCH_CLARITY 就當成沒有音高；拋物線內插出小數的 τ，頻率＝取樣率 ÷ τ
// 只在程式呼叫 audio.pitch() 時才算、一格只算一次；沒用到的程式不花這個時間。借用 bp_re／bp_im 當暫存（那一格的頻段已經算完）。
// 兩端的取樣率都是 16 kHz（板子的 I²S、工具頁重新取樣後）；取樣率更高時緩衝裝的時間變短，量得到的最低音會變高。
#define BP_PITCH_MIN_HZ   70.0f
#define BP_PITCH_MAX_HZ   2000.0f     // 16 kHz 下一個週期只剩 8 筆；再高內插就不準了
#define BP_PITCH_CLARITY  0.6f       // 最像的程度（0–1）不到這個就當成沒有音高：乾淨的單音約 0.9 以上，雜音 0.3 上下
static float    bp_pitch_hz = 0.0f;
static uint32_t bp_pitch_frame = 0xFFFFFFFFu;   // 哪一格算過了

static float bp_pitch_compute() {
  if (!bp_audio_on || bp_level <= 0.0f) return 0.0f;           // 沒有音源，或比雜訊閘小聲（跟 audio.level() 同一個門檻）
  const int N = BP_FFT_N, W = BP_FFT_N / 2, mask = BP_FFT_N - 1;
  int tmin = (int)(bp_rate / BP_PITCH_MAX_HZ), tmax = (int)(bp_rate / BP_PITCH_MIN_HZ + 0.5f);
  if (tmax > W / 2) tmax = W / 2;                               // 至少要有半個視窗重疊，再長的週期量不準
  if (tmin < 2) tmin = 2;
  if (tmax <= tmin + 2) return 0.0f;
  const int start = bp_ring_w - W;                              // 最新 W 筆裡最舊的那一筆（由舊到新）
  float mean = 0.0f;
  for (int i = 0; i < W; i++) mean += bp_ring[(start + i) & mask];
  mean /= (float)W;
  float energy = 0.0f;
  for (int i = 0; i < W; i++) {
    float v = bp_ring[(start + i) & mask] - mean;
    bp_re[i] = v; bp_im[i] = 0.0f;
    energy += v * v;
  }
  for (int i = W; i < N; i++) { bp_re[i] = 0.0f; bp_im[i] = 0.0f; }
  if (energy <= 1e-12f) return 0.0f;
  bp_fft();
  for (int i = 0; i < N; i++) { bp_re[i] = bp_re[i] * bp_re[i] + bp_im[i] * bp_im[i]; bp_im[i] = 0.0f; }
  bp_fft();                                                     // bp_re[τ] ÷ N＝自相關 r(τ)（補了零，不會繞回來）
  // n(τ) 存進 bp_im[τ]（τ＝0…tmax+1）；m(τ) 從 m(0)＝2·能量 往下扣掉兩頭各一筆
  float m = 2.0f * energy;
  bp_im[0] = 1.0f;
  for (int t = 1; t <= tmax + 1; t++) {
    float a = bp_ring[(start + t - 1) & mask] - mean, b = bp_ring[(start + W - t) & mask] - mean;
    m -= a * a + b * b;
    bp_im[t] = m > 1e-12f ? 2.0f * (bp_re[t] / (float)N) / m : 0.0f;
  }
  // 每一段正的找最高點（要真的是個峰：比左右都高）
  int t = 1;
  while (t <= tmax && bp_im[t] > 0.0f) t++;                     // τ＝0 附近那一段不算
  int peaks[24], np = 0;
  float best = 0.0f;
  while (t <= tmax && np < 24) {
    while (t <= tmax && bp_im[t] <= 0.0f) t++;
    int top = -1;
    for (; t <= tmax && bp_im[t] > 0.0f; t++)
      if (bp_im[t] >= bp_im[t - 1] && bp_im[t] >= bp_im[t + 1] && (top < 0 || bp_im[t] > bp_im[top])) top = t;
    if (top >= tmin) { peaks[np++] = top; if (bp_im[top] > best) best = bp_im[top]; }
  }
  for (int i = 0; i < np; i++) {
    const int k = peaks[i];
    if (bp_im[k] < best * 0.9f) continue;
    const float a = bp_im[k - 1], b = bp_im[k], c = bp_im[k + 1], den = a - 2.0f * b + c;
    const float d = den < -1e-9f ? 0.5f * (a - c) / den : 0.0f;     // 拋物線內插：真正的最高點在 k＋d
    if (b - 0.25f * (a - c) * d < BP_PITCH_CLARITY) return 0.0f;
    const float hz = bp_rate / ((float)k + d);
    return hz > BP_PITCH_MAX_HZ * 1.05f ? 0.0f : hz;
  }
  return 0.0f;
}

// 學員用的 API
// 預覽：同一格裡聲音與傾斜不會變，「用迴圈等它們變」（while (!audio.beat())）會讓整個頁面卡死；
// 讀的次數多到不合理時中止這一格（bp_sense_read 定義在下面的預覽版底層）。板子上不計數。
#ifdef __EMSCRIPTEN__
inline void bp_sense_read();
#define BP_SENSE_READ() bp_sense_read()
#else
#define BP_SENSE_READ() ((void)0)
#endif

struct BPAudio {
  float level() const { BP_SENSE_READ(); return bp_level; }                 // 音量 0–1
  float band(int i) const { BP_SENSE_READ(); return (i < 0 || i >= BP_BANDS) ? 0.0f : bp_bands[i]; }  // 頻段能量 0–1
  bool  beat()  const { BP_SENSE_READ(); return bp_beat; }                  // 這格畫面有無節拍
  float pitch() const {                                                     // 現在聽到的音高（Hz）；聽不出來是 0
    BP_SENSE_READ();
    if (bp_pitch_frame != bp_audio_frame) { bp_pitch_frame = bp_audio_frame; bp_pitch_hz = bp_pitch_compute(); }
    return bp_pitch_hz;
  }
  bool  ready() const { BP_SENSE_READ(); return bp_audio_on; }              // 麥克風有沒有在供料（停止半秒後變回 false）
  void  sensitivity(float k) const { bp_sensitivity_01(k); }                // 靈敏度 0–1（0.5＝一般），例如 audio.sensitivity(knob.value())
};
static BPAudio audio;

// ===================== 傾斜：tilt =====================
// 板子上的 IMU（QMI8658C）量重力方向，換算成「往畫面右邊」與「往畫面下面」兩個分量（單位 g）：
// 燈板正立時 tilt.y() 約 1、tilt.x() 約 0；右邊往下倒，x 變正。
// 沒有 IMU（預覽、或板子上沒接）時給左右搖擺的模擬值，畫面照樣會動；tilt.ready() 才代表真的有 IMU。
static float bp_tilt_x = 0.0f, bp_tilt_y = 1.0f;
static bool  bp_tilt_ok = false;       // 板子：IMU 有回應、設定好、已經出數值
static bool  bp_tilt_manual = false;   // 預覽：JS 指定的值（測試用，之後也可做滑鼠模擬傾斜）

inline void bp_tilt_simulate(float t) {
  float sway = 0.45f * sinf(6.2831853f * t / 2.8f);   // 左右各約 26°，2.8 秒一個來回
  bp_tilt_x = sinf(sway);
  bp_tilt_y = cosf(sway);
}

// 學員用的 API
struct BPTilt {
  float x() const { BP_SENSE_READ(); return bp_tilt_x; }                         // 往畫面右邊的重力（g）
  float y() const { BP_SENSE_READ(); return bp_tilt_y; }                         // 往畫面下面的重力（g），正立時約 1
  bool  ready() const { BP_SENSE_READ(); return bp_tilt_ok || bp_tilt_manual; }  // 有沒有真的在量（沒有就是模擬值）
};
static BPTilt tilt;

// ===================== 旋鈕、按鈕、亮度 =====================
// 板子上一顆旋鈕（GPIO1）、四顆按鈕（1、2 在板子上緣，3、4 在下緣）。用來做什麼由學員程式決定，函式庫不會自己拿來做事：
//   旋鈕調亮度 brightness(knob.value())、調麥克風靈敏度 audio.sensitivity(knob.value())；
//   按鈕 1 換模式 if (button1.clicked()) mode++;、按鈕 2 換顏色 if (button2.clicked()) colorMode++;
//   （範例的慣例：旋鈕調快慢或強弱、按鈕 1 換內容、按鈕 2 換顏色；不做暫停——畫面停住會被以為壞掉）
// 預覽沒有硬體：工具頁預覽下方的旋鈕滑桿與四顆按鈕經 bp_input_set（wrapper 匯出）傳進來。
//
// 按鈕與蜂鳴器的腳位（巴比特燈板 PCB 的固定接線，照 PCB 專案的接線檢查表 tools/check_netlist.py）。
// 寫在兩端都看得到的地方：測試經 bp_board_pin（wrapper.cpp）核對這幾個數字沒有被改掉。
//   按鈕 1、2＝GPIO8、9（第一版就有）；按鈕 3、4＝GPIO44（RX）、GPIO4，蜂鳴器＝GPIO10，第三版（2026-11）才有。
//   第一、二版的板子這三支腳是空的排針與 C 接口：讀按鈕 3、4 永遠是「沒按」，叫蜂鳴器響也不會有聲音，其餘照常。
#ifndef BP_BTN1_PIN
#define BP_BTN1_PIN    8
#endif
#ifndef BP_BTN2_PIN
#define BP_BTN2_PIN    9
#endif
#ifndef BP_BTN3_PIN
#define BP_BTN3_PIN    44
#endif
#ifndef BP_BTN4_PIN
#define BP_BTN4_PIN    4
#endif
#ifndef BP_BUZZER_PIN
#define BP_BUZZER_PIN  10
#endif
// 按鈕 4 的腳（GPIO4）在第一、二版的板子是燈板的 C 接口：程式選了 PORT C 就不讀按鈕 4（那支腳正在送燈板的資料），
// 一律當成沒按。預覽照樣這樣做，兩端才一致
#define BP_BTN4_ON (BP_PIN != BP_BTN4_PIN)
static float bp_knob_val = 0.5f;                               // 旋鈕位置 0–1，順時針變大；沒讀到旋鈕時停在中間
static bool  bp_btn_down[4]  = {false, false, false, false};   // 現在有沒有按著
static bool  bp_btn_click[4] = {false, false, false, false};   // 這一格剛按下（按一次只有一格是 true）

// 每格畫面更新一次按鈕（板子在 show() 之後、預覽在每格 loop() 之前）：從放開變成按下＝這一格「按了一下」
inline void bp_buttons_update(const bool d[4]) {
  for (int i = 0; i < 4; i++) { bp_btn_click[i] = d[i] && !bp_btn_down[i]; bp_btn_down[i] = d[i]; }
}

// 學員用的 API
struct BPKnob {
  float value() const { BP_SENSE_READ(); return bp_knob_val; }       // 旋鈕位置 0–1（順時針變大）
};
static BPKnob knob;

struct BPButton {
  int i;
  bool pressed() const { BP_SENSE_READ(); return bp_btn_down[i]; }   // 現在有沒有按著
  bool clicked() const { BP_SENSE_READ(); return bp_btn_click[i]; }  // 這一格剛按下（按一次只算一次）
};
static BPButton button1 = {0}, button2 = {1}, button3 = {2}, button4 = {3};

// ===================== 蜂鳴器：buzzer =====================
// 第三版的板子（2026-11）有一顆無源蜂鳴器（HC9042，GPIO10 經 100Ω）：給它方波才會響，頻率就是音高。
//   buzzer.tone(頻率)       一直響，直到 buzzer.off() 或下一次 tone()／beep()
//   buzzer.beep(頻率, 秒)   響這麼久就自己停，不會卡住程式（動畫照常跑）；頻率給 0＝休息這麼久（譜裡的休止符）
//   buzzer.off()            停
//   buzzer.volume(0–1)      音量（音高不變；沒設定是 BP_BUZZ_VOLUME，不是最大聲）
//   buzzer.playing()        現在是不是還在響（或還在休息）：響完才接下一個音，用它判斷
//   buzzer.ready()          板子上有沒有蜂鳴器（第一、二版的板子沒有；預覽一律當成有，由工具頁用喇叭發聲）
// 跟動畫一樣不能用迴圈等它響完（while (buzzer.playing()) 預覽會停住）：計時每格畫面才更新一次。
// 這顆蜂鳴器在 2000–3000 Hz 最大聲（2026-10-29 蠟燭電路板實測 2750 Hz 附近特別響），1000 Hz 以下很小聲。
// 頻率 40–20000 Hz：板子用 LEDC（40 MHz 石英、10 位元）產生方波，除頻器最多除到約 39 Hz，再低硬體設不出來
// （設不出來時核心只印一行錯誤、繼續響上一個頻率），所以兩端都在 40 Hz 截住。
#define BP_BUZZ_MIN_HZ 40.0f
#define BP_BUZZ_MAX_HZ 20000.0f
#define BP_BEEP_WARN_S 10.0f              // beep() 的秒數超過這個值：很可能把毫秒當成秒（200＝響 200 秒），預覽提醒
// beep() 的長度以畫面的格數為準、四捨五入到最近的一格，兩端格數才一樣：預覽的時間剛好是 1/60 秒的整數倍；
// 板子一格是 16 毫秒（1000 ÷ 60 取整數），0.1 秒不提早半格的話要到第 7 格才停（預覽是 6 格）
#ifdef __EMSCRIPTEN__
#define BP_BUZZ_ROUND_MS 0
#else
#define BP_BUZZ_ROUND_MS (1000 / BP_FPS / 2)
#endif
static float    bp_buzz_hz = 0.0f;        // 現在的頻率（0＝沒出聲）
static bool     bp_buzz_timed = false;    // beep() 正在計時（含休息）
static uint32_t bp_buzz_end_ms = 0;       // 計時到什麼時候（毫秒）
static bool     bp_buzz_ok = false;       // 有沒有蜂鳴器：板子在 begin() 偵測，預覽一律 true
static bool     bp_buzz_long = false;     // beep() 給過超過 BP_BEEP_WARN_S 的秒數（預覽的提醒用，見 wrapper.cpp）
static inline uint32_t bp_clock_ms();     // 現在的時間（毫秒）：兩端各自提供（不算進「一格裡讀太多次時間」）
static inline void bp_buzz_out(float hz); // 兩端各自提供：板子真的出聲，預覽只記下來給工具頁
static inline void bp_buzz_vol_out();     // 兩端各自提供：正在響的時候音量變了（板子只換佔空比，不重設頻率）

// 音量（2026-12-01）：buzzer.volume(0–1)。蜂鳴器吃的是方波，音量改的是「一個週期裡高電位佔多久」（佔空比），不用改電路：
// 一半（512/1024）最大聲，越窄越小聲，音高不變、音色會尖一點。佔空比＝一半 × 音量的三次方——耳朵聽大小聲是照比例的，
// 三次方讓 0–1 聽起來比較平均（照方波的基頻算：0.5 約比最大聲小 14 dB、0.3 約小 27 dB；實際聽感還要看這顆蜂鳴器的共振）。
// 預設不是最大聲：教室裡十幾塊一起響、在家測試都太吵（巴特 2026-11-30）。
#define BP_BUZZ_VOLUME 0.5f               // 預設音量（0–1）。實機聽（巴特 2026-12-03）：0.2 以下幾乎聽不到；細節見 README「蜂鳴器」
static float bp_buzz_vol = BP_BUZZ_VOLUME;
// 音量 → 10 位元的佔空比（0–512）。不是 0 的音量至少給 1 格：只有 volume(0) 才完全沒聲音
inline uint32_t bp_buzz_duty_of(float v) {
  if (!(v > 0.0f)) return 0;
  if (v >= 1.0f) return 512;
  const uint32_t d = (uint32_t)(512.0f * v * v * v + 0.5f);
  return d < 1 ? 1 : d;
}
// 這個音量的方波基頻有多大（最大聲＝1）：預覽用它算喇叭要多大聲（wrapper.cpp 的 bp_buzzer_level）
inline float bp_buzz_amp_of(float v) { return sinf(3.14159265f * (float)bp_buzz_duty_of(v) / 1024.0f); }

// sec 小於 0＝不計時（tone()、off()）
inline void bp_buzz_set(float hz, float sec) {
  if (!(hz >= 1.0f)) hz = 0.0f;                                 // 0、負的、不是數字：不出聲
  else hz = bp_clampf(hz, BP_BUZZ_MIN_HZ, BP_BUZZ_MAX_HZ);
  bp_buzz_timed = sec >= 0.0f;
  if (bp_buzz_timed) bp_buzz_end_ms = bp_clock_ms() + (uint32_t)(bp_clampf(sec, 0.0f, 3600.0f) * 1000.0f + 0.5f);
  if (hz != bp_buzz_hz) { bp_buzz_hz = hz; bp_buzz_out(hz); }
}
// 每格畫面一次：beep() 的時間到了就停
inline void bp_buzzer_poll() {
  if (!bp_buzz_timed || (int32_t)(bp_clock_ms() + BP_BUZZ_ROUND_MS - bp_buzz_end_ms) < 0) return;
  bp_buzz_timed = false;
  if (bp_buzz_hz != 0.0f) { bp_buzz_hz = 0.0f; bp_buzz_out(0.0f); }
}

// Arduino 內建的 tone()／noTone() 不能用，兩端都在編譯時擋下。板子上那是核心另一套做法（另一個工作、自己的佇列、
// 自己把腳位接上 LEDC），跟 buzzer 各管各的：混著用會停不下來或叫不響，每一格都呼叫還會把佇列塞滿、動畫卡住；
// 腳位寫成別支（AI 不知道蜂鳴器在哪一支）會把那支腳原本的功能（麥克風、燈板、按鈕）搶走。這些事預覽都看不出來。
// 做法：把 tone、noTone 這兩個名字改掉（#define），這一行以後程式裡寫的 tone 都是函式庫自己的名字——
//   buzzer.tone(頻率) 是下面 BPBuzzer 的成員，照常使用；單獨呼叫的 tone(…)／noTone(…) 落到這兩個樣板，編譯失敗並說明怎麼改；
//   自己的區域變數、參數叫 tone 不受影響。編譯站在編譯前也會先擋一次（sketch_prep.js，訊息有行號）。
// 真的要用核心的 tone()（例如自己另外接的蜂鳴器）：在 #include "BatoPixel.h" 後面寫 #undef tone、#undef noTone。
#undef tone
#undef noTone
#define tone   bp_tone_
#define noTone bp_no_tone_
template <typename... A> inline void tone(A...) {
  static_assert(sizeof...(A) > 99, "蜂鳴器不用 tone()：請改用 buzzer.beep(頻率, 秒)（響一下自己停）或 buzzer.tone(頻率)、buzzer.off()，不用寫腳位，蜂鳴器的 pinMode() 也刪掉（見 AGENTS.md）");
}
template <typename... A> inline void noTone(A...) {
  static_assert(sizeof...(A) > 99, "蜂鳴器不用 noTone()：請改用 buzzer.off()；要響用 buzzer.beep(頻率, 秒) 或 buzzer.tone(頻率)，不用寫腳位（見 AGENTS.md）");
}

// 學員用的 API
struct BPBuzzer {
  void tone(float hz) const { bp_buzz_set(hz, -1.0f); }                            // 一直響
  // 響 sec 秒就停（hz 給 0＝休息）。秒數是負的、不是數字：當成 0（寫成 sec < 0 ? 0 : sec 的話，不是數字會變成一直響）
  void beep(float hz, float sec) const {
    if (sec > BP_BEEP_WARN_S) bp_buzz_long = true;
    bp_buzz_set(hz, sec > 0.0f ? sec : 0.0f);
  }
  void off() const { bp_buzz_set(0.0f, -1.0f); }                                   // 停（beep() 還沒響完的也停）
  // 音量 0–1（沒設定過是 BP_BUZZ_VOLUME）：之後響的、正在響的都照這個音量，音高不變；0＝沒聲音（playing() 照舊）。
  // 超出範圍的壓回 0–1，不是數字的不理
  void volume(float v) const {
    if (v != v) return;
    v = bp_clampf(v, 0.0f, 1.0f);
    if (v == bp_buzz_vol) return;
    bp_buzz_vol = v;
    if (bp_buzz_hz > 0.0f) bp_buzz_vol_out();
  }
  bool playing() const { BP_SENSE_READ(); return bp_buzz_hz > 0.0f || bp_buzz_timed; }   // 還在響（或休息中）
  bool ready() const { return bp_buzz_ok; }                                         // 板子上有沒有蜂鳴器
};
static BPBuzzer buzzer;

// 音名＝頻率（Hz），名稱與數值跟 Arduino 的 pitches.h 一樣（AI 寫旋律時習慣用這組名稱）：NOTE_C4 是中央 C，
// 升記號寫 S（NOTE_CS4＝升 C）。例：buzzer.beep(NOTE_E6, 0.2);
#define NOTE_B0  31
#define NOTE_C1  33
#define NOTE_CS1 35
#define NOTE_D1  37
#define NOTE_DS1 39
#define NOTE_E1  41
#define NOTE_F1  44
#define NOTE_FS1 46
#define NOTE_G1  49
#define NOTE_GS1 52
#define NOTE_A1  55
#define NOTE_AS1 58
#define NOTE_B1  62
#define NOTE_C2  65
#define NOTE_CS2 69
#define NOTE_D2  73
#define NOTE_DS2 78
#define NOTE_E2  82
#define NOTE_F2  87
#define NOTE_FS2 93
#define NOTE_G2  98
#define NOTE_GS2 104
#define NOTE_A2  110
#define NOTE_AS2 117
#define NOTE_B2  123
#define NOTE_C3  131
#define NOTE_CS3 139
#define NOTE_D3  147
#define NOTE_DS3 156
#define NOTE_E3  165
#define NOTE_F3  175
#define NOTE_FS3 185
#define NOTE_G3  196
#define NOTE_GS3 208
#define NOTE_A3  220
#define NOTE_AS3 233
#define NOTE_B3  247
#define NOTE_C4  262
#define NOTE_CS4 277
#define NOTE_D4  294
#define NOTE_DS4 311
#define NOTE_E4  330
#define NOTE_F4  349
#define NOTE_FS4 370
#define NOTE_G4  392
#define NOTE_GS4 415
#define NOTE_A4  440
#define NOTE_AS4 466
#define NOTE_B4  494
#define NOTE_C5  523
#define NOTE_CS5 554
#define NOTE_D5  587
#define NOTE_DS5 622
#define NOTE_E5  659
#define NOTE_F5  698
#define NOTE_FS5 740
#define NOTE_G5  784
#define NOTE_GS5 831
#define NOTE_A5  880
#define NOTE_AS5 932
#define NOTE_B5  988
#define NOTE_C6  1047
#define NOTE_CS6 1109
#define NOTE_D6  1175
#define NOTE_DS6 1245
#define NOTE_E6  1319
#define NOTE_F6  1397
#define NOTE_FS6 1480
#define NOTE_G6  1568
#define NOTE_GS6 1661
#define NOTE_A6  1760
#define NOTE_AS6 1865
#define NOTE_B6  1976
#define NOTE_C7  2093
#define NOTE_CS7 2217
#define NOTE_D7  2349
#define NOTE_DS7 2489
#define NOTE_E7  2637
#define NOTE_F7  2794
#define NOTE_FS7 2960
#define NOTE_G7  3136
#define NOTE_GS7 3322
#define NOTE_A7  3520
#define NOTE_AS7 3729
#define NOTE_B7  3951
#define NOTE_C8  4186
#define NOTE_CS8 4435
#define NOTE_D8  4699
#define NOTE_DS8 4978

// ── 魔杖（#define WAND "…"）：另一片板子用 ESP-NOW 喊一聲，這片就知道「魔杖揮了一下」────────────
// 2026-11-30 為聖誕花圈課加的。魔杖是一片 ESP32-C3（147 的 D:\CSH\CODE\magic-wand），揮一下從深度睡眠醒來，
// 在頻道 1 廣播三次同樣的封包再回去睡；封包 12 位元組：'BWND'、版本、第幾次重送、開機到送出幾毫秒、被揮醒過幾次。
// 燈板這邊只收不送，所以「配對」只要燈板知道魔杖的編號（MAC），魔杖不用知道燈板的：
//   #define WAND ""                      任何一支魔杖都算（自己在家測試）
//   #define WAND "A1:B2:C3:D4:E5:F6"     只認這一支；幾支用逗號隔開（教室裡每個人只認自己的）
// 魔杖的編號哪裡來：魔杖揮的時候板子會在序列埠印出它的編號（不在名單上的也印），工具頁開除錯模式就能複製。
// 寫了 WAND 才打開無線：無線一開整台多吃電（見「電流估算」的 BP_RADIO_MA）、韌體多約 550 KB（432 → 984 KB），沒用到的程式不受影響。
// 「這個封包算不算一揮」兩端共用（bp_wand_accept），預覽沒有無線，測試經 bp_wand_feed（wrapper.cpp）餵假的封包核對。
#ifdef BP_RADIO
#define BP_RADIO_CHANNEL 1                 // 無線的頻道：魔杖固定在 1，互傳跟它一樣（同一份程式兩個都用時無線只開一次、只有一個頻道）
#endif
#ifdef BP_WAND
#define BP_WAND_CHANNEL BP_RADIO_CHANNEL   // 魔杖和燈板要在同一個頻道（魔杖那邊也是 1）
#define BP_WAND_MAGIC   0x444E5742u        // 封包開頭，記憶體裡是 B W N D
#define BP_WAND_LIST    8                  // 名單最多幾支
static const char bp_wand_txt[] = "" WAND; // 前面加 ""：只寫 #define WAND（沒有引號裡的東西）也編得過，當成任何魔杖都算
static uint8_t bp_wand_list[BP_WAND_LIST][6];
static int  bp_wand_n = -1;                // 名單有幾支；-1＝還沒讀
static bool bp_wand_bad = false;           // 名單裡有看不懂的東西
static bool bp_wand_ok = false;            // 無線有沒有開成功（預覽一律 true）

inline int bp_wand_hex(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}
// 把 WAND 的字拆成一支一支的編號：12 個十六進位的字，中間的冒號、減號可有可無；逗號、分號、空白隔開幾支
inline void bp_wand_parse() {
  bp_wand_n = 0; bp_wand_bad = false;
  const char* q = bp_wand_txt;
  for (;;) {
    while (*q == ' ' || *q == ',' || *q == ';' || *q == '\t') q++;
    if (!*q) break;
    uint8_t mac[6] = {0, 0, 0, 0, 0, 0};
    int nib = 0; bool ok = true;
    for (; *q && *q != ' ' && *q != ',' && *q != ';' && *q != '\t'; q++) {
      if (*q == ':' || *q == '-') continue;
      const int v = bp_wand_hex(*q);
      if (v < 0 || nib >= 12) { ok = false; continue; }
      mac[nib / 2] = (uint8_t)((nib & 1) ? (mac[nib / 2] | v) : (v << 4));
      nib++;
    }
    if (!ok || nib != 12 || bp_wand_n >= BP_WAND_LIST) { bp_wand_bad = true; continue; }
    for (int i = 0; i < 6; i++) bp_wand_list[bp_wand_n][i] = mac[i];
    bp_wand_n++;
  }
}
inline bool bp_wand_same(const uint8_t* a, const uint8_t* b) {
  for (int i = 0; i < 6; i++) if (a[i] != b[i]) return false;
  return true;
}

// 同一揮的三個封包只算一次：記住最近幾支魔杖各自上一揮的「第幾次被揮醒」和時間。
// 同一支、同一個次數、2 秒內＝重送；超過 2 秒又是同一個次數＝換過電池從頭算，算新的一揮
struct BPWandSeen { uint8_t mac[6]; uint32_t wake; uint32_t ms; bool used; };
static BPWandSeen bp_wand_seen[4];
static volatile uint32_t bp_wand_count = 0;    // 到現在算了幾揮（板子上由無線那邊的工作加，主程式每格讀）
static uint32_t bp_wand_taken = 0;             // 主程式已經看過幾揮
static bool bp_wand_now = false;               // 這一格有沒有新的一揮

// 回傳 0＝不是魔杖的封包、1＝新的一揮、2＝同一揮的重送、3＝是魔杖但不在名單上。nowMs＝現在的毫秒數
inline int bp_wand_accept(const uint8_t* mac, const uint8_t* data, int len, uint32_t nowMs) {
  if (bp_wand_n < 0) bp_wand_parse();
  if (len < 12) return 0;
  const uint32_t magic = (uint32_t)data[0] | ((uint32_t)data[1] << 8) | ((uint32_t)data[2] << 16) | ((uint32_t)data[3] << 24);
  if (magic != BP_WAND_MAGIC) return 0;
  const uint32_t wake = (uint32_t)data[8] | ((uint32_t)data[9] << 8) | ((uint32_t)data[10] << 16) | ((uint32_t)data[11] << 24);
  bool listed = bp_wand_n == 0 && !bp_wand_bad;          // 名單空的＝任何魔杖都算；名單寫壞了就誰都不算
  for (int i = 0; i < bp_wand_n; i++) if (bp_wand_same(mac, bp_wand_list[i])) listed = true;
  if (!listed) return 3;
  int slot = -1, spare = 0;
  for (int i = 0; i < 4; i++) {
    if (bp_wand_seen[i].used && bp_wand_same(mac, bp_wand_seen[i].mac)) slot = i;
    if (!bp_wand_seen[i].used) spare = i;
    else if (bp_wand_seen[spare].used && (uint32_t)(nowMs - bp_wand_seen[i].ms) > (uint32_t)(nowMs - bp_wand_seen[spare].ms)) spare = i;   // 沒有空位就蓋掉最久以前的
  }
  if (slot >= 0 && bp_wand_seen[slot].wake == wake && (uint32_t)(nowMs - bp_wand_seen[slot].ms) < 2000u) return 2;
  if (slot < 0) slot = spare;
  for (int i = 0; i < 6; i++) bp_wand_seen[slot].mac[i] = mac[i];
  bp_wand_seen[slot].wake = wake; bp_wand_seen[slot].ms = nowMs; bp_wand_seen[slot].used = true;
  bp_wand_count = bp_wand_count + 1;
  return 1;
}
// 每格畫面一次（板子在 show() 之後、預覽在每格 loop() 之前）：這一格有沒有新的一揮。一格裡揮好幾次也只算一次
inline void bp_wand_poll() {
  const uint32_t c = bp_wand_count;
  bp_wand_now = c != bp_wand_taken;
  bp_wand_taken = c;
}

// 學員用的 API
struct BPWand {
  bool waved() const { BP_SENSE_READ(); return bp_wand_now; }   // 這一格魔杖是不是剛揮了一下（揮一次只有一格是 true）
  bool ready() const { return bp_wand_ok; }                     // 無線有沒有開成功（預覽一律 true）
};
static BPWand wand;
#endif

// ── 燈板互傳（#define LINK "房間名"）：燈板之間用 ESP-NOW 互相廣播一小包資料 ────────────────────
// 2026-12-08 為 12/26 體驗會的遊戲（五行接力球）加的：一片 16×16 當主控板、學員每人一片 8×8，全場不靠現場的 Wi-Fi。
//   #define LINK "wuxing"                    房間名：名字不同的燈板互相聽不到（隔壁教室、魔杖的封包都不會混進來）
//   link.send(&pkt, sizeof(pkt))             廣播給同一個房間的所有燈板：一包 1–200 位元組，不重送、不確認；回傳有沒有送出去
//   while (link.read(&pkt, sizeof(pkt))) {…} 上一格之後收到的，照收到的順序一包一包讀：回傳這一包有幾個位元組（讀完回 0）；
//                                            比緩衝區長的只抄放得下的部分，比較短的後面補 0
//   link.from()   剛讀的那一包是誰送的（那一片的 4 位數編號，0–9999）
//   link.at()     剛讀的那一包是什麼時候收到的（跟 seconds() 同一個時鐘：在無線那邊收到的那一刻記下來，不是讀的時候）
//   link.id()     自己這一片的 4 位數編號（跟無線上傳的配對碼同一個；預覽是 0）
//   link.ready()  無線有沒有開成功（預覽一律 true）
// 收件匣放 BP_LINK_BOX 包，滿了丟最舊的（序列埠會印一行）。自己送的自己收不到。
// 封包格式（燈板之間的約定，改了要所有燈板一起換）：
//   0–3 'BLNK'、4 版本（1）、5–8 房間名的 FNV-1a 32 位元雜湊（UTF-8 的位元組，小端序）、9–10 送的那一片的編號（小端序）、11– 資料
// 「這一包收不收」（bp_link_accept）、組封包（bp_link_pack）、收件匣兩端共用；預覽沒有無線，測試經 bp_link_feed（wrapper.cpp）餵假的封包核對。
#ifdef BP_LINK
#define BP_LINK_MAGIC 0x4B4E4C42u          // 封包開頭，記憶體裡是 B L N K（魔杖是 B W N D）
#define BP_LINK_VER   1
#define BP_LINK_HEAD  11                   // 開頭幾個位元組
#define BP_LINK_MAX   200                  // 一包資料最多幾個位元組（ESP-NOW 一包最多 250，扣掉開頭還有餘裕）
#define BP_LINK_BOX   64                   // 收件匣放幾包（40 片同時報到＋主控板，留一點餘裕）
static const char bp_link_txt[] = "" LINK; // 前面加 ""：只寫 #define LINK（沒有名字）也編得過，房間名是空的
inline uint32_t bp_link_hash(const char* s) {
  uint32_t h = 0x811C9DC5u;
  for (; *s; s++) { h ^= (uint8_t)*s; h *= 0x01000193u; }
  return h;
}
static const uint32_t bp_link_room = bp_link_hash(bp_link_txt);
static bool bp_link_ok = false;            // 無線有沒有開成功（預覽一律 true）
#ifdef __EMSCRIPTEN__
static int bp_link_me = 0;                 // 自己的編號：預覽沒有晶片，是 0（測試經 bp_link_set_id 指定）
#define BP_LINK_LOCK()   ((void)0)
#define BP_LINK_UNLOCK() ((void)0)
#else
static int bp_link_me = -1;                // 自己的編號：-1＝還沒讀晶片的 MAC
// 收件匣兩邊會碰：無線那邊的工作放進去、主程式拿出來。一次只抄一包（最多 200 位元組，約 1 微秒），用自旋鎖
static portMUX_TYPE bp_link_mux = portMUX_INITIALIZER_UNLOCKED;
#define BP_LINK_LOCK()   portENTER_CRITICAL(&bp_link_mux)
#define BP_LINK_UNLOCK() portEXIT_CRITICAL(&bp_link_mux)
#endif
struct BPLinkMsg { uint32_t ms; uint16_t from; uint8_t len; uint8_t data[BP_LINK_MAX]; };
static BPLinkMsg bp_link_box[BP_LINK_BOX];
// 收件匣用一直往上加的號碼：wr＝收過幾包、rd＝讀過（或丟掉）幾包、lim＝這一格開始時收過幾包（這一格最多讀到這裡）
static volatile uint32_t bp_link_wr = 0, bp_link_rd = 0, bp_link_drop = 0;
static uint32_t bp_link_lim = 0;
static uint32_t bp_link_last_ms = 0;       // 剛讀的那一包：什麼時候收到、誰送的
static int      bp_link_last_from = 0;

// 組一包要送出去的封包：data 的 len 個位元組，回傳整包幾個位元組；len 不在 1–200 回 0（不送）
inline int bp_link_pack(uint8_t* out, const void* data, int len, int from) {
  if (!data || len < 1 || len > BP_LINK_MAX) return 0;
  const uint32_t mg = BP_LINK_MAGIC, rm = bp_link_room;
  out[0] = (uint8_t)mg; out[1] = (uint8_t)(mg >> 8); out[2] = (uint8_t)(mg >> 16); out[3] = (uint8_t)(mg >> 24);
  out[4] = BP_LINK_VER;
  out[5] = (uint8_t)rm; out[6] = (uint8_t)(rm >> 8); out[7] = (uint8_t)(rm >> 16); out[8] = (uint8_t)(rm >> 24);
  out[9] = (uint8_t)from; out[10] = (uint8_t)(from >> 8);
  const uint8_t* d = (const uint8_t*)data;
  for (int i = 0; i < len; i++) out[BP_LINK_HEAD + i] = d[i];
  return BP_LINK_HEAD + len;
}
// 收到一個 ESP-NOW 封包（板子在無線那邊的工作裡叫，nowMs＝收到那一刻的 millis()）：
// 回傳 0＝不是互傳的封包（魔杖的、別人的裝置、版本不同、壞掉的）、1＝收進收件匣、2＝別的房間、3＝太長（超過 200 位元組）
inline int bp_link_accept(const uint8_t* d, int len, uint32_t nowMs) {
  if (!d || len < BP_LINK_HEAD + 1) return 0;
  const uint32_t mg = (uint32_t)d[0] | ((uint32_t)d[1] << 8) | ((uint32_t)d[2] << 16) | ((uint32_t)d[3] << 24);
  if (mg != BP_LINK_MAGIC || d[4] != BP_LINK_VER) return 0;
  const uint32_t rm = (uint32_t)d[5] | ((uint32_t)d[6] << 8) | ((uint32_t)d[7] << 16) | ((uint32_t)d[8] << 24);
  if (rm != bp_link_room) return 2;
  const int n = len - BP_LINK_HEAD;
  if (n > BP_LINK_MAX) return 3;
  BP_LINK_LOCK();
  if (bp_link_wr - bp_link_rd >= BP_LINK_BOX) { bp_link_rd = bp_link_rd + 1; bp_link_drop = bp_link_drop + 1; }   // 滿了：丟最舊的
  BPLinkMsg& m = bp_link_box[bp_link_wr % BP_LINK_BOX];
  m.ms = nowMs;
  m.from = (uint16_t)(d[9] | (d[10] << 8));
  m.len = (uint8_t)n;
  for (int i = 0; i < n; i++) m.data[i] = d[BP_LINK_HEAD + i];
  bp_link_wr = bp_link_wr + 1;
  BP_LINK_UNLOCK();
  return 1;
}
// 每格畫面一次（板子在 show() 之後、預覽在每格 loop() 之前）：這一格讀得到的就是到現在收到的。
// 一格裡讀的時候又收到的，留到下一格（while (link.read()) 一定停得下來）
inline void bp_link_poll() {
  BP_LINK_LOCK();
  bp_link_lim = bp_link_wr;
  BP_LINK_UNLOCK();
}
// 讀一包：抄到 buf（最多 cap 個位元組，比較短的後面補 0），回傳這一包真正有幾個位元組；這一格沒有了回 0
inline int bp_link_read(void* buf, int cap) {
  int n = 0;
  uint8_t* out = (uint8_t*)buf;
  if (!out || cap < 0) cap = 0;
  BP_LINK_LOCK();
  if ((int32_t)(bp_link_lim - bp_link_rd) > 0) {
    const BPLinkMsg& m = bp_link_box[bp_link_rd % BP_LINK_BOX];
    n = m.len;
    for (int i = 0; i < cap; i++) out[i] = i < n ? m.data[i] : 0;
    bp_link_last_ms = m.ms;
    bp_link_last_from = m.from;
    bp_link_rd = bp_link_rd + 1;
  }
  BP_LINK_UNLOCK();
  return n;
}
inline int  bp_link_id();                                // 自己的編號（板子讀晶片的 MAC，見下面板子版）
inline bool bp_link_out(const uint8_t* pkt, int n);      // 把組好的封包廣播出去（板子：ESP-NOW；預覽：記下來給測試看）

// 學員用的 API
struct BPLink {
  bool  send(const void* data, int len) const {            // 廣播一包（1–200 位元組）；回傳有沒有送出去（不代表別人收到）
    uint8_t pkt[BP_LINK_HEAD + BP_LINK_MAX];
    const int n = bp_link_pack(pkt, data, len, bp_link_id());
    return n > 0 && bp_link_out(pkt, n);
  }
  int   read(void* buf, int cap) const { BP_SENSE_READ(); return bp_link_read(buf, cap); }   // 讀下一包，回傳長度（沒有了回 0）
  int   from() const { return bp_link_last_from; }        // 剛讀的那一包是誰送的（4 位數編號）
  float at() const { return bp_link_last_ms / 1000.0f; }  // 剛讀的那一包收到的時間（跟 seconds() 同一個時鐘）
  int   id() const { return bp_link_id(); }               // 自己這一片的 4 位數編號
  bool  ready() const { return bp_link_ok; }              // 無線有沒有開成功（預覽一律 true）
};
static BPLink bp_link;                     // 學員寫 link（檔案開頭把 link 換成 bp_link）
#endif

#ifdef BP_RADIO
// 收到一個 ESP-NOW 封包，交給互傳、魔杖各自判斷（板子的接收函式、預覽的測試入口都走這裡）。
// 回傳互傳那邊的判斷（bp_link_accept）；*wandRes＝魔杖那邊的判斷（bp_wand_accept），沒有魔杖或封包已經是互傳的就是 0
inline int bp_radio_take(const uint8_t* mac, const uint8_t* data, int len, uint32_t nowMs, int* wandRes) {
  int r = 0;
  if (wandRes) *wandRes = 0;
#ifdef BP_LINK
  r = bp_link_accept(data, len, nowMs);
#endif
#ifdef BP_WAND
  if (r == 0 && wandRes) *wandRes = bp_wand_accept(mac, data, len, nowMs);
#endif
  (void)mac;
  return r;
}
#endif

// 亮度 0–1：板子上再乘上當下電源的亮度上限（接電腦 20、PD 160，見板子版的「電源與限流」），調到 1 也安全。
// 沒呼叫就是 BP_BRIGHTNESS_PCT（60%，跟以前固定的亮度一樣）。預覽把這個預設值當成原本的亮度，調低才變暗。
#ifndef BP_BRIGHTNESS_PCT
#define BP_BRIGHTNESS_PCT 60
#endif
static float bp_bright = BP_BRIGHTNESS_PCT / 100.0f;
inline void brightness(float k) { bp_bright = k < 0.0f ? 0.0f : (k > 1.0f ? 1.0f : k); }

// 燈條實際亮度（0–255）：brightness() 的 0–1 乘上當下電源的亮度上限（接電腦 20、PD 160）。
// 接電腦時，程式自己調暗（比預設暗）就不再跟著壓那麼暗：最少是預設亮度接電腦時的亮度（12），也不會比接 PD 時亮。
// 這樣 16×16 範例為了 PD 調暗，接電腦時還是看得清楚；預設亮度與調亮的程式完全不受影響（2026-10-25）。
// 板子版的「電源與限流」用它；預覽不套上限，測試經 bp_led_level（wrapper.cpp）核對。
// 學員程式不能改上限（檔案開頭擋下）；先 #undef，被擋下時錯誤訊息只會有那一行
#undef BP_USB_MAX_BRI
#undef BP_PD_MAX_BRI
#define BP_USB_MAX_BRI 20     // 接電腦時的亮度上限（0–255）
#define BP_PD_MAX_BRI  160    // PD 供電時的亮度上限
inline int bp_led_bri(float k, bool pd) {
  float b = k * (pd ? BP_PD_MAX_BRI : BP_USB_MAX_BRI);
  const float usbDefault = BP_BRIGHTNESS_PCT / 100.0f * BP_USB_MAX_BRI;   // 預設亮度接電腦時是多亮（12）
  if (!pd && b < usbDefault) b = fminf(k * BP_PD_MAX_BRI, usbDefault);
  return (int)(b + 0.5f);
}

// 電流估算（mA）：板子版的「電源與限流」每格畫面用；預覽不限流，測試經 bp_current_ma 等（wrapper.cpp）核對。
// sum＝這格所有燈的 r＋g＋b（各 0–255），bri＝燈條亮度（bp_led_bri）。估算超過上限就整張等比調暗，底數不動。
// 係數照 2026-11-12 電流表實測（充電器模式），取各段的高的那一側，亮的畫面估算會偏高約一到兩成（安全那一側）：
//   16×16（2020 燈珠）每色全亮 5.2–6.6 mA → 6.5；全滅時整台（ESP32＋256 顆待機）130 mA。
//   8×8（5050 燈珠）每色全亮 11.3–13.7 mA → 13.5；全滅時整台（ESP32＋64 顆待機）60 mA。
// 底數含 ESP32，所以上限就是整台的電流，兩種燈板一樣：接電腦 450 mA（USB 2.0 孔給 500，留 50）、
//   接充電器 1500 mA（16×16 全白放到 2.2 A，停 20 秒燈板就太燙，所有燈板壓在 1.5 A 以內）。
// 學員程式不能改（檔案開頭擋下）；先 #undef，被擋下時錯誤訊息只會有那一行
#undef BP_MA_PER_COLOR
#undef BP_MA_BASE
#undef BP_USB_MAX_MA
#undef BP_PD_MAX_MA
#if BP_W == 16
#define BP_MA_PER_COLOR 6.5f            // 每色全亮的電流（mA）
#define BP_MA_BASE      130.0f          // 全滅時整台的電流（mA），含 ESP32
#else
#define BP_MA_PER_COLOR 13.5f
#define BP_MA_BASE      60.0f
#endif
#define BP_USB_MAX_MA   450             // 接電腦時整台的電流上限（mA）
#define BP_PD_MAX_MA    1500            // 接充電器時整台的電流上限（mA）
// 燈條（#define STRIP）跟燈板共用同一個上限：待機的電流算進底數，亮的部分（bp_strip_ma）加進估算，超過就燈板、燈條一起等比調暗。
// ⚠️ 係數還沒有實測（2026-11-24 燈條還沒買）：先當成 5050 燈珠，每色全亮用 8×8 燈板的實測值 13.5 mA、待機每顆 1 mA（取高的那一側）。
//    燈條到貨後照「電流估算」的做法量一次（全滅、全白各一次）再改這兩個數字。
#undef BP_STRIP_MA_PER_COLOR
#undef BP_STRIP_MA_IDLE
#define BP_STRIP_MA_PER_COLOR 13.5f     // 燈條每顆每色全亮的電流（mA）
#define BP_STRIP_MA_IDLE      1.0f      // 燈條每顆全滅時的待機電流（mA）
// 魔杖（#define WAND）、燈板互傳（#define LINK）要一直開著無線接收，整台多吃的電流也算進底數；兩個都寫也只算一次（無線只開一次）。
// ⚠️ 70 mA 還沒有實測（2026-11-30）：ESP32-S3 接收時整顆約 95 mA、平常約 40 mA，差距抓高一點。實機用電流表量有寫 WAND、沒寫 WAND 全滅時各多少再改。
//    互傳還會送：一次送出約 0.5 毫秒、送的時候多約 200 mA，每秒送 10 包平均多約 1 mA，在抓高的那一側裡面，不另外加
#undef BP_WAND_MA
#undef BP_RADIO_MA
#ifdef BP_RADIO
#define BP_RADIO_MA 70.0f
#else
#define BP_RADIO_MA 0.0f
#endif
#define BP_MA_BASE_ALL  (BP_MA_BASE + BP_STRIP_N * BP_STRIP_MA_IDLE + BP_RADIO_MA)   // 全滅時整台的電流，含燈條待機、無線（都沒有就是 BP_MA_BASE）
inline float bp_est_ma(float sum, int bri) { return sum / 255.0f * BP_MA_PER_COLOR * bri / 255.0f + BP_MA_BASE_ALL; }
// 燈條亮的部分：sum＝燈條所有燈的 r＋g＋b，bri＝燈條亮度（0–255）
inline float bp_strip_ma(float sum, int bri) { return sum / 255.0f * BP_STRIP_MA_PER_COLOR * bri / 255.0f; }
// 限流的等比係數：估算沒超過上限是 1；超過就把底數以外的部分縮到剛好等於上限
inline float bp_limit_k(float est, bool pd) {
  const float limit = pd ? BP_PD_MAX_MA : BP_USB_MAX_MA;
  return est > limit ? (limit - BP_MA_BASE_ALL) / (est - BP_MA_BASE_ALL) : 1.0f;
}
// 燈條色序：用 Adafruit 的 NEO_ 編碼（紅、綠、藍各排第幾個）。WS2812B 燈條一般是 GRB（NEO_GRB＝0x52）；
// 買到別種的在 #include 前面 #define BP_STRIP_COLOR_ORDER NEO_RGB 之類的覆寫（只認 RGB 三色的燈條）
#ifndef BP_STRIP_COLOR_ORDER
#define BP_STRIP_COLOR_ORDER 0x52
#endif
// 一顆燈送到燈條的三個位元組：先照限流的係數 k 調暗（1＝不調），乘上亮度 bri（0–255，算法跟 Adafruit_NeoPixel 的
// setBrightness() 一樣：顏色 ×（亮度＋1）÷ 256），再照色序排好。板子送燈條用；預覽不送，測試經 bp_strip_wire（wrapper.cpp）核對
inline void bp_strip_bytes(Color c, float k, int bri, int order, uint8_t out[3]) {
  if (k < 1.0f) c = dim(c, k);
  out[(order >> 4) & 3] = (uint8_t)((c.r * (bri + 1)) >> 8);
  out[(order >> 2) & 3] = (uint8_t)((c.g * (bri + 1)) >> 8);
  out[order & 3]        = (uint8_t)((c.b * (bri + 1)) >> 8);
}
// 燈條亮度 0–1：strip.brightness() 設的；沒設定就是預設亮度（跟燈板的預設一樣）
#ifdef STRIP
inline float bp_strip_bright() { return bp_sbright < 0.0f ? BP_BRIGHTNESS_PCT / 100.0f : bp_sbright; }
#endif

// ── 晶片編號（4 位數）：無線上傳的配對碼、燈板互傳的 link.id() 都用這一個 ─────────────────
// 配對碼＝CRC32（跟 zlib 同一種）算晶片 MAC 的 6 個位元組（照 esptool 印出來的順序）% 10000，不足 4 位前面補 0。
// 放在無線上傳的區塊外面：沒開無線上傳的程式（互傳）也用得到；static inline 沒用到就不會編進韌體
static inline uint32_t bp_ota_crc32(const uint8_t* p, int n) {
  uint32_t c = 0xFFFFFFFFu;
  for (int i = 0; i < n; i++) {
    c ^= p[i];
    for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1u)));
  }
  return ~c;
}
static inline uint32_t bp_ota_pair_num(const uint8_t mac[6]) { return bp_ota_crc32(mac, 6) % 10000u; }
static inline void bp_ota_pair_code(const uint8_t mac[6], char out[5]) {
  uint32_t v = bp_ota_pair_num(mac);
  for (int i = 3; i >= 0; i--) { out[i] = (char)('0' + v % 10u); v /= 10u; }
  out[4] = 0;
}

// ── 無線上傳（試做）：兩端共用的純函式 ─────────────────────────────────────
// 編譯站在 sketch 資料夾多放 bp_ota_config.h（BP_OTA）才有更新模式，見板子版的「無線上傳：更新模式」；約定在 docs/ota-mvp-contract.md。
// 畫面、配對碼、序列埠收到的 Wi-Fi 設定、置物櫃回應的解讀寫成純函式：板子用，preview/test_ota.js 經 ota_harness.cpp（BP_OTA_TEST）
// 在 node 裡逐項核對。學員的預覽兩個都沒定義，不會編進來。
#if defined(BP_OTA) || defined(BP_OTA_TEST)
#include <string.h>
#define BP_OTA_MAX_NETS 10                // 燈板最多存幾組 Wi-Fi
#define BP_OTA_MAX_BIN  2000000u          // 置物櫃收的韌體最大幾個位元組
// 狀態：前七個是最下面一列的燈號（約定的燈號表）；FAILED、DONE 只用在回報置物櫃
#define BP_OTA_SCANNING    0              // 藍點來回：在找 Wi-Fi
#define BP_OTA_CONNECTING  1              // 藍色整排閃：找到了，正在連
#define BP_OTA_WAITING     2              // 綠色整排：連上了，等新程式
#define BP_OTA_DOWNLOADING 3              // 綠色由左填到右：正在下載
#define BP_OTA_NO_WIFI     4              // 紅點來回：附近找不到存好的 Wi-Fi（一組都沒存也是）
#define BP_OTA_BAD_PASS    5              // 紅色整排閃：密碼不對
#define BP_OTA_NO_CLOUD    6              // 紅色左右兩段輪流閃：Wi-Fi 連上了但連不上置物櫃（下載失敗也短暫顯示這個）
#define BP_OTA_FAILED      7
#define BP_OTA_DONE        8
#define BP_OTA_STEP_MS   100              // 8×8 跑馬燈每格多久（約定）
#define BP_OTA_DOT_MS     80              // 點來回每走一格多久
#define BP_OTA_BLINK_MS  400              // 整排閃、左右輪流閃：亮多久、暗多久
struct BPOtaNet  { char ssid[33]; char pass[65]; };     // NVS 裡也是照這個樣子整塊存（見 bp_ota_save）
struct BPOtaMeta { bool ready; uint32_t seq; uint32_t size; char sha256[65]; };

// 5×7 數字：每個數字 5 欄，每欄一個位元組，第 r 位＝第 r 列（最上面是 0）。字型跟巴特看過的跑馬燈模擬圖一樣
// （docs/mockups/online-revamp-20261206/w_pairing_code_marquee_on_8x8_panel.html）
static const uint8_t BP_OTA_FONT[10][5] = {
  {0x3E, 0x51, 0x49, 0x45, 0x3E},
  {0x00, 0x42, 0x7F, 0x40, 0x00},
  {0x42, 0x61, 0x51, 0x49, 0x46},
  {0x21, 0x41, 0x45, 0x4B, 0x31},
  {0x18, 0x14, 0x12, 0x7F, 0x10},
  {0x27, 0x45, 0x45, 0x45, 0x39},
  {0x3C, 0x4A, 0x49, 0x49, 0x30},
  {0x01, 0x71, 0x09, 0x05, 0x03},
  {0x36, 0x49, 0x49, 0x49, 0x36},
  {0x06, 0x49, 0x49, 0x29, 0x1E},
};
static inline uint8_t bp_ota_glyph(char d, int cx) { return d >= '0' && d <= '9' && cx >= 0 && cx < 5 ? BP_OTA_FONT[d - '0'][cx] : 0; }
// 顏色都用全亮：整塊調暗是更新模式把亮度（brightness）調低做的，畫面照樣經過 bp_show 的亮度上限與限流
static const Color BP_OTA_DIGIT = {255, 255, 255};
static inline void bp_ota_digit(int x0, int y0, char d) {
  for (int cx = 0; cx < 5; cx++) {
    const uint8_t m = bp_ota_glyph(d, cx);
    for (int r = 0; r < 7; r++)
      if ((m >> r) & 1) {
        const int x = x0 + cx, y = y0 + r;
        if (x >= 0 && x < BP_W && y >= 0 && y < BP_H - 1) bp_fb[y * BP_W + x] = BP_OTA_DIGIT;
      }
  }
}

// 更新模式的一格畫面：上面是配對碼，最下面一列是狀態。ms＝進更新模式後過了多久，pct＝下載了幾 %
//   8×8：跑馬燈。整條 30 格＝每個數字 5 格寬＋1 格間隔、四個數字後面再空 6 格；每 100 毫秒往左移一格，數字在最上面 7 列
//   16×16：四個數字排兩列（上面兩個、下面兩個），不動
static inline void bp_ota_draw(int state, uint32_t ms, int pct, const char* code) {
  char c[4] = {' ', ' ', ' ', ' '};
  for (int i = 0; i < 4 && code && code[i]; i++) c[i] = code[i];
  for (int i = 0; i < BP_N; i++) bp_fb[i] = BLACK;
#if BP_W == 16
  bp_ota_digit(2, 0, c[0]); bp_ota_digit(9, 0, c[1]);
  bp_ota_digit(2, 8, c[2]); bp_ota_digit(9, 8, c[3]);
#else
  const int off = (int)((ms / BP_OTA_STEP_MS) % 30u);
  for (int x = 0; x < BP_W; x++) {
    const int t = (off + x) % 30, d = t / 6, cx = t % 6;
    if (d < 4 && cx < 5) {
      const uint8_t m = bp_ota_glyph(c[d], cx);
      for (int r = 0; r < 7; r++) if ((m >> r) & 1) bp_fb[r * BP_W + x] = BP_OTA_DIGIT;
    }
  }
#endif
  Color* row = &bp_fb[(BP_H - 1) * BP_W];
  const bool on = (ms / BP_OTA_BLINK_MS) % 2u == 0;
  switch (state) {
    case BP_OTA_SCANNING:
    case BP_OTA_NO_WIFI: {                       // 一顆點來回：0 → 最右邊 → 0
      const int period = 2 * (BP_W - 1), p = (int)((ms / BP_OTA_DOT_MS) % (uint32_t)period);
      row[p < BP_W ? p : period - p] = state == BP_OTA_SCANNING ? BLUE : RED;
      break;
    }
    case BP_OTA_CONNECTING:
    case BP_OTA_BAD_PASS:
      if (on) for (int x = 0; x < BP_W; x++) row[x] = state == BP_OTA_CONNECTING ? BLUE : RED;
      break;
    case BP_OTA_WAITING:
      for (int x = 0; x < BP_W; x++) row[x] = GREEN;
      break;
    case BP_OTA_DOWNLOADING: {                   // 由左填到右；還沒滿的那一格照比例亮一點
      const int p = pct < 0 ? 0 : (pct > 100 ? 100 : pct), units = p * BP_W, full = units / 100, part = units % 100;
      for (int x = 0; x < full; x++) row[x] = GREEN;
      if (full < BP_W && part > 0) row[full] = dim(GREEN, part / 100.0f);
      break;
    }
    default:                                     // NO_CLOUD（和下載失敗）：左半、右半輪流亮
      for (int x = 0; x < BP_W; x++) row[x] = (x < BP_W / 2) == on ? RED : BLACK;
      break;
  }
}

// ── 讀 JSON 的小工具（只認這裡用得到的：物件、陣列、字串、數字、true／false／null）──────────
static inline const char* bp_js_ws(const char* p) {
  while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') p++;
  return p;
}
static inline int bp_js_hex4(const char* p) {
  int v = 0;
  for (int i = 0; i < 4; i++) {
    const char c = p[i];
    const int h = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
    if (h < 0) return -1;
    v = v * 16 + h;
  }
  return v;
}
static inline void bp_js_put(char* out, int cap, int* n, char c) { if (out && *n < cap - 1) out[*n] = c; (*n)++; }
// 讀一個字串（p 指著開頭的引號）：UTF-8 寫進 out（最多 cap-1 個位元組，放不下就截掉），*len＝原本有幾個位元組（呼叫的人用它檢查長度）。
// 回傳結尾引號後面的位置；格式不對回 0。out 可以是 0（只跳過）
static inline const char* bp_js_str(const char* p, char* out, int cap, int* len) {
  if (*p != '"') return 0;
  p++;
  int n = 0;
  while (*p && *p != '"') {
    const unsigned char c = (unsigned char)*p++;
    if (c < 0x20) return 0;
    if (c != '\\') { bp_js_put(out, cap, &n, (char)c); continue; }
    const char e = *p++;
    switch (e) {
      case '"': case '\\': case '/': bp_js_put(out, cap, &n, e); break;
      case 'b': bp_js_put(out, cap, &n, '\b'); break;
      case 'f': bp_js_put(out, cap, &n, '\f'); break;
      case 'n': bp_js_put(out, cap, &n, '\n'); break;
      case 'r': bp_js_put(out, cap, &n, '\r'); break;
      case 't': bp_js_put(out, cap, &n, '\t'); break;
      case 'u': {                                // Python 的 json.dumps 預設把中文寫成 \uXXXX；表情符號是成對的兩個
        long u = bp_js_hex4(p);
        if (u < 0) return 0;
        p += 4;
        if (u >= 0xD800 && u < 0xDC00) {
          if (p[0] != '\\' || p[1] != 'u') return 0;
          const int lo = bp_js_hex4(p + 2);
          if (lo < 0xDC00 || lo > 0xDFFF) return 0;
          p += 6;
          u = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00);
        } else if (u >= 0xDC00 && u < 0xE000) return 0;
        if (u < 0x80) bp_js_put(out, cap, &n, (char)u);
        else if (u < 0x800) { bp_js_put(out, cap, &n, (char)(0xC0 | (u >> 6))); bp_js_put(out, cap, &n, (char)(0x80 | (u & 0x3F))); }
        else if (u < 0x10000) {
          bp_js_put(out, cap, &n, (char)(0xE0 | (u >> 12)));
          bp_js_put(out, cap, &n, (char)(0x80 | ((u >> 6) & 0x3F)));
          bp_js_put(out, cap, &n, (char)(0x80 | (u & 0x3F)));
        } else {
          bp_js_put(out, cap, &n, (char)(0xF0 | (u >> 18)));
          bp_js_put(out, cap, &n, (char)(0x80 | ((u >> 12) & 0x3F)));
          bp_js_put(out, cap, &n, (char)(0x80 | ((u >> 6) & 0x3F)));
          bp_js_put(out, cap, &n, (char)(0x80 | (u & 0x3F)));
        }
        break;
      }
      default: return 0;
    }
  }
  if (*p != '"') return 0;
  if (out && cap > 0) out[n < cap ? n : cap - 1] = 0;
  *len = n;
  return p + 1;
}
// 跳過一個值（不管是什麼）；格式不對回 0。巢狀太深也當成不對（序列埠來的東西，不讓它把堆疊用光）
static inline const char* bp_js_skip(const char* p, int depth = 0) {
  p = bp_js_ws(p);
  if (*p == '"') { int l; return bp_js_str(p, 0, 0, &l); }
  if (*p == '{' || *p == '[') {
    if (depth > 8) return 0;
    const bool obj = *p == '{';
    const char close = obj ? '}' : ']';
    p = bp_js_ws(p + 1);
    if (*p == close) return p + 1;
    for (;;) {
      if (obj) {
        int l;
        p = bp_js_str(p, 0, 0, &l);
        if (!p) return 0;
        p = bp_js_ws(p);
        if (*p != ':') return 0;
        p++;
      }
      p = bp_js_skip(p, depth + 1);
      if (!p) return 0;
      p = bp_js_ws(p);
      if (*p == ',') { p = bp_js_ws(p + 1); continue; }
      if (*p == close) return p + 1;
      return 0;
    }
  }
  const char* s = p;
  while ((*p >= '0' && *p <= '9') || (*p >= 'a' && *p <= 'z') || *p == '-' || *p == '+' || *p == '.' || *p == 'E') p++;
  return p == s ? 0 : p;
}
// 非負整數（最多到 4294967295）；不是的話回 0
static inline const char* bp_js_uint(const char* p, uint32_t* v) {
  uint64_t x = 0;
  const char* s = p;
  while (*p >= '0' && *p <= '9') { x = x * 10 + (uint64_t)(*p - '0'); if (x > 0xFFFFFFFFull) return 0; p++; }
  if (p == s || *p == '.' || *p == 'e' || *p == 'E') return 0;
  *v = (uint32_t)x;
  return p;
}

// 序列埠收到的「BPWIFI <JSON>」的 JSON：{"networks":[{"ssid":"…","pass":"…"}, …]}（老師電腦上 dev/ota_wifi.json 的內容）。
// 整份換掉存好的（不是加進去）：老師的檔案就是完整的清單，打錯的密碼才不會一直留著。回傳幾組；不收回負的（bp_ota_wifi_err 說原因）
static inline int bp_ota_parse_wifi(const char* s, BPOtaNet* nets, int max) {
  const char* p = bp_js_ws(s);
  if (*p != '{') return -1;
  p = bp_js_ws(p + 1);
  int count = -1;
  if (*p == '}') return -2;
  for (;;) {
    char key[12];
    int kl;
    p = bp_js_str(p, key, sizeof(key), &kl);
    if (!p) return -1;
    p = bp_js_ws(p);
    if (*p != ':') return -1;
    p = bp_js_ws(p + 1);
    if (kl == 8 && strcmp(key, "networks") == 0) {
      if (*p != '[') return -1;
      p = bp_js_ws(p + 1);
      count = 0;
      if (*p == ']') p++;
      else for (;;) {
        if (count >= max) return -4;
        BPOtaNet* n = &nets[count];
        n->ssid[0] = n->pass[0] = 0;
        bool hasSsid = false;
        if (*p != '{') return -1;
        p = bp_js_ws(p + 1);
        if (*p != '}') for (;;) {
          char k[8];
          int l;
          p = bp_js_str(p, k, sizeof(k), &l);
          if (!p) return -1;
          p = bp_js_ws(p);
          if (*p != ':') return -1;
          p = bp_js_ws(p + 1);
          if (l == 4 && (strcmp(k, "ssid") == 0 || strcmp(k, "pass") == 0)) {
            const bool isSsid = k[0] == 's';
            if (*p != '"') return -7;
            int vl;
            p = bp_js_str(p, isSsid ? n->ssid : n->pass, isSsid ? 33 : 65, &vl);
            if (!p) return -1;
            if (isSsid && (vl < 1 || vl > 32)) return -5;
            if (!isSsid && (vl > 63 || (vl > 0 && vl < 8))) return -6;
            if (isSsid) hasSsid = true;
          } else {
            p = bp_js_skip(p);
            if (!p) return -1;
          }
          p = bp_js_ws(p);
          if (*p == ',') { p = bp_js_ws(p + 1); continue; }
          if (*p == '}') break;
          return -1;
        }
        p++;
        if (!hasSsid) return -5;
        count++;
        p = bp_js_ws(p);
        if (*p == ',') { p = bp_js_ws(p + 1); continue; }
        if (*p == ']') { p++; break; }
        return -1;
      }
    } else {
      p = bp_js_skip(p);
      if (!p) return -1;
    }
    p = bp_js_ws(p);
    if (*p == ',') { p = bp_js_ws(p + 1); continue; }
    if (*p == '}') { p++; break; }
    return -1;
  }
  if (*bp_js_ws(p)) return -1;
  if (count < 0) return -2;
  if (count == 0) return -3;
  return count;
}
static inline const char* bp_ota_wifi_err(int code) {
  switch (code) {
    case -2: return "沒有 networks";
    case -3: return "networks 裡一組都沒有";
    case -4: return "最多 10 組";
    case -5: return "Wi-Fi 名稱要 1 到 32 個位元組";
    case -6: return "密碼要 8 到 63 個字（沒有密碼的網路留空）";
    case -7: return "名稱和密碼要用引號包起來";
    default: return "JSON 看不懂";
  }
}

// ── 序列埠的 Wi-Fi 指令（2026-12-08 起，工具頁的「Wi-Fi 設定」用；燈板在更新模式才收）──
//   BPWIFI <JSON>    整份換掉（老師電腦上的 dev/ota_wifi.py 在用）               → BPWIFI OK <幾組>
//   BPWIFI+ <JSON>   加進去：同名的換密碼（位置不變）、新的照順序加在後面；
//                    加完超過 10 組整個不收（原本的不動）                         → BPWIFI OK <總共幾組>
//   BPWIFI?          問燈板裡存了哪幾組：只回名稱，不回密碼                       → BPWIFI LIST ["名稱", …]
//   BPWIFI-          全部清掉                                                     → BPWIFI OK 0
//   不收的一律回 BPWIFI ERR <原因>。密碼不回顯、不印在任何一行
#define BP_OTA_REPLY_MAX 2112             // 回答一行最長：BPWIFI LIST 十組名稱（每個 32 位元組，都是要跳脫的字也放得下）

// 把 add 的 m 組加進 nets（目前 *n 組）。回傳加完的總數；加完會超過 max 回 -4，nets、*n 都不動
static inline int bp_ota_merge_wifi(BPOtaNet* nets, int* n, const BPOtaNet* add, int m, int max) {
  int total = *n;
  for (int j = 0; j < m; j++) {
    bool dup = false;
    for (int i = 0; i < *n && !dup; i++) dup = strcmp(nets[i].ssid, add[j].ssid) == 0;
    for (int k = 0; k < j && !dup; k++) dup = strcmp(add[k].ssid, add[j].ssid) == 0;
    if (!dup) total++;
  }
  if (total > max) return -4;
  for (int j = 0; j < m; j++) {
    int at = -1;
    for (int i = 0; i < *n && at < 0; i++) if (strcmp(nets[i].ssid, add[j].ssid) == 0) at = i;
    if (at < 0) { at = (*n)++; memset(&nets[at], 0, sizeof(BPOtaNet)); memcpy(nets[at].ssid, add[j].ssid, sizeof(nets[at].ssid)); }
    memset(nets[at].pass, 0, sizeof(nets[at].pass));
    memcpy(nets[at].pass, add[j].pass, sizeof(nets[at].pass));
  }
  return *n;
}

// 名稱清單寫成 JSON 陣列 ["a","b"]（引號、反斜線、控制字元跳脫；中文照 UTF-8 原樣）。回傳長度；放不下回 -1
static inline int bp_ota_list_json(const BPOtaNet* nets, int n, char* out, int cap) {
  int k = 0;
  auto put = [&](char c) -> bool { if (k >= cap - 1) return false; out[k++] = c; return true; };
  if (!put('[')) return -1;
  for (int i = 0; i < n; i++) {
    if (i && !put(',')) return -1;
    if (!put('"')) return -1;
    for (const char* q = nets[i].ssid; *q && q < nets[i].ssid + sizeof(nets[i].ssid); q++) {
      const unsigned char c = (unsigned char)*q;
      if (c == '"' || c == '\\') { if (!put('\\') || !put((char)c)) return -1; }
      else if (c < 0x20) {
        static const char hx[] = "0123456789abcdef";      // 不能叫 HEX：Arduino 的 Print.h 把它定義成 16
        if (!put('\\') || !put('u') || !put('0') || !put('0') || !put(hx[c >> 4]) || !put(hx[c & 15])) return -1;
      } else if (!put((char)c)) return -1;
    }
    if (!put('"')) return -1;
  }
  if (!put(']')) return -1;
  out[k] = 0;
  return k;
}

// 一行序列埠的字 → 要回什麼（reply）、要不要存。nets／*n 是燈板裡現在存的（成功時改成新的）。
// 回傳 0＝不是 Wi-Fi 指令（不理、不回答）；1＝只回答（問名稱、不收）；2＝清單換了，存好再回 reply
static inline int bp_ota_wifi_cmd(const char* line, BPOtaNet* nets, int* n, char* reply, int cap) {
  static BPOtaNet got[BP_OTA_MAX_NETS];      // 解讀出來的那幾組（含密碼）：用完清掉
  reply[0] = 0;
  int ret = 0;
  if (strncmp(line, "BPWIFI+ ", 8) == 0 || strncmp(line, "BPWIFI ", 7) == 0) {
    const bool add = line[6] == '+';
    const int r = bp_ota_parse_wifi(line + (add ? 8 : 7), got, BP_OTA_MAX_NETS);
    ret = 1;
    if (r < 0) snprintf(reply, cap, "BPWIFI ERR %s", bp_ota_wifi_err(r));
    else if (!add) {
      memset(nets, 0, sizeof(BPOtaNet) * BP_OTA_MAX_NETS);
      memcpy(nets, got, sizeof(BPOtaNet) * r);
      *n = r;
      snprintf(reply, cap, "BPWIFI OK %d", r);
      ret = 2;
    } else if (bp_ota_merge_wifi(nets, n, got, r, BP_OTA_MAX_NETS) < 0)
      snprintf(reply, cap, "BPWIFI ERR 最多 %d 組：燈板裡已經有 %d 組，先清掉一些再加", BP_OTA_MAX_NETS, *n);
    else { snprintf(reply, cap, "BPWIFI OK %d", *n); ret = 2; }
    memset(got, 0, sizeof(got));
    return ret;
  }
  // 沒有內容的指令：後面多的空白不管
  int len = (int)strlen(line);
  while (len > 0 && (line[len - 1] == ' ' || line[len - 1] == '	')) len--;
  if (len != 7 || strncmp(line, "BPWIFI", 6) != 0) return 0;
  if (line[6] == '?') {
    const int head = snprintf(reply, cap, "BPWIFI LIST ");
    if (bp_ota_list_json(nets, *n, reply + head, cap - head) < 0) snprintf(reply, cap, "BPWIFI ERR 名稱太長，回答放不下");
    return 1;
  }
  if (line[6] == '-') {
    memset(nets, 0, sizeof(BPOtaNet) * BP_OTA_MAX_NETS);
    *n = 0;
    snprintf(reply, cap, "BPWIFI OK 0");
    return 2;
  }
  return 0;
}

// ── 配對碼可以改（2026-12-09 巴特定）──
// 預設照舊用晶片序號算（bp_ota_pair_code，不用事先設定）；備案是替單一塊燈板改成指定的 4 位數，範圍跟序號算的一樣（0000–9999）。
// 改過的存在 NVS（bpwifi 命名空間的 pair 鍵，跟 Wi-Fi 同一個地方）：作品上傳（USB、無線）不會動到，清掉 Wi-Fi（BPWIFI-）也不會清掉。
// 課前老師用工具頁的「Wi-Fi 設定」接每一塊時，工具讀配對碼與晶片序號的雜湊，檢查這一批有沒有同號；更新程式問置物櫃時也帶這個雜湊（撞號偵測）。
// 晶片序號的雜湊：FNV-1a（32 位元）算 "babit"＋MAC 6 個位元組，寫成 8 個小寫 16 進位字。只拿來分辨是不是同一塊燈板，不送完整的 MAC
static inline void bp_ota_chip_hash(const uint8_t mac[6], char out[9]) {
  uint32_t h = 2166136261u;
  for (const char* q = "babit"; *q; q++) { h ^= (uint8_t)*q; h *= 16777619u; }
  for (int i = 0; i < 6; i++) { h ^= mac[i]; h *= 16777619u; }
  static const char hx[] = "0123456789abcdef";
  for (int i = 7; i >= 0; i--) { out[i] = hx[h & 15u]; h >>= 4; }
  out[8] = 0;
}
// 序列埠的配對碼指令（燈板在更新模式才收，格式照 BPWIFI 那一套）：
//   BPPAIR?           問現在的配對碼                    → BPPAIR CODE <號碼> <AUTO|SET> <晶片雜湊>
//   BPPAIR <4 位數>    改成這個號碼（跟序號算的一樣＝恢復）→ 同一種 BPPAIR CODE 那一行（改好之後的）
//   BPPAIR-           恢復成序號算的                    → 同一種 BPPAIR CODE 那一行
//   不收的回 BPPAIR ERR <原因>；別的字不理。AUTO＝序號算的、SET＝改過的
#define BP_OTA_PAIR_ASK   1
#define BP_OTA_PAIR_SET   2
#define BP_OTA_PAIR_RESET 3
// 一行序列埠的字 → 0＝不是配對碼的指令；BP_OTA_PAIR_ASK／SET（號碼寫進 code）／RESET；-1＝不收（原因寫進 reply）
static inline int bp_ota_pair_cmd(const char* line, char code[5], char* reply, int cap) {
  reply[0] = 0;
  if (strncmp(line, "BPPAIR", 6) != 0) return 0;
  int len = (int)strlen(line);
  while (len > 6 && (line[len - 1] == ' ' || line[len - 1] == '\t')) len--;     // 後面多的空白不管
  if (len == 7 && line[6] == '?') return BP_OTA_PAIR_ASK;
  if (len == 7 && line[6] == '-') return BP_OTA_PAIR_RESET;
  if (line[6] != ' ') return 0;                   // BPPAIR、BPPAIRX…：不是這個指令
  int at = 7;
  while (at < len && line[at] == ' ') at++;
  bool ok = len - at == 4;
  for (int i = at; ok && i < len; i++) ok = line[i] >= '0' && line[i] <= '9';
  if (!ok) { snprintf(reply, cap, "BPPAIR ERR 配對碼要 4 位數字（0000 到 9999）"); return -1; }
  memcpy(code, line + at, 4);
  code[4] = 0;
  return BP_OTA_PAIR_SET;
}
// 回答的那一行：BPPAIR CODE <號碼> <AUTO|SET> <晶片雜湊>。回傳長度
static inline int bp_ota_pair_reply(const char* code, bool custom, const char* chip, char* out, int cap) {
  return snprintf(out, cap, "BPPAIR CODE %.4s %s %.16s", code, custom ? "SET" : "AUTO", chip);
}

// 置物櫃 GET meta 的回應：{"ready":false} 或 {"ready":true,"seq":…,"size":…,"sha256":"…"}。看得懂回 0（m->ready 說有沒有新程式），看不懂回 -1
static inline int bp_ota_parse_meta(const char* s, BPOtaMeta* m) {
  m->ready = false; m->seq = 0; m->size = 0; m->sha256[0] = 0;
  bool hasReady = false, ready = false, hasSeq = false, hasSha = false;
  const char* p = bp_js_ws(s);
  if (*p != '{') return -1;
  p = bp_js_ws(p + 1);
  if (*p != '}') for (;;) {
    char key[8];
    int kl;
    p = bp_js_str(p, key, sizeof(key), &kl);
    if (!p) return -1;
    p = bp_js_ws(p);
    if (*p != ':') return -1;
    p = bp_js_ws(p + 1);
    if (kl == 5 && strcmp(key, "ready") == 0) {
      if (strncmp(p, "true", 4) == 0) { ready = true; p += 4; }
      else if (strncmp(p, "false", 5) == 0) { ready = false; p += 5; }
      else return -1;
      hasReady = true;
    } else if (kl == 3 && strcmp(key, "seq") == 0) {
      if (!(p = bp_js_uint(p, &m->seq))) return -1;
      hasSeq = true;
    } else if (kl == 4 && strcmp(key, "size") == 0) {
      if (!(p = bp_js_uint(p, &m->size))) return -1;
    } else if (kl == 6 && strcmp(key, "sha256") == 0) {
      int l;
      if (*p != '"' || !(p = bp_js_str(p, m->sha256, sizeof(m->sha256), &l))) return -1;
      if (l != 64) return -1;
      for (int i = 0; i < 64; i++) {
        char c = m->sha256[i];
        if (c >= 'A' && c <= 'F') m->sha256[i] = c = (char)(c - 'A' + 'a');
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return -1;
      }
      hasSha = true;
    } else if (!(p = bp_js_skip(p))) return -1;
    p = bp_js_ws(p);
    if (*p == ',') { p = bp_js_ws(p + 1); continue; }
    if (*p == '}') { p++; break; }
    return -1;
  }
  if (!hasReady) return -1;
  if (!ready) return 0;
  if (!hasSeq || !hasSha || m->size == 0 || m->size > BP_OTA_MAX_BIN) return -1;
  m->ready = true;
  return 0;
}

// Wi-Fi 斷線原因（ESP-IDF 的 wifi_err_reason_t）分三類：2＝附近找不到這個名稱、1＝密碼不對、0＝其他（訊號不好之類，重試）。
// 密碼打錯時 WPA2 通常是 4 次握手逾時（15）或 204，有的基地台直接回認證失敗（202）。數字跟板子的標頭檔對過（板子那邊有 static_assert）
static inline int bp_ota_reason_kind(int r) {
  if (r == 201 || r == 210 || r == 211 || r == 212) return 2;
  if (r == 14 || r == 15 || r == 202 || r == 204) return 1;
  return 0;
}

// 備用 DNS（2026-12-18）：場地的路由器 DNS 時好時壞、路由器又不能改時，燈板連上 Wi-Fi 也會「連不上雲端」（紅色左右輪流閃）。
// 連上之後把公用 DNS（Google 8.8.8.8、Cloudflare 1.1.1.1）接在路由器給的後面：lwIP 問一個名稱時，前一台沒回答（問幾次逾時）或回錯誤
// 才換下一台，而且下一格是空的就不換——所以要緊接著放、中間不能空。路由器正常時照樣只問路由器；擋外面 DNS 的場地也不受影響。
// cur：現在 BP_OTA_DNS_SLOTS 格（lwIP 的 DNS_MAX_SERVERS）裡的 IPv4 位址（IPAddress 轉成的 uint32；0＝空的；IPv6 給非 0 的值），
// pub：公用 DNS 的 n 個位址。回從第幾格開始放：前面路由器給的照留，碰到空格或我們放的（換了一組 Wi-Fi 還留著）就從那裡開始蓋。
// 回 BP_OTA_DNS_SLOTS＝沒有位子（路由器給滿了）。編譯站那一側的備用 DNS 在 station/ota.js（withDnsFallback）
#define BP_OTA_DNS_SLOTS 3
static inline int bp_ota_dns_slot(const uint32_t* cur, const uint32_t* pub, int n) {
  for (int i = 0; i < BP_OTA_DNS_SLOTS; i++) {
    if (cur[i] == 0) return i;
    for (int k = 0; k < n; k++) if (cur[i] == pub[k]) return i;
  }
  return BP_OTA_DNS_SLOTS;
}

// 算出來的 sha256（32 個位元組）跟置物櫃給的 16 進位字串比對（大小寫都可以）
static inline bool bp_ota_hex_eq(const uint8_t dig[32], const char* hex) {
  static const char H[] = "0123456789abcdef";
  for (int i = 0; i < 32; i++) {
    for (int k = 0; k < 2; k++) {
      char c = hex[i * 2 + k];
      if (c >= 'A' && c <= 'F') c = (char)(c - 'A' + 'a');
      if (c != H[k == 0 ? dig[i] >> 4 : dig[i] & 15]) return false;
    }
  }
  return hex[64] == 0;
}

// 要先連哪幾組：存好的裡面，附近掃得到的才連，照存的順序（2026-12-24 巴特定，原本是訊號強的先）。熱點存在場地的 Wi-Fi 前面、平常不開；
// 場地的不行時老師開熱點、請大家重開燈板，就全部連熱點；關掉熱點，連在上面的斷線後重新掃描，自己回到場地的。
// 只在進更新模式、斷線之後掃描，連著的時候不會自己換。order 寫存好的第幾組，回傳幾組。rssi 現在不拿來排（留著參數，掃描那邊不用改）
static inline int bp_ota_pick(const BPOtaNet* nets, int n, const char* const* seen, const int* rssi, int m, int* order) {
  (void)rssi;
  int k = 0;
  if (n > BP_OTA_MAX_NETS) n = BP_OTA_MAX_NETS;
  for (int i = 0; i < n; i++) {
    bool near = false;
    for (int j = 0; j < m && !near; j++) near = strcmp(nets[i].ssid, seen[j]) == 0;
    if (near) order[k++] = i;
  }
  return k;
}

// 回報置物櫃的 JSON：{"state":"…","pct":…,"err":"…"}。err 放不下就截掉；寫了幾個位元組，放不下開頭就回 -1
static inline int bp_ota_progress_json(int state, int pct, const char* err, char* out, int cap) {
  const char* name = state == BP_OTA_SCANNING ? "scanning" : state == BP_OTA_CONNECTING ? "connecting" : state == BP_OTA_DOWNLOADING ? "downloading"
                   : state == BP_OTA_FAILED ? "failed" : state == BP_OTA_DONE ? "done" : "waiting";
  int n = snprintf(out, cap, "{\"state\":\"%s\",\"pct\":%d,\"err\":\"", name, pct < 0 ? 0 : (pct > 100 ? 100 : pct));
  if (n < 0 || n + 3 > cap) return -1;
  for (const char* e = err ? err : ""; *e; e++) {
    const char c = *e;
    if ((unsigned char)c < 0x20) continue;
    const int need = (c == '"' || c == '\\') ? 2 : 1;
    if (n + need + 3 > cap) break;
    if (need == 2) out[n++] = '\\';
    out[n++] = c;
  }
  out[n++] = '"'; out[n++] = '}'; out[n] = 0;
  return n;
}
#endif

#ifdef __EMSCRIPTEN__
// ===================== 瀏覽器預覽版底層 =====================
// 亮度鎖屬硬體保護，預覽端不套用（canvas 顯示邏輯色彩）。

// ─────────────────── Arduino 相容層（只存在於預覽端）───────────────────
// 板子端這些由 Arduino 核心提供。預覽端若缺，症狀是「完全正確的 Arduino 程式
// 在預覽編譯失敗」，違反本工具「預覽＝板子」的承諾——而 AI 產生的動畫幾乎一定
// 會用到 millis／random／map／PI，學員會直接卡在第一步且看到英文編譯錯誤。
// 2026-09-10 以兩端逐項編譯清查後補上，語意一律對齊 Arduino，不自創行為。

// 時間：網頁每格把「開始執行後第幾秒」傳進來（bp_set_time），seconds()、millis()、micros() 都從它算，
// 與板子（開機後的時間）語意相同。同一格裡時間不會前進，所以「用迴圈等時間」在預覽永遠等不到、
// 整個頁面會卡死：一格裡讀時間的次數多到不合理時就中止這一格，網頁停下預覽並說明原因。
static float bp_now_s = 0.0f;
static long  bp_spin = 0;                 // 這一格讀了幾次時間
static long  bp_sense_reads = 0;          // 這一格讀了幾次聲音／傾斜
#define BP_SPIN_MAX 1000000L
// 中止這一格：丟出 JS 例外，網頁接住後停下預覽（1＝迴圈等時間、2＝show() 寫在迴圈裡、3＝迴圈等聲音、傾斜或按鈕）
inline void bp_stuck(int why) { EM_ASM({ throw new Error("babit-stuck-" + $0); }, why); }
inline void bp_set_time(float t) { bp_now_s = t; bp_spin = 0; bp_sense_reads = 0; }   // 由 wrapper 在每格 loop() 前設定
inline float bp_read_time() { if (++bp_spin > BP_SPIN_MAX) bp_stuck(1); return bp_now_s; }
inline void bp_sense_read() { if (++bp_sense_reads > BP_SPIN_MAX) bp_stuck(3); }
inline float seconds() { return bp_read_time(); }
inline unsigned long millis() { return (unsigned long)(bp_read_time() * 1000.0f); }
inline unsigned long micros() { return (unsigned long)(bp_read_time() * 1000000.0f); }
// delay()、delayMicroseconds() 在檔案最後擋下（兩端都不能用）；這裡的空實作只留給 #include 前面的程式
inline void delayMicroseconds(unsigned int) {}
inline void yield() {}

// 常數：數值與 Arduino 相同（同為 double 字面值，運算提升行為才一致）
#ifndef PI
#define PI 3.1415926535897932384626433832795
#endif
#ifndef HALF_PI
#define HALF_PI 1.5707963267948966192313216916398
#endif
#ifndef TWO_PI
#define TWO_PI 6.283185307179586476925286766559
#endif
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105
#define EULER 2.718281828459045235360287471352
#define HIGH 1
#define LOW 0
#define INPUT 0
#define OUTPUT 1
#define INPUT_PULLUP 2
#define INPUT_PULLDOWN 3       // ESP32 才有（內部下拉），板子上的 Arduino 核心有定義

// map 保持 Arduino 的整數運算（含截斷行為），只多一道除零防護：
// 除零在兩端都是壞程式，但預覽端整個模組會當掉，守住比較好除錯。
inline long map(long x, long in_min, long in_max, long out_min, long out_max) {
  if (in_max == in_min) return out_min;
  return (x - in_min) * (out_max - out_min) / (in_max - in_min) + out_min;
}
// Arduino 的 constrain／min／max／sq 是可混型別的巨集，這裡用樣板達到同效果（較安全）
template <class T, class L, class H> inline T constrain(T x, L lo, H hi) {
  return x < (T)lo ? (T)lo : (x > (T)hi ? (T)hi : x);
}
// 回傳型別用 decltype(a + b) 取共同型別，不可寫成 decltype(a < b ? a : b)：
// 兩個引數同型別時，條件運算子產生「左值」，decltype 會得到 int&，於是回傳區域參數的參考，
// 呼叫端讀到已釋放的堆疊（實測 min(7,3) 回 0）。加法一定產生純右值，才安全。
template <class A, class B> inline auto min(A a, B b) -> decltype(a + b) { return a < b ? a : b; }
template <class A, class B> inline auto max(A a, B b) -> decltype(a + b) { return a > b ? a : b; }
template <class T> inline T sq(T x) { return x * x; }
inline float radians(float deg) { return deg * (float)DEG_TO_RAD; }
inline float degrees(float rad) { return rad * (float)RAD_TO_DEG; }

// 隨機：Arduino 的 random(n) 回 0..n-1、random(a,b) 回 a..b-1
inline long random(long howbig) { return howbig <= 0 ? 0 : (long)(rand() % howbig); }
inline long random(long howsmall, long howbig) {
  return howsmall >= howbig ? howsmall : howsmall + random(howbig - howsmall);
}
// Arduino 的 randomSeed(0) 是「不動種子」，不是「用 0 當種子」，這裡照抄其行為
inline void randomSeed(unsigned long seed) { if (seed) srand((unsigned int)seed); }

// 型別
typedef uint8_t  byte;
typedef uint16_t word;
typedef bool     boolean;

// 位元操作（與 Arduino 的巨集定義相同）
#define bit(b)                (1UL << (b))
#define bitRead(value, b)     (((value) >> (b)) & 0x01)
#define bitSet(value, b)      ((value) |= (1UL << (b)))
#define bitClear(value, b)    ((value) &= ~(1UL << (b)))
#define bitWrite(value, b, x) ((x) ? bitSet(value, b) : bitClear(value, b))
#define lowByte(w)            ((uint8_t)((w) & 0xff))
#define highByte(w)           ((uint8_t)((w) >> 8))

// 腳位：預覽沒有硬體，一律空動作／回 0，讓含腳位操作的 Arduino 程式仍編得過
inline void pinMode(int, int) {}
inline void digitalWrite(int, int) {}
inline int  digitalRead(int) { return 0; }
inline int  analogRead(int) { return 0; }
inline void analogWrite(int, int) {}

// 多開燈板：學員可在程式裡自己開 Adafruit_NeoPixel，接在主燈板以外的接口（例如燈板 B＝GPIO3）。
// 板子端用真的 Adafruit_NeoPixel；預覽沒有那片燈板，這裡給同名空殼讓同一段程式編得過，預覽只畫主燈板。
// 寫入一律空動作、讀回一律 0；只有 numPixels() 與 Color()（把數字打包）照實回傳。
// 注意：多開的燈板不在函式庫的亮度上限與限流裡。
typedef uint16_t neoPixelType;
#define NEO_RGB    ((0 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_GRB    ((1 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_RGBW   ((3 << 6) | (0 << 4) | (1 << 2) | (2))
#define NEO_GRBW   ((3 << 6) | (1 << 4) | (0 << 2) | (2))
#define NEO_KHZ800 0x0000
#define NEO_KHZ400 0x0100
struct Adafruit_NeoPixel {
  uint16_t n;
  Adafruit_NeoPixel(uint16_t count = 0, int16_t = 6, neoPixelType = NEO_GRB + NEO_KHZ800) : n(count) {}
  void begin() {}
  void show() {}
  void clear() {}
  void fill(uint32_t = 0, uint16_t = 0, uint16_t = 0) {}
  void setBrightness(uint8_t) {}
  void setPixelColor(uint16_t, uint8_t, uint8_t, uint8_t) {}
  void setPixelColor(uint16_t, uint8_t, uint8_t, uint8_t, uint8_t) {}
  void setPixelColor(uint16_t, uint32_t) {}
  uint32_t getPixelColor(uint16_t) const { return 0; }
  uint8_t  getBrightness() const { return 0; }
  uint16_t numPixels() const { return n; }
  bool     canShow() const { return true; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b) { return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b; }
  static uint32_t Color(uint8_t r, uint8_t g, uint8_t b, uint8_t w) { return ((uint32_t)w << 24) | Color(r, g, b); }
  static uint32_t ColorHSV(uint16_t = 0, uint8_t = 255, uint8_t = 255) { return 0; }
  static uint32_t gamma32(uint32_t) { return 0; }
};

// String：Arduino String 的最小可用子集。
// 刻意用固定緩衝而非 std::string——編譯站以 emcc（非 em++）連結，不含 C++ 標準庫；
// 而且堆積配置會讓 wasm 變大、編譯變慢。8×8 動畫用到的字串都很短，63 字元夠用（超過截斷）。
#define BP_STR_CAP 64
struct String {
  char b[BP_STR_CAP];
  unsigned n;
  void assign(const char* v, unsigned len) {
    n = 0;
    if (v) while (n < len && n < BP_STR_CAP - 1 && v[n]) { b[n] = v[n]; n++; }
    b[n] = '\0';
  }
  String() { b[0] = '\0'; n = 0; }
  String(const char* v)   { assign(v, BP_STR_CAP); }
  String(char c)          { b[0] = c; b[1] = '\0'; n = 1; }
  String(int v)           { char t[24]; snprintf(t, sizeof t, "%d", v);  assign(t, BP_STR_CAP); }
  String(long v)          { char t[24]; snprintf(t, sizeof t, "%ld", v); assign(t, BP_STR_CAP); }
  String(unsigned v)      { char t[24]; snprintf(t, sizeof t, "%u", v);  assign(t, BP_STR_CAP); }
  String(double v, int digits = 2) { char t[40]; snprintf(t, sizeof t, "%.*f", digits, v); assign(t, BP_STR_CAP); }
  unsigned    length() const { return n; }
  const char* c_str()  const { return b; }
  char        charAt(unsigned i) const { return i < n ? b[i] : '\0'; }
  char        operator[](unsigned i) const { return charAt(i); }
  int         toInt()   const { return atoi(b); }
  float       toFloat() const { return (float)atof(b); }
  String substring(unsigned a) const { String r; if (a < n) r.assign(b + a, n - a); return r; }
  String substring(unsigned a, unsigned e) const { String r; if (a < n && e > a) r.assign(b + a, e - a); return r; }
  String& operator+=(const String& o) {
    unsigned i = 0;
    while (i < o.n && n < BP_STR_CAP - 1) b[n++] = o.b[i++];
    b[n] = '\0';
    return *this;
  }
  bool operator==(const String& o) const {
    if (n != o.n) return false;
    for (unsigned i = 0; i < n; i++) if (b[i] != o.b[i]) return false;
    return true;
  }
};
inline String operator+(const String& a, const String& b) { String r(a); r += b; return r; }

// Serial：預覽端把輸出送到瀏覽器主控台（emcc 的 stdout 就是 console.log），
// 學員加 Serial.println 除錯時看得到東西，而不是靜默無反應。
struct BPSerial {
  void begin(long = 115200) {}
  void end() {}
  void flush() {}
  int  available() { return 0; }
  int  read() { return -1; }
  void print(const char* v)    { ::printf("%s", v ? v : ""); }
  void print(const String& v)  { ::printf("%s", v.c_str()); }
  void print(char v)           { ::printf("%c", v); }
  void print(int v)            { ::printf("%d", v); }
  void print(unsigned v)       { ::printf("%u", v); }
  void print(long v)           { ::printf("%ld", v); }
  void print(unsigned long v)  { ::printf("%lu", v); }
  void print(double v, int digits = 2) { ::printf("%.*f", digits, v); }
  void println() { ::printf("\n"); }
  template <class T> void println(T v) { print(v); ::printf("\n"); }
  void println(double v, int digits = 2) { print(v, digits); ::printf("\n"); }
  template <class... A> void printf(const char* f, A... a) { ::printf(f, a...); }
  operator bool() const { return true; }
};
static BPSerial Serial;

// JS 把 Web Audio 的取樣寫進這個暫存區，再呼叫 commit 推進環形緩衝
static float bp_in[BP_FFT_N];

inline void bp_audio_poll() {}          // 取樣由 JS 主動推入
#ifdef BP_WAND
// 預覽沒有無線：工具頁的「揮魔杖」按鈕經 bp_wand_wave（wrapper 匯出）直接算一揮，不看名單
inline void bp_wand_press() { bp_wand_count = bp_wand_count + 1; }
#endif
#ifdef BP_LINK
// 預覽沒有無線：送出去沒人收（回 true）、收不到東西。最後送出的那一包記下來給測試核對格式（bp_link_sent_buf）
static uint8_t bp_link_sent[BP_LINK_HEAD + BP_LINK_MAX];
static int     bp_link_sent_n = 0;
inline int  bp_link_id() { return bp_link_me; }
inline bool bp_link_out(const uint8_t* pkt, int n) {
  for (int i = 0; i < n; i++) bp_link_sent[i] = pkt[i];
  bp_link_sent_n = n;
  return true;
}
#endif
#ifdef STRIP
inline void bp_begin()      { clear(); strip.clear(); }
#else
inline void bp_begin()      { clear(); }
#endif

// 預覽沒有 IMU：用模擬的左右搖擺；JS 用 bp_tilt_set（wrapper 匯出）指定時改用指定值
inline void bp_tilt_poll() { if (!bp_tilt_manual) bp_tilt_simulate(bp_now_s); }
inline void bp_tilt_override(float x, float y) { bp_tilt_manual = true; bp_tilt_x = x; bp_tilt_y = y; }

// 預覽沒有旋鈕、按鈕：工具頁的滑桿與按鈕經 bp_input_set 傳進來，每格 loop() 前換算「這一格剛按下」
static bool bp_in_btn[4] = {false, false, false, false};
inline void bp_input_override(float k, bool b1, bool b2, bool b3, bool b4) {
  bp_knob_val = k < 0.0f ? 0.0f : (k > 1.0f ? 1.0f : k);
  bp_in_btn[0] = b1; bp_in_btn[1] = b2; bp_in_btn[2] = b3; bp_in_btn[3] = b4;
}
inline void bp_inputs_poll() {
  const bool d[4] = { bp_in_btn[0], bp_in_btn[1], bp_in_btn[2], bp_in_btn[3] && BP_BTN4_ON };   // PORT C：跟板子一樣不讀按鈕 4
  bp_buttons_update(d);
}

// 預覽沒有蜂鳴器：現在該響的頻率記在 bp_buzz_hz，工具頁每格經 bp_buzzer_hz（wrapper 匯出）讀走、用電腦的喇叭發聲。
// 時間跟動畫用同一個（網頁傳進來的 bp_now_s）
static inline uint32_t bp_clock_ms() { return (uint32_t)(bp_now_s * 1000.0f + 0.5f); }
static inline void bp_buzz_out(float) {}
static inline void bp_buzz_vol_out() {}   // 音量：工具頁每格經 bp_buzzer_level 讀走

// ── 學員用：begin()／show() ─────────────────────────────────────────
// 預覽沒有硬體：begin() 只清畫面；show() 不用送也不用等（網頁每 1/60 秒呼叫一次 loop()，JS 直接讀 bp_fb）。
// 兩個都記下來：wrapper 據此提醒「少了 begin()／show()」或「一次 loop() 呼叫多次 show()」（板子上都會出問題）。
// show() 在一格裡被呼叫太多次＝寫在迴圈裡，預覽會卡死，跟迴圈等時間一樣中止這一格。
static bool bp_begun = false;
static int  bp_shows = 0;                 // 這一次 loop() 呼叫了幾次 show()（wrapper 每格歸零）
#define BP_SHOWS_MAX 1000
inline void begin() { bp_begun = true; bp_buzz_ok = true; bp_begin(); }
inline void show()  { if (++bp_shows > BP_SHOWS_MAX) bp_stuck(2); }

#else
// ===================== 板子版底層 =====================
// ── 固定接線 ─────────────────────────────────────────────────────────
// 學員只在程式裡選燈板（PANEL）與接口（PORT，見檔案開頭）；以下是巴比特燈板 PCB 的固定接線與設定，
// 寫死在這裡。接線設定（BP_COLOR_ORDER，以及檔案前面「燈板接線」的 BP_ROTATE、BP_TRANSPOSE、BP_SERPENTINE）
// 仍可在 #include 前面用 #define 覆寫（燈板接線測試用）；電源上限不行（見檔案開頭）。亮度的預設值 BP_BRIGHTNESS_PCT 在上面「旋鈕、按鈕、亮度」。

// 燈板色序（固定）：8×8 燈板實測 GRB；16×16 先用同一組。燈的排列順序（bp_index）在檔案前面「燈板接線」。
#ifndef BP_COLOR_ORDER
#define BP_COLOR_ORDER NEO_GRB
#endif

// INMP441 麥克風（I²S，固定啟用）。模組的 L/R 腳接 GND＝左聲道，與下方 SLOT 設定一致。
#ifndef BP_AUDIO
#define BP_AUDIO       1    // 0＝不初始化 I²S（沒接麥克風，或腳位另有用途）
#endif
#ifndef BP_I2S_BCLK
#define BP_I2S_BCLK    5    // 模組 SCK
#endif
#ifndef BP_I2S_WS
#define BP_I2S_WS      6    // 模組 WS
#endif
#ifndef BP_I2S_DIN
#define BP_I2S_DIN     7    // 模組 SD
#endif
#define BP_I2S_RATE    16000

// QMI8658C 六軸 IMU（I²C，固定）：PCB 上 SDA→GPIO11、SCL→GPIO12；INT（GPIO13）不使用
#ifndef BP_TILT
#define BP_TILT        1    // 0＝不初始化 IMU，tilt 一律用模擬值
#endif
#ifndef BP_IMU_SDA
#define BP_IMU_SDA     11
#endif
#ifndef BP_IMU_SCL
#define BP_IMU_SCL     12
#endif
// IMU 的哪一軸指向畫面右邊、下面（0＝X、1＝Y、2＝Z）與正負號。PCB 上的 IMU 只有 Y 軸跟麵包板時相反：
// 2026-10-14 PCB 實測「水在上面、轉動方向也反」，兩個現象都是 Y 軸反了造成的，當時誤判成整個轉了 180°、X 也改成 -1；
// 2026-10-16 實測上下對了、轉動方向仍反 → X 改回 1
#ifndef BP_TILT_X_AXIS
#define BP_TILT_X_AXIS 0
#endif
#ifndef BP_TILT_X_SIGN
#define BP_TILT_X_SIGN 1
#endif
#ifndef BP_TILT_Y_AXIS
#define BP_TILT_Y_AXIS 1
#endif
#ifndef BP_TILT_Y_SIGN
#define BP_TILT_Y_SIGN -1
#endif

// 旋鈕（PCB 上的 RV1 B10K）：中間腳 GPIO1（ADC1_CH0），兩端直接接 GND／3V3，順時針電壓變高。
// 學員程式用 knob.value() 讀（0–1）。讀值平滑、加死區（ADC 雜訊不會讓數值一直抖），兩端貼齊 0 與 1；沒讀到旋鈕時停在 0.5。
#ifndef BP_KNOB
#define BP_KNOB        1    // 0＝不讀旋鈕，knob.value() 固定 0.5
#endif
#ifndef BP_KNOB_PIN
#define BP_KNOB_PIN    1
#endif
#ifndef BP_KNOB_INVERT
#define BP_KNOB_INVERT 0    // 1＝反過來（逆時針變大）；旋鈕方向反了就改這個
#endif
#define BP_KNOB_DEADBAND 0.02f     // 讀值變化小於此比例不更新（ADC 雜訊）

// 按鈕：按下接 GND，用晶片內部上拉（PCB 接線表 2026-10-04；按鈕 3、4 是 2026-11 第三版加的）。
// 學員程式用 button1–button4 的 pressed()、clicked()；腳位與「PORT C 時不讀按鈕 4」（BP_BTN4_ON）在檔案前面「旋鈕、按鈕、亮度」。

// 電源與限流：USB 那一端有電腦在通訊＝接電腦（安全模式）；連續 BP_PD_DELAY_MS 都沒有電腦＝PD 供電
// （程式裡沿用 PD 這個名字：第一、二版是 PD 誘騙器模組，第三版拿掉了，指的是接充電器或行動電源）。
// 燈條亮度＝bp_led_bri()（brightness() 的 0–1 × 當下的亮度上限，見上面「旋鈕、按鈕、亮度」）。
// 每格畫面估算電流（bp_est_ma，係數與上限見上面「電流估算」），超過上限就整張等比調暗（只影響燈條輸出）。
// 學員程式不能覆寫（檔案開頭擋下）；先 #undef，被擋下時錯誤訊息只會有那一行
#undef BP_PD_DELAY_MS
#define BP_PD_DELAY_MS 2000   // 開機或拔掉電腦後，連續多久沒有電腦才當成 PD 供電

// 腳位衝突在編譯期就擋下：I²S、I²C 會把腳位接管走，燈板就不會亮
#if BP_AUDIO && (BP_PIN == BP_I2S_BCLK || BP_PIN == BP_I2S_WS || BP_PIN == BP_I2S_DIN)
#error "燈板腳位與麥克風 I2S 腳位衝突"
#endif
#if BP_AUDIO && (BP_I2S_BCLK == BP_I2S_WS || BP_I2S_BCLK == BP_I2S_DIN || BP_I2S_WS == BP_I2S_DIN)
#error "麥克風 I2S 的三支腳位不能重複"
#endif
#if BP_TILT && (BP_PIN == BP_IMU_SDA || BP_PIN == BP_IMU_SCL)
#error "燈板腳位與 IMU 的 I2C 腳位衝突"
#endif
#if BP_KNOB && BP_PIN == BP_KNOB_PIN
#error "燈板腳位與旋鈕腳位衝突"
#endif
#if BP_PIN == BP_BTN1_PIN || BP_PIN == BP_BTN2_PIN || BP_PIN == BP_BTN3_PIN
#error "燈板腳位與按鈕腳位衝突"
#endif
#if BP_PIN == BP_BUZZER_PIN
#error "燈板腳位與蜂鳴器腳位衝突"
#endif

static Adafruit_NeoPixel bp_strip(BP_N, BP_PIN, BP_COLOR_ORDER + NEO_KHZ800);   // 主燈板（名字是早期取的；學員的燈條是下面的 bp_line_*）
#ifdef STRIP
// ── 燈條的送出（學員程式的 #define STRIP）─────────────────────────────────
// 燈條不經過 Adafruit_NeoPixel，自己開一個 RMT 通道送。原因：Adafruit_NeoPixel 在 ESP32 上所有實體共用一個通道，
// 換一支腳送就把通道拆掉再建（它的 esp.c espShow）。燈板、燈條每一格輪流送＝每秒拆建 120 次，被拆掉的那支腳在下一格之前
// 沒有人驅動（訊號線浮接），燈可能亂閃，也白花時間。這裡燈條的通道開機建一次就一直留著；燈板照舊用 Adafruit_NeoPixel
// （只剩它一個在用，它的通道也就不會被拆）。ESP32-S3 有 4 個傳送通道，燈板、燈條各用一個。
// 時序跟 Adafruit 的一樣：通道時脈 10 MHz（一格 0.1 微秒）；0＝高 0.4、低 0.8 微秒，1＝高 0.8、低 0.4 微秒。
// 每顆送哪三個位元組（色序、亮度、限流的調暗）是兩端共用的 bp_strip_bytes，見上面「電流估算」。
// 用的是 ESP32 開發板套件 3.x 的 RMT 介面（rmtInit 四個參數的那一版）；工具的編譯站是 3.x，用 Arduino IDE 編匯出的資料夾時套件太舊就在這裡擋下
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR < 3
#error "燈條（#define STRIP）需要 3.0 以上的 esp32 開發板套件：請在 Arduino IDE 的「開發板管理員」把 esp32 更新到最新版"
#endif
static_assert(NEO_GRB == 0x52 && NEO_RGB == 0x06, "BP_STRIP_COLOR_ORDER 用的是 Adafruit 的 NEO_ 編碼");
static rmt_data_t bp_line_sym[BP_STRIP_N * 24];   // 每顆 24 個位元，一個位元一筆
static bool    bp_line_ok = false;           // 通道有沒有開成功（沒有的話燈條不亮，其他照常）
static uint8_t bp_sbri = 0;                  // 燈條目前的亮度（0–255）
inline void bp_line_begin() {
  bp_line_ok = rmtInit(BP_STRIP_PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);
}
// k＝限流的等比係數（1＝不用調暗）。只調輸出、不改 bp_sfb（學員的 strip.fade() 還要讀它）
inline void bp_line_show(float k) {
  if (!bp_line_ok) return;
  int n = 0;
  for (int i = 0; i < BP_STRIP_N; i++) {
    uint8_t v[4] = {0, 0, 0, 0};             // 多留一格：色序寫錯（指到第 4 個）也不會寫到別的地方
    bp_strip_bytes(bp_sfb[i], k, bp_sbri, BP_STRIP_COLOR_ORDER, v);
    for (int j = 0; j < 3; j++)
      for (int bit = 7; bit >= 0; bit--) {
        const bool one = (v[j] >> bit) & 1;
        bp_line_sym[n].level0 = 1; bp_line_sym[n].duration0 = one ? 8 : 4;
        bp_line_sym[n].level1 = 0; bp_line_sym[n].duration1 = one ? 4 : 8;
        n++;
      }
  }
  rmtWrite(BP_STRIP_PIN, bp_line_sym, n, RMT_WAIT_FOR_EVER);   // 等送完才回來（60 顆 1.7 毫秒）
}
#endif
static I2SClass bp_i2s;
static bool bp_i2s_ok = false;

// ── 電源與限流 ───────────────────────────────────────────────────────
static bool     bp_on_pd = false, bp_no_host = false;
static uint32_t bp_no_host_ms = 0;
static uint8_t  bp_bri = 0;                  // 燈條目前的亮度（0–255）

// USB 那一端有沒有電腦：電腦每毫秒會送一個 USB 訊框，行動電源與 PD 誘騙器不會
inline bool bp_host_present() {
#if SOC_USB_SERIAL_JTAG_SUPPORTED
  return HWCDC::isPlugged();
#else
  return true;                               // 判斷不了就當作接電腦（安全模式）
#endif
}

// 有電腦就立刻回安全模式；連續 BP_PD_DELAY_MS 都沒有電腦才換成 PD 的上限
inline void bp_power_update() {
  if (bp_host_present()) { bp_on_pd = false; bp_no_host = false; }
  else if (!bp_no_host) { bp_no_host = true; bp_no_host_ms = millis(); }
  else if (millis() - bp_no_host_ms >= BP_PD_DELAY_MS) bp_on_pd = true;
  uint8_t bri = (uint8_t)bp_led_bri(bp_bright, bp_on_pd);  // bp_bright 由 brightness() 限制在 0–1
  if (bri != bp_bri) { bp_strip.setBrightness(bri); bp_bri = bri; }
#ifdef STRIP
  bp_sbri = (uint8_t)bp_led_bri(bp_strip_bright(), bp_on_pd);        // 燈條：自己的亮度、同一組電源上限
#endif
}

inline void bp_show() {
  bp_power_update();
  // 估算這格畫面的電流，超過上限就整張等比調暗（係數與上限見上面「電流估算」）
  float sum = 0;
  for (int i = 0; i < BP_N; i++) sum += bp_fb[i].r + bp_fb[i].g + bp_fb[i].b;
  float est = bp_est_ma(sum, bp_bri);
#ifdef STRIP
  float ssum = 0;
  for (int i = 0; i < BP_STRIP_N; i++) ssum += bp_sfb[i].r + bp_sfb[i].g + bp_sfb[i].b;
  est += bp_strip_ma(ssum, bp_sbri);         // 燈條跟燈板共用上限：一起估、一起調暗
#endif
  float k = bp_limit_k(est, bp_on_pd);
  for (int y = 0; y < BP_H; y++)
    for (int x = 0; x < BP_W; x++) {
      Color c = bp_fb[y * BP_W + x];
      if (k < 1.0f) c = dim(c, k);           // 只調輸出、不改 bp_fb（學員的 fade() 還要讀它）
      bp_strip.setPixelColor(bp_index(x, y), bp_strip.Color(c.r, c.g, c.b));
    }
  bp_strip.show();
#ifdef STRIP
  bp_line_show(k);
#endif
}

// 每格畫面把 I²S DMA 裡的新資料搬進環形緩衝。
// INMP441 是 24-bit 左對齊在 32-bit 槽裡 → 右移 8 位取回 24-bit，再除以 2^23。
inline void bp_audio_poll() {
  if (!BP_AUDIO || !bp_i2s_ok) return;
  static int32_t buf[256];                       // 16kHz 下約 16ms，剛好一格畫面
  size_t got = bp_i2s.readBytes((char *)buf, sizeof(buf));
  int n = (int)(got / sizeof(int32_t));
  for (int i = 0; i < n; i++)
    bp_audio_push((float)(buf[i] >> 8) / 8388608.0f);
}

// ── IMU（QMI8658C）─────────────────────────────────────────────────
// 初始化照 2026-10-05 麵包板實測（技術_IMU沙漏測試 v2）：軟體重置後寫入設定並讀回確認、
// 等感測器真的出數值才用（設定好之後約 0.13 秒內讀到的都是 0）、每秒確認設定還在。
static uint8_t  bp_imu_addr = 0;
static bool     bp_imu_cfg = false, bp_imu_live = false;
static uint32_t bp_imu_check_ms = 0;

inline void bp_imu_write(uint8_t reg, uint8_t val) {
  Wire.beginTransmission(bp_imu_addr);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

inline bool bp_imu_read(uint8_t reg, uint8_t* buf, int n) {
  Wire.beginTransmission(bp_imu_addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((uint16_t)bp_imu_addr, (size_t)n, true) != (size_t)n) return false;
  for (int i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

// 冷開機時晶片可能還在重置，寫進去的值會被蓋掉，所以讀回確認、最多試 3 次
inline bool bp_imu_config() {
  for (int k = 0; k < 3; k++) {
    bp_imu_write(0x60, 0xB0);                  // 軟體重置，等 0x4D 出現 0x80（讀不到或讀到 0xFF 都不算）
    uint32_t t0 = millis();
    delay(15);
    uint8_t r = 0;
    while (millis() - t0 < 100) {
      if (bp_imu_read(0x4D, &r, 1) && r != 0xFF && (r & 0x80)) break;
      delay(5);
    }
    delay(10);
    bp_imu_write(0x02, 0x40);   // CTRL1：位址自動遞增、低位元組在前
    bp_imu_write(0x03, 0x16);   // CTRL2：加速度 ±4g、112 Hz
    bp_imu_write(0x04, 0x56);   // CTRL3：陀螺儀 ±512 dps、112 Hz
    bp_imu_write(0x08, 0x03);   // CTRL7：開加速度與陀螺儀
    uint8_t c1 = 0, c2 = 0, c7 = 0;
    if (bp_imu_read(0x02, &c1, 1) && bp_imu_read(0x03, &c2, 1) && bp_imu_read(0x08, &c7, 1) &&
        (c1 & 0x41) == 0x40 && c2 == 0x16 && (c7 & 0x03) == 0x03) return true;
    delay(50);
  }
  return false;
}

inline void bp_tilt_begin() {
#if BP_TILT
  Wire.begin(BP_IMU_SDA, BP_IMU_SCL, 400000);
  const uint8_t addrs[2] = {0x6B, 0x6A};       // 模組的 AD0 沒接時是 0x6B
  for (uint8_t a : addrs) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) { bp_imu_addr = a; break; }
  }
  if (!bp_imu_addr) return;                    // 沒接 IMU：tilt 用模擬值，不擋開機
  uint8_t id = 0;
  if (!bp_imu_read(0x00, &id, 1) || id != 0x05) { bp_imu_addr = 0; return; }   // WHO_AM_I 不是 QMI8658
  bp_imu_cfg = bp_imu_config();
  bp_imu_check_ms = millis();
#endif
}

inline void bp_tilt_poll() {
#if BP_TILT
  if (bp_imu_addr && bp_imu_cfg) {
    uint8_t b[6];
    if (bp_imu_read(0x35, b, 6)) {               // 加速度 XYZ，低位元組在前
      float a[3];
      for (int i = 0; i < 3; i++) a[i] = (int16_t)(b[2 * i + 1] << 8 | b[2 * i]) * (4.0f / 32768);
      if (sqrtf(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) > 0.3f) bp_imu_live = true;
      if (bp_imu_live) {
        // 加速度計靜止時量到的是「向上」1g，重力是它的反方向
        const float tx = -BP_TILT_X_SIGN * a[BP_TILT_X_AXIS], ty = -BP_TILT_Y_SIGN * a[BP_TILT_Y_AXIS];
        bp_tilt_x = bp_hold_tilt_x(tx, ty);
        bp_tilt_y = bp_hold_tilt_y(tx, ty);
      }
    }
  }
  if (bp_imu_addr && millis() - bp_imu_check_ms >= 1000) {   // 每秒確認設定還在；不見了代表 IMU 被重置過
    bp_imu_check_ms = millis();
    uint8_t c7 = 0;
    if (!bp_imu_cfg || (bp_imu_read(0x08, &c7, 1) && (c7 & 0x03) != 0x03)) {
      bp_imu_live = false;
      bp_imu_cfg = bp_imu_config();
    }
  }
  bp_tilt_ok = bp_imu_addr && bp_imu_cfg && bp_imu_live;
#endif
  if (!bp_tilt_ok) bp_tilt_simulate(millis() / 1000.0f);
}

// ── 旋鈕 ───────────────────────────────────────────────────────────
// 舊板子可能沒焊旋鈕：沒裝時 GPIO1 浮接、讀值亂跳。先用內部上拉、下拉各讀一次——
// 浮接的腳會跟著上拉讀到 HIGH、跟著下拉讀到 LOW；裝了旋鈕由旋鈕決定電位，兩次讀到一樣。
// 旋鈕剛好停在讀值的交界附近時可能誤判成沒裝，所以沒裝的狀態每秒再判斷一次，轉一下就接上。
static bool     bp_knob_on = false;
static float    bp_knob_pos = 0.5f;          // 平滑後的旋鈕位置 0–1（knob.value() 是再加上死區的 bp_knob_val）
static uint32_t bp_knob_check_ms = 0;

static bool bp_knob_detect() {
  pinMode(BP_KNOB_PIN, INPUT_PULLUP);
  delayMicroseconds(300);
  int up = digitalRead(BP_KNOB_PIN);
  pinMode(BP_KNOB_PIN, INPUT_PULLDOWN);
  delayMicroseconds(300);
  int dn = digitalRead(BP_KNOB_PIN);
  pinMode(BP_KNOB_PIN, INPUT);
  return !(up == HIGH && dn == LOW);
}

static float bp_knob_read() {
  float raw = analogRead(BP_KNOB_PIN) / 4095.0f;
  return BP_KNOB_INVERT ? 1.0f - raw : raw;
}

static void bp_knob_attach() {
  bp_knob_on = true;
  analogReadResolution(12);
  bp_knob_pos = bp_knob_val = bp_knob_read();
  if (Serial) Serial.println("[knob] 有接旋鈕");
}

inline void bp_knob_begin() {
#if BP_KNOB
  bp_knob_check_ms = millis();
  if (bp_knob_detect()) bp_knob_attach();
  else if (Serial) Serial.println("[knob] 沒接旋鈕，knob.value() 固定 0.5");
#endif
}

inline void bp_knob_poll() {
#if BP_KNOB
  if (!bp_knob_on) {
    if (millis() - bp_knob_check_ms < 1000) return;
    bp_knob_check_ms = millis();
    if (!bp_knob_detect()) return;
    bp_knob_attach();
  }
  bp_knob_pos += (bp_knob_read() - bp_knob_pos) * 0.1f;                       // 平滑
  if (bp_knob_pos < BP_KNOB_DEADBAND) bp_knob_val = 0.0f;                      // 轉到底就是 0、轉到頂就是 1
  else if (bp_knob_pos > 1.0f - BP_KNOB_DEADBAND) bp_knob_val = 1.0f;
  else if (fabsf(bp_knob_pos - bp_knob_val) >= BP_KNOB_DEADBAND) bp_knob_val = bp_knob_pos;   // 死區
#endif
}

// ── 按鈕 ───────────────────────────────────────────────────────────
// 每格畫面讀一次（約 17 ms）。按鈕接觸的瞬間會彈跳幾毫秒：連續兩格讀到一樣才算數，按一次就不會被算成兩次。
static bool bp_btn_raw[4] = {false, false, false, false};    // 上一格讀到的原始狀態
static const uint8_t BP_BTN_PINS[4] = { BP_BTN1_PIN, BP_BTN2_PIN, BP_BTN3_PIN, BP_BTN4_PIN };
// 這顆按鈕讀不讀：按鈕 4 的腳被拿去當燈板 C 接口時不讀（一律當成沒按）
static inline bool bp_btn_used(int i) { return i != 3 || BP_BTN4_ON; }

inline void bp_buttons_begin() {
  for (int i = 0; i < 4; i++) if (bp_btn_used(i)) pinMode(BP_BTN_PINS[i], INPUT_PULLUP);
  delayMicroseconds(50);
  for (int i = 0; i < 4; i++)                                 // 開機時按著不算「按了一下」
    bp_btn_raw[i] = bp_btn_down[i] = bp_btn_used(i) && digitalRead(BP_BTN_PINS[i]) == LOW;
}

inline void bp_buttons_poll() {
  bool d[4];
  for (int i = 0; i < 4; i++) {
    const bool raw = bp_btn_used(i) && digitalRead(BP_BTN_PINS[i]) == LOW;
    d[i] = raw == bp_btn_raw[i] ? raw : bp_btn_down[i];
    bp_btn_raw[i] = raw;
  }
  bp_buttons_update(d);
}

// ── 蜂鳴器 ─────────────────────────────────────────────────────────
// GPIO10 → 100Ω → 蜂鳴器（42Ω 線圈）→ 地。用 LEDC（硬體產生的方波）出聲：設定好頻率就自己一直送，不佔程式的時間。
// 不響的時候腳位一定要是低電位（或沒在輸出）：線圈直接通著 3.3 V 會一直流 23 mA、發熱又沒有聲音。
//   ledcWriteTone(腳位, 0) 把佔空比設成 0＝維持低電位；還沒叫它響過之前腳位沒有輸出，也沒有電流。
// 有沒有蜂鳴器：開內部上拉（約 45 kΩ）讀一次——有蜂鳴器的話，線圈加電阻（142Ω）把腳位拉到地，讀到 LOW；
//   沒有的板子（第一、二版那支腳是空的排針）或沒焊好，讀到 HIGH。讀的時候只流 0.07 mA，聽不到。
static inline uint32_t bp_clock_ms() { return millis(); }
static inline void bp_buzz_out(float hz) {
  const uint32_t f = (uint32_t)(hz + 0.5f);
  if (f == 0) { ledcWriteTone(BP_BUZZER_PIN, 0); return; }      // 還沒接上 LEDC 時這行什麼都不做
  // 換頻率用 ledcChangeFrequency（不動佔空比）、再設成音量對應的佔空比。不用 ledcWriteTone：它每次都把佔空比設回一半（最大聲），
  // 小音量時每個音的開頭會先爆一下。
  // 腳位還沒接上 LEDC（第一次響，或程式另外用過 noTone() 把它放開了）：ledcChangeFrequency 回 0，接上（剛接上佔空比是 0）再設
  if (ledcChangeFrequency(BP_BUZZER_PIN, f, 10) == 0 && !ledcAttach(BP_BUZZER_PIN, f, 10)) return;
  ledcWrite(BP_BUZZER_PIN, bp_buzz_duty_of(bp_buzz_vol));
}
// 正在響的時候音量變了：只換佔空比（重設頻率會讓波形斷一下，每一格都調音量的淡入淡出會聽到雜音）
static inline void bp_buzz_vol_out() { ledcWrite(BP_BUZZER_PIN, bp_buzz_duty_of(bp_buzz_vol)); }
inline void bp_buzzer_begin() {
  pinMode(BP_BUZZER_PIN, INPUT_PULLUP);
  delayMicroseconds(300);
  bp_buzz_ok = digitalRead(BP_BUZZER_PIN) == LOW;
  pinMode(BP_BUZZER_PIN, INPUT);                               // 放開：經蜂鳴器接地，沒有電流
  // 程式在 begin() 之前就叫它響了（開機音）：上面的 pinMode 會把腳位從 LEDC 拆下來，這裡照原本的頻率接回去
  if (bp_buzz_hz > 0.0f) bp_buzz_out(bp_buzz_hz);
}

#ifdef BP_WAND
// ── 魔杖：無線接收（板子）─────────────────────────────────────────────
// 收到封包的函式在無線那邊的工作裡跑：只做判斷和記數，要印的東西記下來，主程式每格印（bp_wand_report）
static volatile uint8_t bp_wand_evt = 0;       // 還沒印的事件：0＝沒有、1＝新的一揮、3＝不在名單上的魔杖揮了
static uint8_t bp_wand_evt_mac[6];
static int     bp_wand_evt_rssi = 0;
static void bp_wand_note(const esp_now_recv_info_t* info, int r) {
  if (r != 1 && r != 3) return;
  for (int i = 0; i < 6; i++) bp_wand_evt_mac[i] = info->src_addr[i];
  bp_wand_evt_rssi = info->rx_ctrl ? info->rx_ctrl->rssi : 0;
  bp_wand_evt = (uint8_t)r;
}
#endif

#ifdef BP_LINK
// ── 燈板互傳（板子）────────────────────────────────────────────────
// 自己的編號：晶片的 MAC 算配對碼（跟無線上傳同一個算法、同一個 MAC），第一次問的時候讀
inline int bp_link_id() {
  if (bp_link_me < 0) {
    uint8_t mac[6];
    esp_efuse_mac_get_default(mac);     // 跟 esptool 印出來的順序一樣（無線上傳的 bp_ota_mode 也是讀這個）
    bp_link_me = (int)bp_ota_pair_num(mac);
  }
  return bp_link_me;
}
static const uint8_t bp_link_bcast[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
// 廣播出去：ESP-NOW 只是排進送出的佇列，馬上回來；佇列滿了（一格送太多包）回 false，這一包就不送了
inline bool bp_link_out(const uint8_t* pkt, int n) {
  return bp_link_ok && esp_now_send(bp_link_bcast, pkt, (size_t)n) == ESP_OK;
}
// 每格畫面：收件匣滿了丟掉的包數，每秒最多印一行
inline void bp_link_report() {
  static uint32_t told = 0, lastMs = 0;
  const uint32_t d = bp_link_drop;
  if (d == told || !Serial) return;
  const uint32_t now = (uint32_t)millis();
  if (told != 0 && now - lastMs < 1000u) return;
  Serial.printf("[link] 收件匣滿了（%d 包），丟掉最舊的 %lu 包：每一格都要用 while (link.read(…)) 把收到的讀完\n",
                BP_LINK_BOX, (unsigned long)(d - told));
  told = d;
  lastMs = now;
}
#endif

#ifdef BP_RADIO
// ── 無線（魔杖、互傳共用，板子）：只開一次，同一個頻道，收到的封包交給 bp_radio_take 分給兩邊 ─────────
// 收到封包的函式在無線那邊的工作裡跑：收到的時間在這裡記（互傳的 link.at()），不是主程式讀的時候
static void bp_radio_recv(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
  int w = 0;
  bp_radio_take(info->src_addr, data, len, (uint32_t)millis(), &w);
#ifdef BP_WAND
  bp_wand_note(info, w);
#endif
}
inline void bp_radio_begin() {
  WiFi.mode(WIFI_STA);                          // 不連任何基地台，只是把無線打開
  esp_wifi_set_ps(WIFI_PS_NONE);                // 一直開著接收：魔杖只喊三聲、別的燈板隨時會送，睡著就聽不到
  esp_wifi_set_channel(BP_RADIO_CHANNEL, WIFI_SECOND_CHAN_NONE);
  const bool ok = esp_now_init() == ESP_OK && esp_now_register_recv_cb(bp_radio_recv) == ESP_OK;
#ifdef BP_WAND
  bp_wand_ok = ok;
#endif
#ifdef BP_LINK
  // 廣播要先把「所有人」（FF:FF:FF:FF:FF:FF）加進名單；頻道 0＝用現在的頻道（上面設的 1），不加密
  esp_now_peer_info_t peer;
  memset(&peer, 0, sizeof(peer));
  for (int i = 0; i < 6; i++) peer.peer_addr[i] = 0xFF;
  peer.channel = 0;
  peer.ifidx = WIFI_IF_STA;
  peer.encrypt = false;
  bp_link_ok = ok && esp_now_add_peer(&peer) == ESP_OK;
  if (Serial) {
    if (!bp_link_ok) Serial.println("[link] ✗ 無線沒有開成功：收不到也送不出去");
    else Serial.printf("[link] 房間「%s」，這一片的編號 %04d（頻道 %d）\n", bp_link_txt, bp_link_id(), BP_RADIO_CHANNEL);
  }
#endif
  (void)ok;
}
#endif

#ifdef BP_WAND
inline void bp_wand_begin() {
  bp_wand_parse();
  if (!Serial) return;
  if (!bp_wand_ok) { Serial.println("[wand] ✗ 無線沒有開成功，收不到魔杖"); return; }
  if (bp_wand_bad) Serial.println("[wand] ✗ 程式開頭的 WAND 有看不懂的編號：一支魔杖是 12 個字，像 A1:B2:C3:D4:E5:F6，幾支用逗號隔開");
  if (bp_wand_n == 0 && !bp_wand_bad) Serial.println("[wand] 等魔杖：任何一支魔杖揮了都算。揮一下會印出它的編號，貼到程式開頭的 WAND 就只認它");
  else Serial.printf("[wand] 等魔杖：只認名單上的 %d 支\n", bp_wand_n);
}
// 每格畫面：有魔杖揮了就印一行（它的編號和訊號強度）；不在名單上的同一支 2 秒內只印一次
inline void bp_wand_report() {
  const uint8_t e = bp_wand_evt;
  if (!e) return;
  bp_wand_evt = 0;
  if (!Serial) return;
  static uint8_t lastMac[6];
  static uint32_t lastMs = 0;
  const uint32_t now = (uint32_t)millis();
  if (e == 3 && bp_wand_same(lastMac, bp_wand_evt_mac) && now - lastMs < 2000u) return;
  for (int i = 0; i < 6; i++) lastMac[i] = bp_wand_evt_mac[i];
  lastMs = now;
  const uint8_t* a = bp_wand_evt_mac;
  Serial.printf("[wand] 魔杖 %02X:%02X:%02X:%02X:%02X:%02X 揮了一下（訊號 %d）%s\n", a[0], a[1], a[2], a[3], a[4], a[5], bp_wand_evt_rssi,
                e == 3 ? "：不在 WAND 的名單上，沒有反應。要認它就把這串編號貼進程式開頭的 WAND" : "");
}
#endif

#if defined(BP_OTA) || defined(BP_OTA_APP)
// ── 無線上傳（試做）：一段式的更新模式與兩段式的學員作品共用 ───────────────────────
#define BP_OTA_HOLD_MS    300             // 按鈕 1 要一直按著多久才算「按住開機」（擋雜訊）

// 新程式什麼時候算換好：一開機就算（Arduino 核心預設的做法，esp32-hal-misc.c 的 initArduino() 在 setup() 之前就確認）。
// 原本做過「跑滿 10 秒才確認、10 秒內重開就退回上一版」（蓋掉核心的 verifyRollbackLater()），巴特 2026-12-08 定：不要——
// 開機程式分不出「當掉」和「10 秒內被拔電」，好好的作品也會被退回去。作品當掉就按住按鈕 1 插電進更新模式（這個檢查在學員的程式之前）

// 開機時按鈕 1 有沒有一直按著（bp_buttons_begin 剛讀過一次）：要連續 BP_OTA_HOLD_MS 都讀到按著，碰一下、雜訊都不算
inline bool bp_ota_held() {
  if (!bp_btn_down[0]) return false;
  const uint32_t t0 = millis();
  while (millis() - t0 < BP_OTA_HOLD_MS) {
    if (digitalRead(BP_BTN1_PIN) != LOW) return false;
    delay(5);
  }
  return true;
}
#endif

#ifdef BP_OTA_APP
// ── 無線上傳（兩段式）：學員作品這一側 ──────────────────────────────────────
// 作品裡沒有 Wi-Fi：開機按住按鈕 1 → 找 factory 分割（更新程式）→ 設成下次開機用它（對 factory 會清掉 otadata）→ 重開，
// 就進了更新程式的更新模式。用種類找、不寫死位址：作品在前面（2026-12-09 起，factory 在 0x270000）或舊的排法（factory 在 0x10000）都找得到。
// 找不到 factory（分割表裡沒有：用舊的編譯站、或用 Arduino IDE 從沒有 partitions.csv 的草稿上傳過）就照常跑作品
inline void bp_ota_app_jump() {
  if (!bp_ota_held()) return;
  const esp_partition_t* f = esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_APP_FACTORY, NULL);
  if (!f) {
    if (Serial) Serial.println("[ota] 燈板裡沒有更新程式（分割表裡沒有）：請用 Babit 工具 USB 上傳一次，之後按住按鈕 1 開機才會進更新模式");
    return;
  }
  const esp_err_t e = esp_ota_set_boot_partition(f);
  if (e != ESP_OK) {
    if (Serial) Serial.printf("[ota] 切不到更新程式（%s）：照常跑作品\n", esp_err_to_name(e));
    return;
  }
  if (Serial) { Serial.println("[ota] 切到更新程式，重新開機"); Serial.flush(); }
  ESP.restart();
}
#endif

#ifdef BP_OTA
// ── 無線上傳（試做）：更新模式（板子）──────────────────────────────────────
// 開機時按住按鈕 1 → 更新模式：連 Wi-Fi，用配對碼去置物櫃（BP_OTA_URL）問有沒有新程式，有就下載、寫進沒在用的那個程式槽、重開。
// 不會自己離開（2026-12-24 巴特定：無線上傳比較好上）：一直等到有新程式，或重新開機。約定（網址、燈號、NVS）在 docs/ota-mvp-contract.md。
// 兩段式的更新程式（BP_OTA_UPDATER）：開機直接進來，不用按按鈕；下載的作品寫進 ota_0（從 factory 跑時核心的 Update 自己挑 ota_0）。
// 一進來就先把下次開機改回 ota_0 的作品（有能開機的作品才改，見 bp_ota_app_ready）：拔電再插就回到作品，不用等。
// 分兩個工作：網路（連線、問、下載，會卡住好幾秒）在另一個工作裡跑；這裡（主程式）每 20 毫秒畫一格、讀序列埠，畫面才不會頓、
// 老師從序列埠送 Wi-Fi 設定時也一直收得到。兩邊只靠下面幾個變數溝通。
#ifndef BP_OTA_URL
#error "bp_ota_config.h 要有一行 #define BP_OTA_URL \"https://…\"（置物櫃的網址，結尾不帶 /）"
#endif
#define BP_OTA_POLL_MS    3000            // 多久問一次 meta（約定）
#define BP_OTA_JOIN_MS    15000           // 連一組 Wi-Fi 最多等多久
#define BP_OTA_HTTP_MS    8000            // 問置物櫃（meta、progress）最多等多久
#define BP_OTA_READ_MS    15000           // 下載時多久沒收到東西就當成斷了
#define BP_OTA_LINE_MAX   2048            // 序列埠一行最長（10 組 Wi-Fi 用 \u 寫中文也夠）
#define BP_OTA_TRIES      3               // 同一份新程式下載失敗幾次就不再試（等置物櫃換一份）
#define BP_OTA_DIM        0.25f           // 整塊調暗：更新模式時的亮度（照樣乘電源的上限；接電腦時本來就很暗，見 bp_led_bri）
static_assert(WIFI_REASON_NO_AP_FOUND == 201 && WIFI_REASON_AUTH_FAIL == 202 && WIFI_REASON_HANDSHAKE_TIMEOUT == 204 &&
              WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT == 15 && WIFI_REASON_MIC_FAILURE == 14 && WIFI_REASON_NO_AP_FOUND_W_COMPATIBLE_SECURITY == 210 &&
              WIFI_REASON_NO_AP_FOUND_IN_AUTHMODE_THRESHOLD == 211 && WIFI_REASON_NO_AP_FOUND_IN_RSSI_THRESHOLD == 212,
              "Wi-Fi 斷線原因的編號跟 bp_ota_reason_kind 寫的不一樣（ESP32 核心改版了？）");

// ── 兩個工作之間共用的狀態 ──
static volatile int      bp_ota_state = BP_OTA_SCANNING;   // 狀態列現在顯示哪一種
static volatile int      bp_ota_pct = 0;                   // 下載了幾 %
static volatile bool     bp_ota_stop = false;              // 主程式 → 網路：收工（2026-12-24 起更新模式不會自己離開，沒有人設它）
static volatile bool     bp_ota_reload = false;            // 主程式 → 網路：收到新的 Wi-Fi 設定，重新找、重新連
static volatile bool     bp_ota_busy = false;              // 網路 → 主程式：正在下載
static volatile bool     bp_ota_reboot = false;            // 網路 → 主程式：換好了，重開
static volatile bool     bp_ota_ended = false;             // 網路 → 主程式：網路的工作結束了（Wi-Fi 已經關掉）
// 寫 flash 跟送燈板資料互相排開（巴特 2026-12-09 拍到：無線上傳下載的那幾秒燈板整片亂閃）。寫 flash 時 CPU 會暫停幾毫秒，
// 剛好正在送給燈珠的資料就斷掉，後面的燈讀到亂的：半片變色、整片全白（全白還會瞬間吃很大的電）、整片暗掉。
// 兩邊拿同一把鎖：網路那邊每次動 flash（Update.begin／write／end）之前拿，主程式送燈板資料（bp_ota_show）之前拿，誰先拿到另一邊就等它做完。
// 寫一塊約幾毫秒、送一次燈板約 8 毫秒，互相等不會讓下載或畫面明顯變慢
static SemaphoreHandle_t bp_ota_flash_mx = NULL;
inline void bp_ota_flash_lock()   { if (bp_ota_flash_mx) xSemaphoreTake(bp_ota_flash_mx, portMAX_DELAY); }
inline void bp_ota_flash_unlock() { if (bp_ota_flash_mx) xSemaphoreGive(bp_ota_flash_mx); }
inline void bp_ota_show() { bp_ota_flash_lock(); bp_show(); bp_ota_flash_unlock(); }
// 下載期間燈板不自己重畫（巴特 2026-12-09：只把寫 flash 排開還是會閃）。壞掉的那幾格是「送到一半斷掉，後面的燈全部變成剛剛那個顏色」：
// 送給燈珠的資料要一小段一小段即時補進去，下載時（一直收資料、解密）補的動作會被拖慢，一慢就壞。所以改成：
// 下載中主程式不再每 20 毫秒重畫（bp_ota_hold），只有網路那邊停下來的時間點——開始下載前、每 25%——叫它畫一格（bp_ota_sync_frame），
// 等它畫完才繼續收資料。停住的那一格會留幾百毫秒，所以連送兩次，萬一第一次壞了馬上蓋掉。下載期間送了幾次記在 bp_ota_frames（回報給工具頁）
static volatile bool     bp_ota_hold = false;              // 網路 → 主程式：下載中，燈板不要自己重畫
static volatile bool     bp_ota_draw_req = false;          // 網路 → 主程式：我現在停著，畫一格
static volatile uint32_t bp_ota_frames = 0;                // 下載期間送了幾次燈板資料
inline void bp_ota_sync_frame() {
  bp_ota_draw_req = true;
  const uint32_t t0 = millis();
  while (bp_ota_draw_req && millis() - t0 < 300) vTaskDelay(pdMS_TO_TICKS(2));   // 主程式畫完會放下來；它沒回應也不能卡住下載
}
static volatile uint32_t bp_ota_fail_until = 0;            // 下載失敗：這個時間之前狀態列顯示紅色左右輪流閃
static volatile int      bp_ota_reason = 0;                // 最近一次 Wi-Fi 斷線的原因（Wi-Fi 的事件裡寫）
static volatile int      bp_ota_drops = 0;                 // 這次連線斷了幾次
static BPOtaNet          bp_ota_nets[BP_OTA_MAX_NETS];     // 存好的 Wi-Fi（主程式收到新的就換掉；網路那邊用之前先複製一份）
static int               bp_ota_net_n = 0;
static SemaphoreHandle_t bp_ota_lock = 0;
static char              bp_ota_code[5] = "0000";          // 現在用的配對碼（畫面、去置物櫃都用它）：改過就是改過的那個。主程式改、要拿 bp_ota_lock
static char              bp_ota_auto[5] = "0000";          // 晶片序號算的配對碼
static bool              bp_ota_custom = false;            // 現在用的是改過的號碼
static char              bp_ota_chip[9] = "";              // 晶片序號的雜湊（bp_ota_chip_hash）

// ── Wi-Fi 名稱與密碼：NVS 命名空間 bpwifi（約定），鍵 nets＝BPOtaNet 一筆一筆接起來（最多 10 筆，每筆 98 個位元組）──
// 存在 NVS（0x9000–0xE000）：USB 上傳在無線版開著時分兩段寫、不碰這一段，無線更新只寫程式槽，都不會清掉
inline int bp_ota_load(BPOtaNet* nets) {
  Preferences pr;
  if (!pr.begin("bpwifi", true)) return 0;        // 從來沒存過：命名空間還不存在
  const size_t len = pr.getBytesLength("nets");
  int n = 0;
  if (len && len % sizeof(BPOtaNet) == 0 && len <= sizeof(BPOtaNet) * BP_OTA_MAX_NETS) {
    pr.getBytes("nets", nets, len);
    n = (int)(len / sizeof(BPOtaNet));
    for (int i = 0; i < n; i++) { nets[i].ssid[32] = 0; nets[i].pass[64] = 0; }
  }
  pr.end();
  return n;
}
inline bool bp_ota_save(const BPOtaNet* nets, int n) {
  Preferences pr;
  if (!pr.begin("bpwifi", false)) return false;
  const size_t len = sizeof(BPOtaNet) * (size_t)n;
  // 0 組（全部清掉）：putBytes 長度 0 什麼都不寫、舊的會留著，要把鍵刪掉
  const bool ok = n == 0 ? (pr.remove("nets") || !pr.isKey("nets")) : pr.putBytes("nets", nets, len) == len;
  pr.end();
  return ok;
}
// ── 改過的配對碼（2026-12-09）：同一個命名空間 bpwifi 的 pair 鍵（0–9999）。沒有這個鍵＝用序號算的。
// 清掉 Wi-Fi（bp_ota_save 0 組）只刪 nets 鍵，不碰這個鍵
inline int bp_ota_pair_load() {                      // 改過的號碼（0–9999）；沒改過回 -1
  Preferences pr;
  if (!pr.begin("bpwifi", true)) return -1;          // 從來沒存過：命名空間還不存在
  const uint16_t v = pr.isKey("pair") ? pr.getUShort("pair", 0xFFFF) : 0xFFFF;
  pr.end();
  return v <= 9999 ? (int)v : -1;
}
inline bool bp_ota_pair_store(int v) {               // v 是 0–9999：存起來；負的：刪掉（恢復成序號算的）
  Preferences pr;
  if (!pr.begin("bpwifi", false)) return false;
  const bool ok = v < 0 ? (pr.remove("pair") || !pr.isKey("pair")) : pr.putUShort("pair", (uint16_t)v) == 2;
  pr.end();
  return ok;
}

// ── 序列埠：BPWIFI 那幾個指令（見 bp_ota_wifi_cmd）──（主程式每格讀）。密碼不回顯、不印，用完的暫存區清掉
static char bp_ota_line[BP_OTA_LINE_MAX];
static int  bp_ota_line_n = 0;
static bool bp_ota_line_long = false;
// 配對碼的指令（BPPAIR?、BPPAIR <4 位數>、BPPAIR-，見 bp_ota_pair_cmd）。回 true＝是配對碼的指令，reply 是要回的那一行。
// 改號：先存進 NVS，成功才在鎖裡換掉現在用的號碼（畫面馬上換、網路那邊下一次問置物櫃就用新的）。
// 改成跟序號算的一樣＝恢復（刪掉 pair 鍵）
inline bool bp_ota_pair_line(const char* line, char* reply, int cap) {
  char code[5] = "";
  const int r = bp_ota_pair_cmd(line, code, reply, cap);
  if (r == 0) return false;
  if (r < 0) return true;                           // 不收：reply 已經寫好原因
  if (r != BP_OTA_PAIR_ASK) {
    const bool reset = r == BP_OTA_PAIR_RESET || strcmp(code, bp_ota_auto) == 0;
    if (!bp_ota_pair_store(reset ? -1 : atoi(code))) { snprintf(reply, cap, "BPPAIR ERR 存不進燈板（NVS 寫入失敗）"); return true; }
    xSemaphoreTake(bp_ota_lock, portMAX_DELAY);
    memcpy(bp_ota_code, reset ? bp_ota_auto : code, 5);
    bp_ota_custom = !reset;
    xSemaphoreGive(bp_ota_lock);
  }
  bp_ota_pair_reply(bp_ota_code, bp_ota_custom, bp_ota_chip, reply, cap);
  return true;
}
inline void bp_ota_line_done() {
  bp_ota_line[bp_ota_line_n] = 0;
  static BPOtaNet work[BP_OTA_MAX_NETS];            // 燈板裡現在存的複製一份來改：存進 NVS 成功才換上去
  static char reply[BP_OTA_REPLY_MAX];
  if (bp_ota_pair_line(bp_ota_line, reply, sizeof(reply))) {   // 配對碼的指令：回答完就好（不經過 Wi-Fi 那一套）
    Serial.println(reply);
    memset(reply, 0, sizeof(reply));
    memset(bp_ota_line, 0, sizeof(bp_ota_line));
    return;
  }
  xSemaphoreTake(bp_ota_lock, portMAX_DELAY);
  memcpy(work, bp_ota_nets, sizeof(work));
  int n = bp_ota_net_n;
  xSemaphoreGive(bp_ota_lock);
  const int r = bp_ota_wifi_cmd(bp_ota_line, work, &n, reply, sizeof(reply));
  if (r == 2) {
    if (!bp_ota_save(work, n)) snprintf(reply, sizeof(reply), "BPWIFI ERR 存不進燈板（NVS 寫入失敗）");
    else {
      xSemaphoreTake(bp_ota_lock, portMAX_DELAY);
      memcpy(bp_ota_nets, work, sizeof(work));
      bp_ota_net_n = n;
      xSemaphoreGive(bp_ota_lock);
      bp_ota_reload = true;
    }
  }
  if (r) Serial.println(reply);                     // 別的字（r＝0）不理
  memset(work, 0, sizeof(work));
  memset(reply, 0, sizeof(reply));
  memset(bp_ota_line, 0, sizeof(bp_ota_line));
}
inline void bp_ota_serial() {
  while (Serial.available() > 0) {
    const int c = Serial.read();
    if (c < 0) break;
    if (c == '\n' || c == '\r') {
      if (bp_ota_line_long) Serial.println("BPWIFI ERR 這一行太長");
      else if (bp_ota_line_n > 0) bp_ota_line_done();
      bp_ota_line_n = 0;
      bp_ota_line_long = false;
      continue;
    }
    if (bp_ota_line_n < BP_OTA_LINE_MAX - 1) bp_ota_line[bp_ota_line_n++] = (char)c;
    else bp_ota_line_long = true;
  }
}

// ── 網路的工作 ──
// 置物櫃是 HTTPS（*.workers.dev）：用 ESP32 核心內建的根憑證包（Mozilla 的整包，sdkconfig 的 CONFIG_MBEDTLS_CERTIFICATE_BUNDLE_DEFAULT_FULL）
// 真的驗證憑證。憑證包編在核心預編好的 libmbedtls.a 裡（x509_crt_bundle.S），NetworkClientSecure 只收得到指標，自己指過去
extern const uint8_t bp_ota_ca_start[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t bp_ota_ca_end[] asm("_binary_x509_crt_bundle_end");
inline void bp_ota_tls(NetworkClientSecure* c) { c->setCACertBundle(bp_ota_ca_start, (size_t)(bp_ota_ca_end - bp_ota_ca_start)); }
// 網路那邊用：配對碼可能正被序列埠那邊改（BPPAIR），拿鎖複製一份再組網址
inline String bp_ota_url(const char* tail) {
  char c[5];
  xSemaphoreTake(bp_ota_lock, portMAX_DELAY);
  memcpy(c, bp_ota_code, 5);
  xSemaphoreGive(bp_ota_lock);
  return String(BP_OTA_URL "/ota/") + c + tail;
}

static void bp_ota_wifi_event(arduino_event_id_t, arduino_event_info_t info) {
  bp_ota_reason = info.wifi_sta_disconnected.reason;
  bp_ota_drops = bp_ota_drops + 1;
}
// 等一下；收到新設定或要收工就提早回來（回 false）
inline bool bp_ota_nap(uint32_t ms) {
  const uint32_t t0 = millis();
  while (millis() - t0 < ms) {
    if (bp_ota_stop || bp_ota_reload) return false;
    vTaskDelay(pdMS_TO_TICKS(20));
  }
  return true;
}

// 試做量時間用：這一次下載各段花了多久（毫秒），「換好了」那一次回報放在 err 欄帶出去，工具頁的 otaDiag 會讀（d1 開頭）
static char bp_ota_diag[200] = "";
static uint32_t bp_ota_meta_ms = 0;               // 最近一次問 meta 來回花了多久

// 回報進度（POST progress）。連不上就算了，不影響更新
inline bool bp_ota_report(HTTPClient& http, NetworkClientSecure* tls, int state, int pct, const char* err) {
  char body[288];
  if (bp_ota_progress_json(state, pct, err, body, sizeof(body)) < 0) return false;
  if (!http.begin(*tls, bp_ota_url("/progress"))) return false;
  http.addHeader("Content-Type", "application/json");
  const int code = http.POST((uint8_t*)body, strlen(body));
  http.end();
  return code == 200;
}

// 下載、邊收邊算 sha256、寫進沒在用的程式槽；sha256 一樣才換上去。成功回 true，失敗把原因寫進 err
inline bool bp_ota_download(const BPOtaMeta& meta, HTTPClient& api, NetworkClientSecure* apiTls, char* err, size_t errCap) {
  NetworkClientSecure* tls = new NetworkClientSecure();
  bp_ota_tls(tls);
  HTTPClient http;
  http.setConnectTimeout(BP_OTA_HTTP_MS);
  http.setTimeout(BP_OTA_READ_MS);
  bool ok = false;
  uint8_t* buf = (uint8_t*)malloc(4096);
  mbedtls_sha256_context sha;
  mbedtls_sha256_init(&sha);
  uint32_t uConn = 0, uRead = 0, uFlash = 0, uIdle = 0, uRpt = 0, uEnd = 0, nRead = 0, u = micros();   // 各段累計（微秒）
  bp_ota_diag[0] = 0;
  do {
    if (!buf) { snprintf(err, errCap, "記憶體不夠"); break; }
    if (!http.begin(*tls, bp_ota_url("/bin"))) { snprintf(err, errCap, "連不上置物櫃"); break; }
    const int code = http.GET();
    uConn = micros() - u;                           // 另開一條加密連線、送出要求、等到回應的開頭
    if (code != 200) { snprintf(err, errCap, "bin 回 %d", code); break; }
    const int len = http.getSize();
    if (len <= 0 || (uint32_t)len != meta.size) { snprintf(err, errCap, "大小不對（%d，meta 說 %lu）", len, (unsigned long)meta.size); break; }
    bp_ota_flash_lock(); const bool began = Update.begin((size_t)len, U_FLASH); bp_ota_flash_unlock();
    if (!began) { snprintf(err, errCap, "程式槽放不下：%s", Update.errorString()); break; }
    mbedtls_sha256_starts(&sha, 0);
    NetworkClient* s = http.getStreamPtr();
    uint32_t got = 0, last = millis();
    int told = 0;                                   // 回報過的 %（每 25% 回報一次，不要太頻繁）
    bool broke = false;
    while (got < (uint32_t)len) {
      u = micros();
      const int avail = s->available();
      if (avail <= 0) {
        if (!s->connected() || millis() - last > BP_OTA_READ_MS) { broke = true; break; }
        vTaskDelay(pdMS_TO_TICKS(2));
        uIdle += micros() - u;                      // 沒有資料可以收：在等網路
        continue;
      }
      size_t want = (size_t)avail;
      if (want > 4096) want = 4096;
      if (want > (uint32_t)len - got) want = (uint32_t)len - got;
      const int r = s->read(buf, want);
      uRead += micros() - u;                        // 有資料：解密、搬出來
      if (r <= 0) continue;
      last = millis();
      nRead++;
      u = micros();
      mbedtls_sha256_update(&sha, buf, (size_t)r);
      bp_ota_flash_lock(); const size_t wrote = Update.write(buf, (size_t)r); bp_ota_flash_unlock();   // 寫的時候不送燈板資料
      if (wrote != (size_t)r) { snprintf(err, errCap, "寫不進程式槽：%s", Update.errorString()); broke = true; break; }
      uFlash += micros() - u;                       // 算 sha256、寫進程式槽（含擦除）
      got += (uint32_t)r;
      bp_ota_pct = (int)((uint64_t)got * 100 / (uint32_t)len);
      if (bp_ota_pct >= told + 25 && bp_ota_pct < 100) {
        told = bp_ota_pct / 25 * 25;
        bp_ota_sync_frame();                        // 這時候沒有在收資料、也沒有在寫 flash：畫一格進度
        u = micros();
        bp_ota_report(api, apiTls, BP_OTA_DOWNLOADING, bp_ota_pct, "");
        uRpt += micros() - u;                       // 回報 25、50、75%
      }
    }
    if (broke) { if (!err[0]) snprintf(err, errCap, "下載到一半斷了（%lu／%d）", (unsigned long)got, len); Update.abort(); break; }
    u = micros();
    uint8_t dig[32];
    mbedtls_sha256_finish(&sha, dig);
    if (!bp_ota_hex_eq(dig, meta.sha256)) { snprintf(err, errCap, "sha256 不一樣"); Update.abort(); break; }
    bp_ota_flash_lock(); const bool ended = Update.end(); bp_ota_flash_unlock();
    if (!ended) { snprintf(err, errCap, "換不上去：%s", Update.errorString()); break; }
    uEnd = micros() - u;                            // 核心檢查寫進去的程式、設定下次從新的開機
    ok = true;
    wifi_ps_type_t ps = WIFI_PS_NONE;
    esp_wifi_get_ps(&ps);
    snprintf(bp_ota_diag, sizeof(bp_ota_diag), "d1 ps=%d rssi=%d ch=%d heap=%lu meta=%lu conn=%lu n=%lu read=%lu flash=%lu idle=%lu rpt=%lu end=%lu led=%lu",
             (int)ps, (int)WiFi.RSSI(), (int)WiFi.channel(), (unsigned long)ESP.getMinFreeHeap(), (unsigned long)bp_ota_meta_ms,
             (unsigned long)(uConn / 1000), (unsigned long)nRead, (unsigned long)(uRead / 1000), (unsigned long)(uFlash / 1000),
             (unsigned long)(uIdle / 1000), (unsigned long)(uRpt / 1000), (unsigned long)(uEnd / 1000), (unsigned long)bp_ota_frames);
  } while (0);
  mbedtls_sha256_free(&sha);
  free(buf);
  http.end();
  delete tls;
  return ok;
}

// 連上 Wi-Fi 之後：把公用 DNS 接在路由器給的 DNS 後面（備用 DNS，見 bp_ota_dns_slot）。每次連上都做：換一組 Wi-Fi，路由器給的會換掉
inline void bp_ota_add_dns() {
  static_assert(BP_OTA_DNS_SLOTS == CONFIG_LWIP_DNS_MAX_SERVERS, "lwIP 的 DNS 格數跟 BP_OTA_DNS_SLOTS 不一樣（ESP32 核心改版了？）");
  const uint32_t pub[2] = { (uint32_t)IPAddress(8, 8, 8, 8), (uint32_t)IPAddress(1, 1, 1, 1) };
  uint32_t cur[BP_OTA_DNS_SLOTS];
  for (int i = 0; i < BP_OTA_DNS_SLOTS; i++) {
    const IPAddress d = WiFi.STA.dnsIP(i);
    cur[i] = d.type() == IPv6 ? 0xFFFFFFFFu : (uint32_t)d;   // IPv6 轉成 uint32 是 0，不能被當成空格
  }
  int slot = bp_ota_dns_slot(cur, pub, 2);
  for (int k = 0; k < 2 && slot < BP_OTA_DNS_SLOTS; k++, slot++) WiFi.STA.dnsIP(slot, IPAddress(pub[k]));
  if (Serial) Serial.printf("[ota] DNS：%s、%s、%s\n", WiFi.STA.dnsIP(0).toString().c_str(), WiFi.STA.dnsIP(1).toString().c_str(),
                            WiFi.STA.dnsIP(2).toString().c_str());
}

// 連上一組 Wi-Fi：成功回 1；密碼不對回 -1；其他（找不到、逾時）回 0；收到新設定或要收工回 -2
inline int bp_ota_join(const BPOtaNet& n) {
  WiFi.disconnect();
  vTaskDelay(pdMS_TO_TICKS(100));
  bp_ota_reason = 0;
  bp_ota_drops = 0;
  WiFi.begin(n.ssid, n.pass[0] ? n.pass : nullptr);
  const uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (bp_ota_stop || bp_ota_reload) return -2;
    // 核心第一次連失敗會自己再試一次，所以斷兩次才放棄
    if (bp_ota_drops >= 2 || millis() - t0 > BP_OTA_JOIN_MS) return bp_ota_reason_kind(bp_ota_reason) == 1 ? -1 : 0;
    vTaskDelay(pdMS_TO_TICKS(50));
  }
  return 1;
}

static void bp_ota_net_task(void*) {
  WiFi.persistent(false);                 // 名稱密碼由我們自己存（bpwifi），核心不用再存一份
  // 關掉 Wi-Fi 省電（核心在 ESP32-S3 預設開著）：開著時每一來一回都要等基地台的下一次廣播，下載 1.2 MB 實機量到 71 秒（2026-12-07）。
  // 更新模式是插著電在等，不用省。要在 mode() 之前設：核心在無線啟動時才套用
  WiFi.setSleep(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);           // 斷線由下面自己處理：重新掃描、照存的順序挑
  const wifi_event_id_t ev = WiFi.onEvent(bp_ota_wifi_event, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  NetworkClientSecure* tls = new NetworkClientSecure();   // 問 meta、回報 progress 共用一條連線（keep-alive，不用每 3 秒重新握手）
  bp_ota_tls(tls);
  HTTPClient api;
  api.setReuse(true);
  api.setConnectTimeout(BP_OTA_HTTP_MS);
  api.setTimeout(BP_OTA_HTTP_MS);
  BPOtaNet nets[BP_OTA_MAX_NETS];
  uint32_t failSeq = 0;
  int failTimes = 0;
  bool reported = false;                   // 這次連上後回報過 waiting 了沒
  while (!bp_ota_stop && !bp_ota_reboot) {
    // 1. 拿最新的 Wi-Fi 清單
    xSemaphoreTake(bp_ota_lock, portMAX_DELAY);
    const int n = bp_ota_net_n;
    memcpy(nets, bp_ota_nets, sizeof(BPOtaNet) * n);
    bp_ota_reload = false;
    xSemaphoreGive(bp_ota_lock);
    if (n == 0) { bp_ota_state = BP_OTA_NO_WIFI; bp_ota_nap(1000); continue; }
    // 2. 掃描，挑附近有的，照存的順序
    bp_ota_state = BP_OTA_SCANNING;
    WiFi.disconnect();
    const int found = WiFi.scanNetworks();
    if (bp_ota_stop || bp_ota_reload) { WiFi.scanDelete(); continue; }
    static char seenName[64][33];
    static const char* seen[64];
    static int rssi[64];
    const int m = found > 64 ? 64 : (found < 0 ? 0 : found);
    for (int j = 0; j < m; j++) {
      strncpy(seenName[j], WiFi.SSID(j).c_str(), 32);
      seenName[j][32] = 0;
      seen[j] = seenName[j];
      rssi[j] = WiFi.RSSI(j);
    }
    WiFi.scanDelete();
    int order[BP_OTA_MAX_NETS];
    const int k = bp_ota_pick(nets, n, seen, rssi, m, order);
    if (k == 0) { bp_ota_state = BP_OTA_NO_WIFI; bp_ota_nap(3000); continue; }
    // 3. 一組一組連
    bool joined = false, badPass = false, again = false;
    for (int i = 0; i < k && !joined; i++) {
      bp_ota_state = BP_OTA_CONNECTING;
      const int r = bp_ota_join(nets[order[i]]);
      if (r == 1) joined = true;
      else if (r == -1) badPass = true;
      else if (r == -2) { again = true; break; }
    }
    if (again) continue;
    if (!joined) { WiFi.disconnect(); bp_ota_state = badPass ? BP_OTA_BAD_PASS : BP_OTA_NO_WIFI; bp_ota_nap(3000); continue; }
    if (Serial) Serial.printf("[ota] 連上 Wi-Fi「%s」\n", WiFi.SSID().c_str());
    bp_ota_add_dns();                       // 路由器的 DNS 查不到置物櫃時，改問公用 DNS
    // 4. 每 3 秒問一次 meta
    reported = false;
    bool cloudOk = true;
    while (!bp_ota_stop && !bp_ota_reload && WiFi.status() == WL_CONNECTED) {
      const uint32_t t0 = millis();
      BPOtaMeta meta;
      int code = -1;
      String body;
      if (api.begin(*tls, bp_ota_url("/meta"))) {
        api.addHeader("X-Babit-Chip", bp_ota_chip);   // 晶片序號的雜湊：置物櫃看到兩塊不同的燈板同時用這個號碼在等，就標成撞號（2026-12-09）
        code = api.GET();
        if (code == 200) body = api.getString();
        api.end();
      }
      bp_ota_meta_ms = millis() - t0;
      if (code != 200 || bp_ota_parse_meta(body.c_str(), &meta) < 0) {
        if (cloudOk && Serial) Serial.printf("[ota] 連不上置物櫃（%d）\n", code);
        cloudOk = false;
        bp_ota_state = BP_OTA_NO_CLOUD;
      } else {
        cloudOk = true;
        bp_ota_state = BP_OTA_WAITING;
        if (!reported) reported = bp_ota_report(api, tls, BP_OTA_WAITING, 0, "");
        if (meta.ready && !(meta.seq == failSeq && failTimes >= BP_OTA_TRIES)) {
          if (Serial) Serial.printf("[ota] 有新程式（第 %lu 份，%lu 位元組），開始下載\n", (unsigned long)meta.seq, (unsigned long)meta.size);
          bp_ota_busy = true;
          bp_ota_pct = 0;
          bp_ota_state = BP_OTA_DOWNLOADING;
          bp_ota_report(api, tls, BP_OTA_DOWNLOADING, 0, "");
          bp_ota_frames = 0;
          bp_ota_hold = true;               // 從這裡到下載結束，燈板只在網路停下來的時候畫
          bp_ota_sync_frame();              // 先畫好「下載中」這一格
          char err[96] = "";
          if (bp_ota_download(meta, api, tls, err, sizeof(err))) {
            bp_ota_pct = 100;
            for (int t = 0; t < 3 && !bp_ota_report(api, tls, BP_OTA_DONE, 100, bp_ota_diag); t++) vTaskDelay(pdMS_TO_TICKS(500));
            if (Serial) Serial.printf("[ota] 換好了（%s），重新開機\n", bp_ota_diag);
            bp_ota_reboot = true;           // 主程式看到就重開；busy 不放
            break;
          }
          if (meta.seq != failSeq) { failSeq = meta.seq; failTimes = 0; }
          failTimes++;
          if (Serial) Serial.printf("[ota] 下載失敗（第 %d 次）：%s\n", failTimes, err);
          bp_ota_hold = false;              // 燈板恢復自己重畫
          bp_ota_report(api, tls, BP_OTA_FAILED, bp_ota_pct, err);
          bp_ota_fail_until = millis() + 3000;
          bp_ota_state = BP_OTA_WAITING;
          bp_ota_busy = false;
        }
      }
      const uint32_t used = millis() - t0;
      if (used < BP_OTA_POLL_MS && !bp_ota_nap(BP_OTA_POLL_MS - used)) break;
    }
    if (bp_ota_reboot) break;
  }
  if (!bp_ota_reboot) {
    api.end();
    delete tls;
    WiFi.removeEvent(ev);
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
    WiFi.setAutoReconnect(true);
  }
  bp_ota_ended = true;
  vTaskDelete(NULL);
}

#ifdef BP_OTA_UPDATER
// 兩段式的更新程式：ota_0 裡有沒有能開機的作品。映像的開頭（含版本資訊）要讀得到；
// 被標成壞的（INVALID）不算。被開機程式退回來的（狀態 ABORTED）照樣算能開機：作品一開機就確認自己（見「新程式什麼時候算換好」），
// 只有剛換上去、開機的那零點幾秒內就重開（斷電、還沒進 setup() 就當掉）才會變成這樣；不能讓燈板從此卡在更新模式，重新開機就再試一次
inline const esp_partition_t* bp_ota_app_part() {
  return esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_APP_OTA_0, NULL);
}
inline bool bp_ota_app_ready() {
  const esp_partition_t* p = bp_ota_app_part();
  if (!p) return false;
  esp_app_desc_t d;
  if (esp_ota_get_partition_description(p, &d) != ESP_OK) return false;
  esp_ota_img_states_t st;
  if (esp_ota_get_state_partition(p, &st) == ESP_OK && st == ESP_OTA_IMG_INVALID) return false;
  return true;
}
// 切到 ota_0 的作品重開（作品一開機就確認自己）。切不過去就重開回更新程式
inline void bp_ota_boot_app() {
  const esp_partition_t* p = bp_ota_app_part();
  const esp_err_t e = p ? esp_ota_set_boot_partition(p) : ESP_ERR_NOT_FOUND;
  if (Serial) {
    if (e == ESP_OK) Serial.println("[ota] 切回作品，重新開機");
    else Serial.printf("[ota] 切不回作品（%s）：重開、留在更新程式\n", esp_err_to_name(e));
    Serial.flush();
  }
  ESP.restart();
}
#endif

inline void bp_ota_mode() {
#ifndef BP_OTA_UPDATER
  if (!bp_ota_held()) return;
#endif
  uint8_t mac[6];
  esp_efuse_mac_get_default(mac);     // 跟 esptool 印出來的順序一樣
  bp_ota_pair_code(mac, bp_ota_auto);
  bp_ota_chip_hash(mac, bp_ota_chip);
  // 改過的配對碼（BPPAIR，存在 NVS）優先；沒改過就用序號算的
  const int saved = bp_ota_pair_load();
  bp_ota_custom = saved >= 0 && saved != atoi(bp_ota_auto);
  if (bp_ota_custom) { int v = saved; for (int i = 3; i >= 0; i--) { bp_ota_code[i] = (char)('0' + v % 10); v /= 10; } bp_ota_code[4] = 0; }
  else memcpy(bp_ota_code, bp_ota_auto, 5);
  char note[40] = "";
  if (bp_ota_custom) snprintf(note, sizeof(note), "，改過的，原本是 %s", bp_ota_auto);
#ifdef BP_OTA_UPDATER
  if (Serial) Serial.printf("[ota] 更新程式：配對碼 %s（%02X:%02X:%02X:%02X:%02X:%02X%s）。一直等新程式，重新開機就回到作品（%s）\n",
                            bp_ota_code, mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], note,
                            bp_ota_app_ready() ? "燈板裡有作品" : "燈板裡還沒有作品：會一直等");
#else
  if (Serial) Serial.printf("[ota] 更新模式：配對碼 %s（%02X:%02X:%02X:%02X:%02X:%02X%s）。一直等新程式，重新開機就回到作品\n",
                            bp_ota_code, mac[0], mac[1], mac[2], mac[3], mac[4], mac[5], note);
#endif
  bp_ota_lock = xSemaphoreCreateMutex();
  bp_ota_net_n = bp_ota_load(bp_ota_nets);
  if (Serial && bp_ota_net_n == 0) Serial.println("[ota] 燈板裡還沒有存 Wi-Fi：用工具頁的「Wi-Fi 設定」寫進來（老師也可以用 py dev/ota_wifi.py）");
  const float bright = bp_bright;
  bp_bright = BP_OTA_DIM;
  bp_btn_down[0] = bp_btn_raw[0] = true;   // 放開按鈕 1 之後才算「按了一下」，作品不會一開始就收到一次 clicked()
  const uint32_t t0 = millis();
#ifdef BP_OTA_UPDATER
  // 下次開機改回作品（不重開）：更新模式不會自己離開，拔電再插就回到遊戲。燈板裡沒有能開機的作品就留著，一直在更新模式
  if (bp_ota_app_ready()) {
    const esp_err_t e = esp_ota_set_boot_partition(bp_ota_app_part());
    if (e != ESP_OK && Serial) Serial.printf("[ota] 改不回下次開機跑作品（%s）：重新開機還會進更新模式\n", esp_err_to_name(e));
  }
#endif
  if (!bp_ota_flash_mx) bp_ota_flash_mx = xSemaphoreCreateMutex();   // 要在網路的工作開始之前建好
  xTaskCreatePinnedToCore(bp_ota_net_task, "bp_ota", 16384, NULL, 1, NULL, 0);
  for (;;) {
    bp_ota_serial();
    const int st = (int32_t)(millis() - bp_ota_fail_until) < 0 ? BP_OTA_NO_CLOUD : bp_ota_state;
    if (!bp_ota_hold || bp_ota_draw_req) {       // 下載中不自己重畫，網路那邊停下來叫了才畫（見 bp_ota_sync_frame）
      bp_ota_draw(st, millis() - t0, bp_ota_pct, bp_ota_code);
      bp_ota_show();
      if (bp_ota_hold) { bp_ota_show(); bp_ota_frames += 2; }
      bp_ota_draw_req = false;
    }
    if (bp_ota_reboot) {
      bp_ota_draw(BP_OTA_DOWNLOADING, millis() - t0, 100, bp_ota_code);
      bp_ota_show();
      delay(300);
      ESP.restart();
    }
    if (bp_ota_ended) break;
    delay(20);
  }
#ifdef BP_OTA_UPDATER
  bp_ota_boot_app();                    // Wi-Fi 已經關了：切到 ota_0 的作品重開（不會回來）
#endif
  memset(bp_ota_nets, 0, sizeof(bp_ota_nets));
  bp_ota_stop = false;
  bp_bright = bright;
  clear();
  bp_show();
}
#endif

inline void bp_begin() {
  bp_strip.begin();
#ifdef STRIP
  bp_line_begin();
  strip.clear();
#endif
  bp_power_update();       // 開機一律先用接電腦的亮度上限；沒有電腦要等 BP_PD_DELAY_MS 才放寬
  clear();
  bp_show();

#if BP_AUDIO
  // 麥克風沒接也要能正常跑動畫，所以失敗只是關掉聲音功能、不擋開機
  bp_i2s.setPins(BP_I2S_BCLK, BP_I2S_WS, -1, BP_I2S_DIN, -1);
  bp_i2s_ok = bp_i2s.begin(I2S_MODE_STD, BP_I2S_RATE,
                           I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO);
  if (bp_i2s_ok) bp_audio_rate((float)BP_I2S_RATE);
#endif
  bp_tilt_begin();         // 沒接 IMU 也能正常開機，tilt 改用模擬值
  bp_knob_begin();         // 沒裝旋鈕也能正常開機，knob.value() 固定 0.5
  bp_buttons_begin();
#ifdef BP_OTA
  bp_ota_mode();           // 開機按住按鈕 1：更新模式（沒按就直接過）；要在魔杖、互傳打開無線之前，離開時會把 Wi-Fi 關掉
#endif                     // （兩段式的更新程式 BP_OTA_UPDATER：不用按，一開機就進，不會回到這裡）
#ifdef BP_OTA_APP
  bp_ota_app_jump();       // 開機按住按鈕 1：切到更新程式重開（沒按就直接過）
#endif
  bp_buzzer_begin();       // 看板子上有沒有蜂鳴器（buzzer.ready()）；沒有也照常開機
#ifdef BP_RADIO
  bp_radio_begin();        // 魔杖、互傳：打開無線（程式有寫 #define WAND 或 LINK 才有；兩個都寫也只開一次）
#endif
#ifdef BP_WAND
  bp_wand_begin();         // 魔杖：讀名單、在序列埠說在等哪些魔杖
#endif
}

// ── 學員用：begin()／show()／seconds() ─────────────────────────────────
// 每一格的節奏：loop() 畫好 → show() 送出畫面、等到下一格的時間、讀聲音／傾斜／旋鈕／按鈕 → 下一次 loop()
static uint32_t bp_frame_ms = 0;          // 這一格從什麼時候開始算

inline void bp_sense() {
  bp_audio_poll();      // 從 I²S 收原始波形
  bp_audio_analyze();   // 兩端共用：算 level／band／beat
  bp_tilt_poll();       // 傾斜：讀 IMU；沒接 IMU 時用模擬的左右搖擺
  bp_knob_poll();       // 旋鈕：knob.value()
  bp_buttons_poll();    // 按鈕：button1–button4 的 pressed()、clicked()
  bp_buzzer_poll();     // 蜂鳴器：beep() 的時間到了就停
#ifdef BP_WAND
  bp_wand_poll();       // 魔杖：這一格有沒有新的一揮（wand.waved()）
  bp_wand_report();     // ……有的話在序列埠印出魔杖的編號
#endif
#ifdef BP_LINK
  bp_link_poll();       // 互傳：這一格讀得到到現在收到的每一包（link.read()）
  bp_link_report();     // ……收件匣滿了丟掉的話在序列埠印一行
#endif
}

inline float seconds() { return millis() / 1000.0f; }

inline void begin() {
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  // 送出的暫存區預設只有 256 位元組，下面又設成「放不進去就丟掉」：一格裡印超過 256 位元組（中文一個字 3 位元組，
  // 一行長一點的訊息就到了）後半段會不見。加大到 2048（要在 Serial.begin() 之前設）
  Serial.setTxBufferSize(2048);
#ifdef BP_OTA
  // 更新模式從序列埠收 Wi-Fi 設定（BPWIFI 那一行，十組可能上千個位元組）：收的暫存區預設 256，放不下的會直接丟掉
  Serial.setRxBufferSize(BP_OTA_LINE_MAX);
#endif
#endif
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT && ARDUINO_USB_MODE
  // 板子的 Serial 是晶片內建的 USB 序列埠：接著電腦、但沒有程式在讀時（工具頁沒開除錯模式），
  // 預設每次 print 都會等一下才放棄，動畫就會頓。改成不等：沒人讀的文字直接丟掉
  Serial.setTxTimeoutMs(0);
#endif
  bp_begin();           // 內含亮度上限與限流、麥克風、IMU、旋鈕、按鈕的初始化
  bp_sense();
  bp_frame_ms = millis();
}

inline void show() {
  bp_show();
  const uint32_t budget = 1000 / BP_FPS;   // 跟網頁預覽一樣每秒 BP_FPS 格
  uint32_t used = millis() - bp_frame_ms;
  if (used < budget) delay(budget - used);
  bp_frame_ms = millis();
  bp_sense();
}
#endif

// ── 不能用 delay() ─────────────────────────────────────────────────────
// 動畫要用 seconds() 算出「現在這一格」該畫什麼。delay() 在板子上會讓聲音、傾斜、旋鈕、按鈕停止更新，
// 在預覽又沒辦法真的停下來等，兩邊會不一樣——所以編譯時就擋下來，錯誤訊息直接說怎麼改（學員貼給 AI）。
// 放在檔案最後：上面函式庫自己用到的 delay()（IMU 初始化、show() 的等待）不受影響。
#define delay(ms) static_assert(sizeof(ms) == 0, "不能用 delay()：動畫請用 seconds() 算出現在這一格該畫什麼（見 AGENTS.md）")
// delayMicroseconds() 同理（擋 delay() 之後，AI 最常換成它；在預覽是空的、板子上卻真的會停）
#define delayMicroseconds(us) static_assert(sizeof(us) == 0, "不能用 delayMicroseconds()：動畫請用 seconds() 算出現在這一格該畫什麼（見 AGENTS.md）")
