/**
 * neko-memory — 写入期凭据脱敏（本地增强，非上游 0.33.1 的 privacy 文案）。
 *
 * 上游 0.33.1 的 privacy 只是往工具描述里加一句「别记密钥」，属于 prompt 级
 * 提示：模型认不出、或压根没看描述时，密钥照样落进明文 SQLite（库在工作区里，
 * 会跟仓库 / 备份 / 注入上下文一起走）。这里在**写入路径**上真挡一道：
 * memory_remember / memory_update 落库前扫一遍，命中已知凭据形态就替换成
 * 「[已隐藏:类型]」，其余内容照常记录，并在工具返回里报出遮了几处。
 *
 * 设计取舍：
 * 1. 只认**高置信度**形态（各家固定前缀、私钥块、口令赋值），不猜「长得像随机
 *    串」的东西——提交哈希、UUID、BV 号之类天天写进记忆，误伤比漏挡更糟。
 * 2. 只做遮蔽不做拒绝：一条记忆里通常混着密钥和有用信息，整条丢掉是用户的损失。
 * 3. 纯函数、无 IO、无 host 依赖——可单测，也可被 client 侧复用。
 */

export interface ScrubHit {
  /** 命中的凭据类型（中文，直接给模型/用户看） */
  kind: string
  /** 本次遮蔽了几处 */
  count: number
}

export interface ScrubResult {
  text: string
  hits: ScrubHit[]
}

interface Rule {
  kind: string
  re: RegExp
  /** 整段替换成的样子（要带 $1 之类的捕获组引用见 mask 函数式写法） */
  mask?: string
}

/** 固定前缀 / 结构明确的凭据。顺序有意义：私钥块要先整块吃掉，否则会被后续规则切碎。 */
const RULES: readonly Rule[] = [
  // PEM 私钥（OpenSSH / RSA / EC / PKCS#8）
  { kind: '私钥', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, mask: '[已隐藏:私钥]' },
  // OpenAI / DeepSeek / 各类兼容 OpenAI 的网关
  { kind: 'API 密钥', re: /\bsk-[A-Za-z0-9_-]{16,}\b/g, mask: '[已隐藏:API 密钥]' },
  // GitHub：ghp_/gho_/ghu_/ghs_/ghr_ 与细粒度 PAT
  { kind: 'GitHub 令牌', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, mask: '[已隐藏:GitHub 令牌]' },
  // AWS Access Key ID
  { kind: 'AWS 密钥', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, mask: '[已隐藏:AWS 密钥]' },
  // Google API Key
  { kind: 'Google 密钥', re: /\bAIza[0-9A-Za-z_-]{35}\b/g, mask: '[已隐藏:Google 密钥]' },
  // Slack
  { kind: 'Slack 令牌', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, mask: '[已隐藏:Slack 令牌]' },
  // 通用 Bearer / Authorization 头
  { kind: 'Bearer 令牌', re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g, mask: 'Bearer [已隐藏]' },
  // JWT（三段 base64url，头必为 eyJ）
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, mask: '[已隐藏:JWT]' },
  // 口令赋值：「密码：xxx」「password=xxx」「api_key: xxx」
  // 值只吃到空白/引号/中文标点为止，避免把后半句正常文字一起吞掉。
  {
    kind: '口令',
    re: /((?:密码|口令|密钥|password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\s*[:=：]\s*)(["'`]?)([^\s"'`,，。；;、)）]{6,})\2/gi,
    mask: '$1$2[已隐藏]$2',
  },
]

/** 扫一遍文本，返回遮蔽结果与命中统计（同一类型多次命中合并计数）。 */
export function scrubSecrets(input: string): ScrubResult {
  if (typeof input !== 'string' || input.length === 0) return { text: input, hits: [] }
  let text = input
  const counts = new Map<string, number>()
  for (const rule of RULES) {
    // 每条规则用新的正则实例（全局正则带 lastIndex 状态，复用会漏匹配）
    const re = new RegExp(rule.re.source, rule.re.flags)
    const before = text
    text = text.replace(re, (...args: unknown[]) => {
      counts.set(rule.kind, (counts.get(rule.kind) ?? 0) + 1)
      return rule.mask ?? '[已隐藏]'
    })
    // 防御：万一把整段换成空串（不该发生），退回原样，宁可漏挡也不清空记忆
    if (text.length === 0 && before.length > 0) text = before
  }
  const hits = [...counts.entries()].map(([kind, count]) => ({ kind, count }))
  return { text, hits }
}

/** 合并多份命中统计（同类型相加），工具层拼返回时用。 */
export function mergeHits(hits: ReadonlyArray<ScrubHit>): ScrubHit[] {
  const counts = new Map<string, number>()
  for (const h of hits) counts.set(h.kind, (counts.get(h.kind) ?? 0) + h.count)
  return [...counts.entries()].map(([kind, count]) => ({ kind, count }))
}

/** 批量脱敏一组字段（content/keywords/project/goal），命中计数合并。 */
export function scrubFields(fields: ReadonlyArray<string | null | undefined>): { values: Array<string | null | undefined>; hits: ScrubHit[] } {
  const all: ScrubHit[] = []
  const values = fields.map((v) => {
    if (typeof v !== 'string') return v
    const r = scrubSecrets(v)
    all.push(...r.hits)
    return r.text
  })
  return { values, hits: mergeHits(all) }
}

/** 给工具返回用的一句话摘要（没命中返回 null）。 */
export function scrubSummary(hits: ReadonlyArray<ScrubHit>): string | null {
  if (hits.length === 0) return null
  const total = hits.reduce((n, h) => n + h.count, 0)
  return `已遮蔽 ${total} 处凭据（${hits.map((h) => `${h.kind}×${h.count}`).join('、')}），其余内容照常记录`
}
