param(
    [Parameter(Mandatory = $true)][string]$Executable,
    [ValidateRange(30, 300)][int]$TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'

function Assert-SterileWebView2 {
    if (-not [OperatingSystem]::IsWindows() -or $env:GITHUB_ACTIONS -cne 'true' -or
        $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows') {
        throw 'Run only on a fresh GitHub-hosted Windows runner. Personal and self-hosted machines are not supported.'
    }
    $override = Get-ChildItem Env: | Where-Object { $_.Name -match '^(WEBVIEW2_|COREWEBVIEW2_)' } |
        Select-Object -First 1
    if ($null -ne $override) { throw "Unexpected WebView2 environment override: $($override.Name)" }

    # The native loader also reads WebView2 policy. Refuse the entire policy
    # root if it contains anything, including per-app or wildcard entries.
    # Missing keys are fine; an inaccessible or unreadable hive is fatal.
    $location = 'SOFTWARE\Policies\Microsoft\Edge\WebView2'
    $views = @([Microsoft.Win32.RegistryView]::Registry32)
    if ([Environment]::Is64BitOperatingSystem) { $views += [Microsoft.Win32.RegistryView]::Registry64 }
    foreach ($hive in @([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryHive]::CurrentUser)) {
        foreach ($view in $views) {
            $registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
            try {
                $policy = $registry.OpenSubKey($location, $false)
                if ($null -ne $policy) {
                    try {
                        if ($policy.ValueCount -gt 0 -or $policy.SubKeyCount -gt 0) {
                            throw "Unexpected WebView2 policy configuration in $hive / $view."
                        }
                    } finally { $policy.Dispose() }
                }
            } finally { $registry.Dispose() }
        }
    }
}

Assert-SterileWebView2
if (Test-Path Env:STUDYFLOW_MOUNTED_NOTES_PREFLIGHT) { throw 'Unexpected earlier fixture preflight marker.' }
$binary = (Resolve-Path -LiteralPath $Executable).Path
function Invoke-Phase([string]$Phase, [int]$ExpectedExit, [string]$Session) {
    Assert-SterileWebView2
    $env:STUDYFLOW_MOUNTED_NOTES_PREFLIGHT = $Session
    $process = Start-Process -FilePath $binary -ArgumentList @($Session, $Phase) -NoNewWindow -PassThru
    try {
        if (-not $process.WaitForExit($TimeoutSeconds * 1000)) {
            throw "Fixture $Phase exceeded $TimeoutSeconds seconds."
        }
        if ($process.ExitCode -ne $ExpectedExit) {
            throw "Fixture $Phase exited $($process.ExitCode); wanted $ExpectedExit."
        }
    } finally {
        if (-not $process.HasExited) { $process.Kill(); $process.WaitForExit() }
        $process.Dispose()
    }
    Write-Host "Synthetic mounted Notes Windows phase $Phase exited $ExpectedExit"
}

function Invoke-MountedScenario([bool]$Cold) {
    $session = [Guid]::NewGuid().ToString('D')
    $profile = Join-Path ([System.IO.Path]::GetTempPath()) "studyflow-mounted-note-fixture-$session"
    if (Test-Path -LiteralPath $profile) { throw 'Disposable profile already exists.' }
    try {
        if ($Cold) {
            Invoke-Phase -Phase 'interrupt' -ExpectedExit 48 -Session $session
            foreach ($marker in @('run.passed','recover.passed','reopen.passed','close-receipt.json')) {
                if (Test-Path -LiteralPath (Join-Path $profile $marker)) {
                    throw 'Interrupted process emitted a false success marker.'
                }
            }
            Invoke-Phase -Phase 'recover' -ExpectedExit 0 -Session $session
            $first = 'recover.passed'
        } else {
            Invoke-Phase -Phase 'run' -ExpectedExit 0 -Session $session
            $first = 'run.passed'
        }
        if ((Get-Content -LiteralPath (Join-Path $profile $first) -Raw).Trim() -cne 'verified') {
            throw 'Missing verified native close/ordinary flush marker.'
        }
        if (Test-Path -LiteralPath (Join-Path $profile 'reopen.passed')) {
            throw 'Unexpected reopen marker before the independent process.'
        }
        Invoke-Phase -Phase 'reopen' -ExpectedExit 0 -Session $session
        if ((Get-Content -LiteralPath (Join-Path $profile 'reopen.passed') -Raw).Trim() -cne 'verified') {
            throw 'Missing independent mounted Notes reopen proof.'
        }
    } finally {
        Remove-Item Env:STUDYFLOW_MOUNTED_NOTES_PREFLIGHT -ErrorAction SilentlyContinue
        $profileInfo = Get-Item -LiteralPath $profile -ErrorAction SilentlyContinue
        $marker = Join-Path $profile 'fixture-session.txt'
        $markerInfo = Get-Item -LiteralPath $marker -ErrorAction SilentlyContinue
        if ($null -ne $profileInfo -and $profileInfo.PSIsContainer -and
            -not ($profileInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -and
            $null -ne $markerInfo -and -not $markerInfo.PSIsContainer -and
            -not ($markerInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -and
            (Get-Content -LiteralPath $marker -Raw) -ceq $session) {
            Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Invoke-MountedScenario -Cold $false
Invoke-MountedScenario -Cold $true
