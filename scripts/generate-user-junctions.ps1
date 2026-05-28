param(
    [Parameter(Mandatory = $true)]
    [string]$SourceBase,

    [Parameter(Mandatory = $true)]
    [string]$TargetBase,

    [string]$Output = ".\apply-junctions.cmd",

    [string]$Suffix = "s",

    [string[]]$ExcludeNames = @(
        "Microsoft",
        "Packages",
        "Temp"
    )
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Convert-ToCmdLiteral {
    param([Parameter(Mandatory = $true)][string]$Value)
    return $Value.Replace("%", "%%")
}

function Test-ReparsePoint {
    param([Parameter(Mandatory = $true)][string]$Path)
    $item = Get-Item -LiteralPath $Path -Force
    return (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
}

$sourceRoot = (Resolve-Path -LiteralPath $SourceBase).Path.TrimEnd("\")
$targetRoot = (Resolve-Path -LiteralPath $TargetBase).Path.TrimEnd("\")
$excluded = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
foreach ($name in $ExcludeNames) {
    [void]$excluded.Add($name)
}

$targets = Get-ChildItem -LiteralPath $targetRoot -Force -Directory |
    Sort-Object Name

$commands = [System.Collections.Generic.List[string]]::new()
$skipped = [System.Collections.Generic.List[string]]::new()

foreach ($target in $targets) {
    if ($excluded.Contains($target.Name)) {
        $skipped.Add("EXCLUDED  $($target.Name)")
        continue
    }

    $source = Join-Path $sourceRoot $target.Name
    $backup = "$source$Suffix"

    if (-not (Test-Path -LiteralPath $source -PathType Container)) {
        $skipped.Add("NO_SOURCE $source")
        continue
    }

    if (Test-ReparsePoint -Path $source) {
        $skipped.Add("ALREADY_LINK $source")
        continue
    }

    if (Test-Path -LiteralPath $backup) {
        $skipped.Add("BACKUP_EXISTS $backup")
        continue
    }

    $sourceCmd = Convert-ToCmdLiteral $source
    $targetCmd = Convert-ToCmdLiteral $target.FullName
    $backupNameCmd = Convert-ToCmdLiteral "$($target.Name)$Suffix"

    $commands.Add("call :LinkOne `"$sourceCmd`" `"$backupNameCmd`" `"$targetCmd`"")
}

$generatedAt = Get-Date -Format "yyyy-MM-dd HH:mm:ss zzz"
$lines = [System.Collections.Generic.List[string]]::new()
$lines.Add("@echo off")
$lines.Add("setlocal EnableExtensions")
$lines.Add("chcp 65001 >nul")
$lines.Add("echo Generated at $generatedAt")
$lines.Add("echo Source base: $(Convert-ToCmdLiteral $sourceRoot)")
$lines.Add("echo Target base: $(Convert-ToCmdLiteral $targetRoot)")
$lines.Add("echo.")
$lines.Add("echo This will rename each source folder by appending '$Suffix', then create a junction.")
$lines.Add("echo Run from an elevated Command Prompt. In PE, check drive letters before running.")
$lines.Add("echo.")
$lines.Add("pause")
$lines.Add("")
$lines.AddRange($commands)
$lines.Add("")
$lines.Add("echo.")
$lines.Add("echo Done.")
$lines.Add("pause")
$lines.Add("exit /b 0")
$lines.Add("")
$lines.Add(":LinkOne")
$lines.Add("set `"SRC=%~1`"")
$lines.Add("set `"BAKENAME=%~2`"")
$lines.Add("set `"DST=%~3`"")
$lines.Add("echo.")
$lines.Add("echo [LINK] %SRC%  --^>  %DST%")
$lines.Add("if not exist `"%SRC%\`" (")
$lines.Add("  echo [SKIP] Source folder missing: %SRC%")
$lines.Add("  exit /b 0")
$lines.Add(")")
$lines.Add("if not exist `"%DST%\`" (")
$lines.Add("  echo [SKIP] Target folder missing: %DST%")
$lines.Add("  exit /b 0")
$lines.Add(")")
$lines.Add("ren `"%SRC%`" `"%BAKENAME%`"")
$lines.Add("if errorlevel 1 (")
$lines.Add("  echo [FAIL] Rename failed: %SRC%")
$lines.Add("  exit /b 1")
$lines.Add(")")
$lines.Add("mklink /J `"%SRC%`" `"%DST%`"")
$lines.Add("if errorlevel 1 (")
$lines.Add("  echo [FAIL] mklink failed. Rolling back rename.")
$lines.Add("  for %%I in (`"%SRC%`") do ren `"%%~dpI%BAKENAME%`" `"%%~nxI`"")
$lines.Add("  exit /b 1")
$lines.Add(")")
$lines.Add("exit /b 0")

$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$lines | Set-Content -LiteralPath $outputPath -Encoding UTF8

Write-Host "Generated: $outputPath"
Write-Host "Commands:  $($commands.Count)"
if ($skipped.Count -gt 0) {
    Write-Host ""
    Write-Host "Skipped:"
    $skipped | ForEach-Object { Write-Host "  $_" }
}
