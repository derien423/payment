param(
    [Parameter(Mandatory=$true)][string]$Method,
    [string]$Params = '{}',
    [string]$Expression,
    [string]$UrlFilter = "qwgry.com",
    [int]$Port = 9222
)

$ErrorActionPreference = "Stop"

$targets = (Invoke-WebRequest "http://127.0.0.1:$Port/json" -UseBasicParsing).Content | ConvertFrom-Json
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
    $deadline = (Get-Date).AddSeconds(15)
    while ($true) {
        if ((Get-Date) -gt $deadline) { break }
        $buffer = New-Object byte[] 262144
        $segment = [ArraySegment[byte]]::new($buffer)
        try {
            $res = $ws.ReceiveAsync($segment, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        } catch { break }
        [void]$sb.Append([Text.Encoding]::UTF8.GetString($buffer, 0, $res.Count))
        $text = $sb.ToString()
        if ($text -match '"id":\s*' + $script:id) { break }
        if ($res.EndOfMessage) { break }
    }
    try { return $text | ConvertFrom-Json } catch { return $null }
}

$script:id = 1

if ($Expression) {
    $resp = Send-Cdp "Runtime.evaluate" @{ expression = $Expression; returnByValue = $true }
    if ($resp.result.exceptionDetails) {
        "EXCEPTION: " + ($resp.result.exceptionDetails.exception.value)
    } else {
        $v = $resp.result.result.value
        if ($v -is [string]) { $v } elseif ($v) { $v | ConvertTo-Json -Depth 10 } else { "null" }
    }
}

if ($Method) {
    $objParams = $Params | ConvertFrom-Json
    if (-not $objParams) { $objParams = [PSCustomObject]@{} }
    $resp = Send-Cdp $Method $objParams
    if ($resp.error) { "ERROR: " + ($resp.error | ConvertTo-Json -Compress) }
    elseif ($resp.result) { $resp.result | ConvertTo-Json -Compress -Depth 10 }
    else { "OK" }
}

$ws.Dispose()
