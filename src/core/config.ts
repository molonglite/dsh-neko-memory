/** neko-memory - config schema & resolution (split from index.ts, 2026-12). */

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

export function homeDirPresetsDefault(): Record<string, string> {
  try {
    return homeDirPresets()
  } catch {
    return {}
  }
}

export const config = z.object({
  /** 总开关：false 时注入、反思、工具全部停用。 */
  enabled: z.boolean().default(true),
  /** 记忆目录（相对工作区）。 */
  projectDir: z.string().default('.neko-memory'),
  /** 全局目录（实例级数据家：日志/window-index/prompts 覆盖层/migrate 状态）。
   *  'default'=平台用户主目录 | 'dsh-storage'=<DSH home>/storages/neko-memory |
   *  'plugin-root'=<插件根>/storage | 绝对路径=自定义。''/缺省=默认。
   *  变更即自动迁移旧目录内容（同盘移动/跨盘复制，旧目录绝不自动删）。 */
  homeDir: z.string().required(false),
  /** homeDirPresets（只读 meta，非配置）：三个全局目录预设的实际落点，设置页
   *  radio 旁显示。0.1.7 的 base 视图 = 宿主 resolveConfig(inherited) 后按 schema
   *  键投影——不在 schema 声明的键宿主永远剥掉，cordis.patch.yml 通道也走不通
   * （patch config 会撞设置写入的全等比对死锁，2026-09-25 实证），所以只能住进
   *  schema 默认值，由官方深填机带进 base/value 两视图。默认值在 schema 构建时
   *  取一次：预设落点因机器/安装位置而异、进程内不变（热切换只改 active，不改
   *  预设定义）。不进 CONFIG_DEFAULTS——「恢复默认」绝不能把它当字段写进 user 层；
   *  它也不是设置页 FieldSpec，页面与 resolveConfig 都不读它。 */
  homeDirPresets: z.dict(z.string()).default(homeDirPresetsDefault()),
  /** 关键词命中条数上限（fact/lesson/rules/topic 短条目，每条用户消息命中注入）。 */
  hitTopK: z.number().min(0).max(10).default(3),
  /** 导引标题截断长度。 */
  titleMax: z.number().min(10).max(200).default(40),
  /** 是否在 ReAct 任务结束后自动注入反思。 */
  reflect: z.boolean().default(true),
  /** 单任务内连续工具 step 达到该值才在结束时触发反思（用户拍板：react ≥7 轮）。 */
  reflectTurns: z.number().min(1).max(50).default(7),
  /** 首次打开库时自动迁移旧 PROJECT.md。 */
  autoMigrate: z.boolean().default(true),
  /** prompt 语言（prompts/<lang>/ 语言包目录名）：决定注入/反思/dream 文案、工具
   *  描述与 BM25 分词的语言。**首次使用建议显式配置**——记忆条目语言必须与 BM25
   *  关键词语言一致，否则检索匹配率崩（详见 README）。zh=内置默认；en 等社区语言包
   *  放 lib/prompts/（随包）或 homedir/.neko-memory/prompts/（实例覆盖，可只覆盖部分槽位）。
   *  不设置（undefined）：运行时按 zh 跑，且插件生效后的第一条真实用户消息会注入
   *  「首次设置」引导任务（AI 判断用户语言并完成配置，每会话至多提醒一次）。 */
  promptLang: z.string().required(false),
  /** 空闲整理（dream）。 */
  dream: z
    .object({
      enabled: z.boolean().default(true),
      /** 窗口空闲多少分钟后允许 dream（用户拍板 2026-08-19：3 小时）。 */
      idleMinutes: z.number().min(1).default(180),
      /** 抑制时段（目标时区，"HH:MM" 起止）：这些时段内不触发 dream。 */
      suppressWindows: z
        .array(z.object({ start: z.string(), end: z.string() }))
        .default([{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }]),
      /** 每个抑制时段开始前追加的不触发分钟数（峰时前 15 分钟也不触发）。 */
      suppressLeadMinutes: z.number().min(0).max(120).default(15),
      checkMinutes: z.number().min(1).default(15),
      // 用户系统是美区时间（隐私设置），抑制时段按中国时区计算
      timeZone: z.string().default('Asia/Shanghai'),
      /** rules 防 churn（测评 2026-08-25）：updated_at 距今超该天数的稳定准则不进 dream 第 1 轮清单；0=不过滤。 */
      rulesReviewDays: z.number().min(0).default(DEFAULT_RULES_REVIEW_DAYS),
      /** 日记文件（可选，2026-11-25）：dream 的 topic 轮会读它、把最近几篇压成一条 topic。
       *  默认 `%DSH_HOME%/fish-diary/entries.json`（dsh-fish-diary 插件的位置）；
       *  日记放在别处就填绝对路径；留空且文件不存在 → 不加【最近日记】段，什么都不影响。 */
      diaryFile: z.string().default(''),
    })
    .default({}),
  /** 记忆停用工作区名单（#28）：cwd 精确匹配（路径归一：斜杠统一 + 去尾斜杠 + 大小写
   *  不敏感）。命中的工作区完全停用记忆（读/整理/写全拒，含手动 /dream）——一次性
   *  任务的工作区不污染记忆库。 */
  disabledWorkspaces: z.array(z.string()).default([]),
  /** 当前心情从哪个文件读（可选，2026-12-12）：空 = `%DSH_HOME%/mood-core/state.json`。
   *  换了别的心情插件就填它的状态文件绝对路径，两种形状都认：
   *  ① `{mood:'down',strength:2}`（缺 strength 按 2）② mood-core 的 `{当前,分数}`。
   *  读不到只少了「同向优先」这层排序，检索照常跑。注册期消费，改动需重载。 */
  moodStateFile: z.string().default(''),
  /** 记忆库自动备份（默认开）：① 每次 dream 收尾把 memory.db 快照轮转到 memory.db.bak
   *  （VACUUM INTO 一致性备份，mtime 判增量）；② 每 6 小时检查一次日期轮转备份
   *  （`<记忆家目录>/backups/<工作区>/mem-YYYYMMDD.db`，每天一份只留 3 份）。
   *  周备份是另一套、由 `backup-dir.json` 的 `weeklyDir` 指定落点（要放在 DSH 之外，
   *  防整包被删），每周一一份、留 `weeklyKeep`（默认 8，填 0 关掉）。
   *  库在工作区里、被误删/被覆盖不 recover，所以默认开；不想留痕可以关掉。注册期消费，改动需重载。 */
  backup: z
    .object({
      enabled: z.boolean().default(true),
    })
    .default({}),
  /** 整理任务的模型（可选换模型）。反思/梦境永远在主窗口执行（steer）——配置了
   *  model 时仅在这两类轮的请求上经 agent/request waterfall 覆盖 provider/model，
   *  轮次结束自动换回主模型；不再提供"独立执行"开关（v0.24 移除）。 */
  delegate: z
    .object({
      /** 反思/梦境轮换用模型：留空 = 全程主模型；'provider/model'（dsh route 格式）
       *  指定 provider+model，'model' 只换 model（provider 继承主会话）。 */
      model: z.string().required(false),
    })
    .default({}),
})

// DSH settings requires a volatile root schema. Legacy parsers return a plain
// object; current Hosts provide a get() reference. Config merging and the live
// reader accept both shapes and track replacement values behind the reference.
Object.assign(config.meta, { volatile: true })

export { config as Config }

// ── 设置页（喵记忆标签页）的数据底座 ──────────────────────────────────────────
//
// installSettingsSection(ctx, SETTINGS_NS, ...) 在 applyInner 最前面调用；标签页
// （client/settings-page.ts）经 settingsScope.bind({namespace}) 读写 user 层，
// applyInner 解析配置时把 user 层字段级合并进 patch config（用户改过的字段以
// 设置页为准）。生效时机=config 在 apply 时解析 → 设置页保存后需热重载/重启插件。

export const SETTINGS_NS = 'neko-memory'

/** 出厂默认值定义已抽到 defaults.ts（host/client 共用，理由见该文件头注释）；
 *  设置页 base（预填层）=出厂默认 + patch 基线，promptLang 刻意缺席=未设置语义。 */
export { CONFIG_DEFAULTS, factoryDefaultOf } from '../defaults.js'

/** 单个时间点（suppressWindows 的 start/end）。 */
export const TIME_OF_DAY_RE = /^\d{1,2}:\d{2}$/

/**
 * 设置页 user 层的字段级类型校验（RPC 写入走这里，编不过拒写）。
 * 手编 settings.yaml 不经此路径，由 merge 后 resolveConfig 的兜底解析防御。
 */
export function validateConfigUserLayer(value: unknown): void {
  if (value === undefined || value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('配置必须是对象')
  }
  const v = value as Record<string, unknown>
  const reqBool = (k: string): void => {
    if (v[k] !== undefined && typeof v[k] !== 'boolean') throw new Error(`${k} 必须是布尔`)
  }
  const reqStr = (k: string): void => {
    if (v[k] !== undefined && typeof v[k] !== 'string') throw new Error(`${k} 必须是字符串`)
  }
  const reqNum = (k: string): void => {
    if (v[k] === undefined) return
    if (typeof v[k] !== 'number' || !Number.isFinite(v[k] as number)) throw new Error(`${k} 必须是数字`)
  }
  reqBool('enabled')
  reqStr('projectDir')
  reqStr('homeDir')
  reqNum('hitTopK')
  reqNum('titleMax')
  reqBool('reflect')
  reqNum('reflectTurns')
  reqBool('autoMigrate')
  reqStr('promptLang')
  const d = v.dream
  if (d !== undefined) {
    if (d === null || typeof d !== 'object' || Array.isArray(d)) throw new Error('dream 必须是对象')
    const dd = d as Record<string, unknown>
    if (dd.enabled !== undefined && typeof dd.enabled !== 'boolean') throw new Error('dream.enabled 必须是布尔')
    reqNum('dream.idleMinutes') // 顶层校验器只认顶层键，dream 子键在此手查
    if (dd.idleMinutes !== undefined && (typeof dd.idleMinutes !== 'number' || !Number.isFinite(dd.idleMinutes))) throw new Error('dream.idleMinutes 必须是数字')
    for (const k of ['suppressLeadMinutes', 'checkMinutes', 'rulesReviewDays'] as const) {
      if (dd[k] !== undefined && (typeof dd[k] !== 'number' || !Number.isFinite(dd[k]))) throw new Error(`dream.${k} 必须是数字`)
    }
    if (dd.timeZone !== undefined && typeof dd.timeZone !== 'string') throw new Error('dream.timeZone 必须是字符串')
    if (dd.suppressWindows !== undefined) {
      if (!Array.isArray(dd.suppressWindows)) throw new Error('dream.suppressWindows 必须是数组')
      for (const w of dd.suppressWindows as unknown[]) {
        const win = w as { start?: unknown; end?: unknown }
        if (typeof win !== 'object' || win === null || typeof win.start !== 'string' || typeof win.end !== 'string' || !TIME_OF_DAY_RE.test(win.start) || !TIME_OF_DAY_RE.test(win.end)) {
          throw new Error('dream.suppressWindows 每项必须是 { start: "HH:MM", end: "HH:MM" }')
        }
      }
    }
  }
  const dg = v.delegate
  if (dg !== undefined) {
    if (dg === null || typeof dg !== 'object' || Array.isArray(dg)) throw new Error('delegate 必须是对象')
    const ddg = dg as Record<string, unknown>
    // v0.24 移除 delegate.reflect/dream（独立执行不再可选）；历史 settings.yaml
    // user 层里残留的这两个键只忽略不报错（手编配置宽容，读取方不再消费）。
    if (ddg.model !== undefined && typeof ddg.model !== 'string') throw new Error('delegate.model 必须是字符串')
  }
  if (v.disabledWorkspaces !== undefined) {
    if (!Array.isArray(v.disabledWorkspaces)) throw new Error('disabledWorkspaces 必须是字符串数组')
    for (const p of v.disabledWorkspaces) {
      if (typeof p !== 'string' || p.trim().length === 0) throw new Error('disabledWorkspaces 每项必须是非空字符串')
    }
  }
  if (v.backup !== undefined) {
    if (v.backup === null || typeof v.backup !== 'object' || Array.isArray(v.backup)) throw new Error('backup 必须是对象')
    const bkv = v.backup as Record<string, unknown>
    if (bkv.enabled !== undefined && typeof bkv.enabled !== 'boolean') throw new Error('backup.enabled 必须是布尔值')
  }
}

/** Read a legacy config object or the current Host's root volatile reference. */
export function readConfigRoot(value: unknown): unknown {
  const ref = value as { get?: () => unknown } | null | undefined
  return ref !== null && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : value
}

/**
 * 设置页 user 层字段级覆盖 patch config（装配配置=基线）。
 * dream/delegate 子对象做浅合并：用户只改一个子字段不丢 patch 里的其余键。
 */
export function mergeConfigLayer(patch: unknown, user: Record<string, unknown> | undefined): unknown {
  patch = readConfigRoot(patch)
  user = readConfigRoot(user) as Record<string, unknown> | undefined
  // user === null：YAML 里写成空段（`neko-memory:` 后面没内容）会解析成 null，而
  // typeof null === 'object' 会漏过下面这行，随后 Object.entries(null) 抛 TypeError
  // 直接崩掉 applyInner（插件整块不启动）。防御式直通 patch 层。
  if (user === undefined || user === null || typeof user !== 'object') return patch
  const base = (typeof patch === 'object' && patch !== null ? { ...(patch as Record<string, unknown>) } : {}) as Record<string, unknown>
  for (const [key, value] of Object.entries(user)) {
    if (key === 'dream' || key === 'delegate') {
      // 子对象浅合并：用户只改一个子字段不丢 patch 里的其余键
      const pv = (base[key] ?? {}) as Record<string, unknown>
      const uv = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
      base[key] = { ...pv, ...uv }
    } else {
      base[key] = value
    }
  }
  return base
}

export interface ResolvedConfig {
  enabled: boolean
  projectDir: string
  /** 原样透传（'default'|'dsh-storage'|'plugin-root'|绝对路径|undefined）；绝对路径化在 resolveHomeDir。 */
  homeDir: string | undefined
  hitTopK: number
  titleMax: number
  reflect: boolean
  reflectTurns: number
  autoMigrate: boolean
  /** undefined = 用户未配置（首次设置引导的触发信号）；运行时语言兜底 zh。 */
  promptLang: string | undefined
  dream: DreamConfig
  delegate: { modelSpec: AgentOptionsSpec | undefined }
  /** 记忆库自动备份（#37）：注册期消费（dream 收尾信号侧）。 */
  backup: { enabled: boolean }
  /** 工作区停用名单（#28）：原样保留，判定时路径归一。 */
  disabledWorkspaces: string[]
}

export function resolveConfig(config: unknown): ResolvedConfig {
  const c = (config ?? {}) as Partial<ResolvedConfig>
  const d = (c.dream ?? {}) as Partial<DreamConfig>
  const dg = (c.delegate ?? {}) as { reflect?: boolean; model?: string }
  const bk = (c.backup ?? {}) as { enabled?: boolean }
  return {
    enabled: c.enabled ?? true,
    projectDir: c.projectDir ?? '.neko-memory',
    homeDir: typeof c.homeDir === 'string' ? c.homeDir : undefined,
    hitTopK: c.hitTopK ?? 3,
    titleMax: c.titleMax ?? 40,
    reflect: c.reflect ?? true,
    reflectTurns: c.reflectTurns ?? 7,
    autoMigrate: c.autoMigrate ?? true,
    promptLang: typeof c.promptLang === 'string' && c.promptLang.trim() ? c.promptLang.trim() : undefined,
    dream: {
      enabled: d.enabled ?? true,
      idleMinutes: d.idleMinutes ?? 180,
      suppressWindows: d.suppressWindows ?? [{ start: '09:00', end: '12:00' }, { start: '14:00', end: '18:00' }],
      suppressLeadMinutes: d.suppressLeadMinutes ?? 15,
      checkMinutes: d.checkMinutes ?? 15,
      timeZone: d.timeZone ?? 'Asia/Shanghai',
      rulesReviewDays: d.rulesReviewDays ?? DEFAULT_RULES_REVIEW_DAYS,
    },
    delegate: (() => {
      // 反思/梦境永远 steer（主窗口执行，v0.24 拍板）；modelSpec 仅供 agent/request
      // waterfall 在插件轮请求上覆盖模型（轮次结束自动换回主模型）。
      return { modelSpec: parseModelSpec(dg.model) }
    })(),
    disabledWorkspaces: Array.isArray(c.disabledWorkspaces)
      ? c.disabledWorkspaces.map((p) => String(p).trim()).filter((p) => p.length > 0)
      : [],
    backup: {
      enabled: bk.enabled ?? true,
    },
  }
}


export const LIVE_CONFIG_KEYS = ['hitTopK', 'titleMax', 'reflect', 'reflectTurns', 'autoMigrate', 'promptLang', 'disabledWorkspaces'] as const
export const LIVE_DREAM_KEYS = ['enabled', 'idleMinutes', 'suppressWindows', 'suppressLeadMinutes', 'checkMinutes', 'timeZone', 'rulesReviewDays'] as const

/** 工作区路径归一（#28 匹配口径）：斜杠统一、去尾斜杠、大小写不敏感（Windows 盘符
 *  友好）。导出供测试直调。 */
export function normalizeWorkspacePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** 工作区是否在停用名单（归一后精确匹配）。导出供测试直调。 */
export function workspaceDisabledMatch(list: readonly string[], ws: string): boolean {
  const n = normalizeWorkspacePath(ws)
  return list.some((p) => normalizeWorkspacePath(p) === n)
}

/** 活配置读取器：源引用变化（或首次读取/节流窗口过后）才重新 resolveConfig，
 *  其余读取返回同一缓存对象（引用稳定，调用方可做 identity 比较）。导出供测试直调。 */
export function liveConfigReader(patch: unknown, getSource: () => Record<string, unknown> | undefined, minIntervalMs: number): () => ResolvedConfig {
  let lastSource: Record<string, unknown> | undefined
  let lastPatch: unknown
  let lastAt = Number.NEGATIVE_INFINITY
  let cached: ResolvedConfig | undefined
  return (): ResolvedConfig => {
    const now = Date.now()
    if (cached !== undefined && now - lastAt < minIntervalMs) return cached
    let source: Record<string, unknown> | undefined
    try {
      source = readConfigRoot(getSource()) as Record<string, unknown> | undefined
    } catch {
      source = undefined // 源读失败按「无 user 层」处理（patch 层兜底），绝不抛进事件链
    }
    const currentPatch = readConfigRoot(patch)
    if (cached === undefined || source !== lastSource || currentPatch !== lastPatch) {
      lastSource = source
      lastPatch = currentPatch
      cached = resolveConfig(mergeConfigLayer(currentPatch, source))
    }
    lastAt = now
    return cached
  }
}

/** 把 resolved 上的热字段替换为 getter（背后走活读取器）。dream 子对象整体换成
 *  一个属性全 getter 的视图——引用稳定，scheduleDream 捕获它不会丢活性。
 *  ⚠️ resolved 必须是独立于读取器缓存的对象（生产=resolveConfig(merged) 的新实例）：
 *  若误传读取器自身缓存，getter 读回同一对象会无限递归——defineLive 对此有防御
 *  （回退 defineProperty 前的原值），但防御态下热字段在下次源变化前不再更新。
 *  导出供测试直调。 */
export function applyLiveConfig(resolved: ResolvedConfig, readLiveConfig: () => ResolvedConfig): ResolvedConfig {
  const defineLive = <O extends object, K extends keyof O>(obj: O, key: K, live: () => O): void => {
    const fallback = obj[key]
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      get: () => {
        const cur = live()
        return cur === obj ? fallback : cur[key]
      },
    })
  }
  for (const key of LIVE_CONFIG_KEYS) defineLive(resolved, key, readLiveConfig)
  const dreamView = {} as DreamConfig
  for (const key of LIVE_DREAM_KEYS) defineLive(dreamView, key, (): DreamConfig => readLiveConfig().dream)
  Object.defineProperty(resolved, 'dream', { configurable: true, enumerable: true, get: () => dreamView })
  return resolved
}
