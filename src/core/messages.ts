/** neko-memory - memory injection messages & system guide (split from index.ts, 2026-12). */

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

export interface MemorySourceMeta {
  kind: 'initial' | 'hit' | 'reinjection' | 'welcome'
  ids?: string[]
}

/** v0 会话格式兼容：MemorySourceMeta 编码为 sections 的保留节 __meta__。 */
export const META_SECTION_NAME = '__meta__'

export function encodeMetaSection(meta: MemorySourceMeta): { name: string; text: string } {
  return { name: META_SECTION_NAME, text: JSON.stringify(meta) }
}

/** 把动态记忆作为独立上下文消息交给模型，不改写人类 user 消息。 */
export function createMemorySnapshotMessage(text: string, meta: MemorySourceMeta): ReturnType<typeof createUserMessage> {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      ...PLUGIN_SOURCE,
      form: 'snapshot',
      sections: [encodeMetaSection(meta), { name: '长期记忆', text }],
    },
  })
}

/** 构造独立的插件通知消息（如首次语言引导），不改写人类 user 消息。
 *  notice form 按 dsh-llm ContextFormed 契约带 summary（折叠行一行摘要，≤120 字符）；
 *  不复用 source.memory 顶层字段（v0.24- 遗留形态，新消息只用 ContextFormed 声明的键），
 *  welcome 类一次性通知的元数据本就无消费者。 */
export function createMemoryNoticeMessage(text: string): ReturnType<typeof createUserMessage> {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      ...PLUGIN_SOURCE,
      form: 'notice',
      summary: boundContextSummary(text.replace(/\s+/g, ' ').trim()),
    },
  })
}

/**
 * 记忆系统静态手册 —— 挂进 system prompt（order 130 = 工具指南区间末尾，
 * 紧随各 tool:* 说明（100–116）之后，与工具说明列在一起）。
 * 文本恒定、不随会话变化 → 前缀稳定，KV 缓存友好；动态记忆内容（soul/user/
 * 导引/命中）仍走首条消息注入。文案与 tools.ts 的工具 schema 保持一致。
 */
/** system prompt 手册（文案外置 v0.19.0）：prompts/zh/system-guide.md，运行时读取——
 *  改 md 文件下一次 apply / 热重载后生效，无需改代码。文本恒定、不随会话变化 →
 *  前缀稳定，KV 缓存友好；动态记忆内容（soul/user/导引/命中）仍走首条消息注入。
 *  文案与 tools.md 的工具 schema 保持一致。
 */
export function getMemoryGuide(): string {
  return resolveSlotText('system-guide')
}
