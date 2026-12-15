# Builds the submission ZIP: source + tests + docs + transcript, without
# node_modules / coverage / build output. Usage (from the project root):
#   node scripts/export-transcript.mjs
#   powershell -ExecutionPolicy Bypass -File scripts/package-submission.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$zip = Join-Path (Split-Path -Parent $root) 'Calculator-Submission.zip'
$stage = Join-Path ([IO.Path]::GetTempPath()) ('calc-submission-' + [guid]::NewGuid())
$exclude = @('node_modules', 'coverage', 'dist', 'test-results', 'playwright-report')

New-Item -ItemType Directory -Path $stage | Out-Null
robocopy $root (Join-Path $stage 'Calculator') /E /XD $exclude /XF '*.log' '.env' /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with code $LASTEXITCODE" }

# The candidate questionnaire lives next to the project folder (in Downloads) and
# goes into the root of the ZIP's Calculator folder.
# (This file must stay saved as UTF-8 *with BOM*, or Windows PowerShell 5.1 misreads the Hebrew name.)
$questionnaire = Join-Path (Split-Path -Parent $root) 'שאלון מועמד - גיא גינזבורג.pdf'
if (-not (Test-Path -LiteralPath $questionnaire)) { throw "Questionnaire not found: $questionnaire" }
Copy-Item -LiteralPath $questionnaire -Destination (Join-Path $stage 'Calculator')

if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage 'Calculator') -DestinationPath $zip
Remove-Item $stage -Recurse -Force

$sizeMb = [math]::Round((Get-Item $zip).Length / 1MB, 2)
Write-Output "Created $zip ($sizeMb MB)"
if ($sizeMb -gt 5) { Write-Warning 'ZIP is larger than the 5 MB limit!' }
