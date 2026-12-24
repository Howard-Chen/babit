// 炸彈傳傳樂
// @desc 多人無線遊戲：炸彈在誰的燈板上，誰就要照順序按出四格閃過的密碼，按對才能丟給下一個人；在誰那裡爆炸誰就被炸
// 只給 8×8 燈板。板子轉成 USB 朝下玩（TURN = 270）：四格是左上紅、右上黃、左下綠、右下藍，按離那一格最近的按鈕。
// 開局：待機時左右兩邊同時各按一顆＝發起邀請，這一片當主板；別的燈板看到邀請，左右各按一顆就加入。
//   主板等 JOIN_SEC 秒（主板再左右一起按一次＝馬上開始），倒數 3、2、1，炸彈出現在隨機一個人的燈板上。
// 拿到炸彈：先看四格閃一串（每格一個音），再照順序按出來。按對炸彈飛走、落到另一個人那裡；按錯從頭再看一次。
//   炸彈閃得越快越危險，每局的爆炸時間是隨機的。按對的人，炸彈一定不會在他那裡爆炸。
//   時間到了還拿著炸彈：題目照樣播完（出題的時候不會爆），播完只剩一次作答機會，要在幾秒內按完，按錯或來不及就爆；
//   按對了炸彈照樣傳給下一個人，下一個人也一樣有一次機會，直到有人失手。
//   沒拿炸彈的人只亮一圈外框。只有自己一片時，炸彈飛走一陣子會再飛回來。
// 網頁預覽的畫面是正的，按任何一顆按鈕就等於左右一起按。
#define PANEL 8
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
const float ZONE_DIM = 0.16f;           // 換你按的時候，四格的亮度
const Color FRAME_C = rgb(255, 255, 255);   // 沒拿炸彈的人：外框的顏色
const float FRAME_DIM = 0.18f;          //                 外框的亮度
const Color INVITE_C = rgb(255, 180, 0);    // 收到邀請時閃的顏色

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
const Color BOMB_C = rgb(150, 156, 172), WARN_C = rgb(255, 115, 0), DANGER_C = rgb(255, 30, 30);
const Color SPARK_C = rgb(255, 230, 90), HOT_C = rgb(255, 240, 180), SMOKE_C = rgb(150, 156, 172), CHECK_C = rgb(40, 220, 80);
const int BOMB_X[12] = {3, 4, 2, 3, 4, 5, 2, 3, 4, 5, 3, 4};
const int BOMB_Y[12] = {2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5};
const uint8_t DIGITS[10][5] = {
  {0b111, 0b101, 0b101, 0b101, 0b111}, {0b010, 0b110, 0b010, 0b010, 0b111}, {0b111, 0b001, 0b111, 0b100, 0b111},
  {0b111, 0b001, 0b111, 0b001, 0b111}, {0b101, 0b101, 0b111, 0b001, 0b001}, {0b111, 0b100, 0b111, 0b001, 0b111},
  {0b111, 0b100, 0b111, 0b101, 0b111}, {0b111, 0b001, 0b001, 0b001, 0b001}, {0b111, 0b101, 0b111, 0b101, 0b111},
  {0b111, 0b101, 0b111, 0b001, 0b111},
};
const uint8_t BIG[4][7] = {             // 倒數用的大數字 1、2、3（5×7）
  {0, 0, 0, 0, 0, 0, 0},
  {0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110},
  {0b01110, 0b10001, 0b00001, 0b00010, 0b00100, 0b01000, 0b11111},
  {0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110},
};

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
int zoneOf(int x, int y) {              // 這一格屬於哪一格顏色（中間 4×4 是炸彈，回 -1）
  if (x >= 2 && x <= 5 && y >= 2 && y <= 5) return -1;
  return (y < 4 ? 0 : 2) + (x < 4 ? 0 : 1);
}
bool listed(const GameMsg& g, uint16_t id) {
  for (int i = 0; i < g.count && i < MAX_PLAYERS; i++) if (g.ids[i] == id) return true;
  return false;
}

// ───── 畫圖：全部經過 px()，照 TURN 轉正再點亮 ─────
void px(int x, int y, Color c) {
  if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
#ifdef __EMSCRIPTEN__
  const int q = 0;                      // 網頁預覽一律畫正的
#else
  const int q = Q;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
void fillAll(Color c) { for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) px(x, y, c); }
void zoneFill(int z, float k) {
  Color c = dim(ZONE_C[z], k);
  for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) if (zoneOf(x, y) == z) px(x, y, c);
}
void border(Color c) { for (int i = 0; i < 8; i++) { px(i, 0, c); px(i, 7, c); px(0, i, c); px(7, i, c); } }
void ringPart(float frac, Color c) {    // 外圈從左上角順時針亮 frac 那麼多
  int n = (int)ceilf(28 * frac);
  for (int i = 0; i < n && i < 28; i++) {
    if (i < 8) px(i, 0, c);
    else if (i < 15) px(7, i - 7, c);
    else if (i < 22) px(21 - i, 7, c);
    else px(0, 28 - i, c);
  }
}
void digit3(int d, int x0, int y0, Color c) {
  for (int r = 0; r < 5; r++) for (int b = 0; b < 3; b++) if (DIGITS[d][r] & (4 >> b)) px(x0 + b, y0 + r, c);
}
void bigDigit(int d, int x0, int y0, Color c) {
  for (int r = 0; r < 7; r++) for (int b = 0; b < 5; b++) if (BIG[d][r] & (16 >> b)) px(x0 + b, y0 + r, c);
}
void drawCount(int n, Color c) {
  if (n < 10) digit3(n, 2, 2, c);
  else { digit3(n / 10 % 10, 1, 2, c); digit3(n % 10, 4, 2, c); }
}
void checkMark(Color c) {
  const int X[7] = {1, 2, 3, 4, 5, 6, 7}, Y[7] = {3, 4, 5, 4, 3, 2, 1};
  for (int i = 0; i < 7; i++) px(X[i], Y[i], c);
}
void crossMark(Color c) { for (int i = 0; i < 8; i++) { px(i, i, c); px(7 - i, i, c); } }
void hints(Color c) { px(0, 2, c); px(0, 3, c); px(7, 2, c); px(7, 3, c); }   // 對著左右兩邊按鈕的位置
void ripple(float t, Color c) {         // 從中間一圈一圈往外擴
  float ph = fmodf(t, 0.8f) / 0.8f;
  int rd2 = 3 + 2 * (int)(ph * 3);
  Color cc = dim(c, 0.45f * (1 - ph) + 0.1f);
  for (int y = 0; y < 8; y++)
    for (int x = 0; x < 8; x++) {
      int d2 = max(abs(2 * x - 7), abs(2 * y - 7));
      if (d2 == rd2) px(x, y, cc);
    }
}
void drawBomb(float t, int stage, int dx, int dy) {   // stage：0 還很久、1 過一半、2 快爆了
  Color c = dim(BOMB_C, 0.5f);
  if (stage == 1 && fmodf(t, 1.0f) >= 0.5f) c = dim(WARN_C, 0.95f);
  if (stage == 2) c = fmodf(t, 0.25f) < 0.125f ? DANGER_C : dim(DANGER_C, 0.12f);
  for (int i = 0; i < 12; i++) px(BOMB_X[i] + dx, BOMB_Y[i] + dy, c);
  int k = (int)(t * (stage == 2 ? 26 : 13));   // 引信的火花
  px(5 + dx, 2 + dy, dim(h01(k, 7) < 0.5f ? SPARK_C : WARN_C, 0.65f + 0.35f * h01(k, 11)));
}
void drawBoom(float e) {                // 爆炸後第 e 秒
  if (e < 0.1f) { fillAll(WHITE); return; }
  if (e < 0.6f) {                       // 火球從中間炸開
    float rd = fmaxf((e - 0.1f) / 0.5f * 6.2f, 0.01f);
    for (int y = 0; y < 8; y++)
      for (int x = 0; x < 8; x++) {
        float d = hypotf(x - 3.5f, y - 3.5f) / rd;
        if (d <= 1) px(x, y, dim(d < 0.35f ? HOT_C : (d < 0.7f ? WARN_C : DANGER_C), 1 - 0.3f * d));
      }
    return;
  }
  if (e < 1.6f) {                       // 火星慢慢熄掉
    float p = (e - 0.6f) / 1.0f;
    int k = (int)(e / 0.08f);
    for (int i = 0; i < 64; i++)
      if (h01(i, k) < 0.55f * (1 - p)) px(i % 8, i / 8, dim(h01(i, k + 99) < 0.5f ? DANGER_C : WARN_C, 0.25f + 0.7f * h01(i, k + 7) * (1 - p)));
    return;
  }
  float p = (e - 1.6f) / 0.6f;          // 冒煙
  int k = (int)(e / 0.12f);
  for (int i = 0; i < 64; i++) {
    int x = i % 8, y = i / 8;
    if (h01(x * 13 + y + k, 3) < 0.25f * (1 - p)) px(x, y, dim(SMOKE_C, 0.3f * (1 - p)));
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
void drawJoined(float now, const GameMsg& g, float gAt) {
  if (now - joinAt < 0.6f) { checkMark(CHECK_C); return; }
  float left = g.left / 100.0f - (now - gAt), total = fmaxf(g.total / 100.0f, 0.01f);
  ringPart(constrain(left / total, 0, 1), dim(WHITE, 0.4f));
  drawCount(g.count, dim(WHITE, 0.9f));
}
void drawHold(float now) {
  float e = now - holdT0;
  int st = bombStage(now);
  if (hold == H_ARRIVE) {               // 整片閃白，炸彈掉進中間
    if (e < 0.1f) { fillAll(dim(WHITE, 0.85f)); return; }
    int dy = 0;
    if (e < 0.35f) { float p = (e - 0.1f) / 0.25f; dy = -(int)roundf(6 * (1 - p * p)); }
    drawBomb(now, st, 0, dy);
  } else if (hold == H_SHOW) {          // 四格暗著，亮哪格記哪格
    drawBomb(now, st, 0, 0);
    float step = noteOn + noteGap;
    int i = (int)(e / step);
    if (i < seqN && e - i * step < noteOn) zoneFill(seqZ[i], 1);
  } else if (hold == H_INPUT) {         // 四格微亮＝換你按
    drawBomb(now, st, 0, 0);
    for (int z = 0; z < 4; z++) zoneFill(z, ZONE_DIM);
    if (litZ >= 0 && now < litUntil) zoneFill(litZ, 1);
  } else if (hold == H_WRONG) {         // 紅色叉叉，炸彈抖一下
    if (e < 0.45f) { if (fmodf(e, 0.22f) < 0.14f) crossMark(DANGER_C); return; }
    int dx = e < 0.75f ? ((((int)((e - 0.45f) / 0.05f)) % 2) ? 1 : -1) : 0;
    drawBomb(now, st, dx, 0);
  } else if (hold == H_DONE) {          // 四格轉兩圈，炸彈往上飛走
    if (e < 0.4f) {
      const int ROT[4] = {0, 1, 3, 2};
      zoneFill(ROT[((int)(e / 0.05f)) % 4], 1);
      drawBomb(now, st, 0, 0);
    } else if (e < 0.7f) {
      float p = (e - 0.4f) / 0.3f;
      drawBomb(now, st, 0, -(int)roundf(7 * p * p));
    } else border(dim(FRAME_C, FRAME_DIM));
  }
}
void drawScreen(float now) {
  clear();
  if (!hosting && !inGame) {
    bool invited = invHost != NO_ID && now - invAt < 1.0f;
    if (wantJoin && invited) { drawJoined(now, inv, invAt); return; }
    if (invited) {                      // 收到邀請：一圈一圈往外擴，兩邊快閃
      ripple(now, INVITE_C);
      drawBomb(now, 0, 0, 0);
      hints(dim(INVITE_C, fmodf(now, 0.32f) < 0.16f ? 1 : 0.15f));
      return;
    }
    drawBomb(now, 0, 0, 0);             // 待機：兩邊白點對著按鈕閃
    hints(dim(WHITE, fmodf(now, 1.0f) < 0.5f ? 0.85f : 0.12f));
    return;
  }
  if (boomMine && now - boomAt < BOOM_ANIM) { drawBoom(now - boomAt); return; }   // 我被炸了
  if (cur.phase == P_INVITE) { drawJoined(now, cur, curAt); return; }
  if (cur.phase == P_COUNT) {
    float e = COUNT_SEC - (cur.left / 100.0f - (now - curAt));
    int d = e < 0.7f ? 3 : (e < 1.4f ? 2 : (e < 2.1f ? 1 : 0));
    if (d > 0) bigDigit(d, 1, 0, dim(WHITE, 0.95f));
    else for (int z = 0; z < 4; z++) zoneFill(z, 1);
    return;
  }
  if (cur.phase == P_BOOM) {            // 別人被炸：外框閃三下紅
    float e = now - boomAt;
    if (!boomMine && e < 0.75f) { if (fmodf(e, 0.25f) < 0.15f) border(DANGER_C); return; }
    border(dim(FRAME_C, FRAME_DIM));
    return;
  }
  if (cur.phase == P_PLAY && hold != H_NONE) { drawHold(now); return; }
  border(dim(FRAME_C, FRAME_DIM));     // 沒拿炸彈：只亮外框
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
