import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { tokenize, 太常见 } from './bm25.js'

// ── 会话原文检索（memory_recall）────────────────────────────────────────────
// 目的：上下文被压缩之后，还能按关键词翻回这一场会话里的原话（不是记忆库，是原文）。
// 为什么自己写：dsh-recollection 0.2.1 要 zod 4（宿主是 zod 3），装不起来；
// 而且它的输出长度没法量。自己写就能把吐出来的字数钉死（≤800 字、最多 3 段）。
//
// 会话日志是**多帧** zstd 追加写：zstdDecompressSync 只解第一帧，第二帧就报
// Unknown frame descriptor。所以要按 magic 找帧边界、逐帧贪心试解再拼起来。

const 帧头 = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

function 会话根(): string {
  const 家 = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(家, 'sessions')
}

/** 按会话 id 找它的日志文件（不区分工作区；找不到返回 null）。 */
export function 找会话文件(sessionId: string): string | null {
  let 工作区们: string[]
  try {
    工作区们 = readdirSync(会话根())
  } catch {
    return null
  }
  const 名 = String(sessionId || '').replace(/^session-/, '')
  for (const 工作区 of 工作区们) {
    for (const 候选 of 名 && 名 !== sessionId ? [sessionId, 名] : [sessionId]) {
      const 文件 = join(会话根(), 工作区, 候选, 'session.v4.jsonl.zstd')
      try {
        const st = statSync(文件)
        if (st.isFile() && st.size > 0) return 文件
      } catch {
        /* 继续找 */
      }
    }
  }
  return null
}

/** 找最近被写过的那份会话日志（不区分工作区——调用者总是想要「眼前这一场」）。 */
export function 找最近的会话(): string | null {
  const 根 = 会话根()
  let 最好: { 文件: string; 时间: number } | null = null
  let 工作区们: string[]
  try {
    工作区们 = readdirSync(根)
  } catch {
    return null
  }
  for (const 工作区 of 工作区们) {
    const 工作区目录 = join(根, 工作区)
    let 会话们: string[]
    try {
      会话们 = readdirSync(工作区目录)
    } catch {
      continue
    }
    for (const 会话 of 会话们) {
      const 文件 = join(工作区目录, 会话, 'session.v4.jsonl.zstd')
      try {
        const st = statSync(文件)
        if (!st.isFile() || st.size === 0) continue
        if (!最好 || st.mtimeMs > 最好.时间) 最好 = { 文件, 时间: st.mtimeMs }
      } catch {
        // 没有就看下一个
      }
    }
  }
  return 最好?.文件 ?? null
}

/** 逐帧解压：从 起点 开始扫，返回解出的文本片段和「最后一个完整帧的结尾字节」。 */
function 扫帧(原始: Buffer, 起点: number): { 片段: string[]; 位置: number } {
  const 片段: string[] = []
  let 位置 = 起点
  while (位置 < 原始.length) {
    const 这帧 = 原始.indexOf(帧头, 位置)
    if (这帧 < 0) break
    // 帧尾候选：后面遇到的帧头位置；最后一个候选是文件末尾
    const 候选尾: number[] = []
    for (let i = 这帧 + 4, 次数 = 0; i < 原始.length && 次数 < 6; ) {
      const 下一个 = 原始.indexOf(帧头, i)
      if (下一个 < 0) break
      候选尾.push(下一个)
      i = 下一个 + 4
      次数++
    }
    候选尾.push(原始.length)
    let 成功 = false
    for (const 尾 of 候选尾) {
      try {
        const 文本 = zstdDecompressSync(原始.subarray(这帧, 尾)).toString('utf8')
        if (文本.length) {
          片段.push(文本)
          位置 = 尾
          成功 = true
          break
        }
      } catch {
        // 这个尾太长（把下一帧也吞了），换下一个
      }
    }
    if (!成功) {
      // 所有候选尾都解不开，分两种：
      const 后面还有帧 = 原始.indexOf(帧头, 这帧 + 4) >= 0
      if (后面还有帧) {
        // 中间帧坏了：跳过它，别把后面的帧一起堵死。
        位置 = 原始.indexOf(帧头, 这帧 + 4)
        continue
      }
      // 末尾那帧还没写完：停在帧头等文件变长再重试——
      // 推进到 帧头+4 会让下一次 indexOf 从帧内往后找，这一帧就永久丢了。
      位置 = 这帧
      break
    }
  }
  return { 片段, 位置 }
}

// 增量缓存：会话日志是「只追加」的多帧文件，而 pre-step 每一轮都会来问一遍。
// 全量解一次是 400ms 量级（本机 15MB / 1 万帧实测 426ms），每轮重来等于把
// 最贵的活钉在热路径上。这里只记一个文件（最近问的那个），只解新增的帧。
// 文件变小（被重写/压缩）或者位置对不上就整份重来。
let 日志缓存: { 文件: string; 大小: number; 位置: number; 文本: string } | null = null

/** 把多帧 zstd 日志拼成完整文本（增量：只解新增帧）。 */
export function 解会话日志(文件: string): string {
  let 大小: number
  try {
    大小 = statSync(文件).size
  } catch {
    return ''
  }
  if (日志缓存 && 日志缓存.文件 === 文件 && 大小 >= 日志缓存.大小 && 日志缓存.位置 <= 大小) {
    if (大小 === 日志缓存.大小) return 日志缓存.文本
    const 原始 = readFileSync(文件)
    const { 片段, 位置 } = 扫帧(原始, 日志缓存.位置)
    if (片段.length > 0) {
      日志缓存.文本 += 片段.join('')
      日志缓存.位置 = 位置
      日志缓存.大小 = 原始.length
    }
    return 日志缓存.文本
  }
  const 原始 = readFileSync(文件)
  const { 片段, 位置 } = 扫帧(原始, 0)
  const 文本 = 片段.join('')
  日志缓存 = { 文件, 大小: 原始.length, 位置, 文本 }
  return 文本
}

type 行 = { seq?: number; type?: string; data?: any; time?: number }

function 取文本(块: any): string {
  if (typeof 块 === 'string') return 块
  if (!Array.isArray(块)) return ''
  return 块
    .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join(' ')
}

/** 从日志文本里抽出「可检索的句子」，附带 seq、说话人与时间（时间可能是数字毫秒或 ISO 串）。 */
export function 抽行(文本: string): { seq: number; 谁: string; 文: string; 时: number }[] {
  const 结果: { seq: number; 谁: string; 文: string; 时: number }[] = []
  for (const 线 of 文本.split('\n')) {
    if (!线.trim()) continue
    let 事: 行
    try {
      事 = JSON.parse(线)
    } catch {
      continue
    }
    const 类 = 事.type || ''
    if (类 !== 'user/message' && 类 !== 'assistant/message') continue
    const 来源 = 事.data?.source?.kind
    if (类 === 'user/message' && 来源 && 来源 !== 'user' && 来源 !== 'desk') continue
    const 文 = 类 === 'user/message' ? 取文本(事.data?.content) : 取文本(事.data?.message?.content)
    if (!文 || 文.length < 2) continue
    // 记忆注入的回声、系统提醒，不是谁说的话
    if (/^\[neko-memory|可能相关的记忆|^<system-reminder>|^\[Compressed conversation/.test(文.trim())) continue
    // 时间：日志里常是 ISO 串，也可能是毫秒数。取不到就当 0（调用方自己决定要不要打日期）。
    const 原时 = (事 as any).time
    const 时 = typeof 原时 === 'number' ? 原时 : typeof 原时 === 'string' ? Date.parse(原时) || 0 : 0
    结果.push({ seq: Number(事.seq ?? 0), 谁: 类 === 'user/message' ? '主人' : '我', 文, 时 })
  }
  return 结果
}

export type RecallHit = { seq: number; 谁: string; 文: string; 分: number; 原下标: number }

/** 按关键词在会话原文里找，返回命中行（含前后各一句）。 */
export function 检索原文(行们: { seq: number; 谁: string; 文: string }[], query: string, k = 3): RecallHit[] {
  const 词 = [...new Set(tokenize(query).filter((t) => !太常见(t)))]
  if (!词.length) return []
  const 打分 = 行们.map((行, 原下标) => {
    const 词集 = new Set(tokenize(行.文))
    let 分 = 0
    for (const t of 词) if (词集.has(t)) 分 += 1
    // 长句里凑巧出现一个词，没有短句命中值钱
    if (分 > 0) 分 += Math.min(1, 词.length / Math.max(1, 词集.size)) * 0.5
    return { ...行, 分, 原下标 }
  })
  const 命中 = 打分.filter((h) => h.分 > 0).sort((a, b) => b.分 - a.分).slice(0, Math.max(1, k))
  return 命中
}

/** 命中行 + 前后各一句，拼成短段落；总长钉死在 800 字以内。 */
export function 渲染原文(行们: { seq: number; 谁: string; 文: string }[], 命中: RecallHit[], 上限 = 800): string {
  if (!命中.length) return ''
  const 段: string[] = []
  let 已用 = 0
  const 见过 = new Set<number>()
  for (const 中 of 命中) {
    const 片: string[] = []
    for (let i = 中.原下标 - 1; i <= 中.原下标 + 1; i++) {
      const 行 = 行们[i]
      if (!行 || 见过.has(i)) continue
      见过.add(i)
      const 短 = 行.文.replace(/\s+/g, ' ').trim()
      const 截 = 短.length > 160 ? 短.slice(0, 160) + '…' : 短
      片.push(`${行.谁}${i === 中.原下标 ? '*' : ''}：${截}`)
    }
    const 这块 = 片.join('\n')
    if (已用 + 这块.length > 上限 && 段.length) break
    段.push(这块)
    已用 += 这块.length + 2
  }
  return 段.join('\n---\n')
}
