// 貪吃蛇
// @desc 四顆按鈕管上下左右，帶著蛇去吃紅蘋果：吃一顆長一格、也走快一點，撞到自己就輸。開始畫面按任何一顆按鈕開始玩
// 板子轉成 USB 朝下來玩（TURN = 270）：左邊上面那顆往上、右邊上面往右、右邊下面往下、左邊下面往左。
// 按跟現在一樣的方向沒事，按往回走的方向不算；很快連按兩顆，可以先排好兩次轉彎（例如先上再左）。
// 穿牆（WRAP）：從一邊出去、另一邊出來；改成 false 的話，撞到牆也算輸。
// 開始畫面是電腦在玩。結束後顯示吃了幾顆（破紀錄會閃三下），按任何一顆按鈕再玩一次。
// 網頁預覽的畫面是正的，按鈕照板子轉好的位置：按鈕 2 往上、4 往右、3 往下、1 往左。
#define PANEL 8
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;               // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;          // 整面亮度 0–1：覺得太暗就調大
enum { LU, LD, RU, RD };            // 按鈕的位置（USB 朝下時）：LU 左上、LD 左下、RU 右上、RD 右下
const int KEY_UP = LU;              // 往上：用哪個位置的按鈕
const int KEY_RIGHT = RU;           // 往右
const int KEY_DOWN = RD;            // 往下
const int KEY_LEFT = LD;            // 往左
const bool WRAP = true;             // 穿牆：true＝從一邊出去、另一邊出來；false＝撞到牆就輸
const float STEP_START = 0.32f;     // 一開始每幾秒走一格（開始畫面電腦玩的蛇也是這個速度）
const float STEP_FASTER = 0.012f;   // 每吃一顆，走一格的時間少幾秒
const float STEP_MIN = 0.13f;       // 最快每幾秒走一格
const float CRASH_SEC = 1.1f;       // 撞到之後，蛇閃紅幾秒才顯示分數
const float PARTY_SEC = 2.0f;       // 整面吃滿時，彩虹慶祝幾秒才顯示分數
const float SCORE_SEC = 10;         // 分數顯示幾秒都沒人按，就回到開始畫面

// ───── 顏色與數字 ─────
const Color HEAD_C = rgb(150, 255, 150);    // 蛇頭
const Color BODY_C = rgb(30, 200, 70);      // 蛇身：越靠近尾巴越暗
const float TAIL_DIM = 0.4f;                // 尾巴的亮度是蛇身的幾倍
const Color APPLE_C = rgb(255, 45, 40);     // 蘋果
const float APPLE_BLINK = 0.33f;            // 蘋果每幾秒在全亮、半亮之間換一次
const Color CRASH_C = rgb(255, 50, 40);     // 撞到時蛇閃的紅色
const Color SCORE_C = rgb(235, 150, 25);    // 分數的金色
// 3×5 的數字：每排 3 個位元，4＝最左那格
const uint8_t DIGIT[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 2, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};

const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
// 依板子的方向，左邊、右邊各是哪兩顆按鈕：{上面那顆, 下面那顆}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};
const int KEY_POS[4] = {KEY_UP, KEY_RIGHT, KEY_DOWN, KEY_LEFT};   // 方向 0 上、1 右、2 下、3 左，各用哪個位置的按鈕
const int DX[4] = {0, 1, 0, -1};    // 往這個方向走一格，x 加多少
const int DY[4] = {-1, 0, 1, 0};    //                    y 加多少
const int CELLS = WIDTH * HEIGHT;   // 整面幾格（蛇最長就這麼長）

// ───── 狀態 ─────
enum { RUN, CRASH, PARTY, SCORE };  // 蛇在走、撞到了、整面吃滿在慶祝、顯示分數
int state = RUN;
float stT = 0;                      // 這個階段過了幾秒
bool demo = true;                   // true＝開始畫面：蛇是電腦在玩
int sx[CELLS], sy[CELLS];           // 蛇每一節的位置，第 0 節是頭
int len = 0;                        // 蛇有幾節
int dir = 1;                        // 現在往哪走：0 上、1 右、2 下、3 左
int turnQ[2];                       // 排隊等著轉的方向（最多 2 個）
int turnN = 0;                      // 排了幾個
int foodX = -1, foodY = -1;         // 蘋果在哪（-1＝沒有蘋果）
float stepSec = STEP_START;         // 現在每幾秒走一格
float moveT = 0;                    // 離上次走一格過了幾秒
int score = 0;                      // 這一局吃了幾顆
int best = 0;                       // 最高紀錄（只記在記憶體，關機就忘記）
bool record = false;                // 這一局破了最高紀錄
float lastT = 0;

bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
int keyBtn(int d) { return BTN[Q][KEY_POS[d] / 2][KEY_POS[d] % 2]; }   // 方向 d 是第幾號按鈕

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
void drawDigit(int d, int x0, int y0) {
  for (int r = 0; r < 5; r++)
    for (int k = 0; k < 3; k++)
      if ((DIGIT[d][r] >> (2 - k)) & 1) px(x0 + k, y0 + r, SCORE_C);
}
void drawNum(int n) {                                    // 分數：金色數字放在正中間
  int y0 = (HEIGHT - 5) / 2;
  if (n >= 10) {
    int x0 = (WIDTH - 7) / 2;
    drawDigit(n / 10, x0, y0);
    drawDigit(n % 10, x0 + 4, y0);
  } else drawDigit(n, (WIDTH - 3) / 2, y0);
}

// ───── 蛇 ─────
bool onSnake(int x, int y, int n) {                      // (x, y) 是不是蛇的前 n 節
  for (int i = 0; i < n; i++)
    if (sx[i] == x && sy[i] == y) return true;
  return false;
}
void placeFood() {                                       // 蘋果放在隨機一個空格；整面都是蛇就沒有蘋果
  foodX = foodY = -1;
  int room = CELLS - len;                                // 還有幾個空格
  if (room <= 0) return;
  int k = random(room);                                  // 放在第 k 個空格
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      if (onSnake(x, y, len)) continue;
      if (k == 0) { foodX = x; foodY = y; return; }
      k--;
    }
}
void newSnake(bool isDemo) {                             // 新的一條蛇：3 節、在中間、往右走
  demo = isDemo;
  len = 3;
  for (int i = 0; i < len; i++) { sx[i] = WIDTH / 2 - i; sy[i] = HEIGHT / 2; }
  dir = 1;
  turnN = 0;
  stepSec = STEP_START;
  moveT = 0;
  score = 0;
  record = false;
  state = RUN; stT = 0;
  placeFood();
}
bool nextCell(int d, int& nx, int& ny) {                 // 頭往 d 走一格會到哪；沒開穿牆又出界就回 false
  nx = sx[0] + DX[d];
  ny = sy[0] + DY[d];
  if (WRAP) {
    nx = (nx + WIDTH) % WIDTH;
    ny = (ny + HEIGHT) % HEIGHT;
    return true;
  }
  return nx >= 0 && nx < WIDTH && ny >= 0 && ny < HEIGHT;
}
bool blocked(int d) {                                    // 往 d 走會不會撞到（牆或自己）
  int nx, ny;
  if (!nextCell(d, nx, ny)) return true;
  bool eat = nx == foodX && ny == foodY;
  return onSnake(nx, ny, eat ? len : len - 1);           // 沒吃到蘋果時尾巴會讓開，可以緊跟著尾巴走
}
void turn(int d) {                                       // 按了方向 d：跟排在前面的那個方向比
  int ahead = turnN > 0 ? turnQ[turnN - 1] : dir;
  if (d == ahead || d == (ahead + 2) % 4) return;        // 一樣的方向沒事，往回走不算
  if (turnN < 2) turnQ[turnN++] = d;                     // 最多排 2 個
}
int gap(int a, int b, int n) {                           // 同一排上的兩格差幾格（穿牆時可以從另一邊繞過去）
  int d = abs(a - b);
  return WRAP && n - d < d ? n - d : d;
}
int botDir() {                                           // 電腦：在不會撞到的方向裡，挑離蘋果最近的（一樣近就照直走）
  int pick = dir, nearest = 999;
  for (int k = 0; k < 4; k++) {
    if (k == 2) continue;                                // 往回走不行
    int d = (dir + k) % 4;                               // k = 0 是照直走，先試
    if (blocked(d)) continue;
    int nx, ny;
    nextCell(d, nx, ny);
    int g = foodX < 0 ? 0 : gap(nx, foodX, WIDTH) + gap(ny, foodY, HEIGHT);
    if (g < nearest) { nearest = g; pick = d; }
  }
  return pick;                                           // 每個方向都會撞：照直走（撞到就重來）
}
void endGame(int next) {                                 // 這一局結束（撞到或吃滿）：看有沒有破紀錄
  state = next; stT = 0;
  if (demo) return;
  record = score > best;
  if (record) best = score;
}
void stepOnce() {                                        // 蛇走一格
  if (demo) dir = botDir();
  else if (turnN > 0) {                                  // 排隊的轉彎輪到了
    dir = turnQ[0];
    turnQ[0] = turnQ[1];
    turnN--;
  }
  if (blocked(dir)) {                                    // 撞到牆或自己
    endGame(CRASH);
    if (!demo) buzzer.beep(NOTE_C6, 0.3f);
    return;
  }
  int nx, ny;
  nextCell(dir, nx, ny);
  bool eat = nx == foodX && ny == foodY;
  if (eat) len++;                                        // 吃到蘋果：長一節（尾巴留著不動）
  for (int i = len - 1; i > 0; i--) { sx[i] = sx[i - 1]; sy[i] = sy[i - 1]; }   // 身體往前跟一格
  sx[0] = nx;
  sy[0] = ny;
  if (!eat) return;
  if (!demo) {
    score++;
    stepSec -= STEP_FASTER;                              // 走快一點
    if (stepSec < STEP_MIN) stepSec = STEP_MIN;
    buzzer.beep(NOTE_A7, 0.05f);
  }
  placeFood();
  if (foodX < 0) endGame(PARTY);                         // 整面都是蛇了：慶祝
}

void setup() {
  begin();
  brightness(BRIGHT);
  newSnake(true);
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  stT += dt;

  bool any = false;                                      // 這一格有沒有按任何一顆
  for (int b = 1; b <= 4; b++)
    if (clickedBtn(b)) any = true;
  if (demo || state == SCORE) {                          // 開始畫面、分數：按任何一顆開始新的一局
    if (any) {
      newSnake(false);
      buzzer.beep(NOTE_C7, 0.06f);
    }
  } else if (state == RUN) {
    for (int d = 0; d < 4; d++)
      if (clickedBtn(keyBtn(d))) turn(d);
  }

  if (state == RUN) {
    moveT += dt;
    if (moveT >= stepSec) {                              // 時間到：走一格
      moveT -= stepSec;
      stepOnce();
    }
  } else if ((state == CRASH && stT > CRASH_SEC) || (state == PARTY && stT > PARTY_SEC)) {
    if (demo) newSnake(true);                            // 電腦玩的：換一條新的蛇繼續
    else { state = SCORE; stT = 0; }
  } else if (state == SCORE && stT > SCORE_SEC) {
    newSnake(true);                                      // 太久沒人按：回到開始畫面
  }

  // ───── 畫面 ─────
  clear();
  if (state == SCORE) {
    bool on = !record || stT > 1.5f || fmodf(stT, 0.5f) < 0.3f;   // 破紀錄：數字先閃三下
    if (on) drawNum(score > 99 ? 99 : score);
  } else if (state == PARTY) {                           // 整面吃滿：彩虹流過整面
    for (int y = 0; y < HEIGHT; y++)
      for (int x = 0; x < WIDTH; x++) px(x, y, hsv((x + y) * 45 - stT * 400, 255, 255));
  } else {
    if (foodX >= 0) px(foodX, foodY, ((int)(now / APPLE_BLINK)) % 2 ? dim(APPLE_C, 0.5f) : APPLE_C);   // 蘋果：全亮、半亮輪流
    for (int i = len - 1; i >= 0; i--) {
      Color c;
      if (state == CRASH) c = ((int)(stT * 8)) % 2 ? dim(CRASH_C, 0.27f) : CRASH_C;   // 撞到了：整條閃紅
      else if (i == 0) c = HEAD_C;
      else c = dim(BODY_C, TAIL_DIM + (1 - TAIL_DIM) * (len - 1 - i) / (len - 1));  // 越靠近尾巴越暗，尾巴剛好是 TAIL_DIM
      px(sx[i], sy[i], c);
    }
  }
  show();
}
