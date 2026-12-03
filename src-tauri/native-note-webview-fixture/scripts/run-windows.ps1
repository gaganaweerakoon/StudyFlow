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
if (Test-Path Env:STUDYFLOW_NATIVE_FIXTURE_PREFLIGHT) { throw 'Unexpected earlier fixture preflight marker.' }
$binary = (Resolve-Path -LiteralPath $Executable).Path
$session = [Guid]::NewGuid().ToString('D')
$profile = Join-Path ([System.IO.Path]::GetTempPath()) "studyflow-native-note-fixture-$session"
if (Test-Path -LiteralPath $profile) { throw 'Disposable profile already exists.' }

function Invoke-Phase([string]$Phase, [int]$ExpectedExit) {
    Assert-SterileWebView2
    $env:STUDYFLOW_NATIVE_FIXTURE_PREFLIGHT = $session
    $process = Start-Process -FilePath $binary -ArgumentList @($session, $Phase) -NoNewWindow -PassThru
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
    Write-Host "Synthetic native note WebView phase $Phase exited $ExpectedExit"
}

try {
    Invoke-Phase -Phase 'interrupt' -ExpectedExit 48
    if (Test-Path -LiteralPath (Join-Path $profile 'resume.passed')) { throw 'Unexpected resume marker before restart.' }
    Invoke-Phase -Phase 'resume' -ExpectedExit 0
    if ((Get-Content -LiteralPath (Join-Path $profile 'resume.passed') -Raw).Trim() -ne 'verified') {
        throw 'Missing verified merge marker.'
    }
    Invoke-Phase -Phase 'reopen' -ExpectedExit 0
    if ((Get-Content -LiteralPath (Join-Path $profile 'reopen.passed') -Raw).Trim() -ne 'verified') {
        throw 'Missing exact reopen and ordinary write marker.'
    }
    if (Test-Path -LiteralPath (Join-Path $profile 'wire-reopen.passed')) { throw 'Unexpected final marker before fourth process.' }
    Invoke-Phase -Phase 'wire-reopen' -ExpectedExit 0
    if ((Get-Content -LiteralPath (Join-Path $profile 'wire-reopen.passed') -Raw).Trim() -ne 'verified') {
        throw 'Missing fourth-process proof of exact note and unrelated edit.'
    }
} finally {
    Remove-Item Env:STUDYFLOW_NATIVE_FIXTURE_PREFLIGHT -ErrorAction SilentlyContinue
    $marker = Join-Path $profile 'fixture-session.txt'
    if ((Test-Path -LiteralPath $marker -PathType Leaf) -and
        (Get-Content -LiteralPath $marker -Raw) -ceq $session) {
        # Clean up only the unique synthetic directory. WebView2 can briefly
        # hold its cache files after the app exits; runner temp is ephemeral.
        Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue
    }
}
