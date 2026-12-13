#!/bin/bash
# Mac 安裝程式與啟動器的情境測試，在 Windows 的 Git Bash 模擬（沒有 Mac 時用；Finder、Gatekeeper 等仍要借 Mac 實測）。
# 安裝包是假的（小小的假壓縮檔，git 轉給開發機的 git），放在名稱有空格的資料夾（像隨身碟的「NO NAME」）：
#   i5 隨身碟名稱有空格　c1 下載程式失敗後重跑　c2 git、emsdk 解壓到一半後重跑
#   i6 M 系列 Mac 沒裝 Rosetta（自己裝、要密碼、裝不起來、從管線讀進來）　i7 桌面上的 babit.command 是 symlink
#   u4 壓縮檔複製到電腦就說「可以拔下來」、之後的程式不在隨身碟上跑　u5 Mac安裝.command 拔掉隨身碟後不再讀自己
#   u6 安裝程式只下載到一半　k1 隨身碟的 ota_code.txt（無線上傳的代碼）
# 用法：bash tests/install_mac.sh（BABIT_TEST_DIR 改暫存位置）。用連接埠 8936。
set -u
HERE="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${BABIT_TEST_DIR:-${TMPDIR:-/tmp}/babit-tests/mac-$(date +%Y%m%d-%H%M%S)}"
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"   # C:/… 寫法的冒號會把 PATH 拆開（下面的替身指令放在 PATH 裡）
BRANCH="$(git -C "$HERE" rev-parse --abbrev-ref HEAD)"
REALPACK="${BABIT_PACK:-$HOME/Desktop/babit安裝包}"
[ -f "$REALPACK/emsdk-6.0.8.zip" ] || REALPACK="$HOME/Desktop/Babit巴比特/Babit隨身碟/babit安裝包"   # 147 上放在這裡（上一層就是隨身碟最上層的樣子）
[ -f "$REALPACK/emsdk-6.0.8.zip" ] || { echo "找不到真的安裝包（要用裡面的 emsdk-6.0.8.zip）：用 BABIT_PACK 指到「babit安裝包」資料夾"; exit 2; }
SYSGIT="$(command -v git)"
bad=0
check() { if [ "$1" = 0 ]; then echo "  ok   $2"; else echo "  FAIL $2"; bad=$((bad + 1)); fi; }
echo "暫存資料夾：$WORK"

# 假的安裝包（mac-intel 與 mac-arm64 各一份）：git 轉給開發機的 git；python 一律失敗，所以安裝會停在「網頁預覽編譯器測試失敗」
mkpack() {
  local p="$1" plat="$2" s="$WORK/src-$2"
  mkdir -p "$s/git/bin" "$s/git/libexec/git-core" "$s/git/share/git-core/templates" \
           "$s/py/python-3.13.3-0/bin" "$s/node/node-v24/bin" "$s/wasm/install/emscripten" "$s/wasm/install/bin" "$s/ac"
  printf '#!/bin/bash\nunset GIT_EXEC_PATH GIT_TEMPLATE_DIR\nexec "%s" "$@"\n' "$SYSGIT" > "$s/git/bin/git"
  printf '#!/bin/bash\n[ -n "${BABIT_PWDLOG:-}" ] && pwd > "$BABIT_PWDLOG"\nexit 1\n' > "$s/py/python-3.13.3-0/bin/python3"   # u4：記下在哪個資料夾被執行
  printf '#!/bin/bash\nexit 1\n' > "$s/node/node-v24/bin/node"
  printf '# fake\n' > "$s/wasm/install/emscripten/emcc.py"
  printf '#!/bin/bash\nexit 0\n' > "$s/ac/arduino-cli"
  chmod +x "$s/git/bin/git" "$s/py/python-3.13.3-0/bin/python3" "$s/node/node-v24/bin/node" "$s/ac/arduino-cli"
  mkdir -p "$p/$plat/git" "$p/$plat/emsdk" "$p/$plat/arduino-cli" "$p/libraries"
  # 跟真的安裝包一樣：git、arduino-cli 直接是內容；python、node、wasm 外面包一層資料夾（安裝程式解壓時會去掉）
  tar -czf "$p/$plat/git/dugite-native-v0-fake.tar.gz" -C "$s/git" .
  tar -czf "$p/$plat/emsdk/python-3.13.3-0-fake.tar.gz" -C "$s/py" python-3.13.3-0
  tar -czf "$p/$plat/emsdk/node-v24-fake.tar.gz" -C "$s/node" node-v24
  tar -czf "$p/$plat/emsdk/wasm-binaries-fake.tar.xz" -C "$s/wasm" install
  tar -czf "$p/$plat/arduino-cli/arduino-cli_0_fake.tar.gz" -C "$s/ac" .
  cp "$REALPACK/emsdk-6.0.8.zip" "$p/"
}
# arduino 那段先放好「已裝好」的記號：ESP32 核心與 NeoPixel 不用真的裝
fake_arduino_done() { mkdir -p "$1/tools/arduino/data/packages/esp32/hardware/esp32/3.3.11" "$1/tools/arduino/user/libraries/Adafruit_NeoPixel"; }
# Mac 的 tar 是 bsdtar（zip 也解得開）；Git Bash 的是 GNU tar，所以安裝程式裡的 tar 改用 Windows 內建的 bsdtar
TSHIM="$WORK/tarshim"; mkdir -p "$TSHIM"
printf '#!/bin/bash\nexec "%s" "$@"\n' "$(cygpath -u "$SYSTEMROOT")/System32/tar.exe" > "$TSHIM/tar"; chmod +x "$TSHIM/tar"
run_install() { PATH="$TSHIM:$PATH" BABIT_NEED_GB=1 BABIT_NO_SHORTCUT=1 BABIT_BRANCH="$BRANCH" bash "$HERE/install.sh" < /dev/null 2>&1; }
head_ok() { "$SYSGIT" -C "$1" rev-parse --verify -q HEAD > /dev/null 2>&1; }

PACK="$WORK/USB DISK/babit安裝包"
mkpack "$PACK" mac-intel

# I5：隨身碟名稱有空格
D="$WORK/i5"; fake_arduino_done "$D"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/i5.log"
echo "$out" | grep -q "網頁預覽編譯器測試失敗" && [ -f "$D/station/server.js" ]
check $? "I5 隨身碟名稱有空格：找得到安裝包裡的每個壓縮檔，裝到網頁預覽那一步"

# K1：無線上傳的代碼（2026-12-09）。安裝包裡有 ota_code.txt 就複製成 local/ota_code.txt（已經有也蓋過去）；沒有就略過、原本的留著；不印代碼
D="$WORK/k1"; fake_arduino_done "$D"
printf '  K1-First-Code\r\n' > "$PACK/ota_code.txt"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/k1-a.log"
[ "$(tr -d ' \r\n' < "$D/local/ota_code.txt" 2>/dev/null)" = "K1-First-Code" ] && echo "$out" | grep -q "代碼" && ! echo "$out" | grep -q "K1-First-Code"
check $? "K1 安裝包有 ota_code.txt：複製成 local/ota_code.txt，畫面上不印代碼"
printf 'K1-Second-Code\n' > "$PACK/ota_code.txt"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/k1-b.log"
[ "$(tr -d ' \r\n' < "$D/local/ota_code.txt" 2>/dev/null)" = "K1-Second-Code" ]
check $? "K1 重跑、隨身碟帶的是新的代碼：蓋過去"
rm -f "$PACK/ota_code.txt"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/k1-c.log"
[ "$(tr -d ' \r\n' < "$D/local/ota_code.txt" 2>/dev/null)" = "K1-Second-Code" ] && ! echo "$out" | grep -q "代碼" && echo "$out" | grep -q "網頁預覽編譯器測試失敗"
check $? "K1 安裝包沒有 ota_code.txt：略過（原本的留著），照樣往下裝"

# M1、M2：Mac 內建的 bash 是 3.2、用的是 macOS 的語系，這兩個坑在 Git Bash（bash 5）跑不出來，改用讀程式的方式擋。
#   2026-12-03 學員的 Mac 貼一行指令安裝，一開始就停在「bash: line 44: DEST?: unbound variable」，兩個坑一起踩到：
#   M1 變數後面直接接中文字（"$DEST）"）：Mac 的 bash 會把中文字的第一個位元組算進變數名，變成找不到的變數（set -u 直接停）。要寫 "${DEST}）"
#   M2 樣式裡的字元範圍（[!\ -~]）：新版 macOS 的語系排序不照 ASCII，範圍會漏字，英文路徑也被當成有中文
for f in install.sh babit.command "usb/Mac安裝.command"; do
  hits="$(LC_ALL=C grep -nP '\$[A-Za-z_][A-Za-z0-9_]*[\x80-\xff]' "$HERE/$f" | cut -d: -f1 | tr '\n' ' ')"
  [ -z "$hits" ]; check $? "M1 ${f}：變數後面沒有直接接中文字（要寫成 \${名稱}）${hits:+ → 第 ${hits}行}"
  hits="$(LC_ALL=C grep -nE '\[[!^]?(\\.|[^] ])-(\\.|[^] ])' "$HERE/$f" | grep -v '^[0-9]*:[[:space:]]*#' | cut -d: -f1 | tr '\n' ' ')"
  [ -z "$hits" ]; check $? "M2 ${f}：樣式裡沒有用字元範圍${hits:+ → 第 ${hits}行}"
done

# I8：安裝位置有中文：停下來，說出現在的位置（判斷的寫法換過，行為要一樣）
out="$(BABIT_PACK="$PACK" BABIT_DEST="$WORK/中文資料夾/babit" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/i8.log"
echo "$out" | grep -q "安裝位置要是英文路徑（現在是 .*中文資料夾/babit）" && [ ! -d "$WORK/中文資料夾" ]
check $? "I8 安裝位置有中文：停下來，說出現在的位置"

# C1：第一次下載程式失敗，修好再重跑，要能把程式下載回來
D="$WORK/c1"; fake_arduino_done "$D"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$WORK/no-such-repo" run_install)"; echo "$out" > "$WORK/c1-first.log"
echo "$out" | grep -q "請確認網路連線"; check $? "C1 第一次：程式來源連不到 → 停在下載程式（請確認網路連線）"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/c1-again.log"
[ -f "$D/station/server.js" ] && head_ok "$D" && ! echo "$out" | grep -q "程式已經在了"
check $? "C1 重跑：沒下載完的程式重新下載"

# C2：git 與 emsdk 解壓到一半（主程式在、其他沒有），重跑要整個重新解開
D="$WORK/c2"; fake_arduino_done "$D"
mkdir -p "$D/tools/git/bin" "$D/tools/emsdk/upstream/emscripten"
printf '#!/bin/bash\nexit 1\n' > "$D/tools/git/bin/git"; chmod +x "$D/tools/git/bin/git"
printf '# half\n' > "$D/tools/emsdk/upstream/emscripten/emcc.py"
out="$(BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/c2.log"
[ -f "$D/station/server.js" ] && [ -f "$D/tools/emsdk/.emscripten" ] && echo "$out" | grep -q "網頁預覽編譯器測試失敗"
check $? "C2 重跑：解壓到一半的 git、emsdk 重新解開，程式下載回來"

# I6：M 系列 Mac 沒裝 Rosetta（uname 說 arm64、arch -x86_64 失敗）：安裝程式自己裝（softwareupdate），裝好接著往下裝。
#     替身：arch 看記號檔判斷有沒有 Rosetta；softwareupdate 記下參數、把標準輸入讀光（它沒帶同意授權的參數時會這樣等人打字）、
#     裝得起來就放記號（SU_NEEDS_ROOT=1 時要經過 sudo 才裝得起來）；sudo 記下參數，SUDO_OK=1 才照跑後面的指令
SHIM="$WORK/shim"; mkdir -p "$SHIM"
printf '#!/bin/bash\necho arm64\n' > "$SHIM/uname"
printf '#!/bin/bash\n[ -f "${ROSETTA_MARK:-/no/such/file}" ]\n' > "$SHIM/arch"
printf '#!/bin/bash\necho "$*" >> "$SU_LOG"\ncat > /dev/null\n[ "${SU_NEEDS_ROOT:-}" = 1 ] && [ "${AS_ROOT:-}" != 1 ] && exit 1\n: > "$ROSETTA_MARK"\n' > "$SHIM/softwareupdate"
printf '#!/bin/bash\necho "sudo $*" >> "$SU_LOG"\n[ "${SUDO_OK:-}" = 1 ] || exit 1\nAS_ROOT=1 exec "$@"\n' > "$SHIM/sudo"
chmod +x "$SHIM/uname" "$SHIM/arch" "$SHIM/softwareupdate" "$SHIM/sudo"
P6="$WORK/pack6/babit安裝包"; mkpack "$P6" mac-arm64
# 學員在終端機貼「curl … | bash」：安裝程式是從管線讀進來的
run_install_piped() { cat "$HERE/install.sh" | PATH="$SHIM:$TSHIM:$PATH" BABIT_NEED_GB=1 BABIT_NO_SHORTCUT=1 BABIT_BRANCH="$BRANCH" bash 2>&1; }

D="$WORK/i6"; fake_arduino_done "$D"
out="$(ROSETTA_MARK="$WORK/i6.rosetta" SU_LOG="$WORK/i6.su" PATH="$SHIM:$PATH" BABIT_PACK="$P6" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/i6.log"
grep -q -- "--install-rosetta --agree-to-license" "$WORK/i6.su" 2>/dev/null && ! grep -q "sudo" "$WORK/i6.su" \
  && echo "$out" | grep -q "Rosetta" && echo "$out" | grep -q "網頁預覽編譯器測試失敗" && [ -f "$D/station/server.js" ]
check $? "I6 M 系列 Mac 沒裝 Rosetta：安裝程式自己裝好（不用密碼），接著往下裝"

D="$WORK/i6b"; fake_arduino_done "$D"
out="$(ROSETTA_MARK="$WORK/i6b.rosetta" SU_LOG="$WORK/i6b.su" SU_NEEDS_ROOT=1 SUDO_OK=1 PATH="$SHIM:$PATH" BABIT_PACK="$P6" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/i6b.log"
grep -q "sudo softwareupdate --install-rosetta --agree-to-license" "$WORK/i6b.su" 2>/dev/null \
  && echo "$out" | grep -q "登入密碼" && echo "$out" | grep -q "網頁預覽編譯器測試失敗" && [ -f "$D/station/server.js" ]
check $? "I6b 這台 Mac 裝 Rosetta 要管理者密碼：改用 sudo 裝、先說明要輸入登入密碼，裝好接著往下裝"

out="$(ROSETTA_MARK="$WORK/i6c.rosetta" SU_LOG="$WORK/i6c.su" SU_NEEDS_ROOT=1 PATH="$SHIM:$PATH" BABIT_PACK="$P6" BABIT_DEST="$WORK/i6c" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/i6c.log"
echo "$out" | grep -q "【安裝沒有完成】" && echo "$out" | grep -q "sudo softwareupdate --install-rosetta" && [ ! -d "$WORK/i6c/tools" ]
check $? "I6c Rosetta 裝不起來：停下來，說明要貼哪一行指令"

D="$WORK/i6d"; fake_arduino_done "$D"
out="$(ROSETTA_MARK="$WORK/i6d.rosetta" SU_LOG="$WORK/i6d.su" BABIT_PACK="$P6" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install_piped)"; echo "$out" > "$WORK/i6d.log"
echo "$out" | grep -q "網頁預覽編譯器測試失敗" && [ -f "$D/station/server.js" ]
check $? "I6d 貼「curl … | bash」安裝：裝 Rosetta 的指令不會把還沒跑到的安裝程式當成輸入讀掉"

# U6：安裝程式只下載到一半（網路斷掉）：什麼都不做，不能跑半支程式
out="$(head -n 60 "$HERE/install.sh" | BABIT_PACK="$PACK" BABIT_DEST="$WORK/u6" BABIT_REPO="$HERE" BABIT_NEED_GB=1 BABIT_NO_SHORTCUT=1 bash 2>&1)"; echo "$out" > "$WORK/u6.log"
! echo "$out" | grep -q "babit 安裝" && [ ! -d "$WORK/u6" ]
check $? "U6 安裝程式只下載到一半：什麼都沒做"

# I7：桌面上的 babit.command 是指到安裝資料夾的 symlink：要找得到程式資料夾、啟動編譯站
R="$WORK/root7"; mkdir -p "$R/station" "$WORK/desk7"
cp "$HERE/babit.command" "$R/"
printf '%s\n' 'require("fs").writeFileSync(__dirname + "/started.txt", "ok");' \
  'require("http").createServer((q, r) => r.end("ok")).listen(Number(process.env.BATOPIXEL_PORT), "127.0.0.1");' \
  'setTimeout(() => process.exit(0), 3000);' > "$R/station/server.js"
(cd "$WORK/desk7" && MSYS=winsymlinks:lnk ln -sf "$R/babit.command" babit.command)
BATOPIXEL_PORT=8936 BABIT_NO_BROWSER=1 bash "$WORK/desk7/babit.command" < /dev/null > "$WORK/i7.log" 2>&1
[ -f "$R/station/started.txt" ]; check $? "I7 從桌面的 symlink 打開：找得到程式資料夾，編譯站有啟動"

# U4：壓縮檔都複製到電腦後就說「可以拔下來」，之後才解壓、第一次編譯；之後開的程式不在隨身碟的資料夾裡跑
#     （模擬從隨身碟按兩下：在安裝包資料夾裡開始跑；假的 python 在第一次編譯時記下自己在哪個資料夾）
D="$WORK/u4"; fake_arduino_done "$D"
out="$(cd "$PACK" && BABIT_PWDLOG="$WORK/u4-pwd.txt" BABIT_PACK="$PACK" BABIT_DEST="$D" BABIT_REPO="$HERE" run_install)"; echo "$out" > "$WORK/u4.log"
echo "$out" | grep -E '複製網頁預覽編譯器|可以拔下來|安裝網頁預覽編譯器|第一次編譯' | tr '\n' '|' \
  | grep -q '複製網頁預覽編譯器.*|.*可以拔下來.*|.*安裝網頁預覽編譯器.*|.*第一次編譯'
check $? "U4 壓縮檔複製到電腦後就說「可以拔下來」，之後才解壓、第一次編譯"
pwd4="$(cat "$WORK/u4-pwd.txt" 2>/dev/null)"
[ -n "$pwd4" ] && case "$pwd4" in "$WORK/USB DISK"*) false ;; *) true ;; esac
check $? "U4 第一次編譯的程式不在隨身碟的資料夾裡跑（${pwd4:-沒有記錄}）"

# U5：從隨身碟按兩下 Mac安裝.command，安裝程式說「可以拔下來」後隨身碟就不見了：.command 不能再回去讀自己
#     （模擬：檔案內容換成一堆會被執行到的行），安裝程式也不能在隨身碟的資料夾裡跑。安裝程式用假的
S5="$WORK/u5stick/babit安裝包"; V5="$WORK/u5srv"; mkdir -p "$S5" "$V5"
cp "$HERE/usb/Mac安裝.command" "$S5/"
cat > "$V5/install.sh" <<'EOF'
echo "  fake installer pwd=$(pwd)"
echo "  隨身碟用完了，可以拔下來給下一位同學"
for i in $(seq 1 300); do echo 'echo GARBAGE-LINE-EXECUTED'; done > "$BABIT_PACK/Mac安裝.command"
echo "  完成！"
EOF
node "$HERE/tests/fake_raw.js" "$(cygpath -w "$V5")" 8936 & SRV=$!
for i in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:8936/install.sh" && break; sleep 0.2; done
out="$(cd "$S5" && BABIT_SCRIPT_URL="http://127.0.0.1:8936/install.sh" bash "$S5/Mac安裝.command" < /dev/null 2>&1)"; echo "$out" > "$WORK/u5.log"
kill "$SRV" 2>/dev/null
echo "$out" | grep -q "完成！" && ! echo "$out" | grep -q GARBAGE
check $? "U5 隨身碟不見之後 .command 不再讀自己（沒有執行到換掉的內容）"
pwd5="$(echo "$out" | sed -n 's/.*fake installer pwd=//p')"
[ -n "$pwd5" ] && case "$pwd5" in "$WORK/u5stick"*) false ;; *) true ;; esac
check $? "U5 安裝程式不在隨身碟的資料夾裡跑（${pwd5:-沒有記錄}）"

if [ "$bad" = 0 ]; then echo; echo "全部通過 → PASS"; else echo; echo "$bad 項不符 → FAIL"; fi
[ "$bad" = 0 ]
