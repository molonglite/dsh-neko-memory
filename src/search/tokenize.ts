/** neko-memory - bm25/tokenize (split 2026-12). */

import { getPromptLang } from '../prompt-loader.js'
import { 泛词上限, 硬词上限, 先验条目阈值, importance权重步长, 标题命中加成, 上下文权重, 实体权重, 实体数字最短 } from '../tuning.js'
import { 差几天 } from './score.js'
import { keywordHitScore } from './entity.js'

export interface Doc {
  id: string
  level: string
  title: string | null
  content: string
  keywords: string[]
  importance: number
  created_at: number
  /** 记忆时间戳 = 最后更新时间（艾宾浩斯按它算年龄）。 */
  updated_at: number
  /** 最后一次被检索/注入命中的时间；与 updated_at 取更近者算年龄（用得多减得慢）。 */
  last_accessed_at?: number | null
  /** 事件到期日（写入时从「后天/月底前/N 天后」算出的绝对日期）；null/undefined=没有到期说法。 */
  due_at?: number | null
  /** 问句形态：这条记忆「人会怎么问」。2026-11-23 加——用户提问多用疑问句的词，
   *  记忆正文是陈述句，两边天然对不上；这里补一份问法，检索时当额外索引用。 */
  ask?: string | null
}

// CJK 类：汉字（\p{Script=Han} 覆盖基本区+Ext A~I）+ 假名 + 日文词内符号（々 叠字 / ー
// 长音符——script=Common，但必须随 CJK run，"人々/タワー"才能整体成词）
export const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u
// 字母/数字类：é ü ñ、西里尔、希腊、谚文、全角英数（NFKC 后）……一切语言的字母数字
export const WORD = /[\p{L}\p{N}]/u

export type CharClass = 'cjk' | 'word' | 'skip'

/** 单字符分类：CJK → bigram 路径；字母/数字 → 整词路径；其余（标点/符号/emoji）→ 丢弃。 */
export function classify(cp: string): CharClass {
  if (CJK.test(cp)) return 'cjk'
  if (WORD.test(cp)) return 'word'
  return 'skip'
}

/** 切词（类别路由，v0.20.0，语言无关——promptLang 不再影响分词；唯一例外：en 语言包
 *  贡献的英语归一化（停用词+Porter）在产出后追加，见 normalizeEn）：
 * - CJK 类（汉字+假名）：连续段相邻 bigram——中文稳定零依赖，日文 n-gram 基线；
 *   run<2 单字不成词丢弃防噪音；汉字-假名交界不断 run，"行く/食べる"自然成词；
 * - 字母/数字类（\p{L}\p{N}）：连续段整词 + 小写化（café/привет/한국어/全角英数…）；
 * - 其余（标点/空白/符号/emoji）：跳过——信息量为零，不污染 IDF。
 * 文本先 NFKC 归一化（全角ＢＭ２５→bm25、半角片假名→全角）；Array.from 按 code point
 * 迭代，emoji/Ext B 汉字等 surrogate pair 不切半。其他语言的词形归一化/stemming 仍是
 * 语言包贡献者的扩展点（见 prompts/README.md）；打分本体（BM25/艾宾浩斯/余弦）语言无关。 */
export function tokenize(text: string): string[] {
  // 主语言码（'en-US' → 'en'）：只用于 en 归一化钩子，分词主干仍语言无关
  const lang = getPromptLang().toLowerCase().split(/[-_]/)[0]
  const cps = Array.from(text.normalize('NFKC'))
  const out: string[] = []
  let i = 0
  while (i < cps.length) {
    const cls = classify(cps[i])
    if (cls === 'skip') {
      i++
      continue
    }
    let j = i + 1
    while (j < cps.length && classify(cps[j]) === cls) j++
    const run = cps.slice(i, j)
    if (cls === 'cjk') {
      // 连续 CJK → 相邻 bigram（单字不成词，避免噪音）
      if (run.length >= 2) {
        for (let k = 0; k + 1 < run.length; k++) out.push(run[k] + run[k + 1])
      }
    } else {
      out.push(run.join('').toLowerCase())
    }
    i = j
  }
  return lang === 'en' ? normalizeEn(out) : out
}

// ── 英语归一化（en 分支） ────────────────────────────────────────────────────
//
// 检索命中要求 query 与记忆条目走同一套分词，所以归一化只做在 tokenize 里，
// 写入侧与检索侧天然一致（关键词原文照旧原样存库，只有匹配时才归一）。
//
// 两步，都是英语特有、中文不需要的：
// 1. 停用词过滤：英语功能词（the/of/is…）在每条记忆里都出现，BM25 的 idf 已经压得很低，
//    但命中链路的覆盖率分母（keywordHitScore 的 coverage）会被它们稀释，且撇号切分
//    （"user's" → user + s）会漏出 s/t/ll 这类碎片，一并在此丢弃。
// 2. Porter 词干还原：英语有屈折变化，caches/caching/cached 必须归到同一词干，
//    否则用户 prompt 写复数、记忆条目写单数就永远命中不了（中文无屈折，故 zh 分支不做）。
//    含数字的 token（2024 / v0 / sha256）跳过——词干规则只对纯字母词有意义。

/** 英语停用词（含撇号切分碎片 s/t/d/ll/ve/re/m）。功能词不承载检索意义。 */
export const EN_STOPWORDS = new Set<string>([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'cannot', 'could', 'd', 'did', 'do', 'does', 'doing', 'don', 'down', 'during',
  'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers',
  'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself',
  'just', 'll', 'm', 'me', 'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  're', 's', 'same', 'she', 'should', 'so', 'some', 'such', 't', 'than', 'that', 'the', 'their', 'theirs',
  'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to', 'too',
  'under', 'until', 'up', 've', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while',
  'who', 'whom', 'why', 'will', 'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves',
])

/** 停用词丢弃 + 词干还原（纯字母词才还原；数字/混合 token 原样保留）。 */
export function normalizeEn(tokens: string[]): string[] {
  const out: string[] = []
  for (const t of tokens) {
    if (EN_STOPWORDS.has(t)) continue
    out.push(/^[a-z]+$/.test(t) ? stemEn(t) : t)
  }
  return out
}

// Porter stemmer（Porter 1980 原始算法，零依赖移植）。词干只用于匹配，不入库、不展示，
// 所以"cach"这类非词形态无所谓——两侧同函数即可命中。
export const PORTER_STEP2: Record<string, string> = {
  ational: 'ate', tional: 'tion', enci: 'ence', anci: 'ance', izer: 'ize', bli: 'ble',
  alli: 'al', entli: 'ent', eli: 'e', ousli: 'ous', ization: 'ize', ation: 'ate',
  ator: 'ate', alism: 'al', iveness: 'ive', fulness: 'ful', ousness: 'ous', aliti: 'al',
  iviti: 'ive', biliti: 'ble', logi: 'log',
}
export const PORTER_STEP3: Record<string, string> = {
  icate: 'ic', ative: '', alize: 'al', iciti: 'ic', ical: 'ic', ful: '', ness: '',
}

export const CONS = '[^aeiou]'
export const VOW = '[aeiouy]'
export const CONS_SEQ = `${CONS}[^aeiouy]*`
export const VOW_SEQ = `${VOW}[aeiou]*`
export const MGR0 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}`)
export const MEQ1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}(${VOW_SEQ})?$`)
export const MGR1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}${VOW_SEQ}${CONS_SEQ}`)
export const HAS_VOWEL = new RegExp(`^(${CONS_SEQ})?${VOW}`)

/** Porter 词干还原（小写纯字母词；长度 ≤2 原样返回）。 */
export function stemEn(word: string): string {
  let w = word
  if (w.length <= 2) return w

  // Step 1a — 复数
  if (/(ss|i)es$/.test(w)) w = w.replace(/(ss|i)es$/, '$1')
  else if (/([^s])s$/.test(w)) w = w.replace(/([^s])s$/, '$1')

  // Step 1b — 过去式/进行时
  if (/eed$/.test(w)) {
    const stem = w.slice(0, -3)
    if (MGR0.test(stem)) w = w.slice(0, -1)
  } else if (/(ed|ing)$/.test(w)) {
    const stem = w.replace(/(ed|ing)$/, '')
    if (HAS_VOWEL.test(stem)) {
      w = stem
      if (/(at|bl|iz)$/.test(w)) w += 'e'
      else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1) // 双写辅音还原
      else if (new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(w)) w += 'e' // *o 条件
    }
  }

  // Step 1c — y → i
  if (/y$/.test(w)) {
    const stem = w.slice(0, -1)
    if (HAS_VOWEL.test(stem)) w = `${stem}i`
  }

  // Step 2 / 3 — 派生后缀归并
  for (const [suffix, repl] of Object.entries(PORTER_STEP2)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length)
      if (MGR0.test(stem)) w = stem + repl
      break
    }
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP3)) {
    if (w.endsWith(suffix)) {
      const stem = w.slice(0, -suffix.length)
      if (MGR0.test(stem)) w = stem + repl
      break
    }
  }

  // Step 4 — 剥离剩余派生后缀（m>1）
  const step4 = /(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/
  if (step4.test(w)) {
    const stem = w.replace(step4, '')
    if (MGR1.test(stem)) w = stem
  } else if (/(s|t)(ion)$/.test(w)) {
    const stem = w.replace(/(s|t)(ion)$/, '$1')
    if (MGR1.test(stem)) w = stem
  }

  // Step 5 — 收尾 e / 双写 l
  if (/e$/.test(w)) {
    const stem = w.slice(0, -1)
    if (MGR1.test(stem) || (MEQ1.test(stem) && !new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(stem))) w = stem
  }
  if (/ll$/.test(w) && MGR1.test(w)) w = w.slice(0, -1)

  return w
}

export function docText(d: Doc): string {
  return [d.title ?? '', d.content, ...d.keywords, d.ask ?? ''].join(' ')
}

/** 到期日离 now 差几天（按本地日期算，今天=0；负数=已经过了）。 */
