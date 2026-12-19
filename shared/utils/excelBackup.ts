/** Excel に書き込んだときの控え。R2 の `excel-backup/` に置き、31 日で自動で消える (バケットの lifecycle) */
export type BackupKind = 'before' | 'after'
export interface ExcelBackup { key: string, /** 書き込んだ時刻 2026-12-19 17:30:03 (日本時間) */ at: string, kind: BackupKind, /** 中身の sha256 */ hash: string, name: string, by: string, size: number }

export const BACKUP_PREFIX = 'excel-backup/'
const KEY = /^excel-backup\/(\d{8}-\d{6})-(before|after)-([0-9a-f]{64})\.xlsx$/
export const isBackupStamp = (s: string) => /^\d{8}-\d{6}$/.test(s)
/** 日本時間の 20261219-173003 */
export const backupStamp = (now: Date) => new Date(now.getTime() + 9 * 3600_000).toISOString().replace(/\D/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-')
/** 同じ書き込みの前と後が並ぶように、日時を先頭にする */
export const backupKey = (stamp: string, kind: BackupKind, hash: string) => `${BACKUP_PREFIX}${stamp}-${kind}-${hash}.xlsx`
export function parseBackupKey(key: string): Pick<ExcelBackup, 'at' | 'kind' | 'hash'> | null {
  const m = KEY.exec(key)
  return m && { at: m[1]!.replace(/(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/, '$1-$2-$3 $4:$5:$6'), kind: m[2] as BackupKind, hash: m[3]! }
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * 日時 `at` (2026-12-19 17:30) の時点の控えを、ファイルごとに 1 つ選ぶ。
 * その時までに書き込んでいれば最後の「書いた後」、まだ書き込んでいなければ、その後で最初の「書く前」。
 */
export function backupsAt(files: readonly ExcelBackup[], at: string): ExcelBackup[] {
  // 分まで指定したときは、その分の終わりまでを含める
  const until = at.length === 16 ? `${at}:59` : at
  const byName = Map.groupBy([...files].sort((a, b) => a.at.localeCompare(b.at)), f => f.name)
  return [...byName.values()].flatMap((list) => {
    const hit = list.filter(f => f.kind === 'after' && f.at <= until).at(-1) ?? list.find(f => f.kind === 'before' && f.at > until)
      // 書いた後の控えだけ残せなかったとき
      ?? list.filter(f => f.at <= until).at(-1)
    return hit ? [hit] : []
  })
}
