// 忍者對決配對版
// @desc 兩個人各拿一片 8×8 燈板配成一組，紅忍者對藍忍者：上面的按鈕射飛鏢、下面的按鈕蹲下閃躲，飛鏢從一片飛到另一片
// 一定要兩片配對才能玩，一組只有兩個人。板子轉成 USB 朝下玩（TURN = 270）：上面兩顆＝射飛鏢、下面兩顆＝蹲下（左右兩顆一樣）。
// 配對（跟炸彈傳傳樂一樣）：待機時左右兩邊同時各按一顆＝發起邀請，這一片當紅忍者；最上面那條是邀請剩下的時間，再按一次取消。
//   別的燈板看到邀請（一圈一圈往外擴、兩邊快閃橘色），左右各按一顆就加入，當藍忍者。
//   兩片配好就不再收別人，晚一步加入的會打叉、回到待機。兩片同時發起：編號小的當紅忍者，另一片自動加入它。
// 配好之後：紅忍者的燈板放左邊、藍忍者的放右邊，並排靠在一起。忍者頭上的箭頭在閃＝按蹲下；
//   兩邊各按一下蹲下（忍者蹲著、箭頭變成自己的顏色＝準備好了），就倒數 3、2、1 開打。
// 飛鏢飛在頭的高度：蹲下就從頭上飛過去。蹲下的按鈕按住就一直蹲，放開就站起來。
//   每按一下射飛鏢就射一支。蹲著的時候按射飛鏢不算：要先放開蹲下，再按才會射（不能一直蹲著射）。
// 每人手上最多 AMMO 支飛鏢，射掉了每 RELOAD 秒補一支；沒有飛鏢時按射飛鏢，飛鏢數會閃紅。
// 每人 LIFE 格生命，被打中扣一格，先扣光的人輸。每打中一次，飛鏢再快一點。
//   畫面最上面是自己的生命（扣掉的變灰色），下面的白點是手上的飛鏢。
// 結算之後回到開始畫面，同一組可以一直玩。開始畫面左右各按住一顆 LEAVE_SEC 秒（第 2 排的長條填滿）＝拆掉這一組，兩片都回到待機。
// 另一片關機或離太遠，LOST_SEC 秒收不到就回到待機；玩到一半 IDLE_BACK 秒沒人按，回到開始畫面。
// 生命和飛鏢速度照紅忍者那一片的設定；手上幾支飛鏢、多久補一支，各用自己那一片的。
// 網頁預覽沒有第二片可以配對，只看得到待機和邀請的畫面；預覽按任何一顆就等於左右一起按。
#define PANEL 8
#define LINK "ninja"                    // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

// ───── 可以調的數字 ─────
const int TURN = 270;                   // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.2f;              // 整面亮度 0–1：覺得太暗就調大
const int LIFE = 3;                     // 每人幾格生命（2～6；建議 3 格以內），被打中扣一格
const int AMMO = 5;                     // 每人手上最多幾支飛鏢（1～6）
const float RELOAD = 1.2f;              // 幾秒補一支飛鏢
const float STAR_SPEED = 14;            // 飛鏢每秒飛幾格（兩片並排共 16 格寬，出手到碰到對方 11.5 格）
const float SPEED_UP = 0.03f;           // 每打中一次（不管誰被打中），飛鏢再快幾成
const float THROW_GAP = 0.08f;          // 連按的時候，兩支飛鏢之間隔幾秒（每按一下都會射，只是排隊一支一支出去）
const float INVITE_SEC = 30;            // 發起邀請後，等幾秒沒人加入就取消
const float LEAVE_SEC = 3;              // 開始畫面左右各按住一顆幾秒，拆掉這一組
const float LOST_SEC = 3;               // 幾秒收不到另一片，就回到待機
const float IDLE_BACK = 20;             // 玩到一半幾秒沒人按，回到開始畫面

const int LIFE_N = LIFE < 2 ? 2 : (LIFE > 6 ? 6 : LIFE);
const int AMMO_N = AMMO < 1 ? 1 : (AMMO > 6 ? 6 : AMMO);
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
// 依板子的方向，左邊、右邊各是哪兩顆按鈕：{上面那顆（射飛鏢）, 下面那顆（蹲下）}
const int BTN[4][2][2] = {{{1, 3}, {2, 4}}, {{3, 4}, {1, 2}}, {{4, 2}, {3, 1}}, {{2, 1}, {4, 3}}};
const int FIELD = 2 * WIDTH;            // 兩片並排的場地有幾格寬：紅忍者那片是 0–7、藍忍者那片是 8–15
const int NW = 2, NS = 4, ND = 2;       // 忍者 2 格寬、站著 4 格高、蹲下 2 格高
const int FEET = HEIGHT - 1;            // 忍者的腳踩在第幾排
const int STAR_Y = FEET - ND;           // 飛鏢飛在第幾排：站著會打到，蹲下就從頭上飛過
const int NX[2] = {0, FIELD - NW};      // 紅、藍忍者最左邊在場地的第幾欄（各站在自己那片的最外側）
const float FRONT[2] = {NX[0] + NW - 0.5f, NX[1] - 0.5f};   // 飛鏢飛到這裡就碰到忍者
const int HANDX[2] = {NX[0] + NW, NX[1] - 1};               // 出手的那一格
const int ARROW_Y = FEET - NS - 1;      // 開始畫面：忍者頭上的箭頭在第幾排
const int NUM_X[2] = {3, 2};            // 倒數、結算的數字：紅那片從第 3 欄、藍那片從第 2 欄開始畫

// ───── 顏色與造型 ─────
const Color BODY[2] = {rgb(230, 30, 30), rgb(30, 90, 255)};      // 紅忍者、藍忍者
const Color BAND[2] = {rgb(255, 150, 150), rgb(150, 200, 255)};  // 頭巾
const Color LOST = rgb(45, 45, 45);                              // 扣掉的生命：灰色
const Color INVITE_C = rgb(255, 180, 0);                         // 邀請：橘色
const Color CHECK_C = rgb(40, 220, 80);                          // 加入了：綠色打勾
// 面向右的樣子（藍忍者左右顛倒）：C 身體、H 頭巾、W 眼睛、'.' 不畫
const char* const STAND_S[4] = {"HH", "CW", "CC", "C."};
const char* const DUCK_S[2] = {"HH", "CW"};
const uint8_t TINY[10][5] = {           // 3 寬 5 高的數字（每排 3 個位元，4＝最左）
  {7, 5, 5, 5, 7}, {2, 6, 2, 2, 7}, {7, 1, 7, 4, 7}, {7, 1, 7, 1, 7}, {5, 5, 7, 1, 1},
  {7, 4, 7, 1, 7}, {7, 4, 7, 5, 7}, {7, 1, 1, 2, 2}, {7, 5, 7, 5, 7}, {7, 5, 7, 1, 7}};
const int SONG[] = {NOTE_C7, NOTE_E7, NOTE_G7, NOTE_C8};   // 贏的那一片唱的小旋律
const float SONG_SEC[] = {0.12f, 0.12f, 0.12f, 0.4f};

// ───── 兩片之間約好的（兩片要用同一份程式） ─────
const uint16_t NO_ID = 0xFFFF;          // 沒有人
enum { K_HOST = 1, K_JOIN = 2, K_GUEST = 3, K_LEAVE = 4 };   // 封包：紅忍者那片（邀請、進度）、要加入、藍忍者那片、拆掉這一組
enum { P_INVITE, P_LOBBY, P_COUNT, P_READY, P_FIGHT, P_HIT, P_WIN };   // 邀請中、開始畫面、倒數、每回合開打前、對打、被打中、結算
struct NinjaMsg {                       // 每一種封包都用同一個格式，每秒 20 包（有事的時候馬上送）
  uint8_t kind, phase, roundNo, lifeMax;   // 種類；紅忍者那片：進度、第幾回合、生命幾格
  uint8_t life[2], hitWho, winner;      // 紅忍者那片：兩邊剩幾格、誰被打中、誰贏（255＝沒有）
  uint16_t session, other;              // 這一組的號碼（發起邀請時隨機取）；對方是誰
  uint16_t phaseMs, speed;              // 紅忍者那片：這個階段開始多久了（毫秒）、飛鏢速度（×100）
  uint8_t ready, wantGo, holding, pressN;   // 準備好了、開打前按了射飛鏢、正按著蹲下、按了幾下（只看有沒有變）
  uint8_t throwN, claimN, claimRound, pad;  // 射了幾支（只看有沒有變）；藍忍者那片：被打中幾次、在第幾回合
  uint8_t throwRound[4];                // 最近四支飛鏢：在第幾回合射的
  uint16_t throwAge[4];                 //               射出去多久了（毫秒，最新的在前面；65535＝沒有）
};

// ───── 狀態 ─────
enum { L_ALONE, L_INVITE, L_JOIN, L_PAIRED };   // 待機、我發起了邀請、我按了加入、配好了
int pairing = L_ALONE;
bool isHost = false;                    // 配好了：true＝我是紅忍者（管進度的那一片）
int me = 0;                             // 我是哪一邊：0 紅（左邊那片）、1 藍（右邊那片）
uint16_t partner = NO_ID, session = 0;
float inviteEnd = 0, partnerAt = -100, lastSend = -100;
bool sendNow = false;                   // 有事（射飛鏢、被打中…）：這一格馬上送
uint16_t invHost = NO_ID, invSession = 0;   // 聽到的邀請（同時好幾個：編號最小的）
float invAt = -100;
float markAt = -100, pairedAt = -100;   // 打勾（加入了）、打叉（晚了一步）、配好了的時間
bool markOk = true;
uint16_t leaveSession = 0, leavePartner = NO_ID;
float leaveUntil = -100;                // 拆掉這一組：這之前一直告訴對方
bool bothPrev = false, leaveArmed = false;
float pairHold = 0;                     // 開始畫面左右各按住多久了
bool peerInit = false, peerReady = false, peerWantGo = false, peerHolding = false, peerPressed = false;
uint8_t peerThrowN = 0, peerClaimN = 0, peerPressN = 0;

int phase = P_INVITE, roundNo = 0;      // 進度：紅忍者那片自己算，藍忍者那片照收到的
float phaseStart = 0;                   // 這個階段從第幾秒開始
int life[2] = {LIFE_N, LIFE_N}, lifeMax = LIFE_N, hitWho = -1, winner = -1;
float speed = STAR_SPEED;               // 現在飛鏢每秒飛幾格（每打中一次快一點）

bool ready = false, down = false, wasDown = false, holdNow = false;   // 自己的忍者
int ammo = AMMO_N, throwQ = 0, countShown = 0;
float reloadT = 0, throwCool = 0, armT = 0, emptyT = 0, duckMin = 0, lastPress = 0;
uint8_t pressN = 0, throwN = 0, claimN = 0, claimRound = 0;
float throwT[4] = {-100, -100, -100, -100};   // 最近四支飛鏢射出去的時間
uint8_t throwR[4] = {0, 0, 0, 0};
float lastT = 0;
int songStep = -1;                      // 旋律唱到第幾個音；-1＝沒在唱
bool songRest = false;
bool clk[5], prs[5];                    // 這一格：按鈕 1–4 剛按下、按著

struct Star { float x0, t0; int dir, from; bool live, passed; };   // 位置＝x0＋dir×速度×(現在－t0)；passed＝從蹲下的忍者頭上飛過去了
Star stars[16];
struct Spark { float x, y, vx, vy, life; Color c; };
Spark sp[40];
int spN = 0;
struct Beep { float at; int hz; float len; };
Beep beepQ[8];
int beepN = 0;
NinjaMsg rx;                            // 讀封包用的空位

uint16_t myId() { return (uint16_t)link.id(); }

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
void fpx(float fx, float fy, Color c) { px((int)roundf(fx) - me * WIDTH, (int)roundf(fy), c); }   // 場地座標：只畫自己那片看得到的
void sound(int hz, float sec) { buzzer.beep(hz, sec); }
void beepAt(float at, int hz, float len) { if (beepN < 8) { beepQ[beepN].at = at; beepQ[beepN].hz = hz; beepQ[beepN].len = len; beepN++; } }

void drawNinja(int s, bool isDown, Color c, Color h, int lift) {   // 紅忍者在左邊兩欄、藍忍者在右邊兩欄
  const char* const* art = isDown ? DUCK_S : STAND_S;
  int rows = isDown ? ND : NS, top = FEET - rows + 1 - lift;
  for (int r = 0; r < rows; r++)
    for (int k = 0; k < NW; k++) {
      char ch = art[r][k];
      if (ch == '.') continue;
      px(s == 0 ? k : WIDTH - 1 - k, top + r, ch == 'C' ? c : ch == 'H' ? h : WHITE);
    }
}
void drawStar(float x, Color c, float now) {   // 飛鏢：2 格，直的、橫的輪流＝在轉
  fpx(x, STAR_Y, WHITE);
  if (((int)(now * 12)) % 2) fpx(x + 1, STAR_Y, c);
  else fpx(x, STAR_Y - 1, c);
}
void drawDigit(int d, int x0, int y0, Color c) {
  for (int r = 0; r < 5; r++)
    for (int k = 0; k < 3; k++)
      if ((TINY[d][r] >> (2 - k)) & 1) px(x0 + k, y0 + r, c);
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
    for (int x = 0; x < 8; x++)
      if (max(abs(2 * x - 7), abs(2 * y - 7)) == rd2) px(x, y, cc);
}
void burst(float x, float y, Color c, int n) {          // 火花（場地座標）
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
    fpx(sp[i].x, sp[i].y, dim(sp[i].c, sp[i].life / 0.6f));
    sp[n++] = sp[i];
  }
  spN = n;
}
void runSounds(float now) {
  for (int i = 0; i < beepN;) {
    if (now >= beepQ[i].at) { buzzer.beep(beepQ[i].hz, beepQ[i].len); beepQ[i] = beepQ[--beepN]; }
    else i++;
  }
}
void songTick() {                       // 旋律：上一個音響完才接下一個
  if (songStep < 0 || buzzer.playing()) return;
  if (songRest) { buzzer.beep(0, 0.03f); songRest = false; return; }
  if (songStep >= 4) { songStep = -1; return; }
  buzzer.beep(SONG[songStep], SONG_SEC[songStep]);
  songStep++;
  songRest = true;
}

// ───── 飛鏢 ─────
void clearStars() { for (int i = 0; i < 16; i++) stars[i].live = false; }
void resetMoves() { duckMin = throwCool = armT = emptyT = 0; throwQ = 0; }
float starX(const Star& s, float now) { return s.x0 + s.dir * speed * (now - s.t0); }
void spawnStar(int from, float t0) {
  for (int i = 0; i < 16; i++)
    if (!stars[i].live) { stars[i] = {(float)HANDX[from], t0, from == 0 ? 1 : -1, from, true, false}; return; }
}
void throwStar(float now) {
  if (ammo <= 0) return;
  spawnStar(me, now);
  ammo--;
  throwCool = THROW_GAP;
  armT = 0.15f;
  for (int i = 3; i > 0; i--) { throwT[i] = throwT[i - 1]; throwR[i] = throwR[i - 1]; }
  throwT[0] = now; throwR[0] = (uint8_t)roundNo; throwN++;   // 告訴另一片：射了一支、什麼時候射的
  sendNow = true;
  sound(NOTE_A7, 0.03f);
}

// ───── 進度：紅忍者那片換階段時，兩片都做這些事 ─────
void enterPhase(int p, int old) {
  if (p == P_LOBBY) { ready = false; clearStars(); resetMoves(); Serial.println("[忍者] 開始畫面"); }
  else if (p == P_COUNT) { ready = false; ammo = AMMO_N; reloadT = 0; clearStars(); resetMoves(); countShown = 0; }
  else if (p == P_READY) { clearStars(); resetMoves(); }
  else if (p == P_FIGHT) { if (old == P_COUNT) { clearStars(); resetMoves(); sound(NOTE_C8, 0.1f); Serial.println("[忍者] 開打"); } }
  else if (p == P_HIT && hitWho >= 0) {
    clearStars();
    if (hitWho == me) { burst(FRONT[me], STAR_Y, BODY[1 - me], 10); burst(FRONT[me], STAR_Y, WHITE, 6); }
    sound(NOTE_C6, 0.25f);
    Serial.printf("[忍者] %s忍者被打中，剩 %d 格（第 %d 回合）\n", hitWho == 0 ? "紅" : "藍", life[hitWho], roundNo);
  } else if (p == P_WIN && winner >= 0) {
    if (winner == me) { songStep = 0; songRest = false; }
    Serial.printf("[忍者] %s忍者贏了\n", winner == 0 ? "紅" : "藍");
  }
}
void setPhase(int p, float now) { int old = phase; phase = p; phaseStart = now; sendNow = true; enterPhase(p, old); }   // 只有紅忍者那片用
void hostHit(int v, float now) {        // 紅忍者那片判定：v 被打中，扣一格生命
  if (phase != P_FIGHT) return;
  life[v]--;
  hitWho = v;
  setPhase(P_HIT, now);
}
void hitMe(float now) {                 // 飛鏢打中我：紅忍者那片直接算；藍忍者那片告訴紅忍者那片
  if (isHost) hostHit(0, now);
  else if (phase == P_FIGHT) { claimN++; claimRound = (uint8_t)roundNo; sendNow = true; }
}
void hostUpdate(float now) {            // 紅忍者那片：管這一場的進度
  float stT = now - phaseStart;
  if (phase == P_LOBBY) {
    if (ready && peerReady) { life[0] = life[1] = LIFE_N; lifeMax = LIFE_N; hitWho = winner = -1; lastPress = now; setPhase(P_COUNT, now); }
  } else if (phase == P_COUNT) {
    if (stT >= 1.5f) { roundNo = (roundNo + 1) & 255; setPhase(P_FIGHT, now); }
  } else if (phase == P_READY) {
    if (stT > 0.5f || throwQ > 0 || peerWantGo) setPhase(P_FIGHT, now);   // 0.5 秒，或有人按了射飛鏢就馬上開打
  } else if (phase == P_HIT) {
    if (stT > 0.8f) {
      if (life[hitWho] <= 0) { winner = 1 - hitWho; setPhase(P_WIN, now); }   // 生命扣光：結算
      else { roundNo = (roundNo + 1) & 255; setPhase(P_READY, now); }
    }
  } else if (phase == P_WIN) {
    bool any = clk[1] || clk[2] || clk[3] || clk[4] || peerPressed;
    if (stT > 6 || (stT > 1.5f && any)) setPhase(P_LOBBY, now);
  }
  if (phase != P_LOBBY && phase != P_WIN && now - lastPress > IDLE_BACK) { Serial.println("[忍者] 太久沒人按"); setPhase(P_LOBBY, now); }
  speed = STAR_SPEED * (1 + SPEED_UP * (2 * LIFE_N - life[0] - life[1]));   // 每打中一次快一點
  peerPressed = false;
}

// ───── 配對 ─────
void toAlone(const char* why) {
  if (pairing == L_PAIRED) Serial.printf("[忍者] %s，回到待機\n", why);
  pairing = L_ALONE; isHost = false; partner = NO_ID; phase = P_INVITE;
  invHost = NO_ID; ready = false; down = false; pairHold = 0; peerInit = false;
  clearStars(); resetMoves(); spN = 0; songStep = -1;
}
void startInvite(float now) {
  pairing = L_INVITE; session = 1 + (uint16_t)random(65000); inviteEnd = now + INVITE_SEC; sendNow = true;
  beepAt(now, NOTE_E7, 0.07f); beepAt(now + 0.09f, NOTE_G7, 0.1f);
  Serial.printf("[忍者] 發起邀請，我是 %04d\n", myId());
}
void startJoin(float now) {
  pairing = L_JOIN; markAt = now; markOk = true; lastSend = -100;
  beepAt(now, NOTE_E7, 0.07f); beepAt(now + 0.09f, NOTE_G7, 0.1f);
  Serial.printf("[忍者] 加入 %04d 的邀請\n", invHost);
}
void becomePaired(bool asHost, uint16_t peer, uint16_t sess, float now) {
  pairing = L_PAIRED; isHost = asHost; me = asHost ? 0 : 1; partner = peer; session = sess; partnerAt = now;
  peerInit = false; peerReady = peerWantGo = peerHolding = peerPressed = false;
  phase = P_LOBBY; phaseStart = now; roundNo = 0; life[0] = life[1] = LIFE_N; lifeMax = LIFE_N; hitWho = winner = -1; speed = STAR_SPEED;
  ready = false; down = wasDown = false; leaveArmed = false; pairHold = 0; lastPress = now;
  clearStars(); resetMoves(); spN = 0; sendNow = true; pairedAt = now;
  beepAt(now, NOTE_G7, 0.06f); beepAt(now + 0.08f, NOTE_C8, 0.12f);
  Serial.printf("[忍者] 配好了：我是%s忍者（%04d），另一片 %04d\n", asHost ? "紅" : "藍", myId(), peer);
}
void gestureUpdate(float now, float dt) {   // 左右各按一顆：發起邀請、加入、取消；配好之後按住＝拆掉這一組
  bool leftHeld = prs[BTN[Q][0][0]] || prs[BTN[Q][0][1]];
  bool rightHeld = prs[BTN[Q][1][0]] || prs[BTN[Q][1][1]];
  bool both = leftHeld && rightHeld, fire = both && !bothPrev;
#ifdef __EMSCRIPTEN__
  if (pairing != L_PAIRED) for (int b = 1; b <= 4; b++) if (clk[b]) fire = true;   // 網頁預覽：按任何一顆就算左右一起按
#endif
  bothPrev = both;
  if (pairing == L_PAIRED) {
    if (!both) leaveArmed = true;       // 配好那一下還按著的不算，要放開再按
    if (phase == P_LOBBY && both && leaveArmed) pairHold += dt; else pairHold = 0;
    if (pairHold >= LEAVE_SEC) {
      leaveSession = session; leavePartner = partner; leaveUntil = now + 0.5f;
      toAlone("拆掉這一組");
      sound(NOTE_C6, 0.2f);
    }
    return;
  }
  if (!fire) return;
  if (pairing == L_INVITE) { pairing = L_ALONE; sound(NOTE_C6, 0.15f); Serial.println("[忍者] 取消邀請"); return; }
  if (pairing == L_JOIN) return;
  if (invHost != NO_ID && now - invAt < 1.0f) { startJoin(now); return; }   // 有人在邀請：加入
  startInvite(now);
}
void pairingUpdate(float now) {
  if (pairing == L_INVITE && now >= inviteEnd) { pairing = L_ALONE; sound(NOTE_C6, 0.15f); Serial.println("[忍者] 沒人加入，取消邀請"); }
  if (pairing == L_JOIN && now - invAt > 1.5f) { pairing = L_ALONE; Serial.println("[忍者] 邀請不見了"); }
  if (pairing == L_PAIRED && now - partnerAt > LOST_SEC) { toAlone("收不到另一片"); sound(NOTE_C6, 0.2f); }
}

// ───── 收封包 ─────
void spawnPeerThrows(const NinjaMsg& m, float at) {   // 另一片射的飛鏢：照它射出去多久，算出現在飛到哪
  uint8_t d = (uint8_t)(m.throwN - peerThrowN);
  peerThrowN = m.throwN;
  if (phase != P_FIGHT) return;
  for (int i = 0; i < d && i < 4; i++)
    if (m.throwAge[i] != 0xFFFF && m.throwRound[i] == (uint8_t)roundNo) spawnStar(1 - me, at - m.throwAge[i] / 1000.0f);
}
void applyHost(const NinjaMsg& m, float at) {   // 藍忍者那片：照紅忍者那片的進度
  lifeMax = m.lifeMax; life[0] = m.life[0]; life[1] = m.life[1];
  hitWho = m.hitWho == 255 ? -1 : m.hitWho;
  winner = m.winner == 255 ? -1 : m.winner;
  speed = m.speed / 100.0f;
  float est = at - m.phaseMs / 1000.0f;
  if (m.phase != phase || m.roundNo != (uint8_t)roundNo) {
    int old = phase;
    phase = m.phase; roundNo = m.roundNo; phaseStart = est;
    enterPhase(phase, old);
  } else if (fabsf(est - phaseStart) > 0.1f) phaseStart = est;
  if (!peerInit) { peerInit = true; peerThrowN = m.throwN; return; }
  spawnPeerThrows(m, at);
}
void applyGuest(const NinjaMsg& m, float at, float now) {   // 紅忍者那片：收藍忍者那片的
  peerReady = m.ready; peerWantGo = m.wantGo; peerHolding = m.holding;
  if (peerHolding) lastPress = now;
  if (!peerInit) { peerInit = true; peerThrowN = m.throwN; peerClaimN = m.claimN; peerPressN = m.pressN; return; }
  if (m.pressN != peerPressN) { peerPressN = m.pressN; peerPressed = true; lastPress = now; }
  spawnPeerThrows(m, at);
  if (m.claimN != peerClaimN) { peerClaimN = m.claimN; if (m.claimRound == (uint8_t)roundNo) hostHit(1, now); }
}
void onMsg(const NinjaMsg& m, uint16_t from, float at, float now) {
  if (m.kind == K_HOST) {
    if (m.phase == P_INVITE) {          // 有人發起邀請
      if (pairing == L_INVITE) {        // 兩片同時發起：編號小的當紅忍者，另一片改加入它
        if (from < myId()) { invHost = from; invSession = m.session; invAt = at; Serial.printf("[忍者] %04d 也發起了，改加入它\n", from); startJoin(now); }
        return;
      }
      if (pairing == L_JOIN) { if (from == invHost) invAt = at; return; }
      if (pairing == L_ALONE && (invHost == NO_ID || at - invAt > 1.0f || from <= invHost)) { invHost = from; invSession = m.session; invAt = at; }
      return;
    }
    if (pairing == L_JOIN && from == invHost && m.session == invSession) {
      if (m.other == myId()) { becomePaired(false, from, m.session, now); applyHost(m, at); }
      else { Serial.printf("[忍者] %04d 已經跟別人配好了\n", from); toAlone(""); markAt = now; markOk = false; sound(NOTE_C6, 0.2f); }
      return;
    }
    if (pairing == L_PAIRED && !isHost && from == partner && m.session == session) { partnerAt = at; applyHost(m, at); }
    return;
  }
  if (m.kind == K_JOIN) {
    if (pairing == L_INVITE && m.other == myId() && m.session == session) becomePaired(true, from, session, now);
    else if (pairing == L_PAIRED && isHost && from == partner) partnerAt = at;
    return;
  }
  if (m.kind == K_GUEST) {
    if (pairing == L_PAIRED && isHost && from == partner && m.session == session) { partnerAt = at; applyGuest(m, at, now); }
    return;
  }
  if (m.kind == K_LEAVE && pairing == L_PAIRED && from == partner && m.session == session) { toAlone("另一片拆掉這一組"); sound(NOTE_C6, 0.2f); }
}
void receive(float now) {
  int len;
  while ((len = link.read(&rx, sizeof(rx))) > 0)
    if (len >= (int)sizeof(NinjaMsg)) onMsg(rx, (uint16_t)link.from(), link.at(), now);
}

// ───── 送封包（一格最多送一包） ─────
void sendStuff(float now) {
  NinjaMsg m = NinjaMsg();
  if (now < leaveUntil) { m.kind = K_LEAVE; m.session = leaveSession; m.other = leavePartner; link.send(&m, sizeof(m)); return; }
  if (pairing == L_INVITE) {
    if (!sendNow && now - lastSend < 0.1f) return;
    m.kind = K_HOST; m.phase = P_INVITE; m.session = session; m.other = NO_ID;
  } else if (pairing == L_JOIN) {
    if (now - lastSend < 0.15f) return;
    m.kind = K_JOIN; m.session = invSession; m.other = invHost;
  } else if (pairing == L_PAIRED) {
    if (!sendNow && now - lastSend < 0.05f) return;
    m.kind = isHost ? K_HOST : K_GUEST; m.session = session; m.other = partner;
    m.phase = phase; m.roundNo = roundNo; m.lifeMax = lifeMax; m.life[0] = life[0]; m.life[1] = life[1];
    m.hitWho = hitWho < 0 ? 255 : hitWho; m.winner = winner < 0 ? 255 : winner;
    m.phaseMs = (uint16_t)constrain((now - phaseStart) * 1000, 0, 65000);
    m.speed = (uint16_t)constrain(speed * 100, 0, 65000);
    m.ready = phase == P_LOBBY && ready; m.wantGo = phase == P_READY && throwQ > 0; m.holding = holdNow;
    m.pressN = pressN; m.throwN = throwN; m.claimN = claimN; m.claimRound = claimRound;
    for (int i = 0; i < 4; i++) {
      m.throwRound[i] = throwR[i];
      m.throwAge[i] = throwT[i] < 0 ? 0xFFFF : (uint16_t)constrain((now - throwT[i]) * 1000, 0, 65000);
    }
  } else return;
  lastSend = now; sendNow = false;
  link.send(&m, sizeof(m));
}

// ───── 自己的忍者：按鈕 ─────
void playerUpdate(float now, float dt) {
  bool atk = clk[BTN[Q][0][0]] || clk[BTN[Q][1][0]];   // 上面兩顆：射飛鏢
  bool dk = clk[BTN[Q][0][1]] || clk[BTN[Q][1][1]];    // 下面兩顆：蹲下
  holdNow = prs[BTN[Q][0][1]] || prs[BTN[Q][1][1]];
  if (atk || dk) pressN++;
  if (atk || dk || holdNow) lastPress = now;
  float stT = now - phaseStart;
  if (phase == P_LOBBY) {
    if (dk && !ready) { ready = true; sound(NOTE_E7, 0.05f); sendNow = true; }   // 按一下蹲下＝準備好了
    if (atk) armT = 0.6f;                                // 開始畫面不射飛鏢：出手比一下，表示按鈕有反應
    armT -= dt;
  }
  if (phase == P_COUNT) {                                // 倒數 3、2、1，每個數字 0.5 秒
    int n = 3 - (int)(stT / 0.5f);
    if (n >= 1 && n != countShown) { countShown = n; sound(NOTE_C7, 0.06f); }
  }
  if (phase == P_READY || phase == P_FIGHT || phase == P_HIT) {   // 對打中按的：每一下都記住
    if (dk) duckMin = 0.15f;
    if (holdNow || duckMin > 0) throwQ = 0;              // 蹲著：射飛鏢不算（排著還沒射的也取消），要先放開蹲下
    else if (atk && throwQ < 6) { throwQ++; if (phase == P_READY) sendNow = true; }
  }
  if (phase == P_FIGHT) {
    throwCool -= dt; armT -= dt; duckMin -= dt; emptyT -= dt;
    if (ammo < AMMO_N) {                                 // 慢慢補飛鏢
      reloadT += dt;
      if (reloadT >= RELOAD) { ammo++; reloadT = 0; }
    } else reloadT = 0;
    if (throwQ > 0 && ammo <= 0) { throwQ--; emptyT = 0.3f; sound(NOTE_C6, 0.03f); }   // 沒飛鏢了：這一下閃紅提醒
    if (throwQ > 0 && throwCool <= 0) { throwStar(now); throwQ--; }
  }
  if (phase == P_LOBBY) down = holdNow || ready;
  else if (phase == P_COUNT || phase == P_WIN) down = holdNow;
  else down = holdNow || duckMin > 0;
  if (down && !wasDown && phase == P_FIGHT) sound(NOTE_C7, 0.02f);
  wasDown = down;
}
void starsUpdate(float now) {
  for (int i = 0; i < 16; i++) {
    Star& s = stars[i];
    if (!s.live) continue;
    float x = starX(s, now);
    if (x < -2 || x > FIELD + 1) { s.live = false; continue; }
    if (s.from == me || s.passed || phase != P_FIGHT) continue;
    if (me == 0 ? x <= FRONT[0] : x >= FRONT[1]) {     // 飛到我面前：蹲著就從頭上飛過，站著就打中
      if (down) s.passed = true;
      else { s.live = false; hitMe(now); }
    }
  }
}

// ───── 畫面 ─────
void drawAlone(float now) {             // 還沒配好
  if (!markOk && now - markAt < 0.8f) { crossMark(RED); return; }   // 晚了一步：別人先加入了
  if (pairing == L_JOIN) {
    if (now - markAt < 0.6f) checkMark(CHECK_C);
    else { ripple(now, dim(INVITE_C, 0.6f)); drawNinja(1, false, BODY[1], BAND[1], 0); }   // 等紅忍者那片回覆
    return;
  }
  if (pairing == L_INVITE) {            // 我發起了：我是紅忍者，右邊的藍忍者在閃＝等人加入
    drawNinja(0, false, BODY[0], BAND[0], 0);
    if (fmodf(now, 0.8f) < 0.5f) drawNinja(1, false, dim(BODY[1], 0.3f), dim(BAND[1], 0.3f), 0);
    int n = (int)ceilf((inviteEnd - now) / INVITE_SEC * WIDTH);   // 最上面那條：邀請剩下的時間
    for (int x = 0; x < n && x < WIDTH; x++) px(x, 0, dim(INVITE_C, 0.6f));
    return;
  }
  bool invited = invHost != NO_ID && now - invAt < 1.0f;
  if (invited) ripple(now, INVITE_C);   // 收到邀請：一圈一圈往外擴，兩邊快閃
  drawNinja(0, false, BODY[0], BAND[0], 0);
  drawNinja(1, false, BODY[1], BAND[1], 0);
  if (invited) hints(dim(INVITE_C, fmodf(now, 0.32f) < 0.16f ? 1 : 0.15f));
  else hints(dim(WHITE, fmodf(now, 1.0f) < 0.5f ? 0.85f : 0.12f));   // 待機：兩邊白點對著按鈕閃
}
void drawGame(float now, float dt) {    // 配好了：只畫自己這片（自己的忍者、自己的生命和飛鏢數）
  float stT = now - phaseStart;
  if (now - pairedAt < 0.6f) { checkMark(CHECK_C); return; }   // 剛配好：兩片都打勾
  if (phase == P_WIN) {                 // 結算：贏的那片跳、顯示剩幾格生命；輸的那片蹲著變暗
    if (winner == me) {
      drawDigit(constrain(life[me], 0, 9), NUM_X[me], 0, BODY[me]);
      drawNinja(me, false, BODY[me], BAND[me], ((int)(stT * 4)) % 2);
    } else drawNinja(me, true, dim(BODY[me], 0.4f), dim(BAND[me], 0.4f), 0);
    if (winner >= 0 && fmodf(stT, 0.4f) < dt) burst(me * WIDTH + random(WIDTH), random(3), BAND[winner], 5);   // 煙火
  } else if (phase == P_LOBBY) {
    drawNinja(me, down, BODY[me], BAND[me], 0);
    Color a = ready ? BODY[me] : (fmodf(now, 0.8f) < 0.5f ? dim(WHITE, 0.8f) : BLACK);   // 箭頭：閃白＝按蹲下；自己的顏色＝準備好了
    for (int k = 0; k < NW; k++) px(me == 0 ? k : WIDTH - 1 - k, ARROW_Y, a);
    if (armT > 0) fpx(HANDX[me], STAR_Y, BODY[me]);     // 出手比一下
    if (pairHold > 0.25f) {                              // 左右各按住：第 2 排的長條慢慢填滿，滿了就拆掉這一組
      int n = (int)(pairHold / LEAVE_SEC * WIDTH);
      for (int x = 0; x < WIDTH; x++) px(me == 0 ? x : WIDTH - 1 - x, 1, x < n ? BODY[me] : rgb(30, 30, 30));
    }
  } else if (phase == P_COUNT) {
    if (countShown >= 1) drawDigit(countShown, NUM_X[me], 0, WHITE);
    drawNinja(me, down, BODY[me], BAND[me], 0);
  } else {
    for (int i = 0; i < lifeMax; i++) {                  // 生命：一排 3 格，從外側排；扣掉的是灰色
      int col = i % 3, row = i / 3;
      px(me == 0 ? col : WIDTH - 1 - col, row, life[me] > i ? BODY[me] : LOST);
    }
    int ay = (lifeMax + 2) / 3;
    for (int i = 0; i < AMMO_N; i++) {                   // 飛鏢：手上有幾支就亮幾個白點；沒飛鏢還按就閃紅
      Color c = emptyT > 0 ? (((int)(emptyT * 20)) % 2 ? RED : rgb(60, 0, 0)) : ammo > i ? dim(WHITE, 0.7f) : rgb(18, 18, 18);
      int col = i % 3, row = ay + i / 3;
      px(me == 0 ? col : WIDTH - 1 - col, row, c);
    }
    bool flash = phase == P_HIT && hitWho == me && ((int)(stT * 10)) % 2 == 0;   // 被打中：白色閃
    Color c = flash ? WHITE : BODY[me];
    drawNinja(me, down, c, flash ? WHITE : BAND[me], 0);
    if (armT > 0) fpx(HANDX[me], STAR_Y, c);             // 射出去的手
  }
  if (phase == P_FIGHT)
    for (int i = 0; i < 16; i++)
      if (stars[i].live) drawStar(starX(stars[i], now), BODY[stars[i].from], now);
}

void setup() {
  begin();
  brightness(BRIGHT);
  Serial.printf("[忍者] 這一片的編號 %04d，無線%s\n", link.id(), link.ready() ? "開好了" : "沒開成功（不能配對）");
}

void loop() {
  float now = seconds();
  float dt = now - lastT;
  lastT = now;
  if (dt > 0.1f) dt = 0.1f;
  if (dt < 0) dt = 0;
  clk[1] = button1.clicked(); clk[2] = button2.clicked(); clk[3] = button3.clicked(); clk[4] = button4.clicked();
  prs[1] = button1.pressed(); prs[2] = button2.pressed(); prs[3] = button3.pressed(); prs[4] = button4.pressed();
  receive(now);
  gestureUpdate(now, dt);
  pairingUpdate(now);
  if (pairing == L_PAIRED) {
    playerUpdate(now, dt);
    starsUpdate(now);
    if (isHost) hostUpdate(now);
  }
  sendStuff(now);
  runSounds(now);
  songTick();
  clear();
  if (pairing == L_PAIRED) drawGame(now, dt); else drawAlone(now);
  sparks(dt);
  show();
}
