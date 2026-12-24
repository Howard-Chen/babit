// 對打球
// @desc 兩個人各用一支球拍把球打回去，先拿到 5 分的人贏；只有一個人就按住自己那邊的按鈕 2 秒，跟電腦打
// 板子轉成 USB 朝下來玩（TURN = 270）：左邊兩顆按鈕管橘色球拍、右邊兩顆管藍色球拍，上面那顆往上、下面那顆往下，按住會一直動。
//   網頁預覽的畫面是正的，按鈕照板子轉好的位置：按鈕 2、1 是橘色的上、下，按鈕 4、3 是藍色的上、下。
// 開始畫面：兩邊各按一下自己那邊的按鈕（球拍變亮＝準備好了），兩邊都好了就倒數 3、2、1 開打；
//   只有一個人就按住自己那邊的按鈕 2 秒（球拍越來越亮），另一邊由電腦打。
// 球打到球拍上面那格往上彈、下面那格往下彈；沒接到的那一邊閃紅、對方得一分，下一球發給失分的人。
#define PANEL 8
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;               // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;          // 整面亮度 0–1：覺得太暗就調大
const int WIN = 5;                  // 先拿到幾分的人贏（1～9）
const float BALL_SLOW = 0.2f;       // 發球時，球幾秒走一格
const float BALL_FAST = 0.08f;      // 球最快幾秒走一格
const float SPEED_UP = 0.93f;       // 球每被球拍打到一次，走一格的時間乘上這個數：越小加速越多
const float PADDLE_REPEAT = 0.09f;  // 按住按鈕時，球拍幾秒動一格（按下去馬上先動一格）
const float AI_SKILL = 0.82f;       // 電腦該動的時候真的會動的機率 0～1：越大電腦越強（調到 0.5 左右比較好贏）
const float AI_STEP = 0.2f;         // 電腦最快幾秒動一格：越小電腦越強
const float SOLO_HOLD = 2;          // 開始畫面按住自己那邊的按鈕幾秒，進入一個人跟電腦打
const float IDLE_BACK = 30;         // 打到一半（或停在結算畫面）幾秒沒人按，回到開始畫面

const int WIN_N = WIN < 1 ? 1 : (WIN > 9 ? 9 : WIN);   // 分數只畫得下一位數
const int Q = ((TURN % 360 + 360) % 360) / 90;          // 轉了幾個 90 度
// 依板子的方向，左邊（橘）、右邊（藍）各用哪兩顆按鈕：{往上（上面那顆）, 往下（下面那顆）}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};
const int PH = 3;                   // 球拍幾格高
const int PAD_MAX = HEIGHT - PH;    // 球拍最上面那格最低到第幾排
const int PADX[2] = {0, WIDTH - 1}; // 左、右球拍在第幾欄
const float COUNT_LEAD = 0.3f;      // 兩邊都準備好之後停一下才倒數（聽得到後面那一聲準備好）

// ───── 顏色與數字 ─────
const Color SIDE[2] = {rgb(255, 120, 30), rgb(60, 140, 255)};   // 左邊橘色、右邊藍色
const Color MISS = rgb(255, 45, 35);                            // 沒接到：那一欄閃紅
const float DIM_PAD = 0.3f;                                     // 開始畫面還沒準備好的球拍亮度
// 數字：3 寬 5 高，每排 3 個位元（4＝最左）
const uint8_t DIGITS[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 2, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
// 贏的時候的小旋律
const int SONG[] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};
const float SONG_SEC[] = {0.12f, 0.12f, 0.12f, 0.4f};

// ───── 狀態 ─────
enum { LOBBY, COUNT, PLAY, POINT, SCORE, OVER };   // 開始畫面、倒數、對打、沒接到（閃紅）、比分、結算
int state = LOBBY;
float stT = 0;                      // 這個階段過了幾秒
bool ai[2] = {false, false};        // 這一邊是不是電腦在打
bool ready[2];                      // 開始畫面：按過了（準備好了）
float holdT[2];                     // 開始畫面：按住多久了
int pad[2] = {2, 3};                // 左、右球拍最上面那格在第幾排
int dir[2], moveDir[2];             // 這一格按的方向、上一格按的方向（-1 往上、1 往下、0 沒按）
float rep[2];                       // 按住的時候，再過幾秒動下一格
float aiT[2];                       // 電腦（和開始畫面的球拍）再過幾秒可以動
bool heldLock[5];                   // 換畫面時還按著的按鈕：放開之前不算
int bx, by, vx, vy;                 // 球在第幾欄、第幾排，往哪邊走（左右 ±1、上下 ±1：只走斜線）
float ballStep = BALL_SLOW;         // 球現在幾秒走一格
float ballAcc = 0;                  // 離上一次走一格過了幾秒
int score[2];                       // 左、右的分數
int loser = -1;                     // 剛剛沒接到的是哪一邊（-1＝還沒有）
int countShown = 0;                 // 倒數現在顯示幾（0＝還沒開始）
float lastPress = 0, lastT = 0;
int songStep = -1;                  // 旋律唱到第幾個音；-1＝沒在唱
bool songRest = false;

bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
bool pressedBtn(int b) { return b == 1 ? button1.pressed() : b == 2 ? button2.pressed() : b == 3 ? button3.pressed() : button4.pressed(); }
bool heldBtn(int b) { return pressedBtn(b) && !heldLock[b]; }                  // 按著，而且不是換畫面之前就按著的
void lockHeld() { for (int b = 1; b <= 4; b++) heldLock[b] = pressedBtn(b); }  // 換畫面：還按著的按鈕要先放開才算

// ───── 畫圖：全部經過 px()，照 TURN 轉正再點亮 ─────
void px(int x, int y, Color c) {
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
void drawDigit(int d, int x0, int y0, Color c) {         // 3×5 的數字
  for (int r = 0; r < 5; r++)
    for (int k = 0; k < 3; k++)
      if ((DIGITS[d][r] >> (2 - k)) & 1) px(x0 + k, y0 + r, c);
}
void drawPaddle(int s, Color c) { for (int i = 0; i < PH; i++) px(PADX[s], pad[s] + i, c); }

// ───── 一局 ─────
void toLobby() {                                         // 回到開始畫面：球在中間彈來彈去
  state = LOBBY; stT = 0;
  ready[0] = ready[1] = false;
  holdT[0] = holdT[1] = 0;
  bx = 2 + random(WIDTH - 4); by = random(HEIGHT);
  vx = random(2) ? 1 : -1; vy = random(2) ? 1 : -1;
  ballAcc = 0;
  lockHeld();
}
void startCount() {                                      // 兩邊都準備好了：倒數 3、2、1
  score[0] = score[1] = 0;
  loser = -1;
  countShown = 0;
  for (int s = 0; s < 2; s++) { moveDir[s] = 0; aiT[s] = AI_STEP; }
  lastPress = lastT;
  lockHeld();
  state = COUNT; stT = 0;
}
void serve() {                                           // 發球：從中間那欄往剛剛失分的那邊走（第一球隨便一邊）
  int to = loser >= 0 ? loser : (int)random(2);
  vx = to == 0 ? -1 : 1;
  bx = vx < 0 ? WIDTH / 2 : WIDTH / 2 - 1;
  by = 2 + random(HEIGHT - 4);                           // 第 2～5 排
  vy = random(2) ? 1 : -1;                               // 往上、往下隨便一邊
  ballStep = BALL_SLOW; ballAcc = 0;
  state = PLAY; stT = 0;
}
int nextRow() {                                          // 球下一步會到第幾排（碰到上下邊會彈回來）
  int ny = by + vy;
  return ny < 0 || ny >= HEIGHT ? by - vy : ny;
}
bool covers(int s) {                                     // 接得到嗎：球現在這一排或下一排在球拍範圍內就算（寬鬆一點）
  int ny = nextRow();
  return (by >= pad[s] && by < pad[s] + PH) || (ny >= pad[s] && ny < pad[s] + PH);
}
void bounce(int s, bool demo) {                          // 打到球拍：上面那格往上彈、下面那格往下彈、中間那格照原來的方向
  int r = constrain(by - pad[s], 0, PH - 1);             // 打到第幾格（球在球拍外面一格，就算最近的那格）
  vx = s == 0 ? 1 : -1;
  if (r == 0) vy = -1;
  else if (r == PH - 1) vy = 1;
  if (demo) return;
  ballStep *= SPEED_UP;                                  // 越打越快
  if (ballStep < BALL_FAST) ballStep = BALL_FAST;
  sound(NOTE_C7, 0.03f);
}
void lostPoint(int s) {                                  // s 這一邊沒接到：對方得一分
  score[1 - s]++;
  loser = s;
  state = POINT; stT = 0;
  sound(NOTE_C6, 0.2f);
}
void moveBall(bool demo) {                               // 球走一格；demo＝開始畫面（碰到兩邊就彈回來，不算分、不出聲）
  bool hit = false;
  int s = vx < 0 ? 0 : 1;                                // 球正往哪一邊飛
  int front = s == 0 ? PADX[0] + 1 : PADX[1] - 1;        // 球拍前面那一欄
  if (bx == front) {
    if (covers(s)) { bounce(s, demo); hit = true; }      // 接到了：彈回去
    else if (demo) vx = -vx;                             // 開始畫面：沒接到也彈回去
  }
  int ny = by + vy;
  if (ny < 0 || ny >= HEIGHT) {                          // 碰到上下邊：反彈
    vy = -vy;
    ny = by + vy;
    if (!demo && !hit) sound(NOTE_G6, 0.02f);
  }
  bx += vx;
  by = ny;
  if (!demo && bx <= PADX[0]) lostPoint(0);
  else if (!demo && bx >= PADX[1]) lostPoint(1);
}
void aiMove(int s, float dt) {                           // 電腦：球朝它飛來、過了中線才追球，其他時候慢慢回到中間
  aiT[s] -= dt;
  if (aiT[s] > 0) return;
  aiT[s] = AI_STEP;                                      // 重新計時：兩次動之間至少隔 AI_STEP 秒
  if (random(100) >= AI_SKILL * 100) return;             // 偶爾偷懶不動
  bool coming = state == PLAY && (s == 0 ? vx < 0 && bx < WIDTH / 2 : vx > 0 && bx >= WIDTH / 2);
  float want = coming ? by - 1 : (HEIGHT - PH) / 2.0f;   // 追球：讓球對準球拍中間那格；不追：回到中間
  if (want < pad[s] - 0.5f && pad[s] > 0) pad[s]--;
  else if (want > pad[s] + 0.5f && pad[s] < PAD_MAX) pad[s]++;
}
void movePaddles(float dt) {                             // 人按按鈕動、電腦自己動
  for (int s = 0; s < 2; s++) {
    if (ai[s]) { aiMove(s, dt); continue; }
    if (dir[s] == 0) { moveDir[s] = 0; continue; }
    if (dir[s] != moveDir[s]) { moveDir[s] = dir[s]; rep[s] = PADDLE_REPEAT; }   // 剛按下：馬上動一格
    else {                                               // 按住：每 PADDLE_REPEAT 秒再動一格
      rep[s] -= dt;
      if (rep[s] > 0) continue;
      rep[s] += PADDLE_REPEAT;
    }
    pad[s] = constrain(pad[s] + dir[s], 0, PAD_MAX);
  }
}
void lobbyFollow(int s, float dt) {                      // 開始畫面：球拍懶懶地跟著球
  aiT[s] -= dt;
  if (aiT[s] > 0) return;
  aiT[s] = 0.25f;
  int want = constrain(by - 1, 0, PAD_MAX);
  if (want < pad[s]) pad[s]--;
  else if (want > pad[s]) pad[s]++;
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

  bool clk[2], held[2], any = false;                     // 這一格：剛按下、按著（0 左邊、1 右邊）
  for (int b = 1; b <= 4; b++) {
    if (pressedBtn(b)) any = true;
    else heldLock[b] = false;                            // 放開了：之後再按就算
  }
  for (int s = 0; s < 2; s++) {
    int up = BTN[Q][s][0], dn = BTN[Q][s][1];
    clk[s] = clickedBtn(up) || clickedBtn(dn);
    held[s] = heldBtn(up) || heldBtn(dn);
    dir[s] = (heldBtn(dn) ? 1 : 0) - (heldBtn(up) ? 1 : 0);
  }
  if (state != LOBBY) {                                  // 有人按就重新計時；太久沒人按，回到開始畫面
    if (any) lastPress = now;
    if (now - lastPress > IDLE_BACK) toLobby();
  }

  if (state == LOBBY) {                                  // 開始畫面：球在中間彈，球拍懶懶地跟著
    ballAcc += dt;
    if (ballAcc >= BALL_SLOW) { ballAcc -= BALL_SLOW; moveBall(true); }
    for (int s = 0; s < 2; s++) {
      lobbyFollow(s, dt);
      if (clk[s] && !ready[s]) { ready[s] = true; sound(NOTE_E7, 0.05f); }   // 按一下＝準備好了
      holdT[s] = held[s] ? holdT[s] + dt : 0;
    }
    if (ready[0] && ready[1]) { ai[0] = ai[1] = false; startCount(); }        // 兩邊都準備好：兩個人對打
    else
      for (int s = 0; s < 2; s++)
        if (holdT[s] >= SOLO_HOLD) {                     // 按住夠久：一個人玩，另一邊換電腦上場
          ai[s] = false; ai[1 - s] = true; ready[1 - s] = true;
          sound(NOTE_E7, 0.05f);
          startCount();
          break;
        }
  } else if (state == COUNT) {                           // 倒數：停一下，然後 3、2、1，每個數字 0.5 秒
    movePaddles(dt);
    float t = stT - COUNT_LEAD;
    int n = t < 0 ? 0 : 3 - (int)(t / 0.5f);
    if (n >= 1 && n != countShown) { countShown = n; sound(NOTE_C7, 0.06f); }
    if (t >= 1.5f) serve();
  } else if (state == PLAY) {                            // 對打：時間到了球就走一格
    movePaddles(dt);
    ballAcc += dt;
    if (ballAcc >= ballStep) { ballAcc -= ballStep; moveBall(false); }
  } else if (state == POINT) {                           // 沒接到：那一邊閃紅 0.7 秒
    movePaddles(dt);
    if (stT >= 0.7f) {
      if (score[0] >= WIN_N || score[1] >= WIN_N) { state = OVER; stT = 0; songStep = 0; songRest = false; }
      else { state = SCORE; stT = 0; }
    }
  } else if (state == SCORE) {                           // 比分 1.1 秒，然後發球給剛剛失分的人
    movePaddles(dt);
    if (stT >= 1.1f) serve();
  } else if (state == OVER) {                            // 結算：停 1 秒之後，按任何一顆按鈕回到開始畫面
    if (stT > 1 && (clk[0] || clk[1])) toLobby();
  }
  songTick();

  // ───── 畫面 ─────
  clear();
  if (state == LOBBY) {                                  // 球拍暗暗的；準備好了就變亮，按住就越來越亮
    for (int s = 0; s < 2; s++) {
      float k = ready[s] ? 1 : DIM_PAD;
      if (holdT[s] > 0) k = DIM_PAD + (1 - DIM_PAD) * (holdT[s] < SOLO_HOLD ? holdT[s] / SOLO_HOLD : 1);
      drawPaddle(s, dim(SIDE[s], k));
    }
    px(bx, by, WHITE);
  } else if (state == SCORE || state == OVER) {          // 比分：左邊橘色、右邊藍色；結算時贏的人的數字在閃
    int w = score[0] >= WIN_N ? 0 : 1;
    bool blink = state == OVER && ((int)(stT * 4)) % 2 == 1;
    for (int s = 0; s < 2; s++)
      if (!(blink && s == w)) drawDigit(score[s], s == 0 ? 0 : WIDTH - 3, 1, SIDE[s]);
  } else {
    for (int s = 0; s < 2; s++) drawPaddle(s, SIDE[s]);
    if (state == COUNT) {
      if (countShown > 0) drawDigit(countShown, (WIDTH - 3) / 2, 1, WHITE);
    } else {
      if (state == POINT && ((int)(stT * 10)) % 2 == 0)  // 沒接到的那一邊：整欄閃紅
        for (int y = 0; y < HEIGHT; y++) px(PADX[loser], y, MISS);
      px(bx, by, WHITE);
    }
  }
  show();
}
