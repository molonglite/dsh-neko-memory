// ── 引号核对（第一道关：带引号的原话到底是谁说的）──────────────────────────
// 来由：BV1hQsg6yET4「让我的大肥鱼不再记错」。它的 AI 把「自己说的话」记成了主人说的，
// 87 句里 17 句串了作者，而且每版笔记都在复制这个错。我们同类事故也真发生过
//（把「把你接进大号」记成了主人原话）。
//
// 做法（不掉模型、只比字）：写入前把 content 里成对引号包着的话抽出来，去 src 指向的
// 那场会话原文里查——如果只在 assistant 消息里出现、用户那边一次都没有，就返回一条警告，
// 让人当场改。**只警告不拦**：我自己说过的原话本来就该能记，拦死会误伤。

import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { 解会话日志, 抽行 } from './recall.js'

/** 成对引号。注意中文双引号左右不同、英文与直引号同字。 */
const 引号表: Record<string, string> = { '「': '」', '『': '』', '“': '”', '"': '"', '‘': '’' }

/** 抽 content 里所有带引号的原话（去重、长度 4~120，太短的像「哦」「嗯」不算）。 */
export function 抽引号(content: string): string[] {
  const 文本 = String(content || '')
  const 结果: string[] = []
  for (let i = 0; i < 文本.length; i++) {
    const 开 = 文本[i]
    const 闭 = 引号表[开]
    if (!闭) continue
    const 到 = 文本.indexOf(闭, i + 1)
    if (到 < 0) continue
    const 内 = 文本.slice(i + 1, 到).trim()
    if (内.length >= 4 && 内.length <= 120 && !结果.includes(内)) 结果.push(内)
    i = 到
  }
  return 结果
}

/** 归一：去空白与标点，只比字面（「，」和「,」不该算不同）。 */
function 归一(s: string): string {
  return String(s || '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？、；：“”‘’（）【】…—·,.!?;:()\[\]<>"'「」『』~～\-]/g, '')
}

/** 这一句在谁的消息里出现过：'主'（只有主人）、'我'（只有我）、'双方'、''（都没有）。 */
export function 谁说过(句子: string, 行们: Array<{ 谁: string; 文: string }>): '主' | '我' | '双方' | '' {
  const 要 = 归一(句子)
  if (要.length < 4) return ''
  let 主 = false
  let 我 = false
  for (const 行 of 行们) {
    const 文 = 归一(行.文)
    if (!文.includes(要)) continue
    if (行.谁 === '主人') 主 = true
    else 我 = true
    if (主 && 我) return '双方'
  }
  if (主) return '主'
  if (我) return '我'
  return ''
}

/** 从记忆正文里取 `src: session-xxxxxxxx#m12` 的会话短 id。 */
export function 取src会话(content: string): string | null {
  const m = /src:\s*session-([0-9a-zA-Z-]{6,40})/.exec(String(content || ''))
  if (m) return m[1]
  const m2 = /session-([0-9a-zA-Z-]{6,40})/.exec(String(content || ''))
  return m2 ? m2[1] : null
}

/** 按会话 id 前缀找日志文件（记忆里的 src 常常只有前 8 位）。 */
function 找会话文件前缀(前缀: string): string | null {
  const 根 = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'sessions')
  const 名 = 前缀.replace(/^session-/, '')
  if (名.length < 6) return null
  let 工作区们: string[]
  try {
    工作区们 = readdirSync(根)
  } catch {
    return null
  }
  for (const 工作区 of 工作区们) {
    let 会话们: string[]
    try {
      会话们 = readdirSync(join(根, 工作区))
    } catch {
      continue
    }
    for (const 会话 of 会话们) {
      if (!会话.replace(/^session-/, '').startsWith(名)) continue
      const 文件 = join(根, 工作区, 会话, 'session.v4.jsonl.zstd')
      try {
        if (statSync(文件).size > 0) return 文件
      } catch {
        /* 继续找 */
      }
    }
  }
  return null
}

// 解压一次会话挺贵（几百毫秒），按「文件 + mtime」缓存。
let 缓存: { 键: string; 行们: Array<{ 谁: string; 文: string }> } | null = null

function 读行(文件: string): Array<{ 谁: string; 文: string }> {
  let 键 = 文件
  try {
    const st = statSync(文件)
    键 = `${文件}|${st.mtimeMs}|${st.size}`
  } catch {
    return []
  }
  if (缓存 && 缓存.键 === 键) return 缓存.行们
  const 行们 = 抽行(解会话日志(文件)).map((r) => ({ 谁: r.谁, 文: r.文 }))
  缓存 = { 键, 行们 }
  return 行们
}

export type 引号疑点 = { 句: string; 只见于: '我' }

/**
 * 核对一条记忆里的引号原话。返回疑点数组（只在「我」说过、主人没说过）+ 是否没查到原文。
 * `内容里没有 src` 或 `找不到那场会话` 时返回 empty（不打扰）。
 */
export function 核对引号(content: string): { 疑点: 引号疑点[]; 查了: boolean } {
  const 句们 = 抽引号(content)
  if (!句们.length) return { 疑点: [], 查了: false }
  const 短 = 取src会话(content)
  if (!短) return { 疑点: [], 查了: false }
  const 文件 = 找会话文件前缀(短)
  if (!文件) return { 疑点: [], 查了: false }
  let 行们: Array<{ 谁: string; 文: string }> = []
  try {
    行们 = 读行(文件)
  } catch {
    return { 疑点: [], 查了: false }
  }
  if (!行们.length) return { 疑点: [], 查了: false }
  const 疑点: 引号疑点[] = []
  for (const 句 of 句们) {
    if (谁说过(句, 行们) === '我') 疑点.push({ 句, 只见于: '我' })
  }
  return { 疑点, 查了: true }
}
