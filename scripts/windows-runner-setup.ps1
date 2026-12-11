# Turns this Windows PC into the build machine for Megamind's Windows release.
# Run in an elevated PowerShell (Run as administrator):
#   powershell -ExecutionPolicy RemoteSigned -File windows-runner-setup.ps1 -Token <token from Gabriel>
# The token is single-use and expires in an hour. Re-running is safe.
param([Parameter(Mandatory = $true)][string]$Token, [string]$Name = $env:COMPUTERNAME)
$ErrorActionPreference = "Stop"

# Build tools: Git (with bash), LLVM (bindgen's libclang), Rust, MSVC C++ build tools.
$packages = @("Git.Git", "LLVM.LLVM", "Rustlang.Rustup")
foreach ($p in $packages) { winget install --id $p -e --silent --accept-package-agreements --accept-source-agreements }
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --silent --accept-package-agreements --accept-source-agreements `
  --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

$dir = "C:\actions-runner\megamind-app"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Location $dir
if (-not (Test-Path .\config.cmd)) {
  $v = (Invoke-RestMethod https://api.github.com/repos/actions/runner/releases/latest).tag_name.TrimStart("v")
  Invoke-WebRequest "https://github.com/actions/runner/releases/download/v$v/actions-runner-win-x64-$v.zip" -OutFile runner.zip
  Expand-Archive runner.zip -DestinationPath . -Force
  Remove-Item runner.zip
}
# Git's bash first on PATH: the workflow's steps use `shell: bash`.
Set-Content .env "PATH=C:\Program Files\Git\bin;C:\Program Files\Git\usr\bin;$env:PATH"
.\config.cmd --unattended --url https://github.com/GabrielMendonca1/megamind-app --token $Token `
  --name "win-$Name" --labels megamind-windows --work _work --replace --runasservice
Write-Host "Pronto: este PC agora compila o Megamind para Windows (runner win-$Name)."
