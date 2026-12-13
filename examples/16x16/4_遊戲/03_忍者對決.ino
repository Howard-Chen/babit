// 忍者對決
// @desc 紅忍者對藍忍者：上面的按鈕射飛鏢、下面的按鈕蹲下閃躲；兩邊各按一下蹲下開始，一個人玩就按住蹲下 5 秒跟電腦打
// 板子轉成 USB 朝上來玩（TURN = 90）：板子右邊那兩顆是藍忍者的（上面＝按鈕 1 射飛鏢、下面＝按鈕 2 蹲下），
//   左邊那兩顆是紅忍者的（上面＝按鈕 3 射飛鏢、下面＝按鈕 4 蹲下）。只有兩顆按鈕的舊版板子：玩右邊的藍忍者，跟電腦打。
// 開始畫面：忍者頭上的箭頭在閃＝按蹲下。兩邊各按一下蹲下（忍者蹲著、箭頭變成自己的顏色＝準備好了），就倒數 3、2、1 開打。
//   一個人玩：按住蹲下 5 秒，上面那條長條填滿就開打，另一邊由電腦玩。
//   開始畫面不會射飛鏢（按射飛鏢只會出手比一下）；中間那條灰色長條是旋鈕現在調的飛鏢速度。
// 飛鏢飛在頭的高度：蹲下就從頭上飛過去。蹲下的按鈕按住就一直蹲，放開就站起來。
//   每按一下射飛鏢就射一支。蹲著的時候按射飛鏢不算：要先放開蹲下，再按才會射（不能一直蹲著射）。
// 每人手上最多 AMMO 支飛鏢（5 支），射掉了每 RELOAD 秒補一支；沒有飛鏢時按射飛鏢，飛鏢數會閃紅。
// 每人 LIFE 格生命（3 格），被打中扣一格（扣掉的變灰色），先扣光的人輸。每打中一次，飛鏢再快一點。
//   畫面最上面是生命（紅的在左、藍的在右），下面的白點是手上的飛鏢。
// 8×8 和 16×16 都能玩（同一份程式，只改 PANEL）：8×8 的忍者小一號、沒有地板，飛鏢每秒飛的格數減半，飛過去的時間一樣。
// 結算之後回到開始畫面；玩到一半 20 秒沒人按，也回到開始畫面。
// 旋鈕：飛鏢的速度（最左 0.6 倍、最右 1.5 倍）。
// 網頁預覽的畫面是正的（不轉），按鈕照板子轉好的位置：按鈕 1、2 是藍忍者的射飛鏢、蹲下，按鈕 3、4 是紅忍者的。
#define PANEL 16
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 90;                // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;          // 整面亮度 0–1：覺得太暗就調大
const int LIFE = 3;                 // 每人幾格生命（2～10；8×8 建議 3 格以內），被打中扣一格
const int AMMO = 5;                 // 每人手上最多幾支飛鏢（1～6）
const float RELOAD = 1.2f;          // 幾秒補一支飛鏢
const float STAR_SPEED = 9;         // 飛鏢每秒飛幾格（16×16、旋鈕在中間時大約這麼快；8×8 自動減半）
const float SPEED_UP = 0.03f;       // 每打中一次（不管誰被打中），飛鏢和電腦再快幾成
const float THROW_GAP = 0.08f;      // 連按的時候，兩支飛鏢之間隔幾秒（每按一下都會射，只是排隊一支一支出去）
const float AI_SKILL = 0.65f;       // 電腦躲得過飛鏢的機率 0～1：越大電腦越強
const float DUCK_SEC = 0.35f;       // 電腦蹲一次多久（秒）；人是按住就一直蹲
const float SOLO_HOLD = 5;          // 開始畫面按住蹲下幾秒，進入一個人跟電腦打
const float IDLE_BACK = 20;         // 玩到一半幾秒沒人按，回到開始畫面

const int LIFE_N = LIFE < 2 ? 2 : (LIFE > 10 ? 10 : LIFE);
const int AMMO_N = AMMO < 1 ? 1 : (AMMO > 6 ? 6 : AMMO);
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
// 依板子的方向，紅（左）、藍（右）各用哪兩顆按鈕：{射飛鏢（上面那顆）, 蹲下（下面那顆）}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};
const bool SMALL = WIDTH < 16;      // 8×8 燈板：忍者小一號、沒有地板
const int NW = SMALL ? 2 : 3;       // 忍者幾格寬
const int NS = SMALL ? 4 : 6;       // 站著幾格高
const int ND = SMALL ? 2 : 3;       // 蹲下幾格高
const int FEET = SMALL ? HEIGHT - 1 : HEIGHT - 2;   // 忍者的腳踩在第幾排（16×16 最下面一排是地板）
const int STAR_Y = FEET - ND;       // 飛鏢飛在第幾排：站著會打到，蹲下就從頭上飛過
const int NX[2] = {SMALL ? 0 : 1, SMALL ? WIDTH - 2 : WIDTH - 4};   // 紅、藍忍者最左邊在第幾欄
const float FRONT[2] = {NX[0] + NW - 0.5f, NX[1] - 0.5f};   // 飛鏢飛到這裡就碰到忍者
const int ARROW_Y = FEET - NS - (SMALL ? 1 : 2);    // 開始畫面：忍者頭上的箭頭在第幾排
const int KNOB_Y = SMALL ? 0 : 3;   // 開始畫面：旋鈕速度長條在第幾排
const int LIFE_ROWS = SMALL ? (LIFE_N + 2) / 3 : 2; // 生命佔幾排
const int AMMO_Y = SMALL ? LIFE_ROWS : 3;           // 飛鏢數從第幾排開始

// ───── 顏色與造型 ─────
const Color BODY[2] = {rgb(230, 30, 30), rgb(30, 90, 255)};      // 紅忍者、藍忍者
const Color BAND[2] = {rgb(255, 150, 150), rgb(150, 200, 255)};  // 頭巾
const Color LOST = rgb(45, 45, 45);                              // 扣掉的生命：灰色
// 面向右的樣子（藍忍者左右顛倒）：C 身體、H 頭巾、W 眼睛、'.' 不畫
const char* const STAND_L[6] = {"HHH", "CCW", ".C.", "CCC", ".C.", "C.C"};   // 16×16
const char* const DUCK_L[3] = {"HHH", "CCW", "CCC"};
const char* const STAND_S[4] = {"HH", "CW", "CC", "C."};                    // 8×8
const char* const DUCK_S[2] = {"HH", "CW"};
// 數字：16×16 用 5 寬 7 高（每排 5 個位元，16＝最左），8×8 用 3 寬 5 高（4＝最左）
const uint8_t BIG[10][7] = {
  {14, 17, 17, 17, 17, 17, 14}, {4, 12, 4, 4, 4, 4, 14}, {14, 17, 1, 2, 4, 8, 31}, {31, 2, 4, 2, 1, 17, 14},
  {2, 6, 10, 18, 31, 2, 2}, {31, 16, 30, 1, 1, 17, 14}, {6, 8, 16, 30, 17, 17, 14}, {31, 1, 2, 4, 8, 8, 8},
  {14, 17, 17, 14, 17, 17, 14}, {14, 17, 17, 15, 1, 2, 12}};
const uint8_t TINY[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 1, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
// 贏的時候的小旋律
const int SONG[] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};
const float SONG_SEC[] = {0.12f, 0.12f, 0.12f, 0.4f};

// ───── 狀態 ─────
struct Star { float x; int dir; bool live, passed, seen; };   // dir 1＝紅射的（往右）、-1＝藍射的；passed＝從蹲下的忍者頭上飛過去了
struct Spark { float x, y, vx, vy, life; Color c; };
Star stars[12];
Spark sp[40];
int spN = 0;

enum { LOBBY, COUNT, READY, FIGHT, HIT, WIN };   // 開始畫面、倒數、每回合開打前、對打、被打中、結算
int state = LOBBY;
float stT = 0;                      // 這個階段過了幾秒
bool ai[2] = {false, false};        // 這一邊是不是電腦在打
bool ready[2];                      // 開始畫面：按過蹲下了（準備好了）
float holdT[2];                     // 開始畫面：蹲下按住多久了
int life[2] = {LIFE_N, LIFE_N};     // 剩幾格生命
int ammo[2] = {AMMO_N, AMMO_N};     // 手上還有幾支飛鏢
float reloadT[2];                   // 補飛鏢的計時
float duckT[2];                     // 電腦蹲著還剩幾秒
float duckMin[2];                   // 人按一下很快放開：至少蹲這麼久，才看得到有蹲
float throwCool[2], armT[2], emptyT[2], aiThrowT[2];
int throwQ[2];                      // 按了還沒射出去的飛鏢（每按一下加一支，最多排 6 支）
bool hold[2], down[2], wasDown[2];  // 蹲下的按鈕按著沒、現在是不是蹲著
int hitWho = -1;                    // 剛剛被打中的是誰
int countShown = 0;                 // 倒數現在顯示幾
float lastPress = 0, lastT = 0;
int songStep = -1;                  // 旋律唱到第幾個音；-1＝沒在唱
bool songRest = false;

bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
bool pressedBtn(int b) { return b == 1 ? button1.pressed() : b == 2 ? button2.pressed() : b == 3 ? button3.pressed() : button4.pressed(); }

// ───── 畫圖：全部經過 px()，照 TURN 轉正再點亮 ─────
void px(float fx, float fy, Color c) {
  int x = (int)roundf(fx), y = (int)roundf(fy);
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
#ifdef __EMSCRIPTEN__
  const int q = 0;                                       // 網頁預覽一律畫正的
#else
  const int q = Q;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
void sound(int hz, float sec) { buzzer.beep(hz, sec); }

void burst(float x, float y, Color c, int n) {           // 火花
  for (int i = 0; i < n && spN < 40; i++) {
    float a = random(628) / 100.0f, v = 3 + random(50) / 10.0f;
    sp[spN++] = {x, y, cosf(a) * v, sinf(a) * v - 2, 0.6f, c};
  }
}
void sparks(float dt) {
  int n = 0;
  for (int i = 0; i < spN; i++) {
    sp[i].life -= dt;
    if (sp[i].life <= 0) continue;
    sp[i].vy += 12 * dt;
    sp[i].x += sp[i].vx * dt; sp[i].y += sp[i].vy * dt;
    px(sp[i].x, sp[i].y, dim(sp[i].c, sp[i].life / 0.6f));
    sp[n++] = sp[i];
  }
  spN = n;
}
void drawNinja(int s, bool isDown, Color c, Color h, int lift, float now) {
  const char* const* art = SMALL ? (isDown ? DUCK_S : STAND_S) : (isDown ? DUCK_L : STAND_L);
  int rows = isDown ? ND : NS, top = FEET - rows + 1 - lift;
  for (int r = 0; r < rows; r++)
    for (int k = 0; k < NW; k++) {
      char ch = art[r][k];
      if (ch == '.') continue;
      px(s == 0 ? NX[0] + k : NX[1] + NW - 1 - k, top + r, ch == 'C' ? c : ch == 'H' ? h : WHITE);
    }
  px(s == 0 ? NX[0] - 1 : NX[1] + NW, top + ((int)(now * 5)) % 2, h);   // 頭巾的尾巴在腦後飄（8×8 在畫面外）
}
void drawStar(float x, float y, Color c, float now) {   // 飛鏢：2 格，直的、橫的輪流＝在轉
  px(x, y, WHITE);
  if (((int)(now * 12)) % 2) px(x + 1, y, c);
  else px(x, y - 1, c);
}
void drawDigit(int d, int x0, int y0, Color c) {
  int w = SMALL ? 3 : 5, h = SMALL ? 5 : 7;
  for (int r = 0; r < h; r++)
    for (int k = 0; k < w; k++)
      if (((SMALL ? TINY[d][r] : BIG[d][r]) >> (w - 1 - k)) & 1) px(x0 + k, y0 + r, c);
}
void drawNum(int n, Color c, int nudge) {            // 畫面上方正中間的數字（倒數、結算）；nudge＝往右挪幾格
  int w = SMALL ? 3 : 5, y0 = SMALL ? 0 : 1;
  if (n >= 10) { int x0 = (WIDTH - 2 * w - 1) / 2; drawDigit(n / 10, x0, y0, c); drawDigit(n % 10, x0 + w + 1, y0, c); }
  else drawDigit(n, (WIDTH - w) / 2 + nudge, y0, c);
}

// ───── 一局 ─────
void clearStars() { for (int i = 0; i < 12; i++) stars[i].live = false; }
void toLobby() {                                         // 回到開始畫面
  state = LOBBY; stT = 0;
  ready[0] = ready[1] = false;
  holdT[0] = holdT[1] = 0;
  clearStars();
}
void resetMoves() {
  for (int s = 0; s < 2; s++) { duckT[s] = duckMin[s] = throwCool[s] = armT[s] = emptyT[s] = 0; }
}
void startGame() {                                       // 開新的一局：先倒數 3、2、1
  life[0] = life[1] = LIFE_N;
  ammo[0] = ammo[1] = AMMO_N;
  reloadT[0] = reloadT[1] = 0;
  throwQ[0] = throwQ[1] = 0;
  clearStars();
  resetMoves();
  hitWho = -1;
  countShown = 0;
  lastPress = lastT;
  state = COUNT; stT = 0;
}
void newRound() {                                        // 被打中之後的下一回合（飛鏢不補滿，照樣慢慢補）
  clearStars();
  resetMoves();
  aiThrowT[0] = 0.2f + random(50) / 100.0f;
  aiThrowT[1] = 0.2f + random(50) / 100.0f;
  hitWho = -1;
  state = READY; stT = 0;
}
float ramp() { return state == LOBBY ? 1 : 1 + SPEED_UP * (2 * LIFE_N - life[0] - life[1]); }   // 每打中一次快一點
void throwStar(int s) {
  if (ammo[s] <= 0) return;
  for (int i = 0; i < 12; i++)
    if (!stars[i].live) {
      stars[i] = {s == 0 ? (float)(NX[0] + NW) : NX[1] - 1.0f, s == 0 ? 1 : -1, true, false, false};
      ammo[s]--;
      throwCool[s] = THROW_GAP;
      armT[s] = 0.15f;
      sound(NOTE_A7, 0.03f);
      return;
    }
}
void hit(int v, float x) {                               // v 被打中：扣一格生命
  life[v]--;
  hitWho = v;
  state = HIT; stT = 0;
  clearStars();
  burst(x, STAR_Y, BODY[1 - v], 10);
  burst(x, STAR_Y, WHITE, 6);
  sound(NOTE_C6, 0.25f);
}
// 電腦：每隔一陣子射一支；飛鏢快飛到的時候，大多會蹲下，有時候來不及
void aiThink(int s, float speed, float dt, bool& wantT, bool& wantD) {
  aiThrowT[s] -= dt;
  if (aiThrowT[s] <= 0) { wantT = true; aiThrowT[s] = (0.4f + random(80) / 100.0f) / ramp(); }   // 間隔不固定，猜不到下一支什麼時候來
  for (int i = 0; i < 12; i++) {
    Star& st = stars[i];
    if (!st.live || st.passed || st.seen || st.dir != (s == 0 ? -1 : 1)) continue;
    float d = s == 0 ? st.x - FRONT[0] : FRONT[1] - st.x;
    if (d / speed > 0.2f) continue;
    st.seen = true;
    if (random(100) / 100.0f < AI_SKILL) wantD = true;
  }
}
void songTick() {                                        // 旋律：上一個音響完才接下一個
  if (songStep < 0 || buzzer.playing()) return;
  if (songRest) { buzzer.beep(0, 0.03f); songRest = false; return; }
  if (songStep >= 4) { songStep = -1; return; }
  buzzer.beep(SONG[songStep], SONG_SEC[songStep]);
  songStep++;
  songRest = true;
}

void setup() {
  begin();
  brightness(BRIGHT);
  toLobby();
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  stT += dt;

  bool atk[2], dk[2];                                    // 這一格：剛按射飛鏢、剛按蹲下
  for (int s = 0; s < 2; s++) {
    atk[s] = clickedBtn(BTN[Q][s][0]);
    dk[s] = clickedBtn(BTN[Q][s][1]);
    hold[s] = pressedBtn(BTN[Q][s][1]);
  }
  float speed = STAR_SPEED * WIDTH / 16 * (0.6f + 0.9f * knob.value()) * ramp();   // 旋鈕：飛鏢速度；每打中一次再快一點

  if (state == LOBBY) {
    for (int s = 0; s < 2; s++) {
      if (dk[s] && !ready[s]) { ready[s] = true; sound(NOTE_E7, 0.05f); }   // 按一下蹲下＝準備好了
      holdT[s] = hold[s] ? holdT[s] + dt : 0;
      if (atk[s]) armT[s] = 0.6f;                        // 開始畫面不射飛鏢：出手比一下（0.6 秒），表示按鈕有反應
      armT[s] -= dt;
    }
    if (ready[0] && ready[1]) { ai[0] = ai[1] = false; startGame(); }        // 兩個人都準備好：兩人對打
    else
      for (int s = 0; s < 2; s++)
        if (holdT[s] >= SOLO_HOLD) { ai[s] = false; ai[1 - s] = true; startGame(); break; }   // 按住 5 秒：跟電腦打
  } else {
    for (int s = 0; s < 2; s++) if (!ai[s] && (atk[s] || dk[s] || hold[s])) lastPress = now;
    if (state != WIN && now - lastPress > IDLE_BACK) toLobby();
  }

  if (state == COUNT) {                                  // 倒數 3、2、1，每個數字 0.5 秒
    int n = 3 - (int)(stT / 0.5f);
    if (n >= 1 && n != countShown) { countShown = n; sound(NOTE_C7, 0.06f); }
    if (stT >= 1.5f) { newRound(); state = FIGHT; sound(NOTE_C8, 0.1f); }
  }
  if (state == READY || state == FIGHT || state == HIT)  // 對打中按的：每一下都記住
    for (int s = 0; s < 2; s++) {
      if (ai[s]) continue;
      if (dk[s]) duckMin[s] = 0.15f;
      if (hold[s] || duckMin[s] > 0) throwQ[s] = 0;        // 蹲著：射飛鏢不算（排著還沒射的也取消），要先放開蹲下
      else if (atk[s] && throwQ[s] < 6) throwQ[s]++;
    }
  if (state == READY && (stT > 0.5f || throwQ[0] + throwQ[1] > 0)) { state = FIGHT; stT = 0; }   // 0.5 秒，或有人按了射飛鏢就馬上開打

  if (state == FIGHT) {
    for (int s = 0; s < 2; s++) {
      throwCool[s] -= dt; armT[s] -= dt; duckMin[s] -= dt; emptyT[s] -= dt;
      if (duckT[s] > 0) duckT[s] -= dt;
      if (ammo[s] < AMMO_N) {                            // 慢慢補飛鏢
        reloadT[s] += dt;
        if (reloadT[s] >= RELOAD) { ammo[s]++; reloadT[s] = 0; }
      } else reloadT[s] = 0;
      if (ai[s]) {
        bool wantT = false, wantD = false;
        aiThink(s, speed, dt, wantT, wantD);
        if (wantD && duckT[s] <= 0) duckT[s] = DUCK_SEC;
        if (wantT && throwQ[s] < 1 && ammo[s] > 0) throwQ[s] = 1;
      }
      if (throwQ[s] > 0 && ammo[s] <= 0) { throwQ[s]--; emptyT[s] = 0.3f; sound(NOTE_C6, 0.03f); }   // 沒飛鏢了：這一下閃紅提醒
      if (throwQ[s] > 0 && throwCool[s] <= 0 && (!ai[s] || duckT[s] <= 0)) {
        throwStar(s);
        throwQ[s]--;
      }
    }
  }
  for (int s = 0; s < 2; s++) {                          // 現在是不是蹲著
    if (state == LOBBY) down[s] = hold[s] || ready[s];
    else if (ai[s]) down[s] = duckT[s] > 0;
    else if (state == COUNT || state == WIN) down[s] = hold[s];
    else down[s] = hold[s] || duckMin[s] > 0;
    if (down[s] && !wasDown[s] && state == FIGHT) sound(NOTE_C7, 0.02f);
    wasDown[s] = down[s];
  }
  if (state == FIGHT) {
    for (int i = 0; i < 12; i++)
      if (stars[i].live) {
        stars[i].x += stars[i].dir * speed * dt;
        if (stars[i].x < -2 || stars[i].x > WIDTH + 1) stars[i].live = false;
      }
  }
  if (state == FIGHT) {
    for (int i = 0; i < 12 && state == FIGHT; i++) {     // 飛到忍者面前：蹲著就從頭上飛過，站著就打中
      Star& st = stars[i];
      if (!st.live || st.passed) continue;
      int v = st.dir == 1 ? 1 : 0;
      if (st.dir == 1 ? st.x >= FRONT[1] : st.x <= FRONT[0]) {
        if (down[v]) st.passed = true;
        else hit(v, st.x);
      }
    }
  } else if (state == HIT) {
    if (stT > 0.8f) {
      if (life[hitWho] <= 0) {                           // 生命扣光：結算
        state = WIN; stT = 0;
        songStep = 0; songRest = false;
      } else newRound();
    }
  } else if (state == WIN) {
    if (stT > 6 || (stT > 1.5f && (atk[0] || atk[1] || dk[0] || dk[1]))) toLobby();
  }
  songTick();

  // ───── 畫面 ─────
  clear();
  if (!SMALL) for (int x = 0; x < WIDTH; x++) px(x, HEIGHT - 1, rgb(70, 40, 15));   // 地板（8×8 沒有）
  int armX[2] = {NX[0] + NW, NX[1] - 1};                 // 出手時手在第幾欄
  if (state == WIN) {                                    // 結算：贏的人剩幾格生命（贏的人的顏色），贏的人跳、輸的人蹲著
    int w = life[0] > 0 ? 0 : 1;
    drawNum(life[w], BODY[w], SMALL && w == 0 ? 1 : 0);  // 8×8：數字離贏的忍者遠一格，才不會黏在一起
    drawNinja(w, false, BODY[w], BAND[w], ((int)(stT * 4)) % 2, now);
    drawNinja(1 - w, true, dim(BODY[1 - w], 0.4f), dim(BAND[1 - w], 0.4f), 0, now);
    if (fmodf(stT, 0.4f) < dt) burst(random(WIDTH), SMALL ? random(3) : 2 + random(5), BAND[w], SMALL ? 5 : 8);   // 煙火
  } else if (state == LOBBY) {                           // 開始畫面
    int len = (int)roundf(2 + knob.value() * (WIDTH - 6));   // 旋鈕調的飛鏢速度：中間那條灰色長條，越長越快
    for (int x = 0; x < len; x++) px((WIDTH - len) / 2 + x, KNOB_Y, rgb(60, 60, 60));
    for (int s = 0; s < 2; s++) {
      drawNinja(s, down[s], BODY[s], BAND[s], 0, now);
      Color a = ready[s] ? BODY[s] : (fmodf(now, 0.8f) < 0.5f ? dim(WHITE, 0.8f) : BLACK);   // 箭頭：閃白＝按蹲下；自己的顏色＝準備好了
      for (int k = 0; k < NW; k++) px(NX[s] + k, ARROW_Y, a);
      if (NW == 3) px(NX[s] + 1, ARROW_Y + 1, a);
      if (holdT[s] > 0.25f) {                            // 按住蹲下：第 2 排的長條慢慢填滿，滿了就跟電腦打
        int n = (int)(holdT[s] / SOLO_HOLD * WIDTH);
        for (int x = 0; x < WIDTH; x++) px(s == 0 ? x : WIDTH - 1 - x, 1, x < n ? BODY[s] : rgb(30, 30, 30));
      }
    }
    for (int s = 0; s < 2; s++) if (armT[s] > 0) px(armX[s], STAR_Y, BODY[s]);   // 出手比一下
  } else if (state == COUNT) {                           // 倒數
    drawNum(countShown, WHITE, 0);
    for (int s = 0; s < 2; s++) drawNinja(s, down[s], BODY[s], BAND[s], 0, now);
  } else {
    for (int i = 0; i < LIFE_N; i++) {                   // 生命：紅的從左邊排、藍的從右邊排；扣掉的是灰色
      int col, row, tall = 1;
      if (SMALL) { col = i % 3; row = i / 3; }           // 8×8：一排 3 格
      else if (LIFE_N <= 4) { col = i * 2; row = 0; tall = 2; }   // 16×16 格數少：一格一條（2 排高），中間空一欄
      else { col = i / 2; row = i % 2; }                 // 16×16 格數多：一直排兩格
      for (int r = row; r < row + tall; r++) {
        px(col, r, life[0] > i ? BODY[0] : LOST);
        px(WIDTH - 1 - col, r, life[1] > i ? BODY[1] : LOST);
      }
    }
    for (int s = 0; s < 2; s++)                          // 飛鏢：手上有幾支就亮幾個白點；沒飛鏢還按就閃紅
      for (int i = 0; i < AMMO_N; i++) {
        Color c = emptyT[s] > 0 ? (((int)(emptyT[s] * 20)) % 2 ? RED : rgb(60, 0, 0)) : ammo[s] > i ? dim(WHITE, 0.7f) : rgb(18, 18, 18);
        int col = SMALL ? i % 3 : i, row = AMMO_Y + (SMALL ? i / 3 : 0);   // 8×8：一排 3 個
        px(s == 0 ? col : WIDTH - 1 - col, row, c);
      }
    for (int s = 0; s < 2; s++) {
      bool flash = state == HIT && hitWho == s && ((int)(stT * 10)) % 2 == 0;   // 被打中：白色閃
      Color c = flash ? WHITE : BODY[s];
      drawNinja(s, down[s], c, flash ? WHITE : BAND[s], 0, now);
      if (armT[s] > 0) px(armX[s], STAR_Y, c);           // 射出去的手
    }
  }
  if (state == FIGHT)
    for (int i = 0; i < 12; i++)
      if (stars[i].live) drawStar(stars[i].x, STAR_Y, BODY[stars[i].dir == 1 ? 0 : 1], now);
  sparks(dt);
  show();
}
