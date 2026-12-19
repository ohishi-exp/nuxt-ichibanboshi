import type { H3Event } from 'h3'

interface BackupObject { key: string, size: number, customMetadata?: Record<string, string> }
interface BackupBucket {
  get(key: string): Promise<{ body: ReadableStream } | null>
  put(key: string, value: ArrayBuffer, options: Record<string, unknown>): Promise<unknown>
  list(options: Record<string, unknown>): Promise<{ objects: BackupObject[], truncated: boolean, cursor?: string }>
}
/** 明細と同じバケット。ログインしていなければ止まる */
export const excelBackupBucket = (event: H3Event) => getUnchinR2Bucket(event) as unknown as BackupBucket
