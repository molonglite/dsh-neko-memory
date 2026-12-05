/** neko-memory - bm25/entity (split 2026-12). */

import { getPromptLang } from '../prompt-loader.js'
import { 泛词上限, 硬词上限, 先验条目阈值, importance权重步长, 标题命中加成, 上下文权重, 实体权重, 实体数字最短 } from '../tuning.js'
import { Doc, tokenize } from './tokenize.js'
import { recencyWeight, 衰减年龄, RankedHit, SearchOptions, 是虚词, 太常见 } from './score.js'

export function 抽实体(text: string): string[] {
  const s = text.normalize('NFKC')
  const out: string[] = []
  const seen = new Set<string>()
  const add = (v: string): void => {
    const k = v.toLowerCase()
    if (k.length === 0 || seen.has(k)) return
    seen.add(k)
    out.push(k)
  }
  for (const m of s.matchAll(/BV[0-9A-Za-z]{10}/g)) add(m[0])
  // 版本号：0.2.2-rc.5 / 1.6.8 / 4.1.0.1（≥两段数字，可带预发布后缀）
  for (const m of s.matchAll(/\d+(?:\.\d+)+(?:-[A-Za-z0-9.]+)?/g)) add(m[0])
  // 日期：2026-11-30 / 11月30日
  for (const m of s.matchAll(/\d{4}-\d{1,2}-\d{1,2}/g)) add(m[0])
  for (const m of s.matchAll(/\d{1,2}月\d{1,2}[日号]/g)) add(m[0])
  // 纯数字：≥实体数字最短 位
  const numRe = new RegExp(`\\d{${实体数字最短},}`, 'g')
  for (const m of s.matchAll(numRe)) add(m[0])
  // 英文专名：≥3 个字母的纯字母词（带数字的已被上面收过）
  for (const m of s.matchAll(/[A-Za-z]{3,}/g)) add(m[0])
  return out
}

export function keywordHitScore(query: string, docs: Doc[], opts: SearchOptions = {}): RankedHit[] {
  const k = opts.k ?? 2
  const now = opts.now === undefined ? Date.now() : opts.now
  // 命中链路只认「生词」：全由日常高频字拼成的词条（已经/时间/这样/可以）一律不计。
  // 宁可这一轮不注入，也别拿「已经」把一条不相干的记忆拽上来。
  // 例外：relax（「你还记得…」这类明确在翻记忆的句子）只丢纯虚词，
  // 否则「生日/插件/优化」这种内容词会被连坐，整句 query 变空、一条都翻不到。
  const n = docs.length
  if (n === 0) return []
  // 静态表只当「冷启动先验」：库条目还少的时候，df 比例不稳（十来条里出现两次就是 20%），
  // 这时靠通用中文高频字表兜着；条目一多（≥50）就完全交给这个人的库自己算，
  // 静态表退出——不然别人装着用，判词还是按我们这边的语料在判。
  const 过筛 = opts.relax ? 是虚词 : n >= 先验条目阈值 ? 是虚词 : 太常见
  // 正文 + 标题 + 问句形态一起进词袋：问句里那些「怎么/哪次/多少」这类词才是
  // 用户真会说出口的，光靠陈述句正文永远撞不上（92% 的漏就是这个原因）。
  const docToks = docs.map((d) => tokenize([d.content, d.title ?? '', d.ask ?? ''].join(' ')))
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
  // 泛词：在超过 12% 的条目里都出现的词条，谁都有（`dsh`/`记忆`/`插件`），留着只会
  // 让「随便什么条目」都能被同一句话蹭上。判据用全库 df，不维护黑名单。
  const 上限 = 泛词上限(n)
  const 去泛词 = (ts: string[]): string[] => ts.filter((t) => (df.get(t) ?? 0) <= 上限)
  // 这一句全是「嗯 / 行 / 好的」这种——没有自己的实词，就用刚才那几轮的实词兜底。
  const 原始q = tokenize(query)
  let q = 去泛词(原始q.filter((t) => !过筛(t)))
  if (q.length === 0 && (opts.context ?? '').length > 0) {
    q = [...new Set(去泛词(tokenize(opts.context ?? '').filter((t) => !过筛(t))))]
  }
  // 全被泛词挡掉时退回「只过虚词」的那批，免得因为词太大众而整句失效。
  if (q.length === 0) q = 去泛词(原始q)
  if (q.length === 0) return []
  const qTf = new Map<string, number>()
  for (const t of q) qTf.set(t, (qTf.get(t) ?? 0) + 1)

  const idf = (t: string): number =>
    Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5))

  // 词频封顶 2：同一条目里同一词条重复三次以上不再加分——长条目靠「记忆/插件」
  // 这类词反复出现把分数堆上去，命中质量没变、只是字多（照 dsh-agent-soul 的封顶）。
  const raw: number[] = docs.map((_, di) => {
    let s = 0
    for (const [t, f] of qTf) {
      if (tf[di].has(t)) s += idf(t) * Math.min(f, 2)
    }
    return s
  })
  const maxRaw = Math.max(...raw)
  // 实体路：数字 / 版本 / 日期 / BV 号 / 英文专名撞上了就加分（2026-12-01）。
  // 这类锚一旦相同就是同一个东西——「那次花了多少」与「663 鲸币」字面零重合，但 663 一样。
  // 没有任何字面词命中时（问法整句换了词），实体是唯一的路由，给个中位尺度的底分。
  const qEnts = 抽实体(query)
  const entHit: number[] = docs.map((d) => {
    if (qEnts.length === 0) return 0
    const txt = [d.content, d.title ?? '', d.ask ?? ''].join(' ').normalize('NFKC').toLowerCase()
    let hit = 0
    for (const e of qEnts) if (txt.includes(e)) hit++
    return hit
  })
  if (qEnts.length > 0) {
    const base = maxRaw > 0 ? maxRaw : 3
    const wEnt = opts.entityWeight ?? 实体权重
    for (let di = 0; di < raw.length; di++) {
      if (entHit[di] > 0) raw[di] += wEnt * (entHit[di] / qEnts.length) * base
    }
  }
  // 上下文路：最近几轮的字面分按比例叠上去——补的只是「当前这句没说、但刚才在聊」的词。
  const ctxText = (opts.context ?? '').slice(0, 600)
  const ctxTok = ctxText.length > 0 ? new Set(tokenize(ctxText).filter((t) => !过筛(t))) : new Set<string>()
  if (ctxTok.size > 0) {
    const ctxRaw: number[] = docs.map((_, di) => {
      let s = 0
      for (const t of ctxTok) {
        if (tf[di].has(t) && !qTf.has(t)) s += idf(t)
      }
      return s
    })
    const maxCtx = Math.max(...ctxRaw)
    if (maxCtx > 0 && maxRaw > 0) {
      const wCtx = opts.contextWeight ?? 上下文权重
      for (let di = 0; di < raw.length; di++) {
        raw[di] += wCtx * (ctxRaw[di] / maxCtx) * maxRaw
      }
    }
  }
  const out: RankedHit[] = []
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue
    const len = docToks[di].length
    const 命中词: string[] = []
    for (const t of qTf.keys()) if (tf[di].has(t)) 命中词.push(t)
    for (const t of ctxTok) if (!qTf.has(t) && tf[di].has(t)) 命中词.push(t)
    let overlap = 0
    for (const t of qTf.keys()) if (tf[di].has(t)) overlap++
    const coverage = len > 0 ? overlap / len : 0
    // 门槛：必须有「硬词」——df 低于 1.2% 的、几乎只属于少数条目的词。
    // 2026-11-23 真机回归：只要求「两个实词」时，「记忆/插件/整理」这种到处都有的词
    // 凑两条就能把不相干的 lesson 顶上来；收紧成「必须撞上一个稀有词」后，噪声掉下来了。
    const 稀有上限 = 硬词上限(n)
    // 实体也算硬词：数字/专名撞上了，哪怕字面词条一个都没撞上（2026-12-01）。
    const 硬词 = 命中词.some((t) => (df.get(t) ?? 0) <= 稀有上限) || entHit[di] > 0
    const 直接命中 = 命中词.filter((t) => qTf.has(t)).length
    if (!硬词) continue
    // 只靠上下文带上来、自己一个字都没撞上的：要求它和上下文至少对上两处，
    // 否则「嗯」「这样，可以」这种会把上一轮聊的那条一直粘在身上。
    if (直接命中 === 0 && 命中词.length < 2 && entHit[di] === 0) continue
    let w = 1
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(衰减年龄(now, docs[di]))
    }
    const impW = 1 + (docs[di].importance - 1) * importance权重步长
    const titleHit = tokenize(docs[di].title ?? '').some((t) => qTf.has(t))
    // 覆盖率只做轻修正：关键词串动辄十几二十个词条，直接乘覆盖率会把
    // 「热键 ctrl alt space 四个词全中」压到 0.3（实测），连对的都上不来。
    const 覆盖修正 = 0.4 + 0.6 * Math.min(1, coverage * 4)
    out.push({
      id: docs[di].id,
      level: docs[di].level,
      title: docs[di].title,
      content: docs[di].content,
      importance: docs[di].importance,
      updated_at: docs[di].updated_at,
      score: raw[di] * 覆盖修正 * w * impW * (titleHit ? 标题命中加成 : 1),
    })
  }
  out.sort((a, b) => b.score - a.score)
  // 最低分门槛由调用方给（注入链路的注入层传 0.8）：真命中的分在 1~8 之间
  // （「腾讯又弹实名认证」5.96、「信任门在不在」8.56），靠常见词蹭上来的都在 0.5 以下。
  const 最低分 = opts.minScore ?? 0
  return out.filter((h) => h.score >= 最低分).slice(0, k)
}

// ── topic 偏离信号 & find_similar ─────────────────────────────────────────

