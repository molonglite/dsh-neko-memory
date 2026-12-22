/**
 * neko-memory v2 — 喵版跨会话记忆插件（host 端）。
 *
 * 设计（2026-08-15 与用户拍板）：
 * - SQLite 结构化存储（node:sqlite，宿主同款），每 level 一表：
 *   soul / user / project / fact / lesson / topic / rules；id=时间前缀（排序=创建顺序）。
 * - 注入：会话开头 soul/user 全量 + 记忆导引（project/topic 标题列表，正文自取）
 *   + 第一条用户消息关键词命中 fact/lesson 短条目；无每轮注入。
 * - 去重：.neko-memory/sessions/<sessionId>.json 记录本会话注入过的 memory id。
 * - 工具：memory_remember / memory_search / memory_read / memory_update
 *   + memory_dream（手动整理本窗口）。
 * - 反思：干过活的 turn 结束后引导模型记忆——【一】新记忆（project 列表/纠正/偏好）、
 *   【二】更新判断（含关键词不准反推）、【三】通用要求（subcategory/关键词 8-13/importance）；
 *   topic 归 dream 轮处理（用户拍板 2026-08-19）。
 * - dream：按窗口空闲整理（用户拍板 2026-08-19：空闲 ≥3h 即允许，替代原夜间窗口；
 *   北京时间峰时 09:00–12:00 / 14:00–18:00 及前 15 分钟抑制不触发）——每个窗口由
 *   自己的主 agent 整理自己建立/提取过的记忆，分轮处理（原子记忆 project/fact/lesson
 *   → topic 记忆 → 项目总结，2026-08-22 加第三轮），project 小标题分段；
 *   updated_at 封存（"记忆时间戳"=最后更新时间）；串行；旧窗口不碰。
 * - 迁移：首次打开库时把旧 PROJECT.md 导入 SQLite，文件改名 .imported 留底。
 */

import type { Context } from '@deepseek-ai/cordis'
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { backupMemoryDb, closeAllDbs, getDb, memoryDbPath } from './db.js'
import { runBackups } from './backup.js'
import { parseModelSpec, REFLECT_DELEGATE_MARKER, REFLECT_DONE_DELEGATE_MARKER, DREAM_DELEGATE_MARKER, type AgentOptionsSpec } from './delegate.js'
import { CONFIG_DEFAULTS } from './defaults.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from './home-dir.js'
import { ensureV0SessionsMigrated } from './migrate-v0.js'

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
} from './dream.js'
import { buildHitInjection, buildInjection, buildReinjection, clearReinjectPending, isReinjectPending, markAccessed, markReinjectPending, markSearched, pushRecent, readProjectQueried, readSeen, readInjected, releaseSeen, setLastSay, takePending } from './inject.js'
import { hitPerf } from './inject/hit.js'
import { tokenize, 太常见 } from './bm25.js'
import type { Level } from './db.js'
import { 入库日志 } from './chunks.js'
import { 找会话文件 } from './recall.js'
import { auditMemories } from './tree.js'
import { migrateLegacy } from './migrate.js'
import { buildReflectMessage, consecutiveToolSteps, PLUGIN_SOURCE, REFLECT_MARKER, scanTurn } from './reflect.js'
import { isNekoSource } from './source.js'
import { registerMemoryTools, setMemoryToolGate } from './tools.js'
import { authGate, connectionAuthOf } from './auth-gate.js'
import { resolveSlotText, setPromptLang } from './prompt-loader.js'
import {
  enableWorkspaceTrust,
  hasExternalNoticeShown,
  isUntrustedMemoryWorkspace,
  markExternalNoticeShown,
  seedTrustedWorkspaces,
  trustCommandDefinition,
} from './trust.js'

/** 首次欢迎引导的 seen 记账 id（accessed 通道，非真实记忆 id；releaseSeen 不清除）。 */
const WELCOME_GUIDE_SEEN_ID = '__welcomeGuide__'
/** 首建提示的 accessed 哨兵（issue #37 增量①；per-session 至多一次）。 */
const FIRST_CREATE_NOTICE_SEEN_ID = '__firstCreateNotice__'
import { collectDreamStates, headerOf, DreamStateBroadcast, type PersistedSessionLike } from './dream-signal.js'
import { MemorySourceMeta, META_SECTION_NAME, encodeMetaSection, createMemorySnapshotMessage, createMemoryNoticeMessage, getMemoryGuide } from './core/messages.js'
import { noteApply, applyCount, evtCount, perfBoot, lastPerfLog, perf, perfEvent, LOG_RETENTION_MS, PERF_LOG_ROTATE_BYTES, HOME_LOGS, ROTATE_LOGS, sweepHomeLogs } from './core/logs.js'
import { homeDirPresetsDefault, config, SETTINGS_NS, TIME_OF_DAY_RE, validateConfigUserLayer, readConfigRoot, mergeConfigLayer, ResolvedConfig, resolveConfig, LIVE_CONFIG_KEYS, LIVE_DREAM_KEYS, normalizeWorkspacePath, workspaceDisabledMatch, liveConfigReader, applyLiveConfig } from './core/config.js'
import { SessionHeaderLike, workspaceOfAgent, sessionIdOfAgent, sessionEventsOf, wasDreamTurn, isMemoryTaskTurn, lastTurnEndReason } from './core/session.js'
import { writeJson, readJsonBody, resolveWorkspaceForSession } from './core/http.js'
import { setMoodStateFile } from './emotion.js'
import { windowIndex, loadWindowIndex, persistWindowIndex } from './core/window-index.js'
export { MemorySourceMeta, META_SECTION_NAME, encodeMetaSection, createMemorySnapshotMessage, createMemoryNoticeMessage, getMemoryGuide } from './core/messages.js'
export { applyCount, evtCount, perfBoot, lastPerfLog, perf, perfEvent, LOG_RETENTION_MS, PERF_LOG_ROTATE_BYTES, HOME_LOGS, ROTATE_LOGS, sweepHomeLogs } from './core/logs.js'
export { homeDirPresetsDefault, config, SETTINGS_NS, TIME_OF_DAY_RE, validateConfigUserLayer, readConfigRoot, mergeConfigLayer, ResolvedConfig, resolveConfig, LIVE_CONFIG_KEYS, LIVE_DREAM_KEYS, normalizeWorkspacePath, workspaceDisabledMatch, liveConfigReader, applyLiveConfig } from './core/config.js'
export { SessionHeaderLike, workspaceOfAgent, sessionIdOfAgent, sessionEventsOf, wasDreamTurn, isMemoryTaskTurn, lastTurnEndReason } from './core/session.js'
export { writeJson, readJsonBody, resolveWorkspaceForSession } from './core/http.js'
export { windowIndex, loadWindowIndex, persistWindowIndex } from './core/window-index.js'

export const name = 'neko-memory'
export const inject = ['tools']

/** 记忆来源机器元数据，供前端与下游消费，解耦于自然语言文本。 */

/** apply 包装：错误落盘（homedir/.neko-memory/apply-error.log），排查 fiber 启动失败。 */
export async function apply(ctx: Context, config: unknown): Promise<void> {
  try {
    return await applyInner(ctx, config)
  } catch (e) {
    try {
      const errFile = join(activeHomeDir(), 'apply-error.log')
      mkdirSync(dirname(errFile), { recursive: true })
      appendFileSync(errFile, `[${new Date().toISOString()}] ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`)
    } catch {
      /* 日志失败忽略 */
    }
    throw e
  }
}

/** dsh-settings 服务最小形态（新旧两版公共面并集）。 */
interface SettingsScopeLike {
  get: () => unknown
  watch: (cb: () => void) => unknown
}
interface SettingsServiceLike {
  /** dsh 0.1.3+ 服务方法；0.1.2 及以下不存在。 */
  installSection?: (owner: Context, ns: string, schema: unknown, entry: unknown, hooks: Record<string, unknown>) => void
  /** 两版都有：底层命名空间注册（旧 installSettingsSection 内部即调它）。 */
  register?: (ns: string, schema: unknown, options: { base: unknown; validate?: (value: unknown) => void }) => SettingsScopeLike
}

/**
 * 双版本设置区注册：dsh 0.1.2 及以下旧版把 installSettingsSection 作为
 * dsh-settings 的自由函数提供（0.1.5 起已移除，故本插件不能静态 import 它——
 * ESM 缺导出会在模块加载期直接报错）。按「settings 服务是否暴露 installSection
 * 方法」分流，它正好是两版的能力分界：0.1.3+ 有 installSection（走新 API）；
 * 0.1.2 及以下没有（回退，复刻旧 installSettingsSection 的 register 行为）。
 */
function installSettingsSectionCompat(
  settingsCtx: unknown,
  ownerCtx: Context,
  ns: string,
  schema: unknown,
  entry: unknown,
  hooks: {
    validate?: (value: unknown) => void
    setSource: (get: () => unknown) => void
    onChange: () => void
  },
): void {
  const sctx = settingsCtx as {
    settings: SettingsServiceLike
    effect: (fn: () => () => void) => unknown
  }
  const settings = sctx.settings

  // 新版（dsh 0.1.3+）：官方服务方法 installSection。
  if (typeof settings.installSection === 'function') {
    settings.installSection(ownerCtx, ns, schema, entry, hooks as unknown as Record<string, unknown>)
    return
  }

  // 旧版（dsh 0.1.2 及以下）：复刻 installSettingsSection 的 register + effect + watch。
  const register = settings.register
  if (typeof register !== 'function') {
    // 0.1.7+：SettingsForms 已删 installSection/register，设置页由 Config schema 的
    // describe 自动表单渲染，值读写走上方 describe/write 兼容腿——本函数无可注册项，
    // 静默跳过。其余未知宿主：设置页本就不可用，warn 留痕（与注册失败 catch 路径同
    // 口径）。原实现在此 throw，但它落在 inject 回调里、外层 catch 接不住，只会每轮
    // 装配刷一条误导性 error（issue #34：功能其实全部正常），故一律不再抛。
    const proto = Object.getPrototypeOf(settings) as { describe?: unknown } | null
    if (proto !== null && typeof proto.describe === 'function') return
    ownerCtx.logger.warn('neko-memory: settings 服务无 installSection/register（非 0.1.7+ 形态），跳过设置区注册（配置走 patch 层）')
    return
  }
  const scope = register.call(settings, ns, schema, {
    base: entry,
    ...(hooks.validate === undefined ? {} : { validate: hooks.validate }),
  })
  hooks.setSource(() => scope.get())
  sctx.effect(() => () => {
    // fiber 收尾中（值镜像 cordis FiberState：4=DISPOSED / 5=UNLOADING）不再回填。
    const state = (ownerCtx as unknown as { fiber?: { state?: number } }).fiber?.state
    if (state === 4 || state === 5) return
    hooks.setSource(() => entry)
    hooks.onChange()
  })
  hooks.onChange()
  scope.watch(() => {
    const state = (ownerCtx as unknown as { fiber?: { state?: number } }).fiber?.state
    if (state === 4 || state === 5) return
    hooks.onChange()
  })
}

/** 等设置源就绪的上限（issue #21）。真机上 inject 回调最快一个微任务就会跑，
 *  这里给足余量；仅当 settings 服务异常/注册回调始终不回填时才真的等满。 */
const SETTINGS_SOURCE_WAIT_MS = 250

// ── 活配置（issue #26）────────────────────────────────────────────────────────
// 250ms 有界等待在重 profile 上必输（实测 settings 命名空间晚 5.5s 就绪），输掉后
// settingsGet 恒 undefined、resolved 全按出厂默认跑满进程生命周期——onChange 只热切
// homeDir，meta.volatile 在 cordis 中无实现（死标记），「重载后生效」对绝大多数字段
// 不成立。修法不重排 40+ 消费点：在 apply 解析出的 resolved 对象上，把「运行时被
// 反复读取」的热字段换成 getter，背后接按引用相等做变更检测的缓存读取器。
// 引用相等的前提：0.1.3+ installSection 作用域在写入提交前返回同一 frozen 对象
// （commit 时才换引用），引用没变即未变，读取近乎零成本；0.1.7 describe 壳每次
// 调用全量重建（引用恒新）→ 毫秒级节流兜底最坏路径。
// ⚠️ 接线坑（#26 报告人 v1 实机踩坑）：settingsGet 本身是个函数（()=>scope.get()），
// 外层必须再包一层 thunk 捕获 applyInner 作用域里那个稍后才赋值的 let——把函数本体
// 当源传进去，引用恒定 → 缓存永不失效 → 单测全绿而实机仍按启动默认值跑。
// 注册期消费的字段（projectDir/homeDir/enabled/delegate.modelSpec + setPromptLang 的
// 启动调用）保持冻结：热改需要 dispose+重入，设置页按「需重载」语义对待（#26 同口径）。


/** 全局目录切换结果落日志（apply 与设置页 onChange 共用口径；跨盘复制带多实例提醒）。 */
function logHomeDirSwitch(ctx: Context, sw: ReturnType<typeof switchHomeDir>): void {
  if (sw.mode === 'copy') {
    ctx.logger.warn(`neko-memory: 全局目录已切换为 ${sw.to}（自 ${sw.from} 复制 ${sw.files} 项）。旧目录保留未删，确认无误后可手动删除；若多个 dsh 实例共享旧目录，请同步修改其他实例的设置`)
  } else if (sw.migrated) {
    ctx.logger.info(`neko-memory: 全局目录已切换为 ${sw.to}（自 ${sw.from} 移动 ${sw.files} 项）`)
  } else if (sw.changed) {
    ctx.logger.info(`neko-memory: 全局目录切换为 ${sw.to}（目标已有内容，直接启用未覆盖）`)
  } else if (sw.mode === 'failed') {
    ctx.logger.warn(`neko-memory: 全局目录切换失败（${sw.error}），继续使用 ${sw.from}`)
  }
}

/** 设置页保存后的全局目录热切换（fire-and-forget，用户拍板 2026-09-24）：搬移可能
 *  跨盘复制（秒级），异步执行不阻塞保存链路；窗口期日志仍落旧目录（毫秒级），无碍。
 *  搬完把新目录的 window-index 账本 merge 进内存。切换失败只留日志，绝不影响保存。 */
function hotSwitchHomeDir(ctx: Context, config: unknown, get: (() => unknown) | undefined): void {
  try {
    const merged = mergeConfigLayer(config, get?.() as Record<string, unknown> | undefined)
    const resolved = resolveConfig(merged)
    const target = resolveHomeDir(resolved.homeDir)
    if (target === activeHomeDir()) return
    void Promise.resolve().then(() => {
      try {
        const sw = switchHomeDir(target)
        logHomeDirSwitch(ctx, sw)
        if (sw.changed) loadWindowIndex(resolved.projectDir ?? '.neko-memory')
    // 信任注册表跟着全局目录走（#64）：换目录后重新启用 + 播种。新 home 里没有
    // window-index.json 时播种为空——既有信任以新目录注册表为准。
    if (sw.changed) {
      enableWorkspaceTrust()
      seedTrustedWorkspaces()
    }
      } catch {
        /* 热切换失败不影响配置保存 */
      }
    })
  } catch {
    /* 解析失败不打扰保存 */
  }
}

async function applyInner(ctx: Context, config: unknown): Promise<void> {
  // ── 设置页命名空间（喵记忆标签页的数据底座）──
  // installSettingsSection 必须先于 resolveConfig，但「先注册」≠「注册时同步回填」——
  // inject 回调是异步的（见下），所以 resolve 之前必须显式等 source 就绪。
  // 三层模型：CONFIG_DEFAULTS（默认）< patch config（0.1.6 手编层，config 参数里已
  // 合成）< 设置页 user 层（标签页改动，字段级覆盖）。
  // 0.1.6 腿：settingsBase 显式合成 CONFIG_DEFAULTS⊕config，作为 register 的 base——
  // patch 手编的值（如 delegate/model）不在 base 里的话标签页显示为空，用户会以为
  // 配置丢了（2026-09-02 实测踩坑）。附加 homeDirPresets（只读 meta）同因：0.1.6 的
  // base 通道只认 register 显式传参。
  // 0.1.7 腿：register 已被宿主删除，base 视图改由宿主拿 Config schema 深填默认值
  // （resolveConfig(inherited)）——预填全部声明进 schema（含 homeDirPresets），这里
  // 不再需要任何手动注入。patch config 段已随全等比对死锁退役（2026-09-25）。
  const settingsBase = { ...mergeConfigLayer(CONFIG_DEFAULTS, config), homeDirPresets: homeDirPresets() } as Record<string, unknown>
  let settingsGet: (() => unknown) | undefined
  // 设置源就绪信号（issue #21）：ctx.inject(deps, cb) 的回调**永远不会同步执行**——它
  // 等价于 ctx.plugin({ inject, apply })，插件体跑在异步启动的子 fiber 里（cordis
  // lib/index.js:1599），依赖是否已就绪都一样。原实现「注册完紧接着下一行读 setSource
  // 回填的 getter」因此必然拿到 undefined：settings.yaml / 设置页的 user 层从未进过
  // resolve，设置页对「影响行为」的字段等于纯展示，连"重启后生效"也不成立。
  // 现在：注册后等 source 就绪再 resolve（等待有界，见 SETTINGS_SOURCE_WAIT_MS）。
  let markSourceReady: (() => void) | undefined
  const sourceReady = new Promise<void>((resolve) => { markSourceReady = resolve })
  let sourceWaitArmed = false
  // 活配置的 promptLang 热刷新出口（issue #26）：onChange / 0.1.7 写入壳回调。两者都
  // 可能在 resolved 初始化之前同步触发（0.1.6 旧路径 installSettingsSectionCompat 的
  // register 分支注册期就调一次 onChange）——holder 未置入时静默跳过，绝不能在
  // inject 回调里踩 TDZ 把设置区注册炸掉。
  let resolvedView: ResolvedConfig | undefined
  const refreshPromptLang = (): void => {
    if (resolvedView === undefined) return
    setPromptLang(resolvedView.promptLang ?? 'zh')
  }
  try {
    // 双版本设置区注册（0.1.2 及以下旧版 / 0.1.3+ 新版）分流见 installSettingsSectionCompat：
    // 新版走 settings.installSection；旧版回退 settings.register 复刻旧自由函数行为。
    // 注册失败（比如 settings 服务未装配）不影响插件本体：
    // 下面 catch 会降级为只走 patch 层配置，设置页标签不可用。
    ctx.inject(['settings'], (settingsCtx: {
      settings: SettingsServiceLike
      effect: (fn: () => () => void) => unknown
    }) => {
      // 服务端 write 取证壳（0.1.7 写入排障 2026-09-25）：settings 服务就绪回调里
      // 实例必然在手——给 write 原型包装取证壳，宿主拒写的原始异常（含 message/栈，
      // 栈定位 configEditor 内具体抛点）落盘 settings-diag.log。仅加日志不改行为。
      // 必须在 installSectionCompat 之前装配：0.1.7 的服务无 installSection/register，
      // compat 会抛「neither」被 cordis 静默吞掉——那本身就是关键诊断信号，也要留痕。
      try {
        const svc = settingsCtx.settings as unknown as Record<string, unknown>
        const proto = Object.getPrototypeOf(svc) as { write?: (...args: unknown[]) => unknown; __writeProbe?: boolean }
        if (proto !== undefined && typeof proto.write === 'function' && proto.__writeProbe !== true) {
          proto.__writeProbe = true
          const rawWrite = proto.write.bind(svc)
          proto.write = (...args: unknown[]) => {
            const result = rawWrite(...args)
            if (result instanceof Promise) {
              return result.catch((e: unknown) => {
                try {
                  const diagFile = join(activeHomeDir(), 'settings-diag.log')
                  mkdirSync(dirname(diagFile), { recursive: true })
                  appendFileSync(diagFile, `[${new Date().toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e)}\n`)
                } catch {
                  /* 取证失败忽略 */
                }
                throw e
              })
            }
            return result
          }
        }
      } catch {
        /* 取证壳装配失败忽略 */
      }
      // 宿主 configEditor 侧直接取证（write 的第一道门）：entries 的真实清单
      try {
        const ce = (svc as unknown as { ownerContext?: { configEditor?: { entries?: () => Array<Record<string, unknown>> } } }).ownerContext?.configEditor
        if (ce && typeof ce.entries === 'function') {
          const rows = ce.entries().map((entry) => {
            const o = entry as Record<string, any>
            return {
              id: o.options?.id,
              state: o.fiber?.state,
              parent: o.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
              hasRuntimeConfig: o.fiber?.runtime !== undefined && 'Config' in (o.fiber.runtime as object),
              configRaw: o.options?.config ?? null,
            }
          })
          const diagFile2 = join(activeHomeDir(), 'settings-diag.log')
          mkdirSync(dirname(diagFile2), { recursive: true })
          appendFileSync(diagFile2, `[${new Date().toISOString()}] configEditor entries: ${JSON.stringify(rows)}\n`)
        }
        // edit 取证壳：overridden 拒绝时复算 next/读取 raw 落盘——与合并结果对比差异键
        if (typeof ce.edit === 'function' && (ce as unknown as { __editProbe?: boolean }).__editProbe !== true) {
          ;(ce as unknown as { __editProbe?: boolean }).__editProbe = true
          const origEdit = ce.edit.bind(ce)
          ce.edit = async function (entry: Record<string, any>, change: (raw: any, inherited: any) => unknown) {
            // 成功/失败双向取证：成功 dump 写盘的 next；失败 dump 原始异常（含栈）
            const result = await origEdit(entry, change).catch((e: unknown) => {
              try {
                const f = join(activeHomeDir(), 'settings-diag.log')
                mkdirSync(dirname(f), { recursive: true })
                appendFileSync(f, `[${new Date().toISOString()}] edit THREW ns=${String(entry?.options?.id)}: ${e instanceof Error ? `${e.message}\n${String(e.stack).split('\n').slice(1, 4).join('\n')}` : String(e)}\n`)
              } catch { /* 忽略 */ }
              throw e
            })
            try {
              const f = join(activeHomeDir(), 'settings-diag.log')
              mkdirSync(dirname(f), { recursive: true })
              appendFileSync(f, `[${new Date().toISOString()}] edit OK ns=${String(entry?.options?.id)}\n`)
            } catch { /* 忽略 */ }
            return result
          }
        }
      } catch {
        /* configEditor 不可达：跳过 */
      }
      // 宿主视角的三层配置 dump：SettingsForms.describe 的 neko-memory 视图
      // （value=最终生效 / base=出厂+patch / user=设置页层）。describe 无副作用，
      // 启动即采一次 + 5 秒后再采一次（等 entry 激活）。
      try {
        const svcAny = settingsCtx.settings as unknown as { describe?: () => unknown }
        if (typeof svcAny.describe === 'function') {
          const dumpDescribe = (): void => {
            try {
              const view = svcAny.describe()
              const diagFile = join(activeHomeDir(), 'settings-diag.log')
              mkdirSync(dirname(diagFile), { recursive: true })
              const info = {
                isArray: Array.isArray(view),
                keys: view && typeof view === 'object' && !Array.isArray(view) ? Object.keys(view) : null,
                length: Array.isArray(view) ? view.length : null,
                nsList: Array.isArray(view) ? view.map((row: any) => row?.ns) : null,
              }
              appendFileSync(diagFile, `[${new Date().toISOString()}] describe shape: ${JSON.stringify(info)}\n`)
              const nekoRow = Array.isArray(view) ? view.find((row: any) => row?.ns === 'neko-memory') : undefined
              if (nekoRow !== undefined) {
                appendFileSync(diagFile, `[${new Date().toISOString()}] neko view: ${JSON.stringify({
                  revision: nekoRow.revision,
                  value: nekoRow.value,
                  base: nekoRow.base,
                  user: nekoRow.user,
                })}\n`)
                // volatile 表单认可的字段集=写入白名单的根；homeDir 在不在一看便知
                const schemaObj = nekoRow.schema as Record<string, unknown> | undefined
                const schemaKeys = schemaObj && typeof schemaObj === 'object' ? Object.keys(schemaObj) : null
                appendFileSync(diagFile, `[${new Date().toISOString()}] neko schema: ${JSON.stringify({
                  schemaKeys,
                  homeDirDeclared: schemaKeys !== null && schemaKeys.includes('homeDir'),
                  schemaFull: JSON.stringify(schemaObj).slice(0, 3000),
                })}\n`)
              }
            } catch (e) {
              try {
                appendFileSync(join(activeHomeDir(), 'settings-diag.log'), `describe dump err: ${String(e)}\n`)
              } catch {
                /* 忽略 */
              }
            }
          }
          dumpDescribe()
          setTimeout(dumpDescribe, 5000)
        }
      } catch {
        /* dump 失败忽略 */
      }
      // ── 0.1.7 宿主盲区补丁（2026-09-25 radio 冻结案）────────────────────────
      // 0.1.7 的 SettingsForms（无 installSection/register）有三处盲区：
      // ① write 只落盘+发 document-updated，**从不重载 entry**——describe 的 value
      //    恒为 entry 启动时的解析值（entry.fiber.config），user 层（override）却是
      //    新鲜的。设置页 radio（只认已保存镜像值）因此永远停在旧位置；bool/num/str
      //    靠「保存后保留 draft」掩盖了同一冻结（实车 value=user=plugin-root vs
      //    user=default 分裂实证）。→ describe 壳：neko 行现场重算 value=base⊕user。
      // ② installSection 缺席 → base 没有 homeDirPresets，radio 旁看不到实际路径。
      //    → describe 壳顺手注入（只进 base 不进 value：client 只从 base 读预设，
      //    value 要过 configForms 的 schema decode，未知键有 decode 失败风险）。
      // ③ scope.watch 缺席 → onChange 热切换不触发，改 homeDir 只落库不切换。
      //    → write 壳：neko-memory 写入成功后补跑 hotSwitchHomeDir（与 0.1.6
      //    onChange 同语义；get 走 describe 壳的现场合并值，天然含最新 user 层）。
      // 0.1.6（installSection 在）三条原生链路全在，一概不装。壳只动 neko 行、
      // 其他命名空间原样透传；revision/raw 指纹不碰（edit 的写入围栏还要读它）。
      // 壳装配失败退回现状（value 冻结但不崩）。
      if (typeof settingsCtx.settings.installSection !== 'function') {
        try {
          const svcAny = settingsCtx.settings as unknown as Record<string, unknown>
          const proto = Object.getPrototypeOf(svcAny) as Record<string, unknown>
          if (proto !== null && typeof proto.describe === 'function' && proto.__nekoValueRefresh !== true) {
            proto.__nekoValueRefresh = true
            const rawDescribe = (proto.describe as (...args: unknown[]) => unknown).bind(svcAny)
            proto.describe = (...args: unknown[]): unknown => {
              const rows = rawDescribe(...args) as Array<Record<string, unknown>>
              try {
                if (Array.isArray(rows)) {
                  const row = rows.find((r) => r?.ns === SETTINGS_NS) as
                    | { base?: Record<string, unknown>; user?: Record<string, unknown>; value?: unknown }
                    | undefined
                  if (row !== undefined && row.base !== undefined && row.base !== null && typeof row.base === 'object') {
                    // 幂等：行对象跨多次 describe 复用，必须先剥掉上次注入的 presets
                    // 再合成，否则第二轮 value 就带上了未知键（decode 失败风险）。
                    const cleanBase = { ...row.base }
                    delete cleanBase.homeDirPresets
                    row.base = { ...cleanBase, homeDirPresets: homeDirPresets() }
                    row.value = mergeConfigLayer(cleanBase, row.user as Record<string, unknown> | undefined)
                  }
                }
              } catch {
                /* 修正失败退回宿主原值（冻结但不崩） */
              }
              return rows
            }
            // 0.1.7 的设置源 = describe 壳的现场合并值（base⊕user，含最新 user 层）：
            // resolveConfig 等待与热切换都从这读，等价 0.1.6 的 scope.get()。
            settingsGet = (): unknown => {
              const rows = (svcAny.describe as (...args: unknown[]) => unknown)() as Array<Record<string, unknown>>
              const row = Array.isArray(rows) ? rows.find((r) => r?.ns === SETTINGS_NS) : undefined
              return row?.value
            }
            markSourceReady?.()
          }
          if (proto !== null && typeof proto.write === 'function' && proto.__nekoWriteHook !== true) {
            proto.__nekoWriteHook = true
            const rawWriteHooked = (proto.write as (...args: unknown[]) => unknown).bind(svcAny)
            proto.write = (...args: unknown[]): unknown => {
              const result = rawWriteHooked(...args)
              if (result instanceof Promise) {
                return result.then((v: unknown) => {
                  if (String(args[0]) === SETTINGS_NS) {
                    ctx.logger.info('neko-memory: 配置已通过设置页更新（重载/重启插件后生效）')
                    hotSwitchHomeDir(ctx, config, settingsGet)
                    // promptLang 热字段刷新（issue #26）——0.1.7 无 installSection，
                    // 这层 write 壳就是 onChange 的等位出口。
                    refreshPromptLang()
                  }
                  return v
                })
              }
              return result
            }
          }
        } catch {
          /* 盲区补丁装配失败：退回现状（value 冻结），不影响插件启动 */
        }
      }
      installSettingsSectionCompat(settingsCtx, ctx, SETTINGS_NS, z.dict(z.any()), settingsBase, {
        validate: (value: unknown): void => {
          validateConfigUserLayer(value)
        },
        setSource: (get: () => unknown): void => {
          settingsGet = get
          markSourceReady?.() // 回填即就绪：唤醒下面的有界等待
        },
        onChange: (): void => {
          ctx.logger.info('neko-memory: 配置已通过设置页更新（重载/重启插件后生效）')
          // homeDir 热切换（用户拍板 2026-09-24：保存后立即生效，无需重启）——
          // 全局目录消费点全是轻量读写（日志追加/小 JSON/按需读覆盖层），切模块级
          // 状态口即可，dsh 主进程不重启、插件不重载、在跑会话无感知。
          hotSwitchHomeDir(ctx, config, settingsGet)
          // promptLang 热字段刷新（issue #26）：运行时 T() 文案随活配置切换；工具
          // 描述与 system prompt 手册段在注册期定型，保持启动语言直到重载。
          refreshPromptLang()
        },
      })
    })
    sourceWaitArmed = true // inject 已受理才值得等；ctx.inject 不存在时走 catch，不必等
  } catch (e) {
    // 设置服务未装配（别的 profile）不挡插件本体：config 退回 patch 层。
    const msg = `neko-memory: 设置命名空间注册失败（标签页不可用，配置走 patch 层）：${e instanceof Error ? (e.stack ?? e.message) : String(e)}`
    ctx.logger.warn(msg)
    try {
      const regErrFile = join(activeHomeDir(), 'settings-register-error.log')
      mkdirSync(dirname(regErrFile), { recursive: true })
      appendFileSync(regErrFile, `[${new Date().toISOString()}] ${msg}\n`)
    } catch {
      /* 留痕失败忽略 */
    }
  }
  // ── 服务端设置域诊断（0.1.7 写入排障，2026-09-25）：0.1.7 宿主对拒写静默、
  // typert 信封剥 message——从宿主 configEditor 侧直接取证：entries 的 id/归属
  // 节点/fiber 状态/Config 挂载，落 settings-diag.log。0.1.6 无此服务 → inject
  // 挂起不回调，天然跳过。诊断失败绝不影响插件启动。
  try {
    ctx.inject(['configEditor'], (ce: {
      entries: () => Array<{ options?: { id?: unknown }; fiber?: { state?: unknown; runtime?: unknown }; parent?: { tree?: { ctx?: { fiber?: { entry?: { id?: unknown } } } } } }>
    }) => {
      try {
        const rows = ce.entries().map((entry) => ({
          id: entry.options?.id,
          state: entry.fiber?.state,
          parent: entry.parent?.tree?.ctx?.fiber?.entry?.id ?? null,
          hasConfig: entry.fiber?.runtime !== undefined && 'Config' in (entry.fiber.runtime as object),
        }))
        const diagFile = join(activeHomeDir(), 'settings-diag.log')
        mkdirSync(dirname(diagFile), { recursive: true })
        appendFileSync(diagFile, `[${new Date().toISOString()}] configEditor entries: ${JSON.stringify(rows)}\n`)
      } catch {
        /* 诊断失败忽略 */
      }
    })
  } catch {
    /* 无 configEditor 服务（0.1.6）：跳过 */
  }
  // ── 宿主 write 异常落盘（同上排障）：0.1.7 的 settings 服务（SettingsForms）对
  // write 抛错只回 code 不回 message——在同进程内给原型方法包一层取证壳，把原始
  // 异常（含 message/栈，栈可定位 configEditor 内具体抛点）原样落盘。仅加日志不改
  // 行为；settings 服务不存在（0.1.6 老链/未装配）时静默跳过。
  try {
    const settingsSvc = (ctx as unknown as { get?: (name: string) => unknown }).get?.('settings') as
      | { write?: (...args: unknown[]) => unknown }
      | undefined
    const proto = settingsSvc !== undefined ? Object.getPrototypeOf(settingsSvc) as { write?: (...args: unknown[]) => unknown; __writeProbe?: boolean } : undefined
    if (proto !== undefined && typeof proto.write === 'function' && proto.__writeProbe !== true) {
      proto.__writeProbe = true
      const rawWrite = proto.write.bind(settingsSvc)
      proto.write = (...args: unknown[]) => {
        const result = rawWrite(...args)
        if (result instanceof Promise) {
          return result.catch((e: unknown) => {
            try {
              const diagFile = join(activeHomeDir(), 'settings-diag.log')
              mkdirSync(dirname(diagFile), { recursive: true })
              appendFileSync(diagFile, `[${new Date().toISOString()}] write(ns=${String(args[0])}) rejected: ${e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e)}\n`)
            } catch {
              /* 取证失败忽略 */
            }
            throw e
          })
        }
        return result
      }
    }
  } catch {
    /* 探针装配失败不影响启动 */
  }
  // 有界等待设置源就绪（issue #21）：真机上回调一个微任务内就跑完，不会真的等到上限；
  // 服务缺失/注册失败时最多等 SETTINGS_SOURCE_WAIT_MS 就继续，绝不挂起。
  if (sourceWaitArmed) {
    await Promise.race([
      sourceReady,
      new Promise<void>((resolve) => { setTimeout(resolve, SETTINGS_SOURCE_WAIT_MS) }),
    ])
  }
  const merged = mergeConfigLayer(config, settingsGet?.() as Record<string, unknown> | undefined)
  // 活配置（issue #26）：热字段 getter 化——settings 命名空间晚于有界等待就绪时，
  // 注册期字段（projectDir/homeDir/enabled/delegate）按 patch 层默认值生效（本次
  // 启动内不纠正），运行时反复读取的热字段（注入/反思/dream 全系）在命名空间就绪
  // 后的下一次读取自动纠正，不再需要重启。
  const readLiveConfig = liveConfigReader(config, () => settingsGet?.() as Record<string, unknown> | undefined, SETTINGS_SOURCE_WAIT_MS)
  const resolved = applyLiveConfig(resolveConfig(merged), readLiveConfig)
  resolvedView = resolved
  if (sourceWaitArmed && settingsGet === undefined) {
    ctx.logger.warn('neko-memory: settings 服务在有界等待内未就绪——注册期字段本次启动按 patch 层默认值生效（需重载纠正）；热字段（注入/反思/dream）会在命名空间就绪后自动纠正（issue #26）')
  }
  // ── 记忆门控（issue #38/#28）───────────────────────────────────────────────
  // 工作区停用（#28）：disabledWorkspaces 名单（cwd 归一匹配）= 硬开关，读/整理/写
  // 全拒（含手动 /dream）。窗口级三档（#38）写 dream_skip 表：skip_dream（跳过整理）
  // / skip_inject（停止读入）/ skip_write（停止写入，整理轮豁免——写入档只管普通轮）。
  const workspaceDisabled = (ws: string): boolean => workspaceDisabledMatch(readLiveConfig().disabledWorkspaces, ws)
  const memoryReadOff = (ws: string, sid: string): boolean => {
    if (workspaceDisabled(ws)) return true
    if (!existsSync(memoryDbPath(ws, resolved.projectDir))) return false
    try {
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject
    } catch {
      return false // 库损坏按未停用处理：fail-open 与其余路径同风格
    }
  }
  // ── 全局目录解析+切换（含首迁/回迁）：必须先于 sweep/loadWindowIndex——它们吃新目录。
  // disabled 检查之前执行：插件停用时配置变更也要生效（switchHomeDir 幂等，重复启动无害）。
  logHomeDirSwitch(ctx, switchHomeDir(resolveHomeDir(resolved.homeDir)))
  // 诊断（issue #26）：把「设置源是否赶上」与关键解析值落到启动日志——配置不生效类
  // 报告先看这一行：sourceReady=否 即冷启动竞态（settings 服务晚于等待上限就绪）。
  ctx.logger.info(`neko-memory: config resolved (sourceReady=${settingsGet !== undefined}, enabled=${resolved.enabled}, dream.enabled=${resolved.dream?.enabled ?? 'default'}, promptLang=${resolved.promptLang ?? 'zh'}, projectDir=${resolved.projectDir ?? '.neko-memory'})`)
  // 日记文件（可选，2026-11-25）：dream 的 topic 轮要读它；空 = 用 dsh-fish-diary 默认位置。
  setDiaryFile((resolved.dream as { diaryFile?: string } | undefined)?.diaryFile)
  // 当前心情文件（可选，2026-12-12）：空 = mood-core 的 state.json；换了别的心情插件配这个。
  setMoodStateFile((resolved as { moodStateFile?: string }).moodStateFile)
  if (!resolved.enabled) {
    ctx.logger.info('neko-memory: disabled by config')
    return
  }
  // prompt 语言（实例常量）：setPromptLang 一次，loader/bm25 内部取用——链路零透传。
  // 必须先于工具注册（tools.md 描述也吃这个语言）。未配置时运行时兜底 zh。
  setPromptLang(resolved.promptLang ?? 'zh')
  const applyNo = noteApply()
  perf(`apply #${applyNo} pid=${process.pid}`)
  const sweptHome = sweepHomeLogs()
  if (sweptHome.swept.length > 0 || sweptHome.rotated) {
    perf(`home-log sweep: ${sweptHome.swept.join(',') || '-'}${sweptHome.rotated ? ' +perf.log->old' : ''}${sweptHome.trimmed ? ` +trimmed ${sweptHome.trimmed}` : ''}`)
  }
  loadWindowIndex(resolved.projectDir) // 恢复窗口索引（热重载/重启后旧窗口不失联）

  // 工作区记忆库信任门（#64）：注册表住在全局目录（仓库作者碰不到）。先播种
  // window-index.json 里出现过的工作区（升级前本机实际打开过 = 已知可信，老用户
  // 零摩擦），再启用门——此后新遇到的「非本机创建 .neko-memory」一律未信任（注入/
  // 检索/整理/写入全停，判据与登记时机见 src/trust.ts），/neko-trust 恢复。建库
  // 时刻的登记在 getDb（db.ts）；loadWindowIndex 只打开已存在的库、不会误建库。
  enableWorkspaceTrust()
  const seededTrust = seedTrustedWorkspaces()
  if (seededTrust.listed > 0) {
    ctx.logger.info(`neko-memory: workspace trust gate on (seeded ${seededTrust.trusted}/${seededTrust.listed} from window-index)`)
  }

  // v0 会话一次性迁移（issue #13）：标记未迁移时体检全部会话并把 source.memory 搬进
  // sections.__meta__，完成后置位 .neko-memory/migrate-v0-state.json，此后启动直接跳过。
  // fire-and-forget：绝不阻塞 dsh 启动；单文件失败只记日志（用户拍板 2026-09-10）。
  void ensureV0SessionsMigrated(resolved.projectDir, (m) => ctx.logger.info(m)).catch((e: unknown) => {
    ctx.logger.warn(`neko-memory: migrate-v0 failed (non-fatal): ${e instanceof Error ? e.message : String(e)}`)
  })
  perf(`window-index restored ${windowIndex.size} windows`)

  // 工具注册 + disposer 收集：热重载/重启时旧 fiber 的工具必须注销，
  // 否则新 apply 重复注册同名工具会抛异常 → apply 中断 → 工具/手册/pre-step 全失效
  // （真机踩坑 2026-08-17：04:35 配置变更触发的 reload 后首轮注入消失）。
  const toolDisposers: Array<() => void> = []
  // 记忆门控判定器（issue #38/#28）：工具层经 setMemoryToolGate 读取（活配置闭包）。
  // 写档的整理轮豁免 = isPluginTurn（dream/reflect 指令轮的标记，本文件事件链维护）。
  setMemoryToolGate({
    refuseRead: (ws, sid) => {
      if (workspaceDisabled(ws)) return '记忆对该工作区已停用（disabledWorkspaces 名单）：memory 工具不可用，请更换工作区或调整配置。'
      if (isUntrustedMemoryWorkspace(ws)) return '此工作区自带未信任的外部记忆库（.neko-memory 非本机创建，#64）：memory 工具已暂停。确认这是自己的项目，请让用户执行 /neko-trust 恢复。'
      if (sid === null || !existsSync(memoryDbPath(ws, resolved.projectDir))) return null
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject ? '此窗口已停止读入记忆（记忆参与开关）：注入与检索均已关闭。' : null
    },
    refuseWrite: (ws, sid) => {
      if (workspaceDisabled(ws)) return '记忆对该工作区已停用（disabledWorkspaces 名单）：写入被拒绝。'
      if (isUntrustedMemoryWorkspace(ws)) return '此工作区自带未信任的外部记忆库（.neko-memory 非本机创建，#64）：写入被拒绝。确认这是自己的项目，请让用户执行 /neko-trust 恢复。'
      if (sid === null || !existsSync(memoryDbPath(ws, resolved.projectDir))) return null
      if (isPluginTurn.get(sid) === true) return null // 整理轮豁免：整理轮写入跟随整理档（#38 联动）
      return getDb(ws, resolved.projectDir).getMemoryScope(sid).write ? '此窗口已停止写入记忆（记忆参与开关）。' : null
    },
  })
  registerMemoryTools((t) => {
    const dispose = ctx.tools.register(t)
    if (typeof dispose === 'function') toolDisposers.push(dispose)
  }, resolved.projectDir)
  // dream 扫描/自动反思的门控：停用名单 ∨ 未信任（#64）都不进 sweep。
  const dreamSweepBlocked = (ws: string): boolean => workspaceDisabled(ws) || isUntrustedMemoryWorkspace(ws)
  // 日期轮转备份（内置，随包分发）：每天一份、留 keep 份，周一额外存一份周备份。
  // 与 dream 收尾的 `.bak` 互补——`.bak` 只有一份、还躺在库旁边；这台机器/这个盘出事就一起没。
  // 这份落在记忆家目录（`backup-dir.json` 可指到别的盘），跨日轮转，能往回翻到一周前。
  if (resolved.backup.enabled) {
    const 拍一次 = (): void => {
      try {
        const rep = runBackups({
          workspaces: [...new Set(windowIndex.values())],
          projectDir: resolved.projectDir,
          homeDir: activeHomeDir(),
        })
        if (rep.done.length > 0) ctx.logger.info(`neko-memory: 记忆库备份完成 ${rep.done.length} 份`)
        // 演练结果：备份打不开/是空的/校验不过，要当场喊出来，不能等真出事那天才发现
        for (const d of rep.drills) {
          if (d.ok) ctx.logger.info(`neko-memory: 备份演练通过（${d.file}，${d.rows} 行）`)
          else ctx.logger.warn(`neko-memory: 备份演练失败（${d.file}）：${d.error ?? '未知'}`)
        }
        for (const f of rep.failed) ctx.logger.warn(`neko-memory: 备份失败（${f.db}）：${f.error}`)
      } catch (error) {
        ctx.logger.warn(`neko-memory: 备份任务异常：${String(error)}`)
      }
    }
    const 首拍 = setTimeout(拍一次, 8_000) // 启动后 8 秒拍一次，别和冷启动抢 IO
    首拍.unref?.()
    const 轮询 = setInterval(拍一次, 6 * 60 * 60 * 1000) // 每 6 小时看一次；同一天已拍过会跳过
    轮询.unref?.()
    ctx.effect(() => () => {
      clearTimeout(首拍)
      clearInterval(轮询)
    })
  }
  // 会话列表"已 dream"小月牙信号（用户拍板 2026-08-19）：dream 开始推 dreaming、
  // 完成推 dreamed、有新活动推 active。
  const broadcast = new DreamStateBroadcast(ctx.logger)
  // dream 收尾钩子（#37 增量②）：开启备份时把 memory.db 快照轮转到 .bak（mtime 判
  // 增量幂等；VACUUM INTO 失败静默——备份是兜底措施，绝不影响主流程）。
  const signalDreamState = (sessionId: string, state: 'dreaming' | 'dreamed' | 'active'): void => {
    broadcast.broadcast(sessionId, state)
    if (state === 'dreamed' && resolved.backup.enabled) {
      const wsB = windowIndex.get(sessionId)
      if (wsB !== undefined) {
        try {
          if (backupMemoryDb(wsB, resolved.projectDir)) ctx.logger.info(`neko-memory: memory.db 已备份（dream 收尾触发，${shortSessionId(sessionId)}）`)
        } catch { /* 备份失败不影响主流程 */ }
      }
    }
  }
  const disposeDreamTool = ctx.tools.register(dreamTool(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, dreamSweepBlocked))
  if (typeof disposeDreamTool === 'function') toolDisposers.push(disposeDreamTool)
  ctx.logger.info('neko-memory: memory_remember/search/read/update + memory_dream registered')

  // 记忆系统手册挂进 system prompt（静态文本 → KV 缓存友好；order 130 = 工具指南区间末尾，
  // 与各 tool:* 说明（100–116）列在一起，不独占开头）。
  // systemPrompt 是可选服务（别的 profile 可能没加载 dsh-system-prompt），且 fiber 并发
  // 启动时可能晚于本插件就绪（与 webServer 路由同款竞态）→ 立即试；未就绪每 1s 重试
  // （最多 20 次，同 tryRegisterDreamCommand 模式）。
  // disposer 必须接住（0.1.2 / 0.1.3+ 的 section() 都返回 cordis effect disposer）：
  // 热重载时 fiber dispose 先注销旧段，否则同名重复 insert 抛错会打断整个 apply。
  // 双版本兼容：不假设返回值形状，typeof 校验后才登记（对旧版零影响）。
  let guideRegistered = false
  let guideTimer = 0
  const tryRegisterGuideSection = (attempt: number): void => {
    if (guideRegistered) return
    const svc = (ctx as { get?: (name: string) => unknown }).get?.('systemPrompt') as
      | { section?: (section: { name: string; order: number; text: string }) => unknown }
      | undefined
    if (svc === undefined || typeof svc.section !== 'function') {
      if (attempt < 20) {
        guideTimer = setTimeout(() => tryRegisterGuideSection(attempt + 1), 1000) as unknown as number
      } else {
        ctx.logger.warn('neko-memory: systemPrompt 服务 20s 内未就绪，记忆手册未挂进 system prompt（memory_* 工具不受影响）')
      }
      return
    }
    try {
      const dispose = svc.section({ name: 'neko-memory:guide', order: 130, text: getMemoryGuide() })
      guideRegistered = true
      if (typeof dispose === 'function') toolDisposers.push(dispose)
      ctx.logger.info('neko-memory: guide section registered into system prompt')
    } catch (e) {
      // 重复名冲突等注册错误：重试无意义（旧代未 dispose 时再试还是撞），记日志放弃。
      ctx.logger.warn(`neko-memory: guide section 注册失败（记忆手册缺失，不影响其余功能）: ${e instanceof Error ? e.message : String(e)}`)
      guideRegistered = true
    }
  }
  tryRegisterGuideSection(0)
  toolDisposers.push(() => clearTimeout(guideTimer))

  // 窗口表：只处理低频事件类型（流式 assistant/chunk 每块一个事件，绝不逐块写库）。
  // 节流：同一窗口 5 秒内最多落库一次（内存记 lastWrite，事件循环零阻塞）。
  // 插件注入轮（反思/dream 的 steer 消息轮）内的事件不刷新 last_event_time：
  // dream 轮自身事件会推后窗口活跃度 → 收尾后 last_dream_time < last_event_time
  // → 窗口永远"需要 dream"，配合中断/多进程场景造成反复 dream。
  const lastWindowWrite = new Map<string, number>()
/** 原话块入库节流（2026-11-24）：每个会话 30 秒最多回填一次。 */
const lastChunkWrite = new Map<string, number>()
/** 原话块清理节流：6 小时一次，清 45 天前的（2026-11-24）。 */
let lastPrune = 0
  const isPluginTurn = new Map<string, boolean>() // sid -> 本 turn 是否为 neko-memory 插件轮
  const turnHadMessage = new Map<string, boolean>() // sid -> 本 turn 是否出现过任何 user/message（#36 裸轮判定：dream 任务被 claim 后未及落盘就装配崩溃的轮，全程零消息）
  ctx.on('session/event', (session: { id?: string; header?: SessionHeaderLike }, event: { time?: number; type?: string; data?: unknown }) => {
    perfEvent()
    noteActivity()
    const t = event?.type
    const sid = session?.id
    const cwd = session?.header?.cwd
    // 压缩信号：会话历史被压缩（内容已不在上下文）→ 释放本会话已见记录，
    // 允许之前注入/检索过的记忆被再次命中提取。
    if (t === 'compaction/summary' || t === 'compaction/start') {
      if (typeof sid === 'string' && typeof cwd === 'string') {
        releaseSeen(cwd, sid, resolved.projectDir)
        ctx.logger.info(`neko-memory: compaction signal, released seen memory for session ${shortSessionId(sid)}`)
      }
      return
    }
    // 压缩成功落地（compaction/end 无 error = 表层已替换，v0.21.0）：置重注入待办——
    // 下一个含真实用户消息的 pre-step 重新注入「长期记忆快照 + 本会话查阅过的项目全景」。
    // /compact 手动压缩与 token 压力自动压缩走同一生命周期，都覆盖。
    // 带 error 的 end = 压缩失败、表层未变（原上下文还在），不打标记。
    if (t === 'compaction/end') {
      const err = (event.data as { error?: unknown } | undefined)?.error
      if ((err === undefined || err === null || err === '') && typeof sid === 'string' && typeof cwd === 'string') {
        markReinjectPending(cwd, sid, resolved.projectDir)
        ctx.logger.info(`neko-memory: compaction finished, memory re-injection armed for session ${shortSessionId(sid)}`)
      }
      return
    }
    if (typeof sid === 'string') {
      if (t === 'turn/start') {
        isPluginTurn.set(sid, false) // 新轮重置
        turnHadMessage.set(sid, false) // 新轮重置（#36 裸轮判定基线）
        return
      }
      if (t === 'user/message') {
        turnHadMessage.set(sid, true) // 任何来源的消息都算（裸轮 = 全程零消息）
        const data = event.data as {
          source?: { kind?: string; plugin?: string; form?: string }
          content?: Array<{ type?: string; text?: string }>
        } | undefined
        const src = data?.source
        // 插件自身消息识别（2026-09-05 扩大：原只认 source.kind='plugin'，漏掉两类——
        // ①steer 模式 dream/reflect 指令消息（agent.steer 的 user 帧无 source，含
        // [neko-memory-dream]/[neko-memory-reflect]）；②delegate 打点（session.append
        // ('user/message') 无 source，含【记忆整理标记】等）——实证打点会 touchWindow
        // 把 last_event_time 顶成 dream 时刻：掩盖真实活跃度，且 error 重试窗口被
        // 反复刷新永不超 24h。用户亲手发的消息（source.kind='user'）绝不判 marker，
        // 防引用标记文本误伤。命中 → 指令/打点：不 touchWindow 不刷新活跃度。
        if (src?.kind !== 'user') {
          const msgText = (data?.content ?? [])
            .filter((b) => b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text ?? '')
            .join(' ')
          if (
            msgText.includes(REFLECT_MARKER) ||
            msgText.includes(DREAM_MARKER) ||
            msgText.includes(REFLECT_DELEGATE_MARKER) ||
            msgText.includes(DREAM_DELEGATE_MARKER) ||
            msgText.includes(REFLECT_DONE_DELEGATE_MARKER)
          ) {
            isPluginTurn.set(sid, true) // 反思/dream 指令轮或打点
            return // 不刷新活跃度
          }
        }
      }
      // dream 轮失败即时处理（issue #36 建议二）：宿主的 agent/turn-stopping 只在
      // 「某个 step 成功完成后」发射（dsh-agent-loop turn 循环内唯一发射点，且发射时
      // 本轮 turn/end 还没落日志），首个 step 之前的失败（空 options 装配抛错、
      // pre-step reject 等）永远走不到那里——turn-stopping 的 error 分支对这类失败是
      // 死代码，租约只能等 6h 心跳封顶后被盖章（静默丢记忆）。turn/end 事件在宿主
      // catch/finally 里必然落盘，用在这里兜底：
      // ① 插件轮 error（消息标记已落盘的 dream/reflect 轮）→ handleMemoryTurnFailure；
      // ② 「裸轮」error（本 turn 全程零 user/message）且有活跃 dream 租约 → 同样处理
      //    （dream 任务被 claim 后未及落盘就装配崩溃的形状；窗口此刻非活跃使用场景，
      //    误判代价仅为提前重试一次）。
      if (t === 'turn/end' && (event.data as { reason?: { kind?: string } } | undefined)?.reason?.kind === 'error') {
        const pluginTurn = isPluginTurn.get(sid) === true
        const nakedTurn = turnHadMessage.get(sid) === false // turn/start 已见、其后零消息
        if ((pluginTurn || nakedTurn) && typeof cwd === 'string' && existsSync(memoryDbPath(cwd, resolved.projectDir))) {
          const outcome = handleMemoryTurnFailure(getDb(cwd, resolved.projectDir), sid, cwd, resolved.projectDir)
          if (outcome !== 'none') broadcast.broadcast(sid, 'active') // 摘掉 dreaming 呼吸灯（重试/封存状态由后续 sweep 表达）
        }
      }
      if (isPluginTurn.get(sid)) return // 插件轮内：不 touchWindow
    }
    if (t !== 'user/message' && t !== 'turn/end' && t !== 'assistant/message' && t !== 'tool/result') return
    // 子代理会话不进窗口表/windowIndex：origin==='subagent'（dsh 权威标记，与注入链
    // 同口径）。子代理的记忆活动按归属语义记父窗口名下，自身不是 dream 目标——否则
    // dream fork 出的子代理会话也成待 dream 窗口，dream→再进表→再 dream 递归套娃
    // （2026-09-05 真机实证 8fbc5d59→2f47c15b→63dad87b，depth 无限增长）。
    // 压缩信号处理在上方，不受此 return 影响。
    if (session?.header?.origin === 'subagent') return
    // 记我上一条回话（v0.33.1）：主人回「嗯」「这样，可以」时，该被翻出来的是我刚说的
    // 那件事——下一句没有实词，命中链路就拿这句当检索句。
    if (t === 'assistant/message' && typeof sid === 'string' && typeof cwd === 'string') {
      // 真机形状（2026-11-22 实测）：{ turn, step, message: { role, content: [...] } }，
      // 正文在 data.message.content 里，不是 data.content。
      const data = event.data as { message?: { content?: Array<{ type?: string; text?: string }> }; content?: Array<{ type?: string; text?: string }> } | undefined
      const blocks = data?.message?.content ?? data?.content ?? []
      const myText = blocks
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text as string)
        .join('\n')
        .trim()
      if (myText.length > 0) setLastSay(cwd, sid, myText, resolved.projectDir, event.time)
      // 反馈回路（2026-11-24 的下限版）：这轮注入过哪几条、我的回复里有没有撞上它们的
      // 标题/关键词。撞上就记一次「被用过」——它只说明「字面上碰过」，换了说法就漏记，
      // 所以是下限。攒几天后看 memory_audit 的「常注入却从没用过」那一栏做取舍。
      if (myText.length > 0) {
        try {
          const 待核 = takePending(cwd, sid, resolved.projectDir)
          if (待核.length > 0) {
            const 回复词 = new Set(tokenize(myText).filter((w) => !太常见(w)))
            if (回复词.size > 0) {
              const db0 = getDb(cwd, resolved.projectDir)
              for (const 条 of 待核) {
                const 找到 = db0.findById(条.id)
                if (!找到) continue
                const 特征 = `${找到.row.title ?? ''} ${找到.row.keywords ?? ''}`
                const 中 = tokenize(特征).filter((w) => !太常见(w) && 回复词.has(w))
                // 两个词撞上算用上；只撞上一个时，要求这个词本身够长（英文域名/专名），
                // 否则「插件」「记忆」这种词一撞就计数，等于白记。
                if (中.length >= 2 || (中.length === 1 && 中[0].length >= 3)) {
                  db0.logUsed(条.level as Level, 条.id, event.time ?? Date.now())
                  // 真被用上才算「被想起」：刷新 last_accessed_at，归档曲线从这会儿重算。
                  try { db0.bumpHit(条.level as Level, 条.id) } catch { /* 计数失败不影响对话 */ }
                }
              }
            }
          }
        } catch {
          // 计数失败不影响对话
        }
      }
    }
    // 原话块（2026-11-24）：一轮结束后把这轮原文按轮存进 chunks 表，供以后跨会话翻原话。
    // 节流 30 秒 + 按最后一块的 seq 增量读，避免每个事件都解一遍 zstd。
    if (t === 'turn/end' && typeof sid === 'string' && typeof cwd === 'string') {
      const now = Date.now()
      if (now - (lastChunkWrite.get(sid) ?? 0) > 30_000) {
        lastChunkWrite.set(sid, now)
        try {
          const 文件 = 找会话文件(sid)
          if (文件) {
            const db = getDb(cwd, resolved.projectDir)
            入库日志(db, sid, 文件, db.lastChunkSeq(sid))
            // 2026-12-22：原话是「证据出生证明」回填的唯一来源，自动清理会把还没钉上
            // evidence 的老记忆变成永远无法核对的无根结论。库现在只有几 MB，先保留不清
            // （3650 天 ≈ 不清理）；等写入/巩固时自动把原话摘进 evidence 再恢复短保留期。
            if (now - lastPrune > 6 * 3600_000) {
              lastPrune = now
              db.pruneChunks(3650)
            }
          }
        } catch {
          /* 原话块是加的，失败不影响主流程 */
        }
      }
    }
    if (typeof sid !== 'string' || typeof cwd !== 'string' || typeof event?.time !== 'number') return
    const now = Date.now()
    const last = lastWindowWrite.get(sid) ?? 0
    if (now - last < 5000) return // 节流：5 秒内同窗口只写一次
    lastWindowWrite.set(sid, now)
    const db = getDb(cwd, resolved.projectDir)
    db.touchWindow(sid, cwd, event.time)
    // dream 状态信号：该会话有新活动 → 若曾 dream 过，推 active（去月亮；client 幂等忽略）。
    const win = db.getWindow(sid)
    if (win !== undefined && win.last_dream_time !== null) broadcast.broadcast(sid, 'active')
    windowIndex.set(sid, cwd)
    persistWindowIndex() // 窗口索引落盘（热重载/重启后恢复）
  })

  // 1) 注入：首轮快照（soul/user/设计原则/导引，仅一次）+ 命中链路（第二条起每条真实用户消息都跑）。
  // 首轮判定（真机踩坑 2026-08-16）：不能看 decision.messages[0]——首条用户消息可能与
  // 插件通知消息同批到达（如 user-approval 的 policy 变更通知，source.kind='plugin'），
  // messages[0] 未必是用户消息。正确判定 = 本会话日志里还没有任何 user/message
  // （harness 在 pre-step 之后才 append 当前消息，首条消息时日志必为空）+ 消息列表里
  // 存在真实用户消息（source.kind === 'user'）。
  // 首条消息：只注入长期记忆快照，绝不跑命中链路（用户拍板：命中从第二轮起）。
  // 进程重启后恢复的会话：日志已有 user/message → 视为首轮已注入，只走命中链路。
  const firstUserHandled = new Set<string>()
  // 热路径 fail-open（2026-09-10）：pre-step 是 async 监听器，插件逻辑抛错会沿
  // agent-loop 传播改变宿主 turn 的错误语义。包装器单独持有 next()——宿主 step
  // 自身的错误原样上抛（abort 语义在内），只有本插件自己的注入/检索失败才吞掉
  // （放弃本轮注入、放行原始 decision，与本插件其余路径的 fail-open 同风格）。
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    try {
      // preStepInject 内部把 decision 当透传黑盒（any）；出口 cast 回宿主形状。
      return (await preStepInject({ agent, signal }, decision)) as typeof decision
    } catch (e) {
      try {
        ctx.logger.warn(`neko-memory: pre-step 注入失败（fail-open 放行原始消息）: ${e instanceof Error ? e.message : String(e)}`)
      } catch { /* 日志失败不阻塞 */ }
      return decision
    }
  })

  // decision 形状来自宿主事件映射，这里透传不重塑（内部只做 kind/messages 只读访问）。
  const preStepInject = async ({ agent, signal }: { agent: any; signal: { aborted: boolean } }, decision: any): Promise<unknown> => {
    const t0 = Date.now()
    if (decision === undefined || decision.kind !== 'enter' || signal.aborted) return decision
    if (decision.messages.length === 0) return decision
    // 子代理不注入（origin === 'subagent'，dsh 权威标记）：它们的 prompt 由父代理提供
    // （如 dsh-femo 的角色上下文）。注意不能只看 parentSession——GUI fork/续写的
    // 主会话也有 parentSession（真机踩坑 2026-08-17：fca10feb 被误判为子代理导致注入全失效）。
    if (agent.session.header.origin === 'subagent') return decision
    registerLiveAgent(agent)
    const sid = sessionIdOfAgent(agent)
    const ws = workspaceOfAgent(agent)

    // 真实用户消息（跳过插件通知等，source.kind='plugin' 的进不来）。
    const userMsgs = decision.messages.filter((m: { source?: { kind?: string } }) => m.source?.kind === 'user')
    if (userMsgs.length === 0) return decision // 工具轮/纯插件消息：不注入

    // 外部记忆库信任门（#64）：.neko-memory 非本机创建且未信任 → 全部记忆路径暂停
    //（重注入/首轮快照/引导/命中链都不会走到）。首个用户消息前插一次性说明（不读库、
    // 不算注入），给出 /neko-trust 恢复方式。信任是活检查：/neko-trust 后下一轮即
    // 恢复正常，无需重启。提示记账在全局注册表（工作区文件可预置，不能当标记）。
    if (ws !== null && isUntrustedMemoryWorkspace(ws)) {
      if (!hasExternalNoticeShown(ws)) {
        markExternalNoticeShown(ws)
        try {
          const notice = resolveSlotText('external-memory-notice')
          const rewritten = [...decision.messages]
          rewritten.splice(rewritten.indexOf(userMsgs[0]), 0, createMemoryNoticeMessage(notice))
          ctx.logger.info('neko-memory: external memory library detected — paused until /neko-trust')
          return { ...decision, messages: rewritten }
        } catch {
          /* 提示失败不阻塞：按无提示停用处理 */
        }
      }
      return decision
    }

    // 记忆门控（issue #38/#28）：本窗口「停止读入」或工作区被配置停用 → 跳过全部
    // 注入路径（重注入/首轮快照/引导/命中链）。读的入口统一在此封口。
    if (ws !== null && memoryReadOff(ws, sid)) return decision

    // 压缩重注入（v0.21.0）：compaction/end 成功后置位的待办——下一个含真实用户
    // 消息的请求在消息前注入「长期记忆快照 + 本会话此前查阅过的项目全景」，然后清待办。
    // 本轮不跑命中链路（等同新首轮：快照先行，命中从下一轮起）。待办置位但无可注入
    // 内容（库空且项目全空）也一并清除，避免每个用户消息轮空转重查。
    if (ws && isReinjectPending(ws, sid, resolved.projectDir)) {
      const lastUser = userMsgs[userMsgs.length - 1]
      const db = getDb(ws, resolved.projectDir)
      const reinj = buildReinjection(db, ws, sid, readProjectQueried(ws, sid, resolved.projectDir), {
        hitTopK: resolved.hitTopK,
        titleMax: resolved.titleMax,
      }, resolved.projectDir)
      clearReinjectPending(ws, sid, resolved.projectDir)
      if (reinj !== null) {
        const rewritten = [...decision.messages]
        rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(reinj.text, { kind: 'reinjection', ids: reinj.injectedIds }))
        ctx.logger.info(`neko-memory: post-compaction memory re-injected (${reinj.text.length} chars)`)
        return { ...decision, messages: rewritten }
      }
      return decision
    }

    // 首条用户消息（本进程内每个会话只判定一次）。
    if (!firstUserHandled.has(sid)) {
      firstUserHandled.add(sid)
      let priorUser = 0
      for (const e of sessionEventsOf(agent.session)) {
        const evt = e as { type?: string; data?: { source?: { kind?: string } } }
        if (evt?.type === 'user/message' && evt.data?.source?.kind === 'user') priorUser++
      }
      if (ws) {
        try {
          appendFileSync(join(ws, resolved.projectDir, 'dream-debug.log'), `[${new Date().toISOString()}] pre-step first pid=${process.pid} sid=${shortSessionId(sid)} priorUser=${priorUser} userMsgs=${userMsgs.length}\n`)
        } catch { /* 日志失败不阻塞 */ }
      }
      if (priorUser === 0) {
        // 会话首条消息：只注入长期记忆快照，不跑命中链路。
        if (ws) {
          const firstUser = userMsgs[0]
          const db = getDb(ws, resolved.projectDir)
          if (resolved.autoMigrate && existsSync(join(ws, resolved.projectDir, 'PROJECT.md'))) {
            const n = migrateLegacy(db, ws, resolved.projectDir)
            if (n !== null) ctx.logger.info(`neko-memory: migrated legacy PROJECT.md → SQLite (${n} entries)`)
          }
          const firstText = firstUser.content
            .filter((b: { type?: string; text?: string }) => b.type === 'text' && typeof b.text === 'string')
            .map((b: { text?: string }) => b.text ?? '')
            .join(' ')
          const injected = buildInjection(db, ws, sid, firstText, {
            hitTopK: resolved.hitTopK,
            titleMax: resolved.titleMax,
          }, resolved.projectDir)
          if (injected) {
            const rewritten = [...decision.messages]
            rewritten.splice(rewritten.indexOf(firstUser), 0, createMemorySnapshotMessage(injected.text, { kind: 'initial', ids: injected.injectedIds }))
            ctx.logger.info(`neko-memory: inserted memory snapshot (${injected.text.length} chars) before first user message`)
            return { ...decision, messages: rewritten }
          }
        }
        // 首建提示（issue #37 增量①）：记忆库还是空的（≈刚创建）时，随首轮注入一条
        // 独立通知——库在工作区隐藏目录、误删不 recover，memory_home 可迁出、backup
        // 可兜底。记账 = accessed 痕迹（per-session 至多一次；库有记忆后 isFresh=false
        // 永久短路）。fail-open：任何失败只跳过提示。
        try {
          if (getDb(ws, resolved.projectDir).isFresh() && !readSeen(ws, sid, resolved.projectDir).has(FIRST_CREATE_NOTICE_SEEN_ID)) {
            const firstUser2 = userMsgs[0]
            markAccessed(ws, sid, [FIRST_CREATE_NOTICE_SEEN_ID], resolved.projectDir)
            const notice = resolveSlotText('first-create-notice', { dbPath: join(ws, resolved.projectDir, 'memory.db'), homePath: homedir() })
            const rewritten = [...decision.messages]
            rewritten.splice(rewritten.indexOf(firstUser2), 0, createMemoryNoticeMessage(notice))
            ctx.logger.info('neko-memory: first-create notice injected (fresh memory.db)')
            return { ...decision, messages: rewritten }
          }
        } catch { /* 提示失败不阻塞注入链 */ }
        return decision // 首条消息：不跑命中链路（首轮只注入长期记忆）
      }
      // 恢复的会话（日志已有历史消息）：首轮快照由上个进程注入过，只走命中链路。
    }

    // 首次设置引导（v0.19.0）：promptLang 未配置时，在插件生效后的第一条含真实用户
    // 消息的请求前注入设置任务（AI 只依据用户消息判断语言 → 改 patch → 热重载）。
    // 记账 = sessions/<id>.json 的 accessed 痕迹 '__welcomeGuide__'（per-session 至多一次；
    // accessed 不被 releaseSeen 清除，上下文压缩后不会重注入；配置生效后 promptLang
    // 有值 → 本分支永久短路）。首轮消息不进这里（首轮分支上方已 return——装插件场景
    // 会话早已过首轮，且首轮用户往往还没好好说话，判断语言不可靠）。
    // 作为独立的插件通知消息注入，不改写人类 user 消息。
    if (resolved.promptLang === undefined && ws) {
      const seen = readSeen(ws, sid, resolved.projectDir)
      if (!seen.has(WELCOME_GUIDE_SEEN_ID)) {
        const lastUser = [...decision.messages].reverse().find((m: { source?: { kind?: string } }) => m.source?.kind === 'user')
        if (lastUser !== undefined) {
          markAccessed(ws, sid, [WELCOME_GUIDE_SEEN_ID], resolved.projectDir)
          const guide = resolveSlotText('welcome-guide', { homePath: homedir() })
          const rewritten = [...decision.messages]
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemoryNoticeMessage(guide))
          ctx.logger.info('neko-memory: first-run lang guide injected as independent notice (promptLang unset)')
          return { ...decision, messages: rewritten }
        }
      }
    }

    // 命中链路（从第二条用户消息起）：每条含真实用户消息的请求都跑关键词检索命中
    // （top-K）。工具轮/子步骤的请求消息不含真实用户消息 → 不触发；
    // 命中 id 记入已见，不再重复。
    if (ws) {
      const lastUser = [...decision.messages].reverse().find((m: { source?: { kind?: string } }) => m.source?.kind === 'user')
      if (lastUser !== undefined) {
        const text = lastUser.content
          .filter((b: { type?: string; text?: string }) => b.type === 'text' && typeof b.text === 'string')
          .map((b: { text?: string }) => b.text ?? '')
          .join(' ')
        const db = getDb(ws, resolved.projectDir)
        const hit = buildHitInjection(db, ws, sid, text, {
          hitTopK: resolved.hitTopK,
          titleMax: resolved.titleMax,
        }, resolved.projectDir)
        // 上下文路：检索完再把本轮记进 recent——本轮已经在 query 里，不该重复当暗号。
        try {
          pushRecent(ws, sid, text, resolved.projectDir)
        } catch { /* 记账失败不影响注入 */ }
        try {
          appendFileSync(join(ws, resolved.projectDir, 'dream-debug.log'), `[${new Date().toISOString()}] hit-chain pid=${process.pid} sid=${shortSessionId(sid)} textLen=${text.length} hit=${hit === null ? 'null' : 'yes'}\n`)
        } catch { /* 日志失败不阻塞 */ }
        if (hit !== null) {
          const rewritten = [...decision.messages]
          rewritten.splice(rewritten.indexOf(lastUser), 0, createMemorySnapshotMessage(hit.text, { kind: 'hit', ids: hit.injectedIds }))
          return { ...decision, messages: rewritten }
        }
        // 每天一次的分类体检提醒（主人 2026-11-22 要的「每天一次大分类」）：
        // 一天只提一次、只有真有问题才提；提过就记一天，别每轮念叨。
        try {
          const 今日 = (() => {
            const d = new Date()
            const pad = (n: number): string => String(n).padStart(2, '0')
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
          })()
          const 信号文件 = join(ws, resolved.projectDir, 'audit-signal.json')
          let 上次 = ''
          try {
            上次 = String((JSON.parse(readFileSync(信号文件, 'utf8')) as { day?: string }).day ?? '')
          } catch {
            上次 = ''
          }
          if (上次 !== 今日) {
            const 报告 = auditMemories(db)
            // 只拿「真问题」触发提醒：未分类成规模、或分类明显挂错；
            // 「枝太浅 / 关键词偏少」这类整洁度问题不拿来天天提醒（2026-11-22 拍的，去噪）。
            const 真问题 = 报告.issues.filter((i) => i.kind === '分类可疑').length
            if (报告.unclassified >= 3 || 真问题 > 0) {
              writeFileSync(信号文件, JSON.stringify({ day: 今日, at: Date.now() }), 'utf8')
              const 提醒 = `【今天的记忆分类体检】未分类 ${报告.unclassified} 条、分类可疑 ${真问题} 条。有空时用 memory_audit 看清单，逐条 memory_update 补 path；一次做不完没关系，别为它打断手上的事。`
              const rewritten = [...decision.messages]
              rewritten.splice(rewritten.indexOf(lastUser), 0, createMemoryNoticeMessage(提醒))
              return { ...decision, messages: rewritten }
            }
          }
        } catch { /* 体检失败不影响正常注入 */ }
      }
      if (Date.now() - t0 > 10) {
        // 热路径超 10ms 有鬼。带上 hitQuery 的分段（list=读库+过滤、docs=构造候选、
        // score=打分、confirm=第二道门），省得以后优化靠猜。
        perf(`pre-step hit ${Date.now() - t0}ms list=${hitPerf.list} docs=${hitPerf.docs} score=${hitPerf.score} confirm=${hitPerf.confirm} sid=${shortSessionId(sid)}`)
      }
    }
    return decision
  }

  // 2) turn 结束：dream 轮推进 / 自动反思。
  // 同 pre-step 的 fail-open：同步监听器里抛错（如 advanceDream→steer、DB 读）不允许
  // 改变宿主 turn 收尾语义，吞掉记日志（dream 租约有过期自愈兜底，不会因此卡死）。
  // 反思排队判重（issue #19）：sendMemoryTurn 走 followup 把反思排进「下一轮」，它不在
  // 本 turn 的事件流里，于是 scanTurn().sawReflect 在本 turn 收尾期间恒为 false。0.26.0
  // 起 turn-stopping 在一次收尾窗口内会触发多次（每个 step 收尾、被其它插件 steer 续命
  // 后再触发），每次都再排一条，排 N 条就被后面 N 个 turn 依次消费——真机实测同一反思
  // 连发 4 次，每次都要模型回一句「无需记忆」，白烧 token。
  // 判重键取宿主事件载荷里的 turn（agent/turn-stopping: { agent, turn, signal }）：同一
  // turn 只排一条；反思轮真正跑起来后 sawReflect=true 自然清账；换 turn 键值不同自动放行
  // ——不会像布尔闩那样在「排了却没跑」时永久卡死。载荷无 turn 的宿主退回旧行为。
  const reflectQueuedTurn = new Map<string, number>()
  const MAX_REFLECT_TRACKED = 512

  ctx.on('agent/turn-stopping', ({ agent, turn }) => {
    try {
      turnStoppingCore(agent, turn)
    } catch (e) {
      try {
        ctx.logger.warn(`neko-memory: turn-stopping 处理失败（已忽略）: ${e instanceof Error ? e.message : String(e)}`)
      } catch { /* 日志失败不阻塞 */ }
    }
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- agent 形状来自宿主事件映射，透传不重塑
  const turnStoppingCore = (agent: any, turn?: number): void => {
    const t0 = Date.now()
    if (agent.session.header.origin === 'subagent') return // 子代理不参与（origin 权威判定）
    registerLiveAgent(agent)
    const endReason = lastTurnEndReason(sessionEventsOf(agent.session))
    const dreamTurn = wasDreamTurn(sessionEventsOf(agent.session))
    const wsTs = workspaceOfAgent(agent)
    const sidTs = sessionIdOfAgent(agent)
    if (wsTs) {
      try {
        appendFileSync(join(wsTs, resolved.projectDir, 'dream-debug.log'), `[${new Date().toISOString()}] turn-stopping pid=${process.pid} sid=${shortSessionId(sidTs)} reason=${endReason ?? 'none'} wasDream=${dreamTurn}\n`)
      } catch { /* 日志失败不阻塞 */ }
    }
    // 用户按停止（aborted/interrupted）：不反思、不推进下一组；但 dream 轮必须立即收尾，
    // 否则 DB 租约残留，窗口要等租约过期（30min）才能再 dream。
    if (endReason === 'aborted' || endReason === 'interrupted') {
      if (dreamTurn) abortDream(agent, resolved.projectDir, signalDreamState)
      return
    }
    if (dreamTurn) {
      if (endReason === 'error') {
        // steer 模式 dream 轮执行失败（LLM/网络瞬态故障，非用户中止）：释放租约不封存，
        // 下个检查周期自动重试（与 delegate 路径 done 回调的 error 分支同语义，
        // 2026-09-05 教训：封存会让一次断网永久吞掉窗口的 dream）。
        try {
          if (wsTs && sidTs) getDb(wsTs, resolved.projectDir).releaseDream(sidTs)
        } catch { /* 释放失败不阻塞（租约 30min 过期自愈兜底） */ }
        return
      }
      advanceDream(agent, resolved.projectDir, signalDreamState, resolved.dream.rulesReviewDays) // dream 轮：推进下一组或收尾（含孤儿收尾）
      return
    }

    // 窗口/工作区整理门控（issue #38/#28）：「跳过整理」或工作区停用 → 自动反思一并
    // 挡下（手动 /dream 不受限，手动=明确意愿）。dream 轮推进在上方分支已处理，不受此守卫影响。
    if (wsTs !== null) {
      try {
        if (dreamSweepBlocked(wsTs) || (existsSync(memoryDbPath(wsTs, resolved.projectDir)) && getDb(wsTs, resolved.projectDir).getMemoryScope(sidTs).dream)) return
      } catch {
        /* 门控读失败：放行（fail-open 同风格） */
      }
    }
    if (!resolved.reflect) return
    const ws = workspaceOfAgent(agent)
    if (!ws) return
    const { sawToolCall, lastToolName, sawReflect, turnText } = scanTurn(sessionEventsOf(agent.session))
    if (sawReflect) {
      reflectQueuedTurn.delete(sidTs) // 本 turn 已反思过（含反思轮自身结束）：排队痕迹用完即清
      return
    }
    // 本 turn 已经排过一条（followup 排在 next-turn，事件流里还看不见）→ 不再重复排（issue #19）
    if (turn !== undefined && reflectQueuedTurn.get(sidTs) === turn) return
    if (!sawToolCall) return // 纯聊天轮，不反思
    if (lastToolName !== undefined && lastToolName.startsWith('memory_')) return // 已主动记忆
    if (consecutiveToolSteps(sessionEventsOf(agent.session)) < resolved.reflectTurns) return // 单任务内连续工具 step 不足
    const message = buildReflectMessage(ws, turnText, resolved.projectDir)
    // 反思任务送主会话独立新轮（v0.24 拍板进主会话；2026-09-10 起走 followup 另起
    // 一轮——steer 延续同 turn 会把 AI 的工作汇报顶成中间步骤，见 sendMemoryTurn）。
    // 换模型由下方 agent/request waterfall 承接——本 turn 带 REFLECT_MARKER 时自动覆盖模型。
    if (sendMemoryTurn(agent, message, ws, resolved.projectDir, `reflect sid=${shortSessionId(sidTs)}`)) {
      if (turn !== undefined) {
        reflectQueuedTurn.set(sidTs, turn)
        // 进程级 Map 兜底上限：只保最近 MAX_REFLECT_TRACKED 个会话（Map 保留插入序）。
        while (reflectQueuedTurn.size > MAX_REFLECT_TRACKED) {
          const oldest = reflectQueuedTurn.keys().next().value
          if (oldest === undefined) break
          reflectQueuedTurn.delete(oldest)
        }
      }
      ctx.logger.info(`neko-memory: reflect sent as standalone turn after ${resolved.reflectTurns}+ tool turns`)
    } else {
      ctx.logger.warn('neko-memory: reflect 发送失败（本轮不反思，下轮重试）')
    }
    if (Date.now() - t0 > 20) perf(`turn-stopping slow ${Date.now() - t0}ms`)
  }

  // 2.5) 整理任务换模型（agent/request waterfall，dsh 官方单请求模型覆盖扩展点）：
  //   配置了 delegate.model 时，本会话「反思轮/梦境轮」的请求把 provider/model 覆盖为
  //   配置值，其余请求（正常对话/工具轮）原样放行——触发前换上、轮次结束自动换回，
  //   无状态：判定=当前 turn 的指令消息是否带 [neko-memory-reflect]/[neko-memory-dream]
  //   文本标记（steer 指令消息在请求前已落 log，agent-loop L554 实证；与 wasDreamTurn/
  //   isPluginTurn 同口径），不存在需要清理的"覆盖中"状态——用户中止/崩溃/热重载
  //   都不留脏覆盖。
  // waterfall 契约：listener 必须 return 最终 config（不改也要透传 next() 结果）。
  if (resolved.delegate.modelSpec !== undefined) {
    const spec = resolved.delegate.modelSpec
    ctx.on('agent/request', async (payload: { agent?: { session?: { header?: SessionHeaderLike } } }, next: () => Promise<unknown>) => {
      const config = await next() as { provider?: string; model?: string }
      const agent = payload?.agent
      // 子代理请求不覆盖（fork 子代理已不再由本插件产生；GUI 手动 fork 的照常放行）
      if (agent === undefined || agent.session?.header?.origin === 'subagent') return config
      if (!isMemoryTaskTurn(sessionEventsOf(agent.session as never))) return config
      ctx.logger.info(`neko-memory: memory task turn → model override ${spec.provider ?? '(inherit)'}/${spec.model ?? ''}`)
      return {
        ...config,
        ...(spec.provider !== undefined ? { provider: spec.provider } : {}),
        ...(spec.model !== undefined ? { model: spec.model } : {}),
      }
    })
    ctx.logger.info(`neko-memory: model override armed for reflect/dream turns (${spec.provider ?? '(inherit)'}/${spec.model ?? ''})`)
  }

  // 3) 空闲整理（按窗口；windowIndex 记录 sessionId → workspace）。
  const stopDream = scheduleDream(ctx, resolved.dream, resolved.projectDir, windowIndex, signalDreamState, dreamSweepBlocked)
  ctx.logger.info(
    `neko-memory: dream scheduled (idle ${resolved.dream.idleMinutes}m, suppress ${resolved.dream.suppressWindows.map((w) => `${w.start}-${w.end}`).join(' ')} lead ${resolved.dream.suppressLeadMinutes}m, every ${resolved.dream.checkMinutes}m, tz ${resolved.dream.timeZone}, rules review ${resolved.dream.rulesReviewDays}d)`,
  )

  // 4) 会话列表"已 dream"图标数据面（仿 neko-eyes describe 路由，webServer 可选服务）：
  //    - GET /neko-memory/dreamed-sessions：全量快照（client 挂载/重连时拉一次）；
  //    - GET /neko-memory/dream-events：SSE 长连接，dream 完成/新活动时推送增量信号（事件驱动，无轮询）。
  // webServer 服务可能晚于本插件就绪（fiber 并发启动竞态——实测 3080 重启后 apply 时
  // webServer 未注册 → 路由缺失、SPA fallback 接管；热重载时代服务早已就绪无此问题）。
  // 修复：立即尝试；未就绪则每 1s 重试（最多 20 次）；dispose 时清理定时器。
  // 注册挂 ctx.effect：fiber dispose 时自动注销（super-injector 热重载契约——裸注册在
  // 热重载时残留路由 → 下次 apply duplicate 报错）。
  const routeDisposers: Array<() => void> = []
  let routeTimer = 0
  const tryRegisterDreamRoutes = (attempt: number): void => {
    const ws = (ctx as { get?: (name: string) => unknown }).get?.('webServer') as
      | { register?: (route: { kind: 'exact'; path: string; handler: (req: unknown, res: unknown) => void }) => () => void }
      | undefined
    if (ws !== undefined && typeof ws.register === 'function') {
      // #57：动态路由全部过鉴权闸（与官方 /api 同闸）——webServer.register 不经过
      // dsh-client-connection 的鉴权层，裸注册曾跨站可读可写。连接服务整个缺失时
      // 保守 503（鉴权不可用就宁可不可用）。静态资源型路由（本插件无）保持开放。
      // 连接服务可能晚于路由注册就绪（与 webServer 同款启动竞态）。注册时取一次会把
      // 它永久绑成 undefined，之后每条请求都走「鉴权不可用」的 503（2026-12-08 实测
      // 冷启动后 dreamed-sessions / skip-dreams 一直 503，热重载才恢复）。所以请求时现取。
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const gated = (handler: (req: any, res: any) => void): ((req: unknown, res: unknown) => void) =>
        (req, res) => (authGate(connectionAuthOf(ctx), handler) as (req: unknown, res: unknown) => void)(req, res)
      const registerOne = (route: { kind: 'exact'; path: string; handler: (req: unknown, res: unknown) => void }): void => {
        try {
          routeDisposers.push(ctx.effect(() => ws.register(route)))
        } catch (e) {
          ctx.logger.warn(`neko-memory: route ${route.path} 注册失败: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
      registerOne({
        kind: 'exact',
        path: '/neko-memory/dreamed-sessions',
        handler: gated((_req, res) => {
          void (async () => {
            try {
              const sessionPersistence = (ctx as { get?: (name: string) => unknown }).get?.('sessionPersistence') as
                | { list?: () => Promise<ReadonlyArray<PersistedSessionLike>> }
                | undefined
              const sessions = typeof sessionPersistence?.list === 'function' ? await sessionPersistence.list() : []
              const states = collectDreamStates(sessions, resolved.projectDir)
              writeJson(res, 200, { sessionIds: states.dreamed, dreamingIds: states.dreaming })
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) })
            }
          })()
        }),
      })
      registerOne({
        kind: 'exact',
        path: '/neko-memory/dream-events',
        handler: gated((req, res) => broadcast.handle(req as never, res as never)),
      })
      // 记忆参与门控（v0.16.0 跳过 dream → v0.30.0 三档门控，issue #38 的数据面）：
      //    - GET  /neko-memory/skip-dreams → { sessionIds, scopes }（全部已知工作区
      //      合并；scopes = 每窗口三档明细，sessionIds 保留旧客户端的 dream 档子集）；
      //    - POST /neko-memory/skip-dreams { sessionId, field, value }（三档）或
      //      { sessionId, skip }（旧形态 = dream 档），写库后经既有事件通道推
      //      skip/unskip（dream 档，图标旧通道兼容）+ scope 明细（面板/新客户端）；
      //      同实例多标签页即时同步，跨实例靠重连对账补齐——与 dream 图标同一限制）。
      registerOne({
        kind: 'exact',
        path: '/neko-memory/skip-dreams',
        handler: gated((req, res) => {
          void (async () => {
            try {
              if ((req as { method?: string }).method === 'POST') {
                const body = await readJsonBody(req) as { sessionId?: unknown; skip?: unknown; field?: unknown; value?: unknown }
                const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
                if (sessionId.length === 0) return writeJson(res, 400, { ok: false, error: 'sessionId required' })
                // 双形态：{ sessionId, skip }（v0.16.0 旧客户端）= dream 档；
                // { sessionId, field, value }（v0.30.0 面板）= 三档任一。
                let field: 'dream' | 'inject' | 'write' = 'dream'
                let value = body.skip === true
                if (body.field !== undefined) {
                  if (body.field !== 'dream' && body.field !== 'inject' && body.field !== 'write') {
                    return writeJson(res, 400, { ok: false, error: 'field must be dream|inject|write' })
                  }
                  field = body.field
                  value = body.value === true
                }
                const ws = await resolveWorkspaceForSession(ctx, sessionId)
                if (ws === null) return writeJson(res, 404, { ok: false, error: 'unknown session (no workspace)' })
                getDb(ws, resolved.projectDir).setMemoryScopeField(sessionId, field, value)
                if (field === 'dream') broadcast.broadcast(sessionId, value ? 'skip' : 'unskip') // dream 图标旧通道
                broadcast.broadcastScope(sessionId, field, value) // 面板/新客户端通道
                ctx.logger.info(`neko-memory: memory scope ${field}=${value ? 'on' : 'off'} for ${shortSessionId(sessionId)}`)
                return writeJson(res, 200, { ok: true, field, value })
              }
              const workspaces = new Set<string>()
              for (const [, w] of windowIndex) {
                if (typeof w === 'string' && w.length > 0) workspaces.add(w)
              }
              const ids = new Set<string>()
              const scopes: Array<{ sessionId: string; dream: boolean; inject: boolean; write: boolean }> = []
              for (const w of workspaces) {
                if (!existsSync(memoryDbPath(w, resolved.projectDir))) continue // 无记忆库不新建（collectDreamStates 同款）
                try {
                  for (const sc of getDb(w, resolved.projectDir).listMemoryScopes()) {
                    scopes.push({ sessionId: sc.session_id, dream: sc.dream, inject: sc.inject, write: sc.write })
                    if (sc.dream) ids.add(sc.session_id) // 旧客户端字段（dream 档子集）
                  }
                } catch {
                  /* 单工作区库损坏：跳过 */
                }
              }
              writeJson(res, 200, { sessionIds: [...ids], scopes })
            } catch (e) {
              writeJson(res, 500, { ok: false, error: e instanceof Error ? e.message : String(e) })
            }
          })()
        }),
      })
      ctx.logger.info('neko-memory: dreamed-sessions snapshot + dream-events SSE + skip-dreams routes registered (behind auth gate)')
      return
    }
    if (attempt < 20) {
      routeTimer = setTimeout(() => tryRegisterDreamRoutes(attempt + 1), 1000) as unknown as number
    } else {
      ctx.logger.warn('neko-memory: webServer 服务 20s 内未就绪，会话列表 dream 图标数据路由未注册')
    }
  }
  tryRegisterDreamRoutes(0)

  // 5) 用户命令 /dream（dsh 命令平面，可选服务）：输入框敲 /dream 手动唤起本窗口
  //    dream，斜杠菜单经 commands.list 自动列出（零客户端改动）。commands 服务可能
  //    晚于本插件就绪（fiber 并发启动竞态，同 webServer 路由）→ 立即尝试 + 每 1s
  //    重试（最多 20 次）；注册挂 ctx.effect：热重载/dispose 自动注销（裸注册在
  //    热重载时残留 → 下次 apply duplicate 报错）。
  const commandDisposers: Array<() => void> = []
  let commandTimer = 0
  const tryRegisterDreamCommand = (attempt: number): void => {
    const commands = (ctx as { get?: (name: string) => unknown }).get?.('commands') as
      | { register?: (definition: unknown) => unknown }
      | undefined
    if (commands !== undefined && typeof commands.register === 'function') {
      try {
        commandDisposers.push(ctx.effect(() => commands.register(dreamCommandDefinition(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, dreamSweepBlocked))))
        ctx.logger.info('neko-memory: /dream user command registered')
      } catch (e) {
        ctx.logger.warn(`neko-memory: /dream 命令注册失败: ${e instanceof Error ? e.message : String(e)}`)
      }
      // /neko-trust（#64）：信任当前工作区自带的记忆库。与 /dream 同平面同注册契约
      //（commands 可选服务 + ctx.effect 清理）；定义在 trust.ts（无 ctx 依赖）。
      try {
        commandDisposers.push(ctx.effect(() => commands.register(trustCommandDefinition())))
        ctx.logger.info('neko-memory: /neko-trust user command registered')
      } catch (e) {
        ctx.logger.warn(`neko-memory: /neko-trust 命令注册失败: ${e instanceof Error ? e.message : String(e)}`)
      }
      return
    }
    if (attempt < 20) {
      commandTimer = setTimeout(() => tryRegisterDreamCommand(attempt + 1), 1000) as unknown as number
    } else {
      ctx.logger.warn('neko-memory: commands 服务 20s 内未就绪，/dream 用户命令未注册（memory_dream 工具不受影响）')
    }
  }
  tryRegisterDreamCommand(0)

  ctx.on('dispose', () => {
    for (const dispose of toolDisposers) {
      try {
        dispose()
      } catch {
        /* 注销失败不阻塞 */
      }
    }
    for (const dispose of routeDisposers) {
      try {
        dispose()
      } catch {
        /* 注销失败不阻塞 */
      }
    }
    for (const dispose of commandDisposers) {
      try {
        dispose()
      } catch {
        /* 注销失败不阻塞 */
      }
    }
    clearTimeout(routeTimer)
    clearTimeout(commandTimer)
    stopDream()
    disposeDreamHeartbeats() // 热重载不残留 dream 租约心跳定时器
    broadcast.dispose()
    try {
      closeAllDbs()
    } catch {
      /* 关库失败不阻塞清理链 */
    }
  })
}



// re-export 供测试/调试/其他插件
export { PLUGIN_SOURCE, REFLECT_MARKER }
export { parseModelSpec, REFLECT_DELEGATE_MARKER, REFLECT_DONE_DELEGATE_MARKER, DREAM_DELEGATE_MARKER } from './delegate.js'
export { Config } from './core/config.js'
export { collectDreamStates, headerOf, type PersistedSessionLike } from './dream-signal.js'
export { MemoryDb, memoryDbPath, getDb, closeAllDbs, backupMemoryDb, LEVELS, newId, PROJECT_SUBCATEGORIES, projectList, projectCovers, projectLabel, relativeTime, isGlobalProject, isGlobalScope, globalProjectMarker, GLOBAL_PROJECT_CANON, GLOBAL_PROJECT_CANON_EN } from './db.js'
export { migrateLegacy } from './migrate.js'
export { buildHitInjection, buildInjection, buildReinjection, buildProjectSectionText, readSeen, markSearched, markAccessed, readInjected, markInjected, markProjectQueried, readProjectQueried, markWritten, readWritten, markReinjectPending, clearReinjectPending, isReinjectPending, pushRecent, readRecent, MAX_RECENT, MAX_REINJECT_PROJECTS, MAX_REINJECT_WRITTEN, sessionsFile, getCurrentProject, setCurrentProject, releaseSeen } from './inject.js'
export { buildReflectMessage, consecutiveToolSteps, scanTurn } from './reflect.js'
export { tokenize, stemEn, search, findSimilar, topicDrift, recencyWeight, withLater, looksLikeCorrection } from './bm25.js'
export { fillTemplate, keyedValue, resolveSlotText, setPromptLang, getPromptLang, DEFAULT_LANG, SLOTS } from './prompt-loader.js'
export { DEFAULT_HOME_DIR, activeHomeDir, setActiveHomeDir, dshHomeDir, pluginRootDir, homeDirPresets, resolveHomeDir, switchHomeDir, type HomeDirSwitch } from './home-dir.js'
export { setMemoryToolGate, registerMemoryTools } from './tools.js'
export { authGate, connectionAuthOf } from './auth-gate.js'
export { collectDreamRounds, buildDreamMessage, windowNeedsDream, DREAM_MARKER, noteActivity, hourInTimeZone, minutesInTimeZone, isDreamSuppressed, startWindowDream, resumeAndDream, advanceDream, abortDream, recoverInterruptedDream, handleMemoryTurnFailure, dreamSweepTick, dreamCommandDefinition, isSubagentAgent, dreamSweepOnce, type DreamConfig } from './dream.js'
