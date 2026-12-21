param(
  [ValidateSet('Install','Start','Restart','Repair','Uninstall')][string]$Action = 'Install',
  [string]$InstallRoot = (Join-Path $env:LOCALAPPDATA 'QingxiDocumentHelper'),
  [int]$Port = 17630,
  [switch]$NoIntegration
)
$ErrorActionPreference = 'Stop'
trap {
  if (!$NoIntegration) {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, '公文助手：操作未完成') | Out-Null
  }
  Write-Error $_ -ErrorAction Continue
  exit 1
}
$InstallRoot = [IO.Path]::GetFullPath($InstallRoot)
$sourceRoot = Split-Path $PSScriptRoot -Parent
$marker = Join-Path $InstallRoot '.qingxi-install'
$startupLink = Join-Path ([Environment]::GetFolderPath('Startup')) 'QingxiDocumentHelper.lnk'
$menuRoot = Join-Path ([Environment]::GetFolderPath('Programs')) '公文助手'

function Stop-OwnedHelper {
  $scriptPath = Join-Path $InstallRoot 'helper\start-helper.ps1'
  $scriptArgument = '(?:^|\s)(?:"{0}"|{0})(?=\s|$)' -f [regex]::Escape($scriptPath)
  $currentSession = (Get-Process -Id $PID).SessionId
  $ownedProcesses = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
    $_.SessionId -eq $currentSession -and $_.CommandLine -match $scriptArgument
  }
  foreach ($process in $ownedProcesses) {
    $running = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
    if (!$running) { continue }
    Stop-Process -InputObject $running -ErrorAction Stop
    $running.WaitForExit(5000) | Out-Null
    if (!$running.HasExited) { throw '本機公文助手未能關閉。' }
  }
}

function Show-InstallStage([int]$Step, [string]$Message) {
  Write-Host "[$Step/6] $Message" -ForegroundColor Cyan
  Write-Progress -Id 1 -Activity '公文助手安裝／修復' -Status $Message -PercentComplete ([int](($Step - 1) * 100 / 6))
}
function Copy-InstallComponent([string]$Name) {
  $componentRoot = Join-Path $sourceRoot $Name
  $componentDestination = Join-Path $InstallRoot $Name
  New-Item -ItemType Directory -Path $componentDestination -Force | Out-Null
  $files = @(Get-ChildItem -LiteralPath $componentRoot -File -Recurse -Force)
  $totalBytes = ($files | Measure-Object -Property Length -Sum).Sum
  $copiedBytes = 0L
  $lastReport = [DateTime]::MinValue
  for ($index = 0; $index -lt $files.Count; $index++) {
    $file = $files[$index]
    $relative = $file.FullName.Substring($componentRoot.Length).TrimStart('\')
    $destination = Join-Path $componentDestination $relative
    New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
    if (([DateTime]::Now - $lastReport).TotalSeconds -ge 1 -or $index -eq 0) {
      $percent = if ($totalBytes -gt 0) { [int]($copiedBytes * 100 / $totalBytes) } else { [int]($index * 100 / [Math]::Max(1,$files.Count)) }
      $status = "$Name：$percent%（$($index)/$($files.Count) 個檔案）"
      Write-Host "  $status"
      Write-Progress -Id 2 -ParentId 1 -Activity "複製 $Name" -Status $status -CurrentOperation $relative -PercentComplete $percent
      $lastReport = [DateTime]::Now
    }
    Copy-Item -LiteralPath $file.FullName -Destination $destination -Force
    $copiedBytes += $file.Length
  }
  Write-Progress -Id 2 -Activity "複製 $Name" -Completed
  Write-Host "  $Name：100%（$($files.Count) 個檔案）"
}
function Start-Helper([int]$MinimumPickerProtocol = 0) {
  $python = Join-Path $InstallRoot 'runtime\python.exe'
  & $python -c 'import pypdf' 
  if ($LASTEXITCODE -ne 0) { throw 'PDF 元件缺失，請重新執行安裝包的修復.cmd' }
  try {
    $ping = Invoke-RestMethod "http://127.0.0.1:$Port/ping" -Method Post -TimeoutSec 2
    if ($ping.ok -and $ping.version -eq '0.9.0' -and [int]$ping.folderPickerProtocol -ge $MinimumPickerProtocol) { return }
    throw '連接埠正由舊版助手使用，請先關閉舊版助手後重試。'
  } catch {
    if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw '連接埠已被占用，請關閉舊版助手後再啟動。' }
  }
  Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',('"{0}"' -f (Join-Path $InstallRoot 'helper\start-helper.ps1')),'-Port', $Port)
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    Start-Sleep -Milliseconds 250
    try {
      $ping = Invoke-RestMethod "http://127.0.0.1:$Port/ping" -Method Post -TimeoutSec 1
      if ($ping.ok -and $ping.version -eq '0.9.0' -and [int]$ping.folderPickerProtocol -ge $MinimumPickerProtocol) { return }
    } catch {}
  }
  throw '助手啟動失敗，請查看安裝資料夾 helper\helper.log'
}
function New-Shortcut($Path, $Mode) {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($Path)
  $link.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $link.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $InstallRoot 'installer\manage.ps1') + '" -Action ' + $Mode
  $link.WorkingDirectory = $InstallRoot
  $link.WindowStyle = 7
  $link.Save()
}

switch ($Action) {
  'Uninstall' {
    # Only delete our marked application directory; never any document folder.
    $expected = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'QingxiDocumentHelper'))
    if (!$NoIntegration -and $InstallRoot -ne $expected) { throw '安裝路徑不符，停止解除安裝' }
    if (!(Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'QingxiDocumentHelper') { throw '缺少安裝識別，停止解除安裝' }
    Stop-OwnedHelper
    if (!$NoIntegration) {
      if (Test-Path -LiteralPath $startupLink) { Remove-Item -LiteralPath $startupLink }
      foreach ($name in @('啟動助手','修復助手','解除安裝')) {
        $linkPath = Join-Path $menuRoot ($name + '.lnk')
        if (Test-Path -LiteralPath $linkPath) { Remove-Item -LiteralPath $linkPath }
      }
    }
    Remove-Item -LiteralPath $InstallRoot -Recurse -Force
    Write-Host '助手已解除安裝；公文檔案保留。請至瀏覽器擴充功能頁移除外掛。'
  }
  'Start' { Start-Helper; Write-Host '助手已啟動。' }
  'Restart' {
    if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'QingxiDocumentHelper') {
      throw '找不到安裝識別，無法重新啟動本機助手。'
    }
    Stop-OwnedHelper
    Start-Helper -MinimumPickerProtocol 2
    Write-Host '已重新啟動新版公文助手。'
  }
  default {
    Write-Host '公文助手安裝／修復開始。請保持視窗開啟，完整元件複製可能需要數分鐘。' -ForegroundColor Green
    Show-InstallStage 1 '檢查安裝包完整性'
    # Validate before stopping the working helper or copying any files.
    $verificationScript = Join-Path $PSScriptRoot 'verify-package.ps1'
    if (!(Test-Path -LiteralPath $verificationScript)) { throw '缺少安裝檢查元件。請完整解壓縮新版安裝包再執行，勿從 ZIP 內執行。' }
    & $verificationScript -Root $sourceRoot
    Show-InstallStage 2 '確認安裝目錄並停止舊助手'
    if (Test-Path -LiteralPath $InstallRoot) {
      if (!(Test-Path -LiteralPath $marker)) { throw '目的資料夾不是本程式安裝目錄，停止覆寫' }
      Stop-OwnedHelper
    }
    Show-InstallStage 3 '複製程式與轉檔元件'
    if ($sourceRoot -ne $InstallRoot) {
      New-Item -ItemType Directory -Path $InstallRoot -Force | Out-Null
      foreach ($name in @('helper','runtime','extension','installer','converter')) {
        Copy-InstallComponent $name
      }
      Copy-Item -LiteralPath (Join-Path $sourceRoot '安裝說明.txt') -Destination $InstallRoot -Force
      if (Test-Path -LiteralPath (Join-Path $sourceRoot 'package-files.json')) {
        Copy-Item -LiteralPath (Join-Path $sourceRoot 'package-files.json') -Destination $InstallRoot -Force
      }
    }
    Show-InstallStage 4 '核對安裝後的必要檔案'
    & (Join-Path $InstallRoot 'installer\verify-package.ps1') -Root $InstallRoot
    Set-Content -LiteralPath $marker -Value 'QingxiDocumentHelper' -Encoding ascii
    Show-InstallStage 5 '啟動本機助手並確認連線'
    Start-Helper
    Show-InstallStage 6 '建立啟動捷徑與完成設定'
    if (!$NoIntegration) {
      New-Item -ItemType Directory -Path $menuRoot -Force | Out-Null
      New-Shortcut $startupLink 'Start'
      New-Shortcut (Join-Path $menuRoot '啟動助手.lnk') 'Start'
      New-Shortcut (Join-Path $menuRoot '修復助手.lnk') 'Repair'
      New-Shortcut (Join-Path $menuRoot '解除安裝.lnk') 'Uninstall'
      Start-Process notepad.exe -ArgumentList ('"' + (Join-Path $InstallRoot '安裝說明.txt') + '"')
    }
    Write-Progress -Id 1 -Activity '公文助手安裝／修復' -Completed
    Write-Host '[完成] 助手已啟動，安裝／修復完成。' -ForegroundColor Green
    Write-Host "安裝完成。瀏覽器載入未封裝項目時選擇：$InstallRoot\extension"
  }
}
