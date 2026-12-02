/** neko-memory — dream：sweep（2026-12 重构拆分）。 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDb, projectList, type Level, type MemoryRow } from '../db.js'
import { decompressAllFrames } from '../migrate-v0.js'
import { fillTemplate, keyedValue, resolveSlotText } from '../prompt-loader.js'
import { readSeen, readWritten } from '../inject.js'
import { workspaceOf } from '../tools.js'
import { DEFAULT_RULES_REVIEW_DAYS } from '../defaults.js'
import { PLUGIN_SOURCE } from '../source.js'
import { shortSessionId, dreamLog } from './messages.js'
import { DREAM_LEASE_MS, liveAgents, startWindowDream, recoverInterruptedDream, windowNeedsDream } from './run.js'
import { isDreamSuppressed } from './time.js'

function readLastRouteFromSessionLog(sessionId: string): { provider: string; model: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) return null // sid 拼路径前的防御（来自 windows 表，正常恒过）
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  for (const rootName of ['sessions', 'archived-sessions']) {
    const root = join(home, rootName)
    let projDirs: string[]
    try {
      if (!existsSync(root)) continue
      projDirs = readdirSync(root)
    } catch {
      continue
    }
    for (const proj of projDirs) {
      // 两代文件名并存（v4 现行 / v0 旧名），与 migrate-v0 listSessionFiles 同款兼容
      for (const file of [join(root, proj, sessionId, 'session.v4.jsonl.zstd'), join(root, proj, sessionId, 'session.jsonl.zstd')]) {
        if (!existsSync(file)) continue
        try {
          const lines = decompressAllFrames(readFileSync(file)).toString('utf8').split('\n')
          for (let i = lines.length - 1; i >= 0; i--) {
            const line = lines[i]
            if (!line.includes('"request/header"')) continue
            let ev: { data?: { header?: { config?: { provider?: unknown; model?: unknown } } } }
            try {
              ev = JSON.parse(line) as typeof ev
            } catch {
              continue
            }
            const cfg = ev?.data?.header?.config
            if (
              cfg !== undefined && cfg !== null &&
              typeof cfg.provider === 'string' && cfg.provider.length > 0 &&
              typeof cfg.model === 'string' && cfg.model.length > 0
            ) return { provider: cfg.provider, model: cfg.model }
          }
        } catch {
          /* 单文件损坏/解压失败：试下一个候选 */
        }
      }
    }
  }
  return null
}

/** resume 前解析该会话应使用的路由：原会话路由（会话日志）→ 部署默认选择 → null。 */
function resolveResumeRoute(ctx: Context, sessionId: string): { provider: string; model: string; source: 'session-log' | 'default-selection' } | null {
  const fromLog = readLastRouteFromSessionLog(sessionId)
  if (fromLog !== null) return { ...fromLog, source: 'session-log' }
  try {
    const svc = (ctx as { get?: (name: string) => unknown }).get?.('agentDefaultModel') as
      | { currentSelection?: () => { provider?: unknown; model?: unknown } }
      | undefined
    const sel = typeof svc?.currentSelection === 'function' ? svc.currentSelection() : null
    if (
      sel !== null && sel !== undefined &&
      typeof sel.provider === 'string' && sel.provider.length > 0 &&
      typeof sel.model === 'string' && sel.model.length > 0
    ) return { provider: sel.provider, model: sel.model, source: 'default-selection' }
  } catch {
    /* 默认模型服务不可用/读失败：落到裸 resume（turn-failed 处理兜底） */
  }
  return null
}

/** Restore cold sessions through the ordinary-session owner when available, or
 *  the route-aware agents service on legacy Hosts, then recheck dream eligibility.
 *  Never create a replacement session on failure. The in-flight set prevents
 *  overlapping checks from restoring the same id twice. */
const resumeInFlight = new Set<string>()

/** resume 永久失败退避（进程级）：'session not found' 的窗口短期不会复活——会话文件
 *  不在本实例 home（跨实例窗口：两实例共享 windows 表，3080/3081 互试对方会话必失败；
 *  或已删除会话）。按周期重试纯属浪费+日志刷屏（2026-09-04/05 实测：每周期数十次
 *  'agent-resume-failed session not found'，dream-debug.log 一天 2MB+）。失败后 6h 内
 *  不再尝试本实例 resume；进程重启清零（每轮只多试一次，无害）。 */
const RESUME_BACKOFF_MS = 6 * 3600_000
const resumeFailedAt = new Map<string, number>()

function resumeBackoffActive(sessionId: string): boolean {
  const at = resumeFailedAt.get(sessionId)
  return at !== undefined && Date.now() - at < RESUME_BACKOFF_MS
}

function markResumeFailed(sessionId: string): void {
  resumeFailedAt.set(sessionId, Date.now())
  if (resumeFailedAt.size <= 512) return
  const now = Date.now()
  for (const [sid, at] of resumeFailedAt) {
    if (now - at >= RESUME_BACKOFF_MS) resumeFailedAt.delete(sid)
  }
}

/** 子代理会话判定（与 index.ts 注入链路同口径）：origin === 'subagent' 为 dsh 权威标记；
 *  delegationDepth > 0 作双保险。不能只看 parentSession——GUI fork/续写的主会话也有
 *  parentSession（2026-08-17 真机踩坑 fca10feb 误判）。 */
export function isSubagentAgent(agent: unknown): boolean {
  const header = (agent as { session?: { header?: { origin?: unknown; delegationDepth?: unknown } } })
    ?.session?.header
  if (header === undefined || header === null) return false
  if (header.origin === 'subagent') return true
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
}

/** 已判定不参与自动 dream 的窗口（进程级缓存），两类来源：①origin/depth 判定为
 *  子代理会话；②resume resolve 但 agent 无可用 header（实测=子代理会话：dsh 对 fork
 *  子代理的 resume 返回不可用句柄，主会话 resume 恒返回完整 agent）。dream 只归主
 *  窗口——子代理会话（历史 delegate fork 的、或用户手动 fork 的）虽然会进 windows 表/windowIndex（它们也产生
 *  事件），但不是 dream 目标，否则 dream 子代理→再进表→再被 dream→depth 无限套娃
 *  （2026-09-05 真机实证 8fbc5d59→2f47c15b→63dad87b，猫猫拍板：主窗口主 session
 *  负责 dream）。手动 /dream 与 memory_dream 不经此过滤（手动=明确意愿）。
 *  进程重启清零：每窗口最多多 resume 一次，无害。 */
const autoDreamSkipWindows = new Set<string>()

/** resolveAgent 返回形状告警去重（进程级）：形状不认识的宿主每个窗口只记一次日志。 */
const resumeShapeWarned = new Set<string>()

export async function resumeAndDream(ctx: Context, sessionId: string, workspace: string, dir: string, onDreamState: DreamStateCallback | undefined, cfg: DreamConfig): Promise<void> {
  const log = (msg: string): void => dreamLog(workspace, dir, msg)
  const sid = shortSessionId(sessionId)
  if (resumeInFlight.has(sessionId)) return
  if (resumeBackoffActive(sessionId)) return // not-found 退避期内：静默跳过
  resumeInFlight.add(sessionId)
  try {
    // The ordinary-session owner restores model selection, the preset and its tools.
    // Raw factory resume, even with a model, omits the preset and scoped tools.
    const sessionsSvc = (ctx as { get?: (name: string) => unknown }).get?.('sessionController') as
      | { resolveAgent?: (id: string) => Promise<{ agent: unknown } | { error: { message: string } }> }
      | undefined
    let agent: unknown
    if (sessionsSvc !== undefined && typeof sessionsSvc.resolveAgent === 'function') {
      log(`check resume owner sid=${sid} via sessionController`)
      const resolved = await sessionsSvc.resolveAgent(sessionId) as unknown
      const r = resolved as Record<string, unknown> | null
      // 形状守卫：认识的返回只有 {agent} / {error} 两种。宿主版本差异给出别的形状
      // 时绝不能落到下面 unusable-agent 分支——那会进 autoDreamSkipWindows 永久跳过，
      // 窗口的 auto-dream 被静默禁用到进程重启且现场无从排查。记一次日志、本周期
      // 跳过、下个 sweep 重试（不进任何缓存表）。
      if (r === null || typeof r !== 'object' || (!('agent' in r) && !('error' in r))) {
        if (!resumeShapeWarned.has(sessionId)) {
          resumeShapeWarned.add(sessionId)
          const keys = r !== null && typeof r === 'object' ? Object.keys(r).join(',') : String(r)
          log(`check resume owner sid=${sid} 未识别的 resolveAgent 返回形状（keys=${keys}）-> 本周期跳过，不记永久跳过`)
        }
        return
      }
      if ('error' in r) throw new Error(String((r as { error?: { message?: string } }).error?.message ?? 'resolveAgent error'))
      agent = (r as { agent?: unknown }).agent
    } else {
      // Legacy Hosts do not expose the ordinary-session controller as a service.
      const agentsSvc = (ctx as { get?: (name: string) => unknown }).get?.('agents') as
        | { resume?: (options: { resumeSessionId: string; agentOptions?: { provider: string; model: string } }) => Promise<unknown> }
        | undefined
      if (agentsSvc === undefined || typeof agentsSvc.resume !== 'function') {
        log(`check agent-resume-unavailable sid=${sid} service=${agentsSvc ? 'yes' : 'no'}`)
        return
      }
      const route = resolveResumeRoute(ctx, sessionId)
      if (route === null) log(`check resume no-route sid=${sid} -> resume without agentOptions (turn-failed 兜底)`)
      else log(`check resume route sid=${sid} provider=${route.provider} model=${route.model} source=${route.source}`)
      const resumed = await agentsSvc.resume({
        resumeSessionId: sessionId,
        ...(route === null ? {} : { agentOptions: { provider: route.provider, model: route.model } }),
      })
      agent = (resumed as { agent?: unknown })?.agent ?? resumed
    }
    const header = (agent as { session?: { header?: { id?: unknown; origin?: unknown; delegationDepth?: unknown } } })
      ?.session?.header
    if (header === undefined || header === null || typeof header.id !== 'string' || header.id.length === 0) {
      // An unusable identity must not start a dream or be retried by every sweep.
      autoDreamSkipWindows.add(sessionId)
      log(`check resume unusable-agent sid=${sid} -> skip`)
      return
    }
    log(`check agent-resumed sid=${sid}`)
    if (isSubagentAgent(agent)) {
      autoDreamSkipWindows.add(sessionId)
      log(`check resume skip-subagent sid=${sid}`)
      return // 子代理会话不是 dream 目标（dream 只归主窗口）
    }
    const db = getDb(workspace, dir)
    const w = db.getWindow(sessionId)
    if (!w || !windowNeedsDream(w)) return // 恢复期间超 24h / 已 dream 过
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 60_000) return // 恢复期间窗口被碰，空闲不足
    if (db.getDreamLease(sessionId) !== null) return // 恢复期间别处已启动 dream
    startWindowDream(ctx, agent as { session?: { header?: { id?: string } } }, workspace, dir, onDreamState, cfg.rulesReviewDays)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    // 'session not found' = 会话文件不在本实例 home（跨实例/已删除）：永久性失败，
    // 记退避止血；其余错误（瞬时异常）不退避，下周期照常重试。
    if (msg.includes('not found')) markResumeFailed(sessionId)
    log(`check agent-resume-failed sid=${sid} err=${msg}`)
  } finally {
    resumeInFlight.delete(sessionId)
  }
}

/** dream 自动扫描单轮（scheduleDream 定时驱动；导出供测试直调）。
 *  峰时抑制/全局检查门在 scheduleDream 里，这里只做窗口遍历与启动。
 *  每轮最多 start 一个窗口（start 成功即返回，剩余下周期继续——清积压限速）。 */
export function dreamSweepOnce(ctx: Context, cfg: DreamConfig, dir: string, windowIndex: Map<string, string>, onDreamState?: DreamStateCallback, workspaceDisabled?: (ws: string) => boolean): void {
  // 已归档会话集合（registry 全局归档；服务不可用时跳过检查）
  const archived = new Set<string>()
  try {
    const reg = (ctx as { get?: (name: string) => unknown }).get?.('workspaceRegistry') as
      | { archivedSessionIds?: readonly string[] }
      | undefined
    for (const id of reg?.archivedSessionIds ?? []) archived.add(id)
  } catch {
    /* workspaceRegistry 不可用：不做归档过滤 */
  }
  for (const [sessionId, workspace] of windowIndex) {
    if (archived.has(sessionId)) continue // 已归档 = 当不存在
    if (workspaceDisabled?.(workspace) === true) continue // 工作区停用（#28）：连库都不开
    if (autoDreamSkipWindows.has(sessionId)) continue // 子代理/不可恢复窗口：进程级缓存命中，连 agent 都不取
    const db = getDb(workspace, dir)
    // 用户跳过（v0.16.0 侧边栏菜单 toggle）：本窗口不自动 dream。
    // 只挡自动触发——/dream 命令与 memory_dream 工具（手动=明确意愿）不受限；
    // 租约过期补收尾也不受影响（清理语义，防僵尸租约堵死后续手动触发）。
    if (db.isDreamSkipped(sessionId)) continue
    const w = db.getWindow(sessionId)
    if (!w || !windowNeedsDream(w)) continue
    const lease = db.getDreamLease(sessionId)
    dreamLog(workspace, dir, `check sid=${shortSessionId(sessionId)} active=${lease !== null} idle=${Math.round((Date.now() - w.last_event_time) / 1000)}s`)
    // 进行中 dream：只在租约过期（主人已死）时补收尾；活跃则跳过（别处正在 dream）
    if (lease !== null) {
      if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
        recoverInterruptedDream(db, sessionId, workspace, dir)
        // 零进展释放（issue #36）≠ 整理完成：去月亮（active）；封存路径照旧 dreamed。
        const wAfter = db.getWindow(sessionId)
        onDreamState?.(sessionId, wAfter !== undefined && wAfter.last_dream_time !== null ? 'dreamed' : 'active')
      }
      continue
    }
    // 窗口级 idle（用户拍板：session 最近 idleMinutes 无动作才 dream）：
    // 用 db 持久化的 last_event_time 判定——不受模块实例/热重载影响。
    // （空闲判定完全按窗口自身 last_event_time，与全局/其他窗口活动无关，
    //   避免活跃窗口拖累已空闲窗口导致 dream 永不触发。）
    if (Date.now() - w.last_event_time < cfg.idleMinutes * 60_000) continue
    const agentsSvc = typeof ctx.get === 'function'
      ? (ctx.get('agents') as { get?: (id: unknown) => unknown } | undefined)
      : undefined
    const agent =
      liveAgents.get(sessionId) ??
      (agentsSvc !== undefined && typeof agentsSvc.get === 'function' ? agentsSvc.get(sessionId) : undefined)
    if (!agent) {
      // 进程内无该窗口 agent（重启后 liveAgents 清空）：异步从 persistence 恢复
      // （factory.resume，与 GUI 打开会话同路径）后再 dream——挂着的窗口不因重启
      // 丢 dream 资格（2026-09-01 用户拍板）。fire-and-forget：不阻塞本轮检查，
      // resumeInFlight 防重入，失败静默降级为旧行为（只跳过不 dream）。
      dreamLog(workspace, dir, `check agent-missing sid=${shortSessionId(sessionId)} -> try resume`)
      void resumeAndDream(ctx, sessionId, workspace, dir, onDreamState, cfg)
      continue
    }
    if (isSubagentAgent(agent)) {
      // 子代理会话窗口：不 dream（否则 dream 子代理→再进表→再被 dream 无限递归）。
      // 记入缓存后后续周期在循环顶部直接跳过，不再打 check 日志。
      autoDreamSkipWindows.add(sessionId)
      dreamLog(workspace, dir, `check skip-subagent sid=${shortSessionId(sessionId)}`)
      continue
    }
    const started = startWindowDream(ctx, agent as never, workspace, dir, onDreamState, cfg.rulesReviewDays)
    if (started) return // 一轮一个窗口
  }
}

/** dream 检查单 tick（scheduleDream 的定时体；导出供测试直调）。
 *  cfg 支持对象或 getter（活配置，issue #26）：getter 每 tick 现读，enabled=false
 *  时在任何 DB 操作（含 60s 检查门的 SQLite 往返）之前短路。
 *  定时器里的未捕获异常会终止整个 dsh 进程（插件不得杀宿主，2026-09-10 实测
 *  过一次：0.1.5 的 steer 抛错把进程带崩）。整体兜一层：单次检查失败只记日志，
 *  下个周期照常重试。各窗口/各步骤自身仍各自降级，这里只作最后一道保险。 */
export function dreamSweepTick(ctx: Context, cfg: DreamConfig | (() => DreamConfig | undefined), dir: string, windowIndex: Map<string, string>, onDreamState?: DreamStateCallback, workspaceDisabled?: (ws: string) => boolean): void {
  try {
    const c = typeof cfg === 'function' ? cfg() : cfg
    if (c === undefined || !c.enabled) return
    // 峰时抑制（用户拍板 2026-08-19）：北京时间 09:00–12:00 / 14:00–18:00
    // （API 峰谷电价峰时）及各自开始前 15 分钟不触发；峰时结束后本周期直接
    // return，等下一个检查周期自然触发。进行中的 dream 不打断。
    if (isDreamSuppressed(c)) return
    // 全局检查门（防多实例/多定时器叠加）：60 秒内只有一个实例真正执行检查。
    // 根因：热重载/多 fiber 并存时 dispose 未必清理旧 setInterval → 检查频率
    // 远高于 checkMinutes → 同一窗口被反复 start。用共享库的原子抢占做节流，
    // 与 claimDream（start 幂等）+ recoverInterruptedDream（中断自愈）闭环。
    // 工作区按字典序取首个：windowIndex 是插入序 Map，两实例插入序不同时会各自
    // 抢不同库的门 → 门失效（2026-09-10 复核）；排序后只要有公共工作区，必然
    // 选中同一块库的同一条门记录。零交集的多实例本来无共享状态，无需共门。
    const gateWorkspaces = [...new Set(windowIndex.values())].sort()
    if (gateWorkspaces.length === 0 || !getDb(gateWorkspaces[0], dir).claimCheckGate(60_000)) return
    dreamSweepOnce(ctx, c, dir, windowIndex, onDreamState, workspaceDisabled)
  } catch (error: unknown) {
    console.warn(`[neko-memory] dream sweep failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** 后台定时检查（自调度 setTimeout + dispose 清理；cordis 无内置定时器）。
 *  判定纯时间化（用户拍板）：窗口最后发言在 24h 内 且 最后动作不是 dream
 *  （last_dream_time < last_event_time）；不依赖 live agent 存在性。
 *  已归档的会话（workspaceRegistry.archivedSessionIds）视为不存在，不 dream（用户拍板）。
 *  执行时尝试取 agent（liveAgents 或 ctx.agents.get），进程重启后取不到 → 跳过（旧窗口精神）。
 *  自调度（issue #26）：checkMinutes 是活值——每 tick 现读现排下一轮（setInterval 的
 *  周期在启动时定型，改配置永远不生效）；cfg 支持对象（兼容旧调用/测试）或 getter
 *  （活配置）。enabled 状态转换打一行日志（静默跳过与没跑在日志里同形，去观测盲点）。 */
export function scheduleDream(ctx: Context, cfg: DreamConfig | (() => DreamConfig | undefined), dir = '.neko-memory', windowIndex: Map<string, string>, onDreamState?: DreamStateCallback, workspaceDisabled?: (ws: string) => boolean): () => void {
  const read = typeof cfg === 'function' ? cfg : (): DreamConfig => cfg
  const checkMinutesOf = (c: DreamConfig | undefined): number =>
    typeof c?.checkMinutes === 'number' && Number.isFinite(c.checkMinutes) && c.checkMinutes >= 1 ? c.checkMinutes : 15
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let lastEnabled: boolean | undefined
  const arm = (minutes: number): void => {
    if (stopped) return
    timer = setTimeout(tick, minutes * 60_000)
    // #60：自调度链同样不阻宿主退出（dispose 仍 clearTimeout，停止语义不变）。
    if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
  }
  const tick = (): void => {
    let c: DreamConfig | undefined
    try {
      c = read()
      if (c !== undefined && c.enabled !== lastEnabled) {
        lastEnabled = c.enabled
        ctx.logger.info(`neko-memory: dream 调度器${c.enabled ? '启用' : '停用'}（配置热生效，issue #26）`)
      }
      dreamSweepTick(ctx, c, dir, windowIndex, onDreamState, workspaceDisabled)
    } finally {
      arm(checkMinutesOf(c)) // read 抛错时 c=undefined → 按 15min 兜底重排，循环不断
    }
  }
  let initial: DreamConfig | undefined
  try {
    initial = read()
  } catch {
    /* 首读失败：按默认周期起跑，tick 内再试 */
  }
  arm(checkMinutesOf(initial))
  return (): void => {
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** 会话活跃度跟踪（模块级，单进程足够）。 */
let lastActivityAt = Date.now()
export function noteActivity(): void {
  lastActivityAt = Date.now()
}
export function lastActivity(): number {
  return lastActivityAt
}

