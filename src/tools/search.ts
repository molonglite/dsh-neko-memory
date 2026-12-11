/** neko-memory — 工具：search。 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isAbsolute, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { 主库行 } from '../store/primary.js'
import { findSimilar, looksLikeCorrection, search, tokenize, withLater, type RankedHit } from '../bm25.js'
import { getDb, getDreamWorkspace, globalProjectMarker, isGlobalProject, normalizePath, projectCovers, projectLabel, projectList, relativeTime, type Level, LEVELS, type MemoryPatch, type MemoryRow, type ProjectSubcategory, PROJECT_SUBCATEGORIES } from '../db.js'
import { auditMemories, buildTree, renderAudit, renderTree } from '../tree.js'
import { 找最近的会话, 抽行, 解会话日志, 检索原文, 渲染原文 } from '../recall.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from '../home-dir.js'
import { perf } from '../core/logs.js'

/** tools.md 键值取用（prompt 文案外置 v0.19.0）：缺键时 keyedValue throw。 */
import { buildProjectSectionText, buildProjectBriefText, markProjectQueried, markWritten, readSeen, markAccessed, markSearched, setCurrentProject } from '../inject.js'
import { mergeHits, scrubSecrets, scrubSummary, type ScrubHit } from '../scrub.js'
import { 核对引号 } from '../quotes.js'
import { 抽到期日 } from '../timeparse.js'
import { 当前情绪, 心情差 } from '../emotion.js'
import { 搜块 } from '../chunks.js'
import { T, L, refuseOrThrow, describeArg, normalizeKeywords, coerceNumber, coerceBoolean, filterSearchable, workspaceOf, sessionIdOf, extractKeywords, similarity, DEDUP_THRESHOLD } from './shared.js'

export function searchTool(dir: string): ToolDefinition {
  return {
    name: 'memory_search',
    description: T('memory_search.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: T('memory_search.param.query') },
        level: { type: 'string', description: T('memory_search.param.level') },
        project: { type: 'string', description: T('memory_search.param.project') },
        path: { type: 'string', description: '只看某条分类枝（前缀闭包）：传「聊天/QQ」= 这一枝下所有层级；不传=全库。' },
        status: { type: 'string', description: T('memory_search.param.status') },
        days: { type: 'integer', minimum: 1, maximum: 3650, description: T('memory_search.param.days') },
        k: { type: 'integer', minimum: 1, maximum: 50, default: 10, description: T('memory_search.param.k') },
        content_max: { type: 'integer', minimum: 0, maximum: 5000, default: 300, description: T('memory_search.param.content_max') },
        explain: { type: 'boolean', default: false, description: T('memory_search.param.explain') },
        chunks: { type: 'boolean', default: true, description: '同时搜「原话块」（往期会话的原文），默认开；只想看记忆条目就传 false' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['note', 'hits'],
        properties: {
          note: { type: 'string', description: T('memory_search.out.note') },
          related: {
            type: 'array',
            description: '可能相关：和命中条目内容高相似的记忆（一条记忆常常只是桥，另一头没上榜），不占名次',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'level', 'content', 'shared', 'relatedTo'],
              properties: {
                id: { type: 'string' },
                level: { type: 'string' },
                title: { type: 'string' },
                content: { type: 'string' },
                shared: { type: 'array', items: { type: 'string' }, description: '它和 relatedTo 那条共享的关键词（同一个楼号/店号/版本号算强连接）' },
                relatedTo: { type: 'string', description: '它跟哪条命中相关（那条的 id）' },
              },
            },
          },
          chunks: {
            type: 'array',
            description: '往期会话的原文片段（原话块）：记忆是压过的摘要，这里给原话',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['session', 'at', 'text'],
              properties: {
                session: { type: 'string', description: '会话短 id' },
                at: { type: 'number', description: '这一轮的时刻（毫秒时间戳，0=不知道）' },
                seqFrom: { type: 'number' },
                seqTo: { type: 'number' },
                text: { type: 'string', description: '原话（一轮一段）' },
              },
            },
          },
          hits: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'level'],
              properties: {
                id: { type: 'string', description: T('memory_search.out.hits.id') },
                level: { type: 'string' },
                title: { type: 'string' },
                content: { type: 'string' },
                keywords: { type: 'array', items: { type: 'string' }, description: T('memory_search.out.hits.keywords') },
                project: { type: 'string', description: T('memory_search.out.hits.project') },
                score: { type: 'number' },
                updated_at: { type: 'number', description: T('memory_search.out.hits.updated_at') },
                laterThan: { type: 'string', description: '这条是「更晚的说法」，补在 laterThan 指向的那条记忆后面' },
                correction: { type: 'boolean', description: 'true = 这条是对早前说法的更正，冲突时以它为准' },
                dueIn: { type: 'number', description: '今天到点的事（0=今天到期，负数=已过期几天）；这类排在结果最后，不占名次' },
                explain: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['bm25', 'importance', 'recencyWeight', 'status'],
                  properties: {
                    bm25: { type: 'number', description: T('memory_search.out.hits.explain') },
                    importance: { type: 'number' },
                    recencyWeight: { type: 'number' },
                    status: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const v = value as { note?: string; hits?: Array<{ id?: string; level?: string; content?: string; keywords?: unknown; project?: string | null; updated_at?: number | null }>; related?: Array<{ id?: string; level?: string; content?: string; shared?: unknown; relatedTo?: string }>; chunks?: Array<{ session?: string; at?: number; text?: string }> }
        const lines = [String(v.note ?? '')]
        for (const h of v.hits ?? []) {
          // 检索元数据视图：归属 + id + 相对时间 + 关键词（无关键词回退原文开头）；原文内容不显示。
          const kw = (Array.isArray(h.keywords) ? h.keywords : []).filter((x): x is string => typeof x === 'string' && x.length > 0)
          const about = kw.length > 0 ? kw.join(', ') : `${String(h.content ?? '').slice(0, 40)}…`
          // 归属显示：'全局'=真全局；null=未标记（可能是数据 bug）；多值 join '/'（如 dsh/femo）。
          const proj = `${projectLabel(h.project)} : ${String(h.level ?? '')}`
          const rel = relativeTime(h.updated_at ?? null)
          lines.push(`[${proj}] [${String(h.id ?? '')}] [${rel}] 关于：${about}`)
        }
        // 原话块（2026-11-25）：记忆是摘要，这里是往期会话原文，命中就贴出来。
        for (const c of v.chunks ?? []) {
          const 日 = c.at && c.at > 1.6e12 ? new Date(c.at).toISOString().slice(0, 10) : '日期不明'
          const 短 = String(c.session ?? '').replace(/^session-/, '').slice(0, 8)
          // 原文里常有一堆空行（我回话时一行一句），显示前压一压，别占版面
          const 文 = String(c.text ?? '').replace(/\n{2,}/g, '\n').slice(0, 220)
          lines.push(`〔原话 ${日} · ${短}〕${文}`)
        }
        // 关联条目（2026-12-09 主人要的）：命中一条常常只是「桥」，另一头在库里但没上榜。
        for (const r of v.related ?? []) {
          const 文 = String(r.content ?? '').replace(/\s+/g, ' ').slice(0, 90)
          const 共 = Array.isArray(r.shared) ? r.shared.join(', ') : ''
          lines.push(`  〔关联→${String(r.relatedTo ?? '').slice(0, 8)}〕[${String(r.level ?? '')}] [${String(r.id ?? '')}] 共同：${共}：${文}`)
        }
        return lines.map((t) => ({ type: 'text' as const, text: t }))
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      // 计时（2026-12-05 主人：「加着，到时候再删了」）：闲时/满载对比用，写 perf.log。
      const t0 = Date.now()
      refuseOrThrow('read', exec)
      const parsed = args as { query?: unknown; level?: unknown; project?: unknown; status?: unknown; days?: unknown; k?: unknown; content_max?: unknown; explain?: unknown; path?: unknown; chunks?: unknown }
      const explain = parsed.explain === true
      const query = typeof parsed.query === 'string' ? parsed.query.trim() : ''
      if (!query) throw new Error('memory_search: query 必填且不能为空（例：{"query": "关键词"}）；浏览项目全貌请用 memory_project')
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_search: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const sessionId = sessionIdOf(exec)
      const seen = readSeen(workspace, sessionId ?? 'unknown', dir)
      // project/status 支持逗号多选（OR 语义，用户拍板 2026-08-19）。
      const projectList = typeof parsed.project === 'string' && parsed.project.trim()
        ? parsed.project.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
        : []
      const project = projectList.length > 0 ? projectList : null
      // 锚定当前 project（命中检索限定"全局+当前项目"）；单值才锚定，"全局"不锚定。
      if (projectList.length === 1 && !isGlobalProject(projectList[0])) setCurrentProject(workspace, sessionId ?? 'unknown', projectList[0], dir)
      const statusList = typeof parsed.status === 'string' && parsed.status.trim()
        ? parsed.status.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
        : []
      const status = statusList.length > 0 ? statusList : null
      const daysRaw = coerceNumber(parsed.days)
      const days = daysRaw !== undefined && daysRaw > 0 ? daysRaw : null
      const kRaw = coerceNumber(parsed.k)
      const k = kRaw !== undefined ? Math.max(1, Math.min(50, Math.round(kRaw))) : 10
      const cmRaw = coerceNumber(parsed.content_max)
      const contentMax = cmRaw !== undefined ? Math.max(0, Math.min(5000, Math.round(cmRaw))) : 300

      const levels: Level[] = typeof parsed.level === 'string' && parsed.level.trim()
        ? parsed.level.split(',').map((s) => s.trim()).filter((s): s is Level => (LEVELS as readonly string[]).includes(s))
        : (['fact', 'lesson', 'topic', 'rules'] as Level[])
      const rows = [
        ...levels.flatMap((lv) => {
          // 'all' = 不过滤 → 全量直出（#68：listSearchable 只出 active+todo-stale，
          // archived 在 db 层就被滤掉，"all" 名不符实）。单一非默认 status → db 层过滤；
          // 多选 → 全量取出后 filterSearchable 过滤；默认 active（+todo stale）。
          if (statusList.includes('all')) return db.list(lv)
          if (statusList.length === 1 && statusList[0] !== 'active') return db.list(lv, { status: statusList[0] as MemoryRow['status'] })
          if (statusList.length > 1) return db.list(lv)
          return db.listSearchable(lv)
        }),
        // 主库叠加（2026-12-05 方案 2）：小镇/网校里检索也能翻到主库；同 workspace 时为空。
        ...主库行(workspace, dir).filter((r) => (levels as string[]).includes(r.level)),
      ]
      // 查询参数过滤（project/status/days/path）；不再预排除已见/本 session 建立的记忆。
      const filtered = filterSearchable(rows, { project, status, days, path: normalizePath(parsed.path) })
      const byId = new Map(filtered.map((r) => [r.id, r]))
      const docs = filtered.map((r) => ({
        id: r.id,
        level: r.level,
        title: r.title,
        content: r.content,
        keywords: r.keywords,
        importance: r.importance,
        created_at: r.created_at,
        updated_at: r.updated_at,
        last_accessed_at: r.last_accessed_at ?? null,
      }))
      // 全量排名（分高到低）后分段选取（用户拍板 2026-08-19）：
      //   前 5 条无脑取（不排除任何记忆，含已见/本 session 建立的）；
      //   第 6 名起逐个往下，绕开已见（injected+searched）的记忆补足，保证新信息。
      const ranked = search(query, docs, { k: docs.length, explain, dueWindowDays: 1, now: Date.now() })
      // 到期条目单独一列（不参与名次）：排在结果最后，标 dueIn，提示「今天到点」。
      const 到点 = ranked.filter((h) => h.dueIn !== undefined).slice(0, 3)
      const blindCount = Math.min(5, k)
      const blind = ranked.slice(0, blindCount)
      const fresh: RankedHit[] = []
      for (const h of ranked.slice(blindCount)) {
        if (fresh.length >= k - blindCount) break
        if (h.dueIn !== undefined) continue
        if (seen.has(h.id)) continue
        fresh.push(h)
      }
      // 旧说法→新说法（2026-11-21）：同一问法下更晚的那条常常排不进前 k，
      // 模型就拿着旧版本答。给前 3 条命中各配最多 2 条「更晚的说法」。
      const hits = [
        ...withLater([...blind, ...fresh], ranked, { max: 2 }),
        ...到点.filter((h) => !blind.some((b) => b.id === h.id) && !fresh.some((f) => f.id === h.id)),
      ]
      for (const h of hits) db.bumpHit(h.level as Level, h.id)
      markSearched(workspace, sessionId ?? 'unknown', hits.map((h) => h.id), dir)
      // 按记忆时间戳（updated_at）重排：旧→新；null 视为最旧（从未封存/更新）。
      // 心情对得上的先露头（2026-12-10）：emotion 跟当前心情同向的排最前，同向里强度越贴越靠前。
      // 只改顺序，不动分数；只看 emotion 列——不去正文里补抽（正文里引用的格式示例会误判，
      // 且主人 2026-12-10 说过老的不用补）。
      const 此刻心情 = 当前情绪()
      const 心情距 = new Map<string, number>()
      for (const h of hits) {
        const d = 心情差(byId.get(h.id)?.emotion ?? null, 此刻心情)
        if (d != null) 心情距.set(h.id, d)
      }
      const reordered = [...hits].sort((a, b) => {
        const ea = 心情距.get(a.id)
        const eb = 心情距.get(b.id)
        const ga = ea === undefined ? 1 : 0
        const gb = eb === undefined ? 1 : 0
        if (ga !== gb) return ga - gb
        if (ea !== undefined && eb !== undefined && ea !== eb) return ea - eb
        return (a.updated_at ?? 0) - (b.updated_at ?? 0)
      })
      // 关联条目（2026-12-09 主人要的）：命中一条常常只是「桥」，它连着的那头在库里却没上榜。
      // 不用内容相似度——实测中文短条目余弦互相普遍 <0.13，阈值分不开；改用「共享关键词」：
      // 同一个楼号/店号/版本号 = 连着同一个点。含数字或英文的词算硬连接（纯日期不算），
      // 没有硬词时要至少共享 2 个词才带出来。
      const 关联: Array<{ id: string; level: string; title: string | null; content: string; shared: string[]; relatedTo: string }> = []
      const 已取 = new Set(hits.map((h) => h.id))
      // 只排「自己已经过期」的（valid_until 到点了）：旧记忆如果有强连接就留着，
      // 它可能到现在还作数；作不作数看有效期，不看新旧（2026-12-09 主人定的口径）。
      const 现在 = Date.now()
      const 纯日期 = /^\d{4}-\d{1,2}-\d{1,2}$/
      const 是硬词 = (k: string): boolean => !纯日期.test(k) && (/\d/.test(k) || /[a-z]{3,}/.test(k))
      for (const h of reordered.slice(0, 2)) {
        const hk = new Set((byId.get(h.id)?.keywords ?? []).map((k) => k.toLowerCase()))
        if (hk.size === 0) continue
        const cands: Array<{ row: MemoryRow; shared: string[]; score: number }> = []
        for (const r of filtered) {
          if (已取.has(r.id)) continue
          if (r.valid_until != null && r.valid_until <= 现在) continue
          const shared = (r.keywords ?? []).map((k) => k.toLowerCase()).filter((k) => hk.has(k))
          if (shared.length === 0) continue
          const hard = shared.filter(是硬词)
          if (hard.length === 0 && shared.length < 2) continue
          cands.push({ row: r, shared, score: hard.length * 2 + shared.length })
        }
        cands.sort((a, b) => b.score - a.score)
        for (const c of cands) {
          已取.add(c.row.id)
          关联.push({ id: c.row.id, level: c.row.level, title: c.row.title, content: c.row.content, shared: c.shared, relatedTo: h.id })
          if (关联.length >= 5) break
        }
          if (关联.length >= 5) break
      }
      // 原话块（2026-11-25）：记忆条目是压过的摘要，原文在 chunks 表里。
      // 只认往期会话（本场用 memory_recall 翻，免得跟眼前这段重复）；默认开，可传 chunks:false 关掉。
      const 原话 = parsed.chunks === false
        ? []
        : 搜块(db, query, { k: 2, 排除会话: sessionId ?? undefined, now: Date.now() })
      perf(`memory_search ${Date.now() - t0}ms hits=${hits.length} chunks=${原话.length}`)
      return {
        note: '如果冲突，以最新的为准。时间戳较旧的条目可作为事情发展过程的参考。如果你确实需要更多细节，可以直接去聊天记录里搜索相关关键词。',
        related: 关联.map((r) => ({
          id: r.id,
          level: r.level,
          title: r.title ?? '',
          content: contentMax > 0 ? r.content.slice(0, contentMax) : r.content,
          shared: r.shared,
          relatedTo: r.relatedTo,
        })),
        chunks: 原话.map((c) => ({
          session: c.session,
          at: c.at,
          seqFrom: c.seqFrom,
          seqTo: c.seqTo,
          text: c.text.length > 400 ? `${c.text.slice(0, 400)}…` : c.text,
        })),
        hits: reordered.map((h) => {
          const row = byId.get(h.id)
          return {
            id: h.id,
            level: h.level,
            title: h.title ?? '',
            content: contentMax > 0 ? h.content.slice(0, contentMax) : h.content,
            keywords: row?.keywords ?? [],
            project: row?.project ?? '',
            score: Math.round(h.score * 100) / 100,
            updated_at: h.updated_at ?? 0,
            ...(h.laterThan ? { laterThan: h.laterThan } : {}),
            ...(h.dueIn !== undefined ? { dueIn: h.dueIn } : {}),
            ...(looksLikeCorrection(h.content) ? { correction: true } : {}),
            // 可解释检索（#51）：explain=true 时附分项得分。状态过滤是检索前的二值
            // 过滤、不进打分——这里补 status 字段让分解完整。
            ...(explain
              ? {
                  explain: {
                    bm25: h.explain?.bm25 ?? 0,
                    importance: row?.importance ?? 0,
                    recencyWeight: h.explain?.recencyWeight ?? 1,
                    status: row?.status ?? 'active',
                  },
                }
              : {}),
          }
        }),
      }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'read' } {
      const parsed = args as { query?: unknown }
      return { card: 'generic', title: `memory_search: ${String(parsed.query ?? '').slice(0, 40)}`, kind: 'read' }
    },
  }
}

