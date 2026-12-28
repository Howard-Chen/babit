# 安裝程式的情境測試（Windows）：中途失敗後重跑、解壓到一半被中斷、Windows 帳號是中文名、一行指令、
# 照提示中途拔掉隨身碟（用 subst 做一個磁碟代號當隨身碟）。
# 需要桌面（或 BABIT_PACK）的「babit安裝包」；c1、c2 在暫存資料夾裝東西（約 2 GB、幾分鐘），
# i4、i1、u1 在一份完整安裝上重跑安裝程式（BABIT_FULL，預設 D:\babit-test），很快；u2 用假的安裝程式，幾秒。
# 用法：powershell -ExecutionPolicy Bypass -File tests\install_win.ps1 [c1] [c2] [i4] [i1] [u1] [u2] [l1] [l2] [p1] [k1]（不給＝全部；l1、l2 是系統語言不是繁體中文的電腦（l2 在完整安裝上重跑）、p1 是 Path 少了 Windows 資料夾的電腦、k1 是無線上傳的代碼，都是幾秒）
# BABIT_TEST_DIR 改暫存位置（要英文路徑）。需要開發機的 git 與 node。
$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
$only = @($args)
function Want([string]$n) { return ($only.Count -eq 0) -or ($only -contains $n) }

$repo = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $repo "install.ps1"
$branch = (& git -C $repo rev-parse --abbrev-ref HEAD).Trim()
$batName = "Windows直接點我安裝，不需複製檔案.bat"   # 隨身碟最上層的雙擊檔（來源在 usb\）；工具鏈在它旁邊的「babit安裝包」資料夾
$pack = if ($env:BABIT_PACK) { $env:BABIT_PACK } else { Join-Path ([Environment]::GetFolderPath("Desktop")) "babit安裝包" }
if (-not (Test-Path $pack)) { $pack = Join-Path ([Environment]::GetFolderPath("Desktop")) "Babit巴比特\Babit隨身碟\babit安裝包" }   # 147 上放在這裡（上一層就是隨身碟最上層的樣子）
$full = if ($env:BABIT_FULL) { $env:BABIT_FULL } else { "D:\babit-test" }
$work = if ($env:BABIT_TEST_DIR) { $env:BABIT_TEST_DIR } else { Join-Path $env:TEMP ("babit-tests\win-" + (Get-Date -Format "yyyyMMdd-HHmmss")) }
New-Item -ItemType Directory -Force $work | Out-Null
$emptyPack = Join-Path $work "empty-pack"
New-Item -ItemType Directory -Force (Join-Path $emptyPack "windows") | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)

$script:bad = 0
function Say-Check([bool]$ok, [string]$msg) {
  if (-not $ok) { $script:bad++ }
  Write-Host ((if2 $ok "  ok   " "  FAIL ") + $msg)
}
function if2($c, $a, $b) { if ($c) { $a } else { $b } }

# 用指定的環境變數跑一次安裝程式，回傳畫面輸出（同時存檔方便查）
function Install-Run([string]$name, [hashtable]$envs) {
  $saved = @{}
  foreach ($k in $envs.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $envs[$k]) }
  $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try { $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $installer 2>&1 | Out-String }
  finally {
    $ErrorActionPreference = $old
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  [IO.File]::WriteAllText((Join-Path $work ($name + ".log")), $out, $utf8)
  return $out
}
function Head-Ok([string]$dest) {
  $g = Join-Path $dest "tools\git\cmd\git.exe"
  if (-not (Test-Path $g)) { return $false }
  $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try { & $g -C $dest rev-parse --verify --quiet HEAD *> $null } finally { $ErrorActionPreference = $old }
  return ($LASTEXITCODE -eq 0)
}
function Set-Envs([hashtable]$envs) {
  $s = @{}; foreach ($k in $envs.Keys) { $s[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $envs[$k]) }
  return $s
}
function Restore-Envs([hashtable]$s) { foreach ($k in $s.Keys) { [Environment]::SetEnvironmentVariable($k, $s[$k]) } }
# 還在寫的記錄檔要用共用模式讀；畫面輸出是系統的字碼頁
function Read-Log([string]$path) {
  if (-not (Test-Path $path)) { return "" }
  $fs = [IO.File]::Open($path, "Open", "Read", "ReadWrite")
  try { return (New-Object IO.StreamReader($fs, [Text.Encoding]::Default)).ReadToEnd() } finally { $fs.Dispose() }
}
# 等記錄檔出現某段文字；程式先結束或逾時就回 false
function Wait-Log([string]$path, $proc, [string]$pattern, [int]$sec) {
  $until = [DateTime]::Now.AddSeconds($sec)
  while ([DateTime]::Now -lt $until) {
    if ((Read-Log $path) -match $pattern) { return $true }
    if ($proc -and $proc.HasExited) { return ((Read-Log $path) -match $pattern) }
    Start-Sleep -Milliseconds 300
  }
  return $false
}
# 拿一個沒用到的磁碟代號，用 subst 掛上去當隨身碟
function Free-Drive {
  $used = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { $_.Name })
  foreach ($l in [char[]]"QRSTUVWXYZ") { if ($used -notcontains [string]$l) { return ([string]$l + ":") } }
  throw "沒有空的磁碟代號可以模擬隨身碟"
}
$base = @{ BABIT_PACK = $pack; BABIT_REPO = $repo; BABIT_BRANCH = $branch; BABIT_NO_SHORTCUT = "1"; BABIT_NEED_GB = "1" }
function With([hashtable]$extra) { $h = $base.Clone(); foreach ($k in $extra.Keys) { $h[$k] = $extra[$k] }; return $h }

Write-Host "暫存資料夾：$work"

# C1：第一次下載程式失敗（來源錯、沒網路），修好再重跑，要能把程式下載回來
if (Want "c1") {
  $d = Join-Path $work "c1"
  $o1 = Install-Run "c1-first" (With @{ BABIT_DEST = $d; BABIT_REPO = (Join-Path $work "no-such-repo") })
  Say-Check ($o1 -match "請確認網路連線") "C1 第一次：程式來源連不到 → 停在下載程式（請確認網路連線）"
  # 第二次用空的安裝包：下載完程式後會停在 arduino-cli，這裡只看程式有沒有回來
  $o2 = Install-Run "c1-again" (With @{ BABIT_DEST = $d; BABIT_PACK = $emptyPack })
  $ok = (Test-Path (Join-Path $d "station\server.js")) -and (Head-Ok $d) -and ($o2 -notmatch "程式已經在了")
  Say-Check $ok "C1 重跑：沒下載完的程式重新下載"
}

# C2：git 與 emsdk 解壓到一半被中斷（關視窗、拔隨身碟），重跑要整個重新解開；
#     arduino 那段先放好「已裝好」的標記（測試才不用裝 6 GB），所以最後會停在板子端編譯
if (Want "c2") {
  $d = Join-Path $work "c2"
  $t = Join-Path $d "tools"
  New-Item -ItemType Directory -Force (Join-Path $t "git\cmd"), (Join-Path $t "emsdk\upstream\emscripten"), (Join-Path $t "arduino-cli"),
    (Join-Path $t "arduino\data\packages\esp32\hardware\esp32\3.3.11"), (Join-Path $t "arduino\user\libraries\Adafruit_NeoPixel") | Out-Null
  New-Item -ItemType File -Force (Join-Path $t "git\cmd\git.exe"), (Join-Path $t "emsdk\upstream\emscripten\emcc.py") | Out-Null
  Copy-Item (Join-Path $full "tools\arduino-cli\arduino-cli.exe") (Join-Path $t "arduino-cli")
  Set-Content (Join-Path $t "arduino-cli\.babit-ok") "ok"
  $o = Install-Run "c2" (With @{ BABIT_DEST = $d })
  $ok = ($o -match "WASM build OK") -and (Test-Path (Join-Path $t "emsdk\.emscripten")) -and (Head-Ok $d)
  Say-Check $ok "C2 重跑：解壓到一半的 git、emsdk 重新解開，程式下載、網頁預覽編得過"
  # 隨身碟比學員少：壓縮檔先複製到電腦，說可以拔之後才解壓（解壓很慢，不該佔著隨身碟）
  $iu = $o.IndexOf("可以拔下來"); $ie = $o.IndexOf("安裝網頁預覽編譯器")
  Say-Check (($iu -ge 0) -and ($ie -gt $iu)) "C2 先說「可以拔下來」，才解壓網頁預覽編譯器"
}

# I4：Windows 帳號是中文名（LOCALAPPDATA 在中文路徑）時，板子端要照樣編得過
if (Want "i4") {
  $o = Install-Run "i4-install" (With @{ BABIT_DEST = $full })
  Say-Check ($o -match "完成") "I4 在完整安裝上重跑安裝程式"
  $cn = Join-Path $work "中文帳號\AppData\Local"
  New-Item -ItemType Directory -Force $cn | Out-Null
  $saved = $env:LOCALAPPDATA; $env:LOCALAPPDATA = $cn
  $old = $ErrorActionPreference; $ErrorActionPreference = "Continue"
  try {
    $out = & (Join-Path $full "tools\arduino-cli\arduino-cli.exe") --config-file (Join-Path $full "tools\arduino-cli.yaml") compile --no-color `
      --fqbn "esp32:esp32:esp32s3:CDCOnBoot=cdc" (Join-Path $full "firmware\BatoPixelS0") 2>&1 | Out-String
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $old; $env:LOCALAPPDATA = $saved }
  [IO.File]::WriteAllText((Join-Path $work "i4-compile.log"), $out, $utf8)
  Say-Check ($code -eq 0) "I4 Windows 帳號是中文名：板子端照樣編得過"
}

# I1：README 的一行指令（irm 下載後交給 iex）：開頭不能冒紅字，要裝到完成。安裝程式由本機模擬的 GitHub raw 提供
if (Want "i1") {
  $readme = [IO.File]::ReadAllText((Join-Path $repo "README.md"), $utf8)
  $line = [regex]::Match($readme, '`(powershell [^`]*install\.ps1[^`]*)`').Groups[1].Value
  $port = 8936
  $srv = Start-Process node -ArgumentList ('"' + (Join-Path $PSScriptRoot "fake_raw.js") + '"'), ('"' + $repo + '"'), $port -PassThru -WindowStyle Hidden
  try {
    for ($i = 0; $i -lt 50; $i++) { try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/README.md" | Out-Null; break } catch { Start-Sleep -Milliseconds 200 } }
    $local = $line.Replace("https://raw.githubusercontent.com/Howard-Chen/babit/main/install.ps1", "http://127.0.0.1:$port/install.ps1")
    # 學員是在 PowerShell 視窗貼上這行，標準輸入是主控台。這裡開一個新的主控台跑（標準輸入被導向時，
    # powershell -Command 會把讀到的空行也塞進管線，結果跟學員看到的不一樣），輸出寫到檔案
    $log = Join-Path $work "i1.log"
    $saved = @{}
    $envs = With @{ BABIT_DEST = $full }
    foreach ($k in $envs.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $envs[$k]) }
    try { Start-Process cmd -ArgumentList '/c', ('"' + $local + ' > "' + $log + '" 2>&1"') -Wait -WindowStyle Hidden }
    finally { foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) } }
    $o = if (Test-Path $log) { Get-Content $log -Raw -Encoding Default } else { "" }
  } finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue }
  Say-Check ($line -ne "") "I1 README 裡找得到一行指令"
  Say-Check (($o -match "完成") -and ($o -notmatch "CommandNotFoundException|無法辨識|is not recognized")) "I1 一行指令：開頭沒有紅字錯誤、裝到完成"
}

# U1：安裝程式讀完隨身碟上的材料就說「可以拔下來」，拔掉之後要照樣裝完。從隨身碟按兩下時，視窗的工作位置就在隨身碟上：
#     拔掉之後再開的程式（第一次編譯）會開不起來，所以安裝程式要先把工作位置換到電腦上。在完整安裝上重跑，材料很快就讀完
if (Want "u1") {
  $drv = Free-Drive
  & subst $drv (Split-Path -Parent $pack) | Out-Null
  $usbPack = "$drv\" + (Split-Path -Leaf $pack)
  $log = Join-Path $work "u1.log"
  $unplugged = $false
  $saved = Set-Envs (With @{ BABIT_DEST = $full; BABIT_PACK = $usbPack })
  try {
    $p = Start-Process powershell -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ('"' + $installer + '"') `
      -WorkingDirectory $usbPack -RedirectStandardOutput $log -PassThru -WindowStyle Hidden
    if (Wait-Log $log $p "可以拔下來" 600) { & subst $drv /d | Out-Null; $unplugged = $true }
    $null = $p.WaitForExit(600000)
  } finally {
    Restore-Envs $saved
    if (-not $unplugged) { & subst $drv /d 2>$null | Out-Null }
  }
  $o = Read-Log $log
  Say-Check $unplugged "U1 讀完隨身碟的材料時說「可以拔下來」"
  Say-Check ($unplugged -and ($o -match "WASM build OK") -and ($o -match "完成！") -and ($o -notmatch "沒有完成")) "U1 照提示拔掉隨身碟後：第一次編譯照樣跑完、裝到完成"
}

# U2：隨身碟最上層是 .bat，工具鏈在它旁邊的「babit安裝包」資料夾。按兩下 .bat：要把旁邊那個資料夾當成安裝包交給安裝程式
#     （.bat 放在安裝包資料夾裡面、舊的排法，也要找得到）。安裝程式說「可以拔下來」就拔掉：安裝程式之後還要能開別的程式，
#     .bat 也不能再回隨身碟讀剩下的幾行（不然安裝完視窗直接關掉，學員看不到「完成！」）。安裝程式用假的，幾秒跑完
if (Want "u2") {
  foreach ($layout in "top", "inside") {
    $tag = if2 ($layout -eq "top") "U2" "U2（.bat 放在安裝包資料夾裡面）"
    $stick = Join-Path $work "u2-stick-$layout"; $srv = Join-Path $work "u2-srv-$layout"; $flag = Join-Path $work "u2-unplugged-$layout.flag"
    New-Item -ItemType Directory -Force (Join-Path $stick "babit安裝包\windows"), $srv | Out-Null
    Copy-Item (Join-Path $repo "usb\$batName") (if2 ($layout -eq "top") $stick (Join-Path $stick "babit安裝包"))
    $fake = @(
      'Write-Host "  fake installer"',
      'Write-Host ("  pack: [" + $env:BABIT_PACK + "]")',
      'Write-Host "  隨身碟用完了，可以拔下來給下一位同學"',
      ('for ($i = 0; $i -lt 150 -and -not (Test-Path "' + $flag + '"); $i++) { Start-Sleep -Milliseconds 200 }'),
      'Write-Host ("  after unplug: " + ((& cmd /c echo child-ok 2>&1) | Out-String).Trim())',
      'Write-Host "  完成！"'
    ) -join "`r`n"
    [IO.File]::WriteAllText((Join-Path $srv "install.ps1"), $fake, (New-Object System.Text.UTF8Encoding($true)))
    $port = 8936
    $web = Start-Process node -ArgumentList ('"' + (Join-Path $PSScriptRoot "fake_raw.js") + '"'), ('"' + $srv + '"'), $port -PassThru -WindowStyle Hidden
    $drv = Free-Drive
    & subst $drv $stick | Out-Null
    $batDir = if2 ($layout -eq "top") $drv "$drv\babit安裝包"
    $log = Join-Path $work "u2-$layout.log"
    $unplugged = $false; $p = $null
    $saved = Set-Envs @{ BABIT_SCRIPT_URL = "http://127.0.0.1:$port/install.ps1"; BABIT_PACK = $null }
    try {
      for ($i = 0; $i -lt 50; $i++) { try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/install.ps1" | Out-Null; break } catch { Start-Sleep -Milliseconds 200 } }
      # 跟按兩下一樣：工作位置是 .bat 所在的資料夾
      $p = Start-Process cmd -ArgumentList "/c", ('""' + $batDir + '\' + $batName + '" > "' + $log + '" 2>&1"') -WorkingDirectory ($batDir + "\") -PassThru -WindowStyle Hidden
      if (Wait-Log $log $p "可以拔下來" 60) { & subst $drv /d | Out-Null; $unplugged = $true; Set-Content $flag "x" }
      $null = Wait-Log $log $p "任意鍵|any key" 60
    } finally {
      Restore-Envs $saved
      if (-not $unplugged) { & subst $drv /d 2>$null | Out-Null }
      if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }   # 停在「按任意鍵」
      Stop-Process -Id $web.Id -Force -ErrorAction SilentlyContinue
    }
    $o = Read-Log $log
    Say-Check ($o.Contains("pack: [$drv\babit安裝包]")) "$tag 按兩下 .bat：安裝包是「babit安裝包」那個資料夾"
    Say-Check ($unplugged -and ($o -match "after unplug: child-ok")) "$tag 從隨身碟按兩下、照提示拔掉之後：安裝程式還開得起別的程式"
    Say-Check ($unplugged -and ($o -match "完成！") -and ($o -match "任意鍵|any key") -and ($o -notmatch "找不到|cannot find")) "$tag 拔掉之後 .bat 照樣跑到「按任意鍵」，不用再回隨身碟讀"
  }
}

# U3（只在指定 u3 時跑：全新安裝約 8 GB、幾分鐘，跑完刪掉）：從隨身碟（subst 模擬，用桌面那份：安裝包的上一層就是隨身碟最上層）
#     按兩下最上層的 .bat，說「可以拔下來」就拔掉：證明全新安裝在那之後真的不再讀隨身碟，裝得完、視窗也停在「按任意鍵」。
#     安裝程式由本機模擬的 GitHub raw 提供（這個 repo 的 install.ps1）；隨身碟最上層的 .bat 要先換成 usb\ 這一份
if ($only -contains "u3") {
  $packBat = Join-Path (Split-Path -Parent $pack) $batName
  $same = (Test-Path -LiteralPath $packBat) -and ((Get-FileHash -LiteralPath $packBat).Hash -eq (Get-FileHash -LiteralPath (Join-Path $repo "usb\$batName")).Hash)
  Say-Check $same "U3 安裝包旁邊（隨身碟最上層）的 .bat 跟 usb\ 的一樣"
  if ($same) {
    $d = Join-Path $work "u3"; $log = Join-Path $work "u3.log"
    $port = 8936
    $web = Start-Process node -ArgumentList ('"' + (Join-Path $PSScriptRoot "fake_raw.js") + '"'), ('"' + $repo + '"'), $port -PassThru -WindowStyle Hidden
    $drv = Free-Drive
    & subst $drv (Split-Path -Parent $pack) | Out-Null
    $unplugged = $false; $p = $null; $tPull = $null; $tDone = $null
    $envs3 = With @{ BABIT_DEST = $d; BABIT_SCRIPT_URL = "http://127.0.0.1:$port/install.ps1" }
    $envs3["BABIT_PACK"] = $null   # 讓 .bat 自己找旁邊的資料夾
    $saved = Set-Envs $envs3
    try {
      for ($i = 0; $i -lt 50; $i++) { try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/install.ps1" | Out-Null; break } catch { Start-Sleep -Milliseconds 200 } }
      $t0 = Get-Date
      $p = Start-Process cmd -ArgumentList "/c", ('""' + $drv + '\' + $batName + '" > "' + $log + '" 2>&1"') -WorkingDirectory ($drv + "\") -PassThru -WindowStyle Hidden
      if (Wait-Log $log $p "可以拔下來" 900) { & subst $drv /d | Out-Null; $unplugged = $true; $tPull = ((Get-Date) - $t0).TotalSeconds }
      if (Wait-Log $log $p "任意鍵|any key" 900) { $tDone = ((Get-Date) - $t0).TotalSeconds }
    } finally {
      Restore-Envs $saved
      if (-not $unplugged) { & subst $drv /d 2>$null | Out-Null }
      if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
      Stop-Process -Id $web.Id -Force -ErrorAction SilentlyContinue
    }
    $o = Read-Log $log
    $ok = $unplugged -and ($o -match "WASM build OK") -and ($o -match "完成！") -and ($o -notmatch "沒有完成") -and ($o -match "任意鍵|any key") -and (Head-Ok $d)
    Say-Check $ok "U3 全新安裝：照提示拔掉隨身碟後照樣裝完，視窗停在「按任意鍵」"
    $iu = $o.IndexOf("可以拔下來")
    Say-Check (($iu -ge 0) -and ($o.IndexOf("安裝 ESP32 核心") -gt $iu) -and ($o.IndexOf("安裝網頁預覽編譯器") -gt $iu)) "U3 兩個解壓縮（ESP32 核心、網頁預覽編譯器）都在說「可以拔下來」之後"
    if ($tPull -and $tDone) { Write-Host ("       隨身碟插了 {0:N0} 秒，整個安裝 {1:N0} 秒（這台電腦、安裝包在硬碟上）" -f $tPull, $tDone) }
    Remove-Item -Recurse -Force $d -ErrorAction SilentlyContinue
  }
}

# D1：裝在哪一顆硬碟（2026-12-05 上課有學員的 C 槽滿了）。預設系統槽；有別顆夠裝的本機硬碟就問一句（直接按 Enter＝預設、
#     輸入代號＝換那一顆）；系統槽不夠裝時預設改成剩最多的那一顆，只有一顆可以裝就不問。
#     三顆「硬碟」是 subst 掛的代號（指到暫存資料夾），剩餘空間與類型用 BABIT_FAKE_DRIVES 假裝
#     （「根目錄=剩幾 GB=類型」用分號隔開，第一個當系統槽），鍵盤的回答用 BABIT_PICK 代替（「-」＝直接按 Enter）。
#     程式來源故意給錯的：裝完 git 就停，幾秒一輪，只看裝在哪裡
if ((Want "d1") -and -not ([IO.File]::ReadAllText($installer, $utf8)).Contains("BABIT_FAKE_DRIVES")) {
  # 這一項不指定安裝位置：安裝程式不認得假的磁碟清單的話會真的裝到 C:\babit，所以不跑
  Say-Check $false "D1 安裝程式不認得 BABIT_FAKE_DRIVES（還沒有自己換硬碟的功能）：這一項不跑，免得裝到真的 C:\babit"
} elseif (Want "d1") {
  $sysDir = Join-Path $work "d1-sys"; $othDir = Join-Path $work "d1-other"; $bigDir = Join-Path $work "d1-big"
  New-Item -ItemType Directory -Force $sysDir, $othDir, $bigDir | Out-Null
  $ds = Free-Drive; & subst $ds $sysDir | Out-Null
  $do = Free-Drive; & subst $do $othDir | Out-Null
  $db = Free-Drive; & subst $db $bigDir | Out-Null
  try {
    function Drive-Run([string]$name, [string]$fake, [hashtable]$extra = @{}) {
      foreach ($d in $sysDir, $othDir, $bigDir) { Get-ChildItem -LiteralPath $d -Force | Where-Object { $_.Name -ne "pack" } | Remove-Item -Recurse -Force }
      $e = With @{ BABIT_DEST = $null; BABIT_NEED_GB = "11"; BABIT_REPO = (Join-Path $work "no-such-repo"); BABIT_FAKE_DRIVES = $fake; BABIT_PICK = "-" }
      foreach ($k in $extra.Keys) { $e[$k] = $extra[$k] }
      return (Install-Run ("d1-" + $name) $e)
    }
    $o = Drive-Run "a" "$ds\=2=Fixed;$do\=100=Fixed"
    Say-Check ($o.Contains("安裝位置：$do\babit") -and ($o -match "空間不夠") -and ($o -match "改裝到") -and ($o -notmatch "直接按 Enter") -and (Test-Path "$do\babit\tools\git") -and -not (Test-Path "$ds\babit")) `
      "D1 系統槽只剩 2 GB、只有另一顆夠裝：不問，說明空間不夠、改裝到那一顆（$do\babit），系統槽沒有留下東西"
    $o = Drive-Run "b" "$ds\=50=Fixed;$do\=100=Fixed"
    Say-Check ($o.Contains("安裝位置：$ds\babit") -and ($o -match "可以裝在這幾顆硬碟") -and ($o -match "直接按 Enter 裝在") -and ($o -notmatch "改裝到") -and (Test-Path "$ds\babit\tools\git") -and -not (Test-Path "$do\babit")) `
      "D1 系統槽夠、還有別顆：問一句，直接按 Enter 就裝在系統槽"
    $o = Drive-Run "h" "$ds\=50=Fixed;$do\=100=Fixed" @{ BABIT_PICK = $do.Substring(0, 1).ToLower() }
    Say-Check ($o.Contains("安裝位置：$do\babit") -and ($o -match "改裝到") -and (Test-Path "$do\babit\tools\git") -and -not (Test-Path "$ds\babit")) "D1 系統槽夠、輸入別顆的代號（小寫也可以）：裝到那一顆"
    $o = Drive-Run "j" "$ds\=50=Fixed;$do\=100=Fixed" @{ BABIT_PICK = "9" }
    Say-Check ($o.Contains("安裝位置：$ds\babit") -and ($o -match "沒有「9」這一顆")) "D1 輸入的代號不在選項裡：說沒有這一顆，照預設裝在系統槽"
    $o = Drive-Run "k" "$ds\=2=Fixed;$do\=100=Fixed;$db\=300=Fixed"
    Say-Check ($o.Contains("安裝位置：$db\babit") -and ($o -match "空間不夠") -and ($o -match "直接按 Enter 裝在") -and -not (Test-Path "$ds\babit") -and -not (Test-Path "$do\babit")) `
      "D1 系統槽不夠、有兩顆夠裝：問一句，直接按 Enter 裝在剩最多的那一顆"
    $o = Drive-Run "l" "$ds\=2=Fixed;$do\=100=Fixed;$db\=300=Fixed" @{ BABIT_PICK = $do.Substring(0, 1) }
    Say-Check ($o.Contains("安裝位置：$do\babit") -and -not (Test-Path "$db\babit")) "D1 系統槽不夠、輸入另一顆的代號：裝到指定的那一顆"
    # 上次已經裝在另一顆硬碟：這次系統槽就算夠，也要回同一個地方（不然會裝出第二份）
    $o = Drive-Run "c0" "$ds\=2=Fixed;$do\=100=Fixed"          # 先在另一顆硬碟留下一份（有 tools、沒有程式）
    New-Item -ItemType Directory -Force "$do\babit\station" | Out-Null; Set-Content "$do\babit\station\server.js" "// stand-in"
    $e = With @{ BABIT_DEST = $null; BABIT_NEED_GB = "11"; BABIT_REPO = (Join-Path $work "no-such-repo"); BABIT_FAKE_DRIVES = "$ds\=50=Fixed;$do\=100=Fixed"; BABIT_PICK = "-" }
    $o = Install-Run "d1-c" $e
    Say-Check ($o.Contains("安裝位置：$do\babit") -and ($o -notmatch "直接按 Enter") -and -not (Test-Path "$ds\babit")) "D1 上次裝在另一顆硬碟：重跑回同一個地方、不再問，不在系統槽裝第二份"
    $o = Drive-Run "d" "$ds\=2=Fixed;$do\=5=Fixed"
    Say-Check (($o -match "沒有完成") -and ($o -match "磁碟空間不夠") -and $o.Contains($ds.TrimEnd("\")) -and $o.Contains($do.TrimEnd("\")) -and -not (Test-Path "$ds\babit") -and -not (Test-Path "$do\babit")) `
      "D1 每一顆都不夠：停下來，說每一顆各剩多少，什麼都沒建"
    $o = Drive-Run "e" "$ds\=2=Fixed;$do\=100=Removable"
    Say-Check (($o -match "磁碟空間不夠") -and -not (Test-Path "$do\babit")) "D1 另一顆是隨身碟這類可卸除的：不裝在上面"
    New-Item -ItemType Directory -Force "$othDir\pack\windows" | Out-Null
    $o = Drive-Run "f" "$ds\=2=Fixed;$do\=100=Fixed" @{ BABIT_PACK = "$do\pack" }
    Say-Check (($o -match "磁碟空間不夠") -and -not (Test-Path "$do\babit")) "D1 另一顆是放安裝包的那一顆（外接硬碟）：不裝在上面"
    # 指定了安裝位置（BABIT_DEST）：照指定的，不自己換
    $o = Install-Run "d1-g" (With @{ BABIT_DEST = "$ds\mybabit"; BABIT_NEED_GB = "11"; BABIT_REPO = (Join-Path $work "no-such-repo"); BABIT_FAKE_DRIVES = "$ds\=50=Fixed;$do\=100=Fixed" })
    Say-Check ($o.Contains("安裝位置：$ds\mybabit") -and (Test-Path "$ds\mybabit\tools\git")) "D1 指定了安裝位置：照指定的"
  } finally {
    & subst $db /d 2>$null | Out-Null; & subst $do /d 2>$null | Out-Null; & subst $ds /d 2>$null | Out-Null
  }
}

# L1：電腦的系統語言不是繁體中文（英文版 Windows…，2026-12-27 上課有學員遇到）：Windows 內建的 tar 讀不到「安裝包」這幾個字，
#     路徑變成 babit???，停在「解壓縮失敗…git…tar.gz」。這裡反過來做：安裝包的資料夾名稱用這台電腦的系統語言沒有的字。
#     git、arduino-cli、函式庫要照樣從安裝包裝好；ESP32 核心先放「已裝好」的標記、安裝包裡沒有 emsdk，所以最後會停在複製網頁預覽編譯器
if (Want "l1") {
  $lp = Join-Path $work "l1-babit설치"
  $ansi = [Text.Encoding]::GetEncoding([Globalization.CultureInfo]::InstalledUICulture.TextInfo.ANSICodePage)
  Say-Check ($ansi.GetString($ansi.GetBytes($lp)) -ne $lp) "L1 測試用的資料夾名稱，這台電腦的系統語言寫不出來"
  New-Item -ItemType Directory -Force (Join-Path $lp "windows\git"), (Join-Path $lp "windows\arduino-cli"), (Join-Path $lp "libraries") | Out-Null
  Copy-Item (Join-Path $pack "windows\git\dugite-native-*.tar.gz") (Join-Path $lp "windows\git")
  Copy-Item (Join-Path $pack "windows\arduino-cli\*.zip") (Join-Path $lp "windows\arduino-cli")
  Copy-Item (Join-Path $pack "libraries\*.zip") (Join-Path $lp "libraries")
  $d = Join-Path $work "l1"
  $t = Join-Path $d "tools"
  New-Item -ItemType Directory -Force (Join-Path $t "arduino\data\packages\esp32\hardware\esp32\3.3.11") | Out-Null
  $o = Install-Run "l1" (With @{ BABIT_DEST = $d; BABIT_PACK = $lp })
  Say-Check (($o -notmatch "解壓縮失敗") -and (Head-Ok $d)) "L1 系統語言讀不到安裝包的資料夾名稱：git 照樣解得開、程式下載得到"
  Say-Check ((Test-Path (Join-Path $t "arduino-cli\arduino-cli.exe")) -and (Test-Path (Join-Path $t "arduino\user\libraries\Adafruit_NeoPixel")) -and ($o -match "複製網頁預覽編譯器")) "L1 arduino-cli、函式庫也裝得好"
  Say-Check ((Test-Path $t) -and -not (Get-ChildItem $t -File -Filter "unpack*")) "L1 解完不留下複製過來的壓縮檔"
}

# L2：同一台英文版 Windows（2026-12-27）：桌面在「OneDrive\桌面」，捷徑存不進去（Unable to save shortcut "…\??\babit.lnk"），明明都裝好了卻說沒有完成。
#     桌面用 BABIT_DESKTOP 指到這台電腦的系統語言寫不出來的資料夾；另試桌面放不進去的情況：照樣算完成，說從哪裡打開。在完整安裝上重跑
if (Want "l2") {
  $desk = Join-Path $work "l2-desk바탕"
  New-Item -ItemType Directory -Force $desk | Out-Null
  $o = Install-Run "l2-a" (With @{ BABIT_DEST = $full; BABIT_NO_SHORTCUT = $null; BABIT_DESKTOP = $desk })
  $target = ""
  if (Test-Path -LiteralPath (Join-Path $desk "babit.lnk")) {
    Copy-Item -LiteralPath (Join-Path $desk "babit.lnk") (Join-Path $work "l2.lnk")
    $target = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $work "l2.lnk")).TargetPath
  }
  Say-Check (($target -eq (Join-Path $full "babit.bat")) -and ($o -match "完成！按兩下桌面的 babit") -and ($o -notmatch "沒有完成")) "L2 系統語言讀不到桌面的資料夾名稱：捷徑照樣放得上去、裝到完成"
  Say-Check (-not (Test-Path (Join-Path $full "tools\babit.lnk"))) "L2 安裝資料夾裡不留下多的捷徑"
  $o = Install-Run "l2-b" (With @{ BABIT_DEST = $full; BABIT_NO_SHORTCUT = $null; BABIT_DESKTOP = (Join-Path $work "l2-none\desk") })
  Say-Check (($o -match "完成！") -and ($o -notmatch "沒有完成") -and $o.Contains((Join-Path $full "babit.bat")) -and ($o -notmatch "按兩下桌面的 babit")) "L2 桌面放不進捷徑：照樣算完成，說從哪裡打開"
}

# P1：電腦的環境變數 Path 少了 Windows 自己的資料夾（2026-12-27 上課有學員遇到：按兩下 .bat 就說「'powershell' 不是內部或外部命令」）。
#     從隨身碟最上層的 .bat 按兩下開始，在完整安裝上重跑到「完成！」：.bat 要找得到 PowerShell，安裝程式要找得到編譯會用到的系統程式。
#     安裝包是空的（完整安裝已經都有了，不會讀）；安裝程式由本機模擬的 GitHub raw 提供
if (Want "p1") {
  $stick = Join-Path $work "p1-stick"; $log = Join-Path $work "p1.log"; $port = 8936
  New-Item -ItemType Directory -Force (Join-Path $stick "babit安裝包\windows") | Out-Null
  Copy-Item (Join-Path $repo "usb\$batName") $stick
  $web = Start-Process node -ArgumentList ('"' + (Join-Path $PSScriptRoot "fake_raw.js") + '"'), ('"' + $repo + '"'), $port -PassThru -WindowStyle Hidden
  $p = $null
  $saved = Set-Envs (With @{ BABIT_DEST = $full; BABIT_PACK = $null; BABIT_SCRIPT_URL = "http://127.0.0.1:$port/install.ps1" })
  $path0 = $env:PATH
  try {
    for ($i = 0; $i -lt 50; $i++) { try { Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/install.ps1" | Out-Null; break } catch { Start-Sleep -Milliseconds 200 } }
    $env:PATH = "C:\no-such-folder"
    $p = Start-Process (Join-Path $env:SystemRoot "System32\cmd.exe") -ArgumentList "/c", ('""' + $stick + '\' + $batName + '" > "' + $log + '" 2>&1"') -WorkingDirectory ($stick + "\") -PassThru -WindowStyle Hidden
    $env:PATH = $path0
    $null = Wait-Log $log $p "任意鍵|any key" 600
  } finally {
    $env:PATH = $path0
    Restore-Envs $saved
    if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $web.Id -Force -ErrorAction SilentlyContinue
  }
  $o = Read-Log $log
  Say-Check $o.Contains("babit 安裝") "P1 Path 少了 Windows 的資料夾：按兩下 .bat 開得起安裝程式"
  Say-Check (($o -match "WASM build OK") -and ($o -match "完成！") -and ($o -notmatch "沒有完成")) "P1 兩個編譯都過、裝到完成"
}

# K1：無線上傳的代碼（2026-12-09）。安裝包裡有 ota_code.txt 就複製成安裝資料夾的 local\ota_code.txt（已經有也蓋過去：新的隨身碟帶新的代碼）；
#     沒有就略過、不算錯，原本的留著。代碼不印在畫面上。安裝包是假的（只放真的 git 壓縮檔），下載完程式就停在 arduino-cli，幾秒一輪
if (Want "k1") {
  $kp = Join-Path $work "k1-pack"
  New-Item -ItemType Directory -Force (Join-Path $kp "windows\git") | Out-Null
  Copy-Item (Get-ChildItem (Join-Path $pack "windows\git") -Filter "dugite-native-*.tar.gz" | Select-Object -First 1).FullName (Join-Path $kp "windows\git")
  $d = Join-Path $work "k1"
  $cf = Join-Path $d "local\ota_code.txt"
  [IO.File]::WriteAllText((Join-Path $kp "ota_code.txt"), "  K1-First-Code`r`n", $utf8)
  $o = Install-Run "k1-a" (With @{ BABIT_DEST = $d; BABIT_PACK = $kp })
  $got = if (Test-Path $cf) { [IO.File]::ReadAllText($cf) } else { "" }
  Say-Check (($got.Trim() -eq "K1-First-Code") -and ($o -match "代碼") -and ($o -notmatch "K1-First-Code") -and (Head-Ok $d)) "K1 安裝包有 ota_code.txt：複製成 local\ota_code.txt，畫面上不印代碼"
  [IO.File]::WriteAllText((Join-Path $kp "ota_code.txt"), "K1-Second-Code`n", $utf8)
  $o = Install-Run "k1-b" (With @{ BABIT_DEST = $d; BABIT_PACK = $kp })
  $got = if (Test-Path $cf) { [IO.File]::ReadAllText($cf) } else { "" }
  Say-Check ($got.Trim() -eq "K1-Second-Code") "K1 重跑、隨身碟帶的是新的代碼：蓋過去"
  Remove-Item (Join-Path $kp "ota_code.txt")
  $o = Install-Run "k1-c" (With @{ BABIT_DEST = $d; BABIT_PACK = $kp })
  $got = if (Test-Path $cf) { [IO.File]::ReadAllText($cf) } else { "" }
  Say-Check (($got.Trim() -eq "K1-Second-Code") -and ($o -notmatch "代碼") -and ($o -match "arduino-cli")) "K1 安裝包沒有 ota_code.txt：略過（原本的留著），照樣往下裝"
  $e = Join-Path $work "k1-none"
  $o = Install-Run "k1-d" (With @{ BABIT_DEST = $e; BABIT_PACK = $kp })
  Say-Check ((Head-Ok $e) -and -not (Test-Path (Join-Path $e "local"))) "K1 全新安裝、安裝包沒有 ota_code.txt：不建 local 資料夾，程式照樣下載"
}

Write-Host (if2 $script:bad ("`n" + $script:bad + " 項不符 → FAIL") "`n全部通過 → PASS")
exit (if2 $script:bad 1 0)
