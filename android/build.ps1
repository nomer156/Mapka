#requires -Version 7.2
[CmdletBinding()]
param(
    [string]$Sdk = $env:ANDROID_HOME,
    [switch]$InitializeSigning
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This build script uses Windows DPAPI for the local signing key.' }
if (-not $Sdk) { throw 'Supply -Sdk or set ANDROID_HOME.' }
$tools = Join-Path $Sdk 'build-tools\35.0.0'
$platform = Join-Path $Sdk 'platforms\android-35\android.jar'
$root = Split-Path $PSScriptRoot -Parent
$work = Join-Path $root ('.codex\apk-build-' + [guid]::NewGuid().ToString('N'))
$release = Join-Path $root '.codex\apk-release'
$vault = Join-Path $env:LOCALAPPDATA 'Mapka\signing'
$keystore = Join-Path $vault 'mapka-release.p12'
$secretFile = Join-Path $vault 'password.dpapi'
$aliasName = 'mapka-release'
$manifest = Join-Path $PSScriptRoot 'AndroidManifest.xml'
[xml]$xml = Get-Content -LiteralPath $manifest -Raw
$versionName = $xml.manifest.versionName
if ($versionName -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid versionName' }
$filename = "Mapka-$versionName.apk"
$apk = Join-Path $work $filename
$javaBin = Split-Path (Get-Command javac.exe -CommandType Application).Source
function Invoke-MapkaBuildTool([string]$Executable, [string[]]$Options) {
    & $Executable @Options
    if ($LASTEXITCODE -ne 0) { throw "Tool failed: $Executable ($LASTEXITCODE)" }
}
foreach ($file in @($platform, "$tools\aapt2.exe", "$tools\zipalign.exe", "$tools\lib\d8.jar", "$tools\lib\apksigner.jar")) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing $file" }
}

New-Item -ItemType Directory -Force -Path $work,$release,"$work\classes","$work\res\drawable-nodpi" | Out-Null
Copy-Item -LiteralPath "$root\icon-192.png" -Destination "$work\res\drawable-nodpi\mapka.png"
Copy-Item -LiteralPath "$PSScriptRoot\res\values" -Destination "$work\res" -Recurse
Push-Location -LiteralPath $work
try {
    # Only the AndroidX Browser Binder protocol is needed by this SDK-only build.
    $aar = Join-Path $root '.codex\browser-1.8.0.aar'
    if (!(Test-Path -LiteralPath $aar)) {
        Invoke-WebRequest 'https://dl.google.com/dl/android/maven2/androidx/browser/browser/1.8.0/browser-1.8.0.aar' -OutFile $aar
    }
    if ((Get-FileHash $aar).Hash -ne '2D6167B33BF6A064C37501501543702349E850AC62C732D1EFA4E71063675456') { throw 'AndroidX Browser checksum mismatch' }
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('xf',$aar,'classes.jar')
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('xf','classes.jar','android/support/customtabs')
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('cf','binder.jar','android/support/customtabs')
    Invoke-MapkaBuildTool "$tools\aapt2.exe" @('compile','--dir','res','-o','res.zip')
    Invoke-MapkaBuildTool "$tools\aapt2.exe" @('link','-o','unsigned.apk','-I',$platform,'--manifest',$manifest,'res.zip')
    Invoke-MapkaBuildTool "$javaBin\javac.exe" @('-encoding','UTF-8','--release','8','-classpath',"$platform;binder.jar",'-d','classes',"$PSScriptRoot\src\FieldActivity.java")
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('cf','app.jar','-C','classes','.')
    Invoke-MapkaBuildTool "$javaBin\java.exe" @('-cp',"$tools\lib\d8.jar",'com.android.tools.r8.D8','--release','--min-api','26','--lib',$platform,'--output','.', 'app.jar','binder.jar')
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('uf','unsigned.apk','classes.dex')
    Copy-Item -LiteralPath "$PSScriptRoot\AndroidX-LICENSE" -Destination 'AndroidX-LICENSE'
    Invoke-MapkaBuildTool "$javaBin\jar.exe" @('uf','unsigned.apk','AndroidX-LICENSE')
    Invoke-MapkaBuildTool "$tools\zipalign.exe" @('-p','4','unsigned.apk','aligned.apk')

    # A missing key must not silently change the identity of an existing release.
    if ($InitializeSigning) {
        if ((Test-Path -LiteralPath $keystore) -or (Test-Path -LiteralPath $secretFile)) {
            throw 'Signing materials already exist. Re-run without -InitializeSigning.'
        }
        New-Item -ItemType Directory -Force -Path $vault | Out-Null
        $env:MAPKA_LOCAL_SIGNING = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36))
        ConvertTo-SecureString $env:MAPKA_LOCAL_SIGNING -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $secretFile
        Invoke-MapkaBuildTool "$javaBin\keytool.exe" @('-genkeypair','-storetype','PKCS12','-keystore',$keystore,'-alias',$aliasName,'-storepass:env','MAPKA_LOCAL_SIGNING','-keyalg','RSA','-keysize','3072','-validity','10950','-dname','CN=Mapka Field Release')
    }
    if (-not ((Test-Path -LiteralPath $keystore) -and (Test-Path -LiteralPath $secretFile))) {
        throw 'Restore the original signing key and protected password. Use -InitializeSigning only for a new application.'
    }
    $protected = Get-Content -LiteralPath $secretFile | ConvertTo-SecureString
    $env:MAPKA_LOCAL_SIGNING = [Net.NetworkCredential]::new('', $protected).Password
    $signer = "$tools\lib\apksigner.jar"
    Invoke-MapkaBuildTool "$javaBin\java.exe" @('-jar',$signer,'sign','--ks',$keystore,'--ks-key-alias',$aliasName,'--ks-pass','env:MAPKA_LOCAL_SIGNING','--v4-signing-enabled','false','--out',$apk,'aligned.apk')
    Remove-Item Env:\MAPKA_LOCAL_SIGNING
    Invoke-MapkaBuildTool "$javaBin\java.exe" @('-jar',$signer,'verify','--verbose','--print-certs',$apk)
    Invoke-MapkaBuildTool "$tools\zipalign.exe" @('-c','4',$apk)
    $info = [ordered]@{
        packageName = $xml.manifest.package
        versionName = $versionName
        versionCode = [int]$xml.manifest.versionCode
        sha256 = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    }
    Copy-Item -LiteralPath $apk -Destination $release
    $info | ConvertTo-Json | Set-Content -Encoding utf8 -LiteralPath "$release\version.json"
    Write-Output "Release: $release\$filename"
} finally {
    Remove-Item Env:\MAPKA_LOCAL_SIGNING -ErrorAction SilentlyContinue
    Pop-Location
}
