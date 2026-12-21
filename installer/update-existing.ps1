param(
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'QingxiDocumentHelper'),
  [int]$HelperPort = 17630,
  [switch]$NoBrowserPrompt
)
$ErrorActionPreference = 'Stop'
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$marker = Join-Path $InstallRoot '.qingxi-install'
$rollback = @()
$restartAttempted = $false
try {
  if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'QingxiDocumentHelper') {
    throw '找不到完整安裝識別，請使用完整安裝包。'
  }
  $manifestPath = Join-Path $InstallRoot 'extension\manifest.json'
  $current = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $payload = Join-Path $PSScriptRoot 'payload'
  $newManifest = Get-Content -LiteralPath (Join-Path $payload 'extension\manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ([version]$current.version -gt [version]$newManifest.version) { throw '目前已安裝較新版本。' }
  $worker = "src/worker-$($newManifest.version).js"
  if ($newManifest.background.service_worker -ne $worker) { throw '背景程式入口與更新版本不符，請重新下載更新包。' }
  foreach ($part in @($worker,'src/background.js','src/archive-page.js','src/archive-list.js','src/archive-batch.js','src/proposal.js','src/version-check.js','src/filing-agent.js')) {
    $entry = Join-Path (Join-Path $payload 'extension') $part
    if (!(Test-Path -LiteralPath $entry -PathType Leaf) -or !(Get-Item -LiteralPath $entry).Length) { throw "更新包缺少 $part，請完整解壓縮。" }
  }
  $files = @(Get-ChildItem -LiteralPath $payload -Recurse -File | ForEach-Object {
    $_.FullName.Substring($payload.Length + 1)
  })
  foreach ($file in @('extension\manifest.json','extension\src\calendar.js','installer\manage.ps1','installer\verify-package.ps1','helper\start-helper.ps1','安裝說明.txt')) {
    if ($files -notcontains $file) { throw "更新包缺少 $file，請完整解壓縮。" }
  }
  foreach ($file in @('runtime\python.exe','runtime\python313.zip','runtime\site-packages\pypdf\__init__.py','converter\program\soffice.exe','helper\start-helper.ps1','helper\attachment-title.py','helper\convert-office.py')) {
    $path = Join-Path $InstallRoot $file
    if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -eq 0) { throw "舊版缺少必要元件 $file，請使用完整安裝包修復。" }
  }
  $python = Join-Path $InstallRoot 'runtime\python.exe'
  & $python -c 'import pypdf'
  if ($LASTEXITCODE -ne 0) { throw '舊版 PDF 元件無法使用，請使用完整安裝包修復。' }

  $inventoryPath = Join-Path $InstallRoot 'package-files.json'
  $inventory = $null
  if (Test-Path -LiteralPath $inventoryPath -PathType Leaf) {
    $inventory = @{}
    foreach ($entry in (Get-Content -LiteralPath $inventoryPath -Raw -Encoding UTF8 | ConvertFrom-Json)) {
      $inventory[$entry.path] = $entry
    }
  }
  $backup = Join-Path $InstallRoot ('update-backup-' + [guid]::NewGuid().ToString('N'))
  Write-Host '[1/3] 備份並更新外掛與安裝腳本'
  foreach ($file in $files) {
    $destination = Join-Path $InstallRoot $file
    $saved = $null
    if (Test-Path -LiteralPath $destination -PathType Leaf) {
      $saved = Join-Path $backup $file
      New-Item -ItemType Directory -Path (Split-Path $saved) -Force | Out-Null
      Copy-Item -LiteralPath $destination -Destination $saved
    }
    $rollback += @{ destination = $destination; saved = $saved }
    New-Item -ItemType Directory -Path (Split-Path $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $payload $file) -Destination $destination -Force
    if ($null -ne $inventory) {
      $relative = $file.Replace('\','/')
      $inventory[$relative] = @{path=$relative; size=(Get-Item -LiteralPath $destination).Length; sha256=(Get-FileHash -LiteralPath $destination).Hash}
    }
  }
  if ($null -ne $inventory) {
    $savedInventory = Join-Path $backup 'package-files.json'
    Copy-Item -LiteralPath $inventoryPath -Destination $savedInventory
    $rollback += @{destination=$inventoryPath; saved=$savedInventory}
    ConvertTo-Json -InputObject @($inventory.Values) -Depth 4 -Compress | Set-Content -LiteralPath $inventoryPath -Encoding UTF8
  }
  Write-Host '[2/3] 重新啟動本機助手'
  $restartAttempted = $true
  $manageScript = Join-Path $InstallRoot 'installer\manage.ps1'
  & powershell.exe -NoProfile -File $manageScript -Action Restart -InstallRoot $InstallRoot -Port $HelperPort -NoIntegration
  if ($LASTEXITCODE -ne 0) { throw '本機助手未能重新啟動，更新已停止。' }
  Write-Host '[3/3] 公文助手更新完成。'
} catch {
  $failure = $_
  for ($index = $rollback.Count - 1; $index -ge 0; $index--) {
    $entry = $rollback[$index]
    try {
      if ($entry.saved) { Copy-Item -LiteralPath $entry.saved -Destination $entry.destination -Force }
      elseif (Test-Path -LiteralPath $entry.destination -PathType Leaf) { Remove-Item -LiteralPath $entry.destination -Force }
    } catch { Write-Warning "無法復原 $($entry.destination)：$_" }
  }
  if ($restartAttempted) {
    try {
      & powershell.exe -NoProfile -File $manageScript -Action Start -InstallRoot $InstallRoot -Port $HelperPort -NoIntegration
      if ($LASTEXITCODE -ne 0) { Write-Warning '舊版檔案已復原，但本機助手未能啟動。' }
    } catch { Write-Warning '舊版檔案已復原，但本機助手未能啟動。' }
  }
  Write-Error $failure -ErrorAction Continue
  exit 1
}

if (!$NoBrowserPrompt) {
  $chromePaths = @(
    foreach ($hive in @('HKCU:', 'HKLM:')) {
      $entry = Get-Item -LiteralPath "$hive\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" -ErrorAction SilentlyContinue
      if ($entry) { $entry.GetValue('') }
    }
    foreach ($folder in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
      if ($folder) { Join-Path $folder 'Google\Chrome\Application\chrome.exe' }
    }
  )
  $chromePath = $chromePaths | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
  Write-Host '請先儲存公文和其他分頁的工作，再從 Chrome 選單選「離開」，讓擴充功能載入新版。'
  if ($chromePath) {
    $session = (Get-Process -Id $PID).SessionId
    while ($true) {
      $answer = Read-Host '離開 Chrome 後按 Enter，由更新器重新開啟 Chrome；輸入 S 跳過'
      if ($answer -match '^s$') { break }
      $chromeRunning = Get-Process -Name chrome -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session }
      if (!$chromeRunning) {
        try { Start-Process -FilePath $chromePath }
        catch { Write-Warning '無法自動重開 Chrome，請從開始功能表開啟。' }
        break
      }
      Write-Warning 'Chrome 還在執行。請使用選單的「離開」，再回到這個視窗。'
    }
  }
  Write-Host "回到公文頁後，請確認公文助手顯示 v$($newManifest.version)。"
  Write-Host '若版本仍舊，請在瀏覽器的擴充功能管理頁重新載入公文助手。使用 Edge 時，請完整離開 Edge 再重新開啟。'
}
