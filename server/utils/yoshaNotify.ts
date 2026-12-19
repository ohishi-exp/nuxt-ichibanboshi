import type { H3Event } from 'h3'
import type { NotifyTarget } from '#shared/utils/yoshaHistory'

/** 毎朝の通知の宛先の置き場。送るのは auth-worker の先の LINE WORKS Bot で、ここには宛先の id だけを置く */
const KEY = 'yosha/notify.json'
/** Excel に書き込んだときの通知の宛先。毎朝の通知とは別に決める (画面は無く、R2 の中身を直す) */
export const WRITE_TARGETS_KEY = 'yosha/notify-write.json'

export async function loadTargets(env: HistoryEnv, key = KEY): Promise<NotifyTarget[]> {
  const obj = await historyBucket(env).get(key)
  return obj ? (JSON.parse(await obj.text()) as { targets: NotifyTarget[] }).targets : []
}

export async function saveTargets(env: HistoryEnv, targets: NotifyTarget[], by: string): Promise<void> {
  await historyBucket(env).put(KEY, JSON.stringify({ targets, updated_by: by, updated_at: new Date().toISOString() }), { httpMetadata: { contentType: 'application/json' } })
}

/** 選べる宛先 (LINE WORKS の個人とトークルーム)。ログイン中の人の権限で引くので、その人のテナントのものだけが返る */
export async function listChoices(event: H3Event, env: HistoryEnv): Promise<NotifyTarget[]> {
  const secret = await resolveSecret(env.INTERNAL_SHARED_SECRET)
  const get = async <T>(path: string): Promise<T> => {
    const headers: Record<string, string> = { 'X-Alc-Proxy-Secret': secret, 'X-Alc-Proxy-Origin': getRequestURL(event).origin }
    for (const h of ['cookie', 'authorization'] as const) {
      const v = getRequestHeader(event, h)
      if (v) headers[h] = v
    }
    const res = await env.AUTH_WORKER!.fetch(new Request(`https://auth-worker.internal/alc-proxy/api/notify/${path}`, { headers }))
    if (!res.ok) throw createError({ statusCode: 502, statusMessage: `宛先を読めませんでした (${res.status})` })
    return res.json() as Promise<T>
  }
  const [people, rooms] = await Promise.all([
    get<{ id: string, name: string, provider: string, enabled: boolean }[]>('recipients'),
    get<{ id: string, title?: string | null, active: boolean }[]>('lineworks/channels'),
  ])
  return [
    ...people.filter(p => p.provider === 'lineworks' && p.enabled).map(p => ({ kind: 'recipient' as const, id: p.id, name: p.name })),
    ...rooms.filter(r => r.active).map(r => ({ kind: 'channel' as const, id: r.id, name: r.title || '(名前のないトークルーム)' })),
  ]
}

/** 毎朝の通知の宛先の全部に送る */
export const notifyAll = async (env: HistoryEnv, text: string) => sendAll(env, await loadTargets(env), text)

/** 宛先の全部に送る。送れなかった宛先の名前を返す */
export async function sendAll(env: HistoryEnv, targets: readonly NotifyTarget[], text: string): Promise<string[]> {
  if (!targets.length) return []
  const secret = await resolveSecret(env.INTERNAL_SHARED_SECRET)
  const failed: string[] = []
  for (const t of targets) {
    const res = await env.AUTH_WORKER!.fetch(new Request('https://auth-worker.internal/alc-internal-proxy/api/internal/lineworks/send', {
      method: 'POST',
      headers: { 'X-Alc-Proxy-Secret': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ [t.kind === 'channel' ? 'channel_id' : 'recipient_id']: t.id, text }),
    })).catch(() => null)
    if (res?.ok) continue
    console.error(`yosha notify: ${t.kind} ${res?.status ?? 'unreachable'}`)
    failed.push(t.name)
  }
  return failed
}
