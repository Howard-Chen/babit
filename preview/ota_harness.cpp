// 無線上傳（試做）的純函式測試外殼：preview/test_ota.js 用 emcc 直接編這個檔（PANEL 8、16 各一份），在 node 裡逐項核對。
// 函式庫裡更新模式的畫面、配對碼、Wi-Fi 與置物櫃回應的解讀都寫成兩端編得到的純函式（BatoPixel.h 的「無線上傳：兩端共用」），
// 板子上的無線、下載、寫進程式槽這些要硬體的部分不在這裡測。
// BP_OTA_TEST：只有這個外殼會定義，學員的預覽不會把這些函式編進去。
#include <emscripten.h>
#ifndef PANEL
#define PANEL 8
#endif
#define BP_OTA_TEST 1
#include "BatoPixel.h"

static BPOtaNet t_nets[BP_OTA_MAX_NETS];
static BPOtaMeta t_meta;

extern "C" {

EMSCRIPTEN_KEEPALIVE uint8_t* t_fb() { return (uint8_t*)bp_fb; }
EMSCRIPTEN_KEEPALIVE int t_w() { return BP_W; }
EMSCRIPTEN_KEEPALIVE uint32_t t_crc32(const uint8_t* p, int n) { return bp_ota_crc32(p, n); }
EMSCRIPTEN_KEEPALIVE void t_pair(const uint8_t* mac, char* out) { bp_ota_pair_code(mac, out); }
EMSCRIPTEN_KEEPALIVE void t_draw(int state, uint32_t ms, int pct, const char* code) { bp_ota_draw(state, ms, pct, code); }

EMSCRIPTEN_KEEPALIVE int t_parse_wifi(const char* json) { return bp_ota_parse_wifi(json, t_nets, BP_OTA_MAX_NETS); }
EMSCRIPTEN_KEEPALIVE const char* t_net_ssid(int i) { return t_nets[i].ssid; }
EMSCRIPTEN_KEEPALIVE const char* t_net_pass(int i) { return t_nets[i].pass; }
EMSCRIPTEN_KEEPALIVE const char* t_wifi_err(int code) { return bp_ota_wifi_err(code); }

// 序列埠的 Wi-Fi 指令（BPWIFI 整份換掉、BPWIFI+ 加進去、BPWIFI? 問名稱、BPWIFI- 全部清掉）：燈板裡存的放在 t_cmd_nets／t_cmd_n，
// 一次一次接著送，跟板子上一樣。回傳 0＝不是 Wi-Fi 指令、1＝只回答、2＝清單換了要存；回答在 t_cmd_reply()
static BPOtaNet t_cmd_nets[BP_OTA_MAX_NETS];
static int t_cmd_n = 0;
static char t_reply[BP_OTA_REPLY_MAX];
EMSCRIPTEN_KEEPALIVE int t_cmd(const char* line) { t_reply[0] = 0; return bp_ota_wifi_cmd(line, t_cmd_nets, &t_cmd_n, t_reply, sizeof(t_reply)); }
EMSCRIPTEN_KEEPALIVE const char* t_cmd_reply() { return t_reply; }
EMSCRIPTEN_KEEPALIVE int t_cmd_count() { return t_cmd_n; }
EMSCRIPTEN_KEEPALIVE const char* t_cmd_ssid(int i) { return t_cmd_nets[i].ssid; }
EMSCRIPTEN_KEEPALIVE const char* t_cmd_pass(int i) { return t_cmd_nets[i].pass; }

// 配對碼可以改（2026-12-09）：晶片序號的雜湊、序列埠的配對碼指令（BPPAIR?、BPPAIR <4 位數>、BPPAIR-）、回答的那一行
EMSCRIPTEN_KEEPALIVE void t_chip(const uint8_t* mac, char* out) { bp_ota_chip_hash(mac, out); }
static char t_pair_code[5];
EMSCRIPTEN_KEEPALIVE int t_pair_cmd(const char* line) { t_reply[0] = 0; memset(t_pair_code, 0, sizeof(t_pair_code)); return bp_ota_pair_cmd(line, t_pair_code, t_reply, sizeof(t_reply)); }
EMSCRIPTEN_KEEPALIVE const char* t_pair_got() { return t_pair_code; }
EMSCRIPTEN_KEEPALIVE int t_pair_reply(const char* code, int custom, const char* chip) { return bp_ota_pair_reply(code, custom != 0, chip, t_reply, sizeof(t_reply)); }

EMSCRIPTEN_KEEPALIVE int t_parse_meta(const char* json) { return bp_ota_parse_meta(json, &t_meta); }
EMSCRIPTEN_KEEPALIVE int t_meta_ready() { return t_meta.ready; }
EMSCRIPTEN_KEEPALIVE double t_meta_seq() { return (double)t_meta.seq; }
EMSCRIPTEN_KEEPALIVE double t_meta_size() { return (double)t_meta.size; }
EMSCRIPTEN_KEEPALIVE const char* t_meta_sha() { return t_meta.sha256; }

EMSCRIPTEN_KEEPALIVE int t_reason_kind(int r) { return bp_ota_reason_kind(r); }
// 備用 DNS 從第幾格開始放：cur 是 BP_OTA_DNS_SLOTS 個 uint32、pub 是 n 個
EMSCRIPTEN_KEEPALIVE int t_dns_slot(const uint32_t* cur, const uint32_t* pub, int n) { return bp_ota_dns_slot(cur, pub, n); }
EMSCRIPTEN_KEEPALIVE int t_dns_slots() { return BP_OTA_DNS_SLOTS; }
EMSCRIPTEN_KEEPALIVE int t_hex_eq(const uint8_t* dig, const char* hex) { return bp_ota_hex_eq(dig, hex) ? 1 : 0; }

// 挑要連哪幾組：stored 是 n 個存好的名稱（每個 33 位元組），seen 是掃描到的 m 個名稱（每個 33 位元組）＋ rssi
EMSCRIPTEN_KEEPALIVE int t_pick(const char* stored, int n, const char* seen, const int* rssi, int m, int* order) {
  BPOtaNet nets[BP_OTA_MAX_NETS];
  for (int i = 0; i < n && i < BP_OTA_MAX_NETS; i++) { memcpy(nets[i].ssid, stored + i * 33, 33); nets[i].pass[0] = 0; }
  const char* names[64];
  for (int j = 0; j < m && j < 64; j++) names[j] = seen + j * 33;
  return bp_ota_pick(nets, n, names, rssi, m, order);
}

EMSCRIPTEN_KEEPALIVE int t_progress_json(int state, int pct, const char* err, char* out, int cap) {
  return bp_ota_progress_json(state, pct, err, out, cap);
}

}
