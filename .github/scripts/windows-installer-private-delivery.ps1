param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Validate', 'Pin', 'Seal')]
    [string]$Phase
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$source = $env:STUDYFLOW_DELIVERY_SOURCE
if ($env:GITHUB_REPOSITORY -cne 'gaganaweerakoon/StudyFlow' -or
    $env:GITHUB_REF -cne 'refs/heads/main' -or
    $source -cnotmatch '^[0-9a-f]{40}$' -or $source -cne $env:GITHUB_SHA) {
    throw 'Private delivery requires the exact dispatched StudyFlow main SHA.'
}

$base64 = $env:STUDYFLOW_DELIVERY_RECIPIENT
if (-not $base64 -or $base64.Length -lt 512 -or $base64.Length -gt 4096 -or
    $base64 -cnotmatch '^[A-Za-z0-9+/]+={0,2}$') {
    throw 'Private delivery requires one base64 DER RSA-3072 recipient certificate.'
}

try {
    $der = [Convert]::FromBase64String($base64)
    if ([Convert]::ToBase64String($der) -cne $base64 -or
        [Security.Cryptography.X509Certificates.X509Certificate2]::GetCertContentType($der) -ne
            [Security.Cryptography.X509Certificates.X509ContentType]::Cert) {
        throw 'Not a single canonical DER certificate.'
    }
    $cert = [Security.Cryptography.X509Certificates.X509Certificate2]::new(
        $der, $null, [Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    try {
        $key = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($cert)
        try {
            $now = [DateTime]::UtcNow
            if ($null -eq $key) { throw 'Not an RSA public key.' }
            $publicParameters = $key.ExportParameters($false)
            if ($cert.HasPrivateKey -or [Convert]::ToBase64String($cert.RawData) -cne $base64 -or
                $publicParameters.Modulus.Length -ne 384 -or $publicParameters.Modulus[0] -lt 128 -or
                [Convert]::ToBase64String($publicParameters.Exponent) -cne 'AQAB' -or
                $cert.NotBefore.ToUniversalTime() -gt $now -or
                $cert.NotAfter.ToUniversalTime() -le $now -or
                $cert.NotAfter.ToUniversalTime() -gt $now.AddDays(7)) {
                throw 'Invalid key, certificate bytes or validity period.'
            }
            $usage = $cert.Extensions['2.5.29.15']
            if ($null -ne $usage -and -not ($usage.KeyUsages -band
                [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment)) {
                throw 'Certificate does not permit key encipherment.'
            }
        } finally { if ($null -ne $key) { $key.Dispose() } }
    } finally { $cert.Dispose() }
} catch {
    throw 'Private delivery accepts only a current, short-lived DER public certificate with a 3072-bit RSA encryption key.'
}

$openssl = (Get-Command openssl -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if ((& $openssl version) -cnotmatch '^OpenSSL 3\.' -or $LASTEXITCODE -ne 0) {
    throw 'OpenSSL 3 is required to produce the authenticated CMS delivery envelope.'
}
$fingerprint = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($der))
if ($Phase -eq 'Validate') { return }

$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
if ($config.productName -cne 'StudyFlow' -or $config.identifier -cne 'io.github.gaganaweerakoon.studyflow' -or
    $config.version -cnotmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.+-]+)?$') {
    throw 'Unexpected installer configuration for private delivery.'
}
$name = "StudyFlow_$($config.version)_x64-setup.exe"
$bundle = Join-Path $env:CARGO_TARGET_DIR 'x86_64-pc-windows-msvc/release/bundle/nsis'
$installers = @(Get-ChildItem -LiteralPath $bundle -File -Filter '*.exe')
if ($installers.Count -ne 1 -or $installers[0].Name -cne $name -or
    $installers[0].Length -le 0 -or $installers[0].Length -gt 150MB -or
    ($installers[0].Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Expected exactly one ordinary, bounded StudyFlow x64 setup executable.'
}
$installer = $installers[0].FullName

$directory = Join-Path $env:RUNNER_TEMP 'studyflow-private-delivery'
$receipt = Join-Path $directory 'pin.json'
$installerHash = (Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash
if ($Phase -eq 'Pin') {
    if (Test-Path -LiteralPath $directory) { throw 'Private delivery staging must start empty.' }
    $null = New-Item -Path $directory -ItemType Directory
    @{ source = $source; name = $name; hash = $installerHash; recipient = $fingerprint } |
        ConvertTo-Json -Compress | Set-Content -LiteralPath $receipt -Encoding utf8
    return
}

$pinned = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
if ($pinned.source -cne $source -or $pinned.name -cne $name -or $pinned.recipient -cne $fingerprint -or
    $pinned.hash -cne $installerHash) {
    throw 'The source, recipient or installer bytes changed after the installer was pinned.'
}

$recipient = Join-Path $directory 'recipient.pem'
[IO.File]::WriteAllText($recipient, "-----BEGIN CERTIFICATE-----" + [Environment]::NewLine +
    [Convert]::ToBase64String($der, [Base64FormattingOptions]::InsertLineBreaks) + [Environment]::NewLine +
    "-----END CERTIFICATE-----" + [Environment]::NewLine)
$out = Join-Path $directory 'studyflow-installer.cms'
$pending = Join-Path $directory 'studyflow-pending.cms'
if ((Test-Path -LiteralPath $out) -or (Test-Path -LiteralPath $pending)) {
    throw 'No prior delivery output is allowed.'
}
try {
    $opensslArgs = @('cms', '-encrypt', '-binary', '-aes-256-gcm', '-outform', 'DER',
        '-in', $installer, '-out', $pending, '-recip', $recipient,
        '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256', '-keyopt', 'rsa_mgf1_md:sha256')
    & $openssl @opensslArgs
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $pending -PathType Leaf)) {
        throw 'The tested installer could not be encrypted for the recipient.'
    }
    if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -cne $installerHash -or
        (Get-Item -LiteralPath $pending).Length -le 0) {
        throw 'The tested installer bytes changed during sealing, or the encrypted envelope is empty.'
    }
    Move-Item -LiteralPath $pending -Destination $out
} finally {
    if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force }
}
$cipherHash = (Get-FileHash -LiteralPath $out -Algorithm SHA256).Hash
@(
    "Private delivery source SHA: $source"
    "Exact tested installer filename: $name"
    "Exact tested installer SHA-256: $installerHash"
    "Recipient public certificate SHA-256: $fingerprint"
    "Encrypted CMS SHA-256: $cipherHash"
) | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding utf8
"ciphertext=$out" | Add-Content -LiteralPath $env:GITHUB_OUTPUT -Encoding utf8
