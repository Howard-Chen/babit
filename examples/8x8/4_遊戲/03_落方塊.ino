// 落方塊
// @desc 方塊從上面一塊一塊掉下來，左右移動、旋轉把它排好，排滿一整行就消掉；疊到頂就輸了。開始畫面按任何一顆按鈕開始
// 板子轉成 USB 朝下來玩（TURN = 270）：左邊下面那顆往左、右邊下面往右（按住會一直走），右邊上面旋轉，左邊上面按住加速落下。
// 方塊有六種，每種一個顏色；淡淡的是落點（方塊落下去會停在哪）。消越多行，方塊掉得越快。
// 碰到底之後還有一點點時間可以移動、旋轉，時間到才固定。
// 開始畫面是電腦在玩。輸了顯示這局消了幾行（破紀錄會閃三下），按任何一顆按鈕再玩一次。
// 網頁預覽的畫面是正的，按鈕照板子轉好的位置：按鈕 1 往左、3 往右、4 旋轉、按住 2 加速落下。
#define PANEL 8
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;               // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;          // 整面亮度 0–1：覺得太暗就調大
const float FALL_START = 0.6f;      // 一開始每幾秒往下掉一格
const float FALL_RATE = 0.85f;      // 每升一級，掉一格的時間乘上這個數（越小變快越多）
const float FALL_MIN = 0.12f;       // 最快每幾秒掉一格
const int LEVEL_LINES = 6;          // 每消幾行升一級
const float SOFT_STEP = 0.05f;      // 按住加速落下時，每幾秒掉一格
const float LOCK_SEC = 0.4f;        // 碰到底之後等幾秒才固定（這段時間還能移動、旋轉）
const bool GHOST = true;            // 落點提示：true＝淡淡地畫出方塊落下去會停在哪；false＝不畫
const char BAG[] = "MDDIILLOT";     // 一輪出哪些方塊，洗牌後一塊一塊出：M 單點、D 兩格、I 三格直條、L 三格轉角、O 田字、T 形；同一個字寫幾次就出幾塊

// ───── 顏色與數字 ─────
// 六種方塊：代號、顏色、在自己的方框裡長怎樣（# 是格子）。旋轉＝整個方框順時針轉 90 度
struct Kind { char key; Color c; const char* art[3]; };
const Kind KINDS[6] = {
  {'M', rgb(255, 190, 40),  {"#"}},                   // 單點（方框 1×1）
  {'D', rgb(235, 225, 199), {"##", ".."}},            // 兩格（方框 2×2）
  {'I', rgb(230, 95, 45),   {"...", "###", "..."}},   // 三格直條（方框 3×3）
  {'L', rgb(135, 145, 225), {"#.", "##"}},            // 三格轉角（方框 2×2）
  {'O', rgb(60, 200, 190),  {"##", "##"}},            // 田字（方框 2×2）
  {'T', rgb(225, 90, 160),  {".#.", "###", "..."}},   // T 形（方框 3×3）
};
const float STACK_DIM = 0.55f;      // 落地的方塊：原色的幾倍亮
const float GHOST_DIM = 0.2f;       // 落點提示：原色的幾倍亮
const Color OVER_C = rgb(255, 50, 40), OVER_DARK = rgb(70, 14, 10);   // 輸了：整堆方塊在這兩個紅色之間閃
const Color GOLD = rgb(235, 150, 25);                                // 分數的金色
const float REPEAT_WAIT = 0.22f;    // 按住左右：按下馬上走一格，按住這麼久之後開始一直走
const float REPEAT_STEP = 0.09f;    //   之後每幾秒走一格
const float SOFT_LOCK = 0.15f;      // 按住加速落下時，碰到底只等幾秒就固定
const int LOCK_RESETS = 8;          // 碰到底時移動、旋轉成功會重新計時，每塊最多幾次
const float CLEAR_SEC = 0.36f;      // 排滿的行閃幾秒才消掉（白色、落地的顏色每秒換 12 次）
const float OVER_SEC = 1.2f;        // 輸了：整堆方塊閃紅幾秒（每秒換 8 次）
const float SCORE_WAIT = 1;         // 分數剛出現的這幾秒按鈕不算（免得輸的那一下剛好按到就跳走）
const float SCORE_SEC = 10;         // 分數顯示幾秒都沒人按，就回到開始畫面
const float DEMO_STEP = 0.12f;      // 開始畫面：電腦每幾秒動一步（轉一次或移一格）
// 3×5 的數字：每排 3 個位元，4＝最左那格
const uint8_t DIGIT[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 2, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
// 旋律：消行（往上三個音）、輸了（往下三個音）
const int LINE_SONG[3] = {NOTE_C7, NOTE_E7, NOTE_G7};
const float LINE_SEC[3] = {0.08f, 0.08f, 0.08f};
const int OVER_SONG[3] = {NOTE_G6, NOTE_E6, NOTE_C6};
const float OVER_SONG_SEC[3] = {0.12f, 0.12f, 0.3f};

const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
// 依板子的方向，左邊、右邊各是哪兩顆按鈕：{上面那顆, 下面那顆}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};
const int KEY_DROP = BTN[Q][0][0];  // 左邊上面（LU）：按住加速落下
const int KEY_LEFT = BTN[Q][0][1];  // 左邊下面（LD）：往左
const int KEY_SPIN = BTN[Q][1][0];  // 右邊上面（RU）：旋轉
const int KEY_RIGHT = BTN[Q][1][1]; // 右邊下面（RD）：往右
const int LEVEL_N = LEVEL_LINES < 1 ? 1 : LEVEL_LINES;   // 幾行升一級（寫成 0 或負的當成 1）
const int MAX_BAG = 40;             // BAG 最多讀幾個字

// ───── 狀態 ─────
struct Piece { int k, size, n, x, y; int cx[9], cy[9]; };   // 第幾種、方框幾格寬、幾個格子、方框左上角在哪、每個格子在方框裡的位置
int kSize[6], kN[6], kX[6][9], kY[6][9];   // 每種方塊的方框大小和格子（從 KINDS 的圖讀出來）
uint8_t board[HEIGHT][WIDTH];       // 落地的方塊：0＝空的，1～6＝KINDS 裡的第幾種（從 1 數）
bool fullRow[HEIGHT];               // 這一排排滿了（閃完就消掉）
Piece cur;                          // 正在掉的方塊
bool hasCur = false;
int bagAll[MAX_BAG], bagAllN = 0;   // 一輪的方塊（從 BAG 讀出來）
int bag[MAX_BAG], bagN = 0;         // 這一輪還沒出的

enum { TITLE, PLAY, CLEAR, OVER, SCORE };   // 開始畫面（電腦在玩）、玩、排滿的行在閃、輸了在閃紅、分數
int state = TITLE;
float stT = 0;                      // 這個階段過了幾秒
float fallSec = FALL_START;         // 現在每幾秒掉一格
float fallT = 0, lockT = 0;         // 往下掉的計時、碰到底的計時
int resets = 0;                     // 這一塊碰到底之後重新計時幾次了
int repDir = 0;                     // 按住哪一邊：-1 左、1 右、0 沒按
float repT = 0;                     // 按住多久了
bool waitRelease[4];                // 開新的一局時還按著的按鈕：先放開才算
int lines = 0, best = 0;            // 這一局消了幾行、最高紀錄（只記在記憶體，關機就忘記）
bool record = false;                // 這一局破了最高紀錄
int demoSpin = 0, demoX = 0;        // 開始畫面：電腦還要轉幾次、要移到第幾欄
float demoT = 0;
const int* song = LINE_SONG;        // 正在唱的旋律
const float* songSec = LINE_SEC;
int songStep = -1;                  // 唱到第幾個音；-1＝沒在唱
bool songRest = false;
float lastT = 0;

bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
bool pressedBtn(int b) { return b == 1 ? button1.pressed() : b == 2 ? button2.pressed() : b == 3 ? button3.pressed() : button4.pressed(); }
bool held(int b) { return pressedBtn(b) && !waitRelease[b - 1]; }   // 按著（開局前就按著的不算）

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
      if ((DIGIT[d][r] >> (2 - k)) & 1) px(x0 + k, y0 + r, GOLD);
}
void drawNum(int n) {                                    // 金色數字放在正中間
  int y0 = (HEIGHT - 5) / 2;
  if (n >= 10) {
    drawDigit(n / 10, (WIDTH - 7) / 2, y0);
    drawDigit(n % 10, (WIDTH - 7) / 2 + 4, y0);
  } else drawDigit(n, (WIDTH - 3) / 2, y0);
}

// ───── 聲音（開始畫面不出聲）─────
void sfx(int hz, float sec) { if (state != TITLE) buzzer.beep(hz, sec); }
void playSong(const int* notes, const float* secs) {     // 旋律：第一個音馬上響（蓋掉剛剛的音效），後面的由 songTick() 接
  if (state == TITLE) return;
  song = notes; songSec = secs;
  buzzer.beep(song[0], songSec[0]);
  songStep = 1;
  songRest = true;
}
void songTick() {                                        // 上一個音響完才接下一個，音跟音之間休息一下
  if (songStep < 0 || buzzer.playing()) return;
  if (songRest) { buzzer.beep(0, 0.03f); songRest = false; return; }
  if (songStep >= 3) { songStep = -1; return; }
  buzzer.beep(song[songStep], songSec[songStep]);
  songStep++;
  songRest = true;
}

// ───── 方塊 ─────
bool fits(const Piece& p, int ox, int oy) {              // 方框放在 (ox, oy)：沒撞到牆、底、落地的方塊（超出上面沒關係）
  for (int i = 0; i < p.n; i++) {
    int x = ox + p.cx[i], y = oy + p.cy[i];
    if (x < 0 || x >= WIDTH || y >= HEIGHT) return false;
    if (y >= 0 && board[y][x]) return false;
  }
  return true;
}
bool grounded() { return !fits(cur, cur.x, cur.y + 1); }   // 碰到底了：再往下一格就會撞到
int landY() {                                            // 直直落下去，方框會停在第幾排
  int y = cur.y;
  for (int i = 0; i < HEIGHT + 3 && fits(cur, cur.x, y + 1); i++) y++;
  return y;
}
void touched() {                                         // 碰到底時移動、旋轉成功：重新計時（每塊最多 LOCK_RESETS 次）
  if (grounded() && resets < LOCK_RESETS) { lockT = 0; resets++; }
}
bool slide(int dx) {                                     // 往左（-1）或往右（1）一格
  if (!hasCur || !fits(cur, cur.x + dx, cur.y)) return false;
  cur.x += dx;
  touched();
  return true;
}
bool spin() {                                            // 順時針轉 90 度；撞到就依序試試往旁邊挪 0、-1、+1、-2、+2 格
  if (!hasCur) return false;
  Piece r = cur;
  for (int i = 0; i < cur.n; i++) { r.cx[i] = cur.size - 1 - cur.cy[i]; r.cy[i] = cur.cx[i]; }
  const int KICK[5] = {0, -1, 1, -2, 2};
  for (int k = 0; k < 5; k++)
    if (fits(r, cur.x + KICK[k], cur.y)) {
      r.x = cur.x + KICK[k];
      cur = r;
      touched();
      sfx(NOTE_G7, 0.02f);
      return true;
    }
  return false;                                          // 怎麼挪都會撞到：不轉
}
void clearBoard() {
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) board[y][x] = 0;
}
int nextKind() {                                         // 一輪的方塊洗牌後一塊一塊出，出完再洗一輪
  if (bagN == 0) {
    for (int i = 0; i < bagAllN; i++) bag[i] = bagAll[i];
    bagN = bagAllN;
    for (int i = bagN - 1; i > 0; i--) {
      int j = random(i + 1), t = bag[i];
      bag[i] = bag[j];
      bag[j] = t;
    }
  }
  return bag[--bagN];
}
void gameOver() {                                        // 輸了：整堆閃紅，接著顯示分數
  hasCur = false;
  state = OVER; stT = 0;
  record = lines > best;
  if (record) best = lines;
  playSong(OVER_SONG, OVER_SONG_SEC);
}
void spawn() {                                           // 下一塊從最上面中間出來（最上面那一格在第 0 排）
  int k = nextKind(), top = 9;
  cur.k = k; cur.size = kSize[k]; cur.n = kN[k];
  for (int i = 0; i < cur.n; i++) {
    cur.cx[i] = kX[k][i];
    cur.cy[i] = kY[k][i];
    if (cur.cy[i] < top) top = cur.cy[i];
  }
  cur.x = (WIDTH - cur.size) / 2;
  cur.y = -top;
  hasCur = true;
  fallT = lockT = 0;
  resets = 0;
  if (!fits(cur, cur.x, cur.y)) {                        // 一出來就撞到：疊到頂了
    if (state != TITLE) { gameOver(); return; }
    clearBoard();                                        // 開始畫面：清空繼續玩
  }
  if (state == TITLE) { demoSpin = random(4); demoX = random(WIDTH); }   // 電腦隨便選怎麼轉、放哪一欄
}
int removeRows() {                                       // 消掉排滿的行，上面的往下補；回傳消了幾行
  int to = HEIGHT - 1, n = 0;
  for (int y = HEIGHT - 1; y >= 0; y--) {
    if (fullRow[y]) { fullRow[y] = false; n++; continue; }
    for (int x = 0; x < WIDTH; x++) board[to][x] = board[y][x];
    to--;
  }
  for (int y = to; y >= 0; y--)
    for (int x = 0; x < WIDTH; x++) board[y][x] = 0;
  return n;
}
void lockPiece() {                                       // 固定在現在的位置；有排滿的行就先閃一下再消掉
  for (int i = 0; i < cur.n; i++) {
    int x = cur.x + cur.cx[i], y = cur.y + cur.cy[i];
    if (y >= 0) board[y][x] = cur.k + 1;                 // 超出上面的格子就不見了
  }
  hasCur = false;
  int n = 0;
  for (int y = 0; y < HEIGHT; y++) {
    fullRow[y] = true;
    for (int x = 0; x < WIDTH; x++)
      if (!board[y][x]) fullRow[y] = false;
    if (fullRow[y]) n++;
  }
  if (n == 0) { sfx(NOTE_E6, 0.02f); spawn(); }
  else if (state == TITLE) { removeRows(); spawn(); }   // 開始畫面：直接消掉，不閃
  else { state = CLEAR; stT = 0; playSong(LINE_SONG, LINE_SEC); }
}
void gravity(float dt, bool soft) {                      // 往下掉；碰到底等一下才固定（按住加速時等比較短）
  if (grounded()) {
    lockT += dt;
    if (lockT >= (soft ? SOFT_LOCK : LOCK_SEC)) lockPiece();
    return;
  }
  float step = soft ? SOFT_STEP : fallSec;
  fallT += dt;
  if (fallT < step) return;
  fallT -= step;
  if (fallT > step) fallT = 0;                           // 剛按下加速：先掉一格，之後照加速的間隔
  cur.y++;
  lockT = 0;                                             // 掉到新的一排：碰到底之後重新等
}
void demoTick(float dt) {                                // 開始畫面：電腦每 DEMO_STEP 秒動一步（先轉、再移過去），對好了就加速落下
  demoT += dt;
  if (demoT >= DEMO_STEP) {
    demoT = 0;
    int d = demoX > cur.x ? 1 : -1;
    if (demoSpin > 0) { spin(); demoSpin--; }
    else if (cur.x != demoX && fits(cur, cur.x + d, cur.y)) cur.x += d;
    else demoX = cur.x;                                  // 到了，或過不去：就放在這裡
  }
  gravity(dt, demoSpin == 0 && cur.x == demoX);
}
void startGame() {                                       // 開新的一局
  state = PLAY; stT = 0;
  clearBoard();
  lines = 0;
  record = false;
  fallSec = FALL_START;
  bagN = 0;                                              // 從新的一輪開始
  repDir = 0; repT = 0;
  for (int b = 1; b <= 4; b++) waitRelease[b - 1] = pressedBtn(b);   // 現在按著的按鈕要先放開才算
  songStep = -1;
  spawn();
}
void toTitle() {                                         // 回到開始畫面：電腦在玩
  state = TITLE; stT = 0;
  clearBoard();
  bagN = 0;
  spawn();
}

void setup() {
  begin();
  brightness(BRIGHT);
  for (int k = 0; k < 6; k++) {                          // 從 KINDS 的圖讀出每種方塊的方框大小和格子
    int s = 0;
    kN[k] = 0;
    for (int r = 0; r < 3 && KINDS[k].art[r]; r++)
      for (int c = 0; c < 3 && KINDS[k].art[r][c]; c++) {
        if (r + 1 > s) s = r + 1;
        if (c + 1 > s) s = c + 1;
        if (KINDS[k].art[r][c] == '#') { kX[k][kN[k]] = c; kY[k][kN[k]] = r; kN[k]++; }
      }
    if (kN[k] == 0) { kX[k][0] = kY[k][0] = 0; kN[k] = 1; s = 1; }   // 圖裡一格都沒有：當成單點
    kSize[k] = s;
  }
  for (int i = 0; BAG[i] && bagAllN < MAX_BAG; i++) {     // 一輪的方塊：照 BAG 的字（小寫也可以），認不得的字跳過
    char ch = BAG[i] >= 'a' && BAG[i] <= 'z' ? BAG[i] - 32 : BAG[i];
    for (int k = 0; k < 6; k++)
      if (ch == KINDS[k].key) bagAll[bagAllN++] = k;
  }
  if (bagAllN == 0)                                      // 一個字都認不得：六種各一塊
    for (int k = 0; k < 6; k++) bagAll[bagAllN++] = k;
  toTitle();
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  stT += dt;

  bool tap = false;                                      // 這一格有沒有剛按下任何一顆
  for (int b = 1; b <= 4; b++) {
    if (clickedBtn(b)) tap = true;
    if (!pressedBtn(b)) waitRelease[b - 1] = false;
  }

  if (state == TITLE) {
    if (tap) startGame();                                // 開始畫面按任何一顆：開始
    else demoTick(dt);
  } else if (state == SCORE) {
    if (tap && stT >= SCORE_WAIT) startGame();           // 按任何一顆再玩一次（分數剛出現的那一下不算）
    else if (stT >= SCORE_SEC) toTitle();                // 太久沒人按：回到開始畫面
  } else if (state == PLAY) {
    int dir = (held(KEY_RIGHT) ? 1 : 0) - (held(KEY_LEFT) ? 1 : 0);   // 按住左右：等 REPEAT_WAIT 秒後，每 REPEAT_STEP 秒走一格
    if (dir != 0 && dir == repDir) {
      repT += dt;
      if (repT >= REPEAT_WAIT) { slide(dir); repT -= REPEAT_STEP; }
    } else { repDir = dir; repT = 0; }
    if (clickedBtn(KEY_LEFT)) { slide(-1); repDir = -1; repT = 0; }   // 按下去的那一下馬上走一格
    if (clickedBtn(KEY_RIGHT)) { slide(1); repDir = 1; repT = 0; }
    if (clickedBtn(KEY_SPIN)) spin();
    if (hasCur) gravity(dt, held(KEY_DROP));             // 按住加速落下
  } else if (state == CLEAR) {
    if (stT >= CLEAR_SEC) {                              // 閃完了：消掉，上面的往下補
      lines += removeRows();
      fallSec = FALL_START;                              // 每消 LEVEL_LINES 行快一級，最快 FALL_MIN
      for (int i = 0; i < lines / LEVEL_N && fallSec > FALL_MIN; i++) fallSec *= FALL_RATE;
      if (fallSec < FALL_MIN) fallSec = FALL_MIN;
      state = PLAY; stT = 0;
      spawn();
    }
  } else if (state == OVER) {
    if (stT >= OVER_SEC) { state = SCORE; stT = 0; }
  }
  songTick();

  // ───── 畫面 ─────
  clear();
  if (state == SCORE) {                                  // 分數：這一局消了幾行（最多顯示 99）；破紀錄先閃三下
    if (!record || stT > 1.5f || fmodf(stT, 0.5f) < 0.3f) drawNum(lines > 99 ? 99 : lines);
  } else {
    for (int y = 0; y < HEIGHT; y++)                     // 落地的方塊
      for (int x = 0; x < WIDTH; x++) {
        int k = board[y][x];
        if (!k) continue;
        Color c = dim(KINDS[k - 1].c, STACK_DIM);
        if (state == OVER) c = ((int)(stT * 8)) % 2 ? OVER_DARK : OVER_C;                 // 輸了：整堆閃紅
        else if (state == CLEAR && fullRow[y] && ((int)(stT * 12)) % 2 == 0) c = WHITE;   // 排滿的行：白色、落地的顏色輪流
        px(x, y, c);
      }
    if (hasCur) {                                        // 正在掉的方塊（全亮），和它的落點（很淡）
      Color c = KINDS[cur.k].c;
      int gy = landY();
      if (GHOST && state == PLAY && gy > cur.y)
        for (int i = 0; i < cur.n; i++) px(cur.x + cur.cx[i], gy + cur.cy[i], dim(c, GHOST_DIM));
      for (int i = 0; i < cur.n; i++) px(cur.x + cur.cx[i], cur.y + cur.cy[i], c);
    }
  }
  show();
}
