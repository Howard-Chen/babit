// 音高闖關
// @desc 對著燈板唱歌：球跟著音高上下、變顏色，木板推過來時要待在黑縫裡才過得去。按任何一顆按鈕開始。
// @loop 3
const int TURN = 0;                 // 方向：USB 朝左 0、上 90、右 180、下 270
const float BRIGHT = 0.075f;        // 燈板亮度，調高只有接充電器才變亮
const int WALLS = 7;                // 一局幾面木板（1～9）
const int CHANNEL = 10;             // 木板（黑縫通道）長幾格（4～16）
const float APPROACH_SEC = 4.5f;    // 木板從右邊出現到碰到球幾秒：慢慢靠近，先看到黑縫在哪、對好音高
const float PASS_SEC = 1.2f;        // 碰到球之後加速推過去：要撐住音幾秒，越短越容易
const float SOUND_LEVEL = 0.5f;     // 多大聲才聽 0～1，越小越敏感
const bool REF_TONE = true;         // 每面牆先用蜂鳴器唱一次那個音
const float REF_VOLUME = 1.0f;      // 出題音的音量 0～1（1＝100%）；過關、撞上的音效維持預設 0.5
const int VOICE = 0;                // 唱哪個八度：0＝自動（開口時聽你唱在哪個八度，男生、女生都能玩）、4＝只算出題音那一組（Re4～高音 Do5）、3＝只算低一組（Re3～Do4）

#define PANEL 16
#include "BatoPixel.h"

#ifndef NOTE_C7                            // 舊版工具沒有蜂鳴器：不出聲的替身
#define NOTE_C6 1047
#define NOTE_C7 2093
#define NOTE_D7 2349
#define NOTE_E7 2637
#define NOTE_F7 2794
#define NOTE_G7 3136
#define NOTE_A7 3520
#define NOTE_B7 3951
#define NOTE_C8 4186
struct QuietBuzzer { void beep(float, float) {} void off() {} };
QuietBuzzer buzzer;
#endif
#ifndef BP_BTN3_PIN                        // 舊版工具沒有按鈕 3、4
struct NoButton { bool clicked() const { return false; } };
NoButton button3, button4;
#endif

struct C3 { float r, g, b; };
struct Spark { float x, y, vx, vy, life; C3 c; };

// ───── 顏色 ─────
const C3 TONE_C[7] = {{255, 120, 0}, {255, 210, 0}, {40, 220, 60}, {0, 200, 220},
                      {50, 90, 255}, {190, 60, 255}, {255, 40, 40}};   // 由下往上：Re 橘、Mi 黃、Fa 綠、Sol 青、La 藍、Si 紫、高音 Do 紅
const char* TONE_NAME[7] = {"Re", "Mi", "Fa", "Sol", "La", "Si", "Do"};
const float TONE_HZ[7] = {293.66f, 329.63f, 349.23f, 392.0f, 440.0f, 493.88f, 523.25f};   // 出題音（D4～C5）；男生多半低一個八度唱，VOICE 0 都算對
const float SEMI[7] = {2, 4, 5, 7, 9, 11, 12};     // Re Mi Fa Sol La Si 高音 Do 各比中央 Do 高幾個半音
const C3 GRAY_C = {70, 70, 80};            // 沒在唱的球
const C3 WHITE_C = {255, 255, 255};
const C3 GOLD = {255, 200, 60};
const C3 RED_C = {255, 30, 30};
const C3 DARKRED = {110, 10, 10};

// ───── 5×7 的字（音名）─────
struct Glyph { char ch; uint8_t w; const char* row[7]; };
const Glyph FONT[] = {
  {'D', 5, {"###..", "#..#.", "#...#", "#...#", "#...#", "#..#.", "###.."}},
  {'R', 5, {"####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"}},
  {'M', 5, {"#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"}},
  {'F', 5, {"#####", "#....", "#....", "####.", "#....", "#....", "#...."}},
  {'S', 4, {".###", "#...", "#...", ".##.", "...#", "...#", "###."}},   // S、o 窄一點：Sol 才放得進 10 格的木板
  {'L', 5, {"#....", "#....", "#....", "#....", "#....", "#....", "#####"}},
  {'o', 3, {"...", "...", ".#.", "#.#", "#.#", "#.#", ".#."}},
  {'e', 4, {"....", "....", ".##.", "#..#", "####", "#...", ".###"}},
  {'a', 4, {"....", "....", ".##.", "...#", ".###", "#..#", ".###"}},
  {'i', 1, {"#", ".", "#", "#", "#", "#", "#"}},
  {'l', 1, {"#", "#", "#", "#", "#", "#", "#"}},
  {'0', 5, {".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."}},
  {'1', 5, {"..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."}},
  {'2', 5, {".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"}},
  {'3', 5, {"#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."}},
  {'4', 5, {"...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."}},
  {'5', 5, {"#####", "#....", "####.", "....#", "....#", "#...#", ".###."}},
  {'6', 5, {"..##.", ".#...", "#....", "####.", "#...#", "#...#", ".###."}},
  {'7', 5, {"#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."}},
  {'8', 5, {".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."}},
  {'9', 5, {".###.", "#...#", "#...#", ".####", "....#", "...#.", ".##.."}},
  {'/', 3, {"..#", "..#", ".#.", ".#.", ".#.", "#..", "#.."}},
  {'>', 4, {"#...", "##..", "###.", "####", "###.", "##..", "#..."}},   // 播放鍵：待機時提示按按鈕開始
};
const int FONT_N = sizeof(FONT) / sizeof(FONT[0]);
const int NWALL = WALLS < 1 ? 1 : (WALLS > 9 ? 9 : WALLS);

// ───── 狀態 ─────
enum { IDLE, INTRO, RUN, RESULT, SCORE };
int state = IDLE;
const int BW = CHANNEL < 4 ? 4 : (CHANNEL > 16 ? 16 : CHANNEL);   // 木板寬幾格（音名放得下才印）
const int BX = 2;                          // 球在第幾行（左邊，木板從右邊推過來）
float boardX = 16;                         // 木板左邊現在在第幾行（有小數，移動才平滑）
float offT = 0;                            // 木板經過時，球偏出黑縫多久了
float stT = 0;                             // 這個階段過了幾秒
int wallI = 0;                             // 第幾面牆
int note = 0;                              // 這面牆要唱的音（0＝Re…6＝高音 Do）
int order[7] = {0, 1, 2, 3, 4, 5, 6};      // 出題順序（七個音洗牌）
bool okAt[32];                             // 每一面牆有沒有過
bool lastOk = false;
uint8_t wmask[16][16];                     // 木板（用前 BW 行）：0＝板面、1＝黑縫（挖空）、2＝黑字
float ballP = -0.5f;                       // 球的高度（0＝Re…6＝高音 Do）
bool singing = false;
bool micOn = false;                        // 有麥克風在聽（沒有就用旋鈕代替唱歌）
float voiceHold = 0;                       // 聲音斷掉後再撐一下，不會一閃一閃
float muteT = 0;                           // 蜂鳴器在響：這段時間不聽（不然聽到的是蜂鳴器）
float pHist[5];                            // 最近五格量到的音（離中央 Do 幾個半音，取中間值）
int pN = 0;
int voiceOct = 0;                          // 這一句唱在哪個八度（0＝跟出題音同一組、-1＝低一組）：開口時決定，唱到一半不換
bool inRange = true;                       // 唱的音在範圍裡；太低、太高都不算任何一個音
float gapT = 0;                            // 聽不到聲音多久了（短短斷一下不用重新聽）
Spark sp[20];
int spN = 0;
C3 fb[16][16];
float lastSec = 0;

C3 mixC(C3 a, C3 b, float k) { return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k}; }
C3 mulC(C3 a, float k) { return {a.r * k, a.g * k, a.b * k}; }
int toByte(float v) { return v < 0 ? 0 : (v > 255 ? 255 : (int)(v + 0.5f)); }

// ───── 畫圖 ─────
void setPx(int x, int y, C3 c, float a) {          // 蓋上一格（a＝蓋多少）
  if (x < 0 || y < 0 || x >= 16 || y >= 16 || a <= 0) return;
  if (a > 1) a = 1;
  fb[y][x] = mixC(fb[y][x], c, a);
}
void addPx(int x, int y, C3 c, float k) {          // 加亮一格
  if (x < 0 || y < 0 || x >= 16 || y >= 16 || k <= 0) return;
  fb[y][x].r += c.r * k; fb[y][x].g += c.g * k; fb[y][x].b += c.b * k;
}
void turnDot(int x, int y, Color c) {              // 照燈板的方向（TURN）轉正再點亮
#ifdef __EMSCRIPTEN__
  const int q = 0;                                 // 網頁預覽一律畫正的
#else
  const int q = ((TURN % 360 + 360) % 360) / 90;
#endif
  if (q == 1) { int t = x; x = y; y = WIDTH - 1 - t; }
  else if (q == 2) { x = WIDTH - 1 - x; y = HEIGHT - 1 - y; }
  else if (q == 3) { int t = x; x = WIDTH - 1 - y; y = t; }
  dot(x, y, c);
}
int glyphAt(char ch) {
  for (int i = 0; i < FONT_N; i++) if (FONT[i].ch == ch) return i;
  return -1;
}
int wordWidth(const char* s) {
  int w = -1;
  for (; *s; s++) { int g = glyphAt(*s); if (g >= 0) w += FONT[g].w + 1; }
  return w < 0 ? 0 : w;
}
void drawWord(const char* s, int x0, int y0, C3 c) {   // 畫字（color）；c.r < 0 表示寫進牆的黑字
  for (; *s; s++) {
    int g = glyphAt(*s);
    if (g < 0) continue;
    for (int r = 0; r < 7; r++)
      for (int k = 0; k < FONT[g].w; k++)
        if (FONT[g].row[r][k] == '#') {
          int x = x0 + k, y = y0 + r;
          if (c.r < 0) { if (x >= 0 && x < 16 && y >= 0 && y < 16) wmask[y][x] = 2; }
          else setPx(x, y, c, 1);
        }
    x0 += FONT[g].w + 1;
  }
}
void buildBoard(int k) {                           // 木板：整片是這個音的顏色，黑縫四格高（橫的整排挖空），黑字印在比較大的那一塊
  int a = 12 - 2 * k, b = 16 - 2 * k;
  for (int y = 0; y < 16; y++)
    for (int x = 0; x < 16; x++) wmask[y][x] = (y >= a && y < b) ? 1 : 0;
  int up = a < 0 ? 0 : a, down = 16 - (b > 16 ? 16 : b);
  int ty = up >= down ? (up - 7) / 2 : b + (down - 7) / 2;
  if (ty < 0) ty = 0;
  if (wordWidth(TONE_NAME[k]) <= BW) drawWord(TONE_NAME[k], (BW - wordWidth(TONE_NAME[k])) / 2, ty, {-1, 0, 0});
}
void drawBoard(float x0, C3 col) {                 // 從右邊推過來的木板：x0＝木板左邊在第幾行
  const int n = 4;
  for (int y = 0; y < 16; y++)
    for (int x = 0; x < 16; x++) {
      int wall = 0, ink = 0;
      for (int s = 0; s < n; s++) {
        float X = x + (s + 0.5f) / n - x0;
        if (X < 0 || X >= BW) continue;
        uint8_t m = wmask[y][(int)X];
        if (m == 0) wall++;
        else if (m == 2) ink++;
      }
      if (wall + ink) setPx(x, y, mulC(col, wall / (float)(wall + ink)), (wall + ink) / (float)n);
    }
}
int nearestNote() { int k = (int)roundf(ballP); return k < 0 ? 0 : (k > 6 ? 6 : k); }
C3 ballColor() {                                   // 灰＝沒聽到、白＝聽到了但太低或太高、其他＝唱到的那個音
  if (!singing) return GRAY_C;
  return inRange ? TONE_C[nearestNote()] : WHITE_C;
}
void drawBall(C3 c) {                              // 球（2×2）在左邊，高度跟著音高；第 k 個音在第 13-2k、14-2k 排
  float top = 13 - 2 * ballP;
  for (int y = 0; y < 16; y++) {
    float cover = fminf(y + 1, top + 2) - fmaxf(y, top);
    setPx(BX, y, c, cover);
    setPx(BX + 1, y, c, cover);
  }
}
void burst(float x, float y) {                     // 過關的星光
  spN = 0;
  for (int i = 0; i < 16; i++) {
    float a = random(628) / 100.0f, v = 5 + random(60) / 10.0f;
    sp[spN++] = {x, y, cosf(a) * v, sinf(a) * v, 0.6f, i % 2 ? GOLD : WHITE_C};
  }
}
void sparks(float dt) {
  for (int i = 0; i < spN; i++) {
    sp[i].x += sp[i].vx * dt; sp[i].y += sp[i].vy * dt; sp[i].life -= dt;
    if (sp[i].life > 0) addPx((int)roundf(sp[i].x), (int)roundf(sp[i].y), sp[i].c, sp[i].life / 0.6f);
  }
}

// ───── 聽音高 ─────
float posOf(float n) {                             // 離中央 Do 幾個半音 → 高度：0＝Re…6＝高音 Do；出了 -0.5～6.5 就是太低或太高
  if (n <= SEMI[0]) return (n - SEMI[0]) / 2;      // 比 Re 低：往下一格算一個全音
  for (int k = 0; k < 6; k++) if (n <= SEMI[k + 1]) return k + (n - SEMI[k]) / (SEMI[k + 1] - SEMI[k]);
  return 6 + (n - SEMI[6]) / 2;                    // 比高音 Do 高
}
int pickOct(float n) {                             // 開口時：唱的音離哪一組最近（男生自然低一個八度唱，女生、小孩跟出題音同一組）
  if (VOICE == 3) return -1;
  if (VOICE == 4) return 0;
  float t = (state == INTRO || state == RUN) ? SEMI[note] : 7;   // 出題中跟要唱的音比，待機跟 Sol 比
  return (int)floorf((n - t) / 12 + 0.5f);
}
float medianOf(const float* v, int n) {            // 前 n 個數（3～5 個）的中間值
  float s[5];
  for (int i = 0; i < n; i++) {
    float x = v[i];
    int j = i;
    while (j > 0 && s[j - 1] > x) { s[j] = s[j - 1]; j--; }
    s[j] = x;
  }
  return n % 2 ? s[n / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
void listen(float dt) {                            // 聽聲音：球的高度、有沒有在唱
#ifdef BP_PITCH_MIN_HZ
  micOn = audio.ready();
  float hz = micOn ? audio.pitch() : 0;
#else
  micOn = false;                                   // 舊版工具聽不了音高
  float hz = 0;
#endif
  if (!micOn) {                                      // 沒有麥克風（或舊版工具）：用旋鈕代替唱歌
    float p = knob.value() * 7 - 0.5f;
    ballP += (p - ballP) * fminf(1.0f, dt * 15);
    singing = true;
    inRange = true;
    return;
  }
  if (muteT > 0) { muteT -= dt; hz = 0; }
  if (hz > 0) {
    pHist[pN % 5] = 12 * log2f(hz / 261.63f);      // 離中央 Do 幾個半音
    pN++;
    gapT = 0;
    if (pN >= 3) {                                 // 聽到三格就開始動；最近五格取中間值，偶爾幾格量錯（差一個八度）不會亂跳
      float n = medianOf(pHist, pN < 5 ? pN : 5);
      if (pN == 3) voiceOct = pickOct(n);          // 開口：決定這一句唱在哪一組，唱到停之前不換（Do 不會上下跳）
      float p = posOf(n - 12 * voiceOct);
      inRange = p >= -0.5f && p <= 6.5f;
      if (!inRange) p = p < 0 ? -0.5f : 6.5f;      // 太低、太高（一句唱到一半跳八度也是）：球卡在最下面或最上面，變白
      if (!singing || fabsf(p - ballP) > 1.5f) ballP = p;
      else ballP += (p - ballP) * fminf(1.0f, dt * 12);
      voiceHold = 0.25f;
    }
  } else {
    gapT += dt;
    if (voiceHold > 0) voiceHold -= dt;
    else if (gapT > 0.1f) pN = 0;                  // 停了一陣子（0.1 秒以上）：下次重新聽
  }
  singing = voiceHold > 0;
  if (!singing) ballP = fmaxf(-0.5f, ballP - dt * 2);   // 沒在唱：球變灰、慢慢沉到最下面
}

// ───── 一局 ─────
void beepAt(float hz, float sec, float vol) {      // 蜂鳴器響一聲，vol＝音量 0～1（函式庫沒設定是 0.5）
#ifdef BP_BUZZ_VOLUME
  buzzer.volume(vol);
#endif
  buzzer.beep(hz, sec);
}
void nextWall() {
  note = order[wallI % 7];
  buildBoard(note);
  state = INTRO; stT = 0;
  if (REF_TONE) { beepAt(TONE_HZ[note], 0.7f, REF_VOLUME); muteT = 0.85f; }   // 低的音比較小聲：出題音預設開最大聲
}
void startGame() {
  for (int i = 6; i > 0; i--) { int j = random(i + 1), t = order[i]; order[i] = order[j]; order[j] = t; }
  wallI = 0;
  spN = 0;
  nextWall();
}
int gotN() {                                       // 這一局唱對幾面
  int n = 0;
  for (int i = 0; i < NWALL; i++) n += okAt[i];
  return n;
}
void finish(bool ok) {                             // 木板整片過去（過關）或撞上（球偏出黑縫）
  lastOk = ok;
  if (wallI < 32) okAt[wallI] = lastOk;
  state = RESULT; stT = 0;
  if (lastOk) { burst(BX + 1.0f, 14 - 2 * ballP); beepAt(NOTE_C8, 0.12f, 0.5f); }
  else beepAt(NOTE_C6, 0.3f, 0.5f);
  muteT = 0.35f;
}

float boardAt(float t) {                           // 木板左邊在第幾行（有小數）：先慢慢靠近到碰到球，再用 0.3 秒加速、快快推過去
  const float a = APPROACH_SEC > 0.5f ? APPROACH_SEC : 0.5f, r = 0.3f;
  const float pass = PASS_SEC > r ? PASS_SEC : r;
  const float d1 = 16 - (BX + 2), d2 = BW + 2;                         // 靠近、經過各要走幾格
  const float v1 = d1 / a, v2 = (d2 - v1 * r / 2) / (pass - r / 2);    // 慢速、快速（加速那 0.3 秒也算在 PASS_SEC 裡）
  if (t < a) return 16 - v1 * t;
  t -= a;
  if (t < r) return BX + 2 - v1 * t - (v2 - v1) * t * t / (2 * r);
  return BX + 2 - (v1 + v2) * r / 2 - v2 * (t - r);
}

void setup() {
  begin();
#ifdef __EMSCRIPTEN__
  brightness(0.45f);                               // 網頁預覽：0.075 暗到看不清楚，固定用 0.45
#else
  brightness(BRIGHT);
#endif
  audio.sensitivity(1 - SOUND_LEVEL);              // 麥克風靈敏度：SOUND_LEVEL 越小，小聲也聽得到
}

void loop() {
  float now = seconds();
  float dt = fminf(0.1f, fmaxf(0.0f, now - lastSec));
  lastSec = now;
  stT += dt;
  listen(dt);
  if (button1.clicked() || button2.clicked() || button3.clicked() || button4.clicked()) startGame();   // 任何一顆按鈕：開始（玩到一半按＝重來）

  for (int y = 0; y < 16; y++)
    for (int x = 0; x < 16; x++) fb[y][x] = {0, 0, 0};
  C3 bc = ballColor();
  if (state == IDLE) {                             // 待機：球跟著你的聲音；沒在唱（或沒有麥克風）的時候閃播放鍵，提示按按鈕開始
    if ((!singing || !micOn) && fmodf(now, 1.0f) < 0.6f) drawWord(">", 6, 4, mulC(WHITE_C, 0.6f));
    drawBall(bc);
  } else if (state == INTRO) {                     // 出題：大字＋蜂鳴器唱一次
    drawWord(TONE_NAME[note], (16 - wordWidth(TONE_NAME[note])) / 2, 4, TONE_C[note]);
    drawBall(bc);
    if (stT > 1.0f) { state = RUN; stT = 0; offT = 0; }
  } else if (state == RUN) {                       // 木板從右邊慢慢靠近（先對好音高），碰到球就加速推過去：經過球的時候，球要一直待在黑縫裡（顏色跟木板一樣）
    boardX = boardAt(stT);
    drawBoard(boardX, TONE_C[note]);
    drawBall(bc);
    bool over = boardX < BX + 2 && boardX + BW > BX;
    if (over && !(singing && inRange && nearestNote() == note)) offT += dt;
    else offT = 0;
    if (offT > 0.15f) finish(false);               // 偏出黑縫超過 0.15 秒：撞上
    else if (boardX + BW <= BX) finish(true);      // 整片木板過去了：過關
  } else if (state == RESULT) {
    if (lastOk) {
      drawBall(bc);
    } else {                                       // 撞上：木板停在那裡變暗紅、球紅白閃
      if (stT < 0.5f) drawBoard(boardX, mixC(TONE_C[note], DARKRED, 0.7f));
      drawBall(((int)(stT * 8)) % 2 ? WHITE_C : RED_C);
    }
    if (stT > 0.7f) {
      wallI++;
      if (wallI < NWALL) nextWall();
      else {
        state = SCORE; stT = 0;
        if (gotN() == NWALL) { burst(7.5f, 7.5f); beepAt(NOTE_C8, 0.4f, 0.5f); }   // 全對：星光＋高音
        else beepAt(NOTE_G7, 0.3f, 0.5f);
        muteT = 0.5f;
      }
    }
  } else if (state == SCORE) {                     // 結算：大大的「唱對幾面／總共幾面」，例如 5/7
    char a[2] = {(char)('0' + gotN()), 0}, b[3] = {'/', (char)('0' + NWALL), 0};
    int x0 = (16 - (6 + wordWidth(b))) / 2;
    drawWord(a, x0, 4, GOLD);
    drawWord(b, x0 + 6, 4, mulC(WHITE_C, 0.35f));
    if (stT > 4) state = IDLE;
  }
  sparks(dt);

  for (int y = 0; y < 16; y++)
    for (int x = 0; x < 16; x++) turnDot(x, y, rgb(toByte(fb[y][x].r), toByte(fb[y][x].g), toByte(fb[y][x].b)));
  show();
}
