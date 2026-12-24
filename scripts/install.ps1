<#
.SYNOPSIS
  Builds the Tech Team plugin and installs a copy of it into Antigravity at
  %USERPROFILE%\.gemini\config\plugins\tech-team.

.DESCRIPTION
  Copies the plugin files (not .git, node_modules, tests, docs or scripts) into
  Antigravity's plugins folder. Re-run it after any change to update the
  installed copy; it mirrors this repo, so removed files are removed there too.

  It installs a real folder, not a link: the Antigravity desktop app does not
  list plugins whose folder is a symlink or junction.

  If a plugin folder that this script didn't create is already there, it is
  moved to %USERPROFILE%\.gemini\plugin-backups\ first. It is not left inside
  plugins\, because two folders declaring the same plugin name collide.

  Close Antigravity before running. Memory (preferences, lessons, run log) lives
  in Antigravity's plugin data folder and is not touched.

.PARAMETER SkipBuild
  Only copy the files; don't run npm (mcp/dist is committed, so this is safe
  unless you changed mcp/src).
#>
param(
  [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pluginsDir = Join-Path $env:USERPROFILE '.gemini\config\plugins'
$target = Join-Path $pluginsDir 'tech-team'
$marker = '.installed-from-repo'

if (Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue) {
  throw 'Antigravity is running. Close it completely, then run this script again.'
}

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

# 2. Clear the way: remove an old link, or back up a folder this script didn't create
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null

if (Test-Path -LiteralPath $target) {
  $item = Get-Item -LiteralPath $target -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    Write-Host "Removing old link: $target"
    # Non-recursive delete removes only the link, never the folder it points to.
    [IO.Directory]::Delete($target, $false)
  }
  elseif (-not (Test-Path -LiteralPath (Join-Path $target $marker))) {
    $backupRoot = Join-Path $env:USERPROFILE '.gemini\plugin-backups'
    New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
    $backup = Join-Path $backupRoot ('tech-team-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Write-Host "Moving existing install to $backup"
    Move-Item -LiteralPath $target -Destination $backup
  }
}

# 3. Mirror the plugin files into the plugins folder
$excludeDirs = @('.git', 'mcp\node_modules', 'mcp\test', 'docs', 'scripts') | ForEach-Object { Join-Path $repo $_ }
robocopy $repo $target /MIR /XD @excludeDirs /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Copying files failed (robocopy exit code $LASTEXITCODE)" }
Set-Content -LiteralPath (Join-Path $target $marker) -Value $repo -Encoding UTF8

$version = (Get-Content (Join-Path $target 'plugin.json') -Raw | ConvertFrom-Json).version
Write-Host "Installed Tech Team $version to $target"
Write-Host 'Start Antigravity to load it.'
