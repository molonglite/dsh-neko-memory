// 脚印：长活开始/结束各落一行到 <home>/footprint.log。
// 目的不是心跳，而是留证——主线程被同步长活堵住时，文件最后一行就停在那个「start」上，
// 卡死后（进程还活着）外部 watchdog 读一行就知道是谁在算。
// 必须同步 append：异步流会排队，真堵的时候反而写不出去。
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { activeHomeDir } from '../home-dir.js'

export function 脚印行(msg: string): void {
  try {
    const file = join(activeHomeDir(), 'footprint.log')
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    /* 记账不能反过来拖累主流程 */
  }
}
