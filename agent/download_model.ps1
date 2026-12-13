# Downloads the YAMNet model (TFLite) and its AudioSet class map
# into agent\models\. Run once before the first start.
# Usage:  powershell -ExecutionPolicy Bypass -File download_model.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force -Path models | Out-Null

Write-Host "-> Downloading yamnet.tflite (Kaggle Models, ~3 MB)..."
Invoke-WebRequest -Uri "https://www.kaggle.com/api/v1/models/google/yamnet/tfLite/classification-tflite/1/download" `
  -OutFile models\yamnet.tar.gz
tar -xzf models\yamnet.tar.gz -C models
Move-Item -Force models\1.tflite models\yamnet.tflite
Remove-Item models\yamnet.tar.gz

Write-Host "-> Downloading yamnet_class_map.csv..."
Invoke-WebRequest -Uri "https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv" `
  -OutFile models\yamnet_class_map.csv

Write-Host "OK - Model ready in agent\models\"
Get-ChildItem models
