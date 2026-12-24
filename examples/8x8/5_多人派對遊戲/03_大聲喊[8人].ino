// 大聲喊
// @desc 2～8 人，大家圍一圈，每片燈板一個顏色；你的角落亮起別人的顏色，就大聲喊「藍色，右上！」，藍色的人按右上那顆，全隊按對 13 張就贏，全部燈板一起亮彩虹
// 板子轉成 USB 朝下來玩（TURN = 270），平放圍一圈。外框一直亮你的顏色：1 號紅、2 號黃、3 號綠、4 號藍、5 號紫、6 號白、7 號橘、8 號青。
// 指令：你的燈板角落長出一塊「別人的顏色」，就大聲喊出那個顏色和那個角，例如「藍色，右上！」。
// 聽到有人喊你的顏色，就按你燈板上同一個角的按鈕（四個角各對一顆按鈕）。按對了，喊的人會換一張新的指令。
// 外框裡面那一圈是全隊的進度：從靠自己的中間往兩邊長，按對一張往前一步；按對 13 張繞滿一圈，全隊就贏了：這時候全部的燈板一起亮彩虹、放一段音樂（平常按對沒有），然後開新的一局。沒有時間限制、不會扣命。
// 防亂按：同一個人連續按錯 3 次（按到沒有人要的按鈕），全隊的進度退一步，他那一片整面亮紅叉、閃兩下，閃的時候按鈕沒有作用。
// 先開機的是 1 號，照 1、2、3… 往右手邊排；有人加入或離開，大家亮一次號碼（亮號碼的時候暫停，按鈕不算）。
// 中途有人離開，其他人的顏色不變（號碼往前補）；喊給他的指令作廢、換一張新的，新來的人補上空出來的顏色。
// 最多 8 個顏色：第 9 片起外框跑一顆小光點，先在旁邊看，有人離開就補上他的顏色。只有自己一片時是練習：角落亮哪個角就按哪個角。
// 沒有主控板：由其中一片在背後當裁判，它關機了會自動換下一片當。
// 網頁預覽的畫面是正的，按鈕照板子轉好的位置：按鈕 2 左上、4 右上、1 左下、3 右下。
#define PANEL 8
#define LINK "shout"                       // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

struct C3 { float r, g, b; };              // 一個顏色（算的時候用小數）
struct Card { uint8_t to, info; };         // 一張指令：喊給哪個顏色、info＝哪個角（0–1 位元）＋狀態（2–3）＋第幾張（4–7）

// ───── 可以調的地方 ─────
const int TURN = 270;                      // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.075f;               // 整面亮度：0.075＝接電腦、接行動電源一樣亮
const float VOLUME = 0.5f;                 // 按對、過關的音量 0–1
const float SOFT_VOLUME = 0.3f;            // 自己的燈板來了新指令：小小聲提醒
const float MISS_VOLUME = 0.12f;           // 按到沒有人要的按鈕：悶悶的一聲（0＝不出聲）
const int NEED = 13;                       // 全隊按對幾張過關（裡面那一圈有 20 格：13＝按對一張亮一到兩格）
const float FIRST_MIN = 0.3f, FIRST_MAX = 2.0f;   // 一圈開始（或暫停完）後，幾秒內出第一張指令
const float NEXT_MIN = 0.8f, NEXT_MAX = 1.6f;     // 指令按對之後，再隔幾秒出下一張
const float GROW_SEC = 0.45f;              // 新指令從角落長出來要幾秒
const float FADE_SEC = 0.5f;               // 按對、作廢的指令幾秒消失
const int STRIKES = 3;                     // 連續按錯幾次退一格、亮紅叉
const float MASH_SEC = 3.0f;               // 剛按錯這麼多秒以內矇到的，連錯次數不歸零（不然四顆輪流亂按還是有賺）
const float X_SEC = 1.2f;                  // 紅叉閃兩下總共幾秒（這段時間按鈕沒有作用）
const float CLEAR_SEC = 4.0f;              // 過關的彩虹幾秒（音樂大約 3 秒）
const float SEAT_SEC = 2.5f;               // 有人加入、離開時，號碼亮幾秒（這段時間暫停）
const float LOST_SEC = 4;                  // 幾秒沒報到就當作離開
// 八個顏色，照號碼排（1 號紅、2 號黃…；橘、青跟別的顏色比較像，排最後，第 7、8 片才用到）。直接寫燈珠的「階」：BRIGHT 0.075 時燈珠每個顏色只有 0–12 這 13 階（12＝最亮）。
// 燈珠沒有 gamma、綠光看起來特別亮：橘色的綠是紅的三成（10 比 3），再少像紅、再多像黃；紅色不要加藍，加 1 就變桃紅；
// 白色的藍少一點（9），燈珠的白才不會偏藍；藍色加一點綠（1），比較不像紫色。
const uint8_t COLOR[8][3] = {
  {12, 0, 0},                              // 紅
  {12, 10, 0},                             // 黃
  {0, 12, 0},                              // 綠
  {0, 1, 12},                              // 藍
  {7, 0, 12},                              // 紫
  {12, 12, 9},                             // 白
  {10, 3, 0},                              // 橘（跟紅、黃比較像，第 7 片才用到）
  {0, 11, 11},                             // 青（比較難喊，第 8 片才用到）
};
const C3 CLEAR_C = {255, 255, 255};        // 過關時跟著音樂往外擴的光圈
const C3 WAIT_C = {150, 160, 215};         // 還在找別人、在旁邊看的時候的灰藍色

// ───── 燈板之間約好的（一起玩的燈板要用同一份程式） ─────
const int MAX_BOARDS = 24;                 // 最多幾片（有顏色的最多 8 片，其他的在旁邊看）
const int NCOL = 8;                        // 幾個顏色
const uint8_t NO_COL = 255;                // 沒有顏色、指令沒有對象
enum { G_SEAT, G_PLAY, G_CLEAR };          // 亮號碼（暫停）、玩、過關
enum { C_NONE, C_LIVE, C_DONE, C_VOID };   // 指令：沒有、等人按、按對了、作廢
const uint8_t K_REPORT = 41, K_STATE = 42; // 封包的種類
struct Report {                            // 每一片 → 裁判：我在、我按了哪些角
  uint8_t kind, presses;                   // 按過幾次（一直往上加，滿了繞回 0）
  uint16_t uid, up, keys;                  // 我的編號、我開機多久了（0.1 秒）、最近 8 次按的角（一次 2 位元，最新的在最右邊）
};
struct State {                             // 裁判 → 全場（每秒 10 次，有事情馬上送）
  uint8_t kind, phase, seats, done;        // 階段、用過幾個位子、這一圈按對幾張
  uint16_t round, ref;                     // 過關幾次（換一圈就加 1）、裁判的編號
  uint8_t solo, age;                       // 只有一片有顏色（練習）、這個階段開始多久了（0.02 秒；大家的過關音樂才對得齊）
  uint16_t id[MAX_BOARDS];                 // 每個位子是哪一片
  uint8_t alive[(MAX_BOARDS + 7) / 8];     // 每個位子現在在不在（一個位子一個位元）
  uint8_t col[MAX_BOARDS];                 // 每個位子的顏色（NO_COL＝在旁邊看）
  Card card[NCOL];                         // 每個顏色燈板上的指令
  uint8_t bust[NCOL];                      // 每個顏色連錯被罰過幾次（多一次，那一片就亮紅叉）
};
union Packet { uint8_t kind; Report r; State s; };
struct Beep { float at, hz, len, vol; };

// ───── 程式裡用的 ─────
const char *const COLOR_NAME[NCOL] = {"紅", "黃", "綠", "藍", "紫", "白", "橘", "青"};
const char *const CORNER_NAME[4] = {"左上", "左下", "右上", "右下"};
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
const int BTN[4][4] = {{1, 3, 2, 4}, {3, 4, 1, 2}, {4, 2, 3, 1}, {2, 1, 4, 3}};   // [方向][角]：左上、左下、右上、右下各按第幾顆
// 下面的座標都是 USB 朝下、正著看（x 往右、y 往下，y＝7 那排靠自己）
const int CORNER[4][2] = {{0, 0}, {0, 7}, {7, 0}, {7, 7}};                                        // 指令從這一格長出來，長成 3×3
const int GAP[4][4][2] = {{{3, 0}, {0, 3}, {3, 1}, {1, 3}}, {{3, 7}, {0, 4}, {3, 6}, {1, 4}}, {{4, 0}, {7, 3}, {4, 1}, {6, 3}}, {{4, 7}, {7, 4}, {4, 6}, {6, 4}}};   // 指令和兩圈框線之間空一格
const int HIT[4][2][2] = {{{0, 3}, {0, 2}}, {{0, 4}, {0, 5}}, {{7, 3}, {7, 2}}, {{7, 4}, {7, 5}}};   // 按下去時，外框靠那顆按鈕的兩格
const int FRAME_XY[14][2] = {{3, 7}, {2, 7}, {1, 7}, {0, 7}, {0, 6}, {0, 5}, {0, 4}, {0, 3}, {0, 2}, {0, 1}, {0, 0}, {1, 0}, {2, 0}, {3, 0}};   // 左半邊的外框，從靠自己那邊往上（右半邊對稱）
const int INNER_XY[10][2] = {{3, 6}, {2, 6}, {1, 6}, {1, 5}, {1, 4}, {1, 3}, {1, 2}, {1, 1}, {2, 1}, {3, 1}};   // 左半邊的內圈（進度），一樣從靠自己那邊往上
const uint8_t DIGITS[10][5] = {            // 3×5 的數字
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};

// ───── 大家都知道的事 ─────
State st;                                  // 現在的狀態：裁判自己算的，或最近一次收到裁判的
Packet rx;                                 // 讀封包用的空位
int order[MAX_BOARDS], N = 0, me = -1;     // 現在在場的照順序是哪幾個位子、幾片、我排第幾（從 0 數，-1＝還沒排進去）
uint16_t myUid = 0;                        // 我的編號（跟別人撞到就換一個）
bool joined = false, referee = false;      // 加入了嗎、我是裁判嗎
float lastHeard = -100, searchUntil = 0;   // 最後一次收到裁判、開機後找別人找到第幾秒

float rnd() { return random(10000) / 10000.0f; }
float between(float a, float b) { return a + (b - a) * rnd(); }
float clamp01(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
bool isAlive(const State &s, int i) { return s.alive[i >> 3] >> (i & 7) & 1; }
int aliveCount(const State &s) { int n = 0; for (int i = 0; i < s.seats && i < MAX_BOARDS; i++) n += isAlive(s, i); return n; }
void setAlive(int i, bool on) { if (on) st.alive[i >> 3] |= 1 << (i & 7); else st.alive[i >> 3] &= ~(1 << (i & 7)); }
int seatOf(uint16_t uid) { for (int i = 0; i < st.seats; i++) if (st.id[i] == uid) return i; return -1; }
int cardBtn(const Card &c) { return c.info & 3; }
int cardState(const Card &c) { return (c.info >> 2) & 3; }
int cardNo(const Card &c) { return c.info >> 4; }
void buildOrder() {
  N = 0;
  me = -1;
  for (int i = 0; i < st.seats && i < MAX_BOARDS; i++)
    if (isAlive(st, i)) { if (st.id[i] == myUid) me = N; order[N++] = i; }
}
int myColor() { if (me < 0) return NO_COL; uint8_t c = st.col[order[me]]; return c < NCOL ? c : NO_COL; }
int colorSeat(int c) { for (int i = 0; i < N; i++) if (st.col[order[i]] == c) return order[i]; return -1; }   // 這個顏色是哪個位子（-1＝沒人）
int colorCount() { int n = 0; for (int i = 0; i < N; i++) n += st.col[order[i]] < NCOL; return n; }

// ───── 裁判（每一片都會，只有一片在當） ─────
float seatLast[MAX_BOARDS], seatBoot[MAX_BOARDS], seatNew[MAX_BOARDS];   // 每個位子：最後報到、開機、排進來的時間
uint8_t seatPress[MAX_BOARDS];             // 每個位子：已經算過它按到第幾次
bool seatKnown[MAX_BOARDS];                // seatPress 對上了沒（剛排進來、剛換裁判時還不知道）
uint16_t owner[NCOL];                      // 每個顏色現在是哪一片（換人了，跟它有關的指令就作廢）
uint8_t lastTo[NCOL];                      // 每個顏色上一張指令喊給誰（下一張盡量換人）
float nextAt[NCOL];                        // 每個顏色什麼時候出下一張指令
uint8_t strikes[NCOL];                     // 每個顏色連續按錯幾次了
float badAt[NCOL];                         // 每個顏色最近一次按錯的時間
float nextSend = 0, phaseAt = 0;
bool push = false;                         // 有事情要馬上告訴大家

void setCard(int c, int s) { st.card[c].info = (st.card[c].info & ~0x0C) | (s << 2); push = true; }
void voidCard(int c) { if (cardState(st.card[c]) == C_LIVE) setCard(c, C_VOID); }
void swapSeat(int a, int b, bool keepCol) {   // keepCol：顏色留在位子上（剛排進來的照號碼拿顏色）
  bool on = isAlive(st, a);
  setAlive(a, isAlive(st, b));
  setAlive(b, on);
  uint16_t id = st.id[a]; st.id[a] = st.id[b]; st.id[b] = id;
  if (!keepCol) { uint8_t c = st.col[a]; st.col[a] = st.col[b]; st.col[b] = c; }
  uint8_t p = seatPress[a]; seatPress[a] = seatPress[b]; seatPress[b] = p;
  bool k = seatKnown[a]; seatKnown[a] = seatKnown[b]; seatKnown[b] = k;
  float v = seatLast[a]; seatLast[a] = seatLast[b]; seatLast[b] = v;
  v = seatBoot[a]; seatBoot[a] = seatBoot[b]; seatBoot[b] = v;
  v = seatNew[a]; seatNew[a] = seatNew[b]; seatNew[b] = v;
}
int addSeat(uint16_t uid, float now, float boot) {   // 排在最後面；位子都用過了，就拿掉離開最久的那一個
  if (st.seats >= MAX_BOARDS) {
    int old = -1;
    for (int i = 0; i < st.seats; i++) if (!isAlive(st, i) && (old < 0 || seatLast[i] < seatLast[old])) old = i;
    if (old < 0) return -1;
    for (int i = old; i + 1 < st.seats; i++) swapSeat(i, i + 1, false);
    st.seats--;
    setAlive(st.seats, false);
  }
  int i = st.seats++;
  st.id[i] = uid;
  st.col[i] = NO_COL;
  setAlive(i, false);
  seatKnown[i] = false;
  seatBoot[i] = boot;
  seatNew[i] = now;
  while (i > 0 && seatNew[i - 1] > now - 3 && seatBoot[i - 1] > boot) { swapSeat(i - 1, i, true); i--; }   // 幾秒內一起排進來的：照開機的先後排
  buildOrder();
  return i;
}
void assignColors() {                      // 離開的放掉顏色；還沒有顏色的，照號碼拿最前面空著的顏色
  bool taken[NCOL] = {};
  for (int i = 0; i < st.seats; i++) {
    uint8_t c = st.col[i];
    if (!isAlive(st, i) || c >= NCOL || taken[c]) st.col[i] = NO_COL;
    else taken[c] = true;
  }
  for (int n = 0; n < N; n++) {
    int i = order[n];
    if (st.col[i] != NO_COL) continue;
    for (int c = 0; c < NCOL; c++) if (!taken[c]) { st.col[i] = c; taken[c] = true; break; }
  }
}
void seatsChanged(float now) {             // 有人加入、離開：重新排號碼、分顏色，亮一次號碼
  buildOrder();
  assignColors();
  bool solo = colorCount() == 1;
  for (int c = 0; c < NCOL; c++) {         // 換了人的顏色：它的指令、喊給它的指令都作廢
    int s = colorSeat(c);
    uint16_t u = s >= 0 ? st.id[s] : 0xFFFF;
    if (u == owner[c]) continue;
    owner[c] = u;
    voidCard(c);
    for (int o = 0; o < NCOL; o++) if (st.card[o].to == c) voidCard(o);
  }
  if (solo != (st.solo != 0)) {            // 練習 ↔ 一起玩：指令的意思不一樣了，全部作廢
    st.solo = solo;
    for (int c = 0; c < NCOL; c++) voidCard(c);
  }
  st.phase = G_SEAT;
  phaseAt = now;
  push = true;
  Serial.printf("[大聲喊] 裁判：現在 %d 片，%d 片有顏色%s\n", N, colorCount(), solo ? "（練習）" : "");
}
void startPlay(float now) {                // 開始玩（一圈開始、暫停完）：還沒有指令的，過一下就出一張
  st.phase = G_PLAY;
  phaseAt = now;
  for (int c = 0; c < NCOL; c++) {
    strikes[c] = 0;
    badAt[c] = -9;
    if (cardState(st.card[c]) != C_LIVE) nextAt[c] = now + between(FIRST_MIN, FIRST_MAX);
  }
  push = true;
}
void newCard(int c, float now) {           // 給顏色 c 一張新指令：在場的別人 × 四個角，沒有人在喊的；盡量不要連續兩張給同一片
  bool used[NCOL][4] = {};
  for (int i = 0; i < NCOL; i++) if (cardState(st.card[i]) == C_LIVE && st.card[i].to < NCOL) used[st.card[i].to][cardBtn(st.card[i])] = true;
  int pick[NCOL * 4], n = 0;
  for (int pass = 0; pass < 2 && n == 0; pass++)
    for (int o = 0; o < NCOL; o++) {
      if (o == c || (pass == 0 && o == lastTo[c])) continue;
      if (!st.solo && colorSeat(o) < 0) continue;   // 練習的時候隨便挑一個別的顏色
      for (int k = 0; k < 4; k++) if (st.solo || !used[o][k]) pick[n++] = o * 4 + k;
    }
  if (n == 0) { nextAt[c] = now + 1; return; }
  int p = pick[random(n)];
  st.card[c].to = p / 4;
  st.card[c].info = (p & 3) | (C_LIVE << 2) | (((cardNo(st.card[c]) + 1) & 15) << 4);
  lastTo[c] = p / 4;
  nextAt[c] = 1e9f;
  push = true;
}
void clearRound(float now) {               // 過關：還沒按的指令作廢，進度歸零，再來一圈
  st.phase = G_CLEAR;
  phaseAt = now;
  st.round++;
  st.done = 0;
  for (int c = 0; c < NCOL; c++) voidCard(c);
  push = true;
  Serial.println("[大聲喊] 裁判：過關！");
}
void onPress(int seat, int k, float now) { // 有人按了第 k 個角
  if (st.phase != G_PLAY) return;          // 亮號碼、過關的時候不算
  int c = st.col[seat];
  if (c >= NCOL) return;                   // 在旁邊看的不算
  for (int i = 0; i < NCOL; i++) {
    const Card &x = st.card[i];
    if (cardState(x) != C_LIVE || cardBtn(x) != k || !(st.solo ? i == c : x.to == c)) continue;
    setCard(i, C_DONE);
    nextAt[i] = now + FADE_SEC + between(NEXT_MIN, NEXT_MAX);
    st.done++;
    if (now - badAt[c] > MASH_SEC) strikes[c] = 0;
    Serial.printf("[大聲喊] 裁判：%s色喊的%s，%s色按對了（%d/%d）\n", COLOR_NAME[i], CORNER_NAME[k], COLOR_NAME[c], st.done, NEED);
    if (st.done >= NEED) clearRound(now);
    return;
  }
  strikes[c]++;                            // 沒有人要這顆：記一次，連錯 STRIKES 次才退一格
  badAt[c] = now;
  Serial.printf("[大聲喊] 裁判：%s色按了%s，沒有人要（連錯 %d 次）\n", COLOR_NAME[c], CORNER_NAME[k], strikes[c]);
  if (strikes[c] < STRIKES) return;
  strikes[c] = 0;
  if (st.done > 0) st.done--;
  st.bust[c]++;
  push = true;
  Serial.printf("[大聲喊] 裁判：%s色連錯 %d 次，退一格（%d/%d）\n", COLOR_NAME[c], STRIKES, st.done, NEED);
}
void firstReferee(float now) {             // 找不到別人：我是 1 號，也是裁判
  st = State{};
  st.kind = K_STATE;
  st.ref = myUid;
  st.round = myUid & 0x3FFF;
  for (int i = 0; i < MAX_BOARDS; i++) st.col[i] = NO_COL;
  for (int c = 0; c < NCOL; c++) { st.card[c].to = NO_COL; owner[c] = 0xFFFF; lastTo[c] = NO_COL; }
  int i = addSeat(myUid, now, 0);
  seatLast[i] = now;
  setAlive(i, true);
  joined = referee = true;
  seatsChanged(now);
}
void takeOver(float now) {                 // 裁判不見了：換我當，先亮一次號碼
  int old = seatOf(st.ref);
  for (int i = 0; i < st.seats; i++) { seatLast[i] = fmaxf(seatLast[i], now - LOST_SEC + 1.5f); seatKnown[i] = false; }
  if (old >= 0) seatLast[old] = -100;
  referee = true;
  st.ref = myUid;
  for (int c = 0; c < NCOL; c++) { int s = colorSeat(c); owner[c] = s >= 0 ? st.id[s] : 0xFFFF; lastTo[c] = NO_COL; nextAt[c] = 1e9f; }
  st.phase = G_SEAT;
  phaseAt = now;
  push = true;
  Serial.println("[大聲喊] 裁判不見了，換我當");
}
void refereeStep(float now) {
  int mine = seatOf(myUid);
  if (mine < 0) mine = addSeat(myUid, now, 0);
  if (mine >= 0) seatLast[mine] = now;
  bool changed = false;
  for (int i = 0; i < st.seats; i++) {
    bool on = st.id[i] == myUid || now - seatLast[i] <= LOST_SEC;
    if (on != isAlive(st, i)) { setAlive(i, on); changed = true; }
  }
  if (changed) seatsChanged(now);
  float wait = now - phaseAt;
  if ((st.phase == G_SEAT && wait >= SEAT_SEC) || (st.phase == G_CLEAR && wait >= CLEAR_SEC)) startPlay(now);
  else if (st.phase == G_PLAY)
    for (int c = 0; c < NCOL; c++)
      if (cardState(st.card[c]) != C_LIVE && now >= nextAt[c] && colorSeat(c) >= 0) newCard(c, now);
}

// ───── 收封包 ─────
void newUid() {                            // 跟別人撞號了：換一個編號
  int i = seatOf(myUid);
  uint16_t id = (uint16_t)(link.id() + 10000 * (1 + (random(5) + (int)(seconds() * 977)) % 5));
  if (referee) { if (i >= 0) st.id[i] = id; st.ref = id; }
  myUid = id;
}
void onReport(const Report &r, float at) {
  if (r.uid == myUid) { newUid(); return; }
  if (!joined || !referee) return;
  int i = seatOf(r.uid);
  if (i < 0) {
    i = addSeat(r.uid, at, at - r.up * 0.1f);
    if (i < 0) return;
  }
  seatLast[i] = at;
  uint8_t n = r.presses - seatPress[i];    // 有幾次新的按鈕
  if (!seatKnown[i] || n > 16) { seatKnown[i] = true; seatPress[i] = r.presses; return; }   // 剛認識（或差太多）：從現在開始算
  if (n > 8) n = 8;                        // 封包只記得最近 8 次
  for (int j = n - 1; j >= 0; j--) onPress(i, (r.keys >> (2 * j)) & 3, at);
  seatPress[i] = r.presses;
}
bool better(const State &a, const State &b) {   // 同時有兩個裁判：人多的那一邊留下，一樣多就看編號小的
  int na = aliveCount(a), nb = aliveCount(b);
  return na != nb ? na > nb : a.ref < b.ref;
}
uint16_t seenClear = 0;                    // 看過第幾次過關（每過一次關放一次動畫）
int seenBust = -1;                         // 看過第幾次紅叉（-1＝剛加入或換了裁判，從現在開始算）
void onState(const State &s, float at) {
  if (s.ref == myUid) { newUid(); return; }
  bool same = joined && !referee && s.ref == st.ref;
  if (joined && !same && !better(s, st) && (referee || at - lastHeard < 0.5f)) return;
  if (!joined) seenClear = s.round;        // 剛加入：前面的過關不用再放一次
  if (!same) seenBust = -1;
  if (referee) Serial.println("[大聲喊] 遇到人比較多的一群，改聽它的裁判");
  st = s;
  if (st.seats > MAX_BOARDS) st.seats = MAX_BOARDS;
  joined = true;
  referee = false;
  lastHeard = at;
}

// ───── 聲音 ─────
const int BEEPS = 24;                      // 最多排幾個音
Beep beepQ[BEEPS];
int beepN = 0;
void addBeep(float at, float hz, float len, float vol) { if (beepN < BEEPS && vol > 0) beepQ[beepN++] = {at, hz, len, vol}; }
void runBeeps(float now) {
  for (int i = 0; i < beepN; i++)
    if (now >= beepQ[i].at) {
      buzzer.volume(beepQ[i].vol);
      buzzer.beep(beepQ[i].hz, beepQ[i].len);
      for (int j = i; j + 1 < beepN; j++) beepQ[j] = beepQ[j + 1];
      beepN--;
      return;
    }
}
void soundNew(float now) { addBeep(now, 1900, 0.035f, SOFT_VOLUME); addBeep(now + 0.06f, 2500, 0.035f, SOFT_VOLUME); }   // 我的燈板來了新指令
void soundDone(float now) { addBeep(now, 2600, 0.05f, VOLUME); addBeep(now + 0.06f, 3300, 0.07f, VOLUME); }          // 按對了（喊的人、按的人都響）
void soundBust(float now) { addBeep(now, 420, 0.28f, VOLUME); addBeep(now + X_SEC / 2, 420, 0.28f, VOLUME); }       // 連錯被罰：「叭、叭」兩聲，跟著紅叉
// 過關的音樂：第幾拍開始、響幾拍、音高
struct Note { uint8_t at, len; uint16_t hz; };
const Note TUNE[] = {{0, 1, 2093}, {1, 1, 2093}, {2, 1, 2093}, {3, 2, 2637}, {5, 1, 2349}, {6, 1, 2637}, {7, 2, 3136},
                     {9, 1, 3520}, {10, 1, 3136}, {11, 1, 2637}, {12, 1, 3136}, {13, 1, 3520}, {14, 1, 3951}, {15, 5, 4186}};
const int NOTES = sizeof(TUNE) / sizeof(TUNE[0]);
const float TUNE_AT = 0.3f, BEAT = 0.13f;  // 過關後幾秒開始、一拍幾秒
void soundClear(float t0, float now) {     // t0：過關的時間；晚收到的從中間接上，大家才會一起響
  for (int i = 0; i < NOTES; i++) {
    float at = t0 + TUNE_AT + TUNE[i].at * BEAT;
    if (at > now - 0.03f) addBeep(at, TUNE[i].hz, TUNE[i].len * BEAT - 0.045f, VOLUME);   // 每個音之間停一下，同一個音連著彈才聽得出來
  }
}

// ───── 每一片自己的 ─────
uint8_t presses = 0;                       // 按過幾次（報給裁判）
uint16_t keys = 0;                         // 最近 8 次按的角
int quick = 0;                             // 剛按過：接下來幾包報得快一點
float nextReport = 0;
uint8_t localDone[NCOL];                   // 我按對了哪一張（張數＋1）：裁判還沒回之前，同一張不要再算一次
int seenCol = -2;                          // 上一格我的顏色
uint8_t seenInfo = 0, seenTo = 0;          // 上一格我的指令
int shownSt = C_NONE, shownTo = 0, shownBtn = 0;   // 畫面上的指令
float cardT0 = -9, cardEnd = -9;           // 指令長出來、消失的時間
float hitAt = -9, lastBad = -9;            // 最近一次按（角落閃一下）、按錯的聲音不要連著響
int hitK = 0;
bool hitOk = false;
int lastPhase = -1, seatSaid = -1;         // 上一格的階段、亮號碼時印過的號碼和顏色
float bustAt = -9;                         // 紅叉開始的時間
float clearAt = -9, colorAt = -9, shown = 0, lastNow = 0;   // 過關、拿到顏色的時間；進度亮到哪（0–1，慢慢跟上）

void watchCard(float now) {                // 看我的指令有沒有換：新的就長出來、按對了就閃一下
  int c = myColor(), key = me < 0 ? -1 : c;
  if (key != seenCol) {                    // 剛排進來、拿到顏色、換了顏色：從頭看
    seenCol = key;
    seenBust = -1;
    colorAt = now;
    shownSt = C_NONE;
    if (c < NCOL) { seenInfo = st.card[c].info; seenTo = st.card[c].to; Serial.printf("[大聲喊] 我是 %d 號，%s色\n", me + 1, COLOR_NAME[c]); }
    else if (me >= 0) Serial.printf("[大聲喊] 我是 %d 號，顏色用完了，先在旁邊看\n", me + 1);
    if (c < NCOL && cardState(st.card[c]) == C_LIVE) { shownSt = C_LIVE; shownTo = seenTo; shownBtn = cardBtn(st.card[c]); cardT0 = now; }
    return;
  }
  if (c >= NCOL) return;
  if (seenBust >= 0 && st.bust[c] != seenBust && st.phase == G_PLAY) {   // 我連錯被罰了
    bustAt = now;
    beepN = 0;
    soundBust(now);
    Serial.println("[大聲喊] 連錯被罰：紅叉");
  }
  seenBust = st.bust[c];
  const Card &x = st.card[c];
  if (x.info == seenInfo && x.to == seenTo) return;
  int s = cardState(x);
  bool fresh = (x.info >> 4) != (seenInfo >> 4);
  if (s == C_LIVE && (fresh || shownSt != C_LIVE)) {
    cardT0 = now;
    if (st.phase == G_PLAY) soundNew(now);
    Serial.printf("[大聲喊] 指令：%s色，%s\n", x.to < NCOL ? COLOR_NAME[x.to] : "？", CORNER_NAME[cardBtn(x)]);
  } else if (s != C_LIVE && shownSt == C_LIVE) {
    cardEnd = now;
    if (s == C_DONE && !st.solo) soundDone(now);   // 練習的時候按的人就是自己，按下去已經響過了
  }
  shownSt = s;
  shownTo = x.to;
  shownBtn = cardBtn(x);
  seenInfo = x.info;
  seenTo = x.to;
}
bool wanted(int k) {                       // 現在有沒有人要我按第 k 個角
  int c = myColor();
  if (c >= NCOL) return false;
  for (int i = 0; i < NCOL; i++) {
    const Card &x = st.card[i];
    if (cardState(x) != C_LIVE || cardBtn(x) != k || localDone[i] == (x.info >> 4) + 1) continue;
    if (st.solo ? i == c : x.to == c) { localDone[i] = (x.info >> 4) + 1; return true; }
  }
  return false;
}
bool pressed(int n) { return n == 1 ? button1.clicked() : n == 2 ? button2.clicked() : n == 3 ? button3.clicked() : button4.clicked(); }

// ───── 畫面 ─────
float fb[HEIGHT][WIDTH][3];                // 這一格的畫面（先混在這裡，最後一次送出去）
int toByte(float v) { return v < 0 ? 0 : (v > 255 ? 255 : (int)(v + 0.5f)); }
void px(int x, int y, Color c) {           // 照 TURN 轉正再點亮
#ifdef __EMSCRIPTEN__
  const int q = 0;                         // 網頁預覽一律畫正的
#else
  const int q = Q;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
C3 ledColor(const uint8_t *c) { return {c[0] * 21.25f, c[1] * 21.25f, c[2] * 21.25f}; }   // 燈珠的階（0–12）換成 0–255
C3 mixC(C3 a, C3 b, float k) { return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k}; }
void setPx(int x, int y, C3 c) { if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) { fb[y][x][0] = c.r; fb[y][x][1] = c.g; fb[y][x][2] = c.b; } }
void mixPx(int x, int y, C3 c, float k) {  // 把一格往顏色 c 混過去 k（0–1）
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || k <= 0) return;
  k = fminf(k, 1);
  fb[y][x][0] += (c.r - fb[y][x][0]) * k;
  fb[y][x][1] += (c.g - fb[y][x][1]) * k;
  fb[y][x][2] += (c.b - fb[y][x][2]) * k;
}
void mulPx(int x, int y, float k) { if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) for (int i = 0; i < 3; i++) fb[y][x][i] *= clamp01(k); }
void drawRing(float r, C3 c, float k) {    // 從中間往外的一圈
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) mixPx(x, y, c, k * fmaxf(0, 1 - fabsf(hypotf(x - 3.5f, y - 3.5f) - r)));
}
C3 rainbow(float h) {                      // 彩虹的顏色，h 每 1 繞一圈（綠光特別亮，壓低一點）
  h = (h - floorf(h)) * 6;
  float r = clamp01(fabsf(h - 3) - 1), g = clamp01(2 - fabsf(h - 2)), b = clamp01(2 - fabsf(h - 4));
  return {r * 255, g * 215, b * 255};
}
void drawClear(float e) {                  // 過關：彩虹從中間往外蓋滿整面、一直流，長音的時候擴一圈白光；e：過關幾秒了
  float out = clamp01((CLEAR_SEC - e) / 0.4f);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) mixPx(x, y, rainbow((x + y) / 14.0f - e * 0.7f), out * clamp01((e - 0.25f) * 10 - hypotf(x - 3.5f, y - 3.5f)));
  for (int i = 0; i < NOTES; i++) {
    float u = e - TUNE_AT - TUNE[i].at * BEAT;
    if (TUNE[i].len > 1 && u > 0 && u < 0.6f) drawRing(u * 10, CLEAR_C, 0.9f * (1 - u / 0.6f));
  }
}
void drawNumber(int v, C3 c) {             // 整片顯示一個號碼（1–99）
  for (int y = 0; y < 5; y++)
    for (int x = 0; x < 3; x++) {
      if (v >= 10) {
        if (DIGITS[v / 10 % 10][y] >> (2 - x) & 1) setPx(x, 1 + y, c);
        if (DIGITS[v % 10][y] >> (2 - x) & 1) setPx(4 + x, 1 + y, c);
      } else if (DIGITS[v][y] >> (2 - x) & 1) setPx(2 + x, 1 + y, c);
    }
}
void drawFrame(int c, float prog, float grow) {   // 外框＝我的顏色；裡面那一圈＝全隊的進度，左右輪流一次多一格；grow：剛拿到顏色時外框長出來（0–14）
  C3 k = ledColor(COLOR[c]);
  for (int i = 0; i < 14 && i < grow; i++) {
    setPx(FRAME_XY[i][0], FRAME_XY[i][1], k);
    setPx(WIDTH - 1 - FRAME_XY[i][0], FRAME_XY[i][1], k);
  }
  for (int n = 0; n < 20; n++) {
    int x = INNER_XY[n / 2][0], y = INNER_XY[n / 2][1];
    if (prog * 20 - n > 0.5f) setPx(n % 2 ? WIDTH - 1 - x : x, y, k);   // 整格亮或不亮（半亮的顏色會跑掉）
  }
}
void drawCard(float now) {                 // 角落的指令：喊給誰的顏色，長成 3×3
  if (shownSt == C_NONE || shownTo >= NCOL) return;
  float grow = clamp01((now - cardT0) / GROW_SEC);
  float a = shownSt == C_LIVE ? fminf(1, grow * 1.5f) : clamp01(1 - (now - cardEnd) / FADE_SEC);
  if (a <= 0) return;
  C3 tc = ledColor(COLOR[shownTo]);
  if (shownSt == C_DONE) tc = mixC(tc, {255, 255, 255}, clamp01(1 - (now - cardEnd) / FADE_SEC * 2.5f) * 0.85f);   // 按對了：閃白一下再消失
  float r = shownSt == C_LIVE ? grow * 3 : (shownSt == C_VOID ? 3 * a : 3);                                          // 作廢：縮回角落
  int cx = CORNER[shownBtn][0], cy = CORNER[shownBtn][1];
  for (int i = 0; i < 4; i++) mulPx(GAP[shownBtn][i][0], GAP[shownBtn][i][1], 1 - a);
  for (int j = 0; j < 3; j++)
    for (int i = 0; i < 3; i++) {
      float v = clamp01(r - max(i, j));
      if (v > 0) mixPx(cx ? 7 - i : i, cy ? 7 - j : j, tc, a * v);
    }
}
void drawBust(float e) {                   // 連錯被罰：整面只剩一個紅叉，閃兩下；e：開始幾秒了
  bool on = fmodf(e, X_SEC / 2) < X_SEC * 0.3f;
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) setPx(x, y, {on && (x == y || x + y == WIDTH - 1) ? 255.0f : 0.0f, 0, 0});
}
void perimeter(int i, int &x, int &y) {    // 外圈第 i 格（從左上角順時針）
  i = ((i % 28) + 28) % 28;
  if (i < 8) { x = i; y = 0; }
  else if (i < 15) { x = 7; y = i - 7; }
  else if (i < 22) { x = 21 - i; y = 7; }
  else { x = 0; y = 28 - i; }
}

void setup() {
  begin();
#ifdef __EMSCRIPTEN__
  brightness(0.45f);                       // 網頁預覽：照 BRIGHT 會暗到看不見，預覽另外調亮（板子上照 BRIGHT）
#else
  brightness(BRIGHT);
#endif
  myUid = link.id();
  searchUntil = 1.5f + myUid % 50 / 100.0f;   // 同時開機的錯開一點，才分得出先後
  Serial.printf("[大聲喊] 這一片的編號 %04d，無線%s\n", myUid, link.ready() ? "開好了" : "沒開成功");
}

void loop() {
  float now = seconds(), dt = fminf(0.1f, fmaxf(0, now - lastNow));
  lastNow = now;
  int len;
  while ((len = link.read(&rx, sizeof(rx))) > 0) {
    if (len == (int)sizeof(Report) && rx.kind == K_REPORT) onReport(rx.r, link.at());
    else if (len == (int)sizeof(State) && rx.kind == K_STATE) onState(rx.s, link.at());
  }
  if (!joined && now >= searchUntil) firstReferee(now);
  buildOrder();
  if (joined && !referee && now - lastHeard > 1.2f + 0.35f * (me >= 0 ? me : N + myUid % 10)) { takeOver(now); buildOrder(); }
  if (referee) refereeStep(now);

  int phase = joined ? st.phase : -1;
  if (phase != lastPhase) {
    if (phase == G_PLAY && lastPhase == G_SEAT && shownSt == C_LIVE) cardT0 = now;   // 亮完號碼：指令重新長出來
    if (lastPhase == G_CLEAR) beepN = 0;   // 過關放到一半有人加入、離開：音樂停掉
    lastPhase = phase;
    seatSaid = -1;
  }
  if (phase == G_SEAT && me >= 0 && seatSaid != (me + 1) * 256 + myColor()) {   // 亮號碼（號碼、顏色變了再印一次）
    seatSaid = (me + 1) * 256 + myColor();
    Serial.printf("[大聲喊] 亮號碼：%d 號，%s\n", me + 1, myColor() < NCOL ? COLOR_NAME[myColor()] : "在旁邊看");
  }
  if (phase == G_CLEAR && st.round != seenClear) { seenClear = st.round; clearAt = referee ? phaseAt : lastHeard - st.age * 0.02f; if (me >= 0) soundClear(clearAt, now); }
  for (int i = 0; i < NCOL; i++) if (cardState(st.card[i]) != C_LIVE) localDone[i] = 0;
  if (joined) watchCard(now);

  for (int k = 0; k < 4; k++) {            // 四個角的按鈕
    if (!pressed(BTN[Q][k])) continue;
    if (phase != G_PLAY || myColor() >= NCOL) continue;   // 亮號碼、過關、在旁邊看的時候不算
    if (now - bustAt < X_SEC) continue;    // 紅叉還在閃：按了沒用
    bool ok = wanted(k);
    hitAt = now;
    hitK = k;
    hitOk = ok;
    if (ok) soundDone(now);
    else if (now - lastBad > 0.6f) { lastBad = now; addBeep(now, 140, 0.035f, MISS_VOLUME); }
    Serial.printf("[大聲喊] 按%s：%s\n", CORNER_NAME[k], ok ? "對" : "沒有人要");
    presses++;
    keys = (uint16_t)(keys << 2 | k);
    if (referee) onPress(order[me], k, now);
    else { quick = 3; nextReport = now; }
  }
  if (joined && !referee && now >= nextReport) {
    Report r = {K_REPORT, presses, myUid, (uint16_t)fminf(now * 10, 65000), keys};
    link.send(&r, sizeof(r));
    if (quick > 0) quick--;
    nextReport = now + (quick > 0 ? 0.07f : 0.35f + 0.1f * rnd());
  }
  if (referee && (push || now >= nextSend)) {   // 裁判：每秒 10 次，有事情馬上送
    push = false;
    nextSend = now + 0.1f;
    st.age = (uint8_t)fminf(255, (now - phaseAt) * 50);
    link.send(&st, sizeof(st));
  }

  float goal = phase == G_CLEAR ? (now - clearAt < 1.2f ? 1 : 0) : floorf(st.done * 20.0f / NEED + 0.5f) / 20;   // 進度慢慢跟上；過關先亮滿一下再退回零
  shown += (goal - shown) * fminf(1, dt * (phase == G_CLEAR && goal == 0 ? 5 : 7));

  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) fb[y][x][0] = fb[y][x][1] = fb[y][x][2] = 0;
  int c = myColor();
  if (phase < 0 || me < 0) drawRing(fmodf(now * 5, 5.5f), WAIT_C, 0.5f);    // 還在找別人
  else if (phase == G_SEAT) drawNumber(me + 1, c < NCOL ? ledColor(COLOR[c]) : WAIT_C);   // 亮號碼（用自己的顏色）
  else if (c >= NCOL) {                    // 在旁邊看：外圈跑一顆小光點
    float p = now * 5;
    for (int i = 0; i < 3; i++) { int x, y; perimeter((int)p - i, x, y); mixPx(x, y, WAIT_C, 0.5f - 0.15f * i); }
  } else {
    drawFrame(c, shown, clamp01((now - colorAt) / 0.8f) * 14);
    if (phase == G_PLAY || now - cardEnd < FADE_SEC) drawCard(now);
    float e = (now - hitAt) / 0.35f;       // 按下去：按對了靠那顆按鈕的兩格閃白，按到沒人要的就暗一下
    if (e < 1)
      for (int i = 0; i < 2; i++) {
        if (hitOk) mixPx(HIT[hitK][i][0], HIT[hitK][i][1], {255, 255, 255}, 1 - e);
        else mulPx(HIT[hitK][i][0], HIT[hitK][i][1], e);
      }
  }
  if (phase == G_PLAY && c < NCOL && now - bustAt < X_SEC) drawBust(now - bustAt);
  if (phase == G_CLEAR && me >= 0) drawClear(now - clearAt);   // 過關：每一片都是彩虹（在旁邊看的也有）
  if (!link.ready()) mixPx(WIDTH - 1, 0, {255, 0, 0}, 1);   // 無線沒開成功：角落一格紅色
  runBeeps(now);

  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) px(x, y, rgb(toByte(fb[y][x][0]), toByte(fb[y][x][1]), toByte(fb[y][x][2])));
  show();
}
