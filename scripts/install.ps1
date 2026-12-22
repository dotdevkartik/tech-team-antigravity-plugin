<#
.SYNOPSIS
  Builds the Tech Team plugin and installs it into Antigravity by linking
  %USERPROFILE%\.gemini\config\plugins\tech-team to this repository.

.DESCRIPTION
  After this runs once, the installed plugin IS this repo: edits here (and edits
  Antigravity makes, such as tech-team-retro prompt upgrades) show up in git.
  Re-run it after changing mcp/src to rebuild mcp/dist.

  If a real (non-linked) plugin folder is already installed, it is moved to
  %USERPROFILE%\.gemini\plugin-backups\ first. It is not left inside plugins\,
  because two folders declaring the same plugin name collide.

  Close Antigravity before running, so it doesn't hold the plugin files open.
  Memory (preferences, lessons, run log) lives in Antigravity's plugin data
  folder and is not touched.

.PARAMETER SkipBuild
  Only (re)create the link; don't run npm.
#>
param(
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pluginsDir = Join-Path $env:USERPROFILE '.gemini\config\plugins'
$target = Join-Path $pluginsDir 'tech-team'

# 1. Build the MCP server and UI bundle
if (-not $SkipBuild) {
  $mcp = Join-Path $repo 'mcp'
  Push-Location $mcp
  try {
    if (-not (Test-Path (Join-Path $mcp 'node_modules'))) {
      Write-Host 'Installing build dependencies (npm ci)...'
      npm ci
      if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }
    }
    Write-Host 'Building mcp/dist...'
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'npm run build failed' }
  }
  finally {
    Pop-Location
  }
}

# 2. Link the installed plugin folder to this repo
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null

if (Test-Path $target) {
  $item = Get-Item $target -Force
  $isLink = [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
  if ($isLink) {
    $current = @($item.Target)[0]
    if ($current -and ((Resolve-Path $current).Path -eq $repo)) {
      Write-Host "Already linked: $target -> $repo"
      Write-Host 'Restart Antigravity (or reload its MCP servers) to pick up the new build.'
      return
    }
    Write-Host "Removing old link: $target -> $current"
    $item.Delete()  # removes the link only, never the folder it points to
  }
  else {
    $backupRoot = Join-Path $env:USERPROFILE '.gemini\plugin-backups'
    New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
    $backup = Join-Path $backupRoot ('tech-team-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Write-Host "Moving existing install to $backup"
    Move-Item -LiteralPath $target -Destination $backup
  }
}

New-Item -ItemType Junction -Path $target -Target $repo | Out-Null
Write-Host "Linked: $target -> $repo"
Write-Host 'Restart Antigravity (or reload its MCP servers) to pick up the plugin.'
