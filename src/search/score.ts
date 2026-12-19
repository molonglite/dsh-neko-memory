/** neko-memory - bm25/score (split 2026-12). */

import { getPromptLang } from '../prompt-loader.js'
import { 泛词上限, 硬词上限, 先验条目阈值, importance权重步长, 标题命中加成, 上下文权重, 实体权重, 实体数字最短 } from '../tuning.js'
import { keywordHitScore } from './entity.js'

export function 差几天(due: number, now: number): number {
  const a = new Date(due)
  const b = new Date(now)
  a.setHours(12, 0, 0, 0)
  b.setHours(12, 0, 0, 0)
  return Math.round((a.getTime() - b.getTime()) / 86_400_000)
}

/** 近期权重（年龄天数 → 权重）。原来的艾宾浩斯分桶太陡（45 天只剩 0.25），
 *  在 chat-memory-benchmark PUB01 上实测会压低「问半个月前那件事」的召回
 *  （MRR .859 vs 不衰减 .864，d45 桶差距最大）。现改为「只做微弱修正」：
 *  相关性仍是主项，时间只用来打破同分，旧事实不会被按到 0.08。 */
export function recencyWeight(ageMs: number): number {
  const days = ageMs / 86_400_000
  if (days < 1) return 1.0
  if (days < 7) return 0.97
  if (days < 30) return 0.94
  if (days < 90) return 0.9
  if (days < 365) return 0.86
  return 0.82
}

/** 衰减用的年龄：从「最后更新」和「最后被检索/注入」里取更近的那个——
 *  被想起过的条目衰减更慢（2026-12-04 接回 11-21 的做法）。 */
export function 衰减年龄(now: number, d: { updated_at: number; last_accessed_at?: number | null }): number {
  return now - Math.max(d.updated_at, d.last_accessed_at ?? 0)
}

/** 真衰减曲线：只给「到期归档」用，不参与检索打分（检索那边 2026-11-24 起是平坦的
 *  recencyWeight，为了召回没有真衰减）。半衰期 42 / 67 / 107 天（importance 1/2/3），
 *  权重 A =(1 + 天/(半衰期/3))^-0.5：被想起过就从新起点算（衰减年龄已取 max）。 */
export function 遗忘权重(年龄: number, importance = 1): number {
  const days = 年龄 / 86_400_000
  const half = 42 * Math.pow(1.6, Math.max(1, importance) - 1)
  return Math.pow(1 + days / (half / 3), -0.5)
}

/** 记忆清晰度（2026-12-19 主人：只有经历型记忆会淡，「一旦被想起了就加强一次，清晰度下降越慢」）。
 *  0~1；只给经历型的 topic 用——fact/lesson/rules/user/soul/project 不参与（返回 null）。
 *  - 距上次巩固（updated_at 与 last_accessed_at 取较近者）越久越糊，半衰期基础 90 天
 *    （主人：30 天太短，改 90；topic 本来就是提炼过的主旨，不该一个月就糊一半）；
 *  - 每被想起一次（hit_count+1：检索命中、注入后被引用；bumpHit 会同时刷新 last_accessed_at），
 *    半衰期乘 1.375，封顶 8 次（最长 360 天）——想起一次就巩固一次、以后掉得更慢；
 *  - 算的是「现在还记得多清楚」，不改原文：细节淡了还能用 memory_recall / memory_search(chunks) 翻原话。
 *  - 正确性靠回忆重构闸门校准：被想起只加清晰度/强度，不改内容对错。 */
export function 记忆清晰度(
  d: { level?: string; updated_at: number; last_accessed_at?: number | null; hit_count?: number },
  now = Date.now(),
): number | null {
  if (d.level !== 'topic') return null
  const 用 = Math.max(d.updated_at, d.last_accessed_at ?? 0)
  const days = Math.max(0, (now - 用) / 86_400_000)
  const hit = Math.min(8, Math.max(0, d.hit_count ?? 0))
  const half = 90 * (1 + 0.375 * hit)
  return Math.pow(0.5, days / half)
}

/** 清晰度的人话档位（给渲染层用）：清晰 / 有点模糊 / 只剩大概 */
export function 清晰度文字(
  d: { level?: string; updated_at: number; last_accessed_at?: number | null; hit_count?: number },
  now = Date.now(),
): string | null {
  const c = 记忆清晰度(d, now)
  if (c === null) return null
  const 档 = c >= 0.7 ? '清晰' : c >= 0.4 ? '有点模糊' : '只剩大概'
  return `${档}（${Math.round(c * 100)}%）`
}

export interface RankedHit {
  id: string
  level: string
  title: string | null
  content: string
  importance: number
  updated_at: number
  score: number
  /** 这条是「更晚的说法」，被附加在 laterThan 指向的那条命中后面。 */
  laterThan?: string
  /** 这条是「到点」被提前拉进来的：离今天差几天（0=今天到期，负数=已过期）。 */
  dueIn?: number
  /** 这条是邻域扩展（某条命中的前后几轮），值是它跟着的那条命中 id。 */
  neighborOf?: string
  /** 分项得分（#51，explain=true 时才有）：bm25=关键词原始分、importance=条目重要度、
   *  recencyWeight=艾宾浩斯权重（importance≥3 或分数贴近榜首时不衰减，恒 1）、
   *  score=最终分（bm25 × recencyWeight）。状态过滤（active/stale）是检索前的二值
   *  过滤、不进打分，工具层在 explain 里补 status 字段。 */
  explain?: { bm25: number; importance: number; recencyWeight: number; score: number }
}

export interface SearchOptions {
  k?: number
  /** 相对当前时间；null 表示不衰减（测试/手动检索可关）。 */
  now?: number | null
  /** 附带每条命中的分项得分（#51 可解释检索）：只加字段，不改排序。 */
  explain?: boolean
  /**
   * 到期路：把 due_at 落在今天 ±N 天内的条目直接提到最前（不参与字面打分）。
   * 「后天到驿站」这种问题，字面上跟「下班了好累啊」零重合，只能靠日期撞上来。
   * 不填=不开这条路；0=只提今天到期。
   */
  dueWindowDays?: number
  /** 邻域路：对前几条命中，把它在 docs 里前后 N 条一起带出来（答案常在紧邻的下一句）。0/不填=不开。 */
  expand?: number
  /**
   * 上下文路：最近几轮对话的原文，当「暗号」叠进查询。
   * 「今天下班了好累啊」跟「快递后天到驿站」字面零重合，但上一轮刚聊过收货，
   * 上下文的词就能把它捞上来。权重 = contextWeight（默认 0.4）× 本轮最高字面分，
   * 不压过当前消息本身。
   */
  context?: string
  /** 上下文路的权重，默认 0.4（实测 0.4 与 0.7 的 hit@10 同档，取小的省误伤）。 */
  contextWeight?: number
  /**
   * 放宽筛选：只丢纯虚词（「的/了/是」），不再把「生日」「插件」「优化」这种
   * 由常用字组成的**内容词**也当连接词丢掉。
   * 用在「你还记得/之前/上次」这种明确在翻记忆的句子上——那时候漏检比误检更糟。
   */
  relax?: boolean
  /** 命中链路的最低分门槛（默认 0.8）：低于这个分不注入，宁缺勿滥。 */
  minScore?: number
  /**
   * 实体路的权重，默认 0.8（见 tuning.ts 的说明）。实体 = 数字串 / 版本号 / 日期 /
   * BV 号 / 英文专名；全中时 raw × (1 + 权重)。
   */
  entityWeight?: number
}

/**
 * BM25 × 近期权重检索。docs 中 importance≥3 或原始分 ≥0.85×本轮最高分的
 * 条目豁免衰减。返回按最终分降序。
 */
/** BM25 原始分（query tokens × doc tokens）。抽出来是为了单字兜底能复用同一套公式。 */
export function bm25Raw(q: string[], docToks: string[][], n: number): number[] {
  const avgdl = docToks.reduce((s, t) => s + t.length, 0) / n || 1
  const df = new Map<string, number>()
  const tf: Array<Map<string, number>> = []
  for (const toks of docToks) {
    const m = new Map<string, number>()
    const seen = new Set<string>()
    for (const t of toks) {
      m.set(t, (m.get(t) ?? 0) + 1)
      if (!seen.has(t)) {
        seen.add(t)
        df.set(t, (df.get(t) ?? 0) + 1)
      }
    }
    tf.push(m)
  }

  const k1 = 1.5
  const b = 0.75
  return docToks.map((toks, di) => {
    let s = 0
    for (const term of q) {
      const f = tf[di].get(term)
      if (!f) continue
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * toks.length) / avgdl)))
    }
    return s
  })
}

/** 汉字单字切分（带 · 前缀，避免和 bigram 词条撞车），滤掉高频虚字。
 *  疑问词/语气词也滤掉：「什么」「什么时候」「打算」这种每个助手回话里都有，
 *  单字一叠就变成了噪声（PUB01 里「家里有什么现成的？」靠「什/么」压过正确轮次）。 */
export const 停字 = new Set(
  '的了是我你他她它们吗呢吧啊嘛呀在和与也就都还没有不这那个说过要会能去来上下把给还又再很太一二三几自己请帮想问觉得知'
    .concat('什么怎哪啥谁多少候算打该些何样种')
    .split(''),
)
export function unigrams(text: string): string[] {
  const out: string[] = []
  for (const ch of text) if (/[\u4e00-\u9fff]/.test(ch) && !停字.has(ch)) out.push('·' + ch)
  return out
}

/** 整个词条都是虚字（「什么」「打算」「自己」）——这种 bigram 每个反问句都有，没检索价值。 */
export function 是虚词(t: string): boolean {
  const cs = Array.from(t)
  return cs.length > 0 && cs.every((c) => 停字.has(c))
}

/**
 * 日常说话里最高频的字：通用汉字字频前 300 + 本机真实对话里跑出来的高频字。
 * 主人原话：「这关键词回忆靠的字都是日常说话用的最多的，差不多算是前置了」——
 * 一个词条要是全由这些字组成（「已经」「时间」「这样」「可以」），它就是连接词，
 * 谁说的话里都有，靠它召回等于随机。判据放在字上，比维护虚词表稳。
 */
export const 常用字 = new Set(
  (
    '的一是了我不人在他有这上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感' +
    '吗呢吧啊嘛呀唉嘿嗷呐啦喽嗯哦噢哈呀哇呦' +
    '已经可以这样就那样什么时候现在当然如果但是因为所以然后而且还是就是真的好像感觉知道东西事情问题地方方法意思样子正在做点方式件些' +
    '我们你们他们自己哪些谁多少怎样如何为何'
  ).split(''),
)

/** 词条里一个字都不「生」——全是日常高频字，当连接词看，不参与命中。
 *  ⚠ 2026-11-23 修：纯英文/数字词条（`llerdh`、`top`、`dsh`）原来这里直接返回 true，
 *  等于把所有英文字母词当连接词丢掉——`llerdh.top` 明明写在条目里，提问时却一条都翻不到。
 *  现在非汉字词条放行，是否「太常见」改由全库 df 动态判断（见 keywordHitScore 的泛词上限），
 *  这样 `dsh` 这种到处都有的词会被 df 挡掉，域名这种稀有的词则能留下。 */
export function 太常见(t: string): boolean {
  const cs = Array.from(t).filter((c) => /[\u4e00-\u9fff]/.test(c))
  if (cs.length === 0) return false
  return cs.every((c) => 常用字.has(c) || 停字.has(c))
}

/** 泛词上限：在超过这么大比例的条目里都出现的词条，谁都有，用来召回等于随机。
 *  2026-11-23 加：英文词条（`dsh`/`mcp`/`api`）会因此被自动挡住，不用维护黑名单。
 *  数值与来历见 `tuning.ts`（`泛词比例` / `泛词上限`）。 */

