/** neko-memory - perf logs & cleanup (split from index.ts, 2026-12). */

import type { Context } from '@deepseek-ai/cordis'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { backupMemoryDb, closeAllDbs, getDb, memoryDbPath } from '../db.js'
import { runBackups } from '../backup.js'
import { parseModelSpec, REFLECT_DELEGATE_MARKER, REFLECT_DONE_DELEGATE_MARKER, DREAM_DELEGATE_MARKER, type AgentOptionsSpec } from '../delegate.js'
import { CONFIG_DEFAULTS } from '../defaults.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from '../home-dir.js'
import { ensureV0SessionsMigrated } from '../migrate-v0.js'

import {
  abortDream,
  advanceDream,
  DEFAULT_RULES_REVIEW_DAYS,
  DREAM_MARKER,
  dreamCommandDefinition,
  dreamTool,
  disposeDreamHeartbeats,
  handleMemoryTurnFailure,
  noteActivity,
  registerLiveAgent,
  scheduleDream,
  sendMemoryTurn,
  setDiaryFile,
  shortSessionId,
  type DreamConfig,
} from '../dream.js'
import { buildHitInjection, buildInjection, buildReinjection, clearReinjectPending, isReinjectPending, markAccessed, markReinjectPending, markSearched, pushRecent, readProjectQueried, readSeen, readInjected, releaseSeen, setLastSay, takePending } from '../inject.js'
import { tokenize, 太常见 } from '../bm25.js'
import type { Level } from '../db.js'
import { 入库日志 } from '../chunks.js'
import { 找会话文件 } from '../recall.js'
import { auditMemories } from '../tree.js'
import { migrateLegacy } from '../migrate.js'
import { buildReflectMessage, consecutiveToolSteps, PLUGIN_SOURCE, REFLECT_MARKER, scanTurn } from '../reflect.js'
import { isNekoSource } from '../source.js'
import { registerMemoryTools, setMemoryToolGate } from '../tools.js'
import { authGate, connectionAuthOf } from '../auth-gate.js'
import { resolveSlotText, setPromptLang } from '../prompt-loader.js'
import {
  enableWorkspaceTrust,
  hasExternalNoticeShown,
  isUntrustedMemoryWorkspace,
  markExternalNoticeShown,
  seedTrustedWorkspaces,
  trustCommandDefinition,
} from '../trust.js'
import { collectDreamStates, headerOf, DreamStateBroadcast, type PersistedSessionLike } from '../dream-signal.js'

// ── 性能诊断（perf.log，全局目录 activeHomeDir()；卡死时查数据） ─────────────
// 模块级计数器：模块只初始化一次；apply 每次执行 +1——若日志里 apply 编号异常
// 跳跃/重复，说明 apply 被多次调用（handler 叠加）。事件计数看事件吞吐。
export let applyCount = 0
export let evtCount = 0
export let perfBoot = Date.now()
export let lastPerfLog = Date.now()
export function noteApply(): number {
  applyCount += 1
  return applyCount
}

export function perf(msg: string): void {
  try {
    const file = join(activeHomeDir(), 'perf.log') // 动态取：全局目录热切换后下一笔即落新目录
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    /* 日志失败不阻塞 */
  }
}
/** 事件吞吐统计：每 5 秒落一条（同步追加，不阻塞）。 */
export function perfEvent(): void {
  evtCount++
  const now = Date.now()
  if (now - lastPerfLog >= 5000) {
    const elapsed = (now - perfBoot) / 1000
    perf(`evt total=${evtCount} elapsed=${elapsed.toFixed(1)}s rate=${(evtCount / Math.max(elapsed, 0.001)).toFixed(1)}/s`)
    lastPerfLog = now
  }
}

// ── 主目录日志清扫（48h 保留 + perf.log 大小轮转；用户拍板 2026-09-24） ──────
// 白名单精确点名，绝不 glob 目录——~/.neko-memory 下还住着 window-index.json、
// migrate-v0-state.json(.bak)、prompts/ 等非日志住户。判定用文件 mtime（append
// 天然维护，恒等于最后一行的时刻，零解析）；双实例共享本目录时，活跃实例持续
// 刷新 mtime，天然防误删活日志。单文件失败（占用/权限）静默跳过，下次启动再试。
// 2026-12-07 主人改口径：日志只存三天，三天以前的删掉（原来 48h 是按「多久没写」判）
export const LOG_RETENTION_MS = 3 * 24 * 60 * 60 * 1000
export const PERF_LOG_ROTATE_BYTES = 5 * 1024 * 1024
export const HOME_LOGS = ['perf.log', 'perf.log.old', 'settings-register-error.log', 'apply-error.log', 'settings-diag.log']
// 需要按大小轮转的日志（都是「只该用来定位当场问题、留一代就够」的诊断日志）
export const ROTATE_LOGS = ['perf.log', 'settings-diag.log']

/** 启动清扫：白名单日志距上次写入超 48h 的删除；perf.log 超 5MB 轮转成 .old
 *  （覆盖上一代，历史保一代）。只在 apply（启动/热重载）时跑——废弃日志只有
 *  进程都停了才会变老，下次启动清扫即完备；disabled 时不跑。dir/now 参数化供
 *  测试隔离（测试绝不触真实全局目录）。返回值交调用方落 perf，自身零副作用日志。 */
export function sweepHomeLogs(dir = activeHomeDir(), now = Date.now()): { swept: string[]; rotated: boolean } {
  const swept: string[] = []
  const cutoff = now - LOG_RETENTION_MS
  for (const name of HOME_LOGS) {
    if (!name.endsWith('.log')) continue // 防御断言：名单误配也只可能是 .log
    try {
      const file = join(dir, name)
      if (statSync(file).mtimeMs < cutoff) {
        unlinkSync(file)
        swept.push(name)
      }
    } catch {
      /* 不存在/占用/权限：跳过 */
    }
  }
  // 按行裁：日志一直在写、mtime 永远新鲜，单看 mtime 永远删不掉；
  // 超过保留期的行整段丢掉（轮转上限 5MB，启动时读一遍可忽略）。
  let trimmed = 0
  for (const name of ROTATE_LOGS) trimmed += 裁剪旧行(join(dir, name), cutoff)
  let rotated = false
  for (const name of ROTATE_LOGS) {
    try {
      const cur = join(dir, name)
      if (statSync(cur).size > PERF_LOG_ROTATE_BYTES) {
        renameSync(cur, join(dir, `${name}.old`)) // 覆盖上一代（MOVEFILE_REPLACE_EXISTING）
        rotated = true
      }
    } catch {
      /* 不存在（刚被 48h 清掉）/被另一实例占用：跳过，下次启动再轮转 */
    }
  }
  return { swept, rotated, trimmed }
}

/** 只留行首时间戳晚于 cutoff 的行；返回删掉的行数。行格式 `[ISO] msg`，
 *  没有时间戳的行（异常行）一律保留。文件不存在/读写失败返回 0。 */
export function 裁剪旧行(file: string, cutoff: number): number {
  try {
    const text = readFileSync(file, 'utf8')
    if (!text) return 0
    const keep: string[] = []
    let dropped = 0
    for (const line of text.split('\n')) {
      if (!line) continue
      const end = line.indexOf(']')
      const t = end > 1 ? Date.parse(line.slice(1, end)) : Number.NaN
      if (Number.isFinite(t) && t < cutoff) {
        dropped += 1
        continue
      }
      keep.push(line)
    }
    if (dropped === 0) return 0
    writeFileSync(file, keep.length ? keep.join('\n') + '\n' : '')
    return dropped
  } catch {
    return 0
  }
}

/** homeDirPresets 的启动期快照（模块加载时取一次；异常回空表——meta 缺席只损失
 *  设置页 radio 旁的预设路径显示，绝不弄崩插件加载）。 */
