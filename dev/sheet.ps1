# Lay screenshots side by side into one review sheet (so a whole step can be checked in one picture).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File dev/sheet.ps1 -Out dev/shots/step1-review.png -Title "第 1 条" -List dev/shots/step1.txt
#   The list file holds one cell per line, UTF-8:  label|=relative/path.png[|=@x,y,w,h]
#   The optional third field keeps only that rectangle of the picture (a detail of a wide shot).
#   -Cols 2  columns per row      -CellW 640  max cell width in px (bigger images are scaled down)
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$Title = '',
  [int]$Cols = 2,
  [int]$CellW = 640,
  [string[]]$Items = @(),
  [string]$List = ''
)
Add-Type -AssemblyName System.Drawing
if ($List) { $Items = @(Get-Content -LiteralPath $List -Encoding UTF8 | Where-Object { $_.Trim() -and -not $_.StartsWith('#') }) }
if (-not $Items.Count) { throw 'no items: pass -List or -Items' }
$pad = 16
$labelH = 30
$titleH = 0
if ($Title) { $titleH = 48 }

$cells = @(foreach ($it in $Items) {
  $label, $path, $crop = $it -split '\|=', 3
  $img = [System.Drawing.Image]::FromFile((Resolve-Path $path))
  if ($crop) {
    $cx, $cy, $cw, $ch = @($crop.TrimStart('@').Split(',') | ForEach-Object { [int]$_ })
    $rect = New-Object System.Drawing.Rectangle $cx, $cy, $cw, $ch
    $part = (New-Object System.Drawing.Bitmap $img).Clone($rect, $img.PixelFormat)
    $img.Dispose()
    $img = $part
  }
  # 1.0, not 1: with an integer limit PowerShell picks the integer overload and rounds the factor to 0
  $scale = [Math]::Min(1.0, $CellW / $img.Width)
  [pscustomobject]@{ Label = $label; Img = $img; W = [int]($img.Width * $scale); H = [int]($img.Height * $scale) }
})

# every cell in a row is as tall as its tallest image
$rows = @()
for ($i = 0; $i -lt $cells.Count; $i += $Cols) {
  $h = 0
  for ($j = $i; $j -lt [Math]::Min($i + $Cols, $cells.Count); $j++) { $h = [Math]::Max($h, $cells[$j].H) }
  $rows += ,$h
}
$W = $Cols * $CellW + ($Cols + 1) * $pad
$H = $titleH + ($rows | Measure-Object -Sum).Sum + $rows.Count * ($labelH + $pad) + $pad

$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.Clear([System.Drawing.Color]::FromArgb(236, 237, 240))
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $fTitle = New-Object System.Drawing.Font 'Microsoft YaHei UI', 17, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $fLabel = New-Object System.Drawing.Font 'Microsoft YaHei UI', 13, ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
  $ink = [System.Drawing.Brushes]::Black
  $grey = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 90, 96))
  if ($Title) { $g.DrawString($Title, $fTitle, $ink, $pad, 12) }
  $y = $titleH
  $n = 0
  foreach ($rowH in $rows) {
    for ($c = 0; $c -lt $Cols -and $n -lt $cells.Count; $c++, $n++) {
      $cell = $cells[$n]
      $x = $pad + $c * ($CellW + $pad)
      $g.DrawString($cell.Label, $fLabel, $grey, $x, $y + 6)
      $g.FillRectangle([System.Drawing.Brushes]::White, $x - 1, $y + $labelH - 1, $cell.W + 2, $cell.H + 2)
      $g.DrawImage($cell.Img, (New-Object System.Drawing.Rectangle $x, ($y + $labelH), $cell.W, $cell.H))
      $cell.Img.Dispose()
    }
    $y += $rowH + $labelH + $pad
  }
  $bmp.Save((Join-Path (Get-Location) $Out), [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose()
  $bmp.Dispose()
}
Write-Output "saved $Out ($W x $H)"
