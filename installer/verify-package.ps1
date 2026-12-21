param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference = 'Stop'
$required = @('extension\manifest.json','extension\src\background.js','extension\src\content.js','helper\start-helper.ps1','helper\attachment-title.py','helper\convert-office.py','runtime\python.exe','runtime\python313.zip','runtime\python3.dll','runtime\python313.dll','runtime\site-packages\pypdf\__init__.py','converter\program\soffice.exe','installer\manage.ps1','安裝說明.txt')
foreach ($relative in $required) {
  $file = Join-Path $Root $relative
  if (!(Test-Path -LiteralPath $file -PathType Leaf) -or (Get-Item -LiteralPath $file).Length -eq 0) {
    throw "安裝包尚未完整解壓縮或檔案缺失：$relative。請關閉解壓進度視窗後，確認已完成『全部解壓縮』，再從解壓後的資料夾執行安裝／修復。不要在 ZIP 內直接執行。"
  }
}
$inventoryPath = Join-Path $Root 'package-files.json'
if (Test-Path -LiteralPath $inventoryPath) {
  $inventory = Get-Content -LiteralPath $inventoryPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $verifiedCount = 0
  foreach ($entry in $inventory) {
    if ($verifiedCount % 100 -eq 0) {
      Write-Host "  完整性核對：$verifiedCount / $(@($inventory).Count) 個檔案"
    }
    $fullPath = [IO.Path]::GetFullPath((Join-Path $Root $entry.path))
    $rootPrefix = [IO.Path]::GetFullPath($Root).TrimEnd('\') + '\'
    if (!$fullPath.StartsWith($rootPrefix,[StringComparison]::OrdinalIgnoreCase)) { throw '安裝清單路徑無效' }
    if (!(Test-Path -LiteralPath $fullPath -PathType Leaf) -or (Get-Item -LiteralPath $fullPath).Length -ne $entry.size -or (Get-FileHash -LiteralPath $fullPath -Algorithm SHA256).Hash -ne $entry.sha256) {
      throw "解壓縮尚未完成或檔案損壞：$($entry.path)。請等待全部解壓完成；必要時重新下載並解壓縮，再執行修復。"
    }
    $verifiedCount++
  }
}
