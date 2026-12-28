# babit 安裝（Windows）：工具鏈從隨身碟的「babit安裝包」離線裝進 C:\babit，程式本身用 git 從 GitHub 下載（幾 MB）。
# 學員按兩下隨身碟最上層的「Windows直接點我安裝，不需複製檔案.bat」（它把旁邊的「babit安裝包」資料夾交給 BABIT_PACK），或在 PowerShell 貼上這一行：
#   powershell -ExecutionPolicy Bypass -Command "iex ((irm https://raw.githubusercontent.com/Howard-Chen/babit/main/install.ps1).TrimStart([char]0xFEFF))"
# TrimStart 是拿掉檔頭的 BOM：這個檔案要存成 UTF-8 with BOM，PowerShell 5.1 直接執行時中文才不會變亂碼；
#   但 irm 會把 BOM 留在字串開頭，交給 iex 時 BOM 黏著第一行的 #，變成找不到的指令、冒出一段紅字。
# 預設裝在 C:\babit；電腦有別顆夠裝的本機硬碟時會問要不要換（直接按 Enter＝預設），C 槽不夠裝時預設改成別顆。
# 可用環境變數改設定（測試用）：BABIT_DEST 安裝位置、BABIT_PACK 安裝包資料夾、BABIT_REPO、BABIT_BRANCH、
#   BABIT_NO_SHORTCUT=1 不建桌面捷徑、BABIT_DESKTOP 桌面的位置、BABIT_NEED_GB 磁碟空間門檻、BABIT_FAKE_DRIVES 假裝這台電腦有哪些磁碟、BABIT_PICK 代替鍵盤回答要裝哪一顆。
# 重跑是安全的：已經裝好的部分會略過；上次中斷（關視窗、拔隨身碟、沒網路）裝到一半的部分會整個重來。
# 情境測試：tests\install_win.ps1
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Install-Babit {
  # 安裝位置（$dest）在下面第 2 步決定：預設 C:\babit，可以選別顆硬碟
  $repo   = if ($env:BABIT_REPO)   { $env:BABIT_REPO }   else { "https://github.com/Howard-Chen/babit.git" }
  $branch = if ($env:BABIT_BRANCH) { $env:BABIT_BRANCH } else { "main" }
  # 有的電腦環境變數 Path 少了 Windows 自己的資料夾，編譯要用的 powershell、cmd 會找不到（2026-12-27 上課有學員遇到）：
  # 少哪個就補哪個，只補在這次安裝的視窗裡，不改電腦的設定
  $have = @($env:PATH -split ';' | ForEach-Object { $_.Trim().Trim('"').TrimEnd('\') })
  foreach ($p in "System32", "", "System32\WindowsPowerShell\v1.0") {
    $p = (Join-Path $env:SystemRoot $p).TrimEnd('\')
    if ($have -notcontains $p) { $env:PATH += ";" + $p }
  }
  $tar = Join-Path $env:SystemRoot "System32\tar.exe"      # Windows 10 以上內建的 bsdtar：zip、tar.gz 都解得開

  function Say([string]$m) { Write-Host ("  " + $m) }
  # 外部程式：錯誤看 exit code，不看 stderr（PowerShell 5.1 在輸出被轉向時會把 stderr 當成錯誤）
  function Run([string]$what, [scriptblock]$cmd) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $cmd } finally { $ErrorActionPreference = $old }
    if ($LASTEXITCODE -ne 0) { throw $what }
  }
  # 外部程式成功與否（不印輸出）
  function Quiet([scriptblock]$cmd) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try { & $cmd *> $null } finally { $ErrorActionPreference = $old }
    return ($LASTEXITCODE -eq 0)
  }
  # Windows 內建的 tar 只認得系統語言有的字：英文版 Windows 讀不到「babit安裝包」（變成 babit???）。
  # 路徑有英文以外的字時，先複製到安裝位置（已確認是英文路徑）再解，解完刪掉
  function Unpack([string]$archive, [string]$to, [int]$strip = 0) {
    New-Item -ItemType Directory -Force $to | Out-Null
    $from = $archive
    if ($archive -notmatch '^[\x20-\x7E]+$') {
      $from = Join-Path $tools "unpack.tmp"
      Copy-Item -LiteralPath $archive -Destination $from -Force
    }
    $targs = @("-xf", $from, "-C", $to)
    if ($strip -gt 0) { $targs += "--strip-components=$strip" }
    try { Run "解壓縮失敗：$archive" { & $tar @targs } }
    finally { if ($from -ne $archive) { Remove-Item -LiteralPath $from -Force -ErrorAction SilentlyContinue } }
  }
  # 工具解壓完才寫完成記號：主程式在壓縮檔裡排得很前面，解到一半被中斷（關視窗、拔隨身碟、沒電）時它已經在了，
  # 不能拿它判斷有沒有裝好。沒有記號就把資料夾整個刪掉重解
  function Installed([string]$dir) { return (Test-Path (Join-Path $dir ".babit-ok")) }
  function Fresh([string]$dir) { if (Test-Path $dir) { Remove-Item -Recurse -Force $dir } }
  function Done([string]$dir) { Set-Content -Path (Join-Path $dir ".babit-ok") -Value "ok" -Encoding Ascii }

  Write-Host ""
  Say "babit 安裝"
  Say "------------------------------------------"

  # 1. 找隨身碟上的安裝包：每個磁碟的根目錄、桌面
  $pack = $env:BABIT_PACK
  if (-not $pack) {
    $cands = @(Get-PSDrive -PSProvider FileSystem | ForEach-Object { Join-Path $_.Root "babit安裝包" })
    $cands += Join-Path ([Environment]::GetFolderPath("Desktop")) "babit安裝包"
    $pack = $cands | Where-Object { Test-Path (Join-Path $_ "windows") } | Select-Object -First 1
  }
  if (-not $pack -or -not (Test-Path (Join-Path $pack "windows"))) {
    throw "找不到隨身碟上的「babit安裝包」資料夾：請插上隨身碟再執行一次"
  }
  $win = Join-Path $pack "windows"
  Say "安裝包：$pack"

  # 2. 裝在哪裡。第一次安裝約要 11 GB（裝完約 8.5 GB，安裝時另外暫放 1.9 GB 的 ESP32 壓縮檔；0.7 GB 的 emsdk 壓縮檔解完就刪）。
  #    預設裝在系統槽（C:\babit）。這台電腦有別顆夠裝的本機硬碟時先問一句：直接按 Enter 就是預設的，要換就輸入代號
  #    （巴特 2026-12-05：上課有學員的 C 槽滿了，要能選別顆）。系統槽不夠裝時，預設改成剩最多的那一顆；只有一顆可以裝就不問。
  #    不裝在隨身碟這類可卸除的磁碟，也不裝在放安裝包的那一顆（拔掉就沒了）。
  #    以前裝過（那一顆的 \babit 裡有程式）就回同一個地方、不問，不然重跑會裝出第二份。指定了 BABIT_DEST 就照指定的。
  #    沒有人可以回答時（輸入被導向、測試）不問，直接用預設的；測試用 BABIT_PICK 代替鍵盤輸入（「-」＝直接按 Enter）。
  $need = if ($env:BABIT_NEED_GB) { [double]$env:BABIT_NEED_GB } else { 11 }
  # 這台電腦的磁碟（第一個是系統槽）；測試用 BABIT_FAKE_DRIVES 假裝：「根目錄=剩幾 GB=類型」用分號隔開
  $disks = @(
    if ($env:BABIT_FAKE_DRIVES) {
      $env:BABIT_FAKE_DRIVES -split ';' | Where-Object { $_ } | ForEach-Object {
        $p = $_ -split '='; New-Object psobject -Property @{ Root = $p[0]; Free = [double]$p[1]; Type = $p[2] } }
    } else {
      $sysRoot = $env:SystemDrive + "\"
      $all = @([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady } | ForEach-Object {
        New-Object psobject -Property @{ Root = $_.Name; Free = ($_.AvailableFreeSpace / 1GB); Type = [string]$_.DriveType } })
      $all | Where-Object { $_.Root -eq $sysRoot }
      $all | Where-Object { $_.Root -ne $sysRoot }
    })
  $letter = { param($d) $d.Root.Substring(0, 1).ToUpper() }
  $moved = $false
  if ($env:BABIT_DEST) { $dest = $env:BABIT_DEST }
  else {
    $sys = $disks[0]
    $packRoot = [System.IO.Path]::GetPathRoot($pack)
    $others = @($disks | Select-Object -Skip 1 | Where-Object { $_.Type -eq "Fixed" -and $_.Root -ne $packRoot })
    $had = @(@($sys) + $others | Where-Object { Test-Path (Join-Path $_.Root "babit\station\server.js") } | Select-Object -First 1)
    if ($had.Count) { $pick = $had[0] }
    else {
      $sysOk = $sys.Free -ge $need
      $alts = @($others | Where-Object { $_.Free -ge $need } | Sort-Object Free -Descending)
      if (-not $sysOk -and -not $alts.Count) {
        $each = (@($sys) + $others | ForEach-Object { "{0}: 只剩 {1:0.0} GB" -f (& $letter $_), $_.Free }) -join "、"
        throw ("磁碟空間不夠：要 {0} GB，{1}。清出空間再執行一次" -f $need, $each)
      }
      if (-not $sysOk) { Say ("{0} 槽空間不夠（要 {1} GB，只剩 {2:0.0} GB）。" -f (& $letter $sys), $need, $sys.Free) }
      $pick = if ($sysOk) { $sys } else { $alts[0] }
      $choices = @(@($sys | Where-Object { $sysOk }) + $alts)
      $canAsk = $false
      try { $canAsk = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected } catch { }
      if ($choices.Count -gt 1 -and ($env:BABIT_PICK -or $canAsk)) {
        Say ("可以裝在這幾顆硬碟：" + (($choices | ForEach-Object { "{0} 槽（剩 {1:0} GB）" -f (& $letter $_), $_.Free }) -join "、"))
        $ask = "直接按 Enter 裝在 {0} 槽；要換一顆就輸入代號（例如 {1}）再按 Enter" -f (& $letter $pick), (& $letter ($choices | Where-Object { $_.Root -ne $pick.Root } | Select-Object -First 1))
        for ($n = 0; $n -lt 3; $n++) {
          if ($env:BABIT_PICK) { Say $ask; $ans = $env:BABIT_PICK; if ($ans -eq "-") { $ans = "" } }
          else { $ans = Read-Host ("  " + $ask) }
          $ans = ("" + $ans).Trim()
          if (-not $ans) { break }
          $c = [int][char]$ans[0]
          if ($c -ge 0xFF21 -and $c -le 0xFF5A) { $c -= 0xFEE0 }      # 全形的英文字母當成半形
          $hit = @($choices | Where-Object { (& $letter $_) -eq ([string][char]$c).ToUpper() } | Select-Object -First 1)
          if ($hit.Count) { $pick = $hit[0]; break }
          Say ("沒有「{0}」這一顆：請切成英文輸入再打一次代號，或直接按 Enter。" -f $ans)
          if ($env:BABIT_PICK) { break }
        }
      }
      if ($pick.Root -ne $sys.Root) { $moved = $true; Say ("改裝到 {0} 槽（還有 {1:0.0} GB）。" -f (& $letter $pick), $pick.Free) }
    }
    $dest = Join-Path $pick.Root "babit"
  }
  # 安裝位置要是英文路徑：中文路徑會讓板子端（arduino-cli）編譯失敗
  if ($dest -notmatch '^[\x20-\x7E]+$') { throw "安裝位置要是英文路徑（現在是 $dest）" }
  Say "安裝位置：$dest"

  # 磁碟空間先檢查，免得裝到一半才失敗；ESP32 核心已經裝好（重跑）就不檢查
  if (-not (Test-Path (Join-Path $dest "tools\arduino\data\packages\esp32\hardware\esp32\3.3.11"))) {
    $drive = [System.IO.Path]::GetPathRoot($dest)
    $known = @($disks | Where-Object { $_.Root -eq $drive } | Select-Object -First 1)
    $free = if ($known.Count) { $known[0].Free } else { (New-Object System.IO.DriveInfo $drive).AvailableFreeSpace / 1GB }
    if ($free -lt $need) { throw ("磁碟空間不夠：要 {0} GB，{1} 只剩 {2:0.0} GB。清出空間再執行一次" -f $need, $drive, $free) }
  }
  $tools = Join-Path $dest "tools"
  New-Item -ItemType Directory -Force $tools | Out-Null
  # 工作位置換到安裝資料夾：從隨身碟按兩下時，視窗的工作位置在隨身碟上；學員照提示中途拔掉隨身碟後，
  # 之後再開的程式（第一次編譯）會開不起來
  Set-Location -LiteralPath $dest
  [Environment]::CurrentDirectory = $dest

  # 3. 可攜版 git（GitHub Desktop 用的 dugite-native）→ tools\git
  $gitDir = Join-Path $tools "git"
  $git = Join-Path $gitDir "cmd\git.exe"
  if (-not (Installed $gitDir)) {
    Say "安裝 git（可攜版）…"
    Fresh $gitDir
    $tgz = Get-ChildItem (Join-Path $win "git") -Filter "dugite-native-*.tar.gz" | Select-Object -First 1
    Unpack $tgz.FullName $gitDir
    Done $gitDir
  }
  $env:GIT_EXEC_PATH = Join-Path $gitDir "mingw64\libexec\git-core"
  $env:PATH = (Join-Path $gitDir "mingw64\bin") + ";" + (Join-Path $gitDir "usr\bin") + ";" + $env:PATH

  # 4. babit 程式：安裝位置裡已經有 tools\，不能 git clone，改用 init＋fetch＋checkout（只拿最新一版）。
  #    裝好了＝程式在、git 也讀得到這一版。git init 一跑 .git 就在了，所以不能看 .git：
  #    上次下載失敗或中斷只留下 .git 時，把它刪掉重來（checkout -f 蓋過下載到一半的檔案）
  $haveCode = (Test-Path (Join-Path $dest "station\server.js")) -and (Quiet { & $git -C $dest rev-parse --verify --quiet HEAD })
  if (-not $haveCode) {
    Say "下載 babit 程式…"
    Fresh (Join-Path $dest ".git")
    Run "下載程式失敗（git init）" { & $git -C $dest init --quiet }
    Run "下載程式失敗（git remote）" { & $git -C $dest remote add origin $repo }
    Run "下載程式失敗：請確認網路連線（$repo）" { & $git -C $dest fetch --depth 1 origin $branch }
    Run "下載程式失敗（git checkout）" { & $git -C $dest checkout --quiet -f -B $branch --track "origin/$branch" }
  } else {
    Say "程式已經在了，略過下載（之後打開 babit 會自動更新）"
  }

  # 4b. 無線上傳的代碼（2026-12-09 巴特定）：安裝包裡有 ota_code.txt 就複製成 local\ota_code.txt（不進版控，編譯站會讀）。
  #     已經有也蓋過去：新的隨身碟帶的是新的代碼。沒有這個檔就略過（學員之後按「無線上傳」時可以自己輸入）。代碼不印在畫面上
  $codeSrc = Join-Path $pack "ota_code.txt"
  if (Test-Path -LiteralPath $codeSrc -PathType Leaf) {
    New-Item -ItemType Directory -Force (Join-Path $dest "local") | Out-Null
    Copy-Item -LiteralPath $codeSrc -Destination (Join-Path $dest "local\ota_code.txt") -Force
    Say "無線上傳的代碼：從安裝包複製好了"
  }

  # 5. arduino-cli、ESP32 核心 3.3.11、Adafruit NeoPixel：全部從安裝包離線安裝
  #    arduino-cli 下載前會先看 staging 資料夾裡有沒有同名、大小與 checksum 相符的檔案，有就不下載
  $acDir = Join-Path $tools "arduino-cli"
  $ac = Join-Path $acDir "arduino-cli.exe"
  if (-not (Installed $acDir)) {
    Say "安裝 arduino-cli…"
    Fresh $acDir
    Unpack (Get-ChildItem (Join-Path $win "arduino-cli") -Filter "*.zip" | Select-Object -First 1).FullName $acDir
    Done $acDir
  }
  $ard = Join-Path $tools "arduino"
  $cfg = Join-Path $tools "arduino-cli.yaml"
  $slash = { param($p) $p -replace '\\', '/' }
  # build_cache：每次編譯的暫存與核心快取預設在使用者資料夾（%LOCALAPPDATA%\arduino）。Windows 帳號是中文名時，
  # ESP32 的連結器開不了那裡的檔案，板子端就編不過；放進安裝資料夾（已確認是英文路徑）
  Set-Content -Path $cfg -Encoding Ascii -Value @(
    "board_manager:",
    "  additional_urls:",
    "    - https://espressif.github.io/arduino-esp32/package_esp32_index.json",
    "directories:",
    ("  data: " + (& $slash (Join-Path $ard "data"))),
    ("  user: " + (& $slash (Join-Path $ard "user"))),
    ("  downloads: " + (& $slash (Join-Path $ard "staging"))),
    "build_cache:",
    ("  path: " + (& $slash (Join-Path $ard "cache"))),
    "library:",
    "  enable_unsafe_install: true",
    "updater:",
    "  enable_notification: false"
  )
  # arduino-cli 每次執行都會檢查 data 裡有沒有 library_index.json，沒有就連網下載（4 MB）；
  # 我們只裝隨身碟裡的 Adafruit NeoPixel（--zip-path），用不到這份索引，放一份空的就不必連網
  $libIdx = Join-Path $ard "data\library_index.json"
  if (-not (Test-Path $libIdx)) {
    New-Item -ItemType Directory -Force (Join-Path $ard "data") | Out-Null
    Set-Content -Path $libIdx -Encoding Ascii -Value '{"libraries":[]}'
  }
  # 隨身碟比學員少：要用的壓縮檔先全部複製到電腦（staging），說可以拔了，再在電腦上解壓（解壓很慢，不該佔著隨身碟）
  $stage = Join-Path $ard "staging\packages"
  $needCore = -not (Test-Path (Join-Path $ard "data\packages\esp32\hardware\esp32\3.3.11"))
  if ($needCore) {
    New-Item -ItemType Directory -Force (Join-Path $ard "data"), $stage | Out-Null
    Copy-Item (Join-Path $pack "package_index.json"), (Join-Path $pack "package_esp32_index.json") (Join-Path $ard "data") -Force
    Say "複製 ESP32 工具鏈（約 1.9 GB，隨身碟慢的話要幾分鐘）…"
    foreach ($sub in "esp32", "builtin") {
      Get-ChildItem (Join-Path $win $sub) -File | Where-Object { $_.Name -notmatch "checksums" } | Copy-Item -Destination $stage -Force
    }
  }
  if (-not (Get-ChildItem (Join-Path $ard "user\libraries") -Directory -Filter "Adafruit_NeoPixel*" -ErrorAction SilentlyContinue)) {
    Run "安裝 Adafruit NeoPixel 失敗" { & $ac --config-file $cfg lib install --zip-path (Join-Path $pack "libraries\Adafruit_NeoPixel-1.15.5.zip") }
  }
  # 6. emsdk（網頁預覽的編譯器）的四個壓縮檔也先複製過來
  $em = Join-Path $tools "emsdk"
  $emStage = Join-Path $ard "staging\emsdk"
  $needEm = -not (Test-Path (Join-Path $em ".emscripten"))
  if ($needEm) {
    Say "複製網頁預覽編譯器（約 0.7 GB）…"
    New-Item -ItemType Directory -Force $emStage | Out-Null
    Copy-Item (Join-Path $pack "emsdk-6.0.8.zip"), (Join-Path $win "emsdk\python-3.13.3-0-win-amd64.zip"),
      (Join-Path $win "emsdk\node-v24.19.0-win-x64.zip"), (Join-Path $win "emsdk\wasm-binaries.zip") $emStage -Force
  }

  # 隨身碟上的東西到這裡都複製完了，後面只用電腦上的檔案
  Write-Host ""
  Write-Host "  隨身碟用完了，可以拔下來給下一位同學（安裝還沒完成，這個視窗不要關）。" -ForegroundColor Green
  Write-Host ""

  #    照 emsdk 的資料夾配置直接解開（等於 emsdk install＋activate），不必跑 emsdk.py。
  #    .emscripten 在四個壓縮檔都解完後才寫，拿它當完成記號；解完就刪掉複製來的壓縮檔（先解 emsdk 再裝核心，佔用空間的高峰比較低）
  if ($needEm) {
    Say "安裝網頁預覽編譯器（emsdk 6.0.8，要幾分鐘，請不要關掉視窗）…"
    Fresh $em
    Unpack (Join-Path $emStage "emsdk-6.0.8.zip") $em 1
    Unpack (Join-Path $emStage "python-3.13.3-0-win-amd64.zip") (Join-Path $em "python\3.13.3_64bit")
    Unpack (Join-Path $emStage "node-v24.19.0-win-x64.zip") (Join-Path $em "node\24.19.0_64bit") 1
    Unpack (Join-Path $emStage "wasm-binaries.zip") (Join-Path $em "upstream") 1
    Set-Content -Path (Join-Path $em ".emscripten") -Encoding Ascii -Value @(
      "NODE_JS = '`$CFGDIR/node/24.19.0_64bit/node.exe'",
      "PYTHON = '`$CFGDIR/python/3.13.3_64bit/python.exe'",
      "LLVM_ROOT = '`$CFGDIR/upstream/bin'",
      "BINARYEN_ROOT = '`$CFGDIR/upstream'",
      "EMSCRIPTEN_ROOT = '`$CFGDIR/upstream/emscripten'"
    )
    Remove-Item -Recurse -Force $emStage
  }
  if ($needCore) {
    Say "安裝 ESP32 核心 3.3.11（解壓縮，要幾分鐘，請不要關掉視窗）…"
    Run "安裝 ESP32 核心失敗" { & $ac --config-file $cfg core install "esp32:esp32@3.3.11" }
  }

  # 7. 先編一次：emscripten 建系統函式庫、arduino-cli 編 ESP32 核心（也會補裝它需要的內建工具），
  #    學員第一次按 ▶／⚡ 才不用等好幾分鐘。編完 staging 就用不到了，刪掉省 1.9 GB
  Say "第一次編譯（網頁預覽與板子，約 2–5 分鐘）…"
  $env:BATOPIXEL_EMSDK = $em
  Run "網頁預覽編譯器測試失敗" { & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dest "preview\build_wasm.ps1") }
  Run "板子端編譯測試失敗" { & $ac --config-file $cfg compile --fqbn "esp32:esp32:esp32s3:CDCOnBoot=cdc" (Join-Path $dest "firmware\BatoPixelS0") }
  if (Test-Path (Join-Path $ard "staging")) { Remove-Item -Recurse -Force (Join-Path $ard "staging") }

  # 8. 桌面捷徑。建捷徑的 WScript.Shell 也只認得系統語言有的字：英文版 Windows 的桌面在「OneDrive\桌面」時存不進去。
  #    所以先存在安裝位置（英文路徑）再搬到桌面。放不上去也算裝好了，告訴學員從哪裡打開
  $desktop = if ($env:BABIT_DESKTOP) { $env:BABIT_DESKTOP } else { [Environment]::GetFolderPath("Desktop") }
  $bat = Join-Path $dest "babit.bat"
  $open = "按兩下桌面的 babit 就能開始。"
  if ($env:BABIT_NO_SHORTCUT -ne "1") {
    $lnk = Join-Path $tools "babit.lnk"
    try {
      $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
      $sc.TargetPath = $bat
      $sc.WorkingDirectory = $dest
      $sc.IconLocation = Join-Path $dest "icon.ico"
      $sc.Save()
      Move-Item -LiteralPath $lnk -Destination (Join-Path $desktop "babit.lnk") -Force
      Say "桌面多了一個「babit」捷徑。"
    } catch {
      Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
      Say "桌面放不了捷徑，不影響使用。"
      $open = "打開 $dest 資料夾，按兩下 babit.bat 就能開始（$bat）。"
    }
  }
  Write-Host ""
  Say "完成！$open"
  if ($moved) { Say "（這台電腦的程式裝在 $dest，不是 C 槽）" }
  Write-Host ""
}

try {
  Install-Babit
} catch {
  Write-Host ""
  Write-Host ("  【安裝沒有完成】" + $_.Exception.Message) -ForegroundColor Red
  Write-Host "  把這段訊息拍照給老師。"
  Write-Host ""
}
