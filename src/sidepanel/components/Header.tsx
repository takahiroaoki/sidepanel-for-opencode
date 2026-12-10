import type { SSEStatus } from '@/sidepanel/hooks/useSSE'
import type { ConnectionState } from '@/types/opencode'
import styles from './Header.module.css'

interface Props {
    connection: ConnectionState
    sseStatus: SSEStatus
    onOpenSettings: () => void
    onReconnect: () => void
}

function badge(
    connection: ConnectionState,
    sseStatus: SSEStatus,
): { label: string; tone: 'ok' | 'warn' | 'error' | 'idle'; title: string } {
    switch (connection.status) {
        case 'connected': {
            const version = connection.serverVersion ? ` (OpenCode v${connection.serverVersion})` : ''
            if (sseStatus === 'retrying')
                return { label: 'Reconnecting', tone: 'warn', title: `Reconnecting event stream${version}` }
            return { label: 'Connected', tone: 'ok', title: `Connected${version}` }
        }
        case 'connecting':
            return { label: 'Connecting', tone: 'warn', title: 'Connecting…' }
        case 'error':
            return { label: 'Error', tone: 'error', title: connection.errorMessage ?? 'Error' }
        default:
            return { label: 'Idle', tone: 'idle', title: 'Not connected' }
    }
}

export function Header({ connection, sseStatus, onOpenSettings, onReconnect }: Props) {
    const b = badge(connection, sseStatus)
    return (
        <header className={styles.header}>
            <div className={styles.brand}>
                <span className={styles.logo} aria-hidden="true">
                    {'>_'}
                </span>
                <span className={styles.title}>OpenCode</span>
            </div>
            <div className={styles.actions}>
                <button
                    type="button"
                    className={`${styles.badge} ${styles[b.tone]}`}
                    title={`${b.title}\nClick to reconnect`}
                    onClick={onReconnect}
                >
                    <span className={styles.dot} aria-hidden="true" />
                    {b.label}
                    {connection.status === 'connected' && connection.serverVersion && (
                        <span className={styles.version}>v{connection.serverVersion}</span>
                    )}
                </button>
                <button
                    type="button"
                    className={styles.iconButton}
                    onClick={onOpenSettings}
                    aria-label="Settings"
                    title="Settings"
                >
                    <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                    >
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                </button>
            </div>
        </header>
    )
}
