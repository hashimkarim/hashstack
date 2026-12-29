# hashstack runners: everything done on a Windows machine. Copied over, run once, deleted.
# The request file may hold a registration token, so it is deleted before anything else.
param([Parameter(Mandatory)][string]$Request)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$text = [IO.File]::ReadAllText($Request)
Remove-Item -LiteralPath $Request -Force
$q = $text | ConvertFrom-Json
$text = $null
$root = 'C:\hashstack-runners'

function Fail($message) { throw $message }
function Under($path, $dir) { $path -and $path.StartsWith("$dir\", [StringComparison]::OrdinalIgnoreCase) }
function Processes($dir) {
  @(Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -like 'Runner.*' -and (Under $_.ExecutablePath $dir)) -or
    ($_.Name -eq 'cmd.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf("`"$dir\run.cmd`"", [StringComparison]::OrdinalIgnoreCase) -ge 0) })
}
function Busy($dir) { @(Processes $dir | Where-Object Name -eq 'Runner.Worker.exe').Count -gt 0 }
function Stop-Runner($dir, $task) {
  if (Busy $dir) { Fail 'busy: a job is running' }
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $task
    Disable-ScheduledTask -TaskName $task | Out-Null
  }
  # run.cmd first: it starts the listener again when that ends.
  foreach ($name in 'cmd.exe', 'Runner.Listener.exe') {
    Processes $dir | Where-Object Name -eq $name | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  for ($i = 0; $i -lt 20 -and (Processes $dir).Count; $i++) { Start-Sleep -Milliseconds 250 }
  if ((Processes $dir).Count) { Fail 'the runner did not stop' }
}
function Start-Runner($dir, $task) {
  Enable-ScheduledTask -TaskName $task | Out-Null
  if ((Processes $dir).Count) { return }
  Start-ScheduledTask -TaskName $task
  for ($i = 0; $i -lt 60 -and -not (Processes $dir | Where-Object Name -eq 'Runner.Listener.exe'); $i++) { Start-Sleep -Milliseconds 500 }
  if (-not (Processes $dir | Where-Object Name -eq 'Runner.Listener.exe')) { Fail 'the runner did not start: is the user signed in on that machine?' }
}
function Register($dir) {
  if (Test-Path "$dir\.runner") { Invoke-Config $dir @('remove', '--local') }
  $env:ACTIONS_RUNNER_INPUT_TOKEN = $q.token
  try {
    Invoke-Config $dir @('--unattended', '--replace', '--url', "https://github.com/$($q.repo)", '--name', $q.name, '--labels', ($q.labels -join ','), '--work', '_work')
  } finally { $env:ACTIONS_RUNNER_INPUT_TOKEN = $null }
}
function Invoke-Config($dir, $arguments) {
  Push-Location $dir
  # config.cmd writes notes to stderr, which 5.1 turns into errors.
  $before = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $out = & "$dir\config.cmd" @arguments 2>&1 | Out-String; $code = $LASTEXITCODE } finally { $ErrorActionPreference = $before; Pop-Location }
  if ($code -ne 0) { Fail "config.cmd failed ($code): $($out.Trim())" }
}
function Remove-All($dir, $task, $hook) {
  Stop-Runner $dir $task
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  foreach ($p in $dir, $hook) { if (Test-Path $p) { Remove-Item -LiteralPath $p -Recurse -Force } }
}
function Last-Job($dir) {
  $log = Get-ChildItem "$dir\_diag\Worker_*.log" -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc | Select-Object -Last 1
  if ($log) { $log.LastWriteTimeUtc.ToString('yyyy-MM-ddTHH:mm:ssZ') } else { $null }
}

try {
if ($q.do -eq 'status') {
  $found = @(foreach ($folder in @($q.folders)) {
    $dir = "$root\$folder"
    [pscustomobject]@{ folder = $folder; there = (Test-Path "$dir\.runner"); running = (Processes $dir).Count -gt 0; busy = (Busy $dir); lastJob = [string](Last-Job $dir) }
  })
  ConvertTo-Json -Compress -InputObject $found
  exit 0
}

if ($q.folder -notmatch '^[A-Za-z0-9_][A-Za-z0-9._-]*$' -or $q.folder -in 'hooks', 'cache') { Fail 'bad folder name' }
$dir = "$root\$($q.folder)"; $task = "hashstack-runner-$($q.folder)"; $hook = "$root\hooks\$($q.folder).ps1"

switch ($q.do) {
  'install' {
    if (Test-Path $dir) { Fail "$dir is already there" }
    New-Item -ItemType Directory -Force "$root\hooks", "$root\cache" | Out-Null
    $zip = "$root\cache\$($q.sha256).zip"
    if (-not (Test-Path $zip)) {
      & curl.exe -sSfL --retry 3 -o "$zip.part" $q.download
      if ($LASTEXITCODE -ne 0) { Fail 'the runner could not be downloaded' }
      if ((Get-FileHash "$zip.part" -Algorithm SHA256).Hash -ne $q.sha256) { Remove-Item "$zip.part"; Fail "the download doesn't match GitHub's checksum" }
      Get-ChildItem "$root\cache" -Filter *.zip | Remove-Item
      Move-Item "$zip.part" $zip
    }
    New-Item -ItemType Directory $dir | Out-Null
    try {
      & tar.exe -xf $zip -C $dir
      if ($LASTEXITCODE -ne 0) { throw 'the runner could not be unpacked' }
      [IO.File]::WriteAllText($hook, $q.hook)
      [IO.File]::WriteAllText("$dir\.env", "ACTIONS_RUNNER_HOOK_JOB_STARTED=$hook`r`n")
      [IO.File]::WriteAllText("$dir\run-hidden.vbs", "CreateObject(""WScript.Shell"").Run """"""$dir\run.cmd"""""", 0, False`r`n")
      Register $dir
      $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
      Register-ScheduledTask -TaskName $task -Force `
        -Action (New-ScheduledTaskAction -Execute wscript.exe -Argument "`"$dir\run-hidden.vbs`"") `
        -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) `
        -Principal (New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited) `
        -Settings (New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries) | Out-Null
      Start-Runner $dir $task
    } catch { $why = "$_"; Remove-All $dir $task $hook; Fail $why }
  }
  'start' { if (-not (Test-Path "$dir\.runner")) { Fail 'no runner there' }; Start-Runner $dir $task }
  'register' { Stop-Runner $dir $task; [IO.File]::WriteAllText($hook, $q.hook); Register $dir; Start-Runner $dir $task }
  'stop' { Stop-Runner $dir $task }
  'remove' { Remove-All $dir $task $hook }
  default { Fail 'unknown request' }
}
'{"ok":true}'
} catch { [Console]::Error.WriteLine("$_"); exit 1 }
