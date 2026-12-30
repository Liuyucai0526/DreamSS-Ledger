@echo off
title DreamSS记账 - 本地便携服务 (可选)
cd /d "%~dp0"

echo ==============================================================
echo   DreamSS记账
echo   提示：直接双击 index.html 即可离线使用全部功能！
echo   本脚本提供固定 http://localhost:8899 地址，便于固定浏览器书签与目录权限。
echo ==============================================================
echo.

where python >nul 2>nul
if %errorlevel%==0 (
    echo [已检测到 Python] 正在启动 http://localhost:8899 ...
    start "" "http://localhost:8899"
    python -m http.server 8899
    goto :eof
)

echo [使用 Windows 内置 PowerShell 启动轻量静态服务] http://localhost:8899 ...
start "" "http://localhost:8899"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$listener = New-Object System.Net.HttpListener; $listener.Prefixes.Add('http://localhost:8899/'); $listener.Start(); Write-Host '服务已运行于 http://localhost:8899 ，按 Ctrl+C 停止...'; $root = (Get-Location).Path; $mimes = @{'.html'='text/html; charset=utf-8';'.css'='text/css; charset=utf-8';'.js'='application/javascript; charset=utf-8';'.json'='application/json; charset=utf-8';'.webp'='image/webp';'.png'='image/png';'.jpg'='image/jpeg';'.svg'='image/svg+xml'}; while ($listener.IsListening) { $ctx = $listener.GetContext(); $rel = $ctx.Request.Url.LocalPath.TrimStart('/'); if ([string]::IsNullOrEmpty($rel)) { $rel = 'index.html' }; $file = Join-Path $root $rel; if (Test-Path $file -PathType Leaf) { $bytes = [System.IO.File]::ReadAllBytes($file); $ext = [System.IO.Path]::GetExtension($file).ToLower(); $ctx.Response.ContentType = if ($mimes.ContainsKey($ext)) { $mimes[$ext] } else { 'application/octet-stream' }; $ctx.Response.ContentLength64 = $bytes.Length; $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length) } else { $ctx.Response.StatusCode = 404 }; $ctx.Response.OutputStream.Close() }"
