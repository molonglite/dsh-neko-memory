/**
 * 分类树（path）相关的纯计算：建树 + 体检。
 *
 * 两条原则（用户拍板 2026-11-22）：
 *  ① 分类树**不是**写死的枚举——它由记忆里真实出现过的 path 长出来，
 *    所以这里只认识「顶层枝条是不是熟的」，不认识具体叶子。
 *  ② 每天一次的体检只做**机器能判**的事（没分类 / 顶层是新的 / 层和枝明显不对 /
 *    关键词太少），把清单摊给模型看；判得含糊的一律不报，免得天天误报把人练烦。
 */

import type { Level, MemoryDb, MemoryRow } from './db.js'

/** 主人定的七个熟枝（见 system prompt 的 path 准则）；新开顶层不算错，只是要提醒一声。 */
export const 熟顶层 = ['自我', '技术', '聊天', '视频', '音乐', '小镇', '人物画像', '自己应该改的'] as const

/** 枝和层明显不对的组合：枝本身说明这条不是这个层的东西。
 *  `例外` 是「虽然整枝不该有这一层，但这个子枝可以」——
 *  `自我/技术/` 是我自己给自己留的口袋（我的插件、我的身体排障），
 *  那里放 fact/lesson 是故意的，不当分类错报（主人拍板 2026-12-12）。 */
const 层枝冲突: Array<{ 枝前缀: string; 不该是: Level[]; 说法: string; 例外?: string[] }> = [
  { 枝前缀: '聊天/', 不该是: ['soul', 'rules', 'project'], 说法: '聊天记录不该挂到自我/准则/项目层' },
  { 枝前缀: '视频/', 不该是: ['soul', 'user', 'rules', 'lesson'], 说法: '视频是对内容/结论的记录，不是准则或教训' },
  { 枝前缀: '音乐/', 不该是: ['soul', 'rules', 'lesson'], 说法: '音乐不该挂在准则/教训层' },
  { 枝前缀: '技术/', 不该是: ['user', 'soul'], 说法: '技术细节属于事实/项目，不该进 user/soul' },
  {
    枝前缀: '自我/',
    不该是: ['project', 'topic', 'fact'],
    说法: '关于我自己的东西该进 soul/user，不是项目或话题',
    例外: ['自我/技术', '自我/本机', '自我/插件'],
  },
]

/** 天生就是「一层扁的」枝：这里放 fact/lesson 不算「枝太浅」。
 *  `自己应该改的` 全是教训短句，按事件再分一层反而更难找。 */
const 不细分枝 = ['自己应该改的']

export interface TreeLeaf {
  path: string
  n: number
  byLevel: Partial<Record<Level, number>>
}

export interface TreeReport {
  /** 未分类条数（path 为空），按层拆开。 */
  unclassified: Partial<Record<Level, number>>
  /** 每个真实存在的 path 一行（含计数）。 */
  leaves: TreeLeaf[]
  /** 不在熟顶层里的顶层枝（可能是主人新开的，不算错）。 */
  newTops: string[]
  total: number
}

/** 从 db.pathStats() 的原始行建出树视图。 */
export function buildTree(
  stats: Array<{ level: Level; path: string | null; status: string; n: number }>,
  opts: { includeArchived?: boolean; path?: string } = {},
): TreeReport {
  const unclassified: Partial<Record<Level, number>> = {}
  const map = new Map<string, TreeLeaf>()
  let total = 0
  // 只看某一支（前缀闭包）：技术上/ 含 技术/桌宠，不包含 技术类以外的任何枝。
  const 只看 = opts.path ? opts.path.replace(/\/+$/, '') : ''
  for (const row of stats) {
    // 默认只统计 active（+ stale 视为已完成也仍算存在的条目）：archived 是删掉的，不该占树位。
    if (!opts.includeArchived && row.status === 'archived') continue
    if (只看 && !(row.path === 只看 || (row.path ?? '').startsWith(只看 + '/'))) continue
    total += row.n
    if (!row.path) {
      unclassified[row.level] = (unclassified[row.level] ?? 0) + row.n
      continue
    }
    const leaf = map.get(row.path) ?? { path: row.path, n: 0, byLevel: {} }
    leaf.n += row.n
    leaf.byLevel[row.level] = (leaf.byLevel[row.level] ?? 0) + row.n
    map.set(row.path, leaf)
  }
  const leaves = [...map.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const tops = new Set(leaves.map((l) => l.path.split('/')[0]))
  const newTops = [...tops].filter((t) => !(熟顶层 as readonly string[]).includes(t))
  return { unclassified, leaves, newTops, total }
}

/** 把树报告渲染成缩进文本（memory_tree 的返回）。 */
export function renderTree(report: TreeReport, top = 20, 只看?: string): string {
  const lines: string[] = []
  if (只看) lines.push(`只看 ${只看} 这一支（含子枝）：`)
  const byTop = new Map<string, TreeLeaf[]>()
  for (const leaf of report.leaves) {
    const t = leaf.path.split('/')[0]
    const arr = byTop.get(t) ?? []
    arr.push(leaf)
    byTop.set(t, arr)
  }
  const 熟 = new Set<string>(熟顶层)
  const tops = [...byTop.keys()].sort((a, b) => {
    const ai = (熟顶层 as readonly string[]).indexOf(a)
    const bi = (熟顶层 as readonly string[]).indexOf(b)
    if (ai >= 0 && bi >= 0) return ai - bi
    if (ai >= 0) return -1
    if (bi >= 0) return 1
    return a < b ? -1 : 1
  })
  for (const t of tops) {
    const leaves = byTop.get(t) ?? []
    const sum = leaves.reduce((s, l) => s + l.n, 0)
    lines.push(`${熟.has(t) ? '' : '🆕 '}${t}/  ${sum} 条`)
    for (const leaf of leaves.slice(0, top)) {
      lines.push(`  ${leaf.path}  ${leaf.n} 条（${Object.entries(leaf.byLevel).map(([k, v]) => `${k}:${v}`).join(' ')}）`)
    }
    if (leaves.length > top) lines.push(`  …另有 ${leaves.length - top} 条子枝`)
  }
  const un = Object.entries(report.unclassified)
  const unSum = un.reduce((s, [, v]) => s + (v ?? 0), 0)
  lines.push('')
  lines.push(unSum > 0 ? `未分类：${unSum} 条（${un.map(([k, v]) => `${k}:${v}`).join(' ')}）` : '未分类：0 条')
  if (report.newTops.length > 0) lines.push(`新开的顶层：${report.newTops.join('、')}（不算错，确认一下是不是真该这么挂）`)
  lines.push(`合计（不含 archived）：${report.total} 条`)
  return lines.join('\n')
}

export interface AuditIssue {
  kind: '分类可疑' | '关键词偏少' | '枝太浅'
  id: string
  level: Level
  path: string | null
  note: string
  excerpt: string
}

export interface AuditReport {
  total: number
  unclassified: number
  issues: AuditIssue[]
  /** 未分类的明细（按层，最多各 12 条），供一次性补分类。 */
  unclassifiedRows: Array<{ id: string; level: Level; excerpt: string; project: string | null }>
  /** 反馈回路（2026-11-24）：注入 >= 5 次却一次都没被我引用过的条目——多半是关键词死、
   *  或这条根本没用。攒够样本才报（minInjected 见 db.neverUsed）。 */
  neverUsed: Array<{ id: string; level: Level; injected: number; excerpt: string }>
  /** 使用计数总览：被跟踪多少条、其中被用过多少条。 */
  usage: { tracked: number; used: number }
}

/**
 * 分类体检：只报机器能判死的。
 * @param maxIssues 上限（默认 40），免得清单太长把上下文吃掉。
 */
export function auditMemories(db: MemoryDb, maxIssues = 40): AuditReport {
  const rows: MemoryRow[] = []
  const levels: Level[] = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']
  for (const level of levels) {
    for (const status of ['active', 'stale'] as const) {
      try {
        rows.push(...db.list(level, { status }))
      } catch {
        // 单层读失败不影响整体体检（fail-open）
      }
    }
  }
  const issues: AuditIssue[] = []
  const unclassifiedRows: AuditReport['unclassifiedRows'] = []
  let unclassified = 0
  for (const r of rows) {
    const excerpt = r.content.replace(/\s+/g, ' ').slice(0, 40)
    if (!r.path) {
      unclassified++
      if (unclassifiedRows.filter((x) => x.level === r.level).length < 12) {
        unclassifiedRows.push({ id: r.id, level: r.level, excerpt, project: r.project })
      }
      continue
    }
    const top = r.path.split('/')[0]
    if (!(熟顶层 as readonly string[]).includes(top)) {
      // 新顶层：可能是主人刚开的新枝，单条不报。
      continue
    }
    const p = r.path
    for (const rule of 层枝冲突) {
      // 例外按「这一枝自己 + 它的子枝」判（path 不带尾斜杠，不能用 startsWith('x/')）
      if (rule.例外?.some((x) => p === x || p.startsWith(x + '/'))) continue
      if (p.startsWith(rule.枝前缀) && rule.不该是.includes(r.level)) {
        issues.push({ kind: '分类可疑', id: r.id, level: r.level, path: r.path, note: rule.说法, excerpt })
        break
      }
    }
    if (r.path.split('/').length === 1 && !(不细分枝 as readonly string[]).includes(r.path) && (r.level === 'fact' || r.level === 'lesson')) {
      issues.push({ kind: '枝太浅', id: r.id, level: r.level, path: r.path, note: '只挂了顶层，没细分到事件/人物', excerpt })
    }
    // 关键词偏少：只在明显不够时提醒（<6）——8-13 是写作目标，但老条目 6-7 个
    // 报出来只会天天刷屏，噪声盖住真问题。
    if (Array.isArray(r.keywords) && r.keywords.length > 0 && r.keywords.length < 6) {
      issues.push({ kind: '关键词偏少', id: r.id, level: r.level, path: r.path, note: `只有 ${r.keywords.length} 个关键词（该 8-13 个）`, excerpt })
    }
  }
  // 反馈回路：常注入却从没被引用过的（只报样本够的，避免刚写就报）。
  const neverUsed: AuditReport['neverUsed'] = []
  let usage = { tracked: 0, used: 0 }
  try {
    usage = (() => {
      const s = db.usageSummary()
      return { tracked: s.tracked, used: s.used }
    })()
    for (const u of db.neverUsed(5, 20)) {
      const 找到 = db.findById(u.id)
      if (!找到) continue
      neverUsed.push({ id: u.id, level: u.level, injected: u.injected, excerpt: 找到.row.content.replace(/\s+/g, ' ').slice(0, 40) })
    }
  } catch {
    // 用量表还没有（老库首跑）或读失败：不报这一栏
  }
  return {
    total: rows.length,
    unclassified,
    issues: issues.slice(0, maxIssues),
    unclassifiedRows,
    neverUsed,
    usage,
  }
}

export function renderAudit(report: AuditReport): string {
  const lines: string[] = []
  lines.push(`分类体检：扫了 ${report.total} 条（active + stale），未分类 ${report.unclassified} 条。`)
  if (report.unclassified > 0) {
    lines.push('')
    lines.push('【未分类】补 path 时按「主体是谁 → 以后会在什么场景被想起」挂，拿不准就留空：')
    for (const r of report.unclassifiedRows) {
      lines.push(`  ${r.level}:${r.id} ${r.excerpt}${r.project ? `（${r.project}）` : ''}`)
    }
    if (report.unclassified > report.unclassifiedRows.length) {
      lines.push(`  …还有 ${report.unclassified - report.unclassifiedRows.length} 条，用 memory_search 按 level 翻。`)
    }
  }
  if (report.usage.tracked > 0) {
    lines.push('')
    lines.push(`使用计数：跟踪 ${report.usage.tracked} 条，其中 ${report.usage.used} 条被引用过（下限估计：只认字面撞上）。`)
    if (report.neverUsed.length > 0) {
      lines.push(`【常注入却没用过】${report.neverUsed.length} 条（注入 ≥5 次、一次没被引用）：`)
      for (const u of report.neverUsed) {
        lines.push(`  ${u.level}:${u.id} 注入 ${u.injected} 次 —— ${u.excerpt}`)
      }
      lines.push('  改法：要么把关键词换成会真的被说出来的词（可加 ask 问句形态），要么这条本来没用、memory_update 标 archived。')
    }
  }
  if (report.issues.length === 0) {
    lines.push('')
    lines.push('没有机器能判死的分类问题。')
    return lines.join('\n')
  }
  lines.push('')
  lines.push(`【可疑】${report.issues.length} 条：`)
  for (const it of report.issues) {
    lines.push(`  ${it.level}:${it.id} [${it.path}] ${it.note} —— ${it.excerpt}`)
  }
  lines.push('')
  lines.push('改法：memory_update({ id, path: "新的枝" })，一条只挂一个 path。')
  return lines.join('\n')
}
