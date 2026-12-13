// 五行接力球：主控板（16×16）
// @desc 五行接力球的主控板，搭配 8×8 的「五行接力球」：下面每一個點是一片學員燈板（顏色＝屬性、閃洋紅色＝斷線），還沒有燈板報到時有一個暗點在跑。按鈕 1 顯示號碼、2 播放一排、3 停、4 播放一圈；旋鈕調球速
// @loop 2.5
#define PANEL 16
#define LINK "wuxing"                  // 房間名：全場的燈板和主控板要一樣
#include "BatoPixel.h"

// ───── 可以調的地方 ─────
const float BRIGHT = 0.3f;             // 整面亮度 0–1
const float SPEED_MIN = 0.5f;          // 旋鈕轉到最左：球每秒飛過幾片
const float SPEED_MAX = 2.5f;          // 旋鈕轉到最右：球每秒飛過幾片（按播放的那一刻決定，飛到一半轉旋鈕不會變）
const int START_SIZE = 3;              // 球一開始的大小（1–10）
const float DOT_DIM = 0.2f;            // 球不在的點有多亮（0–1）
const float LOST_SEC = 3.0f;           // 幾秒沒報到就算斷線
const float FORGET_SEC = 60.0f;        // 斷線超過幾秒，那個號碼就讓給新來的燈板
const float RESULT_SEC = 4.0f;         // 一排飛完之後，最後的大小停幾秒
const float SEND_EVERY = 0.1f;         // 幾秒廣播一次
// 號碼平常是照燈板開機報到的先後給的（先到的 1 號）。想固定哪一片是幾號：照 1 號、2 號…的順序填每一片的 4 位數編號
// （跟無線上傳的配對碼同一個），例如 {1234, 5678, 4321}；沒填到的燈板排在後面。不固定就留 {-1}
const int FIXED_IDS[] = {-1};
// 每組三個數字是 紅、綠、藍（0–255）
const int ELEM_RGB[5][3] = {{0, 220, 30}, {255, 0, 0}, {210, 130, 0}, {200, 200, 200}, {20, 80, 255}};   // 木、火、土、金、水
const int LOST_RGB[3] = {255, 0, 160};     // 斷線的點、有人斷線時的數字
const int ICON_RGB[3] = {150, 150, 150};   // 左上的模式圖示、平常的數字、球速那一條

// ───── 跟學員燈板約好的：這一段兩份程式要一模一樣，改了兩邊都要改 ─────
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

const int FIXED_N = sizeof(FIXED_IDS) / sizeof(FIXED_IDS[0]);
struct Board { int id; int elem; float last; };   // 一個號碼：給了哪一片燈板（-1＝還沒給）、屬性、最後一次報到是第幾秒
Board boards[MAX_BOARDS + 1];          // 用 1–40 號，0 號不用
int count = 0;                         // 現在排到幾號（有燈板的最大號碼）
int mode = IDLE;
int speed10 = 10;                      // 這一趟球每秒飛過幾片 ×10
float playStart = 0;                   // 球出發的時間
int ballStep = 0;                      // 球進過幾片了
int ballAt = 0;                        // 球現在在幾號（0＝不在任何一片）
int ballElem = NONE, ballSize = START_SIZE;   // 球現在的屬性、大小
int prevElem = NONE, prevSize = START_SIZE;   // 球進這一片之前的屬性、大小
float resultUntil = -1;                // 一排飛完：最後的大小顯示到第幾秒
float noBoardAt = -100;                // 還沒有燈板卻按了播放：是第幾秒按的（數字閃幾下洋紅色）
float nextSend = 0;                    // 下一次廣播的時間

// 左上的模式圖示，5×5，一列一個數字（最左邊那一格是最高位）
const uint8_t ICONS[4][5] = {
  {0b00000, 0b01110, 0b01110, 0b01110, 0b00000},   // 待機：方塊
  {0b01010, 0b11111, 0b01010, 0b11111, 0b01010},   // 顯示號碼：#
  {0b10000, 0b11100, 0b11111, 0b11100, 0b10000},   // 播放一排：三角形
  {0b01110, 0b10001, 0b10001, 0b10001, 0b01110},   // 播放一圈：圓圈
};
// 右上的數字，3×5
const uint8_t DIGITS[10][5] = {
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};

// 這一號現在有沒有連著：給了燈板，而且最近幾秒內報到過
bool alive(int i, float now) { return i >= 1 && i <= MAX_BOARDS && boards[i].id >= 0 && now - boards[i].last <= LOST_SEC; }
// 這一號現在有沒有人：連著，或斷線還沒有很久（號碼先幫它留著）
bool taken(int i, float now) { return i >= 1 && i <= MAX_BOARDS && boards[i].id >= 0 && now - boards[i].last <= FORGET_SEC; }
// 這一號是不是在最上面固定給某一片了
bool fixedSlot(int i) { return i <= FIXED_N && FIXED_IDS[i - 1] >= 0; }

void onReport(int id, int e, float at) {   // 收到一片學員燈板的報到：編號、屬性、收到的時間
  int slot = 0;
  for (int i = 1; i <= MAX_BOARDS && !slot; i++)
    if (boards[i].id == id) slot = i;                             // 已經有號碼的
  for (int i = 1; i <= MAX_BOARDS && !slot; i++)
    if (!fixedSlot(i) && !taken(i, at)) { slot = i; boards[i].id = id; }   // 新來的：拿最前面沒有人的號碼
  if (!slot) return;                                              // 40 個號碼都滿了
  boards[slot].elem = e;
  boards[slot].last = at;
}

void broadcast(float now) {            // 把現在的狀態廣播給全場
  State s = {};
  s.kind = K_STATE;
  s.mode = mode;
  s.count = count;
  s.speed10 = speed10;
  s.now = now;
  s.start = playStart;
  s.step = ballStep;
  s.ballElem = ballElem;
  s.ballSize = ballSize;
  s.prevElem = prevElem;
  s.prevSize = prevSize;
  for (int i = 1; i <= MAX_BOARDS; i++) {
    s.id[i - 1] = taken(i, now) ? boards[i].id : NO_ID;
    s.elem[i - 1] = alive(i, now) ? boards[i].elem : NONE;
  }
  link.send(&s, sizeof(s));
}

void px(int x, int y, const int c[3], float k) {   // 點亮一格：顏色 c 調成 k 倍
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT || k <= 0) return;
  dot(x, y, rgb((int)(c[0] * k), (int)(c[1] * k), (int)(c[2] * k)));
}

void startPlay(int m, float now) {     // 球從 1 號出發；球速看這一刻的旋鈕
  if (count < 1) { noBoardAt = now; return; }   // 還沒有燈板報到：不播，右上的數字閃幾下洋紅色
  mode = m;
  speed10 = (int)roundf((SPEED_MIN + knob.value() * (SPEED_MAX - SPEED_MIN)) * 10);
  playStart = now;
  ballStep = 0;
  ballAt = 0;
  ballElem = prevElem = NONE;
  ballSize = prevSize = START_SIZE;
  resultUntil = -1;
}

void moveBall(float now) {             // 照時間算球進到第幾片，每進一片算一次大小
  if (count < 1) { mode = IDLE; return; }
  float u = (now - playStart) * speed10 / 10.0f - LEAD;   // 球飛了幾片（有小數）；整數的那一刻剛好在兩片中間
  if (mode == PLAY_ROW && u >= count + 0.5f) {             // 一排飛完，球整顆離開最後一片了：回到待機，最後的大小停幾秒
    ballAt = 0;
    resultUntil = now + RESULT_SEC;
    mode = IDLE;
    return;
  }
  int want = u < 0 ? 0 : (int)floorf(u) + 1;
  bool past = mode == PLAY_ROW && want > count;   // 飛過最後一號了，還在離開的路上
  if (past) want = count;
  while (ballStep < want) {
    prevElem = ballElem;
    prevSize = ballSize;
    ballStep++;
    ballAt = (ballStep - 1) % count + 1;        // 一圈：最後一號之後接回 1 號
    if (alive(ballAt, now)) {                   // 斷線、沒有人的那一號：球照樣經過，不變
      int e = boards[ballAt].elem;
      if (ballElem != NONE) ballSize = constrain(ballSize + grow(ballElem, e), 1, 10);
      ballElem = e;
    }
  }
  if (past) ballAt = 0;
}

void drawIcon(float now) {
  const int *c = link.ready() ? ICON_RGB : LOST_RGB;   // 無線沒開成功：圖示變洋紅色
  float k = 0.5f;
  if (mode == IDLE) k = 0.55f + 0.25f * sinf(now * 2.513f);       // 待機：慢慢呼吸（2.5 秒一次）
  if (mode == NUMBERS) k = fmodf(now, 1.0f) < 0.5f ? 1 : 0.4f;    // 顯示號碼：一秒閃一次
  if (mode == PLAY_ROW) k = 0.7f + 0.3f * sinf(now * 8);          // 播放一排：快閃
  for (int y = 0; y < 5; y++)
    for (int x = 0; x < 5; x++)
      if (ICONS[mode][y] >> (4 - x) & 1) px(x, y, c, k);
  if (mode == PLAY_RING) {                                        // 播放一圈：一顆亮點沿著圓圈跑
    static const int8_t RX[12] = {1, 2, 3, 4, 4, 4, 3, 2, 1, 0, 0, 0}, RY[12] = {0, 0, 0, 1, 2, 3, 4, 4, 4, 3, 2, 1};
    int i = (int)(now * 12) % 12;
    dot(RX[i], RY[i], WHITE);
  }
}

void drawNumber(int v, const int c[3], float k) {   // 右上角的數字（最多兩位）
  v = constrain(v, 0, 99);
  for (int y = 0; y < 5; y++)
    for (int x = 0; x < 3; x++) {
      if (v >= 10 && (DIGITS[v / 10][y] >> (2 - x) & 1)) px(9 + x, y, c, k);
      if (DIGITS[v % 10][y] >> (2 - x) & 1) px(13 + x, y, c, k);
    }
}

void drawSpeed() {                     // 數字下面那一條：旋鈕現在的球速（越長越快）
  int n = 1 + (int)roundf(knob.value() * (WIDTH - 1));
  for (int x = 0; x < n; x++) px(x, 5, ICON_RGB, 0.15f);
}

void drawDots(float now) {   // 每一片學員燈板一個點，照號碼由左到右、由上到下排
  bool big = count <= 15;    // 15 片以內用大點（2×2，一列 5 個），超過用小點（一列 8 個）
  int cols = big ? 5 : 8, pitch = big ? 3 : 2, size = big ? 2 : 1, x0 = big ? 1 : 0, y0 = 7;
  if (count == 0) {          // 還沒有燈板報到：一個暗暗的點在第一列的五個位置輪流跑，表示在等
    int p = (int)(now * 4) % cols;
    for (int dx = 0; dx < size; dx++)
      for (int dy = 0; dy < size; dy++) px(x0 + p * pitch + dx, y0 + dy, ICON_RGB, 0.25f);
    return;
  }
  int hi = 0;                // 哪一號的點要最亮
  if (mode == PLAY_ROW || mode == PLAY_RING) hi = ballAt;              // 播放：球在的那一號
  if (mode == NUMBERS && count > 0) hi = 1 + (int)(now * 4) % count;   // 顯示號碼：亮點照 1、2、3… 的順序跑，看得出哪個點是幾號
  for (int i = 1; i <= count; i++) {
    if (!taken(i, now)) continue;   // 這一號沒有人：空著
    int x = x0 + (i - 1) % cols * pitch, y = y0 + (i - 1) / cols * pitch;
    const int *c = ELEM_RGB[boards[i].elem];
    float k = i == hi ? 1 : DOT_DIM;
    if (!alive(i, now)) {    // 斷線：洋紅色一直閃
      c = LOST_RGB;
      k = fmodf(now, 0.5f) < 0.25f ? 0.8f : 0.08f;
    }
    for (int dx = 0; dx < size; dx++)
      for (int dy = 0; dy < size; dy++) px(x + dx, y + dy, c, k);
  }
}

void setup() {
  begin();
  brightness(BRIGHT);
  for (int i = 0; i <= MAX_BOARDS; i++) boards[i] = {-1, WOOD, -1000};
  for (int i = 1; i <= FIXED_N && i <= MAX_BOARDS; i++) boards[i].id = FIXED_IDS[i - 1];   // 固定的號碼先佔好，等那一片來報到
}

void loop() {
  float now = seconds();

  // 收學員燈板的報到
  Report r;
  int len;
  while ((len = link.read(&r, sizeof(r))) > 0)
    if (len == (int)sizeof(Report) && r.kind == K_REPORT && r.elem < NONE) onReport(link.from(), r.elem, link.at());

  count = 0;
  int on = 0, lost = 0;      // 現在連著幾片、斷線幾片
  for (int i = 1; i <= MAX_BOARDS; i++) {
    if (taken(i, now)) count = i;
    if (alive(i, now)) on++;
    else if (taken(i, now)) lost++;
  }

  if (button1.clicked()) { mode = mode == NUMBERS ? IDLE : NUMBERS; ballAt = 0; resultUntil = -1; }   // 按鈕 1：顯示號碼（再按一次回待機）
  if (button2.clicked()) startPlay(PLAY_ROW, now);                                                    // 按鈕 2：播放一排，飛到最後一號停
  if (button3.clicked()) { mode = IDLE; ballAt = 0; resultUntil = -1; }                               // 按鈕 3：停
  if (button4.clicked()) startPlay(PLAY_RING, now);                                                   // 按鈕 4：播放一圈，一直繞到按停
  bool playing = mode == PLAY_ROW || mode == PLAY_RING;
  if (playing) moveBall(now);
  playing = mode == PLAY_ROW || mode == PLAY_RING;

  if (now >= nextSend) {     // 每 0.1 秒廣播一次現在的狀態
    nextSend = now + SEND_EVERY;
    broadcast(now);
  }

  clear();
  drawIcon(now);
  if (playing || now < resultUntil) {      // 播放中：球現在的大小，顏色是球現在的屬性；飛完之後閃幾秒
    float k = !playing && fmodf(now, 0.5f) < 0.2f ? 0.3f : 1;
    drawNumber(ballSize, ballElem != NONE ? ELEM_RGB[ballElem] : ICON_RGB, k);
  } else {
    bool noBoard = now - noBoardAt < 0.8f && fmodf(now - noBoardAt, 0.2f) < 0.1f;   // 沒有燈板卻按了播放：閃幾下
    drawNumber(on, lost > 0 || noBoard ? LOST_RGB : ICON_RGB, 0.8f);   // 平常：現在連著幾片；有人斷線就變洋紅色
  }
  drawSpeed();
  drawDots(now);
  show();
}
