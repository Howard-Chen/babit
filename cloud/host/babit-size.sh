#!/usr/bin/env bash
# 雲端版的兩台主機（巴特 2026-12-25）：同一個網址，平常由小主機 babit-daily 接（一直開著），上課時另外開大主機 babit-lesson，
# 準備好了才把網址切過去，下課切回來、大主機連硬碟刪掉。開、切、刪由老師電腦上的 Babit 控制台（dev/cloud-console）做。
# 大主機是當場複製小主機的硬碟開出來的，所以兩台裝的是同一份東西；開機後各自照記憶體決定自己是哪一種：
#   不到 6 GB  → daily（平常，e2-small）：韌體、預覽各同時 1 份，編譯站最多用 1400m，不夠的用硬碟上的虛擬記憶體
#   6 GB 以上  → class（上課，e2-standard-8；開不起來時的備用是別的大機型）：3 份韌體、2 份預覽、10g＝原本上課的設定
# 小主機慢，一份韌體最多編多久也放寬：有無線的程式第一次要把無線的函式庫整個編過，照上課的 4 分鐘會被停掉、成果清掉，永遠編不完。
# 做完再暖機（每個編譯槽先編一份一般的、一份有無線的），結果寫在 /run/babit-size.json，控制台看它知道好了沒。
#
# 誰接網址：兩台用同一條 Cloudflare 通道，通道的程式在哪一台跑，學員就連到哪一台。要不要接記在 /var/lib/babit/serving：
#   - 小主機第一次裝好就接；大主機剛複製出來一定不接（主機編號跟記著的不同），等控制台 serve on
#   - 通道的容器不讓 Docker 自己開（restart=no），改由 babit-tunnel.service 顧：大主機才不會一開機、還沒暖機就搶到學員
#   - 看門狗（babit-watch.timer，只有小主機）：上課時大主機不見了、網址連續三次（約三分鐘）不通，小主機自己接回來
# 安裝：cloud/host/install.sh。指令：
#   babit-size boot                         開機服務跑這個（babit-size.service）
#   babit-size state                        給控制台看的狀態（一行 JSON）
#   babit-size serve on｜off                接網址／不接（on 會等到 Cloudflare 登記好；off 會等手上的請求做完）
#   babit-size plan <記憶體 kB>             只印會用什麼設定
#   babit-size env <.env> <那六個值>        只改設定檔那六行（什麼都不印：裡面有金鑰）
set -euo pipefail

STATUS=/run/babit-size.json
WARM=/usr/local/lib/babit/warm.js
SWAP=/swapfile-babit
VAR=${BABIT_VAR:-/var/lib/babit}
WATCH_URL=${BABIT_WATCH_URL:-https://online.bato.tw/version}

plan() {
  [[ "${1:-}" =~ ^[0-9]+$ ]] || { echo "記憶體大小看不懂" >&2; return 2; }
  if [ "$1" -ge 6000000 ]; then echo "class 3 2 10g 90000 240000 20000"; else echo "daily 1 1 1400m 180000 900000 60000"; fi
}

set_line() {   # 檔案 名稱 值：有這一行就改，沒有就加在最後
  if grep -q "^$2=" "$1"; then sed -i "s/^$2=.*/$2=$3/" "$1"
  else
    [ -z "$(tail -c 1 "$1")" ] || echo >> "$1"
    echo "$2=$3" >> "$1"
  fi
}
write_env() {
  [ -f "${1:-}" ] || { echo "找不到設定檔" >&2; return 2; }
  [[ "${2:-}" =~ ^[0-9]+$ && "${3:-}" =~ ^[0-9]+$ && "${4:-}" =~ ^[0-9]+[mg]$ && "${5:-}${6:-}${7:-}" =~ ^[0-9]+$ && -n "${7:-}" ]] || { echo "設定值看不懂" >&2; return 2; }
  set_line "$1" BABIT_FW_SLOTS "$2"
  set_line "$1" BABIT_PREVIEW_SLOTS "$3"
  set_line "$1" BABIT_MEM "$4"
  set_line "$1" BABIT_FW_TIMEOUT "$5"
  set_line "$1" BABIT_FW_TIMEOUT_RADIO "$6"
  set_line "$1" BABIT_PREVIEW_TIMEOUT "$7"
}

status() {     # 階段 大小 暖機秒數
  printf '{"state":"%s","size":"%s","warmSeconds":%s,"at":%s}\n' "$1" "$2" "${3:-0}" "$(date +%s)" > "$STATUS.tmp"
  chmod 644 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}

station_id() { docker ps -q --filter label=com.docker.compose.service=station | head -n 1; }
tunnel_id() { docker ps -aq --filter label=com.docker.compose.service=tunnel | head -n 1; }
my_size() { plan "$(awk '/^MemTotal/{print $2}' /proc/meminfo)" | cut -d ' ' -f 1; }

identity() {   # 主機編號 大小：跟記著的不同（新裝的、或從別台的硬碟複製出來的）印 new，重新決定接不接網址；一樣印 same
  mkdir -p "$VAR"
  if [ "$(cat "$VAR/instance" 2>/dev/null)" = "$1" ]; then echo same; return; fi
  if [ "$2" = daily ]; then touch "$VAR/serving"; else rm -f "$VAR/serving"; fi
  rm -f "$VAR/fails"
  echo "$1" > "$VAR/instance"
  echo new
}

serve() {
  local since
  mkdir -p "$VAR"
  case "${1:-}" in
    on)
      if [ -e "$VAR/serving" ] && systemctl is-active --quiet babit-tunnel; then return 0; fi
      since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
      touch "$VAR/serving"
      systemctl start babit-tunnel
      for _ in $(seq 1 40); do
        # 不用 grep -q：它提早結束會讓前面的 docker logs 變成失敗（pipefail）
        if docker logs --since "$since" "$(tunnel_id)" 2>&1 | grep "Registered tunnel connection" > /dev/null; then return 0; fi
        sleep 1
      done
      rm -f "$VAR/serving"; systemctl stop babit-tunnel
      echo "通道登記不上 Cloudflare" >&2; return 1 ;;
    off) rm -f "$VAR/serving" "$VAR/fails"; systemctl stop babit-tunnel ;;
    *) echo "用法：babit-size serve on｜off" >&2; return 2 ;;
  esac
}

watch() {      # 每分鐘一次。只有小主機、而且現在不是它在接的時候才看
  local n
  [ "${1:-$(my_size)}" = daily ] && [ ! -e "$VAR/serving" ] || return 0
  if curl -s -f -m 10 -o /dev/null "$WATCH_URL"; then rm -f "$VAR/fails"; return 0; fi
  n=$(( $(cat "$VAR/fails" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$VAR/fails"
  if [ "$n" -ge 3 ]; then echo "網址連續 $n 次不通：小主機接回來"; serve on; rm -f "$VAR/fails"; fi
}

state() {
  local st ver
  st=$(cat "$STATUS" 2>/dev/null || true); [ -n "$st" ] || st='{"state":"booting","size":"","warmSeconds":0,"at":0}'
  ver=$(docker inspect -f '{{.Config.Image}}' "$(station_id)" 2>/dev/null | sed -n 's/^babit-cloud:\([0-9a-f]*\)$/\1/p' || true)
  printf '%s,"serving":%s,"tunnel":%s,"version":"%s"}\n' "${st%\}}" \
    "$([ -e "$VAR/serving" ] && echo true || echo false)" "$(systemctl is-active --quiet babit-tunnel && echo true || echo false)" "$ver"
}

boot() {
  local size fw pv mem tfw tradio tpv dir id t0 kind oba
  read -r size fw pv mem tfw tradio tpv <<< "$(plan "$(awk '/^MemTotal/{print $2}' /proc/meminfo)")"
  status setup "$size"
  kind=$(identity "$(curl -s -f -m 10 -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/instance/id)" "$size")
  id=$(tunnel_id); [ -z "$id" ] || docker update --restart=no "$id" > /dev/null
  if [ ! -e "$VAR/serving" ] && [ -n "$id" ]; then docker stop -t 190 "$id" > /dev/null; fi
  # 虛擬記憶體：小主機同時編一份韌體和一份預覽時才夠用（大主機用不到，開著也沒影響）
  if [ ! -f "$SWAP" ]; then fallocate -l 2G "$SWAP.tmp"; chmod 600 "$SWAP.tmp"; mkswap "$SWAP.tmp" > /dev/null; mv "$SWAP.tmp" "$SWAP"; fi
  grep -q "^$SWAP " /proc/swaps || swapon "$SWAP"
  # 現在部署的是哪個資料夾：看編譯站容器的標籤（換版本之後不用改這裡）
  dir=$(docker ps -a --filter label=com.docker.compose.service=station --format '{{.Label "com.docker.compose.project.working_dir"}}' | head -n 1)
  [ -n "$dir" ] && [ -f "$dir/.env" ] || { status error "$size"; echo "找不到部署的資料夾（還沒部署過？）" >&2; return 1; }
  write_env "$dir/.env" "$fw" "$pv" "$mem" "$tfw" "$tradio" "$tpv"
  ( cd "$dir" && docker compose up -d --no-deps station )
  for _ in $(seq 1 90); do
    id=$(station_id)
    [ -n "$id" ] && docker exec "$id" /opt/babit/cloud/healthcheck.sh > /dev/null 2>&1 && break
    sleep 1
  done
  # 複製出來的主機：歐巴助教的資料代號換一個，控制台才知道這是新的一份紀錄、從頭下載
  if [ "$kind" = new ]; then
    oba=$(docker ps -q --filter label=com.docker.compose.service=oba | head -n 1)
    [ -z "$oba" ] || docker exec "$oba" rm -f /data/id
  fi
  if [ -e "$VAR/serving" ]; then systemctl start babit-tunnel; fi
  status warming "$size"
  t0=$(date +%s)
  if docker exec -i "$(station_id)" sh -c 'exec "$(ls -d /opt/babit/tools/emsdk/node/*/bin/node | head -n 1)" - "$1"' sh "$fw" < "$WARM"; then
    status ready "$size" $(( $(date +%s) - t0 ))
  else
    status error "$size" $(( $(date +%s) - t0 ))
    return 1
  fi
}

case "${1:-}" in
  boot) boot ;;
  state) state ;;
  serve) serve "${2:-}" ;;
  watch) watch "${2:-}" ;;
  tunnel) exec docker start -a "$(tunnel_id)" ;;            # babit-tunnel.service 跑這個：接著容器的輸出，容器停了它就結束
  tunnel-stop) docker stop -t 190 "$(tunnel_id)" > /dev/null ;;   # 通道會先不收新的、等手上的做完（最多 3 分鐘）
  identity) identity "${2:-}" "${3:-}" ;;
  plan) plan "${2:-}" ;;
  env) shift; write_env "$@" ;;
  *) echo "用法：babit-size boot｜state｜serve on｜serve off｜plan <kB>｜env <.env> <六個值>" >&2; exit 2 ;;
esac
