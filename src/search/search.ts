/** neko-memory - bm25/search (split 2026-12). */

import { getPromptLang } from '../prompt-loader.js'
import { 泛词上限, 硬词上限, 先验条目阈值, importance权重步长, 标题命中加成, 上下文权重, 实体权重, 实体数字最短 } from '../tuning.js'
import { Doc, tokenize, docText } from './tokenize.js'
import { 差几天, recencyWeight, 衰减年龄, RankedHit, SearchOptions, bm25Raw, unigrams, 是虚词 } from './score.js'
import { 抽实体, keywordHitScore } from './entity.js'

export function search(query: string, docs: Doc[], opts: SearchOptions = {}): RankedHit[] {
  const k = opts.k ?? 5
  const now = opts.now === undefined ? Date.now() : opts.now
  const 全部q = tokenize(query)
  // 纯虚词 bigram 先剔掉：「我刚才说借了阿岑什么，打算什么时候还」里
  // 「什么/打算/时候」占了 query 词条的一半，留着就会把「准备做什么？」这种
  // 反问句顶到第一（PUB01 C001 就是这么丢分）。全剔空了就退回原样。
  const q = 全部q.filter((t) => !是虚词(t))
  if (全部q.length === 0 || docs.length === 0) return []
  if (q.length === 0) q.push(...全部q)

  const n = docs.length
  // 每轮的候选文档文本只拼一次：下面 tokenize/unigrams/实体四路都要用，
  // 原来每路各调一次 docText（889 条就是 3000 多次数组 join）。
  const texts = docs.map(docText)
  let docToks = texts.map((t) => tokenize(t))
  let raw = bm25Raw(q, docToks, n)

  // 兜底：bigram 全无交集时（「住几楼」对「住四楼」：住几/几楼 都碰不上）改按
  // 单字再算一遍。另加一路「单字分」按小权重叠上去：像「住几楼」这种问法只剩
  // 单字能对上（住/楼），bigram 那路已经帮不上忙，叠一点不至于让它掉出候选池。
  // 系数取 0.25 —— 单字只在同分边缘起作用，不会盖过 bigram 的精确匹配。
  {
    const q2 = unigrams(query)
    if (q2.length > 0) {
      const toks2 = texts.map((t) => unigrams(t))
      const raw2 = bm25Raw(q2, toks2, n)
      if (Math.max(...raw) === 0) {
        if (Math.max(...raw2) > 0) {
          docToks = toks2
          raw = raw2
        }
      } else {
        const top2 = Math.max(...raw2) || 1
        // 基准分必须在循环外算一次：循环里边加边取 max 会让后面的文档吃到前面加过的分，
        // 排名就跟着 docs 顺序变（Codex 2026-12-11 抓到，同时还是 O(N²)）。
        const 基准 = Math.max(...raw)
        for (let i = 0; i < raw.length; i++) raw[i] += 0.25 * (raw2[i] / top2) * 基准
      }
    }
  }

  // 实词单字覆盖率：query 里的实字（住/楼/扳手/体检…）在文档里出现了几成，
  // 按 0.35 + 0.65×覆盖 缩放分数。虚词剔掉以后，真正带答案的那一轮
  // 才靠实字盖过「什么都聊一点」的短句（PUB01 hit@1 86.1% → 100%）。
  {
    const cu = unigrams(query)
    if (cu.length > 0) {
      const 文档字 = texts.map((t) => new Set(unigrams(t)))
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] <= 0) continue
        let 中 = 0
        for (const u of cu) if (文档字[i].has(u)) 中++
        raw[i] *= 0.35 + 0.65 * (中 / cu.length)
      }
    }
  }
  // 实体路（与 keywordHitScore 同一套，2026-12-01）：memory_search 这条链路也认
  // 数字 / 版本 / 日期 / BV 号 / 英文专名。字面词条一个都不重合时，实体是唯一的路由，
  // 所以这里对 raw=0 的条目也生效。
  {
    const qEnts = 抽实体(query)
    if (qEnts.length > 0) {
      const base = Math.max(...raw) || 3
      const wEnt = opts.entityWeight ?? 实体权重
      for (let i = 0; i < raw.length; i++) {
        const txt = texts[i].normalize('NFKC').toLowerCase()
        let hit = 0
        for (const e of qEnts) if (txt.includes(e)) hit++
        if (hit > 0) raw[i] += wEnt * (hit / qEnts.length) * base
      }
    }
  }
  const maxRaw = Math.max(...raw)
  const hits: RankedHit[] = []
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue
    let w = 1
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(衰减年龄(now, docs[di])) // 艾宾浩斯：更新与最后被命中取更近者
    }
    hits.push({
      id: docs[di].id,
      level: docs[di].level,
      title: docs[di].title,
      content: docs[di].content,
      importance: docs[di].importance,
      updated_at: docs[di].updated_at,
      score: raw[di] * w,
      ...(opts.explain === true
        ? { explain: { bm25: Math.round(raw[di] * 1000) / 1000, importance: docs[di].importance, recencyWeight: Math.round(w * 1000) / 1000, score: Math.round(raw[di] * w * 1000) / 1000 } }
        : {}),
    })
  }
  hits.sort((a, b) => b.score - a.score)

  // ── 到期路：今天到点的事，追加在检索结果【之后】 ────────────────────
  // 它解决的是「后天到驿站」对「下班了好累啊」这种字面零重合的题：普通检索永远
  // 排不上，但用户那天确实该被提醒一句。这类不给名次、只按「离今天多近」排，
  // 因为它是「到点」不是「相似」。
  //
  // ⚠ 实测（PUB 2.2，628 题）：置顶会把 hit@10 从 54.5% 打到 19.6%——几百条
  // 「明天/后天」全挤到前面，把真命中挤出去了。所以这里只追加，不抢名次。
  let 结果 = hits
  const 到期: { d: Doc; gap: number }[] = []
  if (opts.dueWindowDays !== undefined && now !== null && now !== undefined) {
    const 窗 = Math.abs(opts.dueWindowDays)
    const 候选 = docs
      .filter((d) => {
        if (d.due_at === null || d.due_at === undefined) return false
        const gap = 差几天(d.due_at, now)
        return Math.abs(gap) <= 窗
      })
      .map((d) => ({ d, gap: 差几天(d.due_at as number, now) }))
      .sort((a, b) => Math.abs(a.gap) - Math.abs(b.gap) || b.d.importance - a.d.importance)
    到期.push(...候选.slice(0, 3))
  }

  // ── 邻域路：前 3 条命中的前后 N 条一起带出来 ────────────────────────
  // 「我说过…」的答案常在紧邻的下一句里，只命中那一句会缺上下文。
  if (opts.expand && opts.expand > 0) {
    const 位 = new Map<string, number>()
    docs.forEach((d, i) => 位.set(d.id, i))
    const 已有 = new Set(结果.map((h) => h.id))
    const 补: RankedHit[] = []
    for (const h of 结果.slice(0, 3)) {
      const i = 位.get(h.id)
      if (i === undefined) continue
      for (let j = Math.max(0, i - opts.expand); j <= Math.min(docs.length - 1, i + opts.expand); j++) {
        const d = docs[j]
        if (已有.has(d.id)) continue
        已有.add(d.id)
        补.push({
          id: d.id,
          level: d.level,
          title: d.title,
          content: d.content,
          importance: d.importance,
          updated_at: d.updated_at,
          score: 0,
          neighborOf: h.id,
        })
      }
    }
    结果 = [...结果, ...补]
  }

  // 到期条目：已经在结果里的补个 dueIn 标记；没进的追加在最后，不占名次。
  if (到期.length) {
    const 到点表 = new Map(到期.map(({ d, gap }) => [d.id, gap]))
    结果 = 结果.map((h) => (到点表.has(h.id) ? { ...h, dueIn: 到点表.get(h.id) } : h))
    const 已有 = new Set(结果.map((h) => h.id))
    结果 = [
      ...结果,
      ...到期
        .filter(({ d }) => !已有.has(d.id))
        .map(({ d, gap }) => ({
          id: d.id,
          level: d.level,
          title: d.title,
          content: d.content,
          importance: d.importance,
          updated_at: d.updated_at,
          score: 0,
          dueIn: gap,
        })),
    ]
  }
  return 结果.slice(0, k)
}

/**
 * 关键词命中打分（每消息命中链路专用）：
 *   score = 交集分 × 覆盖率 × 艾宾浩斯(updated_at) × importance 权重 × title 加成
 * - 匹配面 = 调用方准备的 docs.content（记忆 keywords 串，或旧条目回退的内容片段）+ title；
 *   query = 用户消息全文 bigram；
 * - 交集分 = Σ(命中的词条 × query 词频 × idf)——稀有词命中含金量高；
 * - 覆盖率 = 命中词条数 / 该记忆匹配面词条总数——防"一个词碰瓷上榜"；
 * - 艾宾浩斯按记忆时间戳（updated_at）衰减，importance≥3 或超级匹配（≥0.85×本轮最高交集分）豁免；
 * - importance 权重 = 1 + (importance-1)×0.25（3 星 ×1.5）；title 被命中 ×1.2。
 */
/**
 * 抽「实体」：数字串 / 版本号 / 日期 / BV 号 / 英文专名。
 *
 * 为什么要有这条路（2026-12-01）：809 题里漏掉的绝大多数是「措辞完全不重合」的题——
 * 「那次花了多少」和记忆里的「663 鲸币」没有一个共同词条，BV 号、版本号更是整串只有
 * 字母数字。字面检索天然补不上；而这类东西恰好是最硬的锚：一旦相同就是同一个东西。
 *
 * 返回小写化的实体串，去重后保序。
 */
