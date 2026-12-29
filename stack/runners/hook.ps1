# Written by hashstack runners. Runs before the first step of each job.
$repo = '@REPO@'
$branch = '@BRANCH@'
$allowed = $env:GITHUB_REPOSITORY -eq $repo -and
  $env:GITHUB_EVENT_NAME -cin 'push', 'workflow_dispatch', 'schedule' -and
  ($env:GITHUB_REF -ceq "refs/heads/$branch" -or $env:GITHUB_REF -clike 'refs/tags/v*')
if (-not $allowed) {
  Write-Host "This runner only takes $branch and v* tags of $repo, not $env:GITHUB_EVENT_NAME on $env:GITHUB_REF."
  exit 1
}

# One job at a time on this machine: wait while an older job's worker runs.
$all = @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate)
$byId = @{}
foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }
$mine = $byId[$PID]
while ($mine -and $mine.Name -ne 'Runner.Worker.exe') { $mine = $byId[[int]$mine.ParentProcessId] }
if (-not $mine) { Write-Host "This job's own worker process wasn't found."; exit 1 }
$said = $false
while ($true) {
  $older = @(Get-CimInstance Win32_Process -Filter "Name='Runner.Worker.exe'" -Property ProcessId, CreationDate | Where-Object {
    $_.ProcessId -ne $mine.ProcessId -and ($_.CreationDate -lt $mine.CreationDate -or
      ($_.CreationDate -eq $mine.CreationDate -and $_.ProcessId -lt $mine.ProcessId)) })
  if ($older.Count -eq 0) { break }
  if (-not $said) { Write-Host 'Another job is running on this machine. Waiting for it to finish.'; $said = $true }
  Start-Sleep -Seconds 5
}
if ($said) { Write-Host 'It has finished. Starting.' }
exit 0
