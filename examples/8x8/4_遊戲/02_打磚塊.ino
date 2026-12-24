// 打磚塊
// @desc 左右兩邊的按鈕移動球拍，把磚塊打光就過關；有硬磚、鐵磚、炸彈磚和三種道具，五關打完從頭再來、越來越快
// 板子轉成 USB 朝下來玩（TURN = 270）：左邊兩顆按鈕球拍往左、右邊兩顆往右，按住會一直走。
// 銀色硬磚打兩下、暗藍鐵磚打不破、紅色在閃的炸彈磚會炸掉周圍一圈；偶爾閃別的顏色的磚打破會掉道具：
//   綠＝長球拍、藍＝多兩顆球、橘＝火球（穿過磚塊）。3 條命，球全部掉光才扣一條。
// 開始畫面是電腦在玩，按任何一顆按鈕開始；命用完顯示打破幾塊磚（破紀錄會閃），按任何一顆按鈕重來。
// 網頁預覽的畫面是正的，按鈕照板子轉好的位置：按鈕 2、1 往左，按鈕 4、3 往右。
#define PANEL 8
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;               // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;          // 整面亮度 0–1：覺得太暗就調大
const int LIVES = 3;                // 幾條命
const float BALL_STEP = 0.2f;       // 第 1 關球幾秒走一格；之後每關快 0.015 秒，最快 0.1 秒
const float LONG_SEC = 12;          // 長球拍維持幾秒（最後 2 秒會閃）
const float FIRE_SEC = 5;           // 火球維持幾秒
const bool DEBRIS = true;           // 磚塊破掉時噴碎片：false＝不噴
const float DEBRIS_LEVEL = 0.35f;   // 碎片的亮度 0–1：越大越亮

// ───── 關卡：每關 4 列、每列 8 個字 ─────
// # 一般磚、H 硬磚（打兩下）、S 鐵磚（打不破，過關不用打掉）、B 炸彈磚、g 長球拍、b 多球、o 火球（道具磚）、. 空的
// 一般磚的顏色照列：第 1 列紅、第 2 列橘、第 3 列黃、第 4 列綠（第 4 列現在都空著，想加磚可以自己填）
const char* const LEVELS[5][4] = {
  {"########", "#g####b#", "........", "........"},
  {"HHHHHHHH", "#o####g#", "##.##.##", "........"},
  {"#B####B#", "########", "H#b##g#H", "........"},
  {"S##SS##S", "#HHHHHH#", "#B#oo#B#", "........"},
  {"BHHSSHHB", "#g#BB#b#", "########", "........"},
};

// ───── 規則與顏色 ─────
const float PAD_REPEAT = 0.08f;     // 按住按鈕：球拍幾秒走一格（按下那一下馬上走）
const float ITEM_STEP = 0.3f;       // 道具幾秒往下掉一格
const float SERVE_SEC = 1;          // 發球：球在球拍上停幾秒
const float LOST_SEC = 0.8f;        // 掉一條命：最下面一列閃紅幾秒
const float CLEAR_SEC = 1.3f;       // 過關：磚塊區閃亮、放旋律，幾秒後下一關
const float CHIP_SEC = 0.8f;        // 碎片幾秒淡出
const int STALL_HITS = 3;           // 球拍連續接到幾次都沒打到磚，那一次球先直直往上一格（換一條斜線，免得一直打不到剩下的磚）
const float FASTEST = BALL_STEP < 0.1f ? BALL_STEP : 0.1f;   // 球最快幾秒走一格
const Color ROW_C[4] = {rgb(255, 45, 40), rgb(255, 140, 30), rgb(255, 210, 40), rgb(40, 215, 90)};   // 一般磚：紅、橘、黃、綠
const Color HARD_C = rgb(205, 205, 220);                      // 硬磚：銀色
const Color STEEL_C = rgb(55, 65, 85);                        // 鐵磚：暗鋼藍
const Color BOMB_C = rgb(255, 60, 20), BOMB_DARK = rgb(110, 20, 10);   // 炸彈磚：紅、暗紅交替閃
const Color LONG_C = rgb(40, 220, 90);                        // 道具 g：長球拍（綠）
const Color MULTI_C = rgb(60, 140, 255);                      // 道具 b：多球（藍）
const Color FIRE_ITEM_C = rgb(255, 120, 30);                  // 道具 o：火球（橘）
const Color PAD_C = rgb(60, 200, 255);                        // 球拍：青色
const Color FIRE_C = rgb(255, 90, 20);                        // 火球：橘紅色
const Color FLASH_C = rgb(255, 230, 150);                     // 過關時磚塊區閃的顏色
const Color LOST_C = rgb(255, 45, 35);                        // 掉一條命：最下面一列閃的紅色
const Color GOLD = rgb(235, 150, 25);                         // 分數：金色
// 3×5 的數字（每列 3 個位元，4＝最左那一格）
const uint8_t DIGIT[10][5] = {
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 2, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
// 過關的旋律
const int SONG[] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};
const float SONG_SEC[] = {0.12f, 0.12f, 0.12f, 0.4f};

const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
// 依板子的方向，左邊、右邊各是哪兩顆按鈕：{上面那顆, 下面那顆}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};

// ───── 狀態 ─────
const int BW = 8, BH = 4;           // 磚塊區：8 欄、最多 4 列
const int MAX_BALL = 3, MAX_ITEM = 6, MAX_CHIP = 40;   // 球、道具、碎片最多幾個
struct Ball { int x, y, vx, vy, lx, ly; bool live; };   // lx、ly＝上一格的位置（火球的尾巴畫在這裡）
struct Item { int x, y; char kind; float t; bool live; };
struct Chip { float x, y, vx, vy, life; Color c; };    // 碎片
char wall[BH][BW];                  // 現在的磚塊（字跟 LEVELS 一樣；硬磚打一下變成 #）
int rowsUsed = 3;                   // 這一關的磚塊有幾列（過關時閃這幾列）
Ball balls[MAX_BALL];
Item items[MAX_ITEM];
Chip chips[MAX_CHIP];

enum { SERVE, PLAY, LOST, CLEAR, OVER };   // 發球、打球中、掉一條命、過關、結算
int state = SERVE;
float stT = 0;                      // 這個階段過了幾秒
bool demo = true;                   // 開始畫面：電腦在玩（不出聲、不扣命）
int level = 1, lives = LIVES, score = 0, best = 0;
bool newBest = false;               // 這一局破了紀錄
int padX = 2;                       // 球拍最左邊在第幾欄
float longT = 0, fireT = 0;         // 長球拍、火球還剩幾秒
float stepAcc = 0;                  // 球走一格的計時
int padDir = 0;                     // 按著哪一邊：-1 左、1 右、0 沒按
float rep = 0;                      // 按住的時候，離下一次移動還有幾秒
bool holdLock = false;              // 剛開始一局：按著的按鈕先放開，才會移動球拍
int aiOff = 1;                      // 開始畫面：電腦用球拍的哪裡接球（0～3）
int stall = 0;                      // 球拍連續接了幾次都沒打到磚
int songStep = -1;                  // 旋律唱到第幾個音；-1＝沒在唱
bool songRest = false;
int sndPri = 0;                     // 正在響的音效有多重要（炸彈、掉命不會被小聲音蓋掉）
float lastT = 0;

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
void sfx(int hz, float sec, int pri) {                   // 音效：開始畫面不出聲；重要的聲音不會被小聲音蓋掉
  if (demo || songStep >= 0) return;
  if (buzzer.playing() && pri < sndPri) return;
  buzzer.beep(hz, sec);
  sndPri = pri;
}

int padW() { return longT > 0 ? 4 : 3; }                 // 球拍幾格寬：長球拍 4 格
char brickAt(int x, int y) { return x < 0 || y < 0 || x >= BW || y >= BH ? '.' : wall[y][x]; }
bool breakable(char k) { return k != '.' && k != 'S'; }
float stepSec() { float s = BALL_STEP - 0.015f * (level - 1); return s < FASTEST ? FASTEST : s; }   // 球幾秒走一格
Color itemColor(char k) { return k == 'g' ? LONG_C : k == 'b' ? MULTI_C : FIRE_ITEM_C; }
Color baseColor(char k, int y) { return k == 'H' ? HARD_C : k == 'S' ? STEEL_C : k == 'B' ? BOMB_C : ROW_C[y]; }
int bricksLeft() {                                       // 還有幾塊打得破的磚（鐵磚不算）
  int n = 0;
  for (int y = 0; y < BH; y++)
    for (int x = 0; x < BW; x++) if (breakable(wall[y][x])) n++;
  return n;
}

// ───── 碎片：只是畫面效果，不碰任何東西 ─────
void addChip(float x, float y, float vx, float vy, Color c) {
  if (!DEBRIS) return;
  int k = 0;                                             // 找空位；滿了就換掉最快消失的那一片
  for (int i = 0; i < MAX_CHIP; i++) {
    if (chips[i].life <= 0) { k = i; break; }
    if (chips[i].life < chips[k].life) k = i;
  }
  Color pale = rgb(c.r * 2 / 5 + 153, c.g * 2 / 5 + 153, c.b * 2 / 5 + 153);   // 磚塊的顏色混 60% 白色（很淺）
  chips[k] = {x, y, vx, vy, CHIP_SEC, dim(pale, DEBRIS_LEVEL)};                // 再調暗（很淡）
}
void shatter(int x, int y, Color c) {                    // 一塊磚破掉：原位噴 2～3 片，左右稍微飄
  int n = 2 + random(2);
  for (int i = 0; i < n; i++)
    addChip(x + random(-20, 21) / 100.0f, y + random(-20, 21) / 100.0f, random(-8, 9) / 10.0f, random(11) / 10.0f, c);
}
void moveChips(float dt) {                               // 受重力往下掉，越掉越快
  for (int i = 0; i < MAX_CHIP; i++) {
    Chip& p = chips[i];
    if (p.life <= 0) continue;
    p.life -= dt;
    p.vy += 10 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
  }
}

// ───── 磚塊 ─────
void dropItem(int x, int y, char k) {                    // 道具磚打破：掉出道具
  for (int i = 0; i < MAX_ITEM; i++)
    if (!items[i].live) { items[i] = {x, y, k, 0, true}; return; }
}
void explode(int x, int y);
void destroy(int x, int y) {                             // 一塊磚破掉（炸彈磚會爆炸）
  char k = brickAt(x, y);
  if (!breakable(k)) return;
  wall[y][x] = '.';
  score++;
  if (k == 'B') { explode(x, y); return; }
  shatter(x, y, baseColor(k, y));
  if (k == 'g' || k == 'b' || k == 'o') dropItem(x, y, k);
}
void explode(int x, int y) {                             // 炸彈：周圍 3×3 打得破的磚全部破掉，碰到別的炸彈磚連環爆
  sfx(NOTE_C5, 0.25f, 4);
  for (int i = 0; i < 8; i++) {                          // 碎片先往四周噴開，再往下掉
    float a = i * 0.785f + random(-20, 21) / 100.0f, v = 3 + random(16) / 10.0f;
    addChip(x, y, cosf(a) * v, sinf(a) * v - 1, BOMB_C);
  }
  for (int dy = -1; dy <= 1; dy++)
    for (int dx = -1; dx <= 1; dx++) destroy(x + dx, y + dy);
}
bool strike(int x, int y) {                              // 球打到磚：回傳要不要反彈
  char k = brickAt(x, y);
  if (k == 'S') { sfx(NOTE_C6, 0.02f, 1); return true; }                    // 鐵磚：打不破
  stall = 0;
  if (fireT > 0) {                                                          // 火球：直接打破、穿過去
    destroy(x, y);
    if (k != 'B') sfx(NOTE_C7, 0.03f, 2);
    return false;
  }
  if (k == 'H') { wall[y][x] = '#'; sfx(NOTE_G6, 0.03f, 2); return true; }   // 硬磚第一下：變成一般磚
  destroy(x, y);
  if (k != 'B') sfx(NOTE_C7, 0.03f, 2);
  return true;
}

// ───── 球（一格一格斜著跳）─────
void ballStep(Ball& b) {
  if (b.y >= HEIGHT - 1) { b.live = false; return; }    // 球拍沒接到、掉到最下面一列：這顆球沒了
  int vx = b.vx, vy = b.vy;
  if (b.x + vx < 0 || b.x + vx >= WIDTH) vx = -vx;      // 左右的牆
  if (b.y + vy < 0) vy = -vy;                           // 上面的牆
  bool hit = false;
  if (brickAt(b.x, b.y + vy) != '.') { hit = true; if (strike(b.x, b.y + vy)) vy = -vy; }   // 上下碰到磚
  if (brickAt(b.x + vx, b.y) != '.') { hit = true; if (strike(b.x + vx, b.y)) vx = -vx; }   // 左右碰到磚
  if ((!hit || fireT > 0) && brickAt(b.x + vx, b.y + vy) != '.' && strike(b.x + vx, b.y + vy)) { vx = -vx; vy = -vy; }   // 斜角碰到磚
  if (b.x + vx < 0 || b.x + vx >= WIDTH) vx = -vx;
  if (b.y + vy < 0) vy = -vy;
  int w = padW();
  bool straight = false;                                // 這一步直直往上（不斜走）
  if (vy > 0 && b.y + vy == HEIGHT - 1) {               // 下一格是最下面一列：球拍接球
    int nx = b.x + vx;
    bool onN = nx >= padX && nx < padX + w, onB = b.x >= padX && b.x < padX + w;
    if (onN || onB) {
      int r = (onN ? nx : b.x) - padX;
      vy = -1;
      if (r == 0) vx = -1;                              // 打到左端往左、右端往右，中間照原方向
      else if (r == w - 1) vx = 1;
      if (b.x + vx < 0 || b.x + vx >= WIDTH) vx = -vx;
      if (++stall >= STALL_HITS) { straight = true; stall = 0; }   // 接了好幾次都沒打到磚：先直直往上一格，換一條路
      sfx(NOTE_E6, 0.02f, 1);
      if (demo) aiOff = random(w + 1);                  // 開始畫面：電腦下一次換球拍的另一個地方接
    }
  }
  b.vx = vx;
  b.vy = vy;
  int nx = straight ? b.x : b.x + vx, ny = b.y + vy;
  if (nx >= 0 && nx < WIDTH && ny >= 0 && ny < HEIGHT && brickAt(nx, ny) == '.') {
    b.lx = b.x; b.ly = b.y;
    b.x = nx; b.y = ny;
  }
}
void splitBall() {                                       // 多球：在現在那顆球的位置多出 2 顆、往不同方向（同時最多 3 顆）
  int src = -1;
  for (int i = 0; i < MAX_BALL && src < 0; i++) if (balls[i].live) src = i;
  if (src < 0) return;
  Ball b = balls[src];
  const int dir[2][2] = {{-b.vx, b.vy}, {b.vx, -b.vy}};
  int n = 0;
  for (int i = 0; i < MAX_BALL && n < 2; i++)
    if (!balls[i].live) {
      balls[i] = {b.x, b.y, dir[n][0], dir[n][1], b.x, b.y, true};
      n++;
    }
}

// ───── 道具 ─────
void catchItem(char k) {                                 // 接到道具
  sfx(NOTE_A7, 0.08f, 3);
  if (k == 'g') longT = LONG_SEC;                        // 長球拍
  else if (k == 'o') fireT = FIRE_SEC;                   // 火球
  else splitBall();                                      // 多球
  if (padX > WIDTH - padW()) padX = WIDTH - padW();
}
void moveItems(float dt) {                               // 直直往下掉；到最下面一列碰到球拍就接到，沒接到就消失
  for (int i = 0; i < MAX_ITEM; i++) {
    Item& it = items[i];
    if (!it.live) continue;
    it.t += dt;
    if (it.t >= ITEM_STEP) {
      it.t -= ITEM_STEP;
      if (it.y >= HEIGHT - 1) { it.live = false; continue; }
      it.y++;
    }
    if (it.y == HEIGHT - 1 && it.x >= padX && it.x < padX + padW()) { it.live = false; catchItem(it.kind); }
  }
}

// ───── 一局 ─────
void serve() {                                           // 發球：道具效果全部取消，一顆球停在球拍中間上面
  longT = fireT = 0;
  for (int i = 0; i < MAX_BALL; i++) balls[i].live = false;
  for (int i = 0; i < MAX_ITEM; i++) items[i].live = false;
  if (padX > WIDTH - padW()) padX = WIDTH - padW();
  balls[0] = {padX + 1, HEIGHT - 2, 1, -1, padX + 1, HEIGHT - 2, true};
  aiOff = random(4);
  stall = 0;
  state = SERVE; stT = 0;
}
void loadLevel() {                                       // 擺好這一關的磚塊（五關玩完從第一關再來）
  const char* const* rows = LEVELS[(level - 1) % 5];
  rowsUsed = 1;
  for (int y = 0; y < BH; y++) {
    bool ended = false;
    for (int x = 0; x < BW; x++) {
      char k = ended ? '.' : rows[y][x];
      if (k == 0) { ended = true; k = '.'; }
      wall[y][x] = k;
      if (k != '.') rowsUsed = y + 1;
    }
  }
  serve();
}
void newGame(bool isDemo) {                              // 新的一局；isDemo＝開始畫面（電腦在玩）
  demo = isDemo;
  level = 1; lives = LIVES; score = 0; newBest = false;
  padX = (WIDTH - 3) / 2;
  padDir = 0; rep = 0;
  holdLock = !isDemo;
  songStep = -1;
  for (int i = 0; i < MAX_CHIP; i++) chips[i].life = 0;
  loadLevel();
}
void playTick() {                                        // 每顆球一起走一格
  for (int i = 0; i < MAX_BALL; i++) {
    if (!balls[i].live) continue;
    ballStep(balls[i]);
    if (bricksLeft() == 0) {                             // 打得破的磚全部破了（鐵磚不用）：過關
      state = CLEAR; stT = 0;
      for (int j = 0; j < MAX_ITEM; j++) items[j].live = false;
      if (!demo) { songStep = 0; songRest = false; }
      return;
    }
  }
  bool any = false;
  for (int i = 0; i < MAX_BALL; i++) if (balls[i].live) any = true;
  if (!any) { sfx(NOTE_C6, 0.3f, 5); state = LOST; stT = 0; }   // 球全部掉光：掉一條命
}
void movePaddle(int d, float dt) {                       // 按下馬上走一格，按住之後每 PAD_REPEAT 秒一格
  if (d != padDir) { padDir = d; rep = 0; }
  else rep -= dt;
  if (d == 0 || rep > 0) return;
  padX = constrain(padX + d, 0, WIDTH - padW());
  rep += PAD_REPEAT;
}
int aiDir() {                                            // 開始畫面：電腦把球拍移到球會掉下來的地方
  int k = -1;
  for (int i = 0; i < MAX_BALL; i++) {                   // 跟著往下掉、最低的那顆
    if (!balls[i].live) continue;
    if (k < 0 || balls[i].vy > balls[k].vy || (balls[i].vy == balls[k].vy && balls[i].y > balls[k].y)) k = i;
  }
  if (k < 0) return 0;
  int x = balls[k].x, vx = balls[k].vx;
  if (balls[k].vy > 0)                                   // 往下掉：算出掉到球拍上面那一列時在第幾欄
    for (int y = balls[k].y; y < HEIGHT - 2; y++) {
      if (x + vx < 0 || x + vx >= WIDTH) vx = -vx;
      x += vx;
    }
  if (x + vx < 0 || x + vx >= WIDTH) vx = -vx;
  // aiOff 0～3 輪流用球拍不同的地方接：往右的球用球拍左端迎上去會彈回左邊，球才不會一直走同一條路
  int want = constrain((vx > 0 ? x + 1 : x) - aiOff, 0, WIDTH - padW());
  return want > padX ? 1 : want < padX ? -1 : 0;
}
void songTick() {                                        // 旋律：上一個音響完才接下一個
  if (songStep < 0 || buzzer.playing()) return;
  if (songRest) { buzzer.beep(0, 0.03f); songRest = false; return; }
  if (songStep >= 4) { songStep = -1; return; }
  buzzer.beep(SONG[songStep], SONG_SEC[songStep]);
  songStep++;
  songRest = true;
}
void drawDigit(int d, int x0, int y0, Color c) {
  for (int r = 0; r < 5; r++)
    for (int k = 0; k < 3; k++)
      if ((DIGIT[d][r] >> (2 - k)) & 1) px(x0 + k, y0 + r, c);
}

void setup() {
  begin();
  brightness(BRIGHT);
  newGame(true);
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  stT += dt;

  bool tap = clickedBtn(1) || clickedBtn(2) || clickedBtn(3) || clickedBtn(4);       // 這一格剛按下任何一顆
  bool held = pressedBtn(1) || pressedBtn(2) || pressedBtn(3) || pressedBtn(4);
  bool goL = pressedBtn(BTN[Q][0][0]) || pressedBtn(BTN[Q][0][1]);                     // 左邊兩顆：往左
  bool goR = pressedBtn(BTN[Q][1][0]) || pressedBtn(BTN[Q][1][1]);                     // 右邊兩顆：往右

  if (demo && tap) newGame(false);                       // 開始畫面按任何一顆：開始
  else if (state == OVER) {
    if (tap && stT > 1) newGame(false);                  // 結算：按任何一顆重來（剛結算的 1 秒不算，才看得到分數）
    else if (stT > 10) newGame(true);                    // 10 秒沒人按：回到開始畫面
  }
  if (holdLock && !held) holdLock = false;

  if (state == SERVE || state == PLAY)
    movePaddle(demo ? aiDir() : holdLock ? 0 : (goR ? 1 : 0) - (goL ? 1 : 0), dt);

  if (state == SERVE) {                                  // 發球：球跟著球拍，1 秒後往左上或右上飛
    balls[0].x = balls[0].lx = padX + padW() / 2;
    if (stT >= SERVE_SEC) {
      balls[0].vx = random(2) ? 1 : -1;
      balls[0].vy = -1;
      state = PLAY; stT = 0; stepAcc = 0;
    }
  } else if (state == PLAY) {
    if (longT > 0) {                                     // 道具效果倒數
      longT -= dt;
      if (longT <= 0) longT = 0;
      if (padX > WIDTH - padW()) padX = WIDTH - padW();
    }
    if (fireT > 0) fireT -= dt;
    moveItems(dt);
    stepAcc += dt;
    float s = stepSec();
    if (stepAcc >= s) { stepAcc -= s; playTick(); }
  } else if (state == LOST) {
    if (stT >= LOST_SEC) {
      if (!demo) lives--;
      if (lives <= 0) {                                  // 命用完：結算
        newBest = score > best && best > 0;
        if (score > best) best = score;
        state = OVER; stT = 0;
      } else serve();
    }
  } else if (state == CLEAR) {
    if (stT >= CLEAR_SEC) {
      if (!demo) level++;
      loadLevel();
    }
  }
  moveChips(dt);
  songTick();

  // ───── 畫面 ─────
  clear();
  if (state == OVER) {                                   // 結算：打破幾塊磚（最多顯示 99）；破紀錄會金白交替閃
    int n = score > 99 ? 99 : score;
    Color c = newBest && ((int)(stT * 4)) % 2 ? WHITE : GOLD;
    if (n >= 10) { drawDigit(n / 10, (WIDTH - 7) / 2, 1, c); drawDigit(n % 10, (WIDTH - 7) / 2 + 4, 1, c); }
    else drawDigit(n, (WIDTH - 3) / 2, 1, c);
    show();
    return;
  }
  for (int i = 0; i < MAX_CHIP; i++)                     // 碎片：畫在最下面，被磚塊、道具、球拍、球蓋住
    if (chips[i].life > 0) px(chips[i].x, chips[i].y, dim(chips[i].c, chips[i].life / CHIP_SEC));
  for (int y = 0; y < BH; y++)                           // 磚塊
    for (int x = 0; x < BW; x++) {
      char k = wall[y][x];
      if (k == '.') continue;
      Color c = baseColor(k, y);
      if (k == 'B' && fmodf(now, 0.33f) >= 0.165f) c = BOMB_DARK;                          // 炸彈磚：每秒閃 3 次
      if ((k == 'g' || k == 'b' || k == 'o') && fmodf(now + x * 0.3f, 1.5f) < 0.15f) c = itemColor(k);   // 道具磚：每 1.5 秒閃一下道具的顏色
      px(x, y, c);
    }
  if (state == CLEAR && stT < 0.6f)                      // 過關：磚塊區閃亮一下
    for (int y = 0; y < rowsUsed; y++)
      for (int x = 0; x < WIDTH; x++)
        if (brickAt(x, y) != 'S') px(x, y, dim(FLASH_C, 1 - stT / 0.6f));
  for (int i = 0; i < MAX_ITEM; i++)                     // 道具：閃自己的顏色
    if (items[i].live) {
      Color c = itemColor(items[i].kind);
      px(items[i].x, items[i].y, ((int)(now * 8)) % 2 ? dim(c, 0.3f) : c);
    }
  Color pc = longT > 0 && longT < 2 && fmodf(longT, 0.25f) < 0.125f ? dim(PAD_C, 0.3f) : PAD_C;   // 長球拍最後 2 秒閃
  for (int i = 0; i < padW(); i++) px(padX + i, HEIGHT - 1, pc);
  if (state == LOST && ((int)(stT * 10)) % 2 == 0)      // 掉一條命：最下面一列閃紅
    for (int x = 0; x < WIDTH; x++) px(x, HEIGHT - 1, LOST_C);
  for (int i = 0; i < MAX_BALL; i++)                     // 火球的尾巴（上一格的位置）
    if (balls[i].live && fireT > 0 && (balls[i].lx != balls[i].x || balls[i].ly != balls[i].y))
      px(balls[i].lx, balls[i].ly, dim(FIRE_C, 0.35f));
  for (int i = 0; i < MAX_BALL; i++)                     // 球：白色，火球是橘紅色
    if (balls[i].live) px(balls[i].x, balls[i].y, fireT > 0 ? FIRE_C : WHITE);
  show();
}
