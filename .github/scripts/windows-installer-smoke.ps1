param([long]$UiWindowHandle = 0)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows' -or $env:RUNNER_ARCH -cne 'X64') {
    throw 'A disposable GitHub-hosted Windows x64 runner is required.'
}

# Windows PowerShell supplies the .NET Framework UI Automation assemblies. Probe from a
# separate bounded process: a WebView accessibility provider can block a synchronous call.
if ($UiWindowHandle -ne 0) {
    $sawDocument = $false
    try {
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $scope = [System.Windows.Automation.TreeScope]::Descendants
        $name = [System.Windows.Automation.AutomationElement]::NameProperty
        $type = [System.Windows.Automation.AutomationElement]::ControlTypeProperty
        $documentCondition = [System.Windows.Automation.PropertyCondition]::new(
            $type, [System.Windows.Automation.ControlType]::Document
        )
        $headingCondition = [System.Windows.Automation.PropertyCondition]::new($name, 'Study with clarity, not chaos.')
        $buttonCondition = [System.Windows.Automation.AndCondition]::new(
            [System.Windows.Automation.PropertyCondition]::new($name, 'Continue with Google'),
            [System.Windows.Automation.PropertyCondition]::new($type, [System.Windows.Automation.ControlType]::Button)
        )
        $workspaceError = [System.Windows.Automation.PropertyCondition]::new(
            $name, 'StudyFlow could not open your workspace'
        )
        $deadline = [Diagnostics.Stopwatch]::StartNew()
        while ($deadline.Elapsed.TotalSeconds -lt 15) {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]::new($UiWindowHandle))
            if ($null -ne $window) {
                if ($null -ne $window.FindFirst($scope, $workspaceError)) { exit 13 }
                $sawDocument = $sawDocument -or ($null -ne $window.FindFirst($scope, $documentCondition))
                if (($null -ne $window.FindFirst($scope, $headingCondition)) -and
                    ($null -ne $window.FindFirst($scope, $buttonCondition))) { exit 0 }
            }
            Start-Sleep -Milliseconds 300
        }
    } catch {
        exit 12
    }
    if ($sawDocument) { exit 13 } # Visible UIA document, but not the expected signed-out screen.
    exit 12 # The runner did not expose a WebView UIA document.
}

function Wait-ForCondition([scriptblock]$Test, [int]$Seconds, [string]$Failure) {
    $time = [Diagnostics.Stopwatch]::StartNew()
    do {
        if (& $Test) { return }
        Start-Sleep -Milliseconds 300
    } while ($time.Elapsed.TotalSeconds -lt $Seconds)
    throw $Failure
}

function Get-InstallerRegistration {
    $subkey = 'SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\StudyFlow'
    foreach ($hive in 'CurrentUser', 'LocalMachine') {
        foreach ($view in 'Registry64', 'Registry32') {
            $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
            try {
                $key = $baseKey.OpenSubKey($subkey, $false)
                if ($null -eq $key) { continue }
                try {
                    [PSCustomObject]@{
                        Hive            = $hive
                        DisplayName     = $key.GetValue('DisplayName')
                        DisplayVersion  = $key.GetValue('DisplayVersion')
                        InstallLocation = $key.GetValue('InstallLocation')
                        MainBinaryName  = $key.GetValue('MainBinaryName')
                        UninstallString = $key.GetValue('UninstallString')
                    }
                } finally {
                    $key.Dispose()
                }
            } finally {
                $baseKey.Dispose()
            }
        }
    }
}

function Get-RegisteredPath([string]$Value) {
    # Ordinary Tauri NSIS registration stores a path, not a command with arguments.
    if ($Value -cnotmatch '^"([A-Za-z]:\\[^"]+)"$') {
        throw 'Unexpected format for a path in the StudyFlow uninstall registration.'
    }
    [IO.Path]::GetFullPath($Matches[1])
}

function Assert-RegularFile([string]$Path) {
    $file = Get-Item -LiteralPath $Path -Force
    if ($file.PSIsContainer -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $file.Length -le 0) {
        throw 'Expected a nonempty regular executable file.'
    }
}

function Invoke-SilentInstaller([string]$Path, [string]$Phase) {
    $child = Start-Process -FilePath $Path -ArgumentList '/S' -PassThru
    try {
        if (-not $child.WaitForExit(90000)) { throw "$Phase timed out." }
        if ($child.ExitCode -ne 0) { throw "$Phase returned exit code $($child.ExitCode)." }
    } finally {
        $child.Dispose()
    }
}

function Test-WorkspaceHeader([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    try {
        $stream = [IO.File]::Open($Path, 'Open', 'Read', [IO.FileShare]::ReadWrite)
        try {
            $header = [byte[]]::new(16)
            return $stream.Read($header, 0, $header.Length) -eq $header.Length -and
                [Text.Encoding]::ASCII.GetString($header) -ceq ('SQLite format 3' + [char]0)
        } finally {
            $stream.Dispose()
        }
    } catch [IO.IOException] {
        return $false
    }
}

function Assert-X64Executable([string]$Path) {
    $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Path))
    try {
        if ($reader.ReadUInt16() -ne 0x5a4d) { throw 'Installed app is not a PE executable.' }
        $null = $reader.BaseStream.Seek(0x3c, 'Begin')
        $peOffset = $reader.ReadInt32()
        if ($peOffset -lt 0x40 -or $peOffset -gt ($reader.BaseStream.Length - 6)) {
            throw 'Installed app has an invalid PE header offset.'
        }
        $null = $reader.BaseStream.Seek($peOffset, 'Begin')
        if ($reader.ReadUInt32() -ne 0x00004550 -or $reader.ReadUInt16() -ne 0x8664) {
            throw 'Installed app is not an x64 PE executable.'
        }
    } finally {
        $reader.Dispose()
    }
}

function Get-UiProbeExitCode([IntPtr]$Handle) {
    $desktopShell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
    if (-not (Test-Path -LiteralPath $desktopShell -PathType Leaf)) { return 12 }
    $arguments = @('-NoProfile', '-NonInteractive', '-File', ('"{0}"' -f $PSCommandPath),
        '-UiWindowHandle', $Handle.ToInt64().ToString([Globalization.CultureInfo]::InvariantCulture))
    try {
        $probe = Start-Process -FilePath $desktopShell -ArgumentList $arguments -NoNewWindow -PassThru
        try {
            if (-not $probe.WaitForExit(25000)) {
                $probe.Kill()
                return 12
            }
            return $probe.ExitCode
        } finally {
            $probe.Dispose()
        }
    } catch {
        return 12
    }
}

$configPath = Join-Path $PSScriptRoot '../../src-tauri/tauri.conf.json'
$config = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
if ($config.productName -cne 'StudyFlow' -or $config.identifier -cne 'io.github.gaganaweerakoon.studyflow' -or
    $config.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$') {
    throw 'Unexpected package identity or version.'
}
$version = $config.version
$bundle = Join-Path $env:CARGO_TARGET_DIR 'x86_64-pc-windows-msvc/release/bundle/nsis'
$installers = @(Get-ChildItem -LiteralPath $bundle -File -Filter '*.exe')
if ($installers.Count -ne 1 -or $installers[0].Name -cne "StudyFlow_$($version)_x64-setup.exe") {
    throw 'Expected exactly one x64 NSIS installer for the version in tauri.conf.json.'
}
$installer = $installers[0].FullName
Assert-RegularFile $installer
if ([Diagnostics.FileVersionInfo]::GetVersionInfo($installer).ProductVersion -cne $version) {
    throw 'Installer version metadata does not match tauri.conf.json.'
}
$summary = [Collections.Generic.List[string]]::new()
$summary.Add("NSIS x64 version: $version")
$summary.Add("Installer SHA-256: $((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash)")
$summary.Add("Installer Authenticode status: $((Get-AuthenticodeSignature -LiteralPath $installer).Status)")

try {
    # Do not seed or redirect known folders; the whole runner profile is disposable.
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $roaming = [Environment]::GetFolderPath('ApplicationData')
    if ([string]::IsNullOrWhiteSpace($local) -or [string]::IsNullOrWhiteSpace($roaming)) {
        throw 'Could not resolve the disposable runner known folders.'
    }
    $expectedDirectory = Join-Path $local 'StudyFlow'
    $appData = Join-Path $local $config.identifier
    $database = Join-Path $appData 'studyflow.sqlite'
    if (@(Get-InstallerRegistration).Count -ne 0 -or
        @(Get-Process -Name 'studyflow' -ErrorAction SilentlyContinue).Count -ne 0 -or
        (Test-Path -LiteralPath $expectedDirectory) -or (Test-Path -LiteralPath $appData) -or
        (Test-Path -LiteralPath (Join-Path $roaming $config.identifier))) {
        throw 'The disposable profile already contains a StudyFlow installation or app data.'
    }
    if (@(Get-ChildItem Env: | Where-Object Name -Match '^(?:CORE)?WEBVIEW2_').Count -ne 0) {
        throw 'The installed app must use the normal WebView2 settings.'
    }
    $webViewClient = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    $webViewVersions = @(
        Get-ItemPropertyValue -LiteralPath "HKLM:\SOFTWARE\WOW6432Node\$webViewClient" -Name pv -ErrorAction SilentlyContinue
        Get-ItemPropertyValue -LiteralPath "HKLM:\SOFTWARE\$webViewClient" -Name pv -ErrorAction SilentlyContinue
        Get-ItemPropertyValue -LiteralPath "HKCU:\SOFTWARE\$webViewClient" -Name pv -ErrorAction SilentlyContinue
    )
    if (@($webViewVersions | Where-Object { $_ -match '^[1-9][0-9]*(?:\.[0-9]+){3}$' }).Count -eq 0) {
        throw 'A registered WebView2 runtime is required before NSIS can install without downloading it.'
    }

    Invoke-SilentInstaller $installer 'NSIS install'
    $entries = @(Get-InstallerRegistration)
    if ($entries.Count -eq 0) { throw 'NSIS did not register an installation.' }
    # HKCU's uninstall key can appear identically in both registry views. Reject conflicts.
    $registered = $entries[0]
    foreach ($entry in $entries) {
        if ($entry.Hive -cne 'CurrentUser' -or $entry.DisplayName -cne 'StudyFlow' -or
            $entry.DisplayVersion -cne $version -or $entry.MainBinaryName -cne $registered.MainBinaryName -or
            $entry.InstallLocation -cne $registered.InstallLocation -or $entry.UninstallString -cne $registered.UninstallString) {
            throw 'Unexpected or conflicting StudyFlow uninstall registration.'
        }
    }
    $installDirectory = Get-RegisteredPath $registered.InstallLocation
    if ($installDirectory -ine $expectedDirectory -or
        ((Get-Item -LiteralPath $installDirectory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'NSIS did not register the ordinary current-user installation directory.'
    }
    if ($registered.MainBinaryName -cnotmatch '^[A-Za-z0-9][A-Za-z0-9_.-]*\.exe$' -or
        $registered.MainBinaryName -ieq 'uninstall.exe') {
        throw 'Unexpected executable name in the StudyFlow uninstall registration.'
    }
    $executable = Join-Path $installDirectory $registered.MainBinaryName
    $uninstaller = Get-RegisteredPath $registered.UninstallString
    if ($uninstaller -ine (Join-Path $installDirectory 'uninstall.exe')) {
        throw 'Unexpected uninstaller path in the StudyFlow registration.'
    }
    Assert-RegularFile $executable
    Assert-RegularFile $uninstaller
    Assert-X64Executable $executable
    if (Test-Path -LiteralPath $database) { throw 'The native database existed before explicit app launch.' }
    $summary.Add('Silent install: passed (fresh registration and installed x64 executable)')
    $summary.Add("Installed executable SHA-256: $((Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash)")
    $summary.Add("Installed executable Authenticode status: $((Get-AuthenticodeSignature -LiteralPath $executable).Status)")

    $app = Start-Process -FilePath $executable -WorkingDirectory $installDirectory -PassThru
    try {
        Wait-ForCondition {
            $app.Refresh()
            if ($app.HasExited) { throw "The installed app exited early (code $($app.ExitCode))." }
            return $app.MainWindowHandle -ne [IntPtr]::Zero -and $app.MainWindowTitle -ceq 'StudyFlow' -and $app.Responding
        } 45 'The installed app did not present a responsive StudyFlow window.'
        if ($app.Path -ine $executable) { throw 'The running process is not the executable registered by NSIS.' }
        Wait-ForCondition { Test-WorkspaceHeader $database } 30 'The installed app did not initialize a new native SQLite workspace.'
        $summary.Add('Launch: passed (responsive StudyFlow window and new native SQLite database)')

        $uiExit = Get-UiProbeExitCode $app.MainWindowHandle
        switch ($uiExit) {
            0  { $summary.Add('Rendered signed-out UI: verified via Windows UI Automation') }
            13 { $summary.Add('Rendered signed-out UI: failed (unexpected accessible document)') }
            default {
                $summary.Add('Rendered signed-out UI: unverified (Windows UI Automation unavailable)')
                Write-Warning 'The native package smoke passed launch, but the rendered signed-out UI is unverified.'
            }
        }
        $app.Refresh()
        if ($app.HasExited -or -not $app.CloseMainWindow() -or -not $app.WaitForExit(30000) -or $app.ExitCode -ne 0) {
            throw 'The installed StudyFlow app did not close normally.'
        }
        $summary.Add('Normal window close: passed')
    } finally {
        $app.Dispose()
    }

    Invoke-SilentInstaller $uninstaller 'NSIS uninstall'
    # NSIS may run a temporary uninstaller child after the registered parent exits.
    Wait-ForCondition {
        return -not (Test-Path -LiteralPath $executable) -and -not (Test-Path -LiteralPath $uninstaller) -and
            @(Get-InstallerRegistration).Count -eq 0
    } 30 'NSIS left the app executable, uninstaller, or uninstall registration behind.'
    $summary.Add('Registered uninstall: passed (app, uninstaller and registration absent; retained user files allowed)')
    if ($uiExit -eq 13) { throw 'UI Automation exposed a document but not the expected signed-out app screen.' }
} finally {
    $summary.Add('Not tested: signed-in workspace, upgrade/restore, live Google/AI, and distributable signed build.')
    $summary | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding utf8
}
