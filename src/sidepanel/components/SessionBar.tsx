import type { NormalizedSession } from '../../types/opencode'
import styles from './SessionBar.module.css'

interface Props {
    sessions: NormalizedSession[]
    sessionId: string | null
    loading: boolean
    disabled: boolean
    onSelect: (id: string) => void
    onReload: () => void
    onCreate: () => void
}

export function shortId(id: string): string {
    return id.length > 12 ? `${id.slice(0, 4)}…${id.slice(-6)}` : id
}

export function formatUpdated(ms: number, now: Date = new Date()): string {
    const d = new Date(ms)
    const pad = (n: number) => String(n).padStart(2, '0')
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`
    if (d.toDateString() === now.toDateString()) return time
    const date = `${d.getMonth() + 1}/${d.getDate()}`
    return d.getFullYear() === now.getFullYear() ? `${date} ${time}` : `${d.getFullYear()}/${date} ${time}`
}

export function sessionLabel(s: NormalizedSession): string {
    return `${s.title?.trim() || shortId(s.id)} (${formatUpdated(s.updatedAt)})`
}

export function SessionBar({ sessions, sessionId, loading, disabled, onSelect, onReload, onCreate }: Props) {
    const current = sessions.find((s) => s.id === sessionId)
    return (
        <div className={styles.bar}>
            <select
                className={styles.select}
                value={sessionId ?? ''}
                onChange={(e) => e.target.value && onSelect(e.target.value)}
                disabled={disabled || sessions.length === 0}
                aria-label="Session"
                title={current ? `${current.title ?? current.id}\n${current.directory ?? ''}` : undefined}
            >
                {sessions.length === 0 && <option value="">{loading ? 'Loading…' : 'No sessions'}</option>}
                {sessionId && !current && sessions.length > 0 && (
                    <option value={sessionId}>{shortId(sessionId)}</option>
                )}
                {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                        {sessionLabel(s)}
                    </option>
                ))}
            </select>
            <button
                type="button"
                className={`${styles.icon} ${loading ? styles.spinning : ''}`}
                onClick={onReload}
                disabled={disabled}
                aria-label="Reload session list"
                title="Reload"
            >
                <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <path d="M21 3v6h-6" />
                </svg>
            </button>
            <button type="button" className={styles.create} onClick={onCreate} disabled={disabled} title="New session">
                + New
            </button>
        </div>
    )
}
