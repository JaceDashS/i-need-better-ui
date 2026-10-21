$ErrorActionPreference = 'Stop'

$sourcePath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\plugins\ineedbetterui\skills\ineedbetterui\ineedbetterui.mjs'))
$cliPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\bin\ineedbetterui.mjs'))
# The tester folder is the project, so its records go to tester\node_modules\.ineedbetterui.
$recordsDir = Join-Path $PSScriptRoot 'node_modules\.ineedbetterui'
$nodeCommand = Get-Command node -CommandType Application -ErrorAction Stop

function Get-ProjectInfo {
  $projectFile = Join-Path $recordsDir 'project.json'
  if (-not (Test-Path -LiteralPath $projectFile)) { return $null }
  try { Get-Content -LiteralPath $projectFile -Raw | ConvertFrom-Json } catch { $null }
}

function Get-Health([int]$Port) {
  try { Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/health" -f $Port) -TimeoutSec 2 } catch { $null }
}

# Stop the tester server the same way the CLI does; it also clears older info files.
Push-Location $PSScriptRoot
try { & $nodeCommand.Source $cliPath stop | Out-Null } finally { Pop-Location }

Write-Host ("Starting latest source: {0}" -f $sourcePath)
Write-Host ("Using tester records folder: {0}" -f $recordsDir)
$process = Start-Process -FilePath $nodeCommand.Source -ArgumentList @(('"{0}"' -f $sourcePath)) -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru
$null = $process.Handle

# Seed one in-progress outline through the API so the sidebar example is visible.
$port = $null
for ($attempt = 0; $attempt -lt 50 -and -not $port; $attempt++) {
  Start-Sleep -Milliseconds 200
  $candidate = (Get-ProjectInfo).server.port
  if ($candidate -and (Get-Health $candidate).pid -eq $process.Id) { $port = $candidate }
}
if ($port) {
  $state = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/state" -f $port)
  if (-not $state.outline) {
    $headers = @{ 'X-Ineedbetterui-Agent' = 'user' }
    $outline = [ordered]@{
      items = @(
        [ordered]@{ no = '1'; title = 'Diffusion basics'; type = 'report' }
        [ordered]@{ no = '2'; title = 'Learn the denoising process'; type = 'report' }
        [ordered]@{ no = '2-1'; title = 'Add noise to training images'; type = 'report' }
        [ordered]@{ no = '2-2'; title = 'Predict the noise'; type = 'report' }
        [ordered]@{ no = '2-3'; title = 'Train from prediction error'; type = 'report' }
        [ordered]@{ no = '3'; title = 'Generate images with the trained model'; type = 'report' }
      )
    } | ConvertTo-Json -Depth 5
    $created = Invoke-RestMethod -Method Patch -Uri ("http://127.0.0.1:{0}/api/outline" -f $port) -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($outline))
    $active = [ordered]@{
      version = $created.outlineVersion
      items = @(
        [ordered]@{ no = '1'; status = 'active' }
        [ordered]@{ no = '2-1'; status = 'active' }
        [ordered]@{ no = '2-2'; status = 'active' }
      )
    } | ConvertTo-Json -Depth 5
    $activated = Invoke-RestMethod -Method Patch -Uri ("http://127.0.0.1:{0}/api/outline/status" -f $port) -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($active))
    $done = [ordered]@{
      version = $activated.outlineVersion
      items = @(
        [ordered]@{ no = '1'; status = 'done' }
        [ordered]@{ no = '2-1'; status = 'done' }
      )
    } | ConvertTo-Json -Depth 5
    Invoke-RestMethod -Method Patch -Uri ("http://127.0.0.1:{0}/api/outline/status" -f $port) -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($done)) | Out-Null
    Write-Host 'Added the example outline to tester data.'
  }
} else {
  Write-Warning 'The tester server did not report a port in time; skipped the example outline.'
}

$process.WaitForExit()
exit $process.ExitCode
