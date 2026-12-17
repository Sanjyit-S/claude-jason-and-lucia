# One-time setup for Lucia's free, offline voice (Kokoro), ears (Whisper) and GPU OCR (RapidOCR + DirectML).
# Nothing here needs an account or a subscription.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
function Need($cmd, $hint) { if (!(Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd not found. $hint" } }
Need node 'Install Node.js 20+ from https://nodejs.org'
Need python 'Install Python 3.10-3.13 from https://python.org'

Write-Host '1/5 Desktop shell (Electron)'
npm.cmd install --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm install failed' }
node node_modules\electron\install.js

Write-Host '2/5 Voice + speech recognition environment'
if (!(Test-Path .venv\Scripts\python.exe)) { python -m venv .venv }
.venv\Scripts\python.exe -m pip install -q --upgrade pip
.venv\Scripts\python.exe -m pip install -q kokoro-onnx==0.5.0 faster-whisper sounddevice
if ($LASTEXITCODE) { throw 'Voice packages failed to install' }

Write-Host '3/5 Lucia voice models (Kokoro-82M, Apache-2.0)'
New-Item -ItemType Directory -Force models | Out-Null
$assets = @(
  @{ file = 'kokoro.onnx'; src = 'kokoro-v1.0.onnx'; sha = '7D5DF8ECF7D4B1878015A32686053FD0EEBE2BC377234608764CC0EF3636A6C5' },
  @{ file = 'voices.bin';  src = 'voices-v1.0.bin';  sha = 'BCA610B8308E8D99F32E6FE4197E7EC01679264EFED0CAC9140FE9C29F1FBF7D' }
)
foreach ($a in $assets) {
  $target = Join-Path models $a.file
  if ((Test-Path $target) -and (Get-FileHash $target).Hash -eq $a.sha) { continue }
  $sibling = Join-Path '..\jason-and-lucia\models' $a.file
  if ((Test-Path $sibling) -and (Get-FileHash $sibling).Hash -eq $a.sha) { Copy-Item $sibling $target; continue }
  curl.exe -fL --retry 2 -o "$target.part" "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/$($a.src)"
  if ($LASTEXITCODE -or (Get-FileHash "$target.part").Hash -ne $a.sha) { throw "Could not verify $($a.src)" }
  Move-Item "$target.part" $target -Force
}

Write-Host '4/5 Whisper base.en speech model (first run downloads ~150 MB once)'
$env:HF_HUB_OFFLINE = '0'
.venv\Scripts\python.exe -c "from faster_whisper import WhisperModel; WhisperModel('base.en', device='cpu', compute_type='int8'); print('whisper ok')"
if ($LASTEXITCODE) { throw 'Whisper model download failed' }

Write-Host '5/5 GPU OCR (optional, DirectML)'
if (!(Test-Path .ocr\Scripts\python.exe)) { python -m venv .ocr }
.ocr\Scripts\python.exe -m pip install -q rapidocr onnxruntime-directml opencv-python-headless
.ocr\Scripts\python.exe -X utf8 python\ocr.py --check

.venv\Scripts\python.exe -X utf8 python\voice.py --check
Write-Host ''
Write-Host 'Done. Optional local reasoning: install Ollama (free) and run:  ollama pull llama3.1:8b'
Write-Host 'Start Lucia with Lucia.cmd, then tap Ctrl + Shift on any window.'
