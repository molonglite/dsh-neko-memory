/**
 * 从记忆文本里抽「相对日期」，按记忆自己的时间点算出绝对日期（事件到期日）。
 *
 * 只做「往后看」的表达：后天 / 明天 / 下周X / 月底前 / 三天后 …
 * 过去式（昨天、上周）不算到期，直接跳过——它们靠字面和时间戳就够了。
 *
 * 时间是本机时区（跟记录时用的时钟一致），返回当天中午 12:00 的毫秒值，
 * 比较日期时只取年月日。
 */

export type 命中 = { at: number; 原文: string }

const 天 = 86400000
const 周几: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 末: 6 }

function 当天中午(ms: number): number {
  const d = new Date(ms)
  d.setHours(12, 0, 0, 0)
  return d.getTime()
}

function 加天(ms: number, n: number): number {
  return 当天中午(ms + n * 天)
}

/** 中文数字（一~九十九）→ 数字；不是中文数字返回 null。 */
function 读数字(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s)
  const 位: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  if (s === '十') return 10
  const m = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(s)
  if (m) return (m[1] ? 位[m[1]] : 1) * 10 + (m[2] ? 位[m[2]] : 0)
  if ([...s].length === 1 && 位[s] !== undefined) return 位[s]
  return null
}

/** 本月最后一天（中午）。 */
function 月末(ms: number): number {
  const d = new Date(ms)
  d.setMonth(d.getMonth() + 1, 0)
  d.setHours(12, 0, 0, 0)
  return d.getTime()
}

/**
 * 抽文本里的到期日。base = 这句记忆自己的时间点（记忆时间戳）。
 * 返回去重后、按时间升序的命中；没有就返回空数组。
 */
export function 抽到期日(text: string, base: number): 命中[] {
  if (!text) return []
  const 出: 命中[] = []
  const 记 = (at: number, 原文: string) => {
    if (!Number.isFinite(at)) return
    if (at < 当天中午(base) - 天) return // 明显在过去，不当到期
    if (at > 当天中午(base) + 400 * 天) return // 太远，多半是误匹配
    出.push({ at, 原文 })
  }

  // 1. 固定词
  const 固定: Array<[RegExp, number]> = [
    [/大后天/g, 3],
    [/后天/g, 2],
    [/明天|明日|明早|明晚/g, 1],
  ]
  for (const [re, n] of 固定) for (const m of text.matchAll(re)) 记(加天(base, n), m[0])

  // 2. N 天后 / N 天以后 / N 天之后 / 过 N 天（"过两天"也算）
  for (const m of text.matchAll(/(?:过)?([0-9一二两三四五六七八九十]+)\s*天(?:以后|之后|后)?/g)) {
    const n = 读数字(m[1])
    if (n !== null && (m[0].startsWith('过') || /(?:以后|之后|后)$/.test(m[0]))) 记(加天(base, n), m[0])
  }
  for (const m of text.matchAll(/过\s*([0-9一二两三四五六七八九十]+)\s*(?:个)?(?:周|星期|礼拜)/g)) {
    const n = 读数字(m[1])
    if (n !== null) 记(加天(base, n * 7), m[0])
  }
  // N 周后 / N 个星期后 / N 个月后
  for (const m of text.matchAll(/([0-9一二两三四五六七八九十]+)\s*(?:个)?(?:周|星期|礼拜)(?:以后|之后|后)/g)) {
    const n = 读数字(m[1])
    if (n !== null) 记(加天(base, n * 7), m[0])
  }
  for (const m of text.matchAll(/([0-9一二两三四五六七八九十]+)\s*个月(?:以后|之后|后)/g)) {
    const n = 读数字(m[1])
    if (n !== null) {
      const d = new Date(base)
      d.setMonth(d.getMonth() + n)
      d.setHours(12, 0, 0, 0)
      记(d.getTime(), m[0])
    }
  }

  // 3. 下周X / 这周X / 周末
  for (const m of text.matchAll(/(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天末])/g)) {
    const 前缀 = m[1] ?? ''
    const w = 周几[m[2]]
    if (w === undefined) continue
    const now = new Date(base)
    const 今天 = now.getDay()
    let 差 = (w - 今天 + 7) % 7
    if (前缀 === '下') 差 += 7
    if (前缀 === '下下') 差 += 14
    if (前缀 === '' && 差 === 0 && m[2] !== '末') 差 = 0
    记(加天(base, 差), m[0])
  }

  // 4. 月底 / 月初 / 月底前 / 下个月
  for (const m of text.matchAll(/月底(?:之前|以前|前)?/g)) 记(月末(base), m[0])
  for (const m of text.matchAll(/月初/g)) {
    const d = new Date(base)
    d.setDate(1)
    d.setHours(12, 0, 0, 0)
    记(d.getTime(), m[0])
  }

  // 5. 具体几号 / X月X日（只认离此刻 0~60 天内的，避免把生日之类当成到期）
  for (const m of text.matchAll(/(?:(\d{1,2})\s*月\s*)?(\d{1,2})\s*[号日]/g)) {
    const mo = m[1] ? Number(m[1]) : null
    const day = Number(m[2])
    if (!day || day > 31) continue
    const d = new Date(base)
    if (mo !== null) {
      d.setMonth(mo - 1, day)
    } else {
      d.setDate(day)
      if (d.getTime() < 当天中午(base) - 天) d.setMonth(d.getMonth() + 1)
    }
    d.setHours(12, 0, 0, 0)
    if (mo !== null && d.getTime() < 当天中午(base) - 天) continue
    记(d.getTime(), m[0])
  }

  // 去重（同一天只留第一个说法）
  const 见过 = new Set<number>()
  const 结果: 命中[] = []
  for (const h of 出.sort((a, b) => a.at - b.at)) {
    const key = new Date(h.at).toDateString()
    if (见过.has(new Date(h.at).getTime())) continue
    if (见过.has(new Date(key).getTime())) continue
    见过.add(new Date(key).getTime())
    结果.push(h)
  }
  return 结果
}

/** 两个时间点是不是同一天（本机时区）。 */
export function 同一天(a: number, b: number): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/** 到期离「现在」还有几天（按日期算，今天=0）。 */
export function 差几天(due: number, now: number): number {
  const a = 当天中午(due)
  const b = 当天中午(now)
  return Math.round((a - b) / 天)
}
