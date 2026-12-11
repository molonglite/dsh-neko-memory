/** neko-memory — 工具：update。 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { isAbsolute, resolve } from 'node:path'
import { statSync } from 'node:fs'
import { findSimilar, looksLikeCorrection, search, tokenize, withLater, type RankedHit } from '../bm25.js'
import { getDb, getDreamWorkspace, globalProjectMarker, isGlobalProject, normalizePath, projectCovers, projectLabel, projectList, relativeTime, STATUSES, type Level, LEVELS, type MemoryPatch, type MemoryRow, type ProjectSubcategory, type Status, PROJECT_SUBCATEGORIES } from '../db.js'
import { auditMemories, buildTree, renderAudit, renderTree } from '../tree.js'
import { 找最近的会话, 抽行, 解会话日志, 检索原文, 渲染原文 } from '../recall.js'
import { fillTemplate, keyedValue } from '../prompt-loader.js'
import { activeHomeDir, homeDirPresets, resolveHomeDir, switchHomeDir } from '../home-dir.js'

/** tools.md 键值取用（prompt 文案外置 v0.19.0）：缺键时 keyedValue throw。 */
import { buildProjectSectionText, buildProjectBriefText, markProjectQueried, markWritten, readSeen, markAccessed, markSearched, setCurrentProject } from '../inject.js'
import { mergeHits, scrubSecrets, scrubSummary, type ScrubHit } from '../scrub.js'
import { 核对引号 } from '../quotes.js'
import { 抽到期日 } from '../timeparse.js'
import { 决定情绪, 编码情绪, 解析情绪值, 情绪方向 } from '../emotion.js'
import { 搜块 } from '../chunks.js'
import { T, L, refuseOrThrow, describeArg, normalizeKeywords, coerceNumber, coerceBoolean, filterSearchable, workspaceOf, sessionIdOf, extractKeywords, similarity, DEDUP_THRESHOLD } from './shared.js'

/** 有效期入参 → 毫秒：ISO/常见日期串直接 Date.parse，「月底前」「3天后」这类走抽到期日。
 *  空字符串 = null（清掉，恢复长期有效）；认不出就抛，别静默当没传。 */
function 解析有效期(v: unknown, 字段: string): number | null | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.trim()
  if (!s) return null
  const t = Date.parse(s)
  if (Number.isFinite(t)) return t
  const 命中 = 抽到期日(s, Date.now())
  if (命中.length > 0) return 命中[0].at
  throw new Error(`memory_update: ${字段} 认不出日期「${s}」，请写 2026-12-31 这种，或者「月底前」「3天后」`)
}

export function updateTool(dir: string): ToolDefinition {
  return {
    name: 'memory_update',
    description: T('memory_update.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: T('memory_update.param.id') },
        content: { type: 'string', description: T('memory_update.param.content') },
        status: { type: 'string', enum: [...STATUSES], description: T('memory_update.param.status') },
        importance: { type: 'integer', description: T('memory_update.param.importance') },
        goal: { type: 'string', description: T('memory_update.param.goal') },
        project: { type: 'string', description: T('memory_update.param.project') },
        keywords: { type: 'array', items: { type: 'string' }, description: T('memory_update.param.keywords') },
        valid_until: {
          type: 'string',
          description: '这条记忆到什么时候就不再作数（"2026-12-31" 或 "月底前"/"3天后"）。传空字符串=清掉（恢复长期有效）。过期后不注入、不参与检索，数据还在。',
        },
        valid_from: {
          type: 'string',
          description: '这条从什么时候开始算数，格式同上。只在补录旧事时用；不填就是从创建时间算起。',
        },
        superseded_by: {
          type: 'string',
          description: '被哪条记忆接管了（那条的 id）。通常配合 status=superseded 一起用。传空字符串=清掉。',
        },
        evidence: {
          type: 'string',
          description: '证据：支持或推翻这条的原文/出处，一行一条（最多 5 行）。推翻的证据优先于支持——它才是这条会变成 contested/superseded 的理由。',
        },
        path: {
          type: 'string',
          description: '改这条记忆的分类树路径（形如「聊天/QQ/群聊/某群(群号)」）。传空字符串表示清成未分类。',
        },
        ask: {
          type: 'string',
          description: '补/改问句形态（这条记忆「人会怎么问」）。传空字符串清空。',
        },
        emotion: {
          type: 'object',
          additionalProperties: false,
          required: ['mood'],
          description: '改这条记忆当时的心情（可选）。给了就按方向+强度存，覆盖原来抽出来的。只改心情、不动正文也可以用。',
          properties: {
            mood: { type: 'string', enum: [...情绪方向], description: '方向：calm 平静 / happy 开心 / curious 好奇 / focused 专注 / tired 累 / annoyed 烦 / down 低落 / lonely 想人 / soft 心软 / sulk 生闷气' },
            strength: { type: 'integer', minimum: 1, maximum: 3, default: 2, description: '深浅：1 有点、2 比较、3 特别' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          level: { type: 'string' },
          scrubbed: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['kind', 'count'],
              properties: { kind: { type: 'string' }, count: { type: 'integer' } },
            },
            description: '本次被遮蔽的凭据（写入期脱敏：密钥/令牌/私钥/口令原文不落库）',
          },
          scrubNote: { type: 'string' },
        },
      },
      render: (_args, value) => {
        const v = value as { ok?: boolean; level?: unknown; id?: unknown; scrubNote?: unknown }
        const note = typeof v.scrubNote === 'string' ? `（${v.scrubNote}）` : ''
        return [{ type: 'text' as const, text: v.ok ? `✅ 已更新（${String(v.level ?? '')} ${String(v.id ?? '').slice(0, 8)}）${note}。` : '更新失败：未找到该记忆。' }]
      },
    },
    async execute(args: unknown, exec: ToolRunContext) {
      refuseOrThrow('write', exec)
      const parsed = args as { id?: unknown; content?: unknown; status?: unknown; importance?: unknown; goal?: unknown; project?: unknown; keywords?: unknown; path?: unknown; ask?: unknown; valid_until?: unknown; valid_from?: unknown; superseded_by?: unknown; evidence?: unknown; emotion?: unknown }
      const id = typeof parsed.id === 'string' ? parsed.id.trim() : ''
      if (!id) throw new Error('memory_update: id 不能为空')
      const workspace = workspaceOf(exec)
      if (!workspace) throw new Error('memory_update: 无法确定工作区（会话无 cwd）')
      const db = getDb(workspace, dir)
      const sessionId = sessionIdOf(exec)
      // 写路径必须歧义拒绝（#62）：findById 取首条 + 拿解析出的全 id 去 update，
      // 会绕过 db.update 内部的 LIKE 歧义守卫、静默改错条目。多命中 → 报错列候选。
      const matches = db.findByIdAll(id)
      if (matches.length > 1) {
        const list = matches
          .map((m) => `${m.level}:${m.row.id.slice(0, 8)} ${m.row.title || m.row.content.slice(0, 40)}`)
          .join('；')
        throw new Error(`memory_update: 短 id "${id}" 命中 ${matches.length} 条（${list}），请改用完整 id`)
      }
      const found = matches[0]
      if (!found) return { ok: false, id, level: '' }
      const patch: MemoryPatch = {}
      // 写入期凭据脱敏：update 也走同一道闸（改内容/目标/项目/关键词都要扫）。
      const updateHits: ScrubHit[] = []
      const scrubbedText = (v: string): string => {
        const r = scrubSecrets(v)
        updateHits.push(...r.hits)
        return r.text
      }
      const 指定情绪 = 解析情绪值(parsed.emotion)
      if (typeof parsed.content === 'string' && parsed.content.trim()) {
        patch.content = scrubbedText(parsed.content.trim())
        // 正文换了，心情索引跟着换（2026-12-10）：显式 emotion 优先，其次正文末尾〔心情〕，都没有就置空。
        patch.emotion = 决定情绪(parsed.emotion, patch.content)
      } else if (指定情绪) {
        // 只改心情、不动正文。
        patch.emotion = 编码情绪(指定情绪)
      }
      if (typeof parsed.status === 'string' && STATUSES.includes(parsed.status as Status)) patch.status = parsed.status as MemoryPatch['status']
      const importanceRaw = coerceNumber(parsed.importance)
      if (importanceRaw !== undefined) patch.importance = Math.round(importanceRaw)
      if (typeof parsed.goal === 'string' && parsed.goal.trim() && found.level === 'topic') patch.goal = scrubbedText(parsed.goal.trim())
      if (typeof parsed.project === 'string' && (found.level === 'project' || found.level === 'fact' || found.level === 'lesson' || found.level === 'rules' || found.level === 'topic')) {
        const cleared = parsed.project.trim() === ''
        patch.project = cleared ? null : scrubbedText(parsed.project.trim())
        // 锚定当前 project（命中检索限定"全局+当前项目"）；"全局"、清空归属、多项目（逗号分隔）不锚定。
        if (!cleared && !isGlobalProject(String(patch.project)) && !String(patch.project).includes(',')) setCurrentProject(workspace, sessionId ?? 'unknown', patch.project, dir)
      }
      {
        // 空数组 / 未提供 = 不更新（用户拍板：防 AI 幻觉"不想改关键词"却传 [] 把关键词全清空）；
        // 字符串形态经通道兜底归一后同样接受（issue #24）。
        const kw = normalizeKeywords(parsed.keywords)
        if (kw.length > 0) patch.keywords = kw.map((k) => scrubbedText(k))
      }
      // 分类路径：传空字符串=清成未分类；传了非空值=归一后覆盖。
      if (typeof parsed.path === 'string') patch.path = normalizePath(parsed.path)
      // 问句形态：传空字符串=清空；非空=按 remember 同一套规则归一。
      if (typeof parsed.ask === 'string') {
        const 句 = parsed.ask.split(/[\n；;]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3).join('\n').slice(0, 200)
        patch.ask = 句 || null
      }
      // 有效期（2026-12-08）：valid_until = 这条记忆本身到什么时候不作数；到期后不注入、不检索，
      // 但行还在、改动史还在——错的不是数据没了，是别再拿它当事实。
      if (parsed.valid_until !== undefined) {
        const t = 解析有效期(parsed.valid_until, 'valid_until')
        if (t !== undefined) patch.valid_until = t
      }
      if (parsed.valid_from !== undefined) {
        const t = 解析有效期(parsed.valid_from, 'valid_from')
        if (t !== undefined) patch.valid_from = t
      }
      // 接管者：存全 id（短 id 先解析，歧义/不存在都报错，别静默存一个指不到的 id）。
      if (typeof parsed.superseded_by === 'string') {
        const s = parsed.superseded_by.trim()
        if (!s) patch.superseded_by = null
        else {
          const 目标 = db.findByIdAll(s)
          if (目标.length === 0) throw new Error(`memory_update: superseded_by 指向的记忆「${s}」不存在`)
          if (目标.length > 1) throw new Error(`memory_update: superseded_by 短 id「${s}」命中 ${目标.length} 条，请用完整 id`)
          patch.superseded_by = 目标[0].row.id
        }
      }
      // 证据：一行一条，最多 5 行（再多就不是证据是抄书了）。
      if (typeof parsed.evidence === 'string') {
        const 行 = parsed.evidence.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 5).join('\n')
        patch.evidence = 行 ? scrubbedText(行) : null
      }
      // 记忆时间戳 = 最后更新时间：db.update 内部自动刷新 updated_at（任何 update 都刷新）。
      // patch 为空（如只想传 keywords:[] 表达"不更新"）→ 视为调用成功、无字段变化。
      const ok = Object.keys(patch).length > 0 ? db.update(found.level, found.row.id, patch) : true
      if (ok && Object.keys(patch).length > 0) {
        // 改动历史（本地增强）：动作按 status 变更细分，其余算 update。
        const 动作: Record<string, string> = {
          archived: 'archive', stale: 'stale', active: 'restore',
          superseded: 'supersede', rejected: 'reject', contested: 'contest', candidate: 'candidate',
        }
        const action = (patch.status && 动作[patch.status]) || 'update'
        // 覆盖 content 的改写，把旧正文一起留底（2026-12-07，别让改动不可逆）。
        db.logEdit(found.level, found.row.id, action, sessionId, patch.content != null ? found.row.content : null)
      }
      // 写痕迹（v0.23.0）：实际落库（patch 非空且 update 成功）才记——空 patch 无字段变化不算写。
      if (ok && Object.keys(patch).length > 0) markWritten(workspace, sessionId ?? 'unknown', [found.row.id], dir)
      const mergedHits = mergeHits(updateHits)
      return { ok, id: found.row.id, level: found.level, ...(mergedHits.length ? { scrubbed: mergedHits, scrubNote: scrubSummary(mergedHits) } : {}) }
    },
    presentCall(args: unknown): { card: 'generic'; title: string; kind: 'write' } {
      const parsed = args as { id?: unknown; status?: unknown }
      return { card: 'generic', title: `memory_update: ${String(parsed.id ?? '').slice(0, 8)}${parsed.status ? ` → ${String(parsed.status)}` : ''}`, kind: 'write' }
    },
  }
}

