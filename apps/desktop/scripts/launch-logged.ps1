<#
.SYNOPSIS
  Starts the installed Corbits Builder from PowerShell with everything it prints captured.

.DESCRIPTION
  A GUI app has no console, so its output is lost unless something redirects it. This starts it with
  its output in a new folder, turns on BUILDER_DEBUG (each agent command, as written and as sent to
  the shell, in commands.jsonl), waits for the app to close, and removes the one-time local_token
  from the captured files. The app also keeps its own logs (desktop.log, chromium.log) in
  %APPDATA%\@corbits-builder\desktop\logs; the folder is printed so they can be collected together.

  Output lands in %LOCALAPPDATA%\corbits\builder-logs\<time>\ unless -Out says otherwise.

.EXAMPLE
  .\launch-logged.ps1
  .\launch-logged.ps1 -Exe 'C:\path\to\win-unpacked\Corbits Builder.exe' -Env @{ BUILDER_WINDOWS_SHELL = 'powershell' }
#>
param(
  [string]$Exe = (Join-Path $env:LOCALAPPDATA 'Programs\corbits-builderdesktop\Corbits Builder.exe'),
  [string]$Out = (Join-Path $env:LOCALAPPDATA ("corbits\builder-logs\" + (Get-Date -Format 'yyyyMMdd-HHmmss'))),
  # Extra environment for this run, such as BUILDER_WINDOWS_SHELL.
  [hashtable]$Env = @{}
)

if (-not (Test-Path -LiteralPath $Exe)) { throw "No app at $Exe. Pass -Exe with its path." }
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$appLogs = Join-Path $env:APPDATA '@corbits-builder\desktop\logs'
$stdout = Join-Path $Out 'stdout.log'
$stderr = Join-Path $Out 'stderr.log'

$env:BUILDER_DEBUG = '1'
foreach ($name in $Env.Keys) { Set-Item -Path "Env:$name" -Value $Env[$name] }

Write-Host "Starting $Exe"
Write-Host "Captured output: $Out"
Write-Host "The app's own logs: $appLogs"
$process = Start-Process -FilePath $Exe -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
try { $process.WaitForExit() }
finally {
  # The ready line carries a one-time token that opens the app; a log should not.
  foreach ($file in @($stdout, $stderr)) {
    if (Test-Path -LiteralPath $file) {
      $text = Get-Content -LiteralPath $file -Raw
      if ($text) { Set-Content -LiteralPath $file -Value ($text -replace 'local_token=[^\s&"'']+', 'local_token=[redacted]') -NoNewline }
    }
  }
}
Write-Host "Closed (exit $($process.ExitCode)). Files in $Out"
