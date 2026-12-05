/** neko-memory - window index (sessionId -> workspace) (split from index.ts, 2026-12). */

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
import { 脚印行 } from './footprint.js'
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

// ── 模块级窗口索引（sessionId → workspace） ────────────────────────────────
// 持久化到全局目录（activeHomeDir()）/window-index.json：热重载/重启会重置模块级
// Map，若不恢复则旧窗口（reload 后无新事件）从 dream 检查中失联——有记忆也不 dream。
// 恢复后 agent 经 ctx.agents（AgentRegistry，harness 进程级）获取，不受插件 reload 影响。

export const windowIndex = new Map<string, string>()

/** apply 时恢复窗口索引：①文件（上次落盘）→ workspace 集合；②每个已知 workspace
 *  的 windows 表（DB 持久化，含 reload 前全部窗口）补全——旧窗口（reload 后无新
 *  事件、文件里没有）也能恢复，不会从 dream 检查中失联。indexFile 缺省动态取当前
 *  全局目录——热切换目录后重调本函数即可把新目录的账本 merge 进内存。 */
export function loadWindowIndex(dir = '.neko-memory', indexFile = join(activeHomeDir(), 'window-index.json')): void {
  脚印行('start window-index.load')
  const workspaces = new Set<string>()
  try {
    const merged = JSON.parse(readFileSync(indexFile, 'utf8')) as Record<string, unknown>
    for (const [sid, ws] of Object.entries(merged)) {
      if (typeof ws === 'string' && ws.length > 0) {
        windowIndex.set(sid, ws)
        workspaces.add(ws)
      }
    }
  } catch {
    /* 无文件/损坏 */
  }
  for (const ws of workspaces) {
    // 已删除的工作区不复活（issue #27）：目录没了、或从未建过库的，一律跳过——
    // 绝不为「恢复索引」新建目录或空库（collectDreamStates / skip-dreams 同款守卫）。
    // json 里的 sid→workspace 映射不受影响（上面已恢复），只是不去打开它的库。
    if (!existsSync(ws) || !existsSync(memoryDbPath(ws, dir))) continue
    try {
      for (const w of getDb(ws, dir).listWindows()) {
        if (typeof w.workspace === 'string' && w.workspace.length > 0) windowIndex.set(w.session_id, w.workspace)
      }
    } catch {
      /* 该 workspace 库不可用：跳过 */
    }
  }
  脚印行('end   window-index.load')
}

/** 窗口索引落盘（读-合并-写，低频事件驱动；失败不阻塞）。 */
export function persistWindowIndex(): void {
  const indexFile = join(activeHomeDir(), 'window-index.json')
  try {
    mkdirSync(dirname(indexFile), { recursive: true })
    let merged: Record<string, string> = {}
    try {
      merged = JSON.parse(readFileSync(indexFile, 'utf8')) as Record<string, string>
    } catch {
      /* 首次写入 */
    }
    for (const [sid, ws] of windowIndex) merged[sid] = ws
    writeFileSync(indexFile, JSON.stringify(merged), 'utf8')
  } catch {
    /* 持久化失败不阻塞 */
  }
}
