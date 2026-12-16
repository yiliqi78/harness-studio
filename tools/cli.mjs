#!/usr/bin/env node
// Harness Studio Unified CLI (Node >= 22, zero dependencies)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  initStarterWorkspace,
  loadCatalog,
  loadConfig,
  saveConfig,
  resolveConfigPath,
  resolveStudioHome,
} from '../plugin/src/config.mjs';
import {
  detectPeerThemePlugins,
  exportFeedbackFile,
  formatDiagnosticMarkdown,
  runDoctor,
} from '../plugin/src/doctor.mjs';
import { launchAntigravity } from '../plugin/src/launcher.mjs';
import { checkUpdate, performUpdate } from '../plugin/src/updater.mjs';

const require = createRequire(import.meta.url);
const themeStore = require('../shared/runtime/theme-store.cjs');
const themeRegistry = require('../shared/themes/registry.js');

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function readFlagOption(name) {
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (token === name) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        return { present: true, value: '', missing: true };
      }
      return { present: true, value: next, missing: false };
    }
    if (token.startsWith(`${name}=`)) {
      return { present: true, value: token.slice(name.length + 1), missing: false };
    }
  }
  return { present: false, value: '', missing: false };
}

function flagValue(name) {
  const opt = readFlagOption(name);
  return opt.present && !opt.missing ? opt.value : '';
}

function hasFlag(name) {
  return args.includes(name);
}

function findUnknownArgs(allowedBoolFlags, allowedValueFlags) {
  const unknown = [];
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (allowedBoolFlags.has(token)) continue;
    if (allowedValueFlags.has(token)) {
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) i += 1;
      continue;
    }
    if (token.startsWith('--') && token.includes('=')) {
      const name = token.slice(0, token.indexOf('='));
      if (allowedValueFlags.has(name)) continue;
    }
    unknown.push(token);
  }
  return unknown;
}

async function main() {
  if (cmd === 'launch') {
    const jsonOut = hasFlag('--json');
    const portOpt = readFlagOption('--port');
    const emitLaunchErr = (message, action = 'invalid_args') => {
      if (jsonOut) {
        console.log(JSON.stringify({ ok: false, action, message }, null, 2));
      } else {
        console.error(`\n[launch 错误] ${message}\n`);
      }
      process.exit(1);
    };
    const unknown = findUnknownArgs(new Set(['--dry-run', '--restart', '--json']), new Set(['--port']));
    if (unknown.length > 0) {
      emitLaunchErr(`未知参数：${unknown.join(', ')}（可用参数：--dry-run、--restart、--port <N>、--json）。`);
      return;
    }
    if (portOpt.present && (portOpt.missing || portOpt.value === '')) {
      emitLaunchErr('--port 需要指定端口号（0–65535，0 表示自动分配空闲端口）。');
      return;
    }
    let res;
    try {
      res = await launchAntigravity({
        dryRun: hasFlag('--dry-run'),
        restart: hasFlag('--restart'),
        port: portOpt.present ? portOpt.value : 0,
      });
    } catch (err) {
      emitLaunchErr(err?.message || String(err));
      return;
    }
    if (jsonOut) {
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
      return;
    }
    const tag = res.dryRun ? '[DRY-RUN]' : res.ok ? '[OK]' : '[提示]';
    console.log(`\n${tag} ${res.message}`);
    if (res.launchCmd?.display && (res.dryRun || !res.ok)) {
      console.log(`       命令：${res.launchCmd.display}`);
    }
    console.log('');
    if (!res.ok) process.exit(1);
    return;
  }

  if (cmd === 'doctor') {
    const report = await runDoctor();
    if (hasFlag('--json')) {
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    console.log(`\nHarness Studio 本地环境体检 · 适配度 ${report.score}/100（${report.gradeLabel}）\n`);
    for (const c of report.checks) {
      const icon = c.status === 'pass' ? '[OK]' : c.status === 'warn' ? '[WARN]' : '[FAIL]';
      console.log(`  ${icon} ${c.title}: ${c.detail}`);
      if (c.fix) console.log(`       -> ${c.fix}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'diagnostic') {
    const report = await runDoctor();
    if (hasFlag('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDiagnosticMarkdown(report));
    }
    return;
  }

  if (cmd === 'feedback') {
    const report = await runDoctor();
    const res = exportFeedbackFile(report, {
      category: flagValue('--type') || '体验建议',
      summary: flagValue('--title') || '',
      detail: flagValue('--detail') || '',
      outPath: flagValue('--out') || '',
    });
    if (hasFlag('--json')) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`\n已生成脱敏反馈包（无需 GitHub 账号）：${res.displayPath}`);
      console.log('可直接将该文件拖进飞书/微信群发给维护者，或复制内容提交 Issue。\n');
    }
    return;
  }

  if (cmd === 'update') {
    const checkOnly = hasFlag('--check');
    const dryRun = hasFlag('--dry-run');
    const res = checkOnly ? checkUpdate() : performUpdate({ dryRun });
    if (hasFlag('--json')) {
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
      return;
    }
    if (!res.ok) {
      console.error(`\n[更新未执行] ${res.error}\n`);
      process.exit(1);
    }
    if (checkOnly) {
      if (!res.hasUpdate) {
        console.log(`\nHarness Studio 已是最新版本（v${res.version} @ ${res.localSha}）。\n`);
      } else {
        console.log(`\n发现新版本：当前 ${res.localSha} -> 远端 ${res.remoteSha}（落后 ${res.behind} 个提交）`);
        if (res.pendingCommits?.length) {
          console.log('\n待更新内容：');
          for (const line of res.pendingCommits.slice(0, 10)) console.log(`  - ${line}`);
        }
        console.log(`\n生效预判：${res.impact?.reloadHint || ''}`);
        console.log('运行 harness-studio update 即可一键安全升级。\n');
      }
      return;
    }
    console.log(`\n${res.message}`);
    if (res.pendingCommits?.length) {
      console.log('\n包含提交：');
      for (const line of res.pendingCommits.slice(0, 10)) console.log(`  - ${line}`);
    }
    if (res.impact?.reloadHint) {
      console.log(`\n生效提示：${res.impact.reloadHint}`);
    }
    console.log('');
    return;
  }

  if (cmd === 'status') {
    const catalog = loadCatalog();
    const cfg = loadConfig();
    const report = await runDoctor();
    const themeState = themeStore.readThemeState({ autoPersistMigration: false });
    const overrideIds = Object.keys(themeState.overrides || {});
    console.log(`\nHarness Studio v${catalog.version}`);
    console.log(`配置文件: ${resolveConfigPath()}`);
    console.log(`主题文件: ${themeStore.resolveThemePath()}`);
    console.log(`当前主题: ${themeState.global.enabled ? themeRegistry.formatSelectionLabel(themeState.global) : '仅跟随宿主（已停用宿主主题）'}${overrideIds.length ? ` · 单模块覆盖: ${overrideIds.join(', ')}` : ''}`);
    console.log(`工作区:   ${cfg.workspaceDir}`);
    console.log(`用户称呼: ${cfg.userName} · 助手称呼: ${cfg.assistantName}`);
    console.log(`适配评分: ${report.score}/100 (${report.gradeLabel})\n`);
    console.log('模块状态:');
    const occupiedMods = [];
    for (const mod of catalog.modules) {
      const on = Boolean(cfg.enabledModules[mod.id]);
      const pInfo = report.portStatus[mod.id];
      const displayPort = pInfo?.port || mod.port;
      let portLabel = '未监听';
      if (pInfo?.state === 'online' || (pInfo?.listening && pInfo?.state !== 'occupied')) {
        portLabel = '在线';
      } else if (pInfo?.state === 'occupied') {
        portLabel = pInfo.service ? `端口被 ${pInfo.service} 占用` : '端口被其他进程占用';
        occupiedMods.push({ id: mod.id, port: displayPort, service: pInfo.service });
      }
      const portStr = displayPort ? `:${displayPort} (${portLabel})` : '(纯前端联动)';
      const conflict = report.conflicts.find((c) => c.moduleId === mod.id);
      const conflictStr = conflict ? ' [检测到独立旧插件]' : '';
      console.log(`  [${on ? 'ON ' : 'OFF'}] ${mod.id.padEnd(18)} ${mod.name.padEnd(6)} ${portStr}${conflictStr}`);
    }
    if (occupiedMods.length > 0) {
      const desc = occupiedMods.map((m) => `${m.id}(:${m.port})`).join('、');
      console.log(`\n[提示] 端口冲突：${desc} 被非目标进程占用（服务身份核验未通过），请排查占用进程后重启 Antigravity。`);
    }
    const cdpCheck = report.checks.find((c) => c.id === 'antigravity_cdp');
    if (cdpCheck && cdpCheck.status !== 'pass') {
      console.log(`\n[提示] 图形面板通道（CDP）：${cdpCheck.detail}`);
      if (cdpCheck.fix) console.log(`       -> ${cdpCheck.fix}`);
    }
    if (report.peerThemes?.length) {
      console.log(`\n[提示] 检测到已收编的独立皮肤插件：${report.peerThemes.map((p) => p.dir).join('、')}`);
      console.log('       可运行 harness-studio cleanup-legacy-themes --apply 安全归档停用，避免重复注入。');
    }
    console.log('');
    return;
  }

  if (cmd === 'theme') {
    const sub = args[1] || 'status';
    if (sub === 'status') {
      const state = themeStore.readThemeState({ autoPersistMigration: false });
      if (hasFlag('--json')) {
        console.log(JSON.stringify(state, null, 2));
        return;
      }
      console.log(`\n统一主题状态（${themeStore.resolveThemePath()}）`);
      console.log(`  宿主开关: ${state.global.enabled ? '已开启' : '已停用'}`);
      console.log(`  全局主题: ${themeRegistry.formatSelectionLabel(state.global)} (family=${state.global.family}, variant=${state.global.variant}, appearance=${state.global.appearance})`);
      if (state.global.accent) console.log(`  强调色:   ${state.global.accent}`);
      const ovKeys = Object.keys(state.overrides || {});
      if (ovKeys.length === 0) {
        console.log('  单模块覆盖: 无（全部模块跟随全局）');
      } else {
        console.log('  单模块覆盖:');
        for (const k of ovKeys) {
          console.log(`    - ${k}: ${themeRegistry.formatSelectionLabel(state.overrides[k])}`);
        }
      }
      console.log('');
      return;
    }
    if (sub === 'set') {
      const family = args[2];
      if (!family || !themeRegistry.PACKS[family]) {
        console.error('请指定有效主题家族：suite | archive | mochi');
        process.exit(1);
      }
      const nextArg = args[3] && !args[3].startsWith('--') ? args[3] : '';
      const appearance = flagValue('--appearance') || '';
      const accent = flagValue('--accent') || '';
      const frost = flagValue('--frost') || '';
      const moduleId = flagValue('--module') || '';
      const sel = { family };
      if (nextArg) sel.variant = nextArg;
      if (appearance) sel.appearance = appearance;
      if (accent) sel.accent = accent;
      if (frost) sel.options = { frost };
      const next = moduleId
        ? themeStore.setModuleOverride(moduleId, sel, { updatedBy: 'cli' })
        : themeStore.setGlobalTheme(sel, { updatedBy: 'cli', clearOverrides: true });
      if (hasFlag('--json')) {
        console.log(JSON.stringify(next, null, 2));
      } else {
        console.log(moduleId
          ? `已将模块 ${moduleId} 皮肤设为：${themeRegistry.formatSelectionLabel(next.overrides[moduleId])}`
          : `已将全局主题切换为：${themeRegistry.formatSelectionLabel(next.global)}（所有模块联动更新）`);
      }
      return;
    }
    if (sub === 'reset') {
      const moduleId = flagValue('--module') || '';
      const next = moduleId
        ? themeStore.setModuleOverride(moduleId, null, { updatedBy: 'cli' })
        : themeStore.setGlobalTheme({ family: 'suite', variant: 'spring', appearance: 'auto', accent: '' }, { updatedBy: 'cli', clearOverrides: true });
      if (hasFlag('--json')) {
        console.log(JSON.stringify(next, null, 2));
      } else {
        console.log(moduleId
          ? `已恢复模块 ${moduleId} 跟随全局主题。`
          : `已重置全局主题为默认「春带彩」，并清空所有单模块覆盖。`);
      }
      return;
    }
    console.error('用法：harness-studio theme [status | set <suite|archive|mochi> [variant] [--appearance auto|light|dark] [--accent #hex] [--module ID] | reset [--module ID]]');
    process.exit(1);
  }

  if (cmd === 'cleanup-legacy-themes') {
    const apply = hasFlag('--apply');
    const pluginsRoot = path.join(os.homedir(), '.gemini', 'config', 'plugins');
    const targets = ['tiny-mochi', 'agy-harness-os', 'harness-theme'];
    const found = targets
      .map((name) => ({ name, fullPath: path.join(pluginsRoot, name) }))
      .filter((item) => {
        try { return Boolean(fs.lstatSync(item.fullPath)); } catch { return false; }
      });

    if (found.length === 0) {
      const out = { ok: true, applied: false, archived: [], message: '未检测到旧版独立皮肤插件，无需清理。' };
      if (hasFlag('--json')) console.log(JSON.stringify(out, null, 2));
      else console.log(`\n${out.message}\n`);
      return;
    }

    const archiveBase = path.join(resolveStudioHome(), 'archived-plugins');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const plan = found.map((item) => ({
      name: item.name,
      from: item.fullPath,
      to: path.join(archiveBase, `${item.name}-${stamp}`),
    }));

    if (!apply) {
      if (hasFlag('--json')) {
        console.log(JSON.stringify({ ok: true, dryRun: true, plan }, null, 2));
      } else {
        console.log('\n[预演模式] 检测到以下已收编的独立皮肤插件：');
        for (const p of plan) {
          console.log(`  - ${p.name}: ${p.from}`);
          console.log(`    将安全归档至 -> ${p.to}`);
        }
        console.log('\n确认执行请运行：harness-studio cleanup-legacy-themes --apply');
        console.log('（归档前会自动迁移旧皮肤偏好到 ~/.harness-studio/theme.json，且保留完整目录可随时回滚）\n');
      }
      return;
    }

    // 归档前先读取一次确保旧版偏好已落盘到 ~/.harness-studio/theme.json
    themeStore.readThemeState({ autoPersistMigration: true });
    fs.mkdirSync(archiveBase, { recursive: true });
    const archived = [];
    for (const p of plan) {
      fs.renameSync(p.from, p.to);
      archived.push(p);
    }
    if (hasFlag('--json')) {
      console.log(JSON.stringify({ ok: true, applied: true, archived }, null, 2));
    } else {
      console.log('\n已完成旧皮肤插件安全归档（重启 Antigravity 后彻底生效）：');
      for (const p of archived) {
        console.log(`  - ${p.name} -> ${p.to}`);
      }
      console.log('');
    }
    return;
  }

  if (cmd === 'enable' || cmd === 'disable') {
    const target = args[1];
    const catalog = loadCatalog();
    const valid = catalog.modules.map((m) => m.id);
    if (!target || !valid.includes(target)) {
      console.error(`请指定有效模块 ID：${valid.join(', ')}`);
      process.exit(1);
    }
    const enabled = cmd === 'enable';
    const next = saveConfig({ enabledModules: { [target]: enabled }, onboardingCompleted: true });
    console.log(`已${enabled ? '启用' : '停用'}模块 ${target}（配置已写入 ${resolveConfigPath()}）`);
    if (hasFlag('--json')) console.log(JSON.stringify(next, null, 2));
    return;
  }

  if (cmd === 'init-workspace') {
    const dir = flagValue('--dir') || loadConfig().workspaceDir;
    const res = initStarterWorkspace(dir);
    console.log(`工作区基座已就绪：${res.workspaceDir}（新建 ${res.createdCount} 个模板文件）`);
    return;
  }

  if (cmd === 'config') {
    const unknown = findUnknownArgs(new Set(), new Set(['--workspace', '--user-name', '--assistant-name', '--python-path']));
    if (unknown.length > 0) {
      console.error(`未知参数：${unknown.join(', ')}（可用参数：--workspace、--user-name、--assistant-name、--python-path）。`);
      process.exit(1);
    }
    const cfg = loadConfig();
    const updates = {};
    const wsOpt = readFlagOption('--workspace');
    const userOpt = readFlagOption('--user-name');
    const asstOpt = readFlagOption('--assistant-name');
    const pyOpt = readFlagOption('--python-path');
    for (const [flag, opt] of [
      ['--workspace', wsOpt],
      ['--user-name', userOpt],
      ['--assistant-name', asstOpt],
    ]) {
      if (opt.present && (opt.missing || !opt.value.trim())) {
        console.error(`参数 ${flag} 缺少有效值。`);
        process.exit(1);
      }
    }
    if (pyOpt.present && pyOpt.missing) {
      console.error('参数 --python-path 缺少路径值（若需清空请传 --python-path ""）。');
      process.exit(1);
    }
    if (wsOpt.present) updates.workspaceDir = wsOpt.value;
    if (userOpt.present) updates.userName = userOpt.value;
    if (asstOpt.present) updates.assistantName = asstOpt.value;
    if (pyOpt.present) updates.pythonPath = pyOpt.value;
    if (Object.keys(updates).length > 0) {
      const next = saveConfig(updates);
      console.log(JSON.stringify(next, null, 2));
    } else {
      console.log(JSON.stringify(cfg, null, 2));
    }
    return;
  }

  console.log(`Harness Studio CLI

用法:
  harness-studio doctor [--json]               检测本地 Antigravity 环境与适配度
  harness-studio launch [--dry-run] [--restart] [--port N]
                                               带 CDP 调试端口一键启动/重启 Antigravity 桌面端
  harness-studio status                        查看当前配置、统一主题与 7 个模块状态
  harness-studio theme [status|set|reset]      查看、切换或重置全局/单模块统一主题
  harness-studio cleanup-legacy-themes [--apply]  安全归档已收编的独立皮肤插件（tiny-mochi / agy-harness-os）
  harness-studio update [--check] [--dry-run]  检查或一键更新 Harness Studio 到最新版
  harness-studio enable <module-id>            启用指定模块
  harness-studio disable <module-id>           停用指定模块
  harness-studio init-workspace [--dir PATH]   初始化 Harness 角色工程工作区基座
  harness-studio diagnostic [--json]           生成脱敏诊断包（用于提 GitHub Issue）
  harness-studio feedback [--title T] [--out]  导出脱敏反馈文件（免 GitHub 账号发群用）
  harness-studio config [--workspace PATH] [--user-name NAME] [--assistant-name NAME] [--python-path PATH]
`);
}

main().catch((err) => {
  console.error('[harness-studio] error:', err?.message || err);
  process.exit(1);
});
