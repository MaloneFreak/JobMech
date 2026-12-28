# Runs every test suite against the real program.
#
#   powershell -ExecutionPolicy Bypass -File tests\run.ps1
#
# What happens:
#   1. JobMech is built from src\ into a temporary folder (the same layout as a release).
#   2. It is started on an empty, throw-away data folder with the debugging port open, and the suites
#      in tests\suites drive the real window: first run, a whole application, the studio, PDF and Word
#      export, memory, the tracker, settings, the native bridge and the network path.
#   3. It is started again on a copy of tests\fixtures\v1 to check the JobMech 1 -> 2 migration.
#   4. Things go wrong on purpose: the window is closed in the middle of typing, the key file is damaged, a restore is
#      blocked halfway, the browser process behind the window is killed. The window is also closed while JobMech is
#      to keep running next to the clock.
# Your own data folder is never touched and nothing is sent to the internet: the AI is either the
# built-in offline test engine or tests\fake-ai.ps1, a stand-in provider on 127.0.0.1.
param(
  [int]$Port = 9333,
  [string]$Only = '',
  [switch]$Keep
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$root = Split-Path $here -Parent
$work = Join-Path ([IO.Path]::GetTempPath()) ('jobmech-tests-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force $work | Out-Null
$script:total = 0
$script:failures = @()

function Check([string]$name, $pass, $info = '') {
  $script:total++
  if (-not $pass) { $script:failures += "$name $info"; Write-Host "    FAIL  $name  $info" -ForegroundColor Red }
}
function Cdp([string]$expr) {
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$here\cdp.ps1" -Port $Port -Expr $expr
}
# For scripts that wait for the page: when it loads (again) in that very moment the script is lost with it, and the
# answer is empty. Then ask once more.
function Cdp-Wait([string]$expr) {
  for ($i = 0; $i -lt 5; $i++) {
    $answer = Cdp $expr
    if ($answer) { return $answer }
    Start-Sleep -Milliseconds 500
  }
  return ''
}
function Run-Suite([string]$file, [string[]]$size = @()) {
  $name = [IO.Path]::GetFileNameWithoutExtension($file)
  if ($Only -and $name -notlike "*$Only*") { return }
  $out = & powershell -NoProfile -ExecutionPolicy Bypass -File "$here\cdp.ps1" -Port $Port -Prelude "$here\lib\prelude.js" -File $file @size
  if ($LASTEXITCODE -ne 0 -or -not $out) { Check "$name ran" $false 'the suite could not be evaluated'; return }
  $r = ($out | Out-String) | ConvertFrom-Json
  $script:total += $r.total
  $bad = @($r.failed)
  Write-Host ("  {0,-30} {1,3} checks  {2}" -f $name, $r.total, $(if ($bad.Count) { "$($bad.Count) FAILED" } else { 'ok' })) -ForegroundColor $(if ($bad.Count) { 'Red' } else { 'Green' })
  foreach ($f in $bad) {
    $info = if ($null -ne $f.info -and "$($f.info)" -ne '') { $f.info | ConvertTo-Json -Compress -Depth 8 } else { '' }
    $script:failures += "${name}: $($f.name) $info"
    Write-Host "    FAIL  $($f.name)  $info" -ForegroundColor Red
  }
}
function Start-App([string]$dataDir, [string[]]$more = @()) {
  $p = Start-Process "$work\stage\JobMech\JobMech.exe" -ArgumentList (@("`"--data-dir=$dataDir`"", "--debug-port=$Port") + $more) -PassThru
  $state = Cdp-Wait "(async()=>{for(let i=0;i<300&&!window.__jobmechReady&&!document.querySelector('.onb');i++)await new Promise(r=>setTimeout(r,100));return String(window.__jobmechReady||(document.querySelector('.onb')?'first-run':'timeout'))})()"
  if ($state -ne 'true' -and $state -ne 'first-run') { throw "JobMech did not start: $state" }
  return $p
}
function Stop-App($p) {
  try { Cdp "import('/js/host.js').then(h=>{h.call('app.quit');return 'bye'})" | Out-Null } catch { }
  if (-not $p.WaitForExit(10000)) { try { $p.Kill() } catch { }; return $false }
  return $true
}
function Log-Problems([string]$dataDir) {
  $log = Join-Path $dataDir 'logs\jobmech.log'
  if (-not (Test-Path $log)) { return @() }
  return @(Get-Content $log | Where-Object { $_ -match '\[(JS|ERROR|FATAL|WEBVIEW)\]' })
}

$fake = $null
$app = $null
try {
  Write-Host 'Building JobMech from source' -ForegroundColor Cyan
  & "$root\package.ps1" -OutDir "$work\stage" -NoZip | Out-Null
  Check 'the program builds from source' (Test-Path "$work\stage\JobMech\JobMech.exe")

  # ---------------------------------------------------------------- where the data would live
  # Asked with --print-data-dir, which only reports: no window opens and nothing is created.
  if (-not $Only) {
    $exe = "$work\stage\JobMech\JobMech.exe"
    function Where-Data([string[]]$extra) {
      $out = "$work\where.txt"
      Remove-Item $out -ErrorAction SilentlyContinue
      $p = Start-Process $exe -ArgumentList (@("`"--print-data-dir=$out`"") + $extra) -PassThru
      [void]$p.WaitForExit(10000)
      if (Test-Path $out) { return (Get-Content $out -Raw).Trim() } else { return '' }
    }
    $userDir = Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'JobMech\data'
    $existed = Test-Path $userDir
    Check 'a fresh copy keeps its data in the user profile' ((Where-Data @()) -eq "user|$userDir")
    Check 'asking where the data lives creates nothing' ((Test-Path $userDir) -eq $existed)
    New-Item -ItemType Directory -Force "$work\stage\JobMech\data" | Out-Null
    Check 'a data folder next to the program makes the copy portable' ((Where-Data @()) -eq "portable|$work\stage\JobMech\data")
    Check 'an explicit data folder wins over both' ((Where-Data @("`"--data-dir=$work\elsewhere`"")) -eq "custom|$work\elsewhere" -and -not (Test-Path "$work\elsewhere"))
    Remove-Item "$work\stage\JobMech\data" -Recurse -Force
  }

  $fake = Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$here\fake-ai.ps1`"", '-Port', ($Port + 1) -WindowStyle Hidden -PassThru

  # ---------------------------------------------------------------- a brand-new data folder
  Write-Host 'Fresh data folder' -ForegroundColor Cyan
  $data = "$work\data-fresh"
  $app = Start-App $data
  Cdp "window.__fakeAiPort = $($Port + 1)" | Out-Null
  foreach ($f in Get-ChildItem "$here\suites\*.js" | Where-Object { $_.Name -notmatch '^(09|16)-' } | Sort-Object Name) { Run-Suite $f.FullName }

  # The language is settled while the page loads, so the last suite needs a page of its own. The switch is made on the
  # screen, the way a user does it.
  if (-not $Only -or '16-portuguese' -like "*$Only*") {
    $switch = "(async()=>{const s=await import('/js/store.js'),m=await import('/js/main.js');s.state.settings.onboarded=true;document.querySelectorAll('.onb').forEach(x=>x.remove());await m.navigate('settings',{tab:'look'});for(let i=0;i<50&&!document.querySelector('.langs button');i++)await new Promise(r=>setTimeout(r,100));[...document.querySelectorAll('.langs button')].find(b=>b.textContent.trim()==='LANGUAGE').click();return 'ok'})()"
    $ready = "(async()=>{for(let i=0;i<150&&!(window.__jobmechReady&&document.documentElement.lang==='LANGUAGE');i++)await new Promise(r=>setTimeout(r,100));window.__fakeAiPort=$($Port + 1);return document.documentElement.lang+'|'+document.querySelector('.nav').textContent.includes('WORD')})()"
    $portuguese = 'Portugu' + [char]0xEA + 's (Brasil)'
    Cdp $switch.Replace('LANGUAGE', $portuguese) | Out-Null
    $state = Cdp-Wait $ready.Replace('LANGUAGE', 'pt-BR').Replace('WORD', 'Candidaturas')
    Check 'choosing Portuguese in the settings changes the screens' ($state -eq 'pt-BR|true') $state
    # Portuguese needs more room than English, so this suite sees the smallest window JobMech allows.
    Run-Suite "$here\suites\16-portuguese.js" @('-Width', '1024', '-Height', '640')
    Cdp $switch.Replace('LANGUAGE', 'English') | Out-Null
    $state = Cdp-Wait $ready.Replace('LANGUAGE', 'en-GB').Replace('WORD', 'Applications')
    Check 'and English brings them back' ($state -eq 'en-GB|true') $state

    # Problems the program itself reports are written in src\*.cs and translated on the page.
    $dictionary = [IO.File]::ReadAllText("$root\app\js\i18n\pt.js", [Text.Encoding]::UTF8)
    $internal = 'Unknown host method|Missing storage path|Storage path is outside|Missing key name|Invalid address'
    $unknown = @(Get-ChildItem "$root\src\*.cs" | ForEach-Object { [regex]::Matches([IO.File]::ReadAllText($_.FullName), 'new UserException\("((?:[^"\\]|\\.)*)"\)') } | ForEach-Object { $_.Groups[1].Value.Replace('\"', '"') } | Where-Object { $_ -notmatch $internal -and -not $dictionary.Contains("'" + $_.Replace("'", "\'") + "':") } | Select-Object -Unique)
    Check 'every problem the program reports has a translation' ($unknown.Count -eq 0) ($unknown -join ' | ')
  }

  if (-not $Only) {
    $second = Start-Process "$work\stage\JobMech\JobMech.exe" -ArgumentList "`"--data-dir=$data`"" -PassThru
    Check 'a second start hands over to the open window and exits' ($second.WaitForExit(8000) -and $second.ExitCode -eq 0 -and -not $app.HasExited)
    Check 'the window closes cleanly on request' (Stop-App $app)
    $app = $null
    $win = Get-Content "$data\window.json" -Raw | ConvertFrom-Json
    Check 'the window size is remembered' ($win.w -ge 600 -and $win.h -ge 400) "w=$($win.w) h=$($win.h)"
    $problems = Log-Problems $data
    Check 'nothing was written to the error log' ($problems.Count -eq 0) ($problems | Select-Object -First 3 | Out-String)
  }

  # ---------------------------------------------------------------- a JobMech 1 data folder
  if (-not $Only -or '09-migration-v1' -like "*$Only*") {
    if ($app) { Stop-App $app | Out-Null; $app = $null }
    Write-Host 'JobMech 1 data folder' -ForegroundColor Cyan
    $data = "$work\data-v1"
    Copy-Item "$here\fixtures\v1" $data -Recurse
    Set-Content "$data\.port" '51234' -Encoding ascii
    $app = Start-App $data
    Run-Suite "$here\suites\09-migration-v1.js"
    Check 'the window closes cleanly after migrating' (Stop-App $app)
    $app = $null
    $leaks = @(Get-ChildItem $data -Recurse -File -Force | Where-Object { $_.FullName -notmatch '\\\.webview\\' } | Select-String -SimpleMatch 'fixture-key-not-real' -List)
    Check 'the old API key is nowhere on disk in plain text' ($leaks.Count -eq 0) ($leaks.Path -join ', ')
    Check 'the key file is encrypted' ((Test-Path "$data\secrets.dat") -and (Get-Item "$data\secrets.dat").Length -gt 50)
    $app = Start-App $data
    $again = Cdp "(async()=>{const s=await import('/js/store.js');return JSON.stringify([s.state.migrated,s.state.apps.length,s.state.memory.facts.length,(await (await import('/js/host.js')).secrets.info('openrouter')).exists])})()"
    Check 'starting again does not migrate twice and keeps everything' ($again -eq '[null,2,3,true]') $again
    Check 'the window closes cleanly again' (Stop-App $app)
    $app = $null
    $problems = Log-Problems $data
    Check 'nothing was written to the error log during migration' ($problems.Count -eq 0) ($problems | Select-Object -First 3 | Out-String)

    # ---------------------------------------------------------------- upgrading from a copy that kept its data next to the program
    # A newer copy starts empty and is pointed at the older copy's folder: data and saved API keys come along.
    Write-Host 'Bringing data over from an older copy' -ForegroundColor Cyan
    $new = "$work\data-new"
    New-Item -ItemType Directory -Force "$new\dev-out\old-copy\data" | Out-Null
    Get-ChildItem $data -Force | Where-Object { $_.Name -ne '.webview' } | Copy-Item -Destination "$new\dev-out\old-copy\data" -Recurse -Force
    $app = Start-App $new
    $moved = Cdp "(async()=>{const h=await import('/js/host.js');const s=await import('/js/store.js');const before=(await h.secrets.info('openrouter')).exists;const r=await h.data.importFrom(s.state.info.dataDir+'\\dev-out\\old-copy');await s.init();const k=await h.secrets.info('openrouter');return [before,r.keys,k.exists,k.host,s.state.apps.length,s.state.settings.onboarded,s.state.profile.fullName].join('|')})()"
    Check 'a new copy takes over the data and the saved keys of an older copy on this PC' ($moved -eq 'false|1|true|openrouter.ai|2|true|Lena Brandt') $moved
    Check 'the window closes cleanly after bringing data over' (Stop-App $app)
    $app = $null
    $problems = Log-Problems $new
    Check 'nothing was written to the error log while bringing data over' ($problems.Count -eq 0) ($problems | Select-Object -First 3 | Out-String)
  }

  # ---------------------------------------------------------------- when things go wrong
  if (-not $Only -or 'trouble' -like "*$Only*") {
    if ($app) { Stop-App $app | Out-Null; $app = $null }
    Write-Host 'Trouble on purpose' -ForegroundColor Cyan
    $data = "$work\data-trouble"
    New-Item -ItemType Directory -Force $data | Out-Null
    $app = Start-App $data
    Cdp "(async()=>{const s=await import('/js/store.js'),h=await import('/js/host.js');s.state.settings.onboarded=true;s.state.settings.ai.provider='mock';await s.saveSettings();s.state.profile.fullName='Lena Brandt';await s.saveProfile();s.state.memory.story='The story so far.';await s.saveMemory();await h.secrets.set('custom','a-key-to-keep','example.com');document.querySelectorAll('.onb').forEach(x=>x.remove());return 'ok'})()" | Out-Null

    # typed, and the window closed in the same moment
    Cdp "(async()=>{const m=await import('/js/main.js'),h=await import('/js/host.js');await m.navigate('memory',{tab:'story'});const t=document.querySelector('.split-body textarea');t.value='Typed right before closing.';t.dispatchEvent(new Event('input',{bubbles:true}));h.call('app.quit');return 'bye'})()" | Out-Null
    Check 'the window closes right after typing' ($app.WaitForExit(10000))
    Check 'what was typed in the last moment is saved' ([IO.File]::ReadAllText("$data\memory.md").Contains('Typed right before closing.'))
    $late = @(Get-Content "$data\logs\jobmech.log" -ErrorAction SilentlyContinue | Where-Object { $_ -match 'did not answer before closing' })
    Check 'the page answered before the window closed' ($late.Count -eq 0)

    # keys that this Windows account cannot decrypt
    [IO.File]::WriteAllText("$data\secrets.dat", 'encrypted by somebody else')
    $app = Start-App $data
    $keys = Cdp "(async()=>{const h=await import('/js/host.js');const a=(await h.secrets.info('custom')).exists;await h.secrets.set('groq','a-new-key','api.groq.com');return [a,(await h.secrets.info('groq')).exists].join('|')})()"
    $aside = @(Get-ChildItem "$data\secrets.unreadable-*.dat")
    Check 'a key file that cannot be decrypted is put aside, not overwritten' ($keys -eq 'false|true' -and $aside.Count -eq 1 -and [IO.File]::ReadAllText($aside[0].FullName) -eq 'encrypted by somebody else') $keys

    $peek = Cdp "(async()=>{const h=await import('/js/host.js');try{await h.store.read('$($aside[0].Name)');return 'readable'}catch(e){return 'refused'}})()"
    Check 'and stays out of reach of the page' ($peek -eq 'refused') $peek

    # another program holds one of the files while a backup is restored
    New-Item -ItemType Directory -Force "$data\dev-out\other" | Out-Null
    [IO.File]::WriteAllText("$data\dev-out\other\profile.json", '{"fullName":"Somebody Else"}')
    [IO.File]::WriteAllText("$data\dev-out\other\memory.md", 'Another story')
    function Fingerprint { (Get-ChildItem $data -Recurse -File -Force | Where-Object { $_.FullName -notmatch '\\(\.webview|logs|backups|dev-out)\\' } | Sort-Object FullName | ForEach-Object { $_.Name + ':' + (Get-FileHash $_.FullName).Hash }) -join "`n" }
    $before = Fingerprint
    $held = [IO.File]::Open("$data\settings.json", 'Open', 'Read', 'Read')
    try { $answer = Cdp "(async()=>{const h=await import('/js/host.js');const s=await import('/js/store.js');try{await h.data.importFrom(s.state.info.dataDir+'\\dev-out\\other');return 'replaced'}catch(e){return e.message}})()" } finally { $held.Dispose() }
    Check 'a restore that is blocked halfway says that everything is as before' ($answer -match 'everything is as it was before') $answer
    Check 'and it is' ((Fingerprint) -eq $before) (Compare-Object ($before -split "`n") ((Fingerprint) -split "`n") | Out-String)

    # another program looks into a file again and again, as virus scanners and cloud folders do
    [IO.File]::WriteAllText("$data\busy.txt", 'start')
    Add-Type -Namespace JobMechTest -Name Scanner -MemberDefinition '
      private static volatile bool stop;
      private static System.Threading.Thread thread;
      public static int Held;
      public static void Start(string path) {
        stop = false; Held = 0;
        thread = new System.Threading.Thread(delegate() {
          while (!stop) {
            try { using (new System.IO.FileStream(path, System.IO.FileMode.Open, System.IO.FileAccess.Read, System.IO.FileShare.None)) { Held++; System.Threading.Thread.Sleep(100); } } catch { }
            System.Threading.Thread.Sleep(150);
          }
        });
        thread.Start();
      }
      public static void Stop() { stop = true; thread.Join(); }'
    [JobMechTest.Scanner]::Start("$data\busy.txt")
    try { $answer = Cdp "(async()=>{const h=await import('/js/host.js');try{for(let i=1;i<=20;i++){await h.store.write('busy.txt','write '+i);if(await h.store.read('busy.txt')!=='write '+i)return 'wrong text';await new Promise(r=>setTimeout(r,70))}return 'written'}catch(e){return e.message}})()" } finally { [JobMechTest.Scanner]::Stop() }
    Check 'a file that another program holds for a moment is written all the same' ($answer -eq 'written' -and [JobMechTest.Scanner]::Held -gt 3) "$answer, held $([JobMechTest.Scanner]::Held) times"
    $held = [IO.File]::Open("$data\busy.txt", 'Open', 'Read', 'None')
    try { $answer = Cdp "(async()=>{const h=await import('/js/host.js');const out=[];for(const f of [()=>h.store.write('busy.txt','x'),()=>h.store.read('busy.txt'),()=>h.store.remove('busy.txt')])try{await f();out.push('done')}catch(e){out.push(/^Another program is using the file .busy.txt./.test(e.message)?'said':e.message)}return out.join('|')})()" } finally { $held.Dispose() }
    Check 'one that stays locked is named in plain words' ($answer -eq 'said|said|said') $answer
    Check 'and keeps what it held' ([IO.File]::ReadAllText("$data\busy.txt") -eq 'write 20' -and @(Get-ChildItem $data -Filter 'busy.txt.tmp-*').Count -eq 0)
    $answer = Cdp "(async()=>{const h=await import('/js/host.js'),s=await import('/js/store.js');const p=s.state.info.dataDir+'\\dev-out\\away\\cv.docx';await h.fs.write(p,'eA==');return String(await h.fs.exists(p))})()"
    Check 'a document is written into a new folder' ($answer -eq 'true') $answer

    # a locked application must not keep the others from opening
    Check 'the window closes before the next start' (Stop-App $app)
    New-Item -ItemType Directory -Force "$data\applications" | Out-Null
    [IO.File]::WriteAllText("$data\applications\app_held.json", '{"id":"app_held","title":"Held"}')
    [IO.File]::WriteAllText("$data\applications\app_free.json", '{"id":"app_free","title":"Free"}')
    $held = [IO.File]::Open("$data\applications\app_held.json", 'Open', 'Read', 'None')
    try {
      $app = Start-App $data
      $state = Cdp "import('/js/store.js').then(s=>s.state.apps.map(a=>a.id).join()+'|'+s.state.unreadable.join())"
    } finally { $held.Dispose() }
    Check 'JobMech starts although another program holds one application' ($state -eq 'app_free|app_held.json') $state
    [void](Stop-App $app)
    $app = Start-App $data
    $state = Cdp "import('/js/store.js').then(s=>s.state.apps.map(a=>a.id).sort().join()+'|'+s.state.unreadable.length)"
    Check 'and it is back once the file is free' ($state -eq 'app_free,app_held|0') $state

    # the browser behind the window dies
    $browser = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match 'data-trouble' -and $_.CommandLine -notmatch '--type=' })
    Check 'the browser process was found' ($browser.Count -eq 1) $browser.Count
    foreach ($b in $browser) { Stop-Process -Id $b.ProcessId -Force }
    Start-Sleep -Seconds 2
    $state = Cdp-Wait "(async()=>{for(let i=0;i<200&&!window.__jobmechReady;i++)await new Promise(r=>setTimeout(r,100));const s=await import('/js/store.js');return window.__jobmechReady+'|'+s.state.profile.fullName})()"
    Check 'when the browser process ends, the window comes back with everything in it' ($state -eq 'true|Lena Brandt' -and -not $app.HasExited) $state

    # the window is closed, but JobMech was told to keep running next to the clock
    Add-Type -Namespace JobMechTest -Name User -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'
    function Has-Window { $app.Refresh(); return $app.MainWindowHandle -ne [IntPtr]::Zero }
    function Wait-Window([bool]$wanted) { for ($i = 0; $i -lt 40 -and (Has-Window) -ne $wanted; $i++) { Start-Sleep -Milliseconds 200 }; return (Has-Window) -eq $wanted }
    $goOn = "(async()=>{const h=await import('/js/host.js'),s=await import('/js/store.js');Object.assign(s.state.settings.background,{on:ON,told:true});await s.saveSettings();await h.app.background(ON);return 'ok'})()"
    Cdp $goOn.Replace('ON', 'true') | Out-Null
    Check 'the window is there before it is closed' (Wait-Window $true)
    [void][JobMechTest.User]::PostMessage($app.MainWindowHandle, 0x0112, [IntPtr]0xF060, [IntPtr]::Zero)      # what the X in the corner sends
    Check 'when JobMech is to keep running, closing the window only hides it' ((Wait-Window $false) -and -not $app.HasExited)
    Check 'and the page goes on without a window' ((Cdp "import('/js/store.js').then(s=>s.state.profile.fullName)") -eq 'Lena Brandt')
    $second = Start-Process "$work\stage\JobMech\JobMech.exe" -ArgumentList "`"--data-dir=$data`"" -PassThru
    Check 'starting JobMech again brings the window back' ($second.WaitForExit(8000) -and (Wait-Window $true) -and -not $app.HasExited)
    Check 'Quit ends it all the same' (Stop-App $app)
    $app = Start-App $data @('--background')
    Check 'started with Windows, it runs without a window' (-not (Has-Window) -and -not $app.HasExited)
    Cdp $goOn.Replace('ON', 'false') | Out-Null
    Check 'switched off, it never stays without a window and without an icon' (Wait-Window $true)

    # closing while the AI writes
    Cdp "(async()=>{const s=await import('/js/store.js'),h=await import('/js/host.js');s.state.writing=true;h.call('app.quit');return 'ok'})()" | Out-Null
    Check 'the window stays open while the AI writes' (-not $app.WaitForExit(4000))
    $asked = Cdp "(async()=>{const b=[...document.querySelectorAll('.overlay .btn')].find(x=>x.textContent==='Close anyway');if(b)setTimeout(()=>b.click(),200);return b?'asked':'not asked'})()"
    Check 'and asks what to do' ($asked -eq 'asked') $asked
    Check 'Close anyway closes it' ($app.WaitForExit(10000))
    $app = $null
  }
}
finally {
  if ($app -and -not $app.HasExited) { try { $app.Kill() } catch { } }
  if ($fake -and -not $fake.HasExited) { try { $fake.Kill() } catch { } }
  if ($Keep) { Write-Host "Kept $work" } else { Start-Sleep -Milliseconds 800; Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host ''
if ($script:failures.Count) {
  Write-Host "$($script:failures.Count) of $($script:total) checks FAILED" -ForegroundColor Red
  exit 1
}
Write-Host "All $($script:total) checks passed" -ForegroundColor Green
exit 0
