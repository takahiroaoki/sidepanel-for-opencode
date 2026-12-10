import type { ConnectionState } from '#/types/opencode'
import { CopyButton } from '#components/CopyButton/CopyButton'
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
        title: 'Authentication error',
        hint: 'Check the Password in Settings. Enter the server password shown in the startup log of opencode serve.',
    },
    cors: {
        title: 'Origin (CORS) was rejected',
        hint: 'Restart the server with the extension origin allowed via --cors.',
    },
    network: {
        title: 'Cannot connect to the server',
        hint: 'Check that the server is running and the Server URL is correct. If it is not running, start it with the command below.',
    },
    starting: {
        title: 'Server is starting',
        hint: 'Wait a moment until the server is ready, then reconnect.',
    },
    unknown: {
        title: 'Connection error',
        hint: 'Check the Server URL and the running server.',
    },
}

export function ConnectionBanner({ connection, serverUrl, onRetry, onOpenSettings }: Props) {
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
                                Settings
                            </button>
                            <button type="button" className={styles.primary} onClick={onRetry}>
                                Reconnect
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
