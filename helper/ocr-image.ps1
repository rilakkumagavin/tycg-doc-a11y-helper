param(
  [Parameter(Mandatory = $true)]
  [string]$Path,
  [int]$MaxPages = 1,
  [string]$OutJson = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
[void][Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
[void][Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asTaskAction = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'
})[0]

function Await-WinRT($WinRtTask, [Type]$ResultType) {
  if ($null -eq $ResultType) {
    $netTask = $asTaskAction.Invoke($null, @($WinRtTask))
    $netTask.Wait() | Out-Null
    return $null
  }
  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))
  $netTask.Wait() | Out-Null
  return $netTask.Result
}

function Clean-OcrLine([string]$line) {
  if ([string]::IsNullOrWhiteSpace($line)) { return "" }
  # Windows OCR inserts spaces between CJK glyphs; collapse CJK-to-CJK spaces while keeping English spaces.
  $cleaned = [regex]::Replace($line.Trim(), '(?<=[\p{IsCJKUnifiedIdeographs}\u3000-\u303F\uFF00-\uFFEF])\s+(?=[\p{IsCJKUnifiedIdeographs}\u3000-\u303F\uFF00-\uFFEF])', '')
  return $cleaned.Trim()
}

function Get-OcrEngine {
  $langs = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages
  foreach ($preferred in @("zh-Hant-TW", "zh-Hant", "zh-TW", "zh-Hant-HK")) {
    $found = $langs | Where-Object { $_.LanguageTag -ieq $preferred } | Select-Object -First 1
    if ($found) {
      $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($found)
      if ($engine) { return @{ Engine = $engine; Lang = $found.LanguageTag } }
    }
  }
  $fallback = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($fallback) { return @{ Engine = $fallback; Lang = $fallback.RecognizerLanguage.LanguageTag } }
  throw "此電腦尚未安裝 Windows OCR 語言套件（請於 Windows 設定安裝繁體中文語系）。"
}

function Recognize-Stream($stream, $engine) {
  $decoder = Await-WinRT ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $w = [int]$decoder.PixelWidth
  $h = [int]$decoder.PixelHeight
  $rawBitmap = $null
  # Upscale small/low-res posters & screenshots to ~1800px wide so Windows OCR reads small CJK text accurately.
  if ($w -gt 0 -and $w -lt 1600) {
    $scale = [Math]::Min(3.0, [Math]::Max(2.0, 1800.0 / $w))
    $transform = New-Object Windows.Graphics.Imaging.BitmapTransform
    $transform.ScaledWidth = [uint32][Math]::Round($w * $scale)
    $transform.ScaledHeight = [uint32][Math]::Round($h * $scale)
    $transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Cubic
    $rawBitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync(
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
      $transform,
      [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage
    )) ([Windows.Graphics.Imaging.SoftwareBitmap])
  } else {
    $rawBitmap = Await-WinRT ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  }
  $bitmap = if ($rawBitmap.BitmapPixelFormat -eq [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8) {
    $rawBitmap
  } else {
    [Windows.Graphics.Imaging.SoftwareBitmap]::Convert(
      $rawBitmap,
      [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
    )
  }
  try {
    $result = Await-WinRT ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @()
    foreach ($l in $result.Lines) {
      $c = Clean-OcrLine $l.Text
      if ($c) { $lines += $c }
    }
    return $lines
  } finally {
    if ($bitmap -and ($bitmap -ne $rawBitmap)) { $bitmap.Dispose() }
    if ($rawBitmap) { $rawBitmap.Dispose() }
  }
}

function Bytes-ToRandomAccessStream([byte[]]$bytes) {
  $stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
  $writer = New-Object Windows.Storage.Streams.DataWriter ($stream.GetOutputStreamAt(0))
  $writer.WriteBytes($bytes)
  Await-WinRT ($writer.StoreAsync()) ([uint32]) | Out-Null
  Await-WinRT ($writer.FlushAsync()) ([bool]) | Out-Null
  $writer.DetachStream() | Out-Null
  $writer.Dispose()
  $stream.Seek(0)
  return $stream
}

try {
  $fullPath = [System.IO.Path]::GetFullPath($Path)
  if (!(Test-Path -LiteralPath $fullPath -PathType Leaf)) {
    throw "找不到檔案：$fullPath"
  }
  $engInfo = Get-OcrEngine
  $engine = $engInfo.Engine
  $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
  $bytes = [System.IO.File]::ReadAllBytes($fullPath)
  $inputStream = Bytes-ToRandomAccessStream $bytes
  $allLines = @()

  try {
    if ($ext -eq ".pdf") {
      $pdfDoc = Await-WinRT ([Windows.Data.Pdf.PdfDocument]::LoadFromStreamAsync($inputStream)) ([Windows.Data.Pdf.PdfDocument])
      $pageCount = [Math]::Min([int]$pdfDoc.PageCount, [Math]::Max(1, $MaxPages))
      for ($i = 0; $i -lt $pageCount; $i++) {
        $page = $pdfDoc.GetPage([uint32]$i)
        $memStream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
        $renderOpts = New-Object Windows.Data.Pdf.PdfPageRenderOptions
        $renderOpts.DestinationWidth = [uint32][Math]::Max(1800, [Math]::Round($page.Size.Width * 2.5))
        Await-WinRT ($page.RenderToStreamAsync($memStream, $renderOpts)) $null | Out-Null
        $memStream.Seek(0)
        $allLines += Recognize-Stream $memStream $engine
        $memStream.Dispose()
        $page.Dispose()
      }
    } else {
      $allLines += Recognize-Stream $inputStream $engine
    }
  } finally {
    $inputStream.Dispose()
  }

  $payload = @{
    ok = $true
    language = $engInfo.Lang
    lines = $allLines
    text = ($allLines -join "`n")
  }
  $json = $payload | ConvertTo-Json -Depth 4 -Compress
  if ($OutJson) {
    [System.IO.File]::WriteAllText($OutJson, $json, [System.Text.UTF8Encoding]::new($false))
  } else {
    [Console]::WriteLine($json)
  }
} catch {
  $base = $_.Exception.GetBaseException()
  $msg = if ($base) { "$($base.GetType().Name): $($base.Message)" } else { $_.Exception.Message }
  $err = @{
    ok = $false
    error = $msg
    line = $_.InvocationInfo.ScriptLineNumber
  }
  $errJson = $err | ConvertTo-Json -Depth 3 -Compress
  if ($OutJson) {
    [System.IO.File]::WriteAllText($OutJson, $errJson, [System.Text.UTF8Encoding]::new($false))
  } else {
    [Console]::WriteLine($errJson)
  }
  exit 1
}
