import type { HistoryEnv } from '../utils/yoshaHistory'

/** wrangler.toml の `[triggers] crons` から毎晩呼ばれる */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('cloudflare:scheduled', ({ env, context }) => {
    context.waitUntil(runDaily(env as HistoryEnv, new Date()).then(
      r => console.log(`yosha daily: changed=${r.changed.join(',') || '-'} failed=${r.failed.join(',') || '-'}`),
      e => console.error(`yosha daily: ${e instanceof Error ? e.message : 'error'}`),
    ))
  })
})
