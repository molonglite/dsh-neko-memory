/** neko-memory - HTTP route helpers (split from index.ts, 2026-12). */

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
import { windowIndex, persistWindowIndex } from './window-index.js'

/** 统一 JSON 响应（路由用）。 */
export function writeJson(res: unknown, status: number, body: unknown): void {
  try {
    const r = res as { writeHead?: (code: number, headers: Record<string, string>) => void; end?: (chunk?: string) => void }
    r.writeHead?.(status, { 'content-type': 'application/json' })
    r.end?.(JSON.stringify(body))
  } catch {
    /* 响应失败不抛 */
  }
}

/** 读 POST JSON body（64KB 上限；空 body = {}）。 */
export function readJsonBody(req: unknown, maxBytes = 65_536): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const r = req as { on?: (ev: string, cb: (chunk?: unknown) => void) => void }
    const chunks: Buffer[] = []
    let size = 0
    // destroy 之后 error/close 还会回调，用一个标志把后续回调全挡掉：谁先谁算数，
    // 免得同一个请求被 reject 两次或 end 之后再 resolve。
    let settled = false
    r.on?.('data', (chunk: Buffer | string) => {
      if (settled) return
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buf.length
      if (size > maxBytes) {
        // 超限直接掐断连接：光 reject 的话请求流还在继续灌数据（慢速大包能一直占着
        // socket）。destroy 后由 error/close 兜底，caller 只会拿到这一个 reject。
        settled = true
        ;(req as { destroy?: () => void }).destroy?.()
        reject(new Error('request body too large'))
        return
      }
      chunks.push(buf)
    })
    r.on?.('end', () => {
      if (settled) return
      settled = true
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
    r.on?.('error', (e: unknown) => {
      if (settled) return
      settled = true
      reject(e instanceof Error ? e : new Error(String(e)))
    })
  })
}

/**
 * 解析会话 → 工作区：先查 windowIndex（模块级 sid→cwd 索引，apply 时已从
 * 文件+windows 表恢复）；查不到再用 sessionPersistence.list() 按 cwd 兜底
 * （覆盖从未产生过事件的全新会话），命中顺手回填索引。
 * 都找不到返回 null（该会话不属于任何已知工作区，无法定位其记忆库）。
 */
export async function resolveWorkspaceForSession(ctx: Context, sessionId: string): Promise<string | null> {
  const direct = windowIndex.get(sessionId)
  if (typeof direct === 'string' && direct.length > 0) return direct
  try {
    const sp = (ctx as { get?: (name: string) => unknown }).get?.('sessionPersistence') as
      | { list?: () => Promise<ReadonlyArray<PersistedSessionLike>> }
      | undefined
    const sessions = typeof sp?.list === 'function' ? await sp.list() : []
    // 双版本形状（2026-09-10）：0.1.2- 扁平 SessionHeader / 0.1.3+ Snapshot{header}，headerOf 统一取。
    const hit = sessions.map(headerOf).find((h) => h.id === sessionId)
    if (hit && typeof hit.cwd === 'string' && hit.cwd.length > 0) {
      windowIndex.set(sessionId, hit.cwd)
      persistWindowIndex()
      return hit.cwd
    }
  } catch {
    /* sessionPersistence 不可用 */
  }
  return null
}
