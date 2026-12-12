/** 心情索引（2026-12-10 主人：「可是我想让你成为人」）。
 *
 *  两代并存：
 *  - 新：写入时显式给 emotion（十个方向 + 强度 1~3），存成 `down:2` 这种紧凑串。
 *  - 旧：正文末尾写〔心情：…〕的条目，emotion 列是自由句子，靠词表回退比对。
 *
 *  为什么加显式字段：程度是真的（「有点不开心」≠「比较不开心」），从句子里猜否定会一直补窗口补词表
 *  （Codex 2026-12-10 连着挑出三处）。结构化之后，词表只服务历史条目。
 *
 *  三件事都刻意做小：
 *  - 不改 BM25/向量分数（情绪不该抢语义匹配的位置）
 *  - 不进关键词（不然每个情绪词都成了检索词，脏）
 *  - 读不到 mood-core 就当没有，检索照常跑
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** mood-core 的十个方向。 */
export const 情绪方向 = ['calm', 'happy', 'curious', 'focused', 'tired', 'annoyed', 'down', 'lonely', 'soft', 'sulk'] as const
export type 情绪键 = (typeof 情绪方向)[number]
/** 方向 + 深浅。1=有点，2=比较，3=特别。 */
export type 情绪 = { mood: 情绪键; strength: 1 | 2 | 3 }

const 方向集 = new Set<string>(情绪方向)

/** 编码成 `down:2`，方向强度一起，检索时能还原。 */
export function 编码情绪(e: 情绪): string {
  return `${e.mood}:${e.strength}`
}

/** 认三种写法：`{mood,strength}`、`"down:2"`、`"down"`（缺强度按 2）。认不出返回 null。 */
export function 解析情绪值(v: unknown): 情绪 | null {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>
    const mood = typeof o.mood === 'string' ? o.mood : ''
    if (!方向集.has(mood)) return null
    const n = typeof o.strength === 'number' ? Math.round(o.strength) : 2
    return { mood: mood as 情绪键, strength: Math.min(3, Math.max(1, n)) as 1 | 2 | 3 }
  }
  if (typeof v === 'string') {
    // 只认 `down` / `down:2`，别让 parseInt 吃下 `down:1.9`、`down:1junk`、`down:9`。
    const m = /^([a-z]+)(?::([1-3]))?$/.exec(v.trim())
    if (!m || !方向集.has(m[1])) return null
    return { mood: m[1] as 情绪键, strength: (m[2] ? Number(m[2]) : 2) as 1 | 2 | 3 }
  }
  return null
}

/** 旧协议：从正文末尾抽〔心情：xxx〕（半角冒号也认）。锚在末尾，免得正文中间引用的格式示例被当成真心话。 */
export function 抽心情(content: string): string | null {
  const m = /〔\s*心情\s*[:：]\s*([^〕]{1,40})〕\s*$/.exec(content.trimEnd())
  const v = m?.[1]?.trim()
  return v && v.length > 0 ? v : null
}

/** 写入时选哪个：显式 emotion 优先，没给才回头从正文末尾抽。两边都没有就是 null。 */
export function 决定情绪(显式: unknown, content: string): string | null {
  const 给 = 解析情绪值(显式)
  return 给 ? 编码情绪(给) : 抽心情(content)
}

/** 当前心情从哪个文件读（空 = mood-core 的 state.json）。换了别的心情插件就配这个，见 README。 */
let 心情文件路径 = ''

/** 由 host 启动时调用，把 config.moodStateFile 塞进来。 */
export function setMoodStateFile(p: string | null | undefined): void {
  心情文件路径 = typeof p === 'string' ? p.trim() : ''
}

/** 当前情绪：读心情文件，方向和强度都还原（读不到返回 null，检索照常）。
 *  两种形状都认：① 结构化 `{mood:'down',strength:2}`（别的插件按这个写最省事，缺强度按 2）；
 *  ② mood-core 自己的 `{当前, 分数}`。 */
export function 当前情绪(): 情绪 | null {
  try {
    const home = process.env.DSH_HOME || join(homedir(), '.dsh')
    const 文件 = 心情文件路径 || join(home, 'mood-core', 'state.json')
    const raw = readFileSync(文件, 'utf8')
    const s = JSON.parse(raw) as { mood?: unknown; emotion?: unknown; 当前?: unknown; 分数?: Record<string, unknown> }
    const 显式 = 解析情绪值(s) ?? 解析情绪值(s.emotion)
    if (显式) return 显式
    const mood = typeof s.当前 === 'string' ? s.当前 : ''
    if (!方向集.has(mood)) return null
    const score = typeof s.分数?.[mood] === 'number' ? (s.分数[mood] as number) : 20
    // 分数是 0~40：<14 淡、<27 中、其余浓。
    const strength = score < 14 ? 1 : score < 27 ? 2 : 3
    return { mood: mood as 情绪键, strength }
  } catch {
    return null
  }
}

/** 旧条目的词表：方向 → 条目心情里可能出现的词。只收两个汉字以上的词——
 *  单字（软/累/乐）会在「软件」「音乐」「积累」里误命中（Codex 2026-12-10）。 */
const 同向词: Record<string, readonly string[]> = {
  calm: ['平静', '安稳', '踏实', '松了口气', '缓过来', '安心'],
  happy: ['开心', '高兴', '好笑', '甜甜', '暖暖', '得意', '满足'],
  curious: ['好奇', '有意思', '新鲜', '想看看', '兴致'],
  focused: ['专注', '认真', '投入', '上心'],
  tired: ['很累', '累了', '好困', '没劲', '疲惫'],
  annoyed: ['好烦', '烦人', '生气', '不爽', '火大', '恼火'],
  down: ['难过', '失落', '委屈', '想哭', '沮丧', '低落'],
  lonely: ['想他', '空落落', '寂寞', '孤单', '想你'],
  soft: ['心软', '温柔', '柔软', '动了心'],
  sulk: ['闷闷', '赌气', '气鼓鼓', '别扭'],
}

const 否定前缀 = new Set(['不', '没', '别', '无', '未', '非', '莫', '甭', '勿'])

/** 词在短语里出现，且不是被否定的（「并不开心」「不太开心」「不是很开心」「并非开心」「不是真的开心」都不算）。
 *  否定看词前 5 个字：跨字否定能拖到「不是真的」这么远（Codex 2026-12-10 两次指出）。 */
function 正面命中(短语: string, 词: string): boolean {
  let i = 短语.indexOf(词)
  while (i >= 0) {
    const 前 = 短语.slice(Math.max(0, i - 5), i)
    if (![...前].some((c) => 否定前缀.has(c))) return true
    i = 短语.indexOf(词, i + 1)
  }
  return false
}

/** 条目情绪跟当前差多远：null=不同向；0/1/2=同向且强度差（越小越贴）。
 *  新条目按方向比，旧条目走词表、强度算未知（给 1，排在新条目后面）。 */
export function 心情差(条目: string | null | undefined, 当前: 情绪 | null): number | null {
  if (!条目 || !当前) return null
  const e = 解析情绪值(条目)
  if (e) return e.mood === 当前.mood ? Math.abs(e.strength - 当前.strength) : null
  const words = 同向词[当前.mood]
  if (!words) return null
  return words.some((w) => 正面命中(条目, w)) ? 1 : null
}

/** 条目心情跟当前是不是同向（旧签名保留，等价于 心情差 !== null）。 */
export function 心情同向(条目: string | null | undefined, 当前: 情绪 | null): boolean {
  return 心情差(条目, 当前) !== null
}

// ── 显示（2026-12-12 主人：「记忆检索得带上当时心情，把心情也当作注入进去的内容」） ──
// 只在渲染层用：注入块和 memory_read 各调一次。不进关键词、不进分数。

const 中文名: Record<情绪键, string> = {
  calm: '平静',
  happy: '开心',
  curious: '好奇',
  focused: '专注',
  tired: '累',
  annoyed: '烦',
  down: '低落',
  lonely: '想人',
  soft: '心软',
  sulk: '生闷气',
}
const 程度名 = ['有点', '比较', '特别']

/** 把存着的情绪渲染成人话：`focused:2` → 「专注（比较）」。
 *  旧条目的自由句子认不出方向就原样返回（截 12 字，别让一句感慨占满注入行）；空返回 null。 */
export function 情绪文字(存: string | null | undefined): string | null {
  if (!存) return null
  const e = 解析情绪值(存)
  if (!e) return 存.length > 12 ? `${存.slice(0, 12)}…` : 存
  return `${中文名[e.mood]}（${程度名[e.strength - 1]}）`
}
