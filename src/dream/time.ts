/** neko-memory — dream：time（2026-12 重构拆分）。 */

import type { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { getDb, projectList, type Level, type MemoryRow } from '../db.js'
import { decompressAllFrames } from '../migrate-v0.js'
import { fillTemplate, keyedValue, resolveSlotText } from '../prompt-loader.js'
import { readSeen, readWritten } from '../inject.js'
import { workspaceOf } from '../tools.js'
import { DEFAULT_RULES_REVIEW_DAYS } from '../defaults.js'
import { PLUGIN_SOURCE } from '../source.js'

export function hourInTimeZone(timeZone: string, date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: false }).formatToParts(date)
    const h = parts.find((p) => p.type === 'hour')?.value
    if (h !== undefined) return parseInt(h, 10) % 24
  } catch {
    /* 无效时区 */
  }
  return date.getHours()
}

/** 取指定时区的当前分钟（0-1439，日内的分钟数；无效时区回退系统时区）。
 *  峰时抑制按分钟粒度判断（含 lead 前推，小时粒度不够）。 */
export function minutesInTimeZone(timeZone: string, date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(date)
    const h = parseInt(parts.find((p) => p.type === 'hour')?.value ?? 'NaN', 10)
    const m = parseInt(parts.find((p) => p.type === 'minute')?.value ?? 'NaN', 10)
    if (!Number.isNaN(h) && !Number.isNaN(m)) return (h % 24) * 60 + m
  } catch {
    /* 无效时区 */
  }
  const d = new Date(date)
  return d.getHours() * 60 + d.getMinutes()
}

/** 解析 "HH:MM" → 日内分钟数；非法返回 null。 */
function parseMinute(hhmm: string): number | null {
  const mm = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim())
  if (!mm) return null
  const h = parseInt(mm[1], 10)
  const m = parseInt(mm[2], 10)
  if (h < 0 || h > 23 || m < 0 || m > 59) return null
  return h * 60 + m
}

/** 当前时刻是否处于 dream 抑制时段（用户拍板 2026-08-19）：
 *  suppressWindows 内（默认北京时间 09:00–12:00、14:00–18:00，API 峰谷电价峰时），
 *  以及每个峰时开始前 suppressLeadMinutes 分钟（默认 15）——此时不触发 dream，
 *  等峰时结束后的下一个检查周期自然触发。支持跨午夜时段（start > end）。 */
export function isDreamSuppressed(cfg: DreamConfig, date = new Date()): boolean {
  const m = minutesInTimeZone(cfg.timeZone, date)
  const lead = Math.max(0, Math.floor(cfg.suppressLeadMinutes))
  for (const w of cfg.suppressWindows) {
    const start = parseMinute(w.start)
    const end = parseMinute(w.end)
    if (start === null || end === null || start === end) continue // 非法/空时段跳过
    const from = (start - lead + 1440) % 1440
    if (from === end) return true // lead 覆盖整天
    if (from < end) {
      if (m >= from && m < end) return true
    } else if (m >= from || m < end) {
      return true // 前推或时段跨午夜
    }
  }
  return false
}

/** 读会话持久化日志里最近一次 request/header 的路由。物理层与
 *  dsh-session-persistence-jsonl 同构（多帧 zstd 容器，逐帧解压），复用 migrate-v0
 *  的逐帧解压器；文件缺失/损坏/字段不合一律返回 null，绝不抛（调用方在 sweep 链上）。 */
