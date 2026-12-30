$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Disposable Windows runner required' }
New-Item -ItemType Directory -Force out/paired | Out-Null
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--force-renderer-accessibility'

$desktop = Start-Process -FilePath "$PWD/pc/studyflow.exe" -PassThru
Start-Sleep 15
if ($desktop.HasExited) { throw "StudyFlow exited with code $($desktop.ExitCode)" }
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
$bounds=[Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap=New-Object Drawing.Bitmap $bounds.Width,$bounds.Height
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($bounds.Location,[Drawing.Point]::Empty,$bounds.Size)
$bitmap.Save("$PWD/out/paired/start.png",[Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bitmap.Dispose()
$env:DESKTOP_PID=$desktop.Id
python tests/mobile/windows-ui.py setup
$panel = $LASTEXITCODE
if ($panel -ne 0) { throw 'Desktop setup failed' }
$sdk=$env:ANDROID_HOME
if (!$sdk) { $sdk=$env:ANDROID_SDK_ROOT }
$env:PATH="$sdk/platform-tools;$sdk/emulator;$sdk/cmdline-tools/latest/bin;$env:PATH"
$img='system-images;android-35;google_apis;x86_64'
sdkmanager.bat --install emulator platform-tools $img
if ($LASTEXITCODE -ne 0) { throw 'Cannot install Android image' }
'no' | avdmanager.bat create avd -n LAN -k $img -d pixel_4 --force
if ($LASTEXITCODE -ne 0) { throw 'Cannot create AVD' }
$accel='auto'
& "$sdk/emulator/emulator.exe" -accel-check
if ($env:REQUIRE_ACCELERATION -eq '1') {
  if ($LASTEXITCODE -ne 0) { throw 'Hardware acceleration unavailable before Android boot' }
  $accel='on'
} elseif ($LASTEXITCODE -ne 0) { $accel='off' }
$emu = Start-Process "$sdk/emulator/emulator.exe" -ArgumentList @('-avd','LAN','-no-window','-no-audio','-no-snapshot','-no-boot-anim','-gpu','swiftshader_indirect','-memory','2048','-cores','2','-accel',$accel) -PassThru -RedirectStandardOutput "$PWD/out/emulator.log" -RedirectStandardError "$PWD/out/emulator.err"
for ($i=0;$i -lt 100;$i++){
  Start-Sleep 10
  if ($emu.HasExited) { Get-Content out/emulator.log,out/emulator.err | Select-Object -Last 25; throw 'Emulator exited' }
  $boot = adb shell getprop sys.boot_completed 2>$null
  if ($boot -eq '1') { break }
  if ($i % 6 -eq 0) { Write-Host "Waiting for guest Android boot ($i)" }
}
if ($boot -ne '1') {
  Write-Host "Android boot timed out (acceleration: $accel)"
  adb shell getprop init.svc.bootanim
  adb shell getprop init.svc.zygote
  adb shell getprop init.svc.surfaceflinger
  throw 'Android did not boot in the Windows VM'
}
$env:STUDYFLOW_QA_EMULATOR_PID=[string]$emu.Id
$env:STUDYFLOW_QA_INITIAL_PHONE_PID=''
$nativePassed=$false
try {
  adb shell input keyevent 82
  # Boot completion can precede package service readiness in the Windows VM.
  $packageReady = $false
  for ($attempt = 0; $attempt -lt 15; $attempt++) {
    if ($emu.HasExited) { throw 'Emulator exited before package installation' }
    $service = adb shell pm path android 2>$null
    if ($LASTEXITCODE -eq 0 -and ($service -match '^package:')) {
      $packageReady = $true
      break
    }
    Start-Sleep -Seconds 2
  }
  if (-not $packageReady) { throw 'Android package service unavailable' }
  adb install --no-streaming phone/StudyFlow-Mobile-debug.apk
  if ($LASTEXITCODE -ne 0) { throw 'Phone install failed' }
  adb shell am start -W -n io.github.gaganaweerakoon.studyflow.mobilepreview4/io.github.gaganaweerakoon.studyflow.MainActivity
  if ($LASTEXITCODE -ne 0) { throw 'Android activity did not launch' }
  Start-Sleep 12
  $phonePid=((adb shell pidof io.github.gaganaweerakoon.studyflow.mobilepreview4) -join ' ').Trim()
  if ($LASTEXITCODE -ne 0 -or $phonePid -notmatch '^\d+$') { throw 'Android app process unavailable' }
  $env:STUDYFLOW_QA_INITIAL_PHONE_PID=$phonePid
  adb forward tcp:9223 "localabstract:webview_devtools_remote_$phonePid"
  if ($LASTEXITCODE -ne 0) { throw 'Android WebView forwarding failed' }
  node tests/mobile/paired.mjs pair
  if ($LASTEXITCODE -ne 0) { throw 'Native pair check failed' }
  $nativePassed=$true
} finally {
  if (!$nativePassed) {
    try { node tests/mobile/native-failure.mjs }
    catch { Write-Host 'Native Android failure diagnostics unavailable' }
  }
}
