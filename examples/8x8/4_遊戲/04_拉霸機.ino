// 拉霸機
// @desc 一片也能玩：按一下按鈕轉一次（SW4 是靜音）。旁邊有別片也開著這個程式，會自動組成一組（最多三片），每片是一個轉輪，按任何一片都會一起轉
// @still 停著等人按按鈕才會轉
// 板子轉成 USB 朝下（TURN = 270）。SW1、SW2、SW3：按一下開始轉（轉的時候按不算）。
// SW4（USB 朝下時在右上）：靜音，再按一次恢復；一組裡按任何一片，整組一起變，畫面會閃一下喇叭。
// 組隊：開著這個程式的燈板會互相找，先開機的排前面，每 GROUP_MAX 片一組。組隊、換位子的時候每片會亮一下自己的號碼，照 1、2、3 由左到右排。
//   第四片開始是第二組，號碼重新從 1 數，用橘色（第一組是白色）。
//   一組裡最先開機的那片是組長：它排好每一輪轉多快、什麼時候煞車、煞多久、會不會轉過頭，大家照著轉；組長關機了，下一片接手。
// 轉法：每一輪轉速不一樣；停的先後預設隨機，一個先停，其他的再一個一個停（ORDERED 改 true 就固定左、中、右）；
//   煞車越來越慢；有時候轉過頭，再滑順地往回轉，轉過半個圖案以上就會倒回上一個圖案。
// 中獎：一組的圖案全部一樣就一起閃、組長唱一段；只有自己一片的時候，停在 7 算中獎。
// 轉法的數字以組長那一片的設定為準；顏色、亮度、聲音各片用自己的。
// 遙控：另一片燈板上傳「拉霸機遙控器」，可以叫第一組開始轉、或指定這次一定中獎。
#define PANEL 8
#define LINK "slot"                     // 房間名：要組在一起的燈板要一樣
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;                   // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;              // 整面亮度 0–1
const float VOLUME = 0.5f;              // 蜂鳴器音量 0–1
const float TONE = 0.5f;                // 聲音高低：1＝最早的版本、0.5＝低八度、0.35 更低；這顆蜂鳴器越低越小聲
const bool SOUND = true;                // 開機時有沒有聲音（之後用 SW4 切換）
const int GROUP_MAX = 3;                // 幾片一組（1～3）
const float SPEED = 60;                 // 轉速：每秒捲過幾排燈（一個圖案 8 排＋1 排空隙）
const float SPREAD = 0.26f;             // 每一輪轉速差（0.26＝快慢差 26%）
const float FIRST_STOP = 2;             // 第一個轉幾秒才開始煞車
const float STAGGER = 0.8f;             // 下一個比上一個晚幾秒停住（每次在 0.6～1.4 倍之間變）
const float BRAKE_SEC = 1.2f;           // 煞車幾秒（越來越慢）
const float BRAKE_VAR = 0.4f;           // 每一輪煞車長短差（0.4＝差 40%）
const float OVER_CHANCE = 0.45f;        // 轉過頭的機率
const float OVER_MAX = 9;               // 轉過頭最多幾排（9＝一整個圖案）
const float BACK_SEC = 0.6f;            // 往回轉一整個圖案要幾秒
const bool ORDERED = false;             // true＝照左、中、右的順序停；false＝先後隨機
const bool BLUR = true;                 // 轉很快的時候有拖影
const bool ALWAYS_WIN = false;          // 測試中獎效果：每次都停在同一個圖案（只有一片時停在 7）
const float LOST_SEC = 3;               // 幾秒收不到某一片，就當它離開

// ───── 圖案（8×8，一個字一顆燈：R 紅、O 橘、Y 黃、G 綠、C 青、P 紫、M 粉紅、W 白；小寫是同色的暗色；'.' 不亮） ─────
const int NSYM = 9, SEVEN = 0, PITCH = 9, STRIP_ROWS = NSYM * PITCH;
const char* const NAMES[NSYM] = {"7", "櫻桃", "鈴鐺", "橘子", "葡萄", "西瓜", "鑽石", "星星", "愛心"};
const char* const ART[NSYM][8] = {
  {".RRRRRR.", ".RRRRRRr", ".....RRr", "....RRr.", "....RRr.", "...RRr..", "...RRr..", "...RRr.."},
  {"......GG", ".....G..", "....GG..", "...G.G..", "..G.RRR.", "RRR.WRR.", "WRR.RRR.", "RRR....."},
  {"...yy...", "..YYYY..", ".YWYYYY.", ".YWYYYY.", ".YYYYYY.", "YYYYYYYY", "yyyyyyyy", "...yy..."},
  {"...gGG..", "..OOOO..", ".OWOOOO.", "OOOOOOOO", "OOOOOOOO", ".OOOOOO.", "..OOOO..", "........"},
  {"....g...", "...gGG..", ".PpPpPp.", ".pPpPpP.", "..PpPp..", "..pPpP..", "...Pp...", "........"},
  {"........", "RRRRRRRR", "RR.RR.RR", "WRRRRRRW", "GWR.RRWG", ".GWRRWG.", "..GWWG..", "...GG..."},
  {"........", ".cWCCWc.", "cWCCWCCc", "CCCCCCCC", ".CCWCCC.", "..CCWC..", "...CC...", "........"},
  {"...YY...", "...YY...", "YYYYYYYY", ".YYYYYY.", "..YYYY..", "..YYYY..", ".YY..YY.", ".Y....Y."},
  {"........", ".MM..MM.", "MWMMMMMM", "MMMMMMMM", ".MMMMMM.", "..MMMM..", "...MM...", "........"},
};
const uint8_t STRIPS[3][NSYM] = {{0, 1, 2, 3, 4, 5, 6, 7, 8}, {3, 7, 1, 0, 5, 2, 8, 4, 6}, {6, 2, 8, 0, 4, 1, 3, 7, 5}};   // 1、2、3 號轉輪的圖案順序
const uint8_t TINY[10][5] = {{7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
                             {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 1, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
const int SONG[] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};
const float SONG_SEC[] = {0.1f, 0.1f, 0.1f, 0.3f};

// ───── 燈板之間約好的（要組在一起的燈板用同一份程式） ─────
const uint16_t NO_ID = 0xFFFF;
const float HALF_TURN = 3.14159265f;  // 半圈（弧度）
struct SlotMsg {                        // 每一片都送（每秒 4 包，有事馬上送）；組長正在轉的時候，包裡帶這一次的轉法
  uint32_t tMs;                         // 這一片開機多久了（毫秒）：拿來排先後、對時鐘
  uint8_t spinning, reqN, spinN, res;   // 正在轉嗎、按了幾次（只看有沒有變）、跟著轉到第幾次、那一次停在哪個圖案（255＝還沒停）
  uint8_t plan, n, force, seat;         // 組長：有沒有帶轉法、這一組幾片、指定的圖案（255＝不指定）；seat：全部排下來我是第幾片（1 起算，給遙控器看）
  uint32_t startMs;                     // 組長：這一次幾點開始轉（組長的時鐘，毫秒）
  uint16_t ids[3];                      // 組長：這一組 1、2、3 號是哪幾片
  uint16_t brakeMs[3];                  // 每一號：開始轉之後第幾毫秒開始煞車
  uint16_t lenMs[3];                    // 每一號：煞車幾毫秒
  uint8_t speed[3];                     // 每一號：每秒捲幾排
  uint8_t over10[3];                    // 每一號：轉過頭幾排（×10）
  uint8_t muteN, muted, pad[2];         // 按了幾次 SW4（只看有沒有變）、現在靜音嗎（大家照組長的）
};
const uint32_t REMOTE_TAG = 0x31544D52; // 遙控器封包的開頭（跟「拉霸機遙控器」約好的）
const uint8_t SYM_NONE = 255, SYM_RANDOM = 254;   // 不指定圖案、中獎但圖案隨機
struct RemoteMsg { uint32_t tag; uint16_t cmdN; uint8_t sym, pad; };   // 遙控器：按第幾次、停在哪個圖案
union RxBuf { SlotMsg s; RemoteMsg r; };

// ───── 狀態 ─────
const int Q = ((TURN % 360 + 360) % 360) / 90;
const int MAXP = 24;
struct Peer { uint16_t id; uint32_t tMs; float boot, last; uint8_t reqN, reqSeen, muteN, muteSeen, spinN, res; };
Peer peers[MAXP];
int peerN = 0;
uint16_t myId = 0;
int groupN = 1, groupIdx = 0, myPos = 0, shownN = -1, shownPos = -1, shownIdx = 0;
uint16_t members[3] = {NO_ID, NO_ID, NO_ID}, leader = NO_ID;
float showNumAt = 1e9f;                 // 號碼從第幾秒開始亮（亮 1.5 秒）
uint8_t reqN = 0, muteN = 0;
bool muted = !SOUND;
float muteShowAt = -100;                 // 喇叭圖示從第幾秒開始亮
bool busy = false;                      // 組長：這一組還在轉
float busyUntil = 0;
SlotMsg plan;                           // 這一次的轉法（組長自己排的，或收到組長的）
bool planOn = false, judged = false;
uint16_t planLeader = NO_ID;
uint8_t planSpin = 0;
float planStart = 0;
uint8_t mySpin = 0, myRes = 255;
float winT = -100, lastSend = -100, lastT = 0;
bool sendNow = false;
int songStep = -1;
bool songRest = false;
RxBuf rxBuf;
uint16_t remoteId = NO_ID, remoteN = 0;  // 最近處理過的遙控器、它按的第幾次

// 轉輪：s＝圖案帶往下捲了幾排；停住時 s 對齊到某個圖案（9 的倍數），整個圖案剛好填滿燈板
enum { R_IDLE, R_WAIT, R_UP, R_SPIN, R_AIM, R_BRAKE, R_BACK };
int rs = R_IDLE, stripPos = 0, force = -1;
float s = 0, sPrev = 0, v = 0, vmax = 0, accT = 0.3f, wobF = 2, wobPh = 0, bT = 1, D = 0, kExp = 3, dist = 0, s0 = 0, tb = 0, F = 0, startAt = 0, brakeAt = 0, t0 = 0;
int lastUnit = 0;
int baseOff = 0, mapOff = 0, mapUnit = 0;  // 圖案帶的起點；指定圖案時，第 mapUnit 個以後（還沒進畫面的）再挪 mapOff 個
bool mapOn = false;

float rnd() { return random(10000) / 10000.0f; }
float wrap(float a, float n) { float r = fmodf(a, n); return r < 0 ? r + n : r; }
void beep(float hz, float sec) {        // 音高照 TONE 調；1000 Hz 以下這顆蜂鳴器很小聲，音量開大一點補回來
  if (muted) return;
  hz *= TONE;
  buzzer.volume(hz < 1000 ? fminf(1, VOLUME * 1.6f) : VOLUME);
  buzzer.beep(hz, sec);
}
void setMuted(bool m, float now) {
  if (m == muted) return;
  muted = m; muteShowAt = now; sendNow = true;
  if (muted) { songStep = -1; buzzer.off(); }
  Serial.println(muted ? "[拉霸] 靜音" : "[拉霸] 有聲音");
}

// ───── 畫圖：全部經過 px()，照 TURN 轉正再點亮 ─────
Color colorOf(char ch) {
  switch (ch) {
    case 'R': return rgb(235, 30, 30);  case 'r': return rgb(110, 10, 10);
    case 'O': return rgb(255, 90, 0);
    case 'Y': return rgb(255, 180, 0);  case 'y': return rgb(150, 80, 0);
    case 'G': return rgb(30, 220, 60);  case 'g': return rgb(10, 90, 25);
    case 'C': return rgb(0, 190, 255);  case 'c': return rgb(10, 60, 130);
    case 'P': return rgb(140, 50, 255); case 'p': return rgb(60, 20, 120);
    case 'M': return rgb(255, 30, 160);
    case 'W': return rgb(230, 230, 230);
  }
  return BLACK;
}
void px(int x, int y, Color c) {
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
#ifdef __EMSCRIPTEN__
  const int q = 0;                      // 網頁預覽一律畫正的
#else
  const int q = Q;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
int symOf(int unit) {                   // 圖案帶第 unit 個是哪個圖案（往上是負的）
  int i = (unit + baseOff + (mapOn && unit <= mapUnit ? mapOff : 0)) % NSYM;
  return STRIPS[stripPos][i < 0 ? i + NSYM : i];
}
Color stripColor(float y, int x) {      // 圖案帶第 y 排、第 x 欄是什麼顏色（空隙那一排不亮）
  int unit = (int)floorf(floorf(y) / PITCH), row = (int)floorf(y) - unit * PITCH;
  if (row >= 8) return BLACK;
  return colorOf(ART[symOf(unit)][row][x]);
}
void drawReel(bool blank) {
  if (blank) return;
  float ds = s - sPrev;
  int K = BLUR ? constrain((int)ceilf(fabsf(ds) * 3), 1, 10) : 1;
  for (int y = 0; y < 8; y++)
    for (int x = 0; x < 8; x++) {
      if (K == 1) { px(x, y, stripColor(y - s, x)); continue; }
      int r = 0, g = 0, b = 0;
      for (int k = 0; k < K; k++) { Color c = stripColor(y - (sPrev + ds * (k + 0.5f) / K), x); r += c.r; g += c.g; b += c.b; }
      px(x, y, rgb(r / K, g / K, b / K));
    }
}
void drawNumber(int n, Color c) {       // 3×5 的號碼放在正中間
  for (int r = 0; r < 5; r++)
    for (int k = 0; k < 3; k++)
      if ((TINY[n % 10][r] >> (2 - k)) & 1) px(3 + k, 1 + r, c);
}

const uint8_t SPEAKER[8] = {0x10, 0x30, 0xF0, 0xF0, 0xF0, 0xF0, 0x30, 0x10};   // 左半邊的喇叭（128＝最左）
const uint8_t WAVES[8] = {0, 0x02, 0x09, 0x05, 0x05, 0x09, 0x02, 0}, CROSS[8] = {0, 0, 0x05, 0x02, 0x05, 0, 0, 0};
void drawSpeaker(bool off) {
  for (int y = 0; y < 8; y++)
    for (int x = 0; x < 8; x++) {
      if (SPEAKER[y] & (128 >> x)) px(x, y, off ? rgb(90, 90, 90) : WHITE);
      if ((off ? CROSS[y] : WAVES[y]) & (128 >> x)) px(x, y, off ? RED : rgb(30, 220, 60));
    }
}

// ───── 轉輪 ─────
int symAt(float pos) { return symOf((int)roundf(-pos / PITCH)); }   // 停在 pos 時是哪個圖案
void useStrip(int p) {                  // 換成第 p 號的圖案帶（只在停著的時候換），畫面上的圖案保持一樣
  if (stripPos == p) return;
  int cur = symAt(s);
  stripPos = p; baseOff = 0; mapOn = false;
  for (int i = 0; i < NSYM; i++) if (STRIPS[p][i] == cur) s = -i * PITCH;
  sPrev = s;
}
float finalAhead(float minS) { return ceilf(minS / PITCH) * PITCH; }   // 對齊到圖案、而且 ≥ minS 的位置
void aimAt(int sym, float now) {        // 指定圖案：先算好會停在哪，把還沒進畫面的圖案帶挪一下，讓那一格剛好是指定的；轉法、停的時間都不變
  F = finalAhead(fmaxf(s + vmax * fmaxf(0, brakeAt - now) + vmax * bT / 4 - D, s + PITCH));
  int unitF = (int)roundf(-F / PITCH);
  for (int i = 0; i < NSYM; i++) if (STRIPS[stripPos][i] == sym) mapOff = ((i - unitF - baseOff) % NSYM + NSYM) % NSYM;
  mapUnit = (int)floorf(floorf(-s) / PITCH) - 1;
  mapOn = true;
}
void reelStart(float at, float brk, float T, float spd, float over, int sym) {
  if (mapOn) { baseOff = (baseOff + mapOff) % NSYM; mapOn = false; }
  s = wrap(s, STRIP_ROWS); sPrev = s;   // 停著的時候把 s 收回一圈之內，數字才不會越來越大
  rs = R_WAIT; startAt = at; brakeAt = brk; bT = T; vmax = spd; D = over; force = sym;
  accT = 0.25f + rnd() * 0.2f; wobF = 1.5f + rnd() * 2; wobPh = rnd() * 6.28f;
  lastUnit = (int)floorf(s / PITCH); myRes = 255;
}
void lockReel() {
  s = F; v = 0; rs = R_IDLE; myRes = symAt(F); sendNow = true;
  beep(700 - myPos * 60, 0.035f);
  Serial.printf("[拉霸] 第 %d 號停住：%s\n", myPos + 1, NAMES[myRes]);
}
void beginBrake(float now) {            // 煞車 bT 秒：位置 = 1-(1-u)^k，k 照現在的速度算（速度接得上），k 越大尾巴越長
  dist = F + D - s; kExp = fmaxf(1.5f, v * bT / fmaxf(0.5f, dist)); s0 = s; tb = now; rs = R_BRAKE;
}
void reelStep(float now, float dt) {
  sPrev = s;
  if (rs == R_WAIT) { if (now >= startAt) { rs = R_UP; t0 = now; } }
  else if (rs == R_UP) {
    float k = fminf(1, (now - t0) / accT);
    v = vmax * k * k; s += v * dt;
    if (k >= 1) rs = R_SPIN;
  } else if (rs == R_SPIN || rs == R_AIM) {
    v = vmax * (1 + 0.03f * sinf(6.283f * wobF * now + wobPh));
    s += v * dt;
    float vt = v * bT;
    if (force >= 0 && !mapOn) aimAt(force, now);
    if (rs == R_SPIN && now >= brakeAt) {
      if (force < 0) F = finalAhead(s + vt / 4 - D);
      if (F + D - s > vt / 4 + PITCH + 1) rs = R_AIM; else beginBrake(now);
    } else if (rs == R_AIM && F + D - s <= vt / 3.5f) beginBrake(now);
  } else if (rs == R_BRAKE) {
    float u = fminf(1, (now - tb) / bT);
    s = s0 + dist * (1 - powf(1 - u, kExp));
    v = kExp * dist / bT * powf(1 - u, kExp - 1);
    if (u >= 1) {
      if (D < 0.35f) lockReel();
      else { s = F + D; v = 0; rs = R_BACK; t0 = now; beep(1300 - myPos * 80, 0.015f); }
    }
  } else if (rs == R_BACK) {            // 往回轉：頭尾慢、中間快，回到圖案就停，不晃
    float Tb = BACK_SEC * (0.45f + 0.55f * fminf(1, D / PITCH)), w = fminf(1, (now - t0) / Tb);
    s = F + D * (0.5f + 0.5f * cosf(HALF_TURN * w));
    if (w >= 1) lockReel();
  }
  if (rs != R_IDLE) {                   // 每捲過一個圖案「喀」一聲
    int u = (int)floorf(s / PITCH);
    if (u != lastUnit) { lastUnit = u; beep(2200 + myPos * 250, 0.01f); }
  }
}

// ───── 組隊：大家都在送「我開機多久了」，照開機先後排，每 GROUP_MAX 片一組 ─────
Peer* findPeer(uint16_t id) { for (int i = 0; i < peerN; i++) if (peers[i].id == id) return &peers[i]; return 0; }
void updateGroup(float now) {
  float boot[MAXP + 1]; uint16_t ids[MAXP + 1]; int n = 0;
  boot[n] = 0; ids[n++] = myId;         // 自己：開機的那一刻＝自己時鐘的 0 秒；別片照開機時間插進去
  for (int i = 0; i < peerN; i++)
    if (now - peers[i].last <= LOST_SEC) {
      int j = n++;
      while (j > 0 && peers[i].boot < boot[j - 1]) { boot[j] = boot[j - 1]; ids[j] = ids[j - 1]; j--; }
      boot[j] = peers[i].boot; ids[j] = peers[i].id;
    }
  for (int a = 0; a < n;) {             // 前後差 0.3 秒以內的算一起開機：這幾片改照編號排，每一片算出來才會一樣
    int b = a + 1;
    while (b < n && boot[b] - boot[b - 1] <= 0.3f) b++;
    for (int i = a + 1; i < b; i++)
      for (int j = i; j > a && ids[j] < ids[j - 1]; j--) { uint16_t t = ids[j]; ids[j] = ids[j - 1]; ids[j - 1] = t; }
    a = b;
  }
  int idx = 0;
  for (int j = 0; j < n; j++) if (ids[j] == myId) idx = j;
  int g = idx / GROUP_MAX;
  groupIdx = g;
  groupN = min(GROUP_MAX, n - g * GROUP_MAX);
  myPos = idx - g * GROUP_MAX;
  for (int p = 0; p < 3; p++) members[p] = p < groupN ? ids[g * GROUP_MAX + p] : NO_ID;
  leader = members[0];
  if (groupN != shownN || myPos != shownPos || g != shownIdx) {   // 組隊、換位子：等 0.5 秒沒再變，亮一下號碼
    showNumAt = groupN >= 2 || g > 0 ? now + 0.5f : 1e9f;
    if (shownN >= 0) Serial.printf("[拉霸] 一組 %d 片，我是 %d 號，組長 %04d（第 %d 組）\n", groupN, myPos + 1, leader, g + 1);
    shownN = groupN; shownPos = myPos; shownIdx = g;
  }
  if (rs == R_IDLE) useStrip(myPos % 3);   // 換了號碼：換那一號的圖案帶
}

void followPlan(const SlotMsg& m, uint16_t from, float now, float off);
// ───── 組長：排這一次的轉法 ─────
void leaderStart(float now, int want = SYM_NONE) {   // want：指定停在哪個圖案（遙控器用）
  plan = SlotMsg();
  plan.plan = 1; plan.n = groupN; plan.spinN = (uint8_t)(planSpin + 1);
  for (int p = 0; p < 3; p++) plan.ids[p] = members[p];
  int order[3] = {0, 1, 2};
  if (!ORDERED) for (int i = groupN - 1; i > 0; i--) { int j = random(i + 1); int t = order[i]; order[i] = order[j]; order[j] = t; }
  float nearT = 0;
  for (int j = 0; j < groupN; j++) {    // 停住的先後：order[0] 先停，後面每個晚 STAGGER（0.6～1.4 倍）；各自往前推算什麼時候煞車
    int p = order[j];
    float T = BRAKE_SEC * (1 + BRAKE_VAR * (rnd() * 2 - 1)), brk;
    if (j == 0) { brk = FIRST_STOP * (0.85f + 0.3f * rnd()); nearT = brk + T; }
    else { nearT += STAGGER * (0.6f + 0.8f * rnd()); brk = fmaxf(0.7f, nearT - T); }
    plan.brakeMs[p] = (uint16_t)(brk * 1000); plan.lenMs[p] = (uint16_t)(T * 1000);
    plan.speed[p] = (uint8_t)constrain(SPEED * (1 + SPREAD * (rnd() * 2 - 1)), 5, 250);
    plan.over10[p] = (uint8_t)constrain((rnd() < OVER_CHANCE ? OVER_MAX * (0.35f + 0.65f * rnd()) : 0) * 10, 0, 250);
  }
  if (ALWAYS_WIN && want == SYM_NONE) want = SYM_RANDOM;
  if (want != SYM_NONE && groupN == 1) want = SEVEN;   // 只有一片：停在 7 才算中獎
  plan.force = want == SYM_RANDOM ? (uint8_t)random(NSYM) : (uint8_t)want;
  plan.startMs = (uint32_t)((now + 0.12f) * 1000);
  busy = true; busyUntil = now + 25;
  Serial.printf("[拉霸] 組長開始轉（第 %d 次，%d 片）\n", plan.spinN, groupN);
  followPlan(plan, myId, now, 0);
}
void followPlan(const SlotMsg& m, uint16_t from, float now, float off) {   // 照組長排的轉：off＝組長的時鐘比我的快幾秒
  int p = -1;
  for (int i = 0; i < m.n && i < 3; i++) if (m.ids[i] == myId) p = i;
  if (p < 0) return;
  plan = m; planOn = true; judged = false; planLeader = from; planSpin = m.spinN; mySpin = m.spinN;
  float start = m.startMs / 1000.0f - off;
  planStart = start;
  if (rs == R_IDLE) useStrip(p % 3);
  reelStart(fmaxf(now, start), start + m.brakeMs[p] / 1000.0f, m.lenMs[p] / 1000.0f, m.speed[p], m.over10[p] / 10.0f, m.force == 255 ? -1 : m.force);
  sendNow = true;
  if (from != myId) Serial.printf("[拉霸] 跟著組長轉（第 %d 次）\n", m.spinN);
}
void judge(float now) {                 // 這一組都停了：全部一樣（只有一片時是 7）就中獎
  if (!planOn || judged) return;
  int got = 0, first = -1;
  bool same = true;
  for (int i = 0; i < plan.n && i < 3; i++) {
    int r = -1;
    if (plan.ids[i] == myId) { if (mySpin == planSpin && myRes != 255) r = myRes; }
    else { Peer* q = findPeer(plan.ids[i]); if (q && q->spinN == planSpin && q->res != 255) r = q->res; }
    if (r < 0) continue;
    got++;
    if (first < 0) first = r; else if (r != first) same = false;
  }
  bool timeout = now - planStart > 25;
  if (got < plan.n && !timeout) return;
  judged = true; busy = false;
  if (got == plan.n && (plan.n >= 2 ? same : first == SEVEN)) {
    winT = now;
    if (myId == planLeader && !muted) { songStep = 0; songRest = false; }
    Serial.printf("[拉霸] 中獎！%d 片都是 %s\n", plan.n, NAMES[first]);
  }
}
void onPress(float now) {
  if (rs != R_IDLE) return;             // 自己還在轉
  if (leader == myId) { if (!busy) leaderStart(now); }
  else { reqN++; sendNow = true; }      // 請組長開始
}

// ───── 收、送封包 ─────
void onRemote(const RemoteMsg& m, uint16_t from, float now) {   // 遙控器：只有第一組的組長理它；同一次按會收到很多包，只算一次
  if (leader != myId || groupIdx != 0 || (from == remoteId && m.cmdN == remoteN)) return;
  remoteId = from; remoteN = m.cmdN;
  if (busy || rs != R_IDLE) return;     // 還在轉：這一下不算
  Serial.println("[拉霸] 遙控器");
  leaderStart(now, m.sym);
}
void receive(float now) {
  int len;
  while ((len = link.read(&rxBuf, sizeof(rxBuf))) > 0) {
    uint16_t from = (uint16_t)link.from();
    if (len == (int)sizeof(RemoteMsg) && rxBuf.r.tag == REMOTE_TAG) { onRemote(rxBuf.r, from, now); continue; }
    if (len < (int)sizeof(SlotMsg)) continue;
    const SlotMsg& rx = rxBuf.s;
    float at = link.at(), boot = at - rx.tMs / 1000.0f;
    Peer* q = findPeer(from);
    if (!q && peerN < MAXP) { q = &peers[peerN++]; q->id = from; q->boot = boot; q->reqSeen = rx.reqN; q->muteSeen = rx.muteN; q->last = -100; q->tMs = rx.tMs; }
    if (!q) continue;
    if (rx.tMs < q->tMs) { q->boot = boot; q->reqSeen = rx.reqN; q->muteSeen = rx.muteN; }   // 它的時鐘倒退了＝重新開過機：開機時間重算
    q->tMs = rx.tMs;
    if (boot < q->boot) q->boot = boot;   // 無線只會晚到：估出來最早的那個最準
    if (now - q->last > LOST_SEC) { q->reqSeen = rx.reqN; q->muteSeen = rx.muteN; }   // 離開又回來：舊的按鈕次數不算
    q->last = now; q->reqN = rx.reqN; q->muteN = rx.muteN; q->spinN = rx.spinN; q->res = rx.res;
    if (from == leader && from != myId) setMuted(rx.muted, now);
    if (rx.plan && from == leader && from != myId && (from != planLeader || rx.spinN != planSpin))
      followPlan(rx, from, now, rx.tMs / 1000.0f - at);
  }
}
void sendStuff(float now) {
  bool leading = leader == myId && busy;
  if (!sendNow && now - lastSend < (leading ? 0.05f : 0.25f)) return;
  SlotMsg m = leading ? plan : SlotMsg();
  m.plan = leading ? 1 : 0;
  m.tMs = (uint32_t)(now * 1000);
  m.spinning = rs != R_IDLE; m.reqN = reqN; m.spinN = mySpin; m.res = rs == R_IDLE ? myRes : 255;
  if (leading) m.spinN = planSpin;
  m.muteN = muteN; m.muted = muted;
  m.seat = (uint8_t)(groupIdx * GROUP_MAX + myPos + 1);
  link.send(&m, sizeof(m));
  lastSend = now; sendNow = false;
}
void songTick() {
  if (songStep < 0 || buzzer.playing()) return;
  if (songRest) { buzzer.beep(0, 0.03f); songRest = false; return; }
  if (songStep >= 4) { songStep = -1; return; }
  beep(SONG[songStep], SONG_SEC[songStep]);
  songStep++;
  songRest = true;
}

void setup() {
  begin();
  brightness(BRIGHT);
  myId = (uint16_t)link.id();
  stripPos = 0; s = -random(NSYM) * PITCH; sPrev = s; myRes = symAt(s);   // 開機先停在隨機一個圖案
  Serial.printf("[拉霸] 這一片的編號 %04d，無線%s\n", myId, link.ready() ? "開好了" : "沒開成功（只能自己玩）");
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  bool press = button1.clicked() | button2.clicked() | button3.clicked(), mute = button4.clicked();
  receive(now);
  updateGroup(now);
  if (press) onPress(now);
  if (mute) {                           // SW4：組長直接切換，組員請組長切換
    if (leader == myId) setMuted(!muted, now);
    else { muteN++; sendNow = true; }
  }
  if (leader == myId)                   // 組長：組員按了就照做（還在轉的時候按開始不算）
    for (int i = 0; i < peerN; i++) {
      Peer& q = peers[i];
      bool inGroup = false;
      for (int p = 1; p < groupN; p++) if (members[p] == q.id) inGroup = true;
      if (q.muteN != q.muteSeen) { bool odd = (uint8_t)(q.muteN - q.muteSeen) & 1; q.muteSeen = q.muteN; if (inGroup && odd) setMuted(!muted, now); }
      if (q.reqN != q.reqSeen) { q.reqSeen = q.reqN; if (inGroup && !busy && rs == R_IDLE) leaderStart(now); }
    }
  if (busy && now > busyUntil) busy = false;
  reelStep(now, dt);
  judge(now);
  sendStuff(now);
  songTick();
  clear();
  bool idle = rs == R_IDLE;             // 號碼、喇叭只在停著的時候亮，不會蓋到轉輪
  if (idle && now - muteShowAt < 0.8f) drawSpeaker(muted);
  else if (idle && now >= showNumAt && now < showNumAt + 1.5f) drawNumber(myPos + 1, groupIdx == 0 ? WHITE : rgb(255, 90, 0));
  else drawReel(winT > 0 && now - winT < 1.6f && ((int)((now - winT) * 8)) % 2 == 1);
  show();
}
