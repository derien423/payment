param(
    [string]$UrlFilter = "devtools",
    [int]$Port = 9222,
    [int]$Count = 1
)

$ErrorActionPreference = "Stop"

$targets = Invoke-RestMethod "http://localhost:$Port/json"
$target = $targets | Where-Object { $_.type -eq "page" -and $_.url -like "*$UrlFilter*" } | Select-Object -First 1
if (-not $target) { throw "No target found matching $UrlFilter" }

$ws = New-Object System.Net.WebSockets.ClientWebSocket
[void]$ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()

function Send-Cdp {
    param($Method, $Params)
    $msg = @{ id = $script:id; method = $Method; params = $Params } | ConvertTo-Json -Compress -Depth 20
    $script:id++
    $bytes = [Text.Encoding]::UTF8.GetBytes($msg)
    [void]$ws.SendAsync([ArraySegment[byte]]::new($bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
    $sb = New-Object System.Text.StringBuilder
    while ($true) {
        $buffer = New-Object byte[] 262144
        $segment = [ArraySegment[byte]]::new($buffer)
        $res = $ws.ReceiveAsync($segment, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        [void]$sb.Append([Text.Encoding]::UTF8.GetString($buffer, 0, $res.Count))
        $text = $sb.ToString()
        if ($text -match '"id":\s*' + $script:id) { break }
        if ($res.EndOfMessage) { break }
    }
    try { return $text | ConvertFrom-Json } catch { return $null }
}

$script:id = 1

# 让 DevTools 前端获得焦点（docked 时键盘事件需落在 DevTools 面板）
Send-Cdp "Page.bringToFront" @{} | Out-Null
Send-Cdp "Runtime.evaluate" @{ expression = "window.focus(); document.body.focus(); 'ok'" } | Out-Null
Start-Sleep -Milliseconds 400

for ($i = 0; $i -lt $Count; $i++) {
    Send-Cdp "Input.dispatchKeyEvent" @{ type = "keyDown"; modifiers = 10; windowsVirtualKeyCode = 77; nativeVirtualKeyCode = 77; key = "M"; code = "KeyM" } | Out-Null
    Send-Cdp "Input.dispatchKeyEvent" @{ type = "keyUp"; modifiers = 10; windowsVirtualKeyCode = 77; nativeVirtualKeyCode = 77; key = "M"; code = "KeyM" } | Out-Null
    Start-Sleep -Milliseconds 400
}

"sent Ctrl+Shift+M to $($target.url)"
$ws.Dispose()
