// 心臟病
// @desc 大家圍一圈輪流翻牌、一起喊 1 到 9：喊的跟翻到的一樣就搶著按，最慢的扣一顆心，不一樣卻按了也扣，留到最後的贏。開機就加入
// 板子轉成 USB 朝下來玩（TURN = 270），四顆按鈕按哪一顆都算。
// 先開機的是 1 號，照 1、2、3… 往右手邊排（平放圍一圈，最後一號的右邊接回 1 號）。有人加入或離開，大家會亮一次號碼。
// 照號碼輪流翻牌：輪到的那片亮兩個數字，左邊白色是大家一起喊的 1 到 9，右邊彩色是翻出來的牌。下一片的左邊會先亮起來，越翻越快。
// 兩個數字一樣就趕快按：最後一個按的、來不及按的扣一顆心；不一樣卻按了也扣。最下面的紅色方塊是剩幾顆心（扣掉的閃幾下就熄掉），
//   最先按的那片馬上響成功的音效（往上三個音），播完才輪到扣心的響失敗的音效（往下四個音）；
//   扣完就出局（畫上叉叉），留到最後的那片整片彩虹，然後大家滿血開新的一局。中途加入的人也是滿血，下一輪就一起玩。
// 只有一片的時候是練習：一樣的時候來得及按就不扣心。
// 沒有主控板：由其中一片在背後當裁判（照每一片按下去的時間判斷誰最慢），它關機了會自動換下一片當。
#define PANEL 8
#define LINK "heart"                       // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

struct C3 { float r, g, b; };              // 一個顏色（算的時候用小數）

// ───── 可以調的地方 ─────
const int TURN = 270;                      // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270
const float BRIGHT = 0.075f;               // 整面亮度：0.075＝接電腦、接行動電源一樣亮
const float VOLUME = 0.5f;                 // 翻牌、按下去、贏了的音量 0–1
const float LOSE_VOLUME = 0.5f;            // 失敗（扣心）、出局的音量 0–1（0＝不出聲）
// 下面這幾個一起玩的時候照當裁判那片的設定（每一片最好用同一份）
const int LIVES = 3;                       // 每人幾顆心（1–4）
const float CARD_SEC = 1.2f;               // 一開始每張牌停幾秒
const float CARD_FAST = 0.6f;              // 最快每張牌停幾秒
const int FAST_AFTER = 40;                 // 一局翻幾張之後到最快
const int SAME_EVERY = 5;                  // 大約每幾張出一次一樣的（每一輪前後差一張）
const float SLAP_SEC = 1.5f;               // 一樣的時候，幾秒內要按
const float JUDGE_SEC = 1.6f;              // 扣心的畫面停幾秒
const float WIN_SEC = 4;                   // 贏了的畫面停幾秒，然後開新的一局
const float SEAT_SEC = 2.5f;               // 有人加入、離開時，號碼亮幾秒
const C3 CARD_C[6] = {{255, 120, 20}, {0, 190, 255}, {60, 230, 90}, {255, 70, 190}, {255, 215, 0}, {170, 100, 255}};   // 牌的顏色，每翻一張換一個（不用白、不用紅）
const C3 CALL_C = {235, 235, 228};         // 喊的數字：白
const C3 HEART_C = {255, 36, 56};          // 還在的心
const C3 HEART_DIM = {58, 12, 16};         // 還在的心，兩次心跳之間往這個暗紅暗一點
const C3 HINT_C = {143, 151, 204};         // 按下去了、下一片的提示：淡紫
const C3 OUT_C = {96, 93, 104};            // 出局的叉叉：灰

// ───── 燈板之間約好的（一起玩的燈板要用同一份程式） ─────
const int MAX_BOARDS = 24;                 // 最多幾片
const float LOST_SEC = 2.5f;               // 幾秒沒報到就當作離開
const float FOUL_WAIT = 0.1f;              // 有人按錯：裁判再等幾秒才宣布（差不多同時按錯的一起扣）
const float FIRST_WAIT = 0.1f;             // 有人按了：裁判再等幾秒才宣布誰先搶到（差不多同時按的封包可能還在路上）
const float LATE_WAIT = 0.25f;             // 按的時間到了：裁判再等幾秒才宣布誰沒按（等還在路上的封包）
enum { G_SEAT, G_PLAY, G_JUDGE, G_WIN };   // 亮號碼、翻牌（開始前的預告、翻牌、搶著按）、扣心、有人贏了
enum { W_NONE, W_SLOW, W_MISS, W_FOUL, W_VOID, W_SAFE };   // 判決：最慢、沒按、按錯、作廢（翻牌的那片不見了）、練習時來得及
enum { P_NONE, P_SLAP, P_FOUL };           // 按的是：沒按、一樣的時候按、不一樣卻按了
const uint8_t NOBODY = 255;                // 還沒有人先搶到
const uint8_t K_REPORT = 21, K_STATE = 22; // 封包的種類
struct Report {                            // 每一片 → 裁判：我在、這一輪我按了沒、什麼時候按的
  uint8_t kind, press;
  uint16_t round, uid, up;                 // 第幾輪、我的編號、我開機多久了（0.1 秒）
  float pressT;                            // 按的時間（裁判的時鐘）
};
struct State {                             // 裁判 → 全場（每秒 10 次，有事情馬上送）
  uint8_t kind, phase, seats, lives;
  uint16_t round, ref;                     // 第幾輪（換一輪、亮號碼、有人贏都加 1）、裁判的編號
  float now, phaseAt, t1;                  // 送出時的時間、這個階段開始的時間、第一張牌翻開的時間（都是裁判的時鐘）
  float cardSec, cardFast, slapSec;        // 裁判的設定：大家照裁判的翻
  float firstAt;                           // 宣布有人先搶到的時間（裁判的時鐘）
  uint16_t seed, cardBase, ver;            // 這一輪的牌（亂數種子）、這一局之前翻過幾張、第幾版（每換一個階段加 1：晚到的舊封包不理它）
  uint8_t ramp, start, same, endK;         // 翻幾張到最快、從哪個位子開始翻、第幾張一樣、停在第幾張
  uint8_t why, solo, endSeat, before;      // 判決是哪一種、只有一片（練習）、停的那張在哪個位子、亮號碼之前在做什麼
  uint8_t first, pad;                      // 這一輪先搶到的是哪個位子（NOBODY＝還沒有人）
  uint16_t id[MAX_BOARDS];                 // 每個位子是哪一片
  uint8_t hearts[MAX_BOARDS];              // 每個位子剩幾顆心
  uint8_t alive[(MAX_BOARDS + 7) / 8], mark[(MAX_BOARDS + 7) / 8];   // 每個位子在不在；扣心的（扣心時）或贏的（贏了時）
};
union Packet { uint8_t kind; Report r; State s; };
struct Beep { float at, hz, len, vol; };

const uint8_t DIGITS[10][5] = {            // 3×5 的數字，一列一個數字（最左邊那一格是最高位）
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};
const uint8_t PIPS[4][4] = {{0x18}, {0x06, 0x60}, {0x03, 0x18, 0xC0}, {0x01, 0x04, 0x20, 0x80}};   // 心排在最下面兩排：一共幾顆 → 每一顆佔哪幾行（一個位元一行）
const int NOTE_OF[10] = {0, NOTE_C6, NOTE_D6, NOTE_E6, NOTE_F6, NOTE_G6, NOTE_A6, NOTE_B6, NOTE_C7, NOTE_D7};   // 喊到幾，翻牌聲就是第幾個音
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度

// ───── 大家都知道的事 ─────
State st;                                  // 現在的狀態：裁判自己算的，或最近一次收到裁判的
Packet rx;                                 // 讀封包用的空位
float seatLast[MAX_BOARDS], seatBoot[MAX_BOARDS], seatNew[MAX_BOARDS];   // 每個位子：最後報到、開機、排進來的時間
int order[MAX_BOARDS], N = 0, me = -1, mySeat = -1;   // 在場的照號碼是哪幾個位子、幾片、我是第幾號（從 0 數，-1＝還沒排進去）、我的位子
int ing[MAX_BOARDS], nIng = 0;             // 還沒出局的照號碼是哪幾個位子、幾片
uint16_t myUid = 0;                        // 我的編號（跟別人撞到就換一個）
bool joined = false, referee = false;      // 加入了嗎、我是裁判嗎
float clockDiff = 0, lastHeard = -100, searchUntil = 0;   // 裁判的時鐘比我的快幾秒、最後一次收到裁判、開機後找別人找到第幾秒

float rnd() { return random(10000) / 10000.0f; }
float h01(int a, int b) {                  // 固定的亂數（同樣的 a、b 每一片算出來都一樣）
  uint32_t h = (uint32_t)a * 374761393u + (uint32_t)b * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return (h & 0xFFFF) / 65536.0f;
}
bool bitOf(const uint8_t *m, int i) { return m[i >> 3] >> (i & 7) & 1; }
void setBit(uint8_t *m, int i, bool on) { if (on) m[i >> 3] |= 1 << (i & 7); else m[i >> 3] &= ~(1 << (i & 7)); }
bool isAlive(const State &s, int i) { return bitOf(s.alive, i); }
int aliveCount(const State &s) { int n = 0; for (int i = 0; i < s.seats && i < MAX_BOARDS; i++) n += isAlive(s, i); return n; }
int seatOf(uint16_t uid) { for (int i = 0; i < st.seats; i++) if (st.id[i] == uid) return i; return -1; }
bool inGame(int i) { return i >= 0 && i < st.seats && isAlive(st, i) && st.hearts[i] > 0; }   // 在場、還沒出局
void buildOrder() {
  N = nIng = 0;
  me = mySeat = -1;
  for (int i = 0; i < st.seats && i < MAX_BOARDS; i++)
    if (isAlive(st, i)) {
      if (st.id[i] == myUid) { me = N; mySeat = i; }
      order[N++] = i;
      if (st.hearts[i] > 0) ing[nIng++] = i;
    }
}
int nextIng(int seat) {                    // seat 右手邊下一個還沒出局的位子（seat 自己不算）；沒有回 -1
  for (int k = 1; k <= st.seats; k++) { int i = (seat + k) % st.seats; if (inGame(i)) return i; }
  return -1;
}

// ───── 牌：裁判只給種子和時間，每一片自己算出同樣的牌 ─────
float cardLen(int n) {                     // 一局裡第 n 張翻開之後，停幾秒換下一張
  float lo = fminf(st.cardSec, st.cardFast);
  return st.cardSec - (st.cardSec - lo) * fminf(1, (float)n / max(1, (int)st.ramp));
}
float readyLen() { return constrain(cardLen(st.cardBase) * 2, 1.0f, 2.4f); }   // 每一輪開始前的預告幾秒
float flipAt(int k) {                      // 這一輪第 k 張（從 1 數）什麼時候翻開
  float t = st.t1;
  for (int j = 1; j < k; j++) t += cardLen(st.cardBase + j);
  return t;
}
int cardNow(float t) {                     // 時間 t 翻到第幾張（0＝還沒翻；最多到一樣的那張）
  int k = 0;
  float f = st.t1;
  while (k < st.same && t >= f) { k++; f += cardLen(st.cardBase + k); }
  return k;
}
int calledAt(int k) { return (k - 1) % 9 + 1; }   // 第 k 張大家喊幾
int cardAt(int k) {                        // 第 k 張翻到幾：一樣的那張就是喊的數字，其他張一定不一樣
  int c = calledAt(k);
  if (k == st.same) return c;
  int v = 1 + (int)(h01(st.seed, k) * 8);
  return v >= c ? v + 1 : v;
}
int colorAt(int k) {                       // 第 k 張的顏色：每一張都跟上一張不一樣
  int c = (int)(h01(st.seed, 100) * 6);
  for (int j = 2; j <= k; j++) c = (c + 1 + (int)(h01(st.seed, 100 + j) * 5)) % 6;
  return c;
}
int turnSeat(int k) {                      // 第 k 張輪到哪個位子：從 start 開始，照號碼往右手邊，跳過出局的
  if (nIng == 0) return -1;
  int p = 0;
  for (int i = 0; i < nIng; i++) if (ing[i] == st.start) p = i;
  return ing[(p + k - 1) % nIng];
}
int classify(float t) {                    // 在時間 t 按下去算什麼：翻牌前不算、一樣的翻開前＝按錯、之後 SLAP_SEC 秒內＝搶拍
  if (t < st.t1) return P_NONE;
  float m = flipAt(st.same);
  if (t < m) return P_FOUL;
  return t < m + st.slapSec ? P_SLAP : P_NONE;
}

// ───── 裁判（每一片都會，只有一片在當） ─────
float nextSend = 0;
bool push = false;                         // 有事情要馬上告訴大家
uint8_t pk[MAX_BOARDS];                    // 這一輪每個位子按了什麼（P_…）
float pt[MAX_BOARDS], pa[MAX_BOARDS];      // 按的時間、裁判收到的時間（都是裁判的時鐘）
const char *WHY[6] = {"", "最慢", "沒按", "按錯", "作廢", "來得及"};

void swapSeat(int a, int b) {
  bool on = isAlive(st, a);
  setBit(st.alive, a, isAlive(st, b));
  setBit(st.alive, b, on);
  uint16_t id = st.id[a]; st.id[a] = st.id[b]; st.id[b] = id;
  uint8_t h = st.hearts[a]; st.hearts[a] = st.hearts[b]; st.hearts[b] = h;
  h = pk[a]; pk[a] = pk[b]; pk[b] = h;
  float v = pt[a]; pt[a] = pt[b]; pt[b] = v;
  v = pa[a]; pa[a] = pa[b]; pa[b] = v;
  v = seatLast[a]; seatLast[a] = seatLast[b]; seatLast[b] = v;
  v = seatBoot[a]; seatBoot[a] = seatBoot[b]; seatBoot[b] = v;
  v = seatNew[a]; seatNew[a] = seatNew[b]; seatNew[b] = v;
  if (st.start == a) st.start = b; else if (st.start == b) st.start = a;
}
int addSeat(uint16_t uid, float now, float boot) {   // 排在最後面（滿血）；位子都用過了，就拿掉離開最久的那一個
  if (st.seats >= MAX_BOARDS) {
    int old = -1;
    for (int i = 0; i < st.seats; i++) if (!isAlive(st, i) && (old < 0 || seatLast[i] < seatLast[old])) old = i;
    if (old < 0) return -1;
    for (int i = old; i + 1 < st.seats; i++) swapSeat(i, i + 1);
    st.seats--;
    setBit(st.alive, st.seats, false);
  }
  int i = st.seats++;
  st.id[i] = uid;
  st.hearts[i] = st.lives;
  setBit(st.alive, i, false);
  pk[i] = P_NONE;
  seatBoot[i] = boot;
  seatNew[i] = now;
  while (i > 0 && seatNew[i - 1] > now - 3 && seatBoot[i - 1] > boot) { swapSeat(i - 1, i); i--; }   // 幾秒內一起排進來的：照開機的先後排
  buildOrder();
  return i;
}
void clearPress() { for (int i = 0; i < MAX_BOARDS; i++) pk[i] = P_NONE; }
void enterSeat(float now, float tGame) {   // 有人加入、離開：大家亮號碼（tGame＝這一輪用的時鐘，算翻到第幾張）
  if (st.phase == G_PLAY) st.endK = cardNow(tGame);
  if (st.phase != G_SEAT) st.before = st.phase;
  st.phase = G_SEAT;
  st.phaseAt = now;
  st.round++;
  clearPress();
  st.ver++;
  push = true;
  Serial.print("[心臟病] 亮號碼：");
  for (int i = 0; i < N; i++) Serial.printf(" %04u", st.id[order[i]]);
  Serial.println();
}
void newRound(float now, int startSeat) {  // 新的一輪：從 1 重新喊，startSeat 先翻
  st.cardBase = min(60000, st.cardBase + st.endK);
  st.endK = 0;
  st.round++;
  st.phase = G_PLAY;
  st.phaseAt = now;
  st.cardSec = CARD_SEC;
  st.cardFast = CARD_FAST;
  st.slapSec = SLAP_SEC;
  st.ramp = constrain(FAST_AFTER, 1, 255);
  st.seed = (uint16_t)random(65536);
  st.same = max(1, SAME_EVERY - 1 + (int)random(3));
  st.start = startSeat;
  st.first = NOBODY;
  st.t1 = now + readyLen();
  clearPress();
  st.ver++;
  push = true;
  Serial.printf("[心臟病] 第 %u 輪：%04u 先翻，第 %d 張一樣，每張 %.2f 秒\n", st.round, st.id[startSeat], st.same, cardLen(st.cardBase + 1));
}
void newGame(float now) {                  // 新的一局：大家滿血、從慢的開始
  st.lives = constrain(LIVES, 1, 4);
  for (int i = 0; i < st.seats; i++) st.hearts[i] = st.lives;
  st.cardBase = 0;
  st.endK = 0;
  buildOrder();
  st.solo = N <= 1;
  Serial.printf("[心臟病] 新的一局，%d 人%s\n", N, st.solo ? "（練習）" : "");
  newRound(now, order[random(N)]);
}
void win(float now, const uint8_t *m) {
  st.round++;
  st.phase = G_WIN;
  st.phaseAt = now;
  int n = 0;
  for (int b = 0; b < (MAX_BOARDS + 7) / 8; b++) st.mark[b] = m[b];
  Serial.print("[心臟病] 贏了：");
  for (int i = 0; i < st.seats; i++) if (bitOf(m, i)) { Serial.printf(" %04u", st.id[i]); n++; }
  Serial.println(n == 0 ? "（沒有人，練習結束）" : n > 1 ? "（平手）" : "");
  st.ver++;
  push = true;
}
void judge(float now, const uint8_t *m, int why, int endK) {   // 宣布這一輪的結果：m 裡的位子扣一顆心
  st.endK = endK;
  st.endSeat = endK > 0 ? turnSeat(endK) : 255;
  st.phase = G_JUDGE;
  st.phaseAt = now;
  st.why = why;
  for (int b = 0; b < (MAX_BOARDS + 7) / 8; b++) st.mark[b] = m[b];
  Serial.printf("[心臟病] 判決 輪%u %s 第%d張 輸", st.round, WHY[why], endK);
  for (int i = 0; i < st.seats; i++) if (bitOf(m, i)) Serial.printf(" %04u", st.id[i]);
  Serial.print(" |");
  for (int j = 0; j < nIng; j++) {
    int i = ing[j];
    if (pk[i] == P_NONE) Serial.printf(" %04u:-", st.id[i]);
    else Serial.printf(" %04u:%s%.3f@%.3f", st.id[i], pk[i] == P_SLAP ? "S" : "F", pt[i], pa[i]);
  }
  Serial.println();
  for (int i = 0; i < st.seats; i++) if (bitOf(m, i) && st.hearts[i] > 0) st.hearts[i]--;
  buildOrder();
  Serial.print("[心臟病] 心");
  for (int i = 0; i < N; i++) Serial.printf(" %04u:%d", st.id[order[i]], st.hearts[order[i]]);
  Serial.println();
  st.ver++;
  push = true;
}
bool endIfLast(float now) {                // 只剩一片沒出局（或最後幾片同時出局）：這一局結束
  if (st.solo || nIng > 1) return false;
  uint8_t m[(MAX_BOARDS + 7) / 8] = {0};
  bool any = false;
  if (nIng == 1) { setBit(m, ing[0], true); any = true; }
  else if (st.phase == G_JUDGE)            // 最後幾片同時出局：平手
    for (int i = 0; i < st.seats; i++) if (bitOf(st.mark, i) && isAlive(st, i)) { setBit(m, i, true); any = true; }
  if (any) win(now, m);
  else newGame(now);
  return true;
}
int startFrom(int seat, float now) {       // 從 seat 開始（它出局了、或好一陣子沒報到，就換右手邊下一個）
  int s = inGame(seat) ? seat : nextIng(seat);
  for (int k = 0; k < nIng && s >= 0 && st.id[s] != myUid && now - seatLast[s] > 1.2f; k++) s = nextIng(s);
  return s < 0 ? (nIng ? ing[0] : order[0]) : s;
}
void afterJudge(float now) {
  if (st.solo) {                           // 練習：心扣完就結束，不然繼續翻
    if (nIng == 0) { uint8_t m[(MAX_BOARDS + 7) / 8] = {0}; win(now, m); }
    else newRound(now, ing[0]);
    return;
  }
  if (endIfLast(now)) return;
  int first = -1;                          // 扣心的人先開始下一輪（好幾個就照號碼第一個）
  for (int i = 0; i < st.seats && first < 0; i++) if (bitOf(st.mark, i) && isAlive(st, i)) first = i;
  if (first < 0) first = st.endSeat < MAX_BOARDS ? nextIng(st.endSeat) : st.start;   // 沒有人扣心（作廢）：右手邊下一個
  newRound(now, startFrom(first < 0 ? 0 : first, now));
}
void resume(float now) {                   // 號碼亮完了：接著玩
  buildOrder();
  bool fresh = true;                       // 還沒有人扣過心：直接開新的一局（開機時一片一片加進來就是這樣）
  for (int j = 0; j < N; j++) if (st.hearts[order[j]] != st.lives) fresh = false;
  if (N <= 1 || st.solo || st.before == G_WIN || fresh) { newGame(now); return; }
  if (endIfLast(now)) return;
  newRound(now, startFrom(st.start < st.seats ? st.start : 0, now));
}
void recordPress(int seat, float t, float arrive) {   // 記下某一片按的時間（只記這一輪第一次按的）
  if (st.phase != G_PLAY || !inGame(seat) || pk[seat] != P_NONE) return;
  int kind = classify(t);
  if (kind == P_NONE) return;
  pk[seat] = kind;
  pt[seat] = t;
  pa[seat] = arrive;
}
void playStep(float now) {
  uint8_t m[(MAX_BOARDS + 7) / 8] = {0};
  float tf = 1e9;                          // 有人按錯：最早按錯的那一刻這一輪就結束了
  for (int j = 0; j < nIng; j++) if (pk[ing[j]] == P_FOUL && pt[ing[j]] < tf) tf = pt[ing[j]];
  if (tf < 1e8) {
    if (now < tf + FOUL_WAIT) return;
    for (int j = 0; j < nIng; j++) if (pk[ing[j]] == P_FOUL && pt[ing[j]] <= tf + 0.05f) setBit(m, ing[j], true);
    judge(now, m, W_FOUL, max(1, cardNow(tf)));
    return;
  }
  float same = flipAt(st.same);
  if (now < same) return;
  int who = -1, first = -1;                // 大家都按了：時間最晚的那一個扣心（練習時不扣）；最早的那一個先搶到
  bool all = true;
  for (int j = 0; j < nIng; j++) {
    int i = ing[j];
    if (pk[i] != P_SLAP) { all = false; continue; }
    if (who < 0 || pt[i] >= pt[who]) who = i;
    if (first < 0 || pt[i] < pt[first]) first = i;
  }
  if (first >= 0 && st.first == NOBODY && (all || now >= pt[first] + FIRST_WAIT)) {   // 宣布誰先搶到：那一片響成功的音效
    st.first = first;
    st.firstAt = now;
    st.ver++;
    push = true;
    Serial.printf("[心臟病] 先搶到 輪%u %04u\n", st.round, st.id[first]);
  }
  if (all) {
    if (!st.solo && who >= 0) setBit(m, who, true);
    judge(now, m, st.solo ? W_SAFE : W_SLOW, st.same);
    return;
  }
  if (now < same + st.slapSec + LATE_WAIT) return;
  int a = turnSeat(st.same);               // 時間到了還有人沒按：翻牌的那片好一陣子沒報到（關機了），沒人看得到牌，這一輪不算
  if (a >= 0 && st.id[a] != myUid && now - seatLast[a] > 1.2f) { judge(now, m, W_VOID, st.same); return; }
  for (int j = 0; j < nIng; j++) if (pk[ing[j]] != P_SLAP) setBit(m, ing[j], true);
  judge(now, m, W_MISS, st.same);
}
void firstReferee(float now) {             // 找不到別人：我是 1 號，也是裁判
  st = State{};
  st.kind = K_STATE;
  st.ref = myUid;
  st.round = myUid & 0x3FFF;
  st.lives = constrain(LIVES, 1, 4);
  st.first = NOBODY;
  int i = addSeat(myUid, now, 0);
  seatLast[i] = now;
  setBit(st.alive, i, true);
  buildOrder();
  joined = referee = true;
  clockDiff = 0;
  st.phase = G_WIN;                        // 亮完號碼就開新的一局
  enterSeat(now, now);
}
void takeOver(float now) {                 // 裁判不見了：換我當，亮一次號碼再接著玩（心照舊）
  int old = seatOf(st.ref);
  for (int i = 0; i < st.seats; i++) seatLast[i] = fmaxf(seatLast[i], now - LOST_SEC + 1.5f);
  if (old >= 0) seatLast[old] = -100;
  Serial.printf("[心臟病] 裁判不見了，換我 %04u 當\n", myUid);
  float tGame = now + clockDiff;
  referee = true;
  st.ref = myUid;
  clockDiff = 0;
  enterSeat(now, tGame);
}
void refereeStep(float now) {
  int mine = seatOf(myUid);
  if (mine < 0) mine = addSeat(myUid, now, 0);
  if (mine >= 0) seatLast[mine] = now;
  bool changed = false;                    // 有人加入、離開：重新排號碼，大家亮一次號碼
  for (int i = 0; i < st.seats; i++) {
    bool on = st.id[i] == myUid || now - seatLast[i] <= LOST_SEC;
    if (on != isAlive(st, i)) { setBit(st.alive, i, on); changed = true; }
  }
  if (changed) { buildOrder(); enterSeat(now, now); }
  float wait = now - st.phaseAt;
  if (st.phase == G_SEAT && wait >= SEAT_SEC) resume(now);
  else if (st.phase == G_JUDGE && wait >= JUDGE_SEC) afterJudge(now);
  else if (st.phase == G_WIN && wait >= WIN_SEC) newGame(now);
  else if (st.phase == G_PLAY) playStep(now);
  if (push || now >= nextSend) {
    nextSend = now + (push ? 0.034f : 0.1f);   // 有事情：馬上送，隔兩格再送一次（掉包也不會晚太多）
    push = false;
    st.now = now;
    link.send(&st, sizeof(st));
  }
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
  if (r.round == st.round && r.press != P_NONE) recordPress(i, r.pressT, at);
}
bool better(const State &a, const State &b) {   // 同時有兩個裁判：人多的那一邊留下，一樣多就看編號小的
  int na = aliveCount(a), nb = aliveCount(b);
  return na != nb ? na > nb : a.ref < b.ref;
}
void onState(const State &s, float at) {
  if (s.ref == myUid) { newUid(); return; }
  bool same = joined && !referee && s.ref == st.ref;
  if (same && (int16_t)(s.ver - st.ver) < 0) { lastHeard = at; return; }   // 比現在這一份還舊（路上耽擱了）：不理它
  if (joined && !same && !better(s, st) && (referee || at - lastHeard < 0.5f)) return;
  float d = s.now - at;                    // 裁判的時鐘比我的快幾秒（含無線在路上的時間）
  if (!same || fabsf(d - clockDiff) > 0.5f) clockDiff = d;
  else if (d > clockDiff) clockDiff = d;   // 在路上花最少時間的那一包最準
  else clockDiff -= 0.0002f;               // 慢慢往回放，兩邊時鐘快慢差一點點也跟得上
  if (referee) Serial.printf("[心臟病] 改聽 %04u 的\n", s.ref);
  st = s;
  if (st.seats > MAX_BOARDS) st.seats = MAX_BOARDS;
  joined = true;
  referee = false;
  lastHeard = at;
}

// ───── 聲音 ─────
Beep beepQ[8];
int beepN = 0;
void addBeep(float at, float hz, float len, float vol) { if (beepN < 8 && vol > 0) beepQ[beepN++] = {at, hz, len, vol}; }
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
const int OK_HZ[3] = {NOTE_G6, NOTE_C7, NOTE_E7}, FAIL_HZ[4] = {NOTE_E6, NOTE_DS6, NOTE_D6, NOTE_CS6};   // 成功：往上三個音；失敗：往下四個音
const float OK_SEC = 0.36f, FAIL_SEC = 0.7f;   // 各播幾秒
void okSound(float at) { for (int i = 0; i < 3; i++) addBeep(at + i * 0.08f, OK_HZ[i], i < 2 ? 0.07f : 0.2f, VOLUME); }
void failSound(float at) { for (int i = 0; i < 4; i++) addBeep(at + i * 0.13f, FAIL_HZ[i], i < 3 ? 0.11f : 0.3f, LOSE_VOLUME); }

// ───── 每一片自己的 ─────
uint8_t myKind = P_NONE;                   // 這一輪我按了什麼
int myRound = -1;                          // ……是第幾輪按的
float myT = 0, pressedAt = -9;             // 按的時間（裁判的時鐘）、按的時候（自己的時鐘）
int quick = 0;                             // 按了之後連送幾包報到，讓裁判早點知道
float nextReport = 0;
int evRound = -1, evPhase = -1, evK = 0, evTick = 0, lastNo = 0;   // 聲音、印出來的事情做到哪了
int prevHearts = -1, okRound = -1;           // 上一格有幾顆心、哪一輪響過成功了
float hitAt = -9, outAt = -9, joinAt = -9; // 剛扣心、出局、加入的時候

bool anyClicked() { return button1.clicked() || button2.clicked() || button3.clicked() || button4.clicked(); }
void handlePress(float now, float t) {     // 按哪一顆都算：記下按的時間（裁判的時鐘），交給裁判判斷
  if (!anyClicked() || !joined || mySeat < 0 || st.phase != G_PLAY || !inGame(mySeat)) return;
  if (myRound == st.round && myKind != P_NONE) return;
  int kind = classify(t);
  if (kind == P_NONE) return;
  myKind = kind;
  myT = t;
  myRound = st.round;
  pressedAt = now;
  addBeep(now, 2600, 0.015f, VOLUME);
  quick = 4;
  nextReport = 0;
  Serial.printf("[心臟病] %s %.3f\n", kind == P_SLAP ? "拍" : "按錯", t);
  if (referee) recordPress(mySeat, t, t);
}
void report(float now) {
  if (!joined || referee || now < nextReport) return;
  Report r = {K_REPORT, (uint8_t)(myRound == st.round ? myKind : P_NONE), st.round, myUid, (uint16_t)fminf(now * 10, 65000), myT};
  link.send(&r, sizeof(r));
  if (quick > 0) quick--;
  nextReport = now + (quick > 0 ? 0.05f : 0.35f + 0.1f * rnd());
}
void events(float now, float t) {          // 翻牌、預告、扣心、贏了：輪到自己的才出聲
  if (!joined || mySeat < 0) return;
  if (me + 1 != lastNo) { lastNo = me + 1; Serial.printf("[心臟病] 我是 %d 號\n", lastNo); }
  if (joinAt < -1) { joinAt = now; addBeep(now, 1760, 0.03f, VOLUME * 0.7f); addBeep(now + 0.06f, 2349, 0.03f, VOLUME * 0.7f); }
  if (st.first == mySeat && okRound != st.round && (st.phase == G_PLAY || st.phase == G_JUDGE)) {   // 我先搶到
    okRound = st.round;
    if (t - st.firstAt < 0.3f) okSound(now);
  }
  if (st.round != evRound || st.phase != evPhase) {
    bool fresh = t - st.phaseAt < 0.3f;    // 剛剛才發生的（不是晚加入才收到的）
    if (st.phase == G_JUDGE && bitOf(st.mark, mySeat) && t - st.phaseAt < 0.7f) {
      float at = now;                      // 有人先搶到：等成功的音效播完再響
      if (st.first != NOBODY) at += fmaxf(0, st.firstAt + OK_SEC + 0.24f - t);
      failSound(at);
      if (st.hearts[mySeat] == 0) { addBeep(at + FAIL_SEC + 0.05f, 392, 0.07f, LOSE_VOLUME); addBeep(at + FAIL_SEC + 0.14f, 262, 0.12f, LOSE_VOLUME); }
    }
    if (st.phase == G_WIN && bitOf(st.mark, mySeat) && fresh)
      for (int i = 0; i < 4; i++) addBeep(now + i * 0.11f, i == 0 ? NOTE_C6 : i == 1 ? NOTE_E6 : i == 2 ? NOTE_G6 : NOTE_C7, 0.09f, VOLUME);
    if (st.round != evRound) { evK = 0; evTick = 0; }
    evRound = st.round;
    evPhase = st.phase;
  }
  if (st.phase == G_PLAY) {
    float half = (st.t1 - st.phaseAt) / 2;
    while (evTick < 2 && t >= st.phaseAt + evTick * half) {   // 預告：先翻的那片響兩下
      if (st.start == mySeat && t - (st.phaseAt + evTick * half) < 0.15f) addBeep(now, NOTE_G6, 0.02f, VOLUME * 0.7f);
      evTick++;
    }
    int k = cardNow(t);
    while (evK < k) {
      evK++;
      if (turnSeat(evK) == mySeat && t - flipAt(evK) < 0.15f) {
        addBeep(now, NOTE_OF[calledAt(evK)], 0.035f, VOLUME);
        Serial.printf("[心臟病] 翻牌 輪%u 第%d張 喊%d 牌%d\n", st.round, evK, calledAt(evK), cardAt(evK));
      }
    }
  }
  int h = st.hearts[mySeat];               // 心少了：那一顆閃；扣完了：過一下畫叉叉
  if (prevHearts < 0) { if (h == 0) outAt = now - 9; }
  else if (h < prevHearts) { hitAt = now; if (h == 0) outAt = now; }
  else if (h > prevHearts) { hitAt = outAt = -9; }
  prevHearts = h;
}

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
void mixPx(int x, int y, C3 c, float k) {  // 把一格往顏色 c 混過去 k（0–1）
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || k <= 0) return;
  k = fminf(k, 1);
  fb[y][x][0] += (c.r - fb[y][x][0]) * k;
  fb[y][x][1] += (c.g - fb[y][x][1]) * k;
  fb[y][x][2] += (c.b - fb[y][x][2]) * k;
}
C3 mixC(C3 a, C3 b, float s) { s = constrain(s, 0.0f, 1.0f); return {a.r + (b.r - a.r) * s, a.g + (b.g - a.g) * s, a.b + (b.b - a.b) * s}; }
void digit(int d, int x0, C3 c, float k) { for (int r = 0; r < 5; r++) for (int q = 0; q < 3; q++) if (DIGITS[d][r] >> (2 - q) & 1) mixPx(x0 + q, r, c, k); }
void drawRing(float r, C3 c, float k) {    // 從中間往外的一圈
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) mixPx(x, y, c, k * fmaxf(0, 1 - fabsf(hypotf(x - 3.5f, y - 3.5f) - r)));
}
void drawNumber(int v) {                   // 亮號碼（1–40）
  if (v >= 10) { digit(v / 10 % 10, 0, CALL_C, 1); digit(v % 10, 4, CALL_C, 1); }
  else digit(v, 2, CALL_C, 1);
}
void paint(float now, float t) {
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) fb[y][x][0] = fb[y][x][1] = fb[y][x][2] = 0;
  if (!joined || mySeat < 0) { drawRing(fmodf(now * 5, 5.5f), HINT_C, 0.5f); return; }   // 還在找別人
  int h = st.hearts[mySeat];
  bool won = st.phase == G_WIN && bitOf(st.mark, mySeat), dead = h == 0 && !won;
  float od = now - outAt, flipT = -9;
  if (st.phase == G_SEAT) drawNumber(me + 1);
  else {
    if (won) {                             // 贏了：彩色斜條紋一直流
      float u = t - st.phaseAt;
      for (int y = 0; y < 6; y++)
        for (int x = 0; x < WIDTH; x++) mixPx(x, y, CARD_C[(((int)floorf((x + y) / 2.0f - u * 5)) % 6 + 6) % 6], 0.85f);
    }
    int k = 0, active = -1;                // 現在翻到第幾張、在哪個位子
    if (st.phase == G_PLAY) { k = cardNow(t); if (k > 0) active = turnSeat(k); }
    else if (st.phase == G_JUDGE && st.endK > 0) { k = st.endK; active = st.endSeat; }
    if (k > 0 && st.phase != G_WIN) flipT = flipAt(k);
    if (myRound == st.round && myKind == P_SLAP && (st.phase == G_PLAY || st.phase == G_JUDGE)) {   // 按下去了：第 6 排亮一條，沒在翻牌的整片淡紫
      for (int x = 0; x < WIDTH; x++) mixPx(x, 5, HINT_C, 0.85f);
      if (active != mySeat)
        for (int y = 0; y < 5; y++) for (int x = 0; x < WIDTH; x++) mixPx(x, y, HINT_C, 0.28f + 0.5f * expf(-6 * (now - pressedAt)));
    }
    if (st.phase == G_JUDGE && bitOf(st.mark, mySeat)) {   // 扣心：上面紅色閃
      float u = t - st.phaseAt, a = 0.7f * fmaxf(0, 1 - u / JUDGE_SEC) * (0.55f + 0.45f * cosf(u * 3.14159f * 5));
      for (int y = 0; y < 6; y++) for (int x = 0; x < WIDTH; x++) mixPx(x, y, HEART_C, a);
    }
    if (active == mySeat && k > 0) {       // 輪到我翻：左邊喊的、右邊翻到的
      float a = constrain((t - flipT) / 0.05f, 0.0f, 1.0f);
      digit(calledAt(k), 0, CALL_C, a);
      digit(cardAt(k), 5, CARD_C[colorAt(k)], a);
    }
    if (st.phase == G_PLAY && !dead) {     // 下一片：左邊那一排先亮起來（牌從左手邊傳過來）
      float a = 0;
      int next = -1;
      if (k == 0) { next = st.start; float half = fmaxf(0.1f, (st.t1 - st.phaseAt) / 2); a = 0.2f + 0.6f * expf(-5 * fmodf(fmaxf(0, t - st.phaseAt) / half, 1)); }
      else if (nIng > 1) { next = turnSeat(k + 1); a = 0.65f * constrain(((t - flipT) / cardLen(st.cardBase + k) - 0.3f) / 0.7f, 0.0f, 1.0f); }
      if (next == mySeat) for (int y = 0; y < 5; y++) mixPx(0, y, HINT_C, a);
    }
  }
  if (!dead || od < 1.4f) {                // 最下面兩排：心，每翻一張跳一下
    int L = constrain((int)st.lives, 1, 4);
    float beat = h > 0 ? 0.7f + 0.3f * expf(-7 * fmaxf(0, t - flipT)) : 1;
    for (int j = 0; j < L; j++) {
      bool full = j < h || (j == h && now - hitAt < 1.4f && (int)((now - hitAt) * 6) % 2 == 0);   // 剛扣掉的那顆閃幾下
      if (!full) continue;                 // 扣掉的：整顆熄掉
      C3 c = j < h ? mixC(HEART_DIM, HEART_C, beat) : HEART_C;
      for (int x = 0; x < WIDTH; x++) {
        if (!(PIPS[L - 1][j] >> x & 1)) continue;
        mixPx(x, 6, c, 1);
        mixPx(x, 7, c, 1);
      }
    }
  }
  if (dead && od > 0.9f && st.phase != G_SEAT) {   // 出局：灰色叉叉
    float a = fminf(1, (od - 0.9f) / 0.5f) * 0.75f;
    for (int i = 0; i < WIDTH; i++) { mixPx(i, i, OUT_C, a); mixPx(WIDTH - 1 - i, i, OUT_C, a); }
  }
  if (now - joinAt < 0.9f) {               // 剛加入：一圈光往外
    float u = (now - joinAt) / 0.9f;
    for (int y = 0; y < HEIGHT; y++)
      for (int x = 0; x < WIDTH; x++) { float e = fabsf(hypotf(x - 3.5f, y - 3.5f) - u * 6); if (e < 1) mixPx(x, y, HINT_C, (1 - e) * (1 - u)); }
  }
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
  Serial.printf("[心臟病] 這一片的編號 %04u，無線%s\n", myUid, link.ready() ? "開好了" : "沒開成功（只能自己玩）");
}

void loop() {
  float now = seconds();
  int len;
  while ((len = link.read(&rx, sizeof(rx))) > 0) {
    if (len == (int)sizeof(Report) && rx.kind == K_REPORT) onReport(rx.r, link.at());
    else if (len == (int)sizeof(State) && rx.kind == K_STATE) onState(rx.s, link.at());
  }
  if (!joined && now >= searchUntil) firstReferee(now);
  buildOrder();
  if (joined && !referee && now - lastHeard > 1.2f + 0.35f * (me >= 0 ? me : N + myUid % 10)) { takeOver(now); buildOrder(); }
  handlePress(now, now + clockDiff);       // 先記下自己按的，裁判這一格就算得到
  if (referee) { refereeStep(now); buildOrder(); }
  float t = now + clockDiff;               // 裁判現在的時間
  report(now);
  events(now, t);
  paint(now, t);
  if (!link.ready()) mixPx(WIDTH - 1, 0, {255, 0, 0}, 1);   // 無線沒開成功：右上角紅色
  runBeeps(now);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) px(x, y, rgb(toByte(fb[y][x][0]), toByte(fb[y][x][1]), toByte(fb[y][x][2])));
  show();
}
