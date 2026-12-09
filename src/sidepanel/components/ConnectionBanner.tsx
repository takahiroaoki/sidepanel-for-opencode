import type { ConnectionState } from '../../types/opencode'
import { CopyButton } from './CopyButton'
import styles from './ConnectionBanner.module.css'

interface Props {
  connection: ConnectionState
  serverUrl: string
  onRetry: () => void
  onOpenSettings: () => void
}

export function extensionOrigin(): string {
  const id = typeof chrome !== 'undefined' && chrome.runtime?.id ? chrome.runtime.id : '<EXTENSION_ID>'
  return `chrome-extension://${id}`
}

export function buildServeCommand(serverUrl: string): string {
  let port = '4096'
  try {
    const url = new URL(serverUrl)
    port = url.port || (url.protocol === 'https:' ? '443' : '80')
  } catch {
    /* keep default */
  }
  return `opencode serve --port ${port} --cors ${extensionOrigin()}`
}

const GUIDANCE: Record<NonNullable<ConnectionState['errorKind']>, { title: string; hint: string }> = {
  auth: {
    title: '認証エラー',
    hint: '設定の Password を確認してください。opencode serve の起動ログに表示される server password を入力します。',
  },
  cors: {
    title: 'Origin（CORS）が拒否されました',
    hint: '拡張機能の Origin を --cors で許可してサーバーを起動し直してください。',
  },
  network: {
    title: 'サーバーに接続できません',
    hint: 'サーバーが起動しているか、Server URL が正しいかを確認してください。起動していない場合は下記コマンドで起動します。',
  },
  starting: {
    title: 'サーバー起動中',
    hint: 'サーバーの準備が整うまで少し待ってから再接続してください。',
  },
  unknown: {
    title: '接続エラー',
    hint: 'Server URL と起動中のサーバーを確認してください。',
  },
}

export function ConnectionBanner({
  connection,
  serverUrl,
  onRetry,
  onOpenSettings,
}: Props) {
  const showConnection = connection.status === 'error'
  if (!showConnection) return null
  const command = buildServeCommand(serverUrl)
  const guidance = GUIDANCE[connection.errorKind ?? 'unknown']

  return (
    <div className={styles.stack}>
      {showConnection && (
        <section className={`${styles.banner} ${styles.error}`} role="alert">
          <div className={styles.head}>
            <strong>{guidance.title}</strong>
            <div className={styles.headActions}>
              <button type="button" className={styles.link} onClick={onOpenSettings}>
                設定
              </button>
              <button type="button" className={styles.primary} onClick={onRetry}>
                再接続
              </button>
            </div>
          </div>
          {connection.errorMessage && <p className={styles.detail}>{connection.errorMessage}</p>}
          <p className={styles.hint}>{guidance.hint}</p>
          <div className={styles.command}>
            <code>{command}</code>
            <CopyButton text={command} />
          </div>
        </section>
      )}
    </div>
  )
}
