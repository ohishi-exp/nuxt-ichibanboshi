import type { H3Event } from 'h3'
import { requireAuth as introspectRequireAuth } from '@ippoan/auth-client/server'

/**
 * `/api/*` の認証。ブラウザの JWT (`logi_auth_token` cookie / Bearer) を auth-worker の `POST /auth/introspect` で
 * 検証する (署名・期限・APP_TENANT_ACL の origin × tenant)。この Worker は署名鍵を持たない。
 * 未ログイン・期限切れ・許可されていないテナントは 401、binding が無ければ 503 (どちらも通さない)。
 * nuxt-ichibanboshi-seikyu の server/utils/auth.ts と同じ形。
 */
export async function requireApiAuth(event: H3Event): Promise<void> {
  const env = (event.context.cloudflare as { env?: Record<string, unknown> } | undefined)?.env
  const sharedSecret = await resolveSecret(env?.INTERNAL_SHARED_SECRET)
  if (!sharedSecret) {
    throw createError({ statusCode: 503, statusMessage: 'INTERNAL_SHARED_SECRET is not configured' })
  }
  await introspectRequireAuth(event, {
    authWorkerUrl: useRuntimeConfig(event).public.authWorkerUrl as string,
    sharedSecret,
  })
}

/** データを取る直前の確認。middleware で認証を通っていない (`event.context.auth` が無い) なら 401。 */
export function assertApiAuth(event: H3Event): void {
  if (!(event.context.auth as { active?: boolean } | undefined)?.active) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
}
