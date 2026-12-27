<#
.SYNOPSIS
Reinstall the global ineedbetterui skill from this checkout and leave its hooks uninstalled.

.EXAMPLE
.\scripts\reinstall-global-skill.ps1
#>

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ('ineedbetterui-reinstall-' + [Guid]::NewGuid().ToString('N'))
$archive = $null
New-Item -ItemType Directory -Path $stage | Out-Null

Push-Location -LiteralPath $repoRoot
try {
    # Build the local package before changing the installed hooks or skills.
    $packOutput = & npm.cmd pack --json --ignore-scripts --pack-destination $stage
    if ($LASTEXITCODE -ne 0) { throw 'Could not package the current checkout.' }

    $pack = @($packOutput | ConvertFrom-Json)[0]
    $filename = $pack.filename
    if (-not $filename -or $filename -ne [IO.Path]::GetFileName($filename)) {
        throw 'npm did not return a valid package filename.'
    }
    $archive = Join-Path $stage $filename
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf)) { throw 'The local package is missing.' }

    & node bin/ineedbetterui.mjs hooks uninstall
    if ($LASTEXITCODE -ne 0) { throw 'Could not remove the ineedbetterui hooks.' }

    # postinstall replaces the owned copies in each tool's skill directory.
    & npm.cmd install -g $archive --offline --no-audit --no-fund --foreground-scripts
    if ($LASTEXITCODE -ne 0) { throw 'Could not reinstall the global ineedbetterui skill.' }

    $profileDir = & node -p "require('node:os').homedir()"
    if ($LASTEXITCODE -ne 0 -or -not $profileDir) { throw 'Could not locate the user skill directories.' }
    $skillHash = (Get-FileHash -LiteralPath 'plugins/ineedbetterui/skills/ineedbetterui/SKILL.md').Hash
    foreach ($skillPath in @('.agents/skills', '.claude/skills', '.gemini/config/skills')) {
        $installed = Join-Path $profileDir "$skillPath/ineedbetterui/SKILL.md"
        if (-not (Test-Path -LiteralPath $installed -PathType Leaf) -or
            (Get-FileHash -LiteralPath $installed).Hash -ne $skillHash) {
            throw "Could not verify the refreshed skill at $installed."
        }
    }

    $statusOutput = & node bin/ineedbetterui.mjs hooks status
    if ($LASTEXITCODE -ne 0) { throw 'Could not verify the hook status.' }
    $status = $statusOutput | ConvertFrom-Json
    if (-not $status.ok -or $status.installed) { throw 'ineedbetterui hooks should be uninstalled.' }

    Write-Host 'Global ineedbetterui skill refreshed. Recording hooks are uninstalled.'
} finally {
    Pop-Location
    if ($archive -and (Test-Path -LiteralPath $archive -PathType Leaf)) {
        Remove-Item -LiteralPath $archive
    }
    if (-not (Get-ChildItem -LiteralPath $stage -Force | Select-Object -First 1)) {
        [IO.Directory]::Delete($stage)
    }
}
