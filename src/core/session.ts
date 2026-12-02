/** neko-memory - session event readers (split from index.ts, 2026-12). */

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

export interface SessionHeaderLike {
  cwd?: string
  id?: string
  parentSession?: unknown
  /** 子代理权威标记（dsh：origin === 'subagent'）；GUI fork 的会话只有 parentSession 无 origin。 */
  origin?: unknown
}

/** 工作区 = 会话 cwd（项目根）；目录名 projectDir 单独下传给各模块（防双拼）。 */
export function workspaceOfAgent(agent: { session?: { header?: SessionHeaderLike } }): string | null {
  const cwd = agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd.length > 0 ? cwd : null
}

export function sessionIdOfAgent(agent: { session?: { header?: SessionHeaderLike } }): string {
  const id = agent?.session?.header?.id
  return typeof id === 'string' && id.length > 0 ? id : 'unknown'
}

/**
 * 双版本会话事件读取：dsh 0.1.2-alpha.4 重构移除 Session.events 属性，
 * 改为 ownEvents() 方法（返回剔除 fork 继承前缀的本会话事件，与旧版
 * events 语义等价）；旧版仍是数组属性。探测函数形态优先，回退属性，
 * 两者都缺返回空数组（fail-closed：绝不抛 events is not iterable）。
 */
export function sessionEventsOf(session: { events?: readonly unknown[]; ownEvents?: () => readonly unknown[] } | undefined | null): readonly unknown[] {
  if (typeof session?.ownEvents === 'function') {
    const evs = session.ownEvents()
    return Array.isArray(evs) ? evs : []
  }
  const evs = session?.events
  return Array.isArray(evs) ? evs : []
}

/** 本 turn 是否为 dream 轮（事件流里存在 neko-memory 的 dream 指令消息）。 */
export function wasDreamTurn(events: readonly unknown[]): boolean {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as { type?: string; data?: { source?: { kind?: string; plugin?: string }; content?: Array<{ type?: string; text?: string }> } }
    if (e?.type === 'turn/start') break
    if (e?.type === 'user/message' && isNekoSource(e.data?.source)) {
      if ((e.data.content ?? []).some((b) => b.type === 'text' && b.text?.includes(DREAM_MARKER))) return true
    }
  }
  return false
}

/**
 * 当前 turn 是否为 neko-memory 的反思/梦境轮（换模型覆盖判定，agent/request 用）。
 * 判定口径与事件链的插件消息识别一致：最后一个 turn/start 之后的 user/message 帧，
 * source.kind !== 'user'（用户亲手发的消息绝不判 marker，防引用标记文本误伤）且
 * 文本含 [neko-memory-reflect] / [neko-memory-dream]。steer 指令消息在请求发出前
 * 已落 log（agent-loop：pre-step decision → append user/message → step/buildRequest），
 * 因此请求时判定读到的数据完备；轮次结束不再 steer，下个 turn 无 marker → 自动
 * 换回主模型，无需任何状态清理。
 */
export function isMemoryTaskTurn(events: readonly unknown[]): boolean {
  let startIdx = -1
  for (let i = events.length - 1; i >= 0; i--) {
    if ((events[i] as { type?: string })?.type === 'turn/start') {
      startIdx = i
      break
    }
  }
  if (startIdx < 0) return false
  for (let i = startIdx; i < events.length; i++) {
    const e = events[i] as { type?: string; data?: { source?: { kind?: string }; content?: Array<{ type?: string; text?: string }> } }
    if (e?.type !== 'user/message') continue
    if (e.data?.source?.kind === 'user') continue
    const text = (e.data?.content ?? [])
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text ?? '')
      .join(' ')
    if (text.includes(REFLECT_MARKER) || text.includes(DREAM_MARKER)) return true
  }
  return false
}

/** 最近一个 turn/end 的 reason.kind（aborted/interrupted 表示用户停止，不反思不推进）。 */
export function lastTurnEndReason(events: readonly unknown[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as { type?: string; data?: { reason?: { kind?: string } } }
    if (e?.type === 'turn/start') break
    if (e?.type === 'turn/end' && typeof e.data?.reason?.kind === 'string') return e.data.reason.kind
  }
  return null
}

