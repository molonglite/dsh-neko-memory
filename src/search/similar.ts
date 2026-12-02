/** neko-memory - bm25/similar (split 2026-12). */

import { getPromptLang } from '../prompt-loader.js'
import { 泛词上限, 硬词上限, 先验条目阈值, importance权重步长, 标题命中加成, 上下文权重, 实体权重, 实体数字最短 } from '../tuning.js'
import { Doc, tokenize, docText } from './tokenize.js'
import { RankedHit } from './score.js'

export function tfVector(toks: string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1)
  return m
}

export function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (const v of a.values()) na += v * v
  for (const v of b.values()) nb += v * v
  if (na === 0 || nb === 0) return 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const [k, v] of small) {
    const w = big.get(k)
    if (w) dot += v * w
  }
  return dot / Math.sqrt(na * nb)
}

/** 附带项：因为它比某条命中「更晚」，被一起带出来（旧说法→新说法）。 */
export interface LaterOptions {
  /** 最多附加几条，默认 2。 */
  max?: number
  /** 至少晚这么久才算「更晚的说法」，默认 6 小时（同一轮对话里的多条不算更新）。 */
  minGapMs?: number
  /**
   * 候选分至少是本批命中「最低分」的多少倍，默认 0.7。
   * 不拿榜首分做基准：榜首常常是 20 分、更正那轮才 1 分，按榜首算永远挂不上；
   * 按本批最低分算，等于问「它够不够格进这批候选」。
   */
  floor?: number
  /** 只看前几条命中，默认 3。 */
  top?: number
}

/**
 * withLater：给命中结果配「同一问法下更晚的说法」。
 *
 * 为什么需要（2026-11-21 PUB01 评测）：问「猫叫什么颜色」，旧说法在第 13 轮、
 * 更正过在第 171 轮；两条对同一个问题都算命中，但新那条常常排不进前 10，
 * 于是模型拿着旧说法理直气壮地答错。这里把「同一问题、更晚、分数够」的那条
 * 挂到命中的后一位，让模型能看到更改。
 *
 * 不是按内容相似度找（更正的句子往往跟原句不像），而是按「同一次检索里的分数」
 * 认话题：同一个查询下都排得上号 = 在讲同一件事。
 */
export function withLater(hits: RankedHit[], pool: RankedHit[], opts: LaterOptions = {}): RankedHit[] {
  const max = opts.max ?? 2
  const minGap = opts.minGapMs ?? 6 * 60 * 60 * 1000
  const floor = opts.floor ?? 0.5
  const minSim = opts.minSim ?? 0.15
  const top = opts.top ?? 3
  if (max <= 0 || hits.length === 0) return hits
  // 只要「对这个问题有分」就算够格：不再拿本批最低分做硬门槛——高分问题
  // （榜首 30 分、更正那轮才 1 分）会被门槛误杀，正好杀掉最该带出来的那条。
  const cut = 0
  const have = new Set(hits.map((h) => h.id))
  const grams = (text: string): Set<string> => new Set(tokenize(text))
  const out: RankedHit[] = []
  let added = 0
  for (let i = 0; i < hits.length; i++) {
    out.push(hits[i])
    if (added >= max || i >= top) continue
    const hit = hits[i]
    const hitGrams = grams(hit.content)
    let pick: RankedHit | null = null
    let pickSim = 0
    for (const cand of pool) {
      if (have.has(cand.id) || cand.level !== hit.level) continue
      if ((cand.updated_at ?? 0) - (hit.updated_at ?? 0) < minGap) continue
      if (cand.score < cut) continue
      const candGrams = grams(cand.content)
      if (candGrams.size === 0 || hitGrams.size === 0) continue
      let inter = 0
      for (const g of candGrams) if (hitGrams.has(g)) inter++
      // 用「包含度」而不是 Jaccard：短句 Jaccard 天生低（「黑纱」那条只有十来个 bigram，
      // 撞上两三个也才 0.08），包含度 = 交集 / 较短那条，短句也能算得出来。
      const sim = inter / Math.min(candGrams.size, hitGrams.size)
      const need = looksLikeCorrection(cand.content) ? minSim * 0.6 : minSim
      if (sim < need) continue
      if (pick === null || sim > pickSim || (sim === pickSim && cand.score > pick.score)) {
        pick = cand
        pickSim = sim
      }
    }
    if (pick !== null) {
      have.add(pick.id)
      added++
      out.push({ ...pick, laterThan: hit.id })
    }
  }
  return out
}

/** 这条记忆是不是「对早前说法的更正」（2026-11-21）：检索结果要标出来，让模型知道该以它为准。 */
export function looksLikeCorrection(content: string): boolean {
  return /更正|说错了|我说错|记错了|记错|改口|之前说.{0,6}(错|不对)/.test(content)
}

export interface SimilarHit {
  id: string
  level: string
  title: string | null
  content: string
  similarity: number
}

/**
 * find_similar：按条目 id 找内容相似的条目（bigram 词频向量余弦）。
 * 实时计算：全库 ~百条、每条几百字，<5ms——数据量小，不做预处理；
 * 等条目上千后再考虑"写入时增量更新向量缓存"（也是写入同步，不做定时任务，
 * 定时任务会有数据一致性窗口）。
 */
export function findSimilar(target: string, docs: Doc[], k = 5): SimilarHit[] {
  const targetVec = tfVector(tokenize(target))
  if (targetVec.size === 0) return []
  const scored: SimilarHit[] = []
  for (const d of docs) {
    const v = tfVector(tokenize(docText(d)))
    const s = cosine(targetVec, v)
    if (s <= 0) continue
    scored.push({
      id: d.id,
      level: d.level,
      title: d.title,
      content: d.content,
      similarity: Math.round(s * 1000) / 1000,
    })
  }
  scored.sort((a, b) => b.similarity - a.similarity)
  return scored.slice(0, k)
}

export interface DriftSignal {
  /** 最相关 topic（若有）。 */
  topTopic: Doc | null
  /** 与 topTopic 的余弦相似度。 */
  topScore: number
  /** 是否提示"疑似新话题"。 */
  suggestsNew: boolean
  /** 冷启动（topic 太少）时信号不可靠。 */
  coldStart: boolean
}

export const DRIFT_THRESHOLD = 0.3

/** turn 文本 vs 各 active topic 质心。只提醒不拍板。 */
export function topicDrift(turnText: string, topics: Doc[]): DriftSignal {
  if (topics.length === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart: true }
  const coldStart = topics.length < 3
  const q = tfVector(tokenize(turnText))
  if (q.size === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart }
  let best: Doc | null = null
  let bestScore = 0
  for (const t of topics) {
    const v = tfVector(tokenize(docText(t)))
    const s = cosine(q, v)
    if (s > bestScore) {
      bestScore = s
      best = t
    }
  }
  return {
    topTopic: best,
    topScore: bestScore,
    suggestsNew: !coldStart && bestScore < DRIFT_THRESHOLD,
    coldStart,
  }
}

