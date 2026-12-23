# Crop a region out of a screenshot and enlarge it, to read small UI text at full resolution.
# Usage: powershell -NoProfile -File dev/crop.ps1 -In dev/shots/x.png -X 380 -Y 700 -W 180 -H 120 -Scale 4 -Out dev/shots/crop-x.png
param(
  [Parameter(Mandatory = $true)][string]$In,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$W = 200,
  [int]$H = 120,
  [int]$Scale = 4,
  [Parameter(Mandatory = $true)][string]$Out
)
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile((Resolve-Path $In))
try {
  $rect = New-Object System.Drawing.Rectangle $X, $Y, $W, $H
  $bmp = New-Object System.Drawing.Bitmap ($W * $Scale), ($H * $Scale)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
    $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, ($W * $Scale), ($H * $Scale)), $rect, [System.Drawing.GraphicsUnit]::Pixel)
    $bmp.Save((Join-Path (Get-Location) $Out), [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $g.Dispose()
    $bmp.Dispose()
  }
} finally {
  $src.Dispose()
}
Write-Output "saved $Out"
