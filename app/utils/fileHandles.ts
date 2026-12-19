/**
 * 共有フォルダのファイルを直接読み書きするための部品 (File System Access API。Chrome・Edge だけ)。
 * 選んだファイルの位置はこのブラウザに覚えておく。位置の情報は localStorage に入れられない形なので IndexedDB に置く。
 */
export interface FileHandle {
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: BufferSource): Promise<void>, close(): Promise<void>, abort(): Promise<void> }>
  queryPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission(o: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
}
type Picker = (o: Record<string, unknown>) => Promise<FileHandle[]>

const STORE = 'handles'
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('ichibanboshi', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE) }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise((resolve, reject) => {
      const r = f(db.transaction(STORE, mode).objectStore(STORE))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  } finally {
    db.close()
  }
}
export const loadHandle = (key: string) => run<FileHandle | undefined>('readonly', s => s.get(key)).catch(() => undefined)
export const saveHandle = (key: string, h: FileHandle) => run('readwrite', s => s.put(h, key)).catch(() => undefined)

export const canPickFile = () => typeof (window as unknown as { showOpenFilePicker?: Picker }).showOpenFilePicker === 'function'
/** ファイルを選ぶ。やめたら null。`id` ごとに前のフォルダから始まる */
export async function pickExcel(id: string): Promise<FileHandle | null> {
  try {
    const [h] = await (window as unknown as { showOpenFilePicker: Picker }).showOpenFilePicker({
      id, types: [{ description: 'Excel', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }],
    })
    return h ?? null
  } catch (e) {
    if ((e as Error).name === 'AbortError') return null
    throw e
  }
}
/**
 * 読み・書きの許可。ブラウザはボタンを押した直後にしか確認を出せないので、押したら最初に呼ぶ
 * (ファイルの選択・confirm・通信のあとに呼ぶと、確認を出せずに失敗する)。選んだ直後のファイルは、読む許可が付いている。
 */
export async function allowFile(h: FileHandle, mode: 'read' | 'readwrite'): Promise<boolean> {
  return await h.queryPermission({ mode }) === 'granted' || await h.requestPermission({ mode }) === 'granted'
}

export function download(data: Uint8Array<ArrayBuffer>, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data]))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
