<#
.SYNOPSIS
    Register / inspect / remove the weekly local-hygiene task for this repo.

.DESCRIPTION
    Wraps tools\prune-local.cmd into a Windows Scheduled Task. The .cmd does the
    real work (git fetch --prune, branch realign, gc, optional hexo clean+build)
    and writes a timestamped log under .workbuddy\logs\.

    Why Register-ScheduledTask instead of schtasks /create /tr "...":
      /tr takes one string; nesting the quoted bash path plus -c payload makes
      Windows truncate args in some builds, and the task then exits 0 having run
      nothing. -Action + -Execute take separate fields, so no nesting.

    Principal stays the current user with an interactive token: the task needs
    network access for `git fetch`. S4U logon cannot reach the network.

.PARAMETER Action
    register   create or overwrite the task (default)
    verify     start it now, wait, then assert LastTaskResult = 0 and a fresh log
    status     show schedule and last result, change nothing
    run        start it now without waiting
    unregister remove the task

.PARAMETER TaskName
    Default "exia-prune".

.PARAMETER Time
    Daily start time, default 03:00.

.PARAMETER DayOfWeek
    Weekly trigger day, default Sunday. Pass "Daily" to trigger every day.

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File tools\install-prune-task.ps1 -Action register

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File tools\install-prune-task.ps1 -Action verify
#>
param(
    [ValidateSet('register', 'verify', 'status', 'run', 'unregister')]
    [string]$Action = 'register',
    [string]$TaskName = 'exia-prune',
    [string]$Time = '03:00',
    [string]$DayOfWeek = 'Sunday'
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Target = Join-Path $PSScriptRoot 'prune-local.cmd'
$LogDir = Join-Path $RepoRoot '.workbuddy\logs'

function Get-TaskInfo {
    $t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if (-not $t) { return $null }
    $i = Get-ScheduledTaskInfo -TaskName $TaskName
    [pscustomobject]@{
        Task     = $t
        LastRun  = $i.LastRunTime
        LastCode = $i.LastTaskResult
        NextRun  = $i.NextRunTime
        Missed   = $i.NumberOfMissedRuns
    }
}

function Format-LastCode([int]$Code) {
    # 任务从没跑过的时候 LastTaskResult 是调度器状态码，不是失败。
    # 267011 曾被显示成「非 0 = 失败」，会让人以为任务坏了。
    switch ($Code) {
        0      { return '0 (成功)' }
        267008 { return '267008 (就绪，尚未运行过)' }
        267009 { return '267009 (正在运行)' }
        267011 { return '267011 (从未运行过，不是失败)' }
        default { return "$Code (非 0 = 失败，去看日志)" }
    }
}

function Format-Days($Trig) {
    # MSFT_TaskWeeklyTrigger.DaysOfWeek 是位掩码：周日=1 周一=2 ... 周六=64，
    # 直接插值会打印成 "1"，看不出是哪天。
    $mask = [int]$Trig.DaysOfWeek
    $map = @( @(1, '周日'), @(2, '周一'), @(4, '周二'), @(8, '周三'), @(16, '周四'), @(32, '周五'), @(64, '周六') )
    $hit = @()
    foreach ($m in $map) { if ($mask -band $m[0]) { $hit += $m[1] } }
    if ($hit.Count -eq 0) { return '每日' }
    return ($hit -join '、')
}

function Show-TaskInfo($info) {
    if (-not $info) {
        Write-Host "任务 $TaskName 不存在。先跑 -Action register。" -ForegroundColor Yellow
        return
    }
    $trig = $info.Task.Triggers | Select-Object -First 1
    $at = if ($trig.StartBoundary) { ([datetime]$trig.StartBoundary).ToString('HH:mm') } else { '?' }
    $lastRun = if ($info.LastRun.Year -le 1999) { '从未运行' } else { "$($info.LastRun)" }
    $nextRun = if ($info.NextRun -and $info.NextRun.Year -gt 1999) { "$($info.NextRun)" } else { '（无）' }

    Write-Host "任务名    : $TaskName"
    Write-Host "状态      : $($info.Task.State)"
    Write-Host "触发      : $(Format-Days $trig) $at"
    Write-Host "命令      : $($info.Task.Actions[0].Execute)"
    Write-Host "上次运行  : $lastRun"
    Write-Host "上次结果  : $(Format-LastCode ([int]$info.LastCode))"
    Write-Host "下次运行  : $nextRun"
    Write-Host "错过次数  : $($info.Missed)"
}

switch ($Action) {

    'register' {
        if (-not (Test-Path $Target)) { throw "找不到包装器: $Target" }
        if (-not (Test-Path $LogDir)) { New-Item -ItemType Directory -Path $LogDir -Force | Out-Null }

        # 变量名不能叫 $action：PowerShell 变量名大小写不敏感，会和参数 $Action
        # 撞成同一个变量，赋值 MSFT_TaskExecAction 时触发 ValidateSet 报错。
        $taskAction = New-ScheduledTaskAction -Execute $Target -WorkingDirectory $PSScriptRoot

        if ($DayOfWeek -eq 'Daily') {
            $trigger = New-ScheduledTaskTrigger -Daily -At $Time
        } else {
            $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek $DayOfWeek -At $Time
        }

        # StartWhenAvailable: 关机/休眠错过的那次，开机后补跑。
        # ExecutionTimeLimit 1h: 全量 hexo generate 大约 3-5 分钟，留足余量。
        $settings = New-ScheduledTaskSettingsSet `
            -StartWhenAvailable `
            -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
            -MultipleInstances IgnoreNew `
            -AllowStartIfOnBatteries `
            -DontStopIfGoingOnBatteries

        $desc = "Repo hygiene: git fetch --prune, realign stale local branches, gc --prune=now, hexo clean + generate. Logs: $LogDir"

        Register-ScheduledTask -TaskName $TaskName -Action $taskAction -Trigger $trigger `
            -Settings $settings -Description $desc -Force | Out-Null

        Write-Host "已注册任务 $TaskName（$DayOfWeek $Time）" -ForegroundColor Green
        Show-TaskInfo (Get-TaskInfo)
    }

    'verify' {
        $info = Get-TaskInfo
        if (-not $info) { throw "任务 $TaskName 未注册，先跑 -Action register" }

        $since = Get-Date
        Write-Host "立刻启动一次，等它跑完（全量重建约 3-5 分钟）..." -ForegroundColor Cyan
        Start-ScheduledTask -TaskName $TaskName

        # 两段等待：先等调度器记下这次运行（LastRunTime 刷新），再等它跑完。
        # 只轮询 State 会踩空——刚 Start 时 State 还是 Ready，第一轮就 break，
        # 然后读到上一次的 LastTaskResult 267011 并误报失败。
        $deadline = (Get-Date).AddMinutes(10)

        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 3
            $i = Get-ScheduledTaskInfo -TaskName $TaskName
            if ($i.LastRunTime -ge $since) { break }
        }

        while ((Get-Date) -lt $deadline) {
            Start-Sleep -Seconds 5
            if ((Get-ScheduledTask -TaskName $TaskName).State -ne 'Running') { break }
        }

        # 状态码可能在任务结束后几百毫秒才写回，重试几次再判定。
        $info = $null
        for ($k = 0; $k -lt 6; $k++) {
            $info = Get-TaskInfo
            if ([int]$info.LastCode -ne 267009 -and $info.LastRun -ge $since) { break }
            Start-Sleep -Seconds 3
        }
        Show-TaskInfo $info

        $fresh = @()
        if (Test-Path $LogDir) {
            $fresh = Get-ChildItem $LogDir -Filter 'prune-*.log' |
                Where-Object { $_.LastWriteTime -ge $since } |
                Sort-Object LastWriteTime -Descending
        }

        $fail = @()
        if ($info.LastCode -ne 0) { $fail += "LastTaskResult=$($info.LastCode)（应为 0）" }
        if ($fresh.Count -eq 0)   { $fail += "没有新日志落进 $LogDir（任务可能根本没执行命令）" }
        if ($fresh.Count -gt 0) {
            # -Encoding UTF8 必须写：PS 5.1 的 Get-Content 默认按 ANSI(GBK) 解码。
            # 但真正用来判定的是 ASCII 标记 [PRUNE] DONE —— 日志的 UTF-8/GBK
            # 取决于运行环境的 locale，拿中文串做断言会随环境假红/假绿。
            $text = Get-Content $fresh[0].FullName -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
            if ($text -notmatch 'exit=0') { $fail += "日志 $($fresh[0].Name) 里没有 exit=0" }
            if (-not $text.Contains('[PRUNE] DONE')) { $fail += "日志 $($fresh[0].Name) 里没有结束标记 [PRUNE] DONE（脚本没跑到底）" }
        }

        Write-Host ""
        if ($fail.Count -gt 0) {
            Write-Host "验证失败：" -ForegroundColor Red
            $fail | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
            if ($fresh.Count -gt 0) {
                Write-Host "日志尾 20 行（$($fresh[0].FullName)）：" -ForegroundColor Yellow
                Get-Content $fresh[0].FullName -Tail 20 -Encoding UTF8
            }
            exit 1
        }

        Write-Host "验证通过：任务真的执行了命令，退出码 0，日志已落盘。" -ForegroundColor Green
        Write-Host "日志: $($fresh[0].FullName)"
        exit 0
    }

    'status' {
        Show-TaskInfo (Get-TaskInfo)
        if (Test-Path $LogDir) {
            $logs = Get-ChildItem $LogDir -Filter 'prune-*.log' | Sort-Object LastWriteTime -Descending
            Write-Host ""
            Write-Host "最近日志（共 $($logs.Count) 份）:"
            $logs | Select-Object -First 5 | ForEach-Object {
                Write-Host ("  {0}  {1:N0} B  {2}" -f $_.Name, $_.Length, $_.LastWriteTime)
            }
        }
    }

    'run' {
        $info = Get-TaskInfo
        if (-not $info) { throw "任务 $TaskName 未注册，先跑 -Action register" }
        Start-ScheduledTask -TaskName $TaskName
        Write-Host "已启动 $TaskName，日志看 $LogDir" -ForegroundColor Green
    }

    'unregister' {
        if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
            Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
            Write-Host "已移除任务 $TaskName（日志保留在 $LogDir）" -ForegroundColor Green
        } else {
            Write-Host "任务 $TaskName 本来就不存在。"
        }
    }
}
