# A tiny stand-in for an AI provider, listening on 127.0.0.1 only. It lets the tests exercise the
# real network path (streaming, key injection, retries, errors) without any internet access or account.
# It speaks just enough of the OpenAI-compatible and Ollama protocols. The model name picks the behaviour.
param([int]$Port = 9334)
$ErrorActionPreference = 'Stop'
$ExpectedKey = 'Bearer test-key-123'
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
$seen = @{}
$asked = New-Object System.Collections.ArrayList      # what the job sources were asked, for the Radar suite

function Send-Raw($stream, [string]$text) {
  $b = [Text.Encoding]::UTF8.GetBytes($text)
  $stream.Write($b, 0, $b.Length)
  $stream.Flush()
}
function Send-Json($stream, [int]$status, [string]$body, [string]$extra = '') {
  $n = [Text.Encoding]::UTF8.GetByteCount($body)
  Send-Raw $stream "HTTP/1.1 $status X`r`nContent-Type: application/json`r`nContent-Length: $n`r`n${extra}Connection: close`r`n`r`n$body"
}
function Escape-Json([string]$s) { ($s -replace '\\', '\\\\') -replace '"', '\"' }

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 5000
    $buf = New-Object byte[] 65536
    $data = New-Object System.IO.MemoryStream
    $headerEnd = -1
    $text = ''
    while ($headerEnd -lt 0) {
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      $data.Write($buf, 0, $n)
      $text = [Text.Encoding]::ASCII.GetString($data.ToArray())
      $headerEnd = $text.IndexOf("`r`n`r`n")
    }
    if ($headerEnd -lt 0) { continue }
    $lines = $text.Substring(0, $headerEnd) -split "`r`n"
    $parts = $lines[0] -split ' '
    $method = $parts[0]
    $path = $parts[1]
    $headers = @{}
    foreach ($l in $lines | Select-Object -Skip 1) {
      $i = $l.IndexOf(':')
      if ($i -gt 0) { $headers[$l.Substring(0, $i).Trim().ToLower()] = $l.Substring($i + 1).Trim() }
    }
    $len = 0
    if ($headers.ContainsKey('content-length')) { $len = [int]$headers['content-length'] }
    $bodyStart = $headerEnd + 4
    while ($data.Length - $bodyStart -lt $len) {
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      $data.Write($buf, 0, $n)
    }
    $all = $data.ToArray()
    $body = ''
    if ($len -gt 0) { $body = [Text.Encoding]::UTF8.GetString($all, $bodyStart, [Math]::Min($len, $all.Length - $bodyStart)) }
    $auth = ''
    if ($headers.ContainsKey('authorization')) { $auth = $headers['authorization'] }
    $model = ''
    if ($body -match '"model"\s*:\s*"([^"]+)"') { $model = $Matches[1] }

    # ---- another address, and what arrives there
    if ($path.StartsWith('/redirect/')) { Send-Json $stream 302 '' ('Location: ' + [Uri]::UnescapeDataString($path.Substring(10)) + "`r`n"); continue }
    if ($path -eq '/echo') { Send-Json $stream 200 (ConvertTo-Json @{ headers = $headers } -Compress); continue }

    if ($path -eq '/shutdown') { Send-Json $stream 200 '{"bye":true}'; break }

    # ---- GitHub "latest release", for the new-version check
    if ($path -match '^/repos/(\w+)/releases/latest$') {
      $kind = $Matches[1]
      $page = 'https://github.com/MaloneFreak/JobMech/releases/tag/v9.9.9'
      if ($kind -eq 'newer') { Send-Json $stream 200 ('{"tag_name":"v9.9.9","html_url":"' + $page + '","draft":false,"prerelease":false}'); continue }
      if ($kind -eq 'older') { Send-Json $stream 200 '{"tag_name":"v1.0.0","html_url":"https://github.com/MaloneFreak/JobMech/releases/tag/v1.0.0","draft":false,"prerelease":false}'; continue }
      if ($kind -eq 'evil') { Send-Json $stream 200 '{"tag_name":"v9.9.9","html_url":"https://evil.example/download","draft":false,"prerelease":false}'; continue }
      if ($kind -eq 'pre') { Send-Json $stream 200 ('{"tag_name":"v99.0.0","html_url":"' + $page + '","draft":false,"prerelease":true}'); continue }
      Send-Json $stream 404 '{"message":"Not Found"}'
      continue
    }

    # ---- job boards, for the Radar: answers come from tests\fixtures\radar. {{ago:3}} in a file is the time three days ago, {{in:3}} in three days.
    # /radar/day2/... serves the same files with those in the day2 folder in front; a file that says GONE is a 404.
    if ($path -eq '/radar/log') { Send-Json $stream 200 (ConvertTo-Json @($asked) -Compress); $asked.Clear(); continue }
    if ($path -match '^/radar/(day1|day2)/([^?]+)\??(.*)$') {
      $day = $Matches[1]; $rest = [Uri]::UnescapeDataString($Matches[2]); $q = $Matches[3]
      $extra = ''
      if ($headers.ContainsKey('x-rapidapi-key')) { $extra = ' key=' + $headers['x-rapidapi-key'] }
      [void]$asked.Add($path + $extra)
      # Gupy's server for candidates: JSON-RPC in, one event out. Everything it knows is in one list.
      if ($rest -eq 'gupy') { $asked[$asked.Count - 1] = "$path $body"; $rpc = ($body | ConvertFrom-Json).params; $rest = $(if ($rpc.name -eq 'get_job_by_id') { "gupy-job-$($rpc.arguments.id)" } elseif ($rpc.arguments.offset -gt 0) { 'gupy-empty' } else { 'gupy-list' }) }
      if ($rest -match '^down/') { Send-Json $stream 503 '{}'; continue }
      if ($rest -match 'jobdetails/(.+)$') { $rest = 'ba/job-' + [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Matches[1])) }
      elseif ($rest -match '^ba/' -and $q -match 'size=1(&|$)') { $rest = $(if ($q -match 'wo=2') { 'ba/place-known' } else { 'ba/place-unknown' }) }
      elseif ($rest -match '^ba/') { $rest = 'ba/list' }
      $name = ($rest -replace '[^\w-]+', '-').Trim('-')
      $file = @("$PSScriptRoot\fixtures\radar\$day\$name.txt", "$PSScriptRoot\fixtures\radar\$name.txt") | Where-Object { Test-Path $_ } | Select-Object -First 1
      if (-not $file -and $rest -notmatch '^gupy') { Send-Json $stream 404 '{}'; continue }
      $answer = $(if ($file) { [IO.File]::ReadAllText($file, [Text.Encoding]::UTF8) } elseif ($rest -match '^gupy-job') { '{"error":"Resource not found"}' } else { '{"data":{"data":[]}}' })
      if ($answer.StartsWith('GONE')) { Send-Json $stream 404 '{}'; continue }
      $answer = [regex]::Replace($answer, '\{\{(ago|unix|in):(\d+)\}\}', {
        param($m)
        $t = [DateTime]::UtcNow.AddDays($(if ($m.Groups[1].Value -eq 'in') { 1 } else { -1 }) * [int]$m.Groups[2].Value).AddMinutes(-5)
        if ($m.Groups[1].Value -eq 'unix') { [string][long]($t - [DateTime]'1970-01-01').TotalSeconds } else { $t.ToString('yyyy-MM-ddTHH:mm:ssZ') }
      })
      if ($rest -match '^gupy') { $answer = "event: message`ndata: " + (ConvertTo-Json @{ jsonrpc = '2.0'; id = 1; result = @{ content = @(@{ type = 'text'; text = $answer }) } } -Depth 6 -Compress) + "`n`n" }
      Send-Json $stream 200 $answer
      continue
    }

    # ---- Ollama
    if ($path -eq '/api/version') { Send-Json $stream 200 '{"version":"0.0.0-fake"}'; continue }
    if ($path -eq '/api/tags') { Send-Json $stream 200 '{"models":[{"name":"fake-local:latest","size":1234567890,"details":{"parameter_size":"1B"}}]}'; continue }
    if ($path -eq '/api/chat') {
      Send-Raw $stream "HTTP/1.1 200 OK`r`nContent-Type: application/x-ndjson`r`nConnection: close`r`n`r`n"
      foreach ($piece in '{\"engine\":', '\"ollama\",', '\"ok\":true}') {
        Send-Raw $stream ('{"model":"fake-local","message":{"role":"assistant","content":"' + $piece + '"},"done":false}' + "`n")
        Start-Sleep -Milliseconds 30
      }
      Send-Raw $stream ('{"model":"fake-local","message":{"role":"assistant","content":""},"done":true}' + "`n")
      continue
    }

    # ---- OpenAI-compatible
    if ($path -eq '/v1/models') {
      if ($auth -ne $ExpectedKey) { Send-Json $stream 401 '{"error":{"message":"Missing or wrong key"}}'; continue }
      Send-Json $stream 200 '{"data":[{"id":"fake-small"},{"id":"fake-large"},{"id":"text-embedding-fake"}]}'
      continue
    }
    if ($path -eq '/v1/chat/completions' -and $method -eq 'POST') {
      if (-not $seen.ContainsKey($model)) { $seen[$model] = 0 }
      $seen[$model]++
      $answer = '{"ok":true,"model":"' + $model + '","auth":"' + (Escape-Json $auth) + '","call":' + $seen[$model] + '}'
      if ($model -eq 'fake-drop' -and $seen[$model] -eq 1) { continue }      # hangs up without a word
      if ($model -eq 'fake-401') { Send-Json $stream 401 '{"error":{"message":"Invalid key"}}'; continue }
      if ($model -eq 'fake-404') { Send-Json $stream 404 '{"error":{"message":"No such model"}}'; continue }
      if ($model -eq 'fake-413') { Send-Json $stream 413 '{"error":{"message":"Request too large for model fake-413 on tokens per minute (TPM): Limit 8000, Requested 9400."}}'; continue }
      if ($model -eq 'fake-429' -and $seen[$model] -eq 1) { Send-Json $stream 429 '{"error":{"message":"Slow down"}}' "Retry-After: 1`r`n"; continue }
      if ($model -eq 'fake-400' -and $body -match '"response_format"|"temperature"') { Send-Json $stream 400 '{"error":{"message":"Unsupported parameter"}}'; continue }
      if ($model -eq 'fake-nostream') {
        Send-Json $stream 200 ('{"choices":[{"message":{"role":"assistant","content":"' + (Escape-Json $answer) + '"},"finish_reason":"stop"}]}')
        continue
      }
      $rateHdr = ''
      if ($model -eq 'fake-groq-headers') { $rateHdr = "x-ratelimit-limit-tokens: 6000`r`nx-ratelimit-remaining-tokens: 5400`r`nx-ratelimit-reset-tokens: 500ms`r`n" }
      Send-Raw $stream "HTTP/1.1 200 OK`r`nContent-Type: text/event-stream`r`nCache-Control: no-cache`r`n${rateHdr}Connection: close`r`n`r`n"
      if ($model -eq 'fake-slow') {
        for ($i = 0; $i -lt 100; $i++) {
          Send-Raw $stream ('data: {"choices":[{"delta":{"content":"tick "}}]}' + "`n`n")
          Start-Sleep -Milliseconds 100
        }
      } elseif ($model -eq 'fake-think') {
        Send-Raw $stream ('data: {"choices":[{"delta":{"reasoning":"hmm"}}]}' + "`n`n")
        Send-Raw $stream ('data: {"choices":[{"delta":{"content":"<think>private notes</think>' + (Escape-Json $answer) + '"}}]}' + "`n`n")
      } else {
        $chunk = 12
        for ($i = 0; $i -lt $answer.Length; $i += $chunk) {
          $piece = $answer.Substring($i, [Math]::Min($chunk, $answer.Length - $i))
          Send-Raw $stream ('data: {"choices":[{"delta":{"content":"' + (Escape-Json $piece) + '"}}]}' + "`n`n")
          Start-Sleep -Milliseconds 25
        }
      }
      Send-Raw $stream ('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}' + "`n`n" + 'data: [DONE]' + "`n`n")
      continue
    }
    Send-Json $stream 404 '{"error":{"message":"Not found"}}'
  }
  catch { }
  finally { try { $client.Close() } catch { } }
}
$listener.Stop()
