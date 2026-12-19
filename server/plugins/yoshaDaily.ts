import type { HistoryEnv } from '../utils/yoshaHistory'

/** wrangler.toml の `[triggers] crons` から毎朝 6 時に呼ばれる */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', ({ env, context }) => {
    context.waitUntil(runDaily(env as HistoryEnv, new Date()).then(
      r => console.log(`yosha daily: changed=${r.changed.map(c => c.month).join(',') || '-'} failed=${r.failed.join(',') || '-'} notifyFailed=${r.notifyFailed.length}`),
      e => console.error(`yosha daily: ${e instanceof Error ? e.message : 'error'}`),
    ))
  })
})
