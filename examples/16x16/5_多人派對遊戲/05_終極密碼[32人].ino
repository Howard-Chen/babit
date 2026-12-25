// 終極密碼
// @desc 最多 32 人，大家圍一圈，64 格裡藏一顆炸彈，照號碼輪流選一格：沒中，炸彈不在的那一邊整段燒掉；選到炸彈的那一片爆炸、輸了，其他人贏，亮彩虹。開機就加入
// 給 16×16 燈板，跟 8×8 的燈板也可以混在一起玩。板子轉成 USB 朝下來玩（TURN = 270）：左上往前一格、右上往後一格，按住會越跑越快，到底了再按就從另一頭出來；左下、右下都是確定。
// 一格是 2×2 顆燈，右下角那顆暗一點，才看得出一格一格。每一片都從自己的左上角第 1 格，一列一列數到右下角第 64 格。大家看到的是同一張圖：亮著的格子就是炸彈還可能在的範圍。
// 輪到你選的時候，先從中間亮一圈白光，你的燈板換成偏綠的青色；別人的是暗一點、偏藍的青色。白色那一格是游標，游標那一列、那一欄比較亮，所有人的燈板上都看得到你要選哪裡。
// 每人限時 10 秒：最後 3 秒游標閃得很快、一秒嗶一下，時間到就選游標那一格。只剩炸彈那一格時，最多等 3 秒：輪到的人那一格白、綠輪流慢慢閃，綠色的框一圈一圈往外擴；其他人的那一格一直亮著青色、不閃。
// 選到炸彈：只有選的人那片爆炸、有爆炸聲，從那一格炸開，炸完留下一個燒著的洞；其他人都贏了：彩虹從中間往外擴，爆炸聲過後一起放一小段音樂。從他的下一個人開始下一局。
// 先開機的是 1 號，照 1、2、3… 往右手邊排（平放圍一圈，最後一號的右邊接回 1 號）。有人加入或離開，大家亮一次號碼（正在選的人選完才亮）。
// 沒有主控板：由其中一片在背後當裁判（記炸彈藏在哪、輪到誰），它關機了會自動換下一片當，炸彈和範圍照舊；輪到的人關機了，就換下一個人接著選。
// 網頁預覽的畫面是正的（不照 TURN 轉）。
#define PANEL 16
#define LINK "code"                        // 房間名：一起玩的燈板要一樣
#include "BatoPixel.h"

struct C3 { float r, g, b; };              // 一個顏色（算的時候用小數）

// ───── 可以調的地方 ─────
const int TURN = 270;                      // 板子的方向：USB 朝左 0、朝上 90、朝右 180、朝下 270（按鈕也跟著換）
const float BRIGHT = 0.075f;               // 整面亮度：0.075＝接電腦、接行動電源一樣亮
const float VOLUME = 0.5f;                 // 音效的音量 0–1
const float SOFT_VOLUME = 0.25f;           // 游標走一格、最後 3 秒倒數這種小聲音的音量
const float BOOM_VOLUME = 0.8f;            // 爆炸的音量
const float LIMIT_SEC = 10;                // 每人限時幾秒（時間到就選游標那一格）
const float LAST_ONE_SEC = 3;              // 只剩炸彈那一格時，最多等幾秒
const float LAST_BLINK = 0.5f;             // 只剩一格時，輪到的人那格白、綠輪流，一個顏色停幾秒
const float HOLD_DELAY = 0.35f;            // 按住往前、往後：先停幾秒才開始自己跑
const float MOVE_SPEED = 4;                // 按住：起步每秒幾格
const float FAST_SPEED = 24;               // 按住：最快每秒幾格
const float RAMP_SEC = 1.5f;               // 按住：幾秒加到最快（越後面加得越兇）
const float WATCH_DIM = 0.8f;              // 沒輪到的燈板，範圍的亮度（輪到的那片是 1）
const C3 RANGE_C = {60, 125, 240};         // 範圍：大家看的（燈板上是偏藍的青）：紅、綠、藍 0–255
const C3 TURN_C = {0, 235, 72};            // 範圍：輪到的那片（青色偏綠）
const C3 CURSOR_C = {255, 240, 200};       // 游標（白）
const C3 NUM_C = {235, 225, 200};          // 亮號碼的顏色

// ───── 燈板之間約好的（一起玩的燈板要用同一份程式） ─────
const int MAX_BOARDS = 32;                 // 最多幾片
const uint16_t NO_ID = 0xFFFF;             // 沒有人
const uint8_t NO_CELL = 255;               // 還沒選
enum { P_SEAT, P_FILL, P_TURN, P_PICK, P_CUT, P_BOOM };   // 亮號碼、新的一局亮起來、選格子、選好了等揭曉、範圍縮小、爆炸
enum { A_ROUND, A_TURN };                  // 亮完號碼之後：開新的一局、接著選
const uint8_t K_REPORT = 31, K_STATE = 32; // 封包的種類
struct Report {                            // 每一片 → 全場：我在；輪到我的時候還帶著游標、選了哪一格
  uint8_t kind, cx, pick, late;            // 游標在第幾格（0–63）、選了第幾格（255＝還沒選）、是不是時間到才選的
  uint16_t uid, up, turn, cseq;            // 我的編號、我開機多久了（0.1 秒）、我在選的是第幾回合（0＝沒輪到我）、游標動了第幾次
};
struct State {                             // 裁判 → 全場（每秒 10 次，有事情馬上送）
  uint8_t kind, phase, seats, after;       // 種類、現在在做什麼、有幾個位子、亮完號碼之後要做什麼
  uint8_t lo, hi, bomb, cx;                // 範圍第幾格到第幾格、炸彈、游標（都是 0–63）
  uint8_t pick, cutA, cutB, late;          // 選了第幾格、熄掉的是第幾格到第幾格、是不是時間到才選的
  uint16_t round, ref, turn, cseq;         // 第幾局、裁判的編號、第幾回合、游標動了第幾次
  uint16_t holder, first, loser, pad;      // 輪到誰、這一局從誰開始、誰輸了
  float now, phaseAt, tEnd;                // 送出時的時間、這個階段開始的時間、時間到的時間（都是裁判的時鐘）
  uint16_t id[MAX_BOARDS];                 // 每個位子是哪一片
  uint8_t alive[MAX_BOARDS / 8];           // 每個位子現在在不在（一個位子一個位元）
};
union Packet { uint8_t kind; Report r; State s; };
struct Beep { float at, hz, len, vol; };

// ───── 程式裡用的 ─────
const int Q = ((TURN % 360 + 360) % 360) / 90;   // 轉了幾個 90 度
const int ZONE_BTN[4][4] = {{1, 2, 3, 4}, {3, 1, 4, 2}, {4, 3, 2, 1}, {2, 4, 1, 3}};   // [方向]：左上、右上、左下、右下各是第幾顆按鈕
const float SEAT_SEC = 2.5f;               // 亮號碼幾秒
const float FILL_SEC = 0.9f;               // 新的一局：64 格一格一格亮起來
const float RAMP_IN = 0.4f;                // 剛輪到時的波紋（不算在限時裡）
const float PICK_SEC = 0.9f;               // 選好了，閃一下再揭曉
const float MARK_SEC = 0.45f, FADE_SEC = 0.3f;   // 沒中：要熄的那段先變橘，再從選的那格一路燒到邊邊
const float BOOM_SEC = 3.4f, BOOM_ANIM = 2.1f;   // 爆炸：幾秒後開下一局、爆炸動畫幾秒
const float LOST_SEC = 3;                  // 幾秒沒報到就當作離開
const float HOLDER_LOST = 1.5f;            // 輪到的人幾秒沒消息就當作離開（輪到的時候每秒報 10 次以上）
const float GRACE = 0.6f;                  // 時間到之後，裁判等輪到的人送來游標那一格多久
// 贏了的音樂：第幾拍開始、響幾拍、音高
struct Note { uint8_t at, len; uint16_t hz; };
const Note TUNE[] = {{0, 1, 2093}, {1, 1, 2637}, {2, 1, 2349}, {3, 1, 2794}, {4, 2, 3136}, {6, 1, 2637}, {7, 1, 3136}, {8, 2, 3520}, {10, 1, 3136}, {11, 1, 3951}, {12, 4, 4186}};
const int NOTES = sizeof(TUNE) / sizeof(TUNE[0]);
const float TUNE_AT = 0.9f, BEAT = 0.13f;  // 爆炸後幾秒開始（等爆炸聲結束）、一拍幾秒

// ───── 大家都知道的事 ─────
State st;                                  // 現在的狀態：裁判自己算的，或最近一次收到裁判的
Packet rx;                                 // 讀封包用的空位
float seatLast[MAX_BOARDS], seatBoot[MAX_BOARDS], seatNew[MAX_BOARDS];   // 每個位子：最後報到、開機、排進來的時間
int order[MAX_BOARDS], N = 0, me = -1;     // 現在在場的照順序是哪幾個位子、幾片、我排第幾（從 0 數，-1＝還沒排進去）
uint16_t myUid = 0;                        // 我的編號（跟別人撞到就換一個）
bool joined = false, referee = false;      // 加入了嗎、我是裁判嗎
float clockDiff = 0, lastHeard = -100, searchUntil = 0;   // 裁判的時鐘比我的快幾秒、最後一次收到裁判、開機後找別人找到第幾秒

float rnd() { return random(10000) / 10000.0f; }
float clamp01(float v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
bool isAlive(const State &s, int i) { return s.alive[i >> 3] >> (i & 7) & 1; }
int aliveCount(const State &s) { int n = 0; for (int i = 0; i < s.seats && i < MAX_BOARDS; i++) n += isAlive(s, i); return n; }
void setAlive(int i, bool on) { if (on) st.alive[i >> 3] |= 1 << (i & 7); else st.alive[i >> 3] &= ~(1 << (i & 7)); }
int seatOf(uint16_t uid) { for (int i = 0; i < st.seats; i++) if (st.id[i] == uid) return i; return -1; }
bool aliveUid(uint16_t uid) { int i = seatOf(uid); return i >= 0 && isAlive(st, i); }
void buildOrder() {
  int was = me;
  N = 0;
  me = -1;
  for (int i = 0; i < st.seats && i < MAX_BOARDS; i++)
    if (isAlive(st, i)) { if (st.id[i] == myUid) me = N; order[N++] = i; }
  if (me != was && me >= 0) Serial.printf("[密碼] 我是 %d 號\n", me + 1);
}
uint16_t nextAfter(uint16_t uid) {         // 照號碼，uid 的下一個人（uid 已經離開也算得出來）
  int s = seatOf(uid);
  if (s < 0) return N > 0 ? st.id[order[0]] : myUid;
  for (int k = 1; k <= st.seats; k++) { int j = (s + k) % st.seats; if (isAlive(st, j)) return st.id[j]; }
  return myUid;
}
uint16_t aliveOrNext(uint16_t uid) { return aliveUid(uid) ? uid : nextAfter(uid); }
float cutRate() { return fmaxf(18, (st.cutB - st.cutA) / 0.9f); }   // 燒過去的速度：每秒幾格
float cutSec() { return MARK_SEC + (st.cutB - st.cutA) / cutRate() + FADE_SEC + 0.3f; }

// ───── 裁判（每一片都會，只有一片在當） ─────
float nextSend = 0;
bool push = false, seatPending = false;    // 有事情要馬上告訴大家、有人進出了（等一下要亮號碼）

void swapSeat(int a, int b) {
  bool on = isAlive(st, a);
  setAlive(a, isAlive(st, b));
  setAlive(b, on);
  uint16_t id = st.id[a]; st.id[a] = st.id[b]; st.id[b] = id;
  float v = seatLast[a]; seatLast[a] = seatLast[b]; seatLast[b] = v;
  v = seatBoot[a]; seatBoot[a] = seatBoot[b]; seatBoot[b] = v;
  v = seatNew[a]; seatNew[a] = seatNew[b]; seatNew[b] = v;
}
int addSeat(uint16_t uid, float now, float boot) {   // 排在最後面；位子都用過了，就拿掉離開最久的那一個
  if (st.seats >= MAX_BOARDS) {
    int old = -1;
    for (int i = 0; i < st.seats; i++) if (!isAlive(st, i) && (old < 0 || seatLast[i] < seatLast[old])) old = i;
    if (old < 0) return -1;
    for (int i = old; i + 1 < st.seats; i++) swapSeat(i, i + 1);
    st.seats--;
    setAlive(st.seats, false);
  }
  int i = st.seats++;
  st.id[i] = uid;
  setAlive(i, false);
  seatBoot[i] = boot;
  seatNew[i] = now;
  seatLast[i] = now;
  while (i > 0 && seatNew[i - 1] > now - 3 && seatBoot[i - 1] > boot) { swapSeat(i - 1, i); i--; }   // 幾秒內一起排進來的：照開機的先後排
  buildOrder();
  return i;
}
void logOrder() {
  Serial.print("[密碼] 號碼：");
  for (int i = 0; i < N; i++) Serial.printf(i ? " %d" : "%d", st.id[order[i]]);
  Serial.println();
}
void goSeat(float T, int after) {          // 亮號碼，亮完再做 after
  st.phase = P_SEAT;
  st.phaseAt = T;
  st.after = after;
  seatPending = false;
  push = true;
  logOrder();
}
void newRound(float T, uint16_t first) {   // 新的一局：重新藏炸彈
  st.round++;
  st.bomb = random(64);
  st.lo = 0;
  st.hi = 63;
  st.cx = 0;
  st.pick = NO_CELL;
  st.loser = NO_ID;
  st.first = first;
  st.phase = P_FILL;
  st.phaseAt = T;
  push = true;
  Serial.printf("[密碼] 第 %d 局：炸彈在第 %d 格，從 %d 開始\n", st.round, st.bomb + 1, first);
}
void startTurn(float T, uint16_t uid) {    // 輪到 uid 選：游標從上一個人選的那格旁邊開始（選到一半換人就留在原地）
  st.turn++;
  if (st.turn == 0) st.turn = 1;
  st.holder = uid;
  st.phase = P_TURN;
  st.phaseAt = T;
  st.cseq = 0;
  st.pick = NO_CELL;
  st.late = 0;
  st.cx = constrain(st.cx, st.lo, st.hi);
  st.tEnd = T + RAMP_IN + (st.lo == st.hi ? fminf(LIMIT_SEC, LAST_ONE_SEC) : LIMIT_SEC);
  push = true;
  Serial.printf("[密碼] 輪到 %d：第 %d～%d 格，游標在第 %d 格\n", uid, st.lo + 1, st.hi + 1, st.cx + 1);
}
void turnOrSeat(float T, uint16_t uid) { if (seatPending) { st.holder = uid; goSeat(T, A_TURN); } else startTurn(T, uid); }
void roundOrSeat(float T, uint16_t uid) { st.first = uid; if (seatPending) goSeat(T, A_ROUND); else newRound(T, uid); }
void choose(float T, int c, bool late) {   // 輪到的人選了第 c 格
  if (st.phase != P_TURN) return;
  st.pick = constrain(c, st.lo, st.hi);
  st.late = late;
  st.phase = P_PICK;
  st.phaseAt = T;
  push = true;
  Serial.printf("[密碼] %d 選了第 %d 格%s\n", st.holder, st.pick + 1, late ? "（時間到）" : "");
}
void resolve(float T) {                    // 揭曉：中了就爆炸，沒中就把炸彈不在的那一邊熄掉
  if (st.pick == st.bomb) {
    st.phase = P_BOOM;
    st.loser = st.holder;
    st.phaseAt = T;
    push = true;
    Serial.printf("[密碼] 轟！%d 選到炸彈（第 %d 格）\n", st.holder, st.pick + 1);
    return;
  }
  if (st.pick < st.bomb) { st.cutA = st.lo; st.cutB = st.pick; st.lo = st.pick + 1; st.cx = st.lo; }
  else { st.cutA = st.pick; st.cutB = st.hi; st.hi = st.pick - 1; st.cx = st.hi; }
  st.phase = P_CUT;
  st.phaseAt = T;
  push = true;
  Serial.printf("[密碼] 沒中：第 %d～%d 格熄掉，剩第 %d～%d 格\n", st.cutA + 1, st.cutB + 1, st.lo + 1, st.hi + 1);
}
void firstReferee(float now) {             // 找不到別人：我是 1 號，也是裁判
  st = State{};
  st.kind = K_STATE;
  st.ref = myUid;
  st.turn = (uint16_t)(myUid * 37 + 1) & 0x3FFF;
  st.holder = st.first = st.loser = NO_ID;
  st.pick = NO_CELL;
  st.hi = 63;
  int i = addSeat(myUid, now, 0);
  seatLast[i] = now;
  setAlive(i, true);
  buildOrder();
  joined = referee = true;
  clockDiff = 0;
  Serial.printf("[密碼] 找不到別人，我（%d）當裁判\n", myUid);
  goSeat(now, A_ROUND);
}
void takeOver(float now) {                 // 裁判不見了：換我當，遊戲照舊（時鐘也照舊）
  int old = seatOf(st.ref);
  for (int i = 0; i < st.seats; i++) seatLast[i] = fmaxf(seatLast[i], now - LOST_SEC + 1.5f);
  if (old >= 0) seatLast[old] = -100;
  Serial.printf("[密碼] 裁判 %d 不見了，換我（%d）當\n", st.ref, myUid);
  referee = true;
  st.ref = myUid;
  push = true;
}
void refereeStep(float now) {
  float T = now + clockDiff;
  int mine = seatOf(myUid);
  if (mine < 0) mine = addSeat(myUid, now, 0);
  if (mine >= 0) seatLast[mine] = now;
  bool changed = false, holderGone = false;  // 有人加入、離開：等正在選的人選完，大家亮一次號碼
  for (int i = 0; i < st.seats; i++) {
    bool on = st.id[i] == myUid || now - seatLast[i] <= LOST_SEC;
    if (on && st.phase == P_TURN && st.id[i] == st.holder && st.id[i] != myUid &&
        now - fmaxf(seatLast[i], st.phaseAt - clockDiff) > HOLDER_LOST) { on = false; seatLast[i] = -100; }   // 輪到的人沒消息了
    if (on != isAlive(st, i)) { setAlive(i, on); changed = true; if (!on && st.id[i] == st.holder) holderGone = true; }
  }
  if (changed) {
    buildOrder();
    seatPending = true;
    push = true;
    if (st.phase == P_SEAT) goSeat(T, st.after);   // 正在亮號碼：重新亮
    else if (st.phase == P_TURN && holderGone) { Serial.printf("[密碼] 輪到的 %d 不見了\n", st.holder); goSeat(T, A_TURN); }
  }

  float w = T - st.phaseAt;
  int h = seatOf(st.holder);
  if (st.phase == P_SEAT && w >= SEAT_SEC) {
    if (st.after == A_TURN) startTurn(T, aliveOrNext(st.holder));
    else newRound(T, st.first == NO_ID ? st.id[order[0]] : aliveOrNext(st.first));
  } else if (st.phase == P_FILL && w >= FILL_SEC) turnOrSeat(T, aliveOrNext(st.first));
  else if (st.phase == P_TURN && st.holder != myUid && T >= st.tEnd + GRACE && h >= 0 && now - seatLast[h] < 0.5f)
    choose(T, st.cx, true);                // 時間到了，輪到的人那邊的「選了」一直沒送到：照最後知道的游標選
  else if (st.phase == P_PICK && w >= PICK_SEC) resolve(T);
  else if (st.phase == P_CUT && w >= cutSec()) turnOrSeat(T, nextAfter(st.holder));
  else if (st.phase == P_BOOM && w >= BOOM_SEC) roundOrSeat(T, nextAfter(st.loser));

  if (push || now >= nextSend) {
    push = false;
    nextSend = now + 0.1f;
    st.now = T;
    link.send(&st, sizeof(st));
  }
}

// ───── 自己這一片：輪到我的時候選格子 ─────
bool myLive = false;                       // 現在輪到我（還沒被裁判收走）
uint16_t myTurnNo = 0, myCseq = 0;         // 我在選的是第幾回合、游標動了第幾次
int myCx = 0, myPick = NO_CELL;            // 我的游標、我選的格子
bool myLate = false, dirty = false;        // 時間到才選的、游標剛動過（馬上告訴大家）
int holdDir = 0, tickN = 99;               // 按住往哪邊跑（-1 往前、1 往後、0 沒按）、倒數嗶到幾
float holdT0 = 0, holdAcc = 0, pickAt = -9, stepAt = -9, nextReport = 0;
uint16_t seenTurn = 0, seenCseq = 0;       // 別人在選：看到的游標是第幾回合、第幾次動
int seenCx = 0;

// 聲音
Beep beepQ[16];
int beepN = 0;
bool blast = false;
float noiseAt = 0;
void addBeep(float at, float hz, float len, float vol) { if (beepN < 16 && vol > 0) beepQ[beepN++] = {at, hz, len, vol}; }
void runSounds(float now) {
  if (blast) {                             // 爆炸：亂響一陣，越來越小聲
    float p = (now - noiseAt) / 0.8f;
    if (p >= 1) { blast = false; buzzer.off(); }
    else { buzzer.volume(BOOM_VOLUME * (1 - 0.7f * p)); buzzer.tone((150 + random(1150)) * (1 - 0.4f * p)); }
    return;
  }
  for (int i = 0; i < beepN; i++)
    if (now >= beepQ[i].at) {
      buzzer.volume(beepQ[i].vol);
      buzzer.beep(beepQ[i].hz, beepQ[i].len);
      for (int j = i; j + 1 < beepN; j++) beepQ[j] = beepQ[j + 1];
      beepN--;
      return;
    }
}

bool clickedBtn(int b) { return b == 1 ? button1.clicked() : b == 2 ? button2.clicked() : b == 3 ? button3.clicked() : button4.clicked(); }
bool pressedBtn(int b) { return b == 1 ? button1.pressed() : b == 2 ? button2.pressed() : b == 3 ? button3.pressed() : button4.pressed(); }
float holdRate(float d) {                  // 按住 d 秒時每秒走幾格：先停 HOLD_DELAY，再從起步速度加到最快
  float f = clamp01((d - HOLD_DELAY) / RAMP_SEC);
  return MOVE_SPEED + fmaxf(0, FAST_SPEED - MOVE_SPEED) * f * f;
}
void stepCursor(int d, float now) {
  int n = myCx + d;                        // 走到範圍的一頭再走，就從另一頭出來
  if (n > (int)st.hi) n = st.lo;
  else if (n < (int)st.lo) n = st.hi;
  if (n == myCx) return;
  myCx = n;
  myCseq++;
  stepAt = now;
  dirty = true;
  addBeep(now, 2300, 0.008f, SOFT_VOLUME);
}
void pickNow(float now, bool late) {
  myPick = myCx;
  myLate = late;
  pickAt = now;
  holdDir = 0;
  dirty = true;
  beepN = 0;
  addBeep(now, 1700, 0.04f, VOLUME);       // 選了，等揭曉
  for (int i = 0; i < 3; i++) addBeep(now + 0.15f + i * 0.22f, 800 + i * 300, 0.035f, VOLUME * 0.7f);
  Serial.printf("[密碼] 我選第 %d 格%s\n", myPick + 1, late ? "（時間到）" : "");
}
void playerStep(float now, float dt) {
  float T = now + clockDiff;
  bool mineTurn = joined && st.phase == P_TURN && st.holder == myUid;
  if (mineTurn && (!myLive || st.turn != myTurnNo)) {   // 輪到我了
    myLive = true;
    myTurnNo = st.turn;
    myCx = st.cx;
    myCseq = 0;
    myPick = NO_CELL;
    myLate = false;
    holdDir = 0;
    tickN = 99;
    stepAt = -9;
    dirty = true;
    addBeep(now, 1760, 0.035f, VOLUME);
    addBeep(now + 0.08f, 2350, 0.045f, VOLUME);
    addBeep(now + 0.17f, 2640, 0.06f, VOLUME);
    Serial.printf("[密碼] 輪到我：第 %d～%d 格，游標在第 %d 格\n", st.lo + 1, st.hi + 1, myCx + 1);
  }
  if (myLive && !(st.phase == P_TURN && st.turn == myTurnNo && st.holder == myUid)) myLive = false;   // 裁判收走了
  if (!myLive) return;

  if (myPick == NO_CELL) {
    const int *bt = ZONE_BTN[Q];             // 左上往前、右上往後、左下和右下確定
    if (clickedBtn(bt[0])) { stepCursor(-1, now); holdDir = -1; holdT0 = now; holdAcc = 0; }
    if (clickedBtn(bt[1])) { stepCursor(1, now); holdDir = 1; holdT0 = now; holdAcc = 0; }
    if (holdDir != 0) {                    // 按住：越跑越快
      if (!pressedBtn(holdDir < 0 ? bt[0] : bt[1])) holdDir = 0;
      else {
        float d = now - holdT0;
        if (d >= HOLD_DELAY) {
          holdAcc += holdRate(d) * dt;
          while (holdAcc >= 1) { holdAcc -= 1; stepCursor(holdDir, now); }
        }
      }
    }
    if (clickedBtn(bt[2]) || clickedBtn(bt[3])) pickNow(now, false);
    else if (T >= st.tEnd) pickNow(now, true);   // 時間到：選游標那一格
    else {
      float left = st.tEnd - T;              // 最後 3 秒：一秒嗶一下
      if (left < 3.05f) { int n = (int)ceilf(left); if (n < tickN) { tickN = n; addBeep(now, 2000, 0.012f, SOFT_VOLUME); } }
    }
  }
  if (referee) {                           // 我自己就是裁判：直接改
    if (myCseq != st.cseq) { st.cx = myCx; st.cseq = myCseq; push = true; }
    if (myPick != NO_CELL) choose(T, myPick, myLate);
  }
}
void sendReport(float now) {               // 不是裁判的：報到；輪到我的時候每秒 10 次以上，游標一動就送
  if (!joined || referee) return;
  bool live = myLive && st.phase == P_TURN && st.turn == myTurnNo;
  if (now < nextReport && !(live && dirty)) return;
  Report r = {K_REPORT, (uint8_t)myCx, (uint8_t)(live ? myPick : NO_CELL), (uint8_t)myLate,
              myUid, (uint16_t)fminf(now * 10, 65000), (uint16_t)(live ? myTurnNo : 0), myCseq};
  link.send(&r, sizeof(r));
  dirty = false;
  nextReport = now + (live ? (myPick != NO_CELL ? 0.05f : 0.1f) : 0.35f + 0.1f * rnd());
}

// ───── 收封包 ─────
void newUid() {                            // 跟別人撞號了：換一個編號
  int i = seatOf(myUid);
  uint16_t id = (uint16_t)(link.id() + 10000 * (1 + (random(5) + (int)(seconds() * 977)) % 5));
  if (referee) { if (i >= 0) st.id[i] = id; st.ref = id; }
  myUid = id;
}
void onReport(const Report &r, float at) {
  if (r.uid == myUid) { newUid(); return; }
  if (!joined) return;
  int i = seatOf(r.uid);
  if (i < 0) {
    if (!referee) return;
    i = addSeat(r.uid, at, at - r.up * 0.1f);
    if (i < 0) return;
  }
  seatLast[i] = at;
  if (r.turn == 0 || r.turn != st.turn || r.uid != st.holder) return;
  if (r.turn != seenTurn) { seenTurn = r.turn; seenCseq = 0; seenCx = r.cx; }
  if (r.cseq > seenCseq) { seenCx = r.cx; seenCseq = r.cseq; stepAt = at; }
  if (referee && st.phase == P_TURN) {     // 輪到的人送來的游標、選的格子
    if (r.cseq > st.cseq) { st.cx = constrain(r.cx, st.lo, st.hi); st.cseq = r.cseq; push = true; }
    if (r.pick != NO_CELL) choose(at + clockDiff, r.pick, r.late);
  }
}
bool better(const State &a, const State &b) {   // 同時有兩個裁判：人多的那一邊留下，一樣多就看編號小的
  int na = aliveCount(a), nb = aliveCount(b);
  return na != nb ? na > nb : a.ref < b.ref;
}
void onState(const State &s, float at) {
  if (s.ref == myUid) { newUid(); return; }
  bool same = joined && !referee && s.ref == st.ref;
  if (joined && !same && !better(s, st) && (referee || at - lastHeard < 0.5f)) return;
  float d = s.now - at;                    // 裁判的時鐘比我的快幾秒（含無線在路上的時間）
  if (!same || fabsf(d - clockDiff) > 0.5f) clockDiff = d;
  else if (d > clockDiff) clockDiff = d;   // 在路上花最少時間的那一包最準
  else clockDiff -= 0.0002f;               // 慢慢往回放，兩邊時鐘快慢差一點點也跟得上
  if (!joined) Serial.printf("[密碼] 加入了（裁判是 %d）\n", s.ref);
  if (referee) Serial.printf("[密碼] 有另一個裁判 %d，聽它的\n", s.ref);
  st = s;
  if (st.seats > MAX_BOARDS) st.seats = MAX_BOARDS;
  joined = true;
  referee = false;
  seatPending = false;
  lastHeard = at;
  if (st.turn != seenTurn) { seenTurn = st.turn; seenCseq = st.cseq; seenCx = st.cx; }
  else if (st.cseq > seenCseq) { seenCseq = st.cseq; seenCx = st.cx; stepAt = at; }
}
void receive() {
  int len;
  while ((len = link.read(&rx, sizeof(rx))) > 0) {
    if (len == (int)sizeof(Report) && rx.kind == K_REPORT) onReport(rx.r, link.at());
    else if (len == (int)sizeof(State) && rx.kind == K_STATE) onState(rx.s, link.at());
  }
}

// ───── 畫面：共用的畫圖工具（五款 16×16 派對遊戲都一樣） ─────
float fb[HEIGHT][WIDTH][3];                // 這一格的畫面（先混在這裡，最後一次送出去）
const float MID = 7.5f;                    // 畫面正中間
const C3 C_WHITE = {230, 230, 230}, C_RED = {255, 0, 0}, C_LILAC = {130, 50, 255};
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
float frac(float v) { return v - floorf(v); }
float noise(int a, int b) {                // 固定的亂數 0–1（同樣的 a、b 每次都一樣）
  uint32_t h = (uint32_t)a * 374761393u + (uint32_t)b * 668265263u;
  h = (h ^ (h >> 13)) * 1274126177u;
  h ^= h >> 16;
  return (h & 0xFFFF) / 65536.0f;
}
C3 mixC(C3 a, C3 b, float k) { k = clamp01(k); return {a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k}; }
C3 dimC(C3 c, float k) { return {c.r * k, c.g * k, c.b * k}; }
C3 rainbow(float h) {                      // 彩虹：h 走 0–1 繞一圈
  h = frac(h) * 6;
  return {255 * clamp01(fabsf(h - 3) - 1), 220 * clamp01(2 - fabsf(h - 2)), 255 * clamp01(2 - fabsf(h - 4))};
}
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
void bigDigit(int d, float x0, int y0, C3 c, float k = 1) { for (int r = 0; r < 9; r++) for (int q = 0; q < 7; q++) if (BIG[d][r] >> (6 - q) & 1) put(x0 + q, y0 + r, c, k); }
void smallDigit(int d, float x0, int y0, C3 c, float k = 1) { for (int r = 0; r < 7; r++) for (int q = 0; q < 5; q++) if (SMALL[d][r] >> (4 - q) & 1) put(x0 + q, y0 + r, c, k); }
void number(int n, C3 c, float k = 1, int y = 3, bool small = false) {   // 置中的數字 0–99
  int w = small ? 5 : 7, two = n > 9, x0 = (WIDTH - (two ? 2 * w + 1 : w)) / 2;
  if (two) { if (small) smallDigit(n / 10 % 10, x0, y, c, k); else bigDigit(n / 10 % 10, x0, y, c, k); x0 += w + 1; }
  if (small) smallDigit(n % 10, x0, y, c, k); else bigDigit(n % 10, x0, y, c, k);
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
          float q = d / fmaxf(rr, 0.1f) + cool * 0.9f + (noise(x + y * 16, k) - 0.5f) * (0.25f + cool * 0.8f);
          if (q < 1.05f) put(x, y, q < 0.35f ? C3{255, 235, 150} : q < 0.6f ? C3{255, 150, 0} : q < 0.85f ? C3{255, 50, 0} : C3{130, 5, 0});
        }
      }
      float sh = fabsf(d - e * 24);
      if (e < 0.6f && sh < 1) put(x, y, {255, 230, 170}, (1 - sh) * (1 - e / 0.6f));
      if (e > 0.9f && noise(x / 2 * 13 + (int)((y + e * 7) / 2), seed) < 0.3f * smoke) put(x, y, {42, 42, 42});
    }
  for (int i = 0; i < 26; i++) {           // 火星
    float a = noise(i, seed) * 6.283f, v = 7 + 15 * noise(i, seed + 5), life = 0.7f + 0.9f * noise(i, seed + 9), u = e - 0.08f;
    if (u > life) continue;
    float s = v * u * (1 - u * 0.25f);
    put(cx + cosf(a) * s, cy + sinf(a) * s + 7 * u * u, u < life * 0.35f ? C3{255, 220, 90} : u < life * 0.7f ? C3{255, 90, 0} : C3{150, 10, 0});
  }
}
float rainbowOut(float e, float len) {     // 整面彩虹從中間往外擴、一直流；e：第幾秒，len：幾秒後淡掉（回傳現在多亮 0–1）
  float out = clamp01((len - e) / 0.4f);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      float d = hypotf(x - MID, y - MID);
      put(x, y, rainbow(d / 13 - e * 0.75f + sinf(atan2f(y - MID, x - MID) * 3 + e * 2) * 0.05f), clamp01(e * 18 - d) * out);
    }
  for (int i = 0; i < 12; i++) {           // 亮片
    float v = e * 5 + i * 0.37f;
    int q = (int)floorf(v);
    put((int)(noise(i, q) * 16), (int)(noise(i, q + 99) * 16), {255, 255, 255}, (1 - frac(v)) * out);
  }
  return out;
}

// ───── 畫面：終極密碼 ─────
float act = 0;                             // 範圍有多綠（輪到我時慢慢變過去）
int lastPhase = -1;
float lastPhaseAt = -1e9f, lastNow = 0;

void tile(int i, C3 c, float k = 1) {      // 第 i 格（0–63）：一格是 2×2 顆燈，右下角那顆暗一點，才看得出一格一格
  int x = (i & 7) * 2, y = (i >> 3) * 2;
  C3 v = dimC(c, k);
  put(x, y, v);
  put(x + 1, y, v);
  put(x, y + 1, v);
  put(x + 1, y + 1, dimC(c, k * 0.3f));
}
void solid(int i, C3 c) {                  // 第 i 格：四顆燈一樣亮（游標、選好的那格、燒起來的格子）
  int x = (i & 7) * 2, y = (i >> 3) * 2;
  put(x, y, c);
  put(x + 1, y, c);
  put(x, y + 1, c);
  put(x + 1, y + 1, c);
}
void drawSearch(float now) {               // 還在找別人：淡紫從中間往外一圈一圈
  float r = fmodf(now * 10, 11);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) put(x, y, C_LILAC, 0.5f - 0.25f * fabsf(hypotf(x - MID, y - MID) - r));
}
void drawFill(float a) {                   // 新的一局：格子從左上角斜斜鋪滿，最前面那排偏白
  float h = a / (FILL_SEC * 0.8f) * 16;
  for (int i = 0; i < 64; i++) {
    int d = (i & 7) + (i >> 3);
    if (d < h) tile(i, mixC(RANGE_C, C_WHITE, 1 - (h - d) / 3), 0.8f);
  }
}
void drawLoser(float a, float T) {         // 我選到炸彈：從那一格炸開，炸完留下一個洞，邊邊還在燒
  float bx = (st.bomb & 7) * 2 + 0.5f, by = (st.bomb >> 3) * 2 + 0.5f;
  if (a < BOOM_ANIM) boom(a, bx, by, 5);
  if (a <= 0.9f) return;
  float k = clamp01((a - 0.9f) / 0.6f);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) {
      float d = hypotf(x - bx, y - by);
      if (d < 2.6f) put(x, y, d < 1.5f ? C3{0, 0, 0} : C3{255, 70, 0}, k);
      else if (noise(x, y * 7) < 0.4f - d * 0.02f) put(x, y, {160, 15, 0}, k * (0.3f + 0.7f * noise(x * 16 + y, (int)(T * 8))));   // 四周的餘火
    }
}
void drawFrameRing(int i, float T) {       // 只剩第 i 格：綠色的框從那一格一圈一圈往外擴
  float cx = (i & 7) * 2 + 0.5f, cy = (i >> 3) * 2 + 0.5f, r = 2.5f + (int)(frac(T) * 4);
  for (int y = 0; y < HEIGHT; y++)
    for (int x = 0; x < WIDTH; x++) if (fabsf(fmaxf(fabsf(x - cx), fabsf(y - cy)) - r) < 0.6f) put(x, y, TURN_C, 0.4f);
}
void drawBurn(int pick, float a, float T, C3 rc) {   // 沒中：要熄的那段先變橘，再從選的那格一路燒到底
  for (int i = st.cutA; i <= st.cutB; i++) {
    float tb = MARK_SEC + abs(i - pick) / cutRate();   // 這一格幾秒後燒到
    if (a < MARK_SEC) { solid(i, mixC(rc, {255, 90, 0}, a / MARK_SEC)); continue; }
    if (a < tb) { tile(i, {255, 70 + 40 * noise(i, (int)(T * 14)), 0}); continue; }
    float u = (a - tb) / 0.35f;
    if (u >= 1) continue;
    solid(i, u < 0.3f ? C3{255, 235, 150} : dimC({255, 60, 0}, 1 - u));
    put((i & 7) * 2 + (noise(i, 4) < 0.5f ? 0 : 1), (i >> 3) * 2 - (int)(u * 3), {255, 150, 0}, 1 - u);   // 往上飄的火星
  }
}
void phaseSounds(float now) {              // 換階段的聲音：剛換的才響（晚收到的就不補）
  if (!joined || (st.phase == lastPhase && st.phaseAt == lastPhaseAt)) return;
  lastPhase = st.phase;
  lastPhaseAt = st.phaseAt;
  float a = now + clockDiff - st.phaseAt;
  if (a > (st.phase == P_BOOM ? 0.8f : 0.3f)) return;   // 爆炸只有一片會響，晚一點收到也要響
  if (st.phase == P_BOOM) {                // 選到炸彈的那片是爆炸聲；其他片贏了，等爆炸聲結束一起放音樂
    beepN = 0;
    if (st.loser == myUid) { blast = true; noiseAt = now; }
    else for (int i = 0; i < NOTES; i++) addBeep(now - a + TUNE_AT + TUNE[i].at * BEAT, TUNE[i].hz, TUNE[i].len * BEAT - 0.045f, VOLUME);
  }
  else if (st.phase == P_CUT && st.holder == myUid) {                  // 沒中：選的人那片「呼～」一聲，熄掉時劈哩啪啦
    addBeep(now, 1250, 0.05f, VOLUME * 0.8f);
    addBeep(now + 0.09f, 950, 0.07f, VOLUME * 0.7f);
    float d = (st.cutB - st.cutA) / cutRate();
    for (int i = 0; i < 7; i++) addBeep(now + MARK_SEC - 0.15f + i * d / 7, 2700 - i * 220, 0.009f, SOFT_VOLUME);
  } else if (st.phase == P_FILL && st.first == myUid)                  // 新的一局：第一個選的人那片
    for (int i = 0; i < 4; i++) addBeep(now + i * 0.14f, 1100 + i * 280, 0.03f, SOFT_VOLUME);
  else if (st.phase == P_SEAT) { addBeep(now, 1500, 0.03f, SOFT_VOLUME); addBeep(now + 0.07f, 2000, 0.03f, SOFT_VOLUME); }
}
void drawScreen(float now, float dt) {
  clearFb();
  float T = now + clockDiff;
  int ph = joined ? st.phase : -1, pick = st.pick;
  float a = T - st.phaseAt;
  bool holderMe = joined && st.holder == myUid;
  if (ph == P_TURN && myLive && myPick != NO_CELL) { ph = P_PICK; a = now - pickAt; pick = myPick; }   // 我剛按確定，裁判還沒回：先閃我選的那格
  a = fmaxf(a, 0);
  bool playing = ph == P_TURN || ph == P_PICK || ph == P_CUT;
  act += ((playing && holderMe ? 1 : 0) - act) * fminf(1, dt * 7);
  int cur = holderMe && myLive ? myCx : (seenTurn == st.turn ? seenCx : st.cx);
  bool late = st.tEnd - T < 3, only = st.lo == st.hi;   // 最後 3 秒、只剩一格可以選

  if (ph < 0 || (ph == P_SEAT && me < 0)) drawSearch(now);
  else if (ph == P_SEAT) number(me + 1, NUM_C);
  else if (ph == P_FILL) drawFill(a);
  else if (ph == P_BOOM && st.loser == myUid) drawLoser(a, T);   // 我選到炸彈：只有我這片爆炸
  else if (ph == P_BOOM) rainbowOut(fmaxf(0, a - 0.1f), BOOM_SEC - 0.1f);   // 別人選到炸彈：我贏了
  else {
    C3 rc = mixC(RANGE_C, TURN_C, act);    // 範圍：輪到的那片從青換成綠
    if (only) {                            // 只剩一格：會閃的那片就是輪到的人，其他人的一直亮著
      solid(st.lo, holderMe && ph == P_TURN ? ((int)(a / LAST_BLINK) % 2 ? TURN_C : CURSOR_C) : dimC(RANGE_C, 0.8f));
      if (holderMe) drawFrameRing(st.lo, T);
    } else for (int i = st.lo; i <= st.hi; i++) {
      int x = i & 7, y = i >> 3;
      float k = holderMe ? 1 : WATCH_DIM;
      if (ph == P_PICK) k *= 0.45f;        // 選好了：其他格暗下來
      if (ph == P_TURN && x != (cur & 7) && y != cur >> 3) k *= holderMe ? 0.5f : 0.72f;   // 游標那一列、那一欄比較亮，看得出選到哪
      float w = ph == P_TURN && holderMe && a < 0.7f ? fabsf(hypotf(x - 3.5f, y - 3.5f) - a * 11) : 9;   // 剛輪到我：從中間亮一圈白光
      if (w < 1.3f) tile(i, mixC(rc, C_WHITE, 1 - w / 1.3f));
      else tile(i, rc, k);
    }
    if (ph == P_CUT) drawBurn(pick, a, T, rc);
    if (ph == P_PICK && (holderMe || !only)) solid(pick, (int)(a * 12) % 2 ? dimC(rc, 0.4f) : CURSOR_C);   // 選好了：那一格快閃，等揭曉
    if (ph == P_TURN && !only) {           // 游標：大家一起閃，剛動過就亮著；最後 3 秒閃得很快
      bool on = now - stepAt < 0.25f || (int)floorf(T * (late ? 16 : 6)) % 2 == 0;
      solid(cur, on ? CURSOR_C : mixC(rc, CURSOR_C, 0.3f));
    }
  }
  if (!link.ready()) put(WIDTH - 1, 0, C_RED);   // 無線沒開成功：右上角紅色
  sendFb();
}

void setup() {
  begin();
#ifdef __EMSCRIPTEN__
  brightness(0.45f);                       // 網頁預覽：照 BRIGHT 會暗到看不見，預覽另外調亮（板子上照 BRIGHT）
#else
  brightness(BRIGHT);
#endif
  myUid = link.id();
  searchUntil = 1.5f + myUid % 50 / 100.0f;   // 同時開機的錯開一點，才分得出先後
  st.hi = 63;
  st.holder = st.first = st.loser = NO_ID;
  st.pick = NO_CELL;
}

void loop() {
  float now = seconds(), dt = fminf(0.1f, fmaxf(0, now - lastNow));
  lastNow = now;
  receive();
  if (!joined && now >= searchUntil) firstReferee(now);
  buildOrder();
  if (joined && !referee && now - lastHeard > 1.2f + 0.35f * (me >= 0 ? me : N + myUid % 10)) { takeOver(now); buildOrder(); }
  playerStep(now, dt);
  if (referee) refereeStep(now);
  else sendReport(now);
  phaseSounds(now);
  runSounds(now);
  drawScreen(now, dt);
  show();
}
