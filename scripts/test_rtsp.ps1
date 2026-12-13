# M1 - Tests the Tapo camera's RTSP stream from the Windows PC (must be on the same LAN).
# Usage:  powershell -ExecutionPolicy Bypass -File test_rtsp.ps1 "rtsp://USER:PASS@192.168.1.50:554/stream2"
param([Parameter(Mandatory = $true)][string]$Url)
$ErrorActionPreference = "Stop"

foreach ($tool in @("ffprobe", "ffplay")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Write-Error "$tool not found. Install ffmpeg:  winget install -e --id Gyan.FFmpeg  (then reopen the terminal)"
  }
}

Write-Host "-> 1/3 Inspecting the streams (ffprobe)..."
ffprobe -rtsp_transport tcp -v error -show_entries stream=codec_type,codec_name,sample_rate -of default=noprint_wrappers=1 $Url

Write-Host ""
Write-Host "-> 2/3 Checking the audio track..."
$audio = ffprobe -rtsp_transport tcp -v error -select_streams a -show_entries stream=codec_name -of csv=p=0 $Url
if (-not $audio) {
  Write-Error "No audio track detected! Check in the Tapo app that the microphone is not disabled."
}
Write-Host "OK - Audio track present: $audio"

Write-Host ""
Write-Host "-> 3/3 Live playback (ffplay) - close the window to finish."
Write-Host "   Check: picture visible + sound audible (speak in front of the camera)."
ffplay -rtsp_transport tcp -loglevel warning $Url
