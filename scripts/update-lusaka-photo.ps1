# Download a licensed, real aerial photograph of Lusaka. Run from the project root.
# Keep the existing image and homepage unchanged if downloading or validation fails.
$ErrorActionPreference = 'Stop'
$index = Join-Path (Get-Location).Path 'index.html'
if (!(Test-Path -LiteralPath $index -PathType Leaf)) { throw 'Run from the Hilltop project root.' }
$original = 'src="/assets/locations/lusaka.jpg" alt="" width="330" height="219"'
$replacement = 'src="/assets/locations/lusaka-aerial.jpg" alt="" width="1280" height="720"'
$html = [IO.File]::ReadAllText($index)
if (!$html.Contains($original) -and !$html.Contains($replacement)) { throw 'Unexpected Lusaka image markup. No files changed.' }
if (!$html.Contains('Lusaka Aero View 01')) { throw 'Apply the homepage correction patch first.' }
$directory = Join-Path (Get-Location).Path 'public/assets/locations'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('hilltop-lusaka-' + [guid]::NewGuid() + '.png')
$jpeg = Join-Path ([IO.Path]::GetTempPath()) ('hilltop-lusaka-' + [guid]::NewGuid() + '.jpg')
try {
    $url = 'https://upload.wikimedia.org/wikipedia/commons/f/f4/Lusaka_Aero_View_01.png'
    Invoke-WebRequest -Uri $url -OutFile $temp -UserAgent 'HilltopProperties/1.0 (website image attribution: Wikimedia Commons)' -TimeoutSec 60
    Add-Type -AssemblyName System.Drawing
    $image = [Drawing.Image]::FromFile($temp)
    try {
        if ($image.Width -lt 1280 -or $image.Height -lt 720) { throw 'Photograph resolution is too low.' }
        $bitmap = New-Object Drawing.Bitmap -ArgumentList 1280,720
        try {
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($image, 0, 0, 1280, 720)
            } finally { $graphics.Dispose() }
            $bitmap.Save($jpeg, [Drawing.Imaging.ImageFormat]::Jpeg)
        } finally { $bitmap.Dispose() }
    } finally { $image.Dispose() }
    Copy-Item -LiteralPath $jpeg -Destination (Join-Path $directory 'lusaka-aerial.jpg') -Force
    [IO.File]::WriteAllText($index, $html.Replace($original, $replacement), (New-Object Text.UTF8Encoding($false)))
    Write-Host 'LUSAKA AERIAL PHOTOGRAPH INSTALLED' -ForegroundColor Green
} finally {
    Remove-Item -LiteralPath $temp,$jpeg -Force -ErrorAction SilentlyContinue
}
