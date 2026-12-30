param(
  [string]$ToolchainRoot = "C:\Users\B211629\.gemini\antigravity\brain\2b963d26-3874-4afe-acbf-b85d4126d73e\scratch\toolchain",
  [string]$SdkRoot = "C:\Users\B211629\.gemini\antigravity\brain\2b963d26-3874-4afe-acbf-b85d4126d73e\scratch\android-sdk",
  [string]$ProjectRoot = "d:\Desktop\FlowLedger"
)

$ErrorActionPreference = "Stop"

$NativeDir = Join-Path $ProjectRoot "android-native"
$SyncedAssetsWww = Join-Path $NativeDir "build\synced_assets\www"

Write-Host "[1/3] Syncing latest DreamSS记账 Web UI & OCR Parser into Android assets..."
if (Test-Path $SyncedAssetsWww) { Remove-Item -Recurse -Force $SyncedAssetsWww }
New-Item -ItemType Directory -Force -Path (Join-Path $SyncedAssetsWww "data") | Out-Null

Copy-Item (Join-Path $ProjectRoot "index.html") -Destination $SyncedAssetsWww -Force
Copy-Item (Join-Path $ProjectRoot "css") -Destination $SyncedAssetsWww -Recurse -Force
Copy-Item (Join-Path $ProjectRoot "js") -Destination $SyncedAssetsWww -Recurse -Force
Set-Content -Path (Join-Path $SyncedAssetsWww "data\portable-data.js") -Value "window.FLOWLEDGER_PORTABLE_VAULT = null;" -Encoding UTF8

# Set local.properties & environment variables for Gradle + JDK 17
$SdkEscaped = $SdkRoot.Replace('\', '\\')
Set-Content -Path (Join-Path $NativeDir "local.properties") -Value "sdk.dir=$SdkEscaped" -Encoding UTF8

$JdkDir = (Get-ChildItem $ToolchainRoot -Directory -Filter "jdk-17*" | Select-Object -First 1).FullName
$GradleBat = Join-Path $ToolchainRoot "gradle-8.7\bin\gradle.bat"

$env:JAVA_HOME = $JdkDir
$env:ANDROID_HOME = $SdkRoot
$env:ANDROID_SDK_ROOT = $SdkRoot
$env:PATH = "$JdkDir\bin;$env:PATH"

Write-Host "[2/3] Running Gradle assembleRelease (Bundling ML Kit Offline Chinese V2 OCR)..."
Push-Location $NativeDir
try {
  & $GradleBat assembleRelease --offline --no-daemon --console=plain
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Offline cache miss, falling back to online assembleRelease..."
    & $GradleBat assembleRelease --no-daemon --console=plain
  }
  if ($LASTEXITCODE -ne 0) { throw "Gradle assembleRelease failed with exit code $LASTEXITCODE" }
} finally {
  Pop-Location
}

$BuiltApk = Join-Path $NativeDir "app\build\outputs\apk\release\app-release.apk"
if (!(Test-Path $BuiltApk)) {
  throw "Release APK not found at $BuiltApk"
}

$FinalApk = Join-Path $ProjectRoot "DreamSS记账_v1.3.apk"
Copy-Item $BuiltApk -Destination $FinalApk -Force
Remove-Item (Join-Path $ProjectRoot "Canion记账_*.apk") -Force -ErrorAction SilentlyContinue

Write-Host "[3/3] Verifying APK Signature..."
$SignerJar = Join-Path $SdkRoot "build-tools\34.0.0\lib\apksigner.jar"
& "$JdkDir\bin\java.exe" -jar $SignerJar verify --verbose $FinalApk
if ($LASTEXITCODE -ne 0) { throw "APK signature verification failed" }

$apkItem = Get-Item $FinalApk
Write-Host "=========================================="
Write-Host "SUCCESS! Built Offline-OCR Signed APK: $FinalApk"
Write-Host ("APK Size: {0:N2} MB" -f ($apkItem.Length / 1MB))
