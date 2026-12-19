/**
 * Windows-native backend for Wallpaper Studio.
 * Uses only built-in PowerShell, wscript and schtasks; no extra packages.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { errorMessage, isSafeTaskName, parseIsoDurationMinutes } from './core.js';

const execFileAsync = promisify(execFile);
const PS = 'powershell.exe';

function psLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

async function run(file, args, timeoutMs = 20000) {
  try {
    const result = await execFileAsync(file, args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
    });
    return result.stdout || '';
  } catch (error) {
    const detail = String(error?.stderr || error?.stdout || error?.message || error).replace(/\s+/g, ' ').trim();
    throw new Error(`${path.basename(file)} 执行失败：${detail.slice(0, 500)}`);
  }
}

function parseJsonOutput(stdout) {
  const clean = String(stdout || '').replace(/^\uFEFF/, '').trim();
  if (!clean) throw new Error('PowerShell 没有返回状态数据');
  try {
    return JSON.parse(clean);
  } catch {
    const lines = clean.split(/\r?\n/).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        return JSON.parse(lines[index]);
      } catch {
        /* keep looking for the final JSON line */
      }
    }
    throw new Error(`无法解析 PowerShell 返回值：${clean.slice(0, 240)}`);
  }
}

export class WindowsBackend {
  constructor(options = {}) {
    this.taskName = options.taskName || 'WallpaperCuratorRotate';
    if (!isSafeTaskName(this.taskName)) throw new Error('taskName contains unsupported characters');
    this.dataDir = path.resolve(options.dataDir || path.join(process.cwd(), 'wallpaper-curator-data'));
    this.libraryDir = path.resolve(options.wallpaperDir || '');
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 20000;
  }

  async powershell(script, timeoutMs = this.timeoutMs) {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return run(PS, ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], timeoutMs);
  }

  /** Read both the active wallpaper path and the scheduled task state in one process. */
  async readState() {
    const task = psLiteral(this.taskName);
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      '$o = [ordered]@{ wallpaperPath = $null; task = $null; error = $null }',
      'try { $o.wallpaperPath = (Get-ItemProperty -LiteralPath "HKCU:\\Control Panel\\Desktop" -Name WallPaper -ErrorAction SilentlyContinue).WallPaper } catch {}',
      'try {',
      `  $name = ${task}`,
      '  $t = Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue | Select-Object -First 1',
      '  if ($null -ne $t) {',
      '    $info = Get-ScheduledTaskInfo -TaskName $name -ErrorAction SilentlyContinue',
      '    $rep = $null',
      '    if ($t.Triggers -and $t.Triggers.Count -gt 0) { $rep = $t.Triggers[0].Repetition }',
      '    $act = $null',
      '    if ($t.Actions -and $t.Actions.Count -gt 0) { $act = $t.Actions[0] }',
      '    $next = $null; $last = $null; $result = $null; $interval = $null; $duration = $null; $execute = $null; $arguments = $null',
      '    if ($info) {',
      "      if ($info.NextRunTime -and $info.NextRunTime.Year -gt 2000) { $next = $info.NextRunTime.ToString('o') }",
      "      if ($info.LastRunTime -and $info.LastRunTime.Year -gt 2000) { $last = $info.LastRunTime.ToString('o') }",
      '      if ($info.LastTaskResult -ne $null) { $result = [int64]$info.LastTaskResult }',
      '    }',
      '    if ($rep) { $interval = [string]$rep.Interval; $duration = [string]$rep.Duration }',
      '    if ($act) { $execute = [string]$act.Execute; $arguments = [string]$act.Arguments }',
      '    $o.task = [ordered]@{',
      '      exists = $true',
      '      state = [string]$t.State',
      '      enabled = [bool]$t.Settings.Enabled',
      '      interval = $interval',
      '      duration = $duration',
      '      nextRunTime = $next',
      '      lastRunTime = $last',
      '      lastTaskResult = $result',
      '      execute = $execute',
      '      arguments = $arguments',
      '    }',
      '  }',
      '} catch { $o.error = $_.Exception.Message }',
      '$o | ConvertTo-Json -Depth 6 -Compress',
    ].join('\n');
    const parsed = parseJsonOutput(await this.powershell(script));
    if (parsed?.error) throw new Error(String(parsed.error));
    const rawTask = parsed?.task;
    if (rawTask && rawTask.exists === true) {
      // Normalize the optional interval while keeping the raw value available.
      rawTask.intervalMinutes = parseIsoDurationMinutes(rawTask.interval);
      rawTask.managedRunner = String(rawTask.arguments || '').toLowerCase().includes('wallpaper_studio_rotate.vbs');
    }
    return { wallpaperPath: parsed?.wallpaperPath || null, task: rawTask || { exists: false } };
  }

  /** Primary-screen logical resolution, the size the existing wallpapers use. */
  async screenSize() {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      'Add-Type -AssemblyName System.Windows.Forms',
      '$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds',
      '[ordered]@{ width = [int]$b.Width; height = [int]$b.Height } | ConvertTo-Json -Compress',
    ].join('\n');
    const parsed = parseJsonOutput(await this.powershell(script));
    const width = Number(parsed?.width);
    const height = Number(parsed?.height);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 320 || height < 240) {
      throw new Error(`无法读取主屏幕尺寸（返回 ${String(parsed?.width)}×${String(parsed?.height)}）`);
    }
    return { width, height };
  }

  async setWallpaper(fullPath) {
    if (typeof fullPath !== 'string' || !path.isAbsolute(fullPath)) throw new Error('Invalid wallpaper path');
    // Confirm existence before touching the desktop.
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) throw new Error(`Wallpaper is not a file: ${fullPath}`);
    const target = psLiteral(fullPath);
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      'Add-Type -TypeDefinition @"',
      'using System;',
      'using System.Runtime.InteropServices;',
      'namespace WallpaperStudioNative {',
      '  public static class Api {',
      '    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
      '    public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, string pvParam, uint fWinIni);',
      '  }',
      '}',
      '"@',
      '$key = "HKCU:\\Control Panel\\Desktop"',
      "Set-ItemProperty -LiteralPath $key -Name WallpaperStyle -Value '10'",
      "Set-ItemProperty -LiteralPath $key -Name TileWallpaper -Value '0'",
      `$path = ${target}`,
      'if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Wallpaper file is missing" }',
      'if (-not [WallpaperStudioNative.Api]::SystemParametersInfo(20, 0, $path, 3)) { throw "SystemParametersInfo failed: $([System.Runtime.InteropServices.Marshal]::GetLastWin32Error())" }',
    ].join('\n');
    await this.powershell(script);
    const check = await this.readState();
    if (!check.wallpaperPath || path.normalize(check.wallpaperPath).toLowerCase() !== path.normalize(fullPath).toLowerCase()) {
      throw new Error(`Windows 没有确认新的壁纸路径（当前注册表值：${check.wallpaperPath || '空'}）`);
    }
  }

  async setTaskEnabled(enabled) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      `$name = ${psLiteral(this.taskName)}`,
      `$enabled = $${enabled ? 'true' : 'false'}`,
      'if ($enabled) { Enable-ScheduledTask -TaskName $name -ErrorAction Stop | Out-Null } else { Disable-ScheduledTask -TaskName $name -ErrorAction Stop | Out-Null }',
    ].join('\n');
    await this.powershell(script);
  }

  async setTaskInterval(minutes) {
    const script = [
      "$ErrorActionPreference = 'Stop'",
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      `$name = ${psLiteral(this.taskName)}`,
      `$minutes = ${Number(minutes)}`,
      '$t = Get-ScheduledTask -TaskName $name -ErrorAction Stop | Select-Object -First 1',
      'if ($t.Triggers.Count -lt 1 -or $null -eq $t.Triggers[0].Repetition) { throw "计划任务没有可修改的重复触发器" }',
      '$trigger = $t.Triggers[0]',
      '$trigger.Repetition.Interval = "PT${minutes}M"',
      'Set-ScheduledTask -TaskName $name -Trigger $trigger -ErrorAction Stop | Out-Null',
    ].join('\n');
    await this.powershell(script);
    const check = await this.readState();
    const actual = check.task?.exists ? parseIsoDurationMinutes(check.task.interval) : null;
    if (actual !== minutes) {
      throw new Error(`计划任务间隔没有生效（期望 ${minutes} 分钟，实际 ${actual ?? '未知'}）。`);
    }
  }

  runnerScript() {
    const dir = psLiteral(this.libraryDir);
    const statePath = psLiteral(path.join(this.dataDir, 'rotation-state.json'));
    return [
      '$ErrorActionPreference = "Stop"',
      `$dir = ${dir}`,
      `$statePath = ${statePath}`,
      '$files = @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -match "^w\\d{2}_.*\\.jpg$" } | Sort-Object Name | Select-Object -ExpandProperty Name)',
      'if ($files.Count -eq 0) { exit 0 }',
      '$currentPath = $null',
      'try { $currentPath = (Get-ItemProperty -LiteralPath "HKCU:\\Control Panel\\Desktop" -Name WallPaper -ErrorAction SilentlyContinue).WallPaper } catch {}',
      '$currentName = $null',
      'if ($currentPath) { try { $currentName = [System.IO.Path]::GetFileName($currentPath) } catch {} }',
      '$currentIndex = -1',
      'for ($j = 0; $j -lt $files.Count; $j++) { if ($files[$j] -ieq $currentName) { $currentIndex = $j; break } }',
      '$rotation = $null',
      'if (Test-Path -LiteralPath $statePath) {',
      '  try { $rotation = Get-Content -LiteralPath $statePath -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $rotation = $null }',
      '}',
      '$pending = @()',
      'if ($rotation -and $rotation.pendingPriority) { $pending = @($rotation.pendingPriority) }',
      '$targetIndex = -1',
      '$consumedPriority = $false',
      '$usedResume = $false',
      'if ($pending.Count -gt 0) {',
      '  $desired = [string]$pending[0]',
      '  for ($j = 0; $j -lt $files.Count; $j++) { if ($files[$j] -ieq $desired) { $targetIndex = $j; break } }',
      '  if ($targetIndex -ge 0) { $consumedPriority = $true; $pending = @($pending | Select-Object -Skip 1) }',
      '}',
      'if ($targetIndex -lt 0 -and $rotation -and $rotation.resumeAfter) {',
      '  $resumeName = [string]$rotation.resumeAfter',
      '  for ($j = 0; $j -lt $files.Count; $j++) { if ($files[$j] -ieq $resumeName) { $targetIndex = ($j + 1) % $files.Count; $usedResume = $true; break } }',
      '}',
      'if ($targetIndex -lt 0) {',
      '  if ($currentIndex -ge 0) { $targetIndex = ($currentIndex + 1) % $files.Count }',
      '  else {',
      '    $stateFile = Join-Path $dir ".wallpaper_index"',
      '    $i = 0',
      '    if (Test-Path -LiteralPath $stateFile) {',
      '      $raw = (Get-Content -LiteralPath $stateFile -Raw -ErrorAction SilentlyContinue)',
      '      if ($raw) { $raw = $raw.Trim(); if ($raw -match "^\\d+$") { $i = [int]$raw } }',
      '    }',
      '    $targetIndex = ($i + 1) % $files.Count',
      '  }',
      '}',
      '$path = Join-Path $dir $files[$targetIndex]',
      'if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { exit 1 }',
      'Add-Type -TypeDefinition @"',
      'using System;',
      'using System.Runtime.InteropServices;',
      'namespace WallpaperStudioRunner {',
      '  public static class Api {',
      '    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]',
      '    public static extern bool SystemParametersInfo(uint uiAction, uint uiParam, string pvParam, uint fWinIni);',
      '  }',
      '}',
      '"@',
      '$key = "HKCU:\\Control Panel\\Desktop"',
      "Set-ItemProperty -LiteralPath $key -Name WallpaperStyle -Value '10'",
      "Set-ItemProperty -LiteralPath $key -Name TileWallpaper -Value '0'",
      'if (-not [WallpaperStudioRunner.Api]::SystemParametersInfo(20, 0, $path, 3)) { exit 1 }',
      '$indexFile = Join-Path $dir ".wallpaper_index"',
      '$tmpIndex = "$indexFile.tmp"',
      'Set-Content -LiteralPath $tmpIndex -Value $targetIndex -Encoding ASCII',
      'Move-Item -LiteralPath $tmpIndex -Destination $indexFile -Force',
      'if (($consumedPriority -or $usedResume) -and $rotation) {',
      '  if ($consumedPriority) { $rotation.pendingPriority = @($pending) }',
      '  if ($usedResume) { $rotation.resumeAfter = $null }',
      '  $rotation | Add-Member -NotePropertyName lastPlayed -NotePropertyValue $files[$targetIndex] -Force',
      '  $rotation | Add-Member -NotePropertyName lastPlayedAt -NotePropertyValue ([DateTime]::UtcNow.ToString("o")) -Force',
      '  $json = $rotation | ConvertTo-Json -Depth 5 -Compress',
      '  $tmpState = "$statePath.tmp"',
      '  [System.IO.File]::WriteAllText($tmpState, $json, (New-Object System.Text.UTF8Encoding($false)))',
      '  Move-Item -LiteralPath $tmpState -Destination $statePath -Force',
      '}',
      '',
    ].join('\r\n');
  }

  /** Write the hidden bundled runner that understands priority batches. */
  async writeRunnerFiles() {
    const runtimeDir = path.join(this.dataDir, 'runtime');
    await fs.mkdir(runtimeDir, { recursive: true });
    const runner = path.join(runtimeDir, 'wallpaper_studio_rotate.ps1');
    const launcher = path.join(runtimeDir, 'wallpaper_studio_rotate.vbs');
    await fs.writeFile(runner, this.runnerScript(), 'utf8');
    const escapedRunner = runner.replaceAll('"', '""');
    const vbs = [
      'Set sh = CreateObject("WScript.Shell")',
      `sh.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ""${escapedRunner}""", 0, False`,
      '',
    ].join('\r\n');
    await fs.writeFile(launcher, vbs, 'ascii');
    return { runner, launcher };
  }

  /**
   * Point an existing task at the bundled priority-aware runner without
   * changing its triggers, interval, or principal. If no task exists, only
   * writes the runner files; adding images must not enable rotation by itself.
   */
  async ensureManagedRunner() {
    const { launcher } = await this.writeRunnerFiles();
    const platform = await this.readState();
    if (!platform.task?.exists) return { taskExists: false, managedRunner: false };
    if (!platform.task.managedRunner) {
      const script = [
        "$ErrorActionPreference = 'Stop'",
        "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
        `$name = ${psLiteral(this.taskName)}`,
        `$argument = ${psLiteral(`"${launcher}"`)}`,
        "$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument $argument",
        'Set-ScheduledTask -TaskName $name -Action $action -ErrorAction Stop | Out-Null',
      ].join('\n');
      await this.powershell(script);
    }
    const check = await this.readState();
    if (!check.task?.managedRunner) throw new Error('已尝试切换轮换脚本，但计划任务没有指向新的优先轮播脚本。');
    return { taskExists: true, managedRunner: true };
  }

  /** Create (or replace) the per-user task and its hidden bundled runner. */
  async ensureTask(minutes) {
    const { launcher } = await this.writeRunnerFiles();
    const action = `wscript.exe "${launcher}"`;
    await run('schtasks.exe', ['/Create', '/TN', this.taskName, '/TR', action, '/SC', 'MINUTE', '/MO', String(minutes), '/F', '/RL', 'LIMITED'], this.timeoutMs);
    const check = await this.readState();
    if (!check.task?.exists) throw new Error('已调用计划任务创建命令，但没有查到新任务。');
    if (!check.task.managedRunner) throw new Error('新计划任务没有指向插件自带的轮换脚本。');
    const enabledScript = [
      "$ErrorActionPreference = 'Stop'",
      `$name = ${psLiteral(this.taskName)}`,
      'Enable-ScheduledTask -TaskName $name -ErrorAction Stop | Out-Null',
    ].join('\n');
    await this.powershell(enabledScript);
  }
}
