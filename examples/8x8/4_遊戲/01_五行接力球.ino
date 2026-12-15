// 五行接力球：學員燈板（8×8）
// @desc 每人一片，搭配 16×16 的「五行接力球主控板」：主控板按播放，球照號碼一片一片飛過去，相生變大、相剋變小；按鈕 1、2 換屬性。收不到主控板時自己玩：球一直繞回來，旋鈕調球速，換到相生的屬性球就變大
// @loop 2.67
#define PANEL 8
#define LINK "wuxing"                      // 房間名：全場的燈板和主控板要一樣
#include "BatoPixel.h"

struct C3 { float r, g, b; };              // 一個顏色（算的時候用小數）
struct Ball { int e, s; };                 // 球的屬性、大小

// ───── 可以調的地方 ─────
const float BRIGHT = 0.3f;                 // 整面亮度 0–1：接充電器、行動電源時才有差；接電腦時板子固定同一個亮度
const float STAY_SEC = 1.9f;               // 球走了之後，留在板子上的效果維持幾秒
const int ICON_SIZE = 6;                   // 平常亮著的「自己的屬性」那顆球多大（1–10）
const float WAIT_DIM = 0.35f;              // 播放中、球還沒到的時候，自己的屬性有多亮（0–1）
const float PRE_GLOW = 0.12f;              // 球快到的時候，整片先微微亮起來有多亮（0–1）
const float LOST_SEC = 3.0f;               // 幾秒沒收到主控板就改成自己玩（原本連著的話，右上角閃洋紅色）
const float SOLO_MIN = 0.5f;               // 自己玩的時候，旋鈕轉到最左：球每秒飛過幾片
const float SOLO_MAX = 2.5f;               // 自己玩的時候，旋鈕轉到最右
const int SOLO_RING = 2;                   // 自己玩的時候，假裝幾片排成一圈（自己是 1 號，其他號沒有人）：越多，球繞回來越久
const int SOLO_SIZE = 3;                   // 自己玩的時候，球一開始的大小（1–10）
// 五種屬性的顏色，順序是 木、火、土、金、水，最後一組是還沒有屬性的球。每組三個數字是 紅、綠、藍（0–255）
const C3 BALL_CORE[6] = {{60, 255, 60}, {255, 45, 0}, {150, 90, 6}, {255, 255, 255}, {90, 160, 255}, {120, 120, 120}};   // 球的中心（木的球是葉子、火的球是火球，顏色在下面另外設）
const C3 BALL_EDGE[6] = {{0, 220, 30}, {255, 0, 0}, {90, 50, 2}, {190, 210, 255}, {20, 80, 255}, {50, 50, 50}};          // 球的邊緣
const C3 LEAF_BODY = {0, 210, 40};         // 木：葉子
const C3 LEAF_VEIN = {150, 255, 110};      // 木：葉脈
const C3 FIRE_HOT = {255, 230, 120};       // 火：火球中心、剛冒出來的火星
const C3 FIRE_MID = {255, 120, 0};         // 火：火球
const C3 FIRE_COOL = {255, 20, 0};         // 火：火球邊緣、火焰尾巴
const C3 WATER_SHINE = {225, 245, 255};    // 水：水滴上的亮光
const C3 DUST_LIGHT = {170, 120, 40};      // 土：落地揚起的塵土
const C3 DUST_DARK = {120, 85, 40};
const C3 SPROUT_STEM = {0, 130, 15};       // 木：莖
const C3 SPROUT_LEAF = {20, 240, 30};      // 木：葉子
const C3 SPROUT_TIP = {70, 255, 50};       // 木：最上面的芽
const C3 RUBBLE_DARK = {110, 62, 3};       // 土：碎石的另一個深淺
const C3 SLASH_C = {225, 235, 255};        // 金：刀痕
const C3 WATER_TOP = {120, 190, 255};      // 水：水面
const C3 WATER_BODY = {10, 50, 220};       // 水：水面下
const C3 LOST_C = {255, 0, 160};           // 斷線的記號
const C3 NO_NUMBER_C = {90, 90, 90};       // 還沒拿到號碼時的兩條橫線

// ───── 跟主控板約好的：這一段兩份程式要一模一樣，改了兩邊都要改 ─────
const int MAX_BOARDS = 40;                 // 最多幾片學員燈板
const float PITCH = 11;                    // 相鄰兩片燈板差幾格：燈板 8 格＋中間空 3 格
const float LEAD = 0.5f;                   // 球從 1 號前面多遠的地方出發（單位：片）
enum { IDLE, NUMBERS, PLAY_ROW, PLAY_RING };       // 待機、顯示號碼、播放一排、播放一圈
enum { WOOD, FIRE, EARTH, METAL, WATER, NONE };    // NONE＝球還沒有屬性；屬性表裡寫 NONE＝那一號斷線或沒有人
const uint8_t K_REPORT = 1, K_STATE = 2;           // 封包的種類
const uint16_t NO_ID = 0xFFFF;                     // 編號表裡的空位
struct Report {                            // 學員燈板 → 主控板：我現在是什麼屬性（每秒兩次，換了馬上送）
  uint8_t kind, elem;
};
struct State {                             // 主控板 → 全場（每秒約 10 次）
  uint8_t kind, mode, count, speed10;      // 種類、模式、排到幾號、球每秒飛過幾片 ×10
  float now, start;                        // 主控板送出時的時間、球出發的時間（都是主控板的時鐘）
  uint16_t step;                           // 球進過幾片了
  uint8_t ballElem, ballSize, prevElem, prevSize;   // 球現在的屬性、大小；進這一片之前的屬性、大小
  uint16_t id[MAX_BOARDS];                 // 1 號、2 號…各是哪一片燈板（4 位數編號）
  uint8_t elem[MAX_BOARDS];                // 1 號、2 號…現在的屬性
};
int grow(int a, int b) {                   // 球從屬性 a 進到屬性 b：相生 +1、相剋 −1、其他不變
  if (b == (a + 1) % 5) return 1;
  if (b == (a + 2) % 5 || a == (b + 2) % 5) return -1;
  return 0;
}
// ───── 約好的到這裡 ─────

const float MID_Y = (HEIGHT - 1) / 2.0f;   // 畫面正中間是第幾列
const int GROUND_Y = HEIGHT - 1;           // 最下面一列

enum { P_PLAIN, P_LEAF, P_EMBER, P_DUST, P_STAR, P_DROP, P_SPLASH };   // 飄出來的小點：炸開的點、小葉子、火星、塵土、星星、水滴、水花
struct Spark { float x, y, vx, vy, g, life, age; C3 c; int kind; bool on; };
struct Mark { int x, e, side; float t0, h, y0; bool on; };               // 球走過某一欄之後，留在那一欄的東西
struct Slash { int x0, len, dir; float t0; bool on; };                   // 金留下的一道斜的刀痕
const int SPARKS = 60, MARKS = 24, SLASHES = 6;
Spark sparks[SPARKS];
Mark marks[MARKS];
Slash slashes[SLASHES];

// 3×5 的數字，一列一個數字（最左邊那一格是最高位）
const uint8_t DIGITS[10][5] = {
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};

float fb[HEIGHT][WIDTH][3];                // 這一格的畫面（先加在這裡，最後一次送出去）
float gain = 1;                            // 現在畫的東西要多亮（0–1）
State st, incoming;                        // 最近一次收到的主控板狀態（自己玩的時候是自己算的）；讀封包用的空位
bool synced = false;                       // 收到過主控板了嗎
bool solo = false;                         // 現在是自己玩嗎（收不到主控板）
float soloU = 0;                           // 自己玩：球飛了幾片（有小數）
float clockDiff = 0;                       // 主控板的時鐘比我的快幾秒
float lastHeard = -100;                    // 最後一次收到主控板是第幾秒
int myElem = WOOD;                         // 我現在的屬性
int myNumber = 0;                          // 我是幾號（0＝主控板還沒給）
float nextReport = 0;                      // 下一次報到的時間
int quick = 0;                             // 剛換屬性：接下來幾次報到送快一點（怕漏掉）
bool tracking = false;                     // 上一格球在這一片附近嗎
int lastCol = 0;                           // 球上一格走到這一片的第幾欄
int lastEntered = -1;                      // 上一次炸開是球的第幾步（同一步只炸一次）
float lastStart = -1;                      // 上一次炸開是哪一趟（球出發的時間）
int slashN = 0;                            // 畫了幾道刀痕（一道往上斜、一道往下斜）
float iconK = 0;                           // 「自己的屬性」那顆球現在多亮
int lastMode = IDLE;
float lastSec = 0;

float spawnAcc = 0;                        // 小點還欠幾顆沒冒出來
float prevBounce = -1;                     // 土：上一格離地的程度
bool landed = false;                       // 土：這一跳落地揚過塵土了

C3 mix(C3 a, C3 b, float k) { return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k}; }
int toByte(float v) { return v < 0 ? 0 : (v > 255 ? 255 : (int)(v + 0.5f)); }
float rnd() { return random(10000) / 10000.0f; }
float ballRadius(int s) { return 0.35f + (s - 1) * 0.22f; }   // 大小 3 大約 2 格寬，10 大約 5 格寬
float triWave(float u) { return 2 * fabsf(2 * (u - floorf(u + 0.5f))) - 1; }

void addPx(int x, int y, C3 c, float k) {  // 在一格上加亮
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || k <= 0) return;
  k *= gain;
  fb[y][x][0] += c.r * k;
  fb[y][x][1] += c.g * k;
  fb[y][x][2] += c.b * k;
}
void addSoft(float x, float y, C3 c, float k) {   // 位置有小數的點：分給旁邊四格
  int x0 = (int)floorf(x), y0 = (int)floorf(y);
  for (int dx = 0; dx < 2; dx++)
    for (int dy = 0; dy < 2; dy++) {
      float w = (1 - fabsf(x - x0 - dx)) * (1 - fabsf(y - y0 - dy)) * k;
      if (w > 0) addPx(x0 + dx, y0 + dy, c, w);
    }
}

// 球心在第幾列：每種屬性走的路線不一樣。x 是整條長螢幕的第幾格、t 是主控板的時間，每一片算出來才接得起來
float ballRow(int e, float x, float t, int s) {
  float r = ballRadius(s);
  if (e == WOOD) return MID_Y + sinf(x * 0.5f);                                           // 木：緩緩起伏
  if (e == FIRE) return MID_Y + 0.5f * sinf(t * 17);                                      // 火：直線抖動
  if (e == EARTH) return fmaxf(r - 0.5f, GROUND_Y + 0.3f - r - 1.8f * fabsf(sinf(x * 0.5f)));   // 土：貼著地面一跳一跳
  if (e == METAL) return MID_Y + fmaxf(0.3f, 3.2f - r) * triWave(x / 8);                  // 金：上下折線
  if (e == WATER) return MID_Y + fmaxf(0.4f, 2.6f - 0.25f * s) * sinf(x * 0.45f);         // 水：大波浪
  return MID_Y;                                                                           // 還沒有屬性：直直飛
}

void disc(float x, float y, float rr, C3 c, float k) {   // 圓點：半徑 rr 以內亮 k，外面一圈淡淡的
  int cx = (int)roundf(x), cy = (int)roundf(y), R = (int)ceilf(rr) + 1;
  for (int dx = -R; dx <= R; dx++)
    for (int dy = -R; dy <= R; dy++) {
      float d = hypotf(cx + dx - x, cy + dy - y);
      if (d <= rr) addPx(cx + dx, cy + dy, c, k);
      else if (d <= rr + 0.6f) addPx(cx + dx, cy + dy, c, k * 0.3f);
    }
}

void drawBall(float x, float y, float r, int e, float t) {
  int cx = (int)roundf(x), cy = (int)roundf(y), R = (int)ceilf(r) + 2;
  if (e == WOOD) {                         // 木：一片葉子，邊飛邊擺動
    float th = 0.45f + 0.55f * sinf(t * 6), ca = cosf(th), sa = sinf(th), L = 1.25f * r + 0.5f, W = 0.55f * r + 0.35f;
    for (int dx = -R; dx <= R; dx++)
      for (int dy = -R; dy <= R; dy++) {
        int gx = cx + dx, gy = cy + dy;
        float px = gx - x, py = gy - y, u = px * ca + py * sa, v = -px * sa + py * ca, d = (u / L) * (u / L) + (v / W) * (v / W);
        if (d <= 1) addPx(gx, gy, fabsf(v) < 0.4f && fabsf(u) < L * 0.85f ? LEAF_VEIN : LEAF_BODY, 1);
        else if (d <= 1.5f) addPx(gx, gy, LEAF_BODY, 0.22f);
      }
    return;
  }
  if (e == FIRE) {                         // 火：火球，後面拖著閃動的火焰尾巴
    int n = (int)roundf(2 + r * 2.6f);
    for (int k = n; k >= 1; k--) {
      float f = k / (n + 1.0f);
      disc(x - k * 0.8f, y + sinf(t * 27 + k * 1.7f) * 0.45f * f, fmaxf(0.25f, r * (1 - f) + 0.15f),
           f > 0.5f ? FIRE_COOL : mix(FIRE_COOL, FIRE_MID, 0.5f), 0.85f * (1 - f) + 0.15f);
    }
    int R2 = (int)ceilf(r) + 1;
    for (int dx = -R2; dx <= R2; dx++)
      for (int dy = -R2; dy <= R2; dy++) {
        int gx = cx + dx, gy = cy + dy;
        float d = hypotf(gx - x, gy - y) / (r + 0.45f);
        if (d <= 1) addPx(gx, gy, d < 0.45f ? FIRE_HOT : (d < 0.8f ? FIRE_MID : FIRE_COOL), 1);
      }
    return;
  }
  if (e == WATER || e == NONE) {           // 水：圓水滴，左上一點亮光；還沒有屬性的球：灰色的圓
    C3 c = BALL_CORE[e], p = BALL_EDGE[e];
    for (int dx = -R; dx <= R; dx++)
      for (int dy = -R; dy <= R; dy++) {
        int gx = cx + dx, gy = cy + dy;
        float d = hypotf(gx - x, gy - y);
        if (d <= r + 0.45f) addPx(gx, gy, d <= r * 0.55f ? c : p, 1);
        else if (d <= r + 0.9f) addPx(gx, gy, p, 0.25f);
      }
    if (e == WATER && r > 0.6f) addPx((int)roundf(x - r * 0.5f), (int)roundf(y - r * 0.5f), WATER_SHINE, 0.9f);
    return;
  }
  C3 c = BALL_CORE[e], p = BALL_EDGE[e];   // 土、金
  if (r < 0.7f) addSoft(x, y, c, 1);
  else
    for (int dx = -R; dx <= R; dx++)
      for (int dy = -R; dy <= R; dy++) {
        int gx = cx + dx, gy = cy + dy;
        float ax = fabsf(gx - x), ay = fabsf(gy - y), d, k, m;
        if (e == EARTH) {                  // 土：方形石頭，表面有深淺斑點
          d = fmaxf(ax, ay);
          k = d <= r ? 1 : (d <= r + 0.6f ? 0.3f : 0);
          m = d <= r * 0.45f ? 1 : 0;
          if (k == 1 && ((dx * 7 + dy * 13) & 3) == 0) k = 0.45f;
        } else {                           // 金：菱形
          d = (ax + ay) * 0.8f;
          k = d <= r ? 1 : (d <= r + 0.5f ? 0.35f : 0);
          m = d <= r * 0.6f ? 1 : 0;
        }
        if (k > 0) addPx(gx, gy, mix(p, c, m), k);
      }
  if (e == METAL && fmodf(t * 2, 1) < 0.16f) {   // 金：每半秒閃一次十字光
    int n = R + 2;
    for (int i = -n; i <= n; i++) {
      float w = 0.8f * (1 - fabsf((float)i) / (n + 1.0f));
      addPx(cx + i, cy, c, w);
      addPx(cx, cy + i, c, w);
    }
  }
}

void addSpark(float x, float y, float vx, float vy, float g, float life, C3 c, int kind) {
  for (int i = 0; i < SPARKS; i++)
    if (!sparks[i].on) { sparks[i] = {x, y, vx, vy, g, life, 0, c, kind, true}; return; }
}

void spawnSparks(int e, float x, float y, int s, float dt, float X) {   // 球邊飛邊冒出來的小點（X＝球在整條長螢幕上的位置，土用它算什麼時候落地）
  if (e == NONE) return;
  float r = ballRadius(s);
  if (e == EARTH) {                        // 土：每次落地揚起一陣塵土
    float ph = fabsf(sinf(X * 0.5f));
    if (prevBounce >= 0 && ph < 0.12f && ph <= prevBounce && !landed) {
      landed = true;
      for (int i = 0; i < 5 + s; i++)
        addSpark(x + (rnd() - 0.5f) * r, GROUND_Y - 0.2f, (rnd() - 0.5f) * 8, -(1.5f + rnd() * 4), 22, 0.45f + rnd() * 0.3f, rnd() < 0.5f ? DUST_LIGHT : DUST_DARK, P_DUST);
    }
    if (ph > 0.4f) landed = false;
    prevBounce = ph;
    return;
  }
  float rate = e == WOOD ? 4 : (e == FIRE ? 10 + s * 1.5f : (e == METAL ? 3 + s * 0.4f : 4 + s * 0.6f));   // 每秒幾顆
  spawnAcc += rate * dt;
  while (spawnAcc >= 1) {
    spawnAcc -= 1;
    if (e == WOOD) addSpark(x - 0.5f, y + 0.3f, -1 - rnd(), 0.9f + rnd() * 0.6f, 0, 1.3f, rnd() < 0.5f ? SPROUT_LEAF : SPROUT_TIP, P_LEAF);   // 小葉子慢慢飄下來
    else if (e == FIRE) addSpark(x - r * 0.5f, y + (rnd() - 0.5f) * r, -2 - rnd() * 3, -(3 + rnd() * 4), 0, 0.45f + rnd() * 0.35f, FIRE_HOT, P_EMBER);   // 火星往上飄
    else if (e == METAL) addSpark(x - 0.5f - rnd() * 2, y + (rnd() - 0.5f) * (r * 2 + 2), 0, 0, 0, 0.5f + rnd() * 0.4f, SLASH_C, P_STAR);   // 一閃一閃的十字星星
    else addSpark(x - 0.3f + (rnd() - 0.5f) * r, y + r * 0.8f, -0.5f - rnd(), rnd() * 1.5f, 26, 1.2f, WATER_TOP, P_DROP);   // 水滴往下掉
  }
}

void burst(int e, float x, float y, int n, float dir) {   // 炸開一下：n 顆小點從 (x, y) 噴出去；dir 1＝往右噴、0＝往四面噴
  for (int i = 0; i < n; i++) {
    float a = rnd() * 6.2832f, v = 4 + rnd() * 7;
    addSpark(x, y, cosf(a) * v + dir * 6, sinf(a) * v, 0, 0.3f + rnd() * 0.3f, rnd() < 0.5f ? BALL_CORE[e] : BALL_EDGE[e], P_PLAIN);
  }
}

void addMark(int cc, float by, float now, int e, int s) {   // 球心走到第 cc 欄：在球後面那一欄留下東西
  if (e == NONE) return;
  int tail = cc - (int)ceilf(ballRadius(s)) - 1;
  if (e == METAL) {                        // 金：每 3 欄劃一道斜的刀痕，一道往上斜、一道往下斜，會交叉
    if (((tail % 3) + 3) % 3 != 1) return;
    int len = constrain(4 + (int)(s * 0.4f), 4, HEIGHT);
    for (int i = 0; i < SLASHES; i++)
      if (!slashes[i].on) { slashes[i] = {tail - len / 2, len, slashN++ % 2, now, true}; break; }
    return;
  }
  if (tail < 0 || tail >= WIDTH) return;
  if (e == WOOD && ((cc % 3) + 3) % 3 != 0) return;   // 木：每 3 欄長一株
  for (int i = 0; i < MARKS; i++) {
    Mark &m = marks[i];
    if (m.on) continue;
    m = {tail, e, rnd() < 0.5f ? 1 : -1, now, 0, by, true};
    if (e == WOOD) m.h = fminf(HEIGHT - 1, 2 + rnd() * (2 + s * 0.4f));            // 草木長多高
    else if (e == FIRE) m.h = fminf(HEIGHT - 1, 2 + s * 0.35f + rnd() * 1.5f);     // 火焰多高
    else if (e == EARTH) m.h = 1 + (int)(rnd() * (1.2f + s * 0.22f));              // 碎石堆幾顆
    else m.h = 1.6f + s * 0.22f;                                                   // 水積多深
    break;
  }
}

bool drawMarks(float now) {                // 畫留在板子上的東西；回傳還有沒有東西沒播完
  bool busy = false;
  for (int i = 0; i < MARKS; i++) {
    Mark &m = marks[i];
    if (!m.on) continue;
    float a = now - m.t0;
    if (a > STAY_SEC) { m.on = false; continue; }
    busy = true;
    float left = STAY_SEC - a;             // 還剩幾秒
    if (m.e == WOOD) {                     // 木：從底部長出草木，最後淡掉
      int hh = (int)(fminf(1, a / 0.35f) * m.h);
      float fade = fminf(1, left / 0.5f);
      for (int j = 0; j < hh; j++) {
        bool top = j == hh - 1;
        addPx(m.x, GROUND_Y - j, top ? SPROUT_TIP : SPROUT_STEM, fade);
        if (j % 2 == 1 && !top) addPx(m.x + ((j >> 1) % 2 ? m.side : -m.side), GROUND_Y - j, SPROUT_LEAF, fade * 0.9f);
      }
    } else if (m.e == FIRE) {              // 火：底部一排火焰，底下黃、尖端紅，閃動著慢慢變矮
      float env = a < 0.15f ? a / 0.15f : left / (STAY_SEC - 0.15f);
      float h = m.h * env * (0.6f + 0.4f * sinf(now * 23 + m.x * 2.4f) * sinf(now * 13 + m.x * 1.3f));
      for (int j = 0; j < h; j++) {
        float u = j / m.h;
        addPx(m.x, GROUND_Y - j, {255, 160 * (1 - u) + 20 * u, 0}, fminf(1, h - j) * (1 - 0.35f * u));
      }
    } else if (m.e == EARTH) {             // 土：碎石掉下來堆在地上，最後沉下去
      float sink = left < 0.6f ? 1 - left / 0.6f : 0;
      for (int j = 0; j < m.h; j++) {
        float f = constrain((a - j * 0.07f) / 0.25f, 0.0f, 1.0f);
        if (f <= 0) continue;
        addSoft(m.x, m.y0 + (GROUND_Y - j - m.y0) * f * f + sink * (m.h + 0.5f), (m.x * 5 + j * 3) & 1 ? BALL_CORE[EARTH] : RUBBLE_DARK, 1);
      }
    } else {                               // 水：底部積一層水，水面起伏，最後退掉
      float env = a < 0.2f ? a / 0.2f : fminf(1, left);
      float h = (m.h + 0.7f * sinf(m.x * 0.9f + now * 6)) * env;
      for (int j = 0; j < h; j++) {
        bool top = j + 1 >= h;
        addPx(m.x, GROUND_Y - j, top ? WATER_TOP : WATER_BODY, fminf(1, h - j) * (top ? 1 : 0.85f));
      }
    }
  }
  return busy;
}

bool drawSlashes(float now) {              // 金：斜的刀痕。一刀劃過、亮一下、停住，最後碎成一點一點消失
  bool busy = false;
  for (int i = 0; i < SLASHES; i++) {
    Slash &s = slashes[i];
    if (!s.on) continue;
    float a = now - s.t0;
    if (a > STAY_SEC) { s.on = false; continue; }
    busy = true;
    int top = (HEIGHT - s.len) / 2, drawn = (int)(fminf(1, a / 0.1f) * s.len + 0.5f);
    float breakFrom = STAY_SEC - 0.6f;     // 最後 0.6 秒開始碎掉
    for (int j = 0; j < drawn; j++) {
      int x = s.x0 + j, y = s.dir ? top + j : top + s.len - 1 - j;
      float k = a < 0.15f ? 1.4f : 0.75f;
      if (a > breakFrom) {
        uint32_t h = (uint32_t)x * 73856093u ^ (uint32_t)y * 19349663u ^ (uint32_t)(now * 12) * 83492791u;
        h ^= h >> 13; h *= 0x5bd1e995u; h ^= h >> 15;
        if ((h & 1023) / 1023.0f > (1 - (a - breakFrom) / 0.6f) * 0.8f) k = 0;
      }
      if (k > 0) addPx(x, y, SLASH_C, k);
    }
  }
  return busy;
}

bool drawSparks(float dt) {
  bool busy = false;
  for (int i = 0; i < SPARKS; i++) {
    Spark &q = sparks[i];
    if (!q.on) continue;
    q.age += dt;
    if (q.age > q.life) { q.on = false; continue; }
    busy = true;
    q.vy += q.g * dt;
    q.x += q.vx * dt;
    q.y += q.vy * dt;
    float k = 1 - q.age / q.life;
    if (q.kind == P_LEAF) {                // 小葉子：左右飄，落地就停住
      q.x += sinf(q.age * 7 + q.y) * 0.03f;
      if (q.y >= GROUND_Y) { q.y = GROUND_Y; q.vx = 0; q.vy = 0; }
    }
    if (q.kind == P_DROP && q.y >= GROUND_Y) {   // 水滴落地：濺起兩顆小水花
      q.on = false;
      for (int j = 0; j < 2; j++) addSpark(q.x, GROUND_Y - 0.1f, (j ? 1 : -1) * (1 + rnd()), -(2.5f + rnd() * 1.5f), 26, 0.3f, WATER_TOP, P_SPLASH);
      continue;
    }
    if (q.kind == P_EMBER) addSoft(q.x, q.y, mix(FIRE_HOT, FIRE_COOL, q.age / q.life), k);   // 火星越飄越紅
    else if (q.kind == P_STAR) {           // 十字星星：亮起來再暗下去
      float tw = sinf(3.1416f * q.age / q.life);
      int sx = (int)roundf(q.x), sy = (int)roundf(q.y);
      addPx(sx, sy, q.c, tw);
      addPx(sx - 1, sy, q.c, tw * 0.4f);
      addPx(sx + 1, sy, q.c, tw * 0.4f);
      addPx(sx, sy - 1, q.c, tw * 0.4f);
      addPx(sx, sy + 1, q.c, tw * 0.4f);
    } else addSoft(q.x, q.y, q.c, k);
  }
  return busy;
}

void clearAll() {
  for (int i = 0; i < SPARKS; i++) sparks[i].on = false;
  for (int i = 0; i < MARKS; i++) marks[i].on = false;
  for (int i = 0; i < SLASHES; i++) slashes[i].on = false;
}

void drawNumber(int v, C3 c) {             // 整片顯示一個號碼（1–40）；0＝還沒拿到號碼，畫兩條橫線
  if (v <= 0) {
    for (int x = 1; x <= 2; x++) { addPx(x, 3, NO_NUMBER_C, 1); addPx(x + 4, 3, NO_NUMBER_C, 1); }
    return;
  }
  for (int y = 0; y < 5; y++)
    for (int x = 0; x < 3; x++) {
      if (v >= 10) {
        if (DIGITS[v / 10][y] >> (2 - x) & 1) addPx(x, 1 + y, c, 1);
        if (DIGITS[v % 10][y] >> (2 - x) & 1) addPx(4 + x, 1 + y, c, 1);
      } else if (DIGITS[v][y] >> (2 - x) & 1) addPx(2 + x, 1 + y, c, 1);
    }
}

int slotOf(int step) {                     // 球的第 step 步進的是幾號（0＝沒有：一排飛過最後一號了）
  if (step < 1 || st.count < 1) return 0;
  if (st.mode == PLAY_RING) return (step - 1) % st.count + 1;   // 一圈：最後一號之後接回 1 號
  return step <= st.count ? step : 0;
}

Ball ballAt(int step) {                    // 球進了第 step 片之後的屬性、大小
  if (step < st.step) return {min((int)st.prevElem, (int)NONE), constrain((int)st.prevSize, 1, 10)};   // 主控板已經算到下一片了：用它記的上一個
  Ball b = {min((int)st.ballElem, (int)NONE), constrain((int)st.ballSize, 1, 10)};
  for (int j = st.step + 1; j <= step && j <= st.step + 12; j++) {   // 主控板還沒算到的：照屬性表自己往後推
    int k = slotOf(j);
    if (k == 0) break;
    int e = st.elem[k - 1];
    if (e >= NONE) continue;               // 那一號斷線或沒有人：球照樣經過，不變
    if (b.e < NONE) b.s = constrain(b.s + grow(b.e, e), 1, 10);
    b.e = e;
  }
  return b;
}

void startSolo() {                         // 收不到主控板：自己當主控板，假裝幾片排成一圈、只有 1 號（自己）有人
  st = {};
  st.mode = PLAY_RING;
  st.count = constrain(SOLO_RING, 2, MAX_BOARDS);
  st.ballElem = st.prevElem = NONE;
  st.ballSize = st.prevSize = constrain(SOLO_SIZE, 1, 10);
  for (int i = 0; i < MAX_BOARDS; i++) { st.id[i] = NO_ID; st.elem[i] = NONE; }
  st.id[0] = link.id();
  soloU = -LEAD;
  lastEntered = -1;
}

void soloMove(float dt) {                  // 自己玩：球照旋鈕的速度往前飛，每繞回來一次照相生相剋算一次大小
  st.elem[0] = myElem;
  soloU += dt * (SOLO_MIN + knob.value() * (SOLO_MAX - SOLO_MIN));
  int want = soloU < 0 ? 0 : (int)floorf(soloU) + 1;
  while (st.step < want) {
    st.prevElem = st.ballElem;
    st.prevSize = st.ballSize;
    st.step++;
    if ((st.step - 1) % st.count != 0) continue;   // 進的是沒有人的那幾號：球不變
    if (st.ballElem != NONE) st.ballSize = constrain(st.ballSize + grow(st.ballElem, myElem), 1, 10);
    st.ballElem = myElem;                  // 繞回自己這一片：換成自己的屬性
  }
  if (st.step > 1000) {                    // 繞了很多圈：把數字調小（數字太大，球的位置會算不準）
    int k = 1000 - 1000 % st.count;
    st.step -= k;
    soloU -= k;
    lastEntered -= k;
  }
}

void changeElem(int d) {                   // 換屬性：馬上報給主控板，自己炸開一下
  myElem = (myElem + d + 5) % 5;
  quick = 3;
  nextReport = 0;
  burst(myElem, 3.5f, MID_Y, 12, 0);
}

void setup() {
  begin();
  brightness(BRIGHT);
  clearAll();
  st.mode = IDLE;
  st.count = 0;
  nextReport = (link.id() % 100) / 100.0f; // 每一片錯開一點報到，不要全場擠在同一刻
}

void loop() {
  float now = seconds();
  float dt = constrain(now - lastSec, 0.0f, 0.05f);
  lastSec = now;
  if (button1.clicked()) changeElem(1);    // 按鈕 1：換下一種屬性（木 → 火 → 土 → 金 → 水）
  if (button2.clicked()) changeElem(-1);   // 按鈕 2：換上一種

  // 收主控板廣播的狀態；別片學員燈板的報到也會收到，不用管
  int len;
  while ((len = link.read(&incoming, sizeof(incoming))) > 0) {
    if (len != (int)sizeof(State) || incoming.kind != K_STATE) continue;
    st = incoming;
    float d = st.now - link.at();          // 主控板的時鐘比我的快幾秒（含無線在路上的時間）
    if (!synced || fabsf(d - clockDiff) > 0.5f) clockDiff = d;   // 第一次收到，或主控板重開過：直接用
    else if (d > clockDiff) clockDiff = d;                       // 在路上花最少時間的那一包最準
    else clockDiff -= 0.0002f;                                   // 慢慢往回放，兩邊時鐘快慢差一點點也跟得上
    synced = true;
    lastHeard = link.at();
  }
  bool online = synced && now - lastHeard <= LOST_SEC;
  if (!online) {                           // 收不到主控板（還沒開、離太遠，或只有自己一片）：自己玩
    if (!solo) startSolo();
    soloMove(dt);
  }
  solo = !online;
  myNumber = 0;
  for (int i = 0; i < MAX_BOARDS; i++)
    if (st.id[i] == link.id()) { myNumber = i + 1; break; }

  // 報到：每秒兩次（漏幾包主控板也不會當成斷線）；剛換屬性的那幾次送快一點
  if (now >= nextReport) {
    Report r = {K_REPORT, (uint8_t)myElem};
    link.send(&r, sizeof(r));
    if (quick > 0) quick--;
    nextReport = now + (quick > 0 ? 0.15f : 0.45f + 0.1f * rnd());
  }

  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) fb[y][x][0] = fb[y][x][1] = fb[y][x][2] = 0;

  int mode = st.mode;
  if (mode == NUMBERS && lastMode != NUMBERS) clearAll();   // 要顯示號碼了：板子上還在播的效果清掉
  lastMode = mode;
  bool playing = myNumber > 0 && st.count > 0 && (mode == PLAY_ROW || mode == PLAY_RING);
  bool busy = drawMarks(now);
  busy = drawSlashes(now) || busy;
  busy = drawSparks(dt) || busy;

  float away = 99;                         // 球離這一片還有幾格（0＝球在這一片上）
  bool nearby = false;                     // 球在這一片附近嗎
  if (playing) {
    float t = solo ? now : now + clockDiff;   // 主控板現在的時間（自己玩就用自己的）
    float u = solo ? soloU : (t - st.start) * st.speed10 / 10.0f - LEAD;   // 球飛了幾片（有小數）；整數的那一刻剛好在兩片中間
    int step = u < 0 ? 0 : (int)floorf(u) + 1;              // 球進過幾片了
    Ball b = ballAt(step), was = step > 0 ? ballAt(step - 1) : b;
    float f = u < 0 ? 1 : fminf(1, (u - floorf(u)) / 0.12f);
    float r = ballRadius(was.s) + (ballRadius(b.s) - ballRadius(was.s)) * f;   // 剛進新的一片：大小很快地變過去
    float X = u * PITCH - 2;               // 球心在整條長螢幕的第幾格（一直往上加，路線才接得起來）
    float x = X - (myNumber - 1) * PITCH;  // 換成這一片自己的第幾格
    if (mode == PLAY_RING) {               // 一圈：繞回來
      float C = st.count * PITCH, hi = fminf(13, C - 6);
      x -= C * floorf((x - hi + C) / C);
    }
    away = fmaxf(0, fmaxf(-(x + r), x - r - (WIDTH - 1)));
    nearby = x > -(r + 3) && x < WIDTH + r + 3;
    if (nearby) {
      float by = ballRow(b.e, X, t, b.s);
      if (st.start != lastStart) { lastStart = st.start; lastEntered = -1; }   // 新的一趟：重新算
      if (slotOf(step) == myNumber && step != lastEntered) {   // 球剛換成我的屬性：從左邊炸開一下（相生炸得多、相剋炸得少）
        lastEntered = step;
        if (b.e < NONE && u - floorf(u) < 0.3f) burst(b.e, -0.5f, by, 5 + 5 * (1 + (was.e < NONE ? grow(was.e, b.e) : 0)), 1);
      }
      if (!tracking) { spawnAcc = 0; prevBounce = -1; landed = false; }   // 球剛到附近：小點、落地重新算
      spawnSparks(b.e, x, by, b.s, dt, X);
      int col = (int)roundf(x);
      if (!tracking || col < lastCol || col - lastCol > 4) lastCol = col - 1;   // 球剛到附近，或繞了一圈回來：從這一欄開始算
      for (int cc = lastCol + 1; cc <= col; cc++) addMark(cc, by, now, b.e, b.s);
      lastCol = col;
      if (b.e == EARTH)                    // 土：石頭附近的地面亮起來
        for (int gx = col - 7; gx <= col + 7; gx++) addPx(gx, GROUND_Y, BALL_CORE[EARTH], 0.5f * (1 - fabsf(gx - x) / 8));
      drawBall(x, by, r, b.e, t);
    }
    if (x < 0 && away > 0 && away < PITCH)   // 球快到了：整片先微微亮起自己屬性的顏色
      for (int yy = 0; yy < HEIGHT; yy++)
        for (int xx = 0; xx < WIDTH; xx++) addPx(xx, yy, BALL_CORE[myElem], PRE_GLOW * (1 - away / PITCH) * (0.6f + 0.4f * sinf(t * 18)));
  }
  tracking = nearby;

  // 「自己的屬性」那顆球：待機時全亮；播放中球離得遠才暗暗地亮；顯示號碼、板子上還有效果在播的時候不畫
  float want = mode == NUMBERS ? 0 : (playing ? (away > 8 && !busy ? WAIT_DIM : 0) : (busy ? 0.0f : 1.0f));
  iconK += (want - iconK) * fminf(1, dt * 6);
  if (iconK > 0.02f) {
    gain = iconK;
    drawBall(3.5f, MID_Y + 0.5f * sinf(now * 2.2f), ballRadius(ICON_SIZE), myElem, now);
    gain = 1;
  }
  if (mode == NUMBERS) drawNumber(myNumber, BALL_CORE[myElem]);   // 顯示號碼：顏色是自己的屬性
  if (!link.ready()) addPx(WIDTH - 1, 0, {255, 0, 0}, 1);         // 無線沒開成功：右上角紅色
  else if (synced && solo) addPx(WIDTH - 1, 0, LOST_C, fmodf(now, 0.5f) < 0.25f ? 0.8f : 0.08f);   // 原本連著主控板、現在收不到：右上角閃洋紅色

  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) dot(x, y, rgb(toByte(fb[y][x][0]), toByte(fb[y][x][1]), toByte(fb[y][x][2])));
  show();
}
