#!/usr/bin/env bash
# 在小主機 babit-daily 上裝「照大小調整、誰接網址、看門狗」（主機重建過、或改了這個資料夾才要再跑；換工具的版本不用。大主機是複製的，不用裝）：
#   scp -r cloud/host bato@<IP>:/tmp/babit-host && ssh bato@<IP> "sudo bash /tmp/babit-host/install.sh"
# 裝：/usr/local/sbin/babit-size、暖機程式、三個系統服務；限制每個容器的紀錄檔最多 30 MB（一直開著才不會塞滿硬碟）。
# 裝完不會馬上套用：下次開機才跑；要現在跑就 sudo systemctl start babit-size
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "要用 sudo 跑" >&2; exit 1; }
install -m 755 "$here/babit-size.sh" /usr/local/sbin/babit-size
install -d /usr/local/lib/babit
install -m 644 "$here/warm.js" /usr/local/lib/babit/warm.js
for u in babit-size.service babit-tunnel.service babit-watch.service babit-watch.timer; do install -m 644 "$here/$u" "/etc/systemd/system/$u"; done
if [ ! -f /etc/docker/daemon.json ]; then
  printf '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "3" } }\n' > /etc/docker/daemon.json
  echo "紀錄檔上限：設好了（容器重建後才生效）"
elif grep -q max-size /etc/docker/daemon.json; then echo "紀錄檔上限：原本就有"
else echo "注意：/etc/docker/daemon.json 已經有別的設定，沒有動它；紀錄檔沒有上限" >&2
fi
systemctl daemon-reload
systemctl enable babit-size.service babit-watch.timer
systemctl start babit-watch.timer
echo "裝好了：開機時會照主機大小調整"
