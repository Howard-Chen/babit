// 竹筍冒出來
// @desc 多人無線遊戲：大家一起往上數，按任何一顆就搶下一個數字；跟別人同時按的一起爆炸，最後一個沒按的也輸。一場 10 局，打完排名次
// 只給 8×8 燈板。板子轉成 USB 朝自己（朝下）玩（TURN = 270），四顆按鈕哪一顆都可以。
// 開機就加入：先開機的是 1 號，照 1、2、3… 往右手邊排。有人加入或離開，大家亮一次號碼（紫框裡的白字）。
// 三聲嗶倒數開局，所有燈板亮同一個數字，從 0 開始。誰都可以隨時按：搶到下一個數字就亮綠框，這一局安全，不能再按。
// 跟別人 0.3 秒內一起按：那幾片一起爆炸，算輸。只剩最後一個數字可以搶時（剩兩片沒按），還沒按的底色閃黃；最後一個沒按的也輸（一樣爆炸，炸完亮紅叉）。紅色只給輸的人用。
// 每一局沒輸的得 1 分，一局結束亮一下自己的分數（紫色的字，上下各一條紫線；目前領先的人兩條線是彩虹，同分的一起亮）。
// 一場 10 局，打完亮自己的名次，同分的名次一樣，9 秒後從 0 分開新的一場。第一名：彩帶繞著四周轉，還有專屬的音樂；第二名：銀色的光在外圈繞；第三名：銅色的框，不會動。
// 玩到一半有人加入：正在打的這一局照樣打完，下一局開始前大家分數歸零，從第一局重新玩（新來的先看紫框等一下；正在亮名次的話等亮完）。有人拔掉：照樣玩下去，拔掉的不排名次。
// 只有一片時外框紫色慢慢閃，等別人開機。
// 沒有主控板：其中一片在背後當裁判（照每一片按下去的時間判斷誰先誰後、算分數），它關機了自動換下一片當，那一局重打。
#define PANEL 8
#define LINK "nyoki"                       // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

struct C3 { float r, g, b; };              // 一個顏色（算的時候用小數）

// ───── 可以調的地方 ─────
const int TURN = 270;                      // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270
const float BRIGHT = 0.075f;               // 整面亮度：0.075＝接電腦、接行動電源一樣亮
const float VOLUME = 0.6f;                 // 倒數、搶到、名次的嗶聲音量 0–1
const float BOOM_VOLUME = 0.6f;            // 爆炸聲的音量 0–1（撞號、最後一個沒按）
const int ROUNDS = 10;                     // 一場幾局
const float CLASH_SEC = 0.3f;              // 跟上一個人差幾秒以內按，算撞號
const float COUNT_GAP = 0.6f;              // 倒數三聲嗶，每聲隔幾秒（第三聲之後再隔這麼久開始）
const float RESULT_SEC = 3.6f;             // 沒人輸的那一局停幾秒（最後 SCORE_SEC 秒亮自己的分數）
const float BOOM_RESULT_SEC = 4.2f;        // 有人爆炸的那一局停幾秒：先爆炸 2.2 秒，炸完撞號的紅底亮數字、最後一個亮紅叉
const float SCORE_SEC = 1.3f;              // 每一局最後亮分數幾秒
const float FINAL_SEC = 9;                 // 一場打完，名次亮幾秒
const float SEAT_SEC = 2.0f;               // 有人加入、離開：開始前號碼亮幾秒
const float TENSE_GAP = 0.5f;              // 只剩兩片沒按時，黃底多久閃一次
// 顏色：紅、綠、藍 0–255
const C3 COUNT_C = {240, 232, 210};        // 現在數到幾
// 底色故意很暗，數字才清楚：BRIGHT 0.075 時燈珠每色只有 13 階，每 20 左右跳一階、19 以下不亮
const C3 TENSE_C = {60, 42, 0};            // 只剩兩片沒按：閃的黃底
const C3 GOT_FRAME = {0, 120, 42}, GOT_C = {255, 255, 255};   // 搶到：綠色的框、白字亮搶到的數字
const C3 BUST_BG = {150, 0, 16}, BUST_C = {255, 214, 204};  // 撞號：炸完紅底、亮撞到的數字
const C3 LAST_BG = {55, 0, 6}, LAST_C = {255, 36, 36};      // 最後一個沒按：炸完暗紅底、紅叉
const C3 SEAT_C = {143, 151, 204};         // 紫：等下一局、亮號碼時的外框
const C3 SCORE_C = {170, 40, 255};         // 自己的分數：紫色的字、上下兩條紫線（領先的人兩條線是彩虹）
const C3 GOLD_C = {255, 190, 40}, SILVER_C = {165, 170, 195}, BRONZE_C = {165, 70, 8};   // 名次：第一名金、第二名銀、第三名銅

// ───── 燈板之間約好的（一起玩的燈板要用同一份程式） ─────
const int MAX_BOARDS = 32;                 // 最多幾片
const float LOST_SEC = 4;                  // 幾秒沒報到就當作離開
const float GRACE = 0.15f;                 // 裁判多等幾秒才宣布一局結束：晚到（掉包重送）的按鍵還來得及算
enum { P_WAIT, P_SEAT, P_COUNT, P_PLAY, P_RESULT, P_FINAL };   // 等人、亮號碼、倒數、搶數字、一局結束、一場結束
enum { E_NONE, E_CLASH, E_LAST, E_EMPTY }; // 一局怎麼結束：還沒、撞號、最後一個沒按、沒按的被拔掉（沒人輸）
const uint8_t M_NUM = 0x3F, M_BUST = 0x40, M_LAST = 0x80;   // 每一片這一局：搶到第幾號（0＝還沒）、撞號、最後一個
const uint8_t K_REPORT = 31, K_STATE = 32; // 封包的種類
struct Report {                            // 每一片 → 裁判：我在、我這一局按了沒、什麼時候按的
  uint8_t kind, pressed;
  uint16_t round, uid, up;                 // 這一局的編號、我的編號、我開機多久了（0.1 秒）
  float at;                                // 按下去的時間（換算成裁判的時鐘）
};
struct State {                             // 裁判 → 全場（每秒 10 次，有事情馬上送）
  uint8_t kind, phase, seats, count;       // 階段、幾個位子、現在數到幾
  uint16_t round, ref;                     // 這一局的編號（每開一局加 1）、裁判的編號
  uint8_t played, match, endKind, fresh;   // 這一場算了幾局、第幾場、這一局怎麼結束的、有人剛加入（下一局開始前大家歸零重來）
  float now, phaseAt, lastAt;              // 送出時的時間、這個階段開始的時間、最近一次有人搶到的時間（都是裁判的時鐘）
  uint16_t id[MAX_BOARDS];                 // 每個位子是哪一片
  uint8_t alive[4], inRound[4], inMatch[4];      // 每個位子：在不在、這一局有沒有玩、這一場有沒有玩（一個位子一個位元）
  uint8_t score[MAX_BOARDS], mark[MAX_BOARDS];   // 每個位子：這一場幾分、這一局搶到第幾號／撞號／最後一個
};
union Packet { uint8_t kind; Report r; State s; };
struct Beep { float at, hz, len, vol; };

// ───── 程式裡用的 ─────
const C3 FLASH_C = {255, 255, 255}, HOT_C = {255, 240, 180}, FIRE_C = {255, 115, 0}, RED_C = {255, 30, 30}, SMOKE_C = {150, 156, 172};   // 爆炸：跟炸彈傳傳樂同一組
const C3 RIPPLE_C = {220, 255, 225};       // 搶到時往外擴的一圈
const float BOOM_ANIM = 2.2f;              // 爆炸動畫幾秒
const int SCALE[12] = {0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26};   // 搶到第幾號：「ニョキ」兩聲往上，號碼越大越高（離 C6 幾個半音）
const int FANFARE[4] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};        // 一場打完：大家都有的四個音
// 第一名專屬的音樂，接在那四個音後面：第幾拍開始、響幾拍、音高
struct Note { uint8_t at, len; uint16_t hz; };
const Note WIN_TUNE[] = {{0, 1, 3136}, {1, 1, 3136}, {2, 1, 3136}, {3, 3, 4186}, {6, 2, 3136}, {8, 3, 3520}, {11, 1, 3951}, {12, 2, 4186}, {14, 1, 3136}, {15, 1, 2637},
                         {16, 1, 2794}, {17, 1, 3136}, {18, 2, 3520}, {20, 1, 3136}, {21, 1, 3520}, {22, 2, 3951}, {24, 1, 3136}, {25, 1, 3951}, {26, 6, 4186}};
const int WIN_NOTES = sizeof(WIN_TUNE) / sizeof(WIN_TUNE[0]);
const float WIN_AT = 0.65f, WIN_BEAT = 0.12f;   // 名次亮出來幾秒後開始、一拍幾秒
const uint8_t DIGITS[10][5] = {            // 3×5 的數字，一列一個數字（最左邊那一格是最高位）
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度

// ───── 大家都知道的事 ─────
State st;                                  // 現在的狀態：裁判自己算的，或最近一次收到裁判的
Packet rx;                                 // 讀封包用的空位
float seatLast[MAX_BOARDS], seatBoot[MAX_BOARDS], seatNew[MAX_BOARDS];   // 每個位子：最後報到、開機、排進來的時間
float pressAt[MAX_BOARDS];                 // 裁判記的：每個位子這一局什麼時候按的（-1＝還沒按）
int order[MAX_BOARDS], N = 0, me = -1;     // 在場的照順序是哪幾個位子、幾片、我排第幾（從 0 數，-1＝還沒排進去）
uint16_t myUid = 0;                        // 我的編號（跟別人撞到就換一個）
bool joined = false, referee = false;      // 加入了嗎、我是裁判嗎
float clockDiff = 0, lastHeard = -100, searchUntil = 0;   // 裁判的時鐘比我的快幾秒、最後一次收到裁判、開機後找別人找到第幾秒
int pressRound = -1;                       // 我按的是哪一局（-1＝還沒按）
float pressT = 0;                          // 我按下去的時間（裁判的時鐘）
float nextReport = 0;
int quick = 0;                             // 剛按完：連續快送幾次，免得掉包

float rnd() { return random(10000) / 10000.0f; }
bool has(const uint8_t *b, int i) { return b[i >> 3] >> (i & 7) & 1; }
void setHas(uint8_t *b, int i, bool on) { if (on) b[i >> 3] |= 1 << (i & 7); else b[i >> 3] &= ~(1 << (i & 7)); }
bool isAlive(int i) { return has(st.alive, i); }
int aliveCount(const State &s) { int n = 0; for (int i = 0; i < s.seats && i < MAX_BOARDS; i++) n += has(s.alive, i); return n; }
int playingCount() { int n = 0; for (int i = 0; i < st.seats; i++) n += has(st.inRound, i) && isAlive(i); return n; }   // 這一局在玩、還在的有幾片
int seatOf(uint16_t uid) { for (int i = 0; i < st.seats && i < MAX_BOARDS; i++) if (st.id[i] == uid) return i; return -1; }
void buildOrder() {
  N = 0;
  me = -1;
  for (int i = 0; i < st.seats && i < MAX_BOARDS; i++)
    if (isAlive(i)) { if (st.id[i] == myUid) me = N; order[N++] = i; }
}
float h01(int a, int b) {                  // 固定的亂數（同樣的 a、b 每次一樣）：爆炸的火星用
  uint32_t h = (uint32_t)a * 374761393u + (uint32_t)b * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return (h & 0xFFFF) / 65536.0f;
}

// ───── 裁判（每一片都會，只有一片在當） ─────
float nextSend = 0;
bool push = false, memberChanged = true;   // 有事情要馬上告訴大家、有人加入離開（下一局先亮號碼）
bool newcomer = false;                     // 剛收到有人加入，還沒處理
int endKind = E_NONE, loser = -1;          // 判出來的：這一局怎麼結束、最後一個是哪個位子
float endAt = 0;                           // 判出來的：這一局在第幾秒結束（再等 GRACE 秒才宣布）

void swapBit(uint8_t *b, int x, int y) { bool v = has(b, x); setHas(b, x, has(b, y)); setHas(b, y, v); }
void swapF(float *a, int x, int y) { float v = a[x]; a[x] = a[y]; a[y] = v; }
void swapU8(uint8_t *a, int x, int y) { uint8_t v = a[x]; a[x] = a[y]; a[y] = v; }
void swapSeat(int a, int b) {
  swapBit(st.alive, a, b); swapBit(st.inRound, a, b); swapBit(st.inMatch, a, b);
  uint16_t id = st.id[a]; st.id[a] = st.id[b]; st.id[b] = id;
  swapU8(st.score, a, b); swapU8(st.mark, a, b);
  swapF(seatLast, a, b); swapF(seatBoot, a, b); swapF(seatNew, a, b); swapF(pressAt, a, b);
}
int addSeat(uint16_t uid, float now, float boot) {   // 排在最後面；位子都用過了，就拿掉離開最久的那一個
  if (st.seats >= MAX_BOARDS) {
    int old = -1;
    for (int i = 0; i < st.seats; i++) if (!isAlive(i) && (old < 0 || seatLast[i] < seatLast[old])) old = i;
    if (old < 0) return -1;
    for (int i = old; i + 1 < st.seats; i++) swapSeat(i, i + 1);
    st.seats--;
  }
  int i = st.seats++;
  st.id[i] = uid;
  setHas(st.alive, i, false); setHas(st.inRound, i, false); setHas(st.inMatch, i, false);
  st.score[i] = 0; st.mark[i] = 0; pressAt[i] = -1;
  seatLast[i] = now; seatBoot[i] = boot; seatNew[i] = now;
  while (i > 0 && seatNew[i - 1] > now - 3 && seatBoot[i - 1] > boot) { swapSeat(i - 1, i); i--; }   // 幾秒內一起排進來的：照開機的先後排
  buildOrder();
  return i;
}
void toPhase(int ph, float now) { st.phase = ph; st.phaseAt = now; push = true; }
void startCount(float now) {               // 開一局：現在在的都一起玩，三聲嗶倒數
  st.round++;
  toPhase(P_COUNT, now);
  st.count = 0;
  st.endKind = E_NONE;
  memberChanged = false;
  for (int i = 0; i < MAX_BOARDS; i++) {
    bool on = i < st.seats && isAlive(i);
    st.mark[i] = 0;
    pressAt[i] = -1;
    setHas(st.inRound, i, on);
    if (on) setHas(st.inMatch, i, true);
  }
  Serial.printf("[竹筍] 第 %d 場第 %d 局，%d 片一起玩\n", st.match, st.played + 1, playingCount());
}
void newMatch(float now);
void nextRound(float now) {                // 下一局：有人加入、離開就先亮號碼；不到兩片就等
  if (st.fresh) { newMatch(now); return; }   // 剛才那一局打到一半有人加入：現在大家歸零重來
  for (int i = 0; i < MAX_BOARDS; i++) { setHas(st.inRound, i, false); st.mark[i] = 0; pressAt[i] = -1; }
  st.count = 0;
  if (aliveCount(st) < 2) toPhase(P_WAIT, now);
  else if (memberChanged) { memberChanged = false; toPhase(P_SEAT, now); }
  else startCount(now);
}
void takePress(int i, float at) {          // 第 i 個位子按了（at＝裁判的時鐘）：只記第一次
  if ((st.phase != P_COUNT && st.phase != P_PLAY) || !has(st.inRound, i) || pressAt[i] >= 0) return;
  float go = st.phaseAt + (st.phase == P_COUNT ? 3 * COUNT_GAP : 0);
  if (at < go - 0.05f) return;             // 倒數還沒完就按：不算
  pressAt[i] = fmaxf(at, go);
}
// 照按下去的時間從頭判一次（掉包晚到的按鍵，時間比較早的也照順序算進去）：
// 跟上一個搶到的差不到 CLASH_SEC 就一起撞號，之後 CLASH_SEC 內又按的也算撞號；只剩一片沒按、又過了 CLASH_SEC，它就是最後一個
void judge(float now) {
  int ev[MAX_BOARDS], n = 0, openN = 0;
  for (int i = 0; i < st.seats; i++) {
    st.mark[i] = 0;
    if (!has(st.inRound, i)) continue;
    if (isAlive(i)) openN++;
    if (pressAt[i] < 0) continue;
    int k = n++;
    while (k > 0 && pressAt[ev[k - 1]] > pressAt[i]) { ev[k] = ev[k - 1]; k--; }
    ev[k] = i;
  }
  int cnt = 0, prev = -1;
  float prevAt = 0, until = 0;
  bool clash = false;
  for (int k = 0; k < n; k++) {
    int i = ev[k];
    float at = pressAt[i];
    if (clash) {                           // 已經撞號：CLASH_SEC 內又按的一起爆
      if (at >= until) break;
      st.mark[i] = M_BUST | cnt;
      until = at + CLASH_SEC;
    } else if (prev >= 0 && openN == 1 && at >= prevAt + CLASH_SEC) break;   // 最後一個：時間過了才按，不算
    else if (prev >= 0 && at - prevAt < CLASH_SEC) {   // 撞號：跟上一個搶到的一起爆，兩片同一個數字
      st.mark[prev] |= M_BUST;
      st.mark[i] = M_BUST | cnt;
      clash = true;
      until = at + CLASH_SEC;
    } else {                               // 搶到下一個數字
      cnt++;
      st.mark[i] = cnt;
      prev = i;
      prevAt = at;
    }
    if (isAlive(i)) openN--;
  }
  st.count = cnt;
  st.lastAt = prev >= 0 ? prevAt : st.phaseAt;
  endKind = E_NONE;
  loser = -1;
  if (clash) { endKind = E_CLASH; endAt = until; }
  else if (openN <= 0) { endKind = E_EMPTY; endAt = now - GRACE; }
  else if (openN == 1 && prev >= 0) {
    endKind = E_LAST;
    endAt = prevAt + CLASH_SEC;
    for (int i = 0; i < st.seats; i++) if (has(st.inRound, i) && isAlive(i) && st.mark[i] == 0) loser = i;
  }
}
float resultLen() { return st.endKind == E_CLASH || st.endKind == E_LAST ? BOOM_RESULT_SEC : RESULT_SEC; }   // 一局結束的畫面停幾秒
void finish(float now) {                   // 一局結束：沒輸的得 1 分
  toPhase(P_RESULT, now);
  st.endKind = endKind;
  if (endKind == E_LAST && loser >= 0) st.mark[loser] |= M_LAST;
  for (int i = 0; i < st.seats; i++)
    if (has(st.inRound, i) && isAlive(i) && !(st.mark[i] & (M_BUST | M_LAST)) && st.score[i] < 250) st.score[i]++;
  if (st.played < 250) st.played++;
  Serial.printf("[竹筍] 局號 %d 結束：%s，數到 %d；", st.round, endKind == E_CLASH ? "撞號" : endKind == E_LAST ? "最後一個" : "沒人輸", st.count);
  for (int i = 0; i < st.seats; i++) if (has(st.inRound, i)) Serial.printf(" %04d=%d%s%s", st.id[i], st.mark[i] & M_NUM, st.mark[i] & M_BUST ? "爆" : "", st.mark[i] & M_LAST ? "叉" : "");
  Serial.println();
}
void startFinal(float now) {               // 一場打完：拔掉的不排名次
  toPhase(P_FINAL, now);
  for (int i = 0; i < st.seats; i++) { if (!isAlive(i)) setHas(st.inMatch, i, false); setHas(st.inRound, i, false); }
  Serial.printf("[竹筍] 第 %d 場結束：", st.match);
  for (int i = 0; i < st.seats; i++) if (has(st.inMatch, i)) Serial.printf(" %04d=%d分", st.id[i], st.score[i]);
  Serial.println();
}
void newMatch(float now) {                 // 下一場：全部從 0 分開始
  st.match++;
  st.played = st.fresh = 0;
  for (int i = 0; i < MAX_BOARDS; i++) { st.score[i] = 0; setHas(st.inMatch, i, false); }
  nextRound(now);
}
void firstReferee(float now) {             // 找不到別人：我是 1 號，也是裁判
  st = State{};
  st.kind = K_STATE;
  st.ref = myUid;
  st.round = myUid & 0x3FFF;
  st.match = 1;
  int i = addSeat(myUid, now, 0);
  setHas(st.alive, i, true);
  buildOrder();
  joined = referee = true;
  clockDiff = 0;
  memberChanged = true;
  toPhase(P_WAIT, now);
  Serial.printf("[竹筍] 沒找到別人：我是 1 號，也是裁判（%04d）\n", myUid);
}
void takeOver(float now) {                 // 裁判不見了：換我當
  int old = seatOf(st.ref);
  for (int i = 0; i < st.seats; i++) seatLast[i] = fmaxf(seatLast[i], now - LOST_SEC + 1.5f);
  if (old >= 0) seatLast[old] = -100;
  referee = true;
  st.ref = myUid;
  st.phaseAt -= clockDiff;                 // 換成我的時鐘
  st.lastAt -= clockDiff;
  clockDiff = 0;
  memberChanged = true;
  if (st.phase == P_COUNT || st.phase == P_PLAY) nextRound(now);   // 前一個裁判記的按鍵時間沒了：這一局重打
  push = true;
  Serial.printf("[竹筍] 裁判不見了，換我當（%04d）\n", myUid);
}
void refereeStep(float now) {
  int mine = seatOf(myUid);
  if (mine < 0) mine = addSeat(myUid, now, 0);
  if (mine >= 0) {
    seatLast[mine] = now;
    if (pressRound == st.round) takePress(mine, pressT);
  }
  bool changed = false;                    // 有人加入、離開：重新排號碼，下一局開始前亮一次
  for (int i = 0; i < st.seats; i++) {
    bool on = st.id[i] == myUid || now - seatLast[i] <= LOST_SEC;
    if (on != isAlive(i)) { setHas(st.alive, i, on); changed = true; }
  }
  if (changed) {
    buildOrder();
    push = true;
    if (st.phase == P_SEAT) st.phaseAt = now;   // 亮號碼的時候又有人加入、離開：號碼重排，從頭亮
    else memberChanged = true;
  }
  if (newcomer) {                          // 有人加入：大家重來。正在打的這一局不打斷，打完才歸零；一場剛打完的，名次亮完本來就從 0 分開始
    newcomer = false;
    memberChanged = true;
    bool ended = st.phase == P_FINAL || (st.phase == P_RESULT && st.played >= ROUNDS);
    if (!ended && (st.phase == P_COUNT || st.phase == P_PLAY || st.phase == P_RESULT)) {
      Serial.println("[竹筍] 有人加入：這一局打完，大家分數歸零重來");
      st.fresh = 1;
      push = true;
    } else if (!ended && st.played > 0) newMatch(now);
  }

  float el = now - st.phaseAt;
  if (st.phase == P_WAIT) { if (aliveCount(st) >= 2) nextRound(now); }
  else if (st.phase == P_SEAT) { if (aliveCount(st) < 2) nextRound(now); else if (el >= SEAT_SEC) startCount(now); }
  else if (st.phase == P_COUNT || st.phase == P_PLAY) {
    if (playingCount() < 2) { Serial.println("[竹筍] 在玩的不到兩片：這一局不算，重打"); nextRound(now); }
    else {
      if (st.phase == P_COUNT && el >= 3 * COUNT_GAP) { st.phase = P_PLAY; st.phaseAt += 3 * COUNT_GAP; push = true; }
      if (st.phase == P_PLAY) {
        uint32_t before = st.count;
        for (int i = 0; i < st.seats; i++) before = before * 31 + st.mark[i];
        judge(now);
        uint32_t after = st.count;
        for (int i = 0; i < st.seats; i++) after = after * 31 + st.mark[i];
        if (after != before) push = true;
        if (endKind != E_NONE && now >= endAt + GRACE) finish(now);
      }
    }
  } else if (st.phase == P_RESULT) {
    if (el >= resultLen()) { if (st.played >= ROUNDS) startFinal(now); else nextRound(now); }
  } else if (st.phase == P_FINAL) { if (el >= FINAL_SEC) newMatch(now); }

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
  if (!joined) return;
  int i = seatOf(r.uid);
  if (i < 0) {
    if (!referee) return;
    i = addSeat(r.uid, at, at - r.up * 0.1f);
    if (i < 0) return;
    newcomer = true;
  } else if (!isAlive(i) && r.up < 100) newcomer = true;   // 離開過又重新開機的也算加入；開機超過 10 秒的只是無線斷了一陣子，不算
  seatLast[i] = at;
  if (referee && r.pressed && r.round == st.round) takePress(i, r.at);
}
bool better(const State &a, const State &b) {   // 同時有兩個裁判：人多的那一邊留下，一樣多就看編號小的
  int na = aliveCount(a), nb = aliveCount(b);
  return na != nb ? na > nb : a.ref < b.ref;
}
void onState(const State &s, float at) {
  if (s.ref == myUid) { newUid(); return; }
  bool same = joined && !referee && s.ref == st.ref;
  if (joined && !same && !better(s, st) && (referee || at - lastHeard < 0.5f)) return;
  if (same && s.now < st.now && st.now - s.now < 1) return;   // 晚到的舊封包：不要退回上一局
  float d = s.now - at;                    // 裁判的時鐘比我的快幾秒（含無線在路上的時間）
  if (!same || fabsf(d - clockDiff) > 0.5f) clockDiff = d;
  else if (d > clockDiff) clockDiff = d;   // 在路上花最少時間的那一包最準
  else clockDiff -= 0.0002f;               // 慢慢往回放，兩邊時鐘快慢差一點點也跟得上
  if (!joined || referee) Serial.printf("[竹筍] 加入了，裁判是 %04d\n", s.ref);
  st = s;
  if (st.seats > MAX_BOARDS) st.seats = MAX_BOARDS;
  joined = true;
  referee = false;
  lastHeard = at;
}
void sendReport(float now) {               // 告訴裁判：我在、我按了沒（剛按完連續快送幾次）
  Report r = {K_REPORT, (uint8_t)(pressRound == st.round), st.round, myUid, (uint16_t)fminf(now * 10, 65000), pressT};
  link.send(&r, sizeof(r));
  int ms = seatOf(myUid);
  bool got = ms >= 0 && pressRound == st.round && st.mark[ms] != 0;   // 裁判已經判了
  if (quick > 0 && !got) quick--;
  else quick = 0;
  nextReport = now + (quick > 0 ? 0.05f : 0.35f + 0.1f * rnd());
}

// ───── 聲音 ─────
Beep beepQ[24];
int beepN = 0;
bool noise = false;                        // 爆炸：亂響一陣
float noiseEnd = 0;
void addBeep(float at, float hz, float len, float vol) { if (beepN < 24 && vol > 0) beepQ[beepN++] = {at, hz, len, vol}; }
void runSounds(float now) {
  if (noise) {
    if (now < noiseEnd) { buzzer.tone(150 + (int)random(1150)); return; }
    noise = false;
    buzzer.off();
  }
  for (int i = 0; i < beepN; i++)
    if (now >= beepQ[i].at) {
      buzzer.volume(beepQ[i].vol);
      buzzer.beep(beepQ[i].hz, beepQ[i].len);
      for (int j = i; j + 1 < beepN; j++) beepQ[j] = beepQ[j + 1];
      beepN--;
      return;
    }
}

// ───── 看狀態變了什麼：出聲、記下時間 ─────
int rankOf(int ms) {                       // 第 ms 個位子這一場第幾名（同分同名次）
  int rk = 1;
  for (int i = 0; i < st.seats; i++) if (has(st.inMatch, i) && st.score[i] > st.score[ms]) rk++;
  return rk;
}
int seenRound = -1, seenPhase = -1, seenCount = 0, ticks = 0;
uint8_t seenMark = 0;
bool goDone = false;
float countAt = -9, markAt = -9, boomAt = -9;   // 數字換了、我的狀態換了、我爆炸的時間（我的時鐘）
void explode(float now) { boomAt = now; beepN = 0; noise = true; noiseEnd = now + 0.6f; buzzer.volume(BOOM_VOLUME); }   // 爆炸（動畫加聲音）：撞號、最後一個沒按都用這個
void track(float now, float t, int ms) {
  if (!joined || ms < 0) { seenPhase = -1; return; }
  if ((int)st.round != seenRound) { seenRound = st.round; seenMark = 0; seenCount = 0; ticks = 0; goDone = false; countAt = now; markAt = boomAt = -9; }
  if (st.count != seenCount) { seenCount = st.count; countAt = now; }
  bool inR = has(st.inRound, ms);
  if (inR && (st.phase == P_COUNT || st.phase == P_PLAY)) {   // 三聲嗶，第三格亮完再一聲高的就開始
    float e = t - (st.phase == P_COUNT ? st.phaseAt : st.phaseAt - 3 * COUNT_GAP);
    int k = e < 0 ? 0 : min(3, (int)(e / COUNT_GAP) + 1);
    if (k > ticks && e < 3 * COUNT_GAP) { ticks = k; addBeep(now, NOTE_C7, 0.07f, VOLUME); }
    if (!goDone && e >= 3 * COUNT_GAP) { goDone = true; if (e < 3 * COUNT_GAP + 0.3f) addBeep(now, NOTE_C8, 0.14f, VOLUME); }
  }
  uint8_t mk = st.mark[ms];
  if (inR && mk != seenMark && (st.phase == P_PLAY || st.phase == P_RESULT)) {
    if ((mk & M_BUST) && !(seenMark & M_BUST)) {   // 撞號：爆炸
      explode(now);
      Serial.printf("[竹筍] 轟！撞號（%d）\n", mk & M_NUM);
    } else if ((mk & M_LAST) && !(seenMark & M_LAST)) {   // 最後一個沒按：一樣爆炸
      explode(now);
      Serial.println("[竹筍] 轟！最後一個沒按");
    } else if (!(mk & (M_BUST | M_LAST)) && (mk & M_NUM) && !(seenMark & M_NUM)) {   // 搶到：「ニョキ」兩聲往上
      int n = mk & M_NUM;
      float hz = 1046.5f * powf(2, SCALE[min(n - 1, 11)] / 12.0f);
      addBeep(now, hz, 0.05f, VOLUME);
      addBeep(now + 0.06f, hz * 1.26f, 0.05f, VOLUME);
      Serial.printf("[竹筍] 搶到 %d\n", n);
    }
    markAt = now;
    seenMark = mk;
  }
  if (st.phase != seenPhase) {
    if (st.phase == P_FINAL && has(st.inMatch, ms)) {   // 照裁判的時鐘排，好幾個第一名也會一起響；已經過了的音就不補
      float t0 = now - (t - st.phaseAt);
      for (int k = 0; k < 4; k++) if (t0 + k * 0.12f > now - 0.1f) addBeep(t0 + k * 0.12f, FANFARE[k], 0.1f, VOLUME);
      if (rankOf(ms) == 1)
        for (int k = 0; k < WIN_NOTES; k++) {
          float at = t0 + WIN_AT + WIN_TUNE[k].at * WIN_BEAT;
          if (at > now - 0.1f) addBeep(at, WIN_TUNE[k].hz, WIN_TUNE[k].len * WIN_BEAT - 0.045f, VOLUME);
        }
    }
    seenPhase = st.phase;
  }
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
void put(int x, int y, C3 c, float k) {    // 把一格往顏色 c 混過去 k（0–1）
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || k <= 0) return;
  k = fminf(k, 1);
  fb[y][x][0] += (c.r - fb[y][x][0]) * k;
  fb[y][x][1] += (c.g - fb[y][x][1]) * k;
  fb[y][x][2] += (c.b - fb[y][x][2]) * k;
}
void fillAll(C3 c, float k) { for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) put(x, y, c, k); }
void border(C3 c, float k) { for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) if (x == 0 || y == 0 || x == WIDTH - 1 || y == HEIGHT - 1) put(x, y, c, k); }
void digit(int d, int x0, C3 c, float k) { for (int r = 0; r < 5; r++) for (int b = 0; b < 3; b++) if (DIGITS[d][r] >> (2 - b) & 1) put(x0 + b, 1 + r, c, k); }
void num(int n, C3 c, float k) {           // 一位數放中間，兩位數左右各一個
  n = constrain(n, 0, 99);
  if (n < 10) digit(n, 2, c, k);
  else { digit(n / 10, 0, c, k); digit(n % 10, 4, c, k); }
}
void wave(float r, C3 c, float k) {        // 從中間往外的一圈，半徑 r 格
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) { float e = fabsf(hypotf(x - 3.5f, y - 3.5f) - r); if (e < 1) put(x, y, c, (1 - e) * k); }
}
void waiting(float t) { border(SEAT_C, 0.12f + 0.45f * (0.5f + 0.5f * sinf(t * 2.4f))); }   // 等下一局、等別人：外框紫色慢慢閃
void boom(float e) {                       // 爆炸後第 e 秒：炸彈傳傳樂的 drawBoom()
  if (e < 0.1f) { fillAll(FLASH_C, 1); return; }
  if (e < 0.6f) {                          // 火球從中間炸開
    float rd = fmaxf((e - 0.1f) / 0.5f * 6.2f, 0.01f);
    for (int y = 0; y < 8; y++)
      for (int x = 0; x < 8; x++) {
        float d = hypotf(x - 3.5f, y - 3.5f) / rd;
        if (d <= 1) put(x, y, d < 0.35f ? HOT_C : (d < 0.7f ? FIRE_C : RED_C), 1 - 0.3f * d);
      }
    return;
  }
  if (e < 1.6f) {                          // 火星慢慢熄掉
    float p = (e - 0.6f) / 1.0f;
    int k = (int)(e / 0.08f);
    for (int i = 0; i < 64; i++)
      if (h01(i, k) < 0.55f * (1 - p)) put(i % 8, i / 8, h01(i, k + 99) < 0.5f ? RED_C : FIRE_C, 0.25f + 0.7f * h01(i, k + 7) * (1 - p));
    return;
  }
  float p = (e - 1.6f) / 0.6f;             // 冒煙
  int k = (int)(e / 0.12f);
  for (int i = 0; i < 64; i++) {
    int x = i % 8, y = i / 8;
    if (h01(x * 13 + y + k, 3) < 0.25f * (1 - p)) put(x, y, SMOKE_C, 0.3f * (1 - p));
  }
}
C3 rainbow(float h) {                      // 彩虹的顏色，h 每 1 繞一圈（綠光特別亮，壓低一點）
  h = (h - floorf(h)) * 6;
  return {constrain(fabsf(h - 3) - 1, 0.0f, 1.0f) * 255, constrain(2 - fabsf(h - 2), 0.0f, 1.0f) * 215, constrain(2 - fabsf(h - 4), 0.0f, 1.0f) * 255};
}
void ribbon(float a, float k) {            // 第一名：一條七彩的彩帶繞著四周轉，一邊轉一邊往裡面飄，上面有亮片在閃
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      int ring = min(min(x, y), min(7 - x, 7 - y));   // 0＝最外圈、1＝第二圈
      if (ring > 1 || (ring == 1 && y == 1 && x > 1 && x < 6)) continue;   // 第二圈上面那段留給數字
      int w = 7 - 2 * ring, i = x - ring, j = y - ring;   // 從左上角順時針走到這一格是第幾步
      float u = (j == 0 ? i : i == w ? w + j : j == w ? 3 * w - i : 4 * w - j) / (4.0f * w);
      float d = a * 0.55f - u;             // 離彩帶的頭多遠（0＝頭，彩帶長 0.82 圈，剩下是空的）
      d -= floorf(d);
      if (d > 0.82f) continue;
      float v = d > 0.62f ? (0.82f - d) / 0.2f : 1;   // 尾巴慢慢淡掉
      if (ring == 1) v *= constrain(sinf(d * 22 - a * 5) * 1.4f, 0.0f, 0.8f);   // 往裡面飄的那幾段
      put(x, y, rainbow(d * 1.6f + a * 0.25f), v * k);
      if (ring == 0 && h01(x * 8 + y, (int)(a * 9)) > 0.9f) put(x, y, {255, 255, 255}, v * k);   // 亮片
    }
}
void rimChase(float a, C3 c, float k) {    // 第二名：銀色的光繞著外圈跑
  for (int i = 0; i < 28; i++) {
    int x = i < 8 ? i : (i < 15 ? 7 : (i < 22 ? 21 - i : 0)), y = i < 8 ? 0 : (i < 15 ? i - 7 : (i < 22 ? 7 : 28 - i));
    float d = fmodf(i - a * 16, 28);
    if (d < 0) d += 28;
    put(x, y, c, (d < 7 ? 1 - d / 7 * 0.85f : 0.12f) * k);
  }
}
void drawScreen(float now, float t, int ms) {
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) fb[y][x][0] = fb[y][x][1] = fb[y][x][2] = 0;
  if (!joined || ms < 0) { waiting(now); return; }   // 還在找別人、裁判還沒把我排進去
  float a = t - st.phaseAt;
  if (st.phase == P_FINAL) {               // 一場打完：亮自己的名次，同分同名次
    if (!has(st.inMatch, ms)) { waiting(t); return; }
    int rk = rankOf(ms);
    float k = fminf(fmaxf(a / 0.4f, 0), 1);
    if (rk == 1) { ribbon(a, k); num(1, GOLD_C, k); }
    else if (rk == 2) { rimChase(a, SILVER_C, k); num(2, SILVER_C, k); }
    else if (rk == 3) { border(BRONZE_C, k); num(3, BRONZE_C, k); }
    else num(rk, COUNT_C, 0.75f * k);
    return;
  }
  if (st.phase == P_WAIT) { waiting(t); return; }
  if (st.phase == P_SEAT) { border(SEAT_C, 0.5f); num(me + 1, COUNT_C, 1); return; }   // 亮號碼
  if (!has(st.inRound, ms)) { waiting(t); return; }   // 這一局沒有它（亮名次時才加入、無線剛接回來）：下一局才一起玩
  if (st.phase == P_COUNT && a < 3 * COUNT_GAP) {     // 倒數：一聲嗶亮一格，三格亮完就開始
    int k = a < 0 ? 0 : min(3, (int)(a / COUNT_GAP) + 1);
    for (int q = 0; q < 3; q++)
      for (int d = 0; d < 4; d++) put(q * 3 + (d & 1), 3 + (d >> 1), COUNT_C, q < k ? 1 : 0.07f);
    return;
  }
  if (st.phase == P_RESULT) {              // 每一局最後：亮一下自己的分數。上下兩條線框起來，才不會看成數到幾
    float len = resultLen();
    if (a >= len - SCORE_SEC) {
      float k = fminf(1, (a - len + SCORE_SEC) / 0.25f);
      bool lead = st.score[ms] > 0 && rankOf(ms) == 1;   // 目前領先（同分的都算）：兩條線是會流動的彩虹
      for (int x = 0; x < WIDTH; x++) {
        put(x, 0, lead ? rainbow(x / 8.0f - a * 0.6f) : SCORE_C, k);
        put(x, HEIGHT - 1, lead ? rainbow(-x / 8.0f - a * 0.6f) : SCORE_C, k);
      }
      num(st.score[ms], SCORE_C, k);
      return;
    }
  }
  uint8_t mk = st.mark[ms];
  bool blink = fmodf(t * 2, 1) < 0.6f;
  float e = now - boomAt;
  if ((mk & (M_LAST | M_BUST)) && e >= 0 && e < BOOM_ANIM) { boom(e); return; }   // 輸了：先爆炸
  if (mk & M_LAST) {                       // 最後一個沒按：炸完亮紅叉
    fillAll(LAST_BG, 1);
    for (int i = 0; i < 8; i++) { put(i, i, LAST_C, blink ? 1 : 0.35f); put(7 - i, i, LAST_C, blink ? 1 : 0.35f); }
  } else if (mk & M_BUST) {                // 撞號：炸完紅底、亮撞到的數字
    fillAll(BUST_BG, st.phase == P_RESULT ? (blink ? 1 : 0.45f) : 0.55f + 0.3f * sinf(t * 12));
    num(mk & M_NUM, BUST_C, 1);
  } else if (mk & M_NUM) {                 // 搶到：綠色的框，亮自己搶到的數字
    border(GOT_FRAME, 1);
    num(mk & M_NUM, GOT_C, 1);
    float g = now - markAt;
    if (g < 0.4f) wave(g * 10, RIPPLE_C, 1 - g / 0.4f);
  } else {                                 // 還沒按：亮現在數到幾
    int left = 0, parts = 0;
    bool bust = false;
    for (int i = 0; i < st.seats; i++) {
      if (st.mark[i] & M_BUST) bust = true;
      if (has(st.inRound, i) && isAlive(i)) { parts++; if (st.mark[i] == 0) left++; }
    }
    bool live = (st.phase == P_PLAY || st.phase == P_COUNT) && !bust;   // 有人撞號、一局結束：數字變暗
    bool tense = live && left <= 2 && parts > 2;   // 只剩最後一個數字可以搶
    float pa = now - countAt;              // 數字一換就從暗亮起來，看得出有人搶了
    if (tense && fmodf(fmaxf(0, t - st.lastAt), TENSE_GAP) < TENSE_GAP / 2) fillAll(TENSE_C, 1);   // 照裁判的時鐘閃，兩片一起閃
    num(st.count, COUNT_C, !live ? 0.3f : (st.count > 0 && pa < 0.3f ? 0.15f + 0.85f * pa / 0.3f : 1));
  }
}

void setup() {
  begin();
#ifdef __EMSCRIPTEN__
  brightness(0.45f);                       // 網頁預覽：照 BRIGHT 會暗到看不見，預覽另外調亮（板子上照 BRIGHT）
#else
  brightness(BRIGHT);
#endif
  buzzer.volume(VOLUME);
  myUid = link.id();
  searchUntil = 1.5f + myUid % 50 / 100.0f;   // 同時開機的錯開一點，才分得出先後
  for (int i = 0; i < MAX_BOARDS; i++) pressAt[i] = -1;
  Serial.printf("[竹筍] 這一片的編號 %04d，無線%s\n", link.id(), link.ready() ? "開好了" : "沒開成功（只能自己一片）");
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

  float t = now + clockDiff;               // 裁判現在的時間
  int ms = joined ? seatOf(myUid) : -1;
  bool click = button1.clicked() || button2.clicked() || button3.clicked() || button4.clicked();   // 哪一顆都可以
  bool live = st.phase == P_PLAY || (st.phase == P_COUNT && t >= st.phaseAt + 3 * COUNT_GAP);
  if (click && ms >= 0 && live && has(st.inRound, ms) && st.mark[ms] == 0 && pressRound != st.round) {
    pressRound = st.round;
    pressT = t;
    quick = 10;
    nextReport = 0;
    Serial.printf("[竹筍] 按了（%.3f）\n", t);
  }
  if (referee) refereeStep(now);
  else if (joined && now >= nextReport) sendReport(now);

  ms = joined ? seatOf(myUid) : -1;
  track(now, t, ms);
  runSounds(now);
  drawScreen(now, t, ms);
  if (!link.ready()) put(WIDTH - 1, 0, {255, 0, 0}, 1);   // 無線沒開成功：右上角紅色
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) px(x, y, rgb(toByte(fb[y][x][0]), toByte(fb[y][x][1]), toByte(fb[y][x][2])));
  show();
}
