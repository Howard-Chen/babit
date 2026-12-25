// 炸彈傳傳樂
// @desc 多人無線遊戲：炸彈在誰的燈板上，誰就要照順序按出四格閃過的密碼，按對才能丟給下一個人；在誰那裡爆炸誰就被炸
// 這一份給 16×16 燈板，可以跟 8×8 的燈板一起玩。板子轉成 USB 朝下玩（TURN = 270）：四格是左上紅、右上黃、左下綠、右下藍，按離那一格最近的按鈕。
// 開局：待機時左右兩邊同時各按一顆＝發起邀請，這一片當主板；別的燈板看到邀請，左右各按一顆就加入。
//   主板等 JOIN_SEC 秒（主板再左右一起按一次＝馬上開始），倒數 3、2、1，炸彈出現在隨機一個人的燈板上。
// 拿到炸彈：先看四格閃一串（每格一個音），再照順序按出來。按對炸彈飛走、落到另一個人那裡；按錯從頭再看一次。
//   炸彈閃得越快越危險，每局的爆炸時間是隨機的。按對的人，炸彈一定不會在他那裡爆炸。
//   時間到了還拿著炸彈：題目照樣播完（出題的時候不會爆），播完只剩一次作答機會，要在幾秒內按完（四周的白框縮完就是時間到），按錯或來不及就爆；
//   按對了炸彈照樣傳給下一個人，下一個人也一樣有一次機會，直到有人失手。
//   沒拿炸彈的人四周是一圈引信，火花越跑越快就越危險。只有自己一片時，炸彈飛走一陣子會再飛回來。
// 網頁預覽的畫面是正的，按任何一顆按鈕就等於左右一起按。
#define PANEL 16
#define LINK "bomb"                     // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

// ───── 可以調的地方 ─────
const int TURN = 270;                   // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕跟著轉）
const float BRIGHT = 0.075f;            // 整面亮度：0.075＝接電腦、接行動電源一樣亮（都跟接電腦時一樣）；想接行動電源時更亮再調大
const float VOLUME = 0.6f;              // 蜂鳴器音量 0–1
const float JOIN_SEC = 15;              // 發起邀請後等幾秒讓大家加入
const float FUSE_MIN = 20;              // 每一局多久會爆炸：最短幾秒
const float FUSE_MAX = 40;              //                   最長幾秒
const float LAST_BASE = 0.6f;           // 時間到了還拿著炸彈：題目播完後，最後一次作答有 LAST_BASE＋每個音 LAST_PER_NOTE 秒
const float LAST_PER_NOTE = 0.45f;
const float DANGER_SEC = 5;             // 最後幾秒炸彈變紅快閃
const int ROUNDS = 5;                   // 玩幾局回到待機（0＝一直玩）
const float FLY_SEC = 0.8f;             // 按對之後，炸彈在空中飛幾秒才落到下一個人
const float AWAY_MIN = 1.0f;            // 只有自己一片：炸彈飛走後最快幾秒回來
const float AWAY_MAX = 2.5f;            //                最慢幾秒回來
const float BOOM_SEC = 3.5f;            // 爆炸後幾秒開始下一局
// 難度：每個人每一局第一次拿到炸彈是 START_NOTES 個音，之後同一個人每多拿到一次就多 MORE_NOTES 個音，沒有上限；題目越長，出題越慢一點
const int START_NOTES = 3;              // 每個人每一局第一題幾個音
const int MORE_NOTES = 1;               // 同一個人每多拿到一次，多幾個音
const float ON_FIRST = 0.3f;            // 第一題一個音亮幾秒（越小出題越快）
const float ON_SLOWER = 0.02f;          // 題目每多一個音，每個音多亮幾秒
const float ON_SLOWEST = 0.45f;         // 一個音最多亮幾秒
const float GAP_RATIO = 0.33f;          // 兩個音中間暗的時間＝一個音亮的時間 × 這個比例
// 四格的顏色和音，順序是 左上、右上、左下、右下
const Color ZONE_C[4] = {rgb(255, 30, 30), rgb(255, 180, 0), rgb(30, 220, 60), rgb(40, 90, 255)};
const int ZONE_HZ[4] = {NOTE_C7, NOTE_D7, NOTE_E7, NOTE_G7};
const float ZONE_DIM = 0.24f;           // 換你按的時候，四格的亮度

// ───── 燈板之間約好的（一起玩的燈板要用同一份程式） ─────
const int MAX_PLAYERS = 20;             // 一場最多幾片
const uint16_t NO_ID = 0xFFFF;          // 沒有人
enum { K_GAME = 1, K_JOIN = 2, K_SOLVED = 3, K_BOOMED = 4 };              // 封包的種類
enum { P_INVITE = 1, P_COUNT = 2, P_PLAY = 3, P_BOOM = 4, P_OVER = 5 };   // 邀請中、倒數、玩、爆炸了、結束
struct GameMsg {                        // 主板 → 全場，每秒 10 次
  uint8_t kind, phase, level, round, count, solo;
  uint16_t gameId, holder, passNo, loser;   // 這一場的編號、炸彈在誰那裡（NO_ID＝在空中）、第幾次傳、誰被炸
  uint16_t left, total;                 // 這個階段還剩、總共幾個 1/100 秒（玩的時候是炸彈的引信，0＝時間到了）
  uint16_t ids[MAX_PLAYERS];            // 加入的燈板（4 位數編號），第一個是主板
};
struct AskMsg {                         // 燈板 → 主板：我要加入、我解開了、我爆炸了
  uint8_t kind, pad;
  uint16_t gameId, passNo;
};
union RxBuf { uint8_t kind; GameMsg g; AskMsg a; };
struct Beep { float at; int hz; float len; };
struct C3 { float r, g, b; };           // 畫圖用的顏色，可以有小數

// ───── 程式裡用的 ─────
const int Q = ((TURN % 360 + 360) % 360) / 90;
const int ZONE_BTN[4][4] = {{1, 2, 3, 4}, {3, 1, 4, 2}, {4, 3, 2, 1}, {2, 4, 1, 3}};   // [方向][格]：左上、右上、左下、右下各按第幾顆
const float COUNT_SEC = 2.6f;           // 倒數 3、2、1 加上「開始」
const float SEND_GAP = 0.1f;            // 主板幾秒廣播一次
const float LOST_SEC = 3.0f;            // 幾秒沒收到主板就回到待機
const float ARRIVE_SEC = 0.55f;         // 炸彈掉下來的動畫幾秒
const float BOOM_ANIM = 2.2f;           // 爆炸動畫幾秒
const int MAX_NOTES = 40;               // 題目最長幾個音（程式留的空間，實際玩不到）
enum { H_NONE, H_ARRIVE, H_SHOW, H_INPUT, H_WRONG, H_DONE };   // 拿著炸彈：沒有、剛掉下來、出題、換你按、按錯、按對了

RxBuf rx;                               // 讀封包用的空位
GameMsg cur;                            // 現在的遊戲狀態：主板自己算的，或最近一次收到主板的
float curAt = -100;                     // cur 是第幾秒拿到的
bool inGame = false;                    // 加入了別人當主板的這一場
uint16_t gameHost = NO_ID, gameNo = 0;  // 這一場的主板、編號
GameMsg inv;                            // 最近一次收到的邀請
uint16_t invHost = NO_ID, invGame = 0;
float invAt = -100;
bool wantJoin = false;                  // 按了加入（或自己是主板）
float joinAt = -100, lastAsk = -100;
bool hosting = false;                   // 我是主板
GameMsg hst;                            // 主板算的遊戲狀態
float phaseEnd = 0, phaseLen = 1, fuseEnd = 0, fuseLen = 1, airEnd = -1, lastSend = -100, giveAt = 0;
uint16_t solver = NO_ID, gaveBy = NO_ID;   // 剛解開的人；現在拿著的人是誰丟給他的
uint8_t heldCount[MAX_PLAYERS];         // 這一局每個人拿過幾次炸彈（照 ids 的順序）
bool timeUpSaid = false;
int hold = H_NONE;                      // 拿著炸彈：進行到哪
float holdT0 = 0, holdPrev = -1;        // 這一段從第幾秒開始；上一格這一段進行到第幾秒
uint16_t holdPass = 0;                  // 拿到的是第幾次傳
int seqZ[MAX_NOTES], seqN = 0, inputPos = 0;
float noteOn = 0.3f, noteGap = 0.1f;    // 這一題一個音亮幾秒、中間暗幾秒
int litZ = -1;
float litUntil = 0;
float deadline = -1;                    // 最後一次作答要在第幾秒前按完（-1＝還不是最後一次）
uint16_t solvedPass = 0;                // 最近一次解開的是第幾次傳：解開了，炸彈就一定不會在我這裡爆炸
bool solvedWait = false, boomedWait = false;   // 解開了／爆炸了，還沒確定主板知道
float lastSolvedSend = -100, lastBoomedSend = -100;
int boomRound = -1;
float boomAt = -100;
bool boomMine = false;
bool bothPrev = false;
int lastDigit = -1;
Beep beepQ[10];
int beepN = 0;
bool sliding = false, noise = false;
float slideAt = 0, noiseEnd = 0;

float rnd() { return random(10000) / 10000.0f; }
int notesFor(int level) { return min(MAX_NOTES, START_NOTES + (max(1, level) - 1) * MORE_NOTES); }   // 這一局第 level 次拿到炸彈，題目幾個音
float onFor(int n) { return min(ON_SLOWEST, ON_FIRST + (n - START_NOTES) * ON_SLOWER); }            // n 個音的題目，一個音亮幾秒
float lastChanceSec(int n) { return LAST_BASE + LAST_PER_NOTE * n; }                                   // 最後一次作答有幾秒
float holdLimit(int level) {            // 主板等拿著炸彈的那一片多久沒回應才當它爆炸：按錯重播、掉下來、出題、最後一次作答都算進去，再多 5 秒
  int n = notesFor(level);
  return 0.8f + ARRIVE_SEC + n * onFor(n) * (1 + GAP_RATIO) + 0.1f + lastChanceSec(n) + 5;
}
uint16_t myId() { return (uint16_t)link.id(); }
float h01(int a, int b) {               // 固定的亂數（同樣的 a、b 每次一樣）
  uint32_t h = (uint32_t)a * 374761393u + (uint32_t)b * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return (h & 0xFFFF) / 65536.0f;
}
bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
bool pressedBtn(int b) { return b == 1 ? button1.pressed() : b == 2 ? button2.pressed() : b == 3 ? button3.pressed() : button4.pressed(); }
bool listed(const GameMsg& g, uint16_t id) {
  for (int i = 0; i < g.count && i < MAX_PLAYERS; i++) if (g.ids[i] == id) return true;
  return false;
}

// ───── 畫面：共用的畫圖工具 ─────
float fb[HEIGHT][WIDTH][3];                // 這一格的畫面（先混在這裡，最後一次送出去）
const float MID = 7.5f;                    // 畫面正中間
const C3 C_WHITE = {230, 230, 230}, C_RED = {255, 0, 0};
// 大的數字 7×9（筆畫兩格粗），一列一個位元組，最左邊那一格是最高位
const uint8_t BIG[10][9] = {
  {0x3E, 0x63, 0x63, 0x63, 0x63, 0x63, 0x63, 0x63, 0x3E}, {0x0C, 0x1C, 0x3C, 0x0C, 0x0C, 0x0C, 0x0C, 0x0C, 0x3F}, {0x3E, 0x63, 0x03, 0x06, 0x0C, 0x18, 0x30, 0x60, 0x7F},
  {0x3E, 0x63, 0x03, 0x03, 0x1E, 0x03, 0x03, 0x63, 0x3E}, {0x06, 0x0E, 0x1E, 0x36, 0x66, 0x7F, 0x06, 0x06, 0x06}, {0x7F, 0x60, 0x60, 0x7E, 0x03, 0x03, 0x03, 0x63, 0x3E},
  {0x1E, 0x30, 0x60, 0x7E, 0x63, 0x63, 0x63, 0x63, 0x3E}, {0x7F, 0x03, 0x03, 0x06, 0x06, 0x0C, 0x0C, 0x18, 0x18}, {0x3E, 0x63, 0x63, 0x63, 0x3E, 0x63, 0x63, 0x63, 0x3E},
  {0x3E, 0x63, 0x63, 0x63, 0x3F, 0x03, 0x03, 0x06, 0x3C},
};
// 小的數字 5×7（兩位數用）
const uint8_t SMALL[10][7] = {
  {0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E}, {0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E}, {0x0E, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1F}, {0x0E, 0x11, 0x01, 0x06, 0x01, 0x11, 0x0E},
  {0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02}, {0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E}, {0x0E, 0x10, 0x10, 0x1E, 0x11, 0x11, 0x0E}, {0x1F, 0x01, 0x02, 0x02, 0x04, 0x04, 0x04},
  {0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E}, {0x0E, 0x11, 0x11, 0x0F, 0x01, 0x01, 0x0E},
};

int toByte(float v) { return v < 0 ? 0 : (v > 255 ? 255 : (int)(v + 0.5f)); }
float clamp01(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
float frac(float v) { return v - floorf(v); }
C3 mixC(C3 a, C3 b, float k) { k = clamp01(k); return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k}; }
C3 dimC(C3 c, float k) { return {c.r * k, c.g * k, c.b * k}; }
void px(int x, int y, Color c) {           // 照 TURN 轉正再點亮
#ifdef __EMSCRIPTEN__
  const int q = 0;                         // 網頁預覽一律畫正的
#else
  const int q = ((TURN % 360 + 360) % 360) / 90;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
void clearFb() { for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) fb[y][x][0] = fb[y][x][1] = fb[y][x][2] = 0; }
void sendFb() { for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) px(x, y, rgb(toByte(fb[y][x][0]), toByte(fb[y][x][1]), toByte(fb[y][x][2]))); }
void put(float fx, float fy, C3 c, float k = 1) {   // 把一格往顏色 c 混過去 k（0–1），畫面外的不理它
  int x = (int)floorf(fx + 0.5f), y = (int)floorf(fy + 0.5f);
  if (k <= 0 || x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
  if (k > 1) k = 1;
  float *p = fb[y][x];
  p[0] += (c.r - p[0]) * k;
  p[1] += (c.g - p[1]) * k;
  p[2] += (c.b - p[2]) * k;
}
void fillAll(C3 c, float k = 1) { for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) put(x, y, c, k); }
int edgeOf(int x, int y) { return min(min(x, y), min(WIDTH - 1 - x, HEIGHT - 1 - y)); }   // 離邊邊幾格（最外圈是 0）
int ringLen(int r) { return 4 * (WIDTH - 1 - 2 * r); }   // 第 r 圈有幾格
void ringAt(int r, int i, int *x, int *y) {   // 第 r 圈的第 i 格：從左上角開始順時針
  int e = WIDTH - 1 - 2 * r, s = i / e, k = i % e;
  *x = r + (s == 0 ? k : s == 1 ? e : s == 2 ? e - k : 0);
  *y = r + (s == 0 ? 0 : s == 1 ? k : s == 2 ? e : e - k);
}
void bigDigit(int d, float x0, int y0, C3 c, float k = 1) { for (int r = 0; r < 9; r++) for (int q = 0; q < 7; q++) if (BIG[d][r] >> (6 - q) & 1) put(x0 + q, y0 + r, c, k); }
void smallDigit(int d, float x0, int y0, C3 c, float k = 1) { for (int r = 0; r < 7; r++) for (int q = 0; q < 5; q++) if (SMALL[d][r] >> (4 - q) & 1) put(x0 + q, y0 + r, c, k); }
void number(int n, C3 c, float k = 1, int y = 3, bool small = false) {   // 置中的數字 0–99
  int w = small ? 5 : 7, two = n > 9, x0 = (WIDTH - (two ? 2 * w + 1 : w)) / 2;
  if (two) { if (small) smallDigit(n / 10 % 10, x0, y, c, k); else bigDigit(n / 10 % 10, x0, y, c, k); x0 += w + 1; }
  if (small) smallDigit(n % 10, x0, y, c, k); else bigDigit(n % 10, x0, y, c, k);
}
void bigX(C3 c, float k = 1) {             // 大叉叉
  for (int y = 2; y < 14; y++) for (int x = 2; x < 14; x++) if (abs(x - y) < 2 || abs(x + y - 15) < 2) put(x, y, c, k);
}
void boom(float e, float cx, float cy, int seed) {   // 爆炸後第 e 秒，約 2.2 秒：閃白 → 火球＋衝擊波 → 火星噴開落下 → 冒煙
  if (e < 0 || e > 2.3f) return;
  if (e < 0.09f) { fillAll({255, 255, 255}); return; }
  float g = 1 - clamp01((e - 0.05f) / 0.5f), R = 13 * (1 - g * g), cool = clamp01((e - 0.4f) / 0.6f), smoke = clamp01((2.2f - e) / 1.2f);
  int k = (int)(e / 0.06f);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      float d = hypotf(x - cx, y - cy);
      if (cool < 1) {
        float rr = R * (0.82f + 0.18f * sinf(atan2f(y - cy, x - cx) * 5 + seed * 2 + e * 6));
        if (d < rr) {
          float q = d / fmaxf(rr, 0.1f) + cool * 0.9f + (h01(x + y * 16, k) - 0.5f) * (0.25f + cool * 0.8f);
          if (q < 1.05f) put(x, y, q < 0.35f ? C3{255, 235, 150} : q < 0.6f ? C3{255, 150, 0} : q < 0.85f ? C3{255, 50, 0} : C3{130, 5, 0});
        }
      }
      float sh = fabsf(d - e * 24);
      if (e < 0.6f && sh < 1) put(x, y, {255, 230, 170}, (1 - sh) * (1 - e / 0.6f));
      if (e > 0.9f && h01(x / 2 * 13 + (int)((y + e * 7) / 2), seed) < 0.3f * smoke) put(x, y, {42, 42, 42});
    }
  for (int i = 0; i < 26; i++) {           // 火星
    float a = h01(i, seed) * 6.283f, v = 7 + 15 * h01(i, seed + 5), life = 0.7f + 0.9f * h01(i, seed + 9), u = e - 0.08f;
    if (u > life) continue;
    float s = v * u * (1 - u * 0.25f);
    put(cx + cosf(a) * s, cy + sinf(a) * s + 7 * u * u, u < life * 0.35f ? C3{255, 220, 90} : u < life * 0.7f ? C3{255, 90, 0} : C3{150, 10, 0});
  }
}

// ───── 畫面：炸彈傳傳樂的圖案（t：開機後第幾秒，e：這一段過了幾秒） ─────
C3 toC3(Color c) { return {(float)c.r, (float)c.g, (float)c.b}; }
int zoneOf(int x, int y) { return (y > 7 ? 2 : 0) + (x > 7 ? 1 : 0); }   // 這一格在哪個角：0 左上、1 右上、2 左下、3 右下
void zones(int z, float k) {            // 四個角的色塊，中間留一個圓給炸彈；z＝-1 是四個角一起亮
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      int q = zoneOf(x, y), ex = min(x, WIDTH - 1 - x), ey = min(y, HEIGHT - 1 - y);
      if (z >= 0 && q != z) continue;
      if (ex == 7 || ey == 7 || (ex == 0 && ey == 0) || hypotf(x - MID, y - MID) < 5.7f) continue;
      put(x, y, toC3(ZONE_C[q]), k * (ex == 0 || ey == 0 ? 0.65f : 1));
    }
}
void drawBomb(float t, int stage, float r, int dx = 0, int dy = 0) {   // 圓圓的炸彈，半徑 r。stage：0 還很久、1 過一半（橘色慢慢閃）、2 快爆了（紅色快閃）
  float cx = MID + dx, cy = MID + 1 + dy, top = cy - r;
  C3 body = {45, 55, 100};
  if (stage == 1) body = dimC({255, 85, 0}, frac(t) < 0.5f ? 1 : 0.35f);
  if (stage == 2) body = dimC(C_RED, frac(t * 4) < 0.5f ? 1 : 0.15f);
  C3 lightC = mixC(body, C_WHITE, stage ? 0.12f : 0.22f), darkC = dimC(body, 0.45f);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      float d = hypotf(x - cx, y - cy), l = ((cx - x) + (cy - y)) / r;   // l：越靠左上越亮
      if (d > r) continue;
      put(x, y, l > 0.95f && d < r - 0.9f ? C3{255, 255, 255} : l > 0.35f ? lightC : l < -0.75f ? darkC : body);
    }
  for (int i = 0; i < 4; i++) put(cx - 1.5f + i, top + 0.2f, {120, 125, 150});   // 蓋子
  put(cx + 1.5f, top - 0.8f, {150, 70, 10});                                     // 引信
  put(cx + 2.5f, top - 1.6f, {150, 70, 10});
  put(cx + 3.5f, top - 1.6f, {150, 70, 10});
  const int SX[5] = {1, 0, 0, 1, -1}, SY[5] = {0, -1, 1, -1, -1};
  int k = (int)(t * (stage == 2 ? 24 : 13));                                     // 引信頭的火花
  put(cx + 4.5f, top - 1, {255, 230, 120});
  for (int i = 0; i < 5; i++)
    if (h01(k, i) < 0.45f) put(cx + 4.5f + SX[i], top - 1 + SY[i], h01(k, i + 9) < 0.5f ? C3{255, 150, 0} : C3{255, 40, 0});
}
void drawStandby(float t, bool invited) {   // 待機：兩邊白點對著按鈕閃；收到邀請：橘色一圈一圈往外擴，兩邊快閃
  if (invited)
    for (int y = 0; y < HEIGHT; y++)
      for (int x = 0; x < WIDTH; x++) {
        float w = frac(hypotf(x - MID, y - MID) / 7 - t * 1.2f);
        if (w > 0.72f) put(x, y, {255, 120, 0}, (w - 0.72f) * 2.6f);
      }
  drawBomb(t, 0, 4.6f, 0, sinf(t * 2.4f) > 0 ? 0 : -1);
  C3 c = invited ? (frac(t * 3) < 0.5f ? C3{255, 150, 0} : C3{40, 22, 0}) : (frac(t) < 0.5f ? C_WHITE : C3{40, 40, 40});
  for (int y = 6; y < 10; y++) { put(0, y, c); put(15, y, c); }
  for (int y = 7; y < 9; y++) { put(1, y, c); put(14, y, c); }
}
void drawCount(float e, int digit) {    // 倒數：橘色的圈往中間縮，中間是 3、2、1；0＝四個角一起亮
  float r = 11 * (1 - frac(e / 0.7f));
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) if (fabsf(hypotf(x - MID, y - MID) - r) < 0.9f) put(x, y, {255, 90, 0}, 0.8f);
  if (digit > 0) number(digit, C_WHITE);
  else zones(-1, 1);
}
void drawFuse(float t, float speed) {   // 炸彈不在我這裡：四周一圈引信，火花一秒跑 speed 圈（0＝沒有火花）
  int n = ringLen(0);
  float h = frac(t * speed) * n;
  for (int i = 0; i < n; i++) {
    int x, y;
    ringAt(0, i, &x, &y);
    put(x, y, i % 3 ? C3{70, 32, 5} : C3{130, 62, 12});
    float d = h - i < 0 ? h - i + n : h - i;   // 在火花後面幾格
    if (speed > 0 && d < 6) put(x, y, d < 1 ? C3{255, 235, 160} : d < 3 ? C3{255, 130, 0} : C3{200, 25, 0}, 1 - d / 8);
  }
}
void drawArrive(float t, float e, int stage) {   // 炸彈掉進來，落地彈一下、震一圈
  const float LAND = 0.24f;             // 第幾秒落地
  float u = e - LAND, dy;
  if (u < 0) dy = -14 * (1 - (e / LAND) * (e / LAND));
  else dy = -2.5f * fmaxf(0, sinf(u * 11)) * expf(-5 * u);
  if (u > 0)
    for (int y = 0; y < HEIGHT; y++)
      for (int x = 0; x < WIDTH; x++) if (fabsf(hypotf(x - MID, (y - 13) * 2) - u * 45) < 1.6f) put(x, y, C_WHITE, clamp01(1 - u * 3));
  drawBomb(t, stage, 4.6f, 0, (int)floorf(dy + 0.5f));
}
void drawSolved(float t, float e, int stage) {   // 按對了：四角轉一圈，炸彈往上飛走
  if (e < 0.4f) {
    const int ROT[4] = {0, 1, 3, 2};
    zones(ROT[(int)(e / 0.05f) % 4], 1);
    drawBomb(t, stage, 3.6f);
    return;
  }
  float p = clamp01((e - 0.4f) / 0.35f), dy = -17 * p * p;
  drawBomb(t, stage, 4.2f, 0, (int)floorf(dy + 0.5f));
  for (int i = 0; i < 14; i++) {        // 後面拖著火花
    float y = 12 + dy + i;
    if (y > 6) put(MID + (h01(i, (int)(e * 30)) - 0.5f) * 5, y, i < 4 ? C3{255, 160, 0} : C3{160, 25, 0}, 1 - i / 14.0f);
  }
}
void drawLast(float left) {             // 最後一次作答：四周的白框越來越短，left＝還剩多少（0–1）
  int n = ringLen(0);
  for (int i = 0; i < n; i++) {
    int x, y;
    ringAt(0, i, &x, &y);
    put(x, y, i < left * n ? C3{255, 255, 255} : C3{60, 0, 0});
  }
}

// ───── 聲音 ─────
void queueBeep(float at, int hz, float len) { if (beepN < 10) { beepQ[beepN].at = at; beepQ[beepN].hz = hz; beepQ[beepN].len = len; beepN++; } }
void runSounds(float now) {
  for (int i = 0; i < beepN;) {
    if (now >= beepQ[i].at) { buzzer.beep(beepQ[i].hz, beepQ[i].len); beepQ[i] = beepQ[--beepN]; }
    else i++;
  }
  if (sliding) {                        // 按錯：往下滑的「嗶—」
    float p = (now - slideAt) / 0.4f;
    if (p >= 1) { sliding = false; buzzer.off(); }
    else buzzer.tone((int)(1400 - 600 * p));
  }
  if (noise) {                          // 爆炸：亂響一陣
    if (now >= noiseEnd) { noise = false; buzzer.off(); }
    else buzzer.tone(150 + (int)random(1150));
  }
}

// ───── 回到待機 ─────
void resetToStandby() {
  inGame = false; hosting = false; wantJoin = false;
  invHost = NO_ID; gameHost = NO_ID;
  hold = H_NONE; solvedWait = false; boomedWait = false; litZ = -1; deadline = -1;
  beepN = 0; sliding = false; noise = false;
  cur = GameMsg(); curAt = -100;
  boomRound = -1; boomAt = -100; boomMine = false; lastDigit = -1;
}

// ───── 主板：管這一場的進度，每秒廣播 10 次 ─────
void hostStart(float now) {
  hosting = true; wantJoin = true; joinAt = now;
  hst = GameMsg();
  hst.kind = K_GAME; hst.phase = P_INVITE; hst.level = 1;
  hst.gameId = 1 + (uint16_t)random(65000);
  hst.holder = NO_ID; hst.loser = NO_ID;
  hst.count = 1; hst.ids[0] = myId();
  for (int i = 1; i < MAX_PLAYERS; i++) hst.ids[i] = NO_ID;
  phaseLen = JOIN_SEC; phaseEnd = now + JOIN_SEC; lastSend = -100;
  hold = H_NONE; holdPass = 0; solvedPass = 0; boomRound = -1; boomAt = -100; boomMine = false; lastDigit = -1;
  queueBeep(now, NOTE_E7, 0.07f); queueBeep(now + 0.09f, NOTE_G7, 0.1f);
  Serial.printf("[炸彈] 發起邀請，我是主板 %04d，等 %.0f 秒\n", myId(), JOIN_SEC);
}
void hostGive(uint16_t id, float now) {  // 炸彈給 id：level＝他這一局第幾次拿到（題目長度照這個算）
  hst.holder = id; hst.passNo++; giveAt = now;
  for (int i = 0; i < hst.count && i < MAX_PLAYERS; i++)
    if (hst.ids[i] == id) { if (heldCount[i] < 250) heldCount[i]++; hst.level = heldCount[i]; break; }
  Serial.printf("[炸彈] 炸彈到 %04d（第 %d 局，他這一局第 %d 次拿到）\n", id, hst.round, hst.level);
}
void hostBoom(uint16_t loser, float now) {
  hst.loser = loser; hst.holder = NO_ID; airEnd = -1;
  hst.phase = P_BOOM; phaseLen = BOOM_SEC; phaseEnd = now + BOOM_SEC;
  if (loser == NO_ID) Serial.println("[炸彈] 爆炸了：炸到別人");
  else Serial.printf("[炸彈] 爆炸了：%04d 被炸\n", loser);
}
uint16_t hostPickNext() {               // 下一個拿炸彈的人：不是剛解開的人，三個人以上也不是丟給他的人
  uint16_t cand[MAX_PLAYERS];
  int n = 0;
  for (int pass = 0; pass < 2 && n == 0; pass++)
    for (int i = 0; i < hst.count; i++) {
      uint16_t id = hst.ids[i];
      if (id == solver) continue;
      if (pass == 0 && hst.count >= 3 && id == gaveBy) continue;
      cand[n++] = id;
    }
  if (n == 0) return hst.ids[0];
  return cand[random(n)];
}
void hostNewRound(float now) {
  hst.round++; hst.phase = P_PLAY; hst.level = 1; hst.loser = NO_ID;
  for (int i = 0; i < MAX_PLAYERS; i++) heldCount[i] = 0;   // 新的一局：每個人都從 START_NOTES 個音開始
  fuseLen = FUSE_MIN + (FUSE_MAX - FUSE_MIN) * rnd(); fuseEnd = now + fuseLen;
  solver = NO_ID; gaveBy = NO_ID; airEnd = -1; timeUpSaid = false;
  Serial.printf("[炸彈] 第 %d 局開始，%.0f 秒後爆炸\n", hst.round, fuseLen);
  hostGive(hst.ids[random(hst.count)], now);
}
void hostSolved(uint16_t from, float now) {
  if (hst.phase != P_PLAY || hst.holder != from) return;
  solver = from;
  hst.holder = NO_ID;                   // 炸彈在空中
  airEnd = now + (hst.solo ? AWAY_MIN + (AWAY_MAX - AWAY_MIN) * rnd() : FLY_SEC);
}
void hostUpdate(float now) {
  if (!hosting) return;
  if (hst.phase == P_INVITE && now >= phaseEnd) {
    hst.phase = P_COUNT; hst.solo = hst.count <= 1;
    phaseLen = COUNT_SEC; phaseEnd = now + COUNT_SEC;
    Serial.printf("[炸彈] %d 人加入，倒數開始\n", hst.count);
  } else if (hst.phase == P_COUNT && now >= phaseEnd) {
    hostNewRound(now);
  } else if (hst.phase == P_PLAY) {
    if (hst.holder == NO_ID && airEnd > 0 && now >= airEnd) {
      airEnd = -1;
      uint16_t next = hst.solo ? hst.ids[0] : hostPickNext();
      gaveBy = solver;
      hostGive(next, now);
    }
    if (now >= fuseEnd) {               // 時間到：爆不爆由拿著炸彈的那一片決定（給它最後一次作答）
      if (!timeUpSaid) { timeUpSaid = true; Serial.println("[炸彈] 時間到：拿著炸彈的人只剩最後一次機會"); }
      if (hst.solo && hst.holder == NO_ID) hostBoom(NO_ID, now);                                   // 只有自己一片：炸彈在別人那裡爆炸
      else if (hst.holder != NO_ID && now - fmaxf(fuseEnd, giveAt) > holdLimit(hst.level)) hostBoom(hst.holder, now);   // 那一片一直沒回應（可能關機了）
    }
  } else if (hst.phase == P_BOOM && now >= phaseEnd) {
    if (ROUNDS > 0 && hst.round >= ROUNDS) { hst.phase = P_OVER; phaseLen = 1.5f; phaseEnd = now + 1.5f; Serial.println("[炸彈] 玩完了"); }
    else hostNewRound(now);
  } else if (hst.phase == P_OVER && now >= phaseEnd) {
    resetToStandby();
    return;
  }
  float left = (hst.phase == P_PLAY ? fuseEnd : phaseEnd) - now, total = hst.phase == P_PLAY ? fuseLen : phaseLen;
  hst.left = (uint16_t)constrain(left * 100, 0, 65000);
  hst.total = (uint16_t)constrain(total * 100, 1, 65000);
  cur = hst; curAt = now;
}

// ───── 收封包 ─────
void onGame(const GameMsg& g, uint16_t from, float at) {
  if (inGame) {                         // 已經在一場裡：只聽這一場的主板
    if (from == gameHost && g.gameId == gameNo) { cur = g; curAt = at; }
    return;
  }
  if (g.phase == P_INVITE) {
    if (hosting) {                      // 兩片同時發起：編號小的當主板，另一片改加入它（已經開打的主板不理別人的邀請）
      if (hst.phase != P_INVITE) return;
      if (from < myId()) { hosting = false; wantJoin = true; Serial.printf("[炸彈] %04d 也發起了，改加入它\n", from); }
      else return;
    }
    if (invHost == NO_ID || at - invAt > 1.0f || from <= invHost) { invHost = from; invGame = g.gameId; invAt = at; inv = g; }
    return;
  }
  if ((g.phase == P_COUNT || g.phase == P_PLAY || g.phase == P_BOOM) && !hosting && wantJoin &&
      from == invHost && g.gameId == invGame && listed(g, myId())) {
    inGame = true; gameHost = from; gameNo = g.gameId; cur = g; curAt = at;
    hold = H_NONE; holdPass = 0; solvedPass = 0; boomRound = -1; boomAt = -100; boomMine = false; lastDigit = -1;
    Serial.printf("[炸彈] 加入 %04d 的這一場，%d 人\n", from, g.count);
  }
}
void onAsk(const AskMsg& a, uint16_t from, float now) {
  if (!hosting || a.gameId != hst.gameId) return;
  if (a.kind == K_JOIN && hst.phase == P_INVITE && !listed(hst, from) && hst.count < MAX_PLAYERS) {
    hst.ids[hst.count++] = from;
    Serial.printf("[炸彈] %04d 加入，現在 %d 人\n", from, hst.count);
  }
  if (a.kind == K_SOLVED && a.passNo == hst.passNo) hostSolved(from, now);
  if (a.kind == K_BOOMED && a.passNo == hst.passNo && hst.phase == P_PLAY && hst.holder == from) hostBoom(from, now);
}
void receive(float now) {
  int len;
  while ((len = link.read(&rx, sizeof(rx))) > 0) {
    uint16_t from = (uint16_t)link.from();
    if (rx.kind == K_GAME && len >= (int)sizeof(GameMsg)) onGame(rx.g, from, link.at());
    else if (rx.kind >= K_JOIN && rx.kind <= K_BOOMED && len >= (int)sizeof(AskMsg)) onAsk(rx.a, from, now);
  }
}

// ───── 送封包（一格最多送一包） ─────
void sendStuff(float now) {
  if (hosting) {
    if (now - lastSend >= SEND_GAP) { lastSend = now; link.send(&hst, sizeof(hst)); }
    return;
  }
  if (solvedWait) {                     // 解開了：一直告訴主板，直到主板把炸彈拿走
    if (!inGame || cur.phase != P_PLAY || cur.holder != myId() || cur.passNo != holdPass) solvedWait = false;
    else if (now - lastSolvedSend >= 0.15f) {
      lastSolvedSend = now;
      AskMsg a = {K_SOLVED, 0, gameNo, holdPass};
      link.send(&a, sizeof(a));
    }
    return;
  }
  if (boomedWait) {                     // 我這裡爆炸了：一直告訴主板，直到主板宣布
    if (!inGame || cur.phase != P_PLAY || cur.passNo != holdPass) boomedWait = false;
    else if (now - lastBoomedSend >= 0.15f) {
      lastBoomedSend = now;
      AskMsg a = {K_BOOMED, 0, gameNo, holdPass};
      link.send(&a, sizeof(a));
    }
    return;
  }
  if (wantJoin && !inGame && invHost != NO_ID && now - invAt < 1.0f && !listed(inv, myId()) && now - lastAsk >= 0.2f) {
    lastAsk = now;
    AskMsg a = {K_JOIN, 0, invGame, 0};
    link.send(&a, sizeof(a));
  }
}

// ───── 左右一起按：發起、加入、馬上開始 ─────
void gestureUpdate(float now) {
  bool leftHeld = pressedBtn(ZONE_BTN[Q][0]) || pressedBtn(ZONE_BTN[Q][2]);
  bool rightHeld = pressedBtn(ZONE_BTN[Q][1]) || pressedBtn(ZONE_BTN[Q][3]);
  bool both = leftHeld && rightHeld, fire = both && !bothPrev;
#ifdef __EMSCRIPTEN__
  for (int b = 1; b <= 4; b++) if (clickedBtn(b)) fire = true;   // 網頁預覽：按任何一顆就算
#endif
  bothPrev = both;
  if (!fire) return;
  if (hosting && hst.phase == P_INVITE) { phaseEnd = now; Serial.println("[炸彈] 主板再按一次：馬上開始"); return; }
  if (hosting || inGame) return;
  if (invHost != NO_ID && now - invAt < 1.0f) {
    if (!wantJoin) {
      wantJoin = true; joinAt = now;
      queueBeep(now, NOTE_E7, 0.07f); queueBeep(now + 0.09f, NOTE_G7, 0.1f);
      Serial.printf("[炸彈] 加入 %04d 的邀請\n", invHost);
    }
    return;
  }
  hostStart(now);
}

// ───── 拿著炸彈 ─────
float fuseLeft(float now) { return cur.left / 100.0f - (now - curAt); }
bool timeUp(float now) { return cur.phase == P_PLAY && fuseLeft(now) <= 0; }
int bombStage(float now) {
  float left = fuseLeft(now);
  if (left < DANGER_SEC) return 2;
  if (left < cur.total / 100.0f * 0.5f) return 1;
  return 0;
}
void setHold(int h, float now) { hold = h; holdT0 = now; holdPrev = -1; }
void startHold(float now) {
  holdPass = cur.passNo; solvedWait = false; boomedWait = false; litZ = -1; deadline = -1;
  int level = max(1, (int)cur.level);
  seqN = notesFor(level);
  noteOn = onFor(seqN);
  noteGap = noteOn * GAP_RATIO;
  for (int i = 0; i < seqN; i++) {      // 同一格不會連續出現三次
    int z;
    do { z = (int)random(4); } while (i >= 2 && z == seqZ[i - 1] && z == seqZ[i - 2]);
    seqZ[i] = z;
  }
  setHold(H_ARRIVE, now);
  Serial.printf("[炸彈] 拿到炸彈，這一局第 %d 次，%d 個音，題目 ", level, seqN);
  for (int i = 0; i < seqN; i++) Serial.print(seqZ[i]);
  Serial.println();
}
void startLastChance(float now) {       // 時間到了：只剩這一次作答
  float w = lastChanceSec(seqN);
  deadline = now + w;
  Serial.printf("[炸彈] 最後一次作答：%.2f 秒\n", w);
}
void boomHere(float now) {              // 炸彈在我這裡爆炸
  Serial.println("[炸彈] 轟！我被炸了");
  boomRound = cur.round; boomAt = now; boomMine = true;
  hold = H_NONE; solvedWait = false; deadline = -1; litZ = -1;
  beepN = 0; sliding = false; noise = true; noiseEnd = now + 0.6f;
  if (hosting) { if (hst.phase == P_PLAY && hst.holder == myId()) hostBoom(myId(), now); }
  else { boomedWait = true; lastBoomedSend = -100; }
}
void solved(float now) {
  solvedPass = holdPass; deadline = -1;
  queueBeep(now, NOTE_C7, 0.07f); queueBeep(now + 0.08f, NOTE_E7, 0.07f);
  queueBeep(now + 0.16f, NOTE_G7, 0.07f); queueBeep(now + 0.24f, NOTE_C8, 0.15f);
  Serial.println("[炸彈] 解開了");
  if (hosting) hostSolved(myId(), now);
  else { solvedWait = true; lastSolvedSend = -100; }
}
void pressZone(int z, float now) {
  if (z == seqZ[inputPos]) {
    litZ = z; litUntil = now + 0.18f;
    buzzer.beep(ZONE_HZ[z], 0.15f);
    inputPos++;
    if (inputPos >= seqN) { setHold(H_DONE, now); solved(now); }
  } else {
    Serial.println("[炸彈] 按錯");
    if (deadline >= 0) { boomHere(now); return; }   // 最後一次作答按錯：爆炸
    litZ = -1;
    setHold(H_WRONG, now);
    sliding = true; slideAt = now;
  }
}
void holdUpdate(float now) {
  float e = now - holdT0, ep = holdPrev;
  if (hold == H_ARRIVE) {
    if (e >= ARRIVE_SEC) { setHold(H_SHOW, now); return; }   // 不出聲：免得以為是題目的音
  } else if (hold == H_SHOW) {          // 出題的時候不會爆炸
    float step = noteOn + noteGap;
    int i = (int)(e / step), ip = ep < 0 ? -1 : (int)(ep / step);
    if (i < seqN && i != ip) buzzer.beep(ZONE_HZ[seqZ[i]], noteOn * 0.9f);
    if (e >= seqN * step + 0.1f) {
      setHold(H_INPUT, now); inputPos = 0;
      Serial.println("[炸彈] 換你按");
      if (timeUp(now)) startLastChance(now);
      return;
    }
  } else if (hold == H_INPUT) {
    if (deadline < 0 && timeUp(now)) startLastChance(now);
    for (int z = 0; z < 4; z++)
      if (clickedBtn(ZONE_BTN[Q][z])) { pressZone(z, now); if (hold != H_INPUT) return; }
    if (deadline >= 0 && now >= deadline) { boomHere(now); return; }   // 來不及
  } else if (hold == H_WRONG) {
    if (e >= 0.8f) { setHold(H_SHOW, now); return; }
  } else if (hold == H_DONE) {
    if (e >= 0.7f) { hold = H_NONE; return; }
  }
  holdPrev = e;
}
void playerUpdate(float now) {
  if (inGame && (now - curAt > LOST_SEC || cur.phase == P_OVER)) {
    Serial.println(cur.phase == P_OVER ? "[炸彈] 這一場結束，回到待機" : "[炸彈] 收不到主板，回到待機");
    resetToStandby();
    return;
  }
  if (!hosting && !inGame) {
    if (wantJoin && now - invAt > 1.5f) wantJoin = false;   // 邀請不見了
    return;
  }
  uint16_t me = myId();
  if (cur.phase == P_COUNT) {
    float e = COUNT_SEC - (cur.left / 100.0f - (now - curAt));
    int d = e < 0.7f ? 3 : (e < 1.4f ? 2 : (e < 2.1f ? 1 : 0));
    if (d != lastDigit) { lastDigit = d; buzzer.beep(d > 0 ? NOTE_G6 : NOTE_G7, d > 0 ? 0.12f : 0.3f); }
  }
  if (cur.phase == P_PLAY) {
    if (cur.holder == me && cur.passNo != holdPass && cur.round != boomRound) startHold(now);
    if (hold >= H_ARRIVE && hold <= H_WRONG && cur.holder != me) { hold = H_NONE; beepN = 0; sliding = false; deadline = -1; }
  }
  if (cur.phase == P_BOOM && cur.round != boomRound) {   // 主板宣布爆炸（自己爆炸的那一片早就在演了）
    boomRound = cur.round; boomAt = now;
    boomMine = cur.loser == me && solvedPass != cur.passNo;   // 解開了的人一定不會被炸
    hold = H_NONE; solvedWait = false; deadline = -1; beepN = 0; sliding = false;
    if (boomMine) { noise = true; noiseEnd = now + 0.6f; }
    Serial.println(boomMine ? "[炸彈] 轟！我被炸了" : "[炸彈] 有人被炸了");
  }
  if (hold != H_NONE) holdUpdate(now);
}

// ───── 畫這一格 ─────
void drawJoined(float now, const GameMsg& g, float gAt) {   // 等人加入：中間是幾個人，外圈是剩下的時間
  float left = g.left / 100.0f - (now - gAt), total = fmaxf(g.total / 100.0f, 0.01f);
  int n = ringLen(0), on = (int)ceilf(clamp01(left / total) * n);
  for (int i = 0; i < n; i++) {
    int x, y;
    ringAt(0, i, &x, &y);
    put(x, y, i < on ? C3{255, 150, 0} : C3{30, 20, 0});
  }
  number(g.count, C_WHITE, 1, g.count > 9 ? 4 : 3, g.count > 9);
}
void drawHold(float now) {
  float e = now - holdT0;
  int st = bombStage(now);
  if (hold == H_ARRIVE) drawArrive(now, e, st);
  else if (hold == H_SHOW) {            // 四個角暗著，亮哪個角記哪個
    float step = noteOn + noteGap;
    int i = (int)(e / step);
    zones(-1, 0.115f);                    // 出題時的暗底：再暗，黃角的綠光會不見，變得跟紅角一樣
    if (i < seqN && e - i * step < noteOn) zones(seqZ[i], 1);
    drawBomb(now, st, 3.6f);
  } else if (hold == H_INPUT) {         // 四個角微亮＝換你按，按到的整塊亮
    zones(-1, ZONE_DIM);
    if (litZ >= 0 && now < litUntil) zones(litZ, 1);
    drawBomb(now, st, 3.6f);
    if (deadline >= 0) drawLast(clamp01((deadline - now) / lastChanceSec(seqN)));
  } else if (hold == H_WRONG) {         // 紅色叉叉閃兩下，炸彈抖一下
    if (e < 0.45f) { if (frac(e / 0.22f) < 0.64f) bigX(C_RED); return; }
    drawBomb(now, st, 4.2f, e < 0.75f ? ((int)(e / 0.05f) % 2 ? 1 : -1) : 0);
  } else if (hold == H_DONE) drawSolved(now, e, st);
}
void paintScreen(float now) {
  if (!hosting && !inGame) {
    bool invited = invHost != NO_ID && now - invAt < 1.0f;
    if (wantJoin && invited) drawJoined(now, inv, invAt);
    else drawStandby(now, invited);
    return;
  }
  if (boomMine && now - boomAt < BOOM_ANIM) { boom(now - boomAt, MID, MID + 1, 3); return; }   // 我被炸了
  if (cur.phase == P_INVITE) { drawJoined(now, cur, curAt); return; }
  if (cur.phase == P_COUNT) {
    float e = COUNT_SEC - (cur.left / 100.0f - (now - curAt));
    drawCount(e, e < 0.7f ? 3 : (e < 1.4f ? 2 : (e < 2.1f ? 1 : 0)));
    return;
  }
  if (cur.phase == P_BOOM) {            // 別人被炸：外框閃三下紅
    float e = now - boomAt;
    if (!boomMine && e < 0.8f && frac(e / 0.26f) < 0.6f) {
      for (int y = 0; y < HEIGHT; y++) for (int x = 0; x < WIDTH; x++) if (edgeOf(x, y) < 2) put(x, y, C_RED);
    } else drawFuse(now, 0);
    return;
  }
  if (cur.phase == P_PLAY && hold != H_NONE) { drawHold(now); return; }
  const float SPEED[3] = {0.22f, 0.5f, 1.15f};   // 沒拿炸彈：引信的火花一秒跑幾圈（還很久、過一半、快爆了）
  drawFuse(now, cur.phase == P_PLAY ? SPEED[bombStage(now)] : 0);
}
void drawScreen(float now) {
  clearFb();
  paintScreen(now);
  sendFb();
}

void setup() {
  begin();
#ifdef __EMSCRIPTEN__
  brightness(0.45f);                    // 網頁預覽：照 BRIGHT 會暗到看不見，預覽另外調亮（板子上照 BRIGHT）
#else
  brightness(BRIGHT);
#endif
  buzzer.volume(VOLUME);
  cur = GameMsg();
  Serial.printf("[炸彈] 這一片的編號 %04d，無線%s\n", link.id(), link.ready() ? "開好了" : "沒開成功（只能自己玩）");
}

void loop() {
  float now = seconds();
  receive(now);
  gestureUpdate(now);
  hostUpdate(now);
  playerUpdate(now);
  runSounds(now);
  sendStuff(now);
  drawScreen(now);
  show();
}
