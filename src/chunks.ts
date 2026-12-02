/**
 * 原话块（chunks）——2026-11-24。
 *
 * 来由：两个记忆视频都指向同一件事——「加工是路标，原文才是路本身」（BV1Nyx764E5W）。
 * 记忆条目是压过的摘要，关系和「不可推导的细节」常被压掉；所以把每轮对话原文按轮存一份，
 * 检索命中后能把原话翻回来。本文件只管「切段、入库、检索」三件事，注入在 inject.ts。
 *
 * 设计取舍：
 * - 一轮一行（不按字数硬切），因为「谁说了什么」这个结构比固定长度更重要；超长轮次才切。
 * - 只存本工作区自己的会话日志，跨工作区不混（每个工作区有独立 memory.db）。
 * - seq 区间指向会话日志事件坐标，删了记忆库也不影响会话日志，重装能重建。
 */

import { keywordHitScore, tokenize, 是虚词, 太常见, type Doc } from './bm25.js'
import type { MemoryDb } from './db.js'
import { 抽行, 解会话日志 } from './recall.js'

/** 一轮最多存这么多字（超了在轮内切块，不丢头）。 */
export const 每块字数 = 400
/** 轮内切块时的重叠字数，免得关键句被切断。 */
export const 块间重叠 = 80

export type 会话行 = { seq: number; 谁: string; 文: string; 时?: number }
export type 块 = { seqFrom: number; seqTo: number; text: string; at: number }

/** 把会话行切成「一轮一块」：从一条主人话开始，到下一条主人话之前结束。 */
export function 切段(行们: 会话行[], 每轮上限 = 每块字数, 重叠 = 块间重叠): 块[] {
  const 块们: 块[] = []
  let 当前: 会话行[] = []
  const 收 = (): void => {
    if (!当前.length) return
    const 文 = 当前.map((r) => `${r.谁}：${r.文}`).join('\n').trim()
    if (!文) {
      当前 = []
      return
    }
    const seqFrom = 当前[0].seq
    const seqTo = 当前[当前.length - 1].seq
    // at 是「这一轮最后一句的时刻」，不是 seq——2026-11-24 之前这里写成了 seq，
    // 结果注入里显示成 1970-01-01（seq 32 毫秒 = 1970）。缺时间就留 0，调用方不打日期。
    const at = 当前[当前.length - 1].时 || 0
    if (文.length <= 每轮上限) {
      块们.push({ seqFrom, seqTo, text: 文, at })
    } else {
      // 长轮次：滑动切，保证 重叠 < 每轮上限，否则死循环。
      const 步 = Math.max(1, 每轮上限 - Math.max(0, Math.min(重叠, 每轮上限 - 1)))
      for (let i = 0; i < 文.length; i += 步) {
        块们.push({ seqFrom, seqTo, text: 文.slice(i, i + 每轮上限), at })
        if (i + 每轮上限 >= 文.length) break
      }
    }
    当前 = []
  }
  for (const r of 行们) {
    if (r.谁 === '主人' && 当前.length) 收()
    当前.push(r)
  }
  收()
  return 块们
}

/**
 * 把一份会话日志里「seqTo > 从」的轮次写进库。返回新增块数。
 * 幂等：同会话同 seq 区间已存在就跳过（重复调用/重启安全）。
 */
export function 入库日志(db: MemoryDb, sessionId: string, 文件: string, 从 = 0): number {
  const 行们 = 抽行(解会话日志(文件))
  if (!行们.length) return 0
  const 块们 = 切段(行们).filter((b) => b.seqTo > 从)
  let 加 = 0
  for (const b of 块们) {
    if (db.addChunk(sessionId, b.seqFrom, b.seqTo, b.text, b.at)) 加 += 1
  }
  return 加
}

/**
 * 在块里按关键词找原话（跨会话）。
 *
 * 门槛为什么不看分数：块的语料很少（几百块），BM25 的 idf 在「只有一块」时会被压成负数，
 * 分数不稳定；这里改成**数命中实词个数**（缺哪个都不如「撞上几个词」直观）：
 * 至少撞上 2 个实词（query 只有一个实词时只要有 1 个），分数只用来排序。
 */
export function 搜块(
  db: MemoryDb,
  query: string,
  opts: { k?: number; 最少命中?: number; 排除会话?: string; now?: number | null } = {},
): Array<{ id: number; session: string; seqFrom: number; seqTo: number; text: string; at: number; 分: number; 命中: number }> {
  const k = opts.k ?? 3
  const 块们 = db.listChunks({ excludeSession: opts.排除会话 })
  if (!块们.length) return []
  const 词 = tokenize(query).filter((t) => !太常见(t) && !是虚词(t))
  if (!词.length) return []
  const 要 = Math.min(opts.最少命中 ?? 2, 词.length)
  const docs: Doc[] = 块们.map((b) => ({
    id: `chunk:${b.id}`,
    level: 'chunk',
    title: null,
    content: b.text,
    keywords: [],
    importance: 1,
    created_at: b.at,
    updated_at: b.at,
  }))
  const scored = keywordHitScore(query, docs, { k: 块们.length, now: opts.now ?? null, minScore: 0 })
  const byId = new Map(块们.map((b) => [`chunk:${b.id}`, b]))
  const 结果: Array<{ id: number; session: string; seqFrom: number; seqTo: number; text: string; at: number; 分: number; 命中: number }> = []
  for (const h of scored) {
    const b = byId.get(h.id)
    if (!b) continue
    const 块词 = new Set(tokenize(b.text))
    const 命中 = 词.filter((t) => 块词.has(t)).length
    if (命中 < 要) continue
    // at 必须一起带上：调用方要用它打日期（2026-11-24 漏带 → new Date(undefined) → toISOString 抛
    // RangeError: Invalid time value，整条注入链挂掉）。
    结果.push({ id: b.id, session: b.session, seqFrom: b.seqFrom, seqTo: b.seqTo, text: b.text, at: b.at, 分: h.score, 命中 })
  }
  return 结果.slice(0, k)
}
