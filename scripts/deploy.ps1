<#
.SYNOPSIS
  Imports the Agentic Use Case Intake v2 solution into a Power Platform environment.

.DESCRIPTION
  Imports the managed (default) or unmanaged package from packages/, optionally with a deployment
  settings file that binds the five connection references and sets the environment variables, then
  publishes all customizations. The Studio code app and the intake agent ship inside the solution, so
  there is nothing to build. A clean import takes about 10 to 15 minutes.

  Prerequisite: PAC CLI signed in to the target environment (pac auth create / pac auth select)
  as a System Administrator, and Power Apps code apps turned on for the environment.

.EXAMPLE
  .\scripts\deploy.ps1 -EnvironmentUrl https://contoso.crm.dynamics.com -SettingsFile .\packages\deploymentSettings.json
#>
param(
    [Parameter(Mandatory = $true)][string]$EnvironmentUrl,
    [string]$SettingsFile = "",
    [switch]$Unmanaged
)

$ErrorActionPreference = "Stop"
$env:TERM = "dumb"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Solution = "AgenticUseCaseIntakeV2"
$EnvironmentUrl = $EnvironmentUrl.TrimEnd('/')

function Invoke-Pac {
    & pac @args
    if ($LASTEXITCODE -ne 0) { throw "pac $($args -join ' ') failed with exit code $LASTEXITCODE" }
}

$zipName = if ($Unmanaged) { "$Solution.zip" } else { "${Solution}_managed.zip" }
$zip = Join-Path $RepoRoot "packages\$zipName"
Write-Host "Importing $zip into $EnvironmentUrl (about 10 to 15 minutes) ..." -ForegroundColor Cyan
$importArgs = @("solution", "import", "--path", $zip, "--environment", $EnvironmentUrl, "--activate-plugins", "--async", "--max-async-wait-time", "60")
if ($SettingsFile) { $importArgs += @("--settings-file", (Resolve-Path $SettingsFile)) }
Invoke-Pac @importArgs
Invoke-Pac solution publish --environment $EnvironmentUrl

Write-Host ""
Write-Host "Imported. Remaining steps (README 'After importing'):" -ForegroundColor Green
Write-Host "  1. Open Agentic Use Case Studio v2 > Configuration and select 'Set up with recommended defaults'."
Write-Host "  2. Add people to the five 'Use Case Studio ... Owners' teams, and give submitters the Agentic Use Case Submitter role."
Write-Host "  3. In Copilot Studio, connect the agent's two tools, publish it, add it to Teams and Microsoft 365 Copilot, and share it."
Write-Host "  4. Paste the agent's link into Configuration so 'Submit an idea' opens it."
Write-Host "  5. Turn on 'Use Case Studio - Notification Dispatcher' once the Outlook and Teams connections are set."
Write-Host "  6. Set a Copilot Credit cap for the agent in the Power Platform admin center."
