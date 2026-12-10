import { type FormEvent, useId, useState } from 'react'
import type { PermissionDecision, V2PermissionRequest } from '../../types/opencode'
import styles from './PermissionList.module.css'

interface Props {
    permissions: V2PermissionRequest[]
    replying: Record<string, boolean>
    errors: Record<string, string>
    currentSessionId: string | null
    onReply: (request: V2PermissionRequest, decision: PermissionDecision, message?: string) => void
}

export function PermissionList({ permissions, replying, errors, currentSessionId, onReply }: Props) {
    if (permissions.length === 0) return null
    return (
        <section className={styles.wrap} aria-label="Pending permission requests">
            <div className={styles.title}>
                Pending permission requests <span className={styles.count}>{permissions.length}</span>
            </div>
            <ul className={styles.list}>
                {permissions.map((request) => (
                    <li key={request.id}>
                        <PermissionCard
                            request={request}
                            busy={!!replying[request.id]}
                            error={errors[request.id]}
                            currentSessionId={currentSessionId}
                            onReply={onReply}
                        />
                    </li>
                ))}
            </ul>
        </section>
    )
}

interface CardProps {
    request: V2PermissionRequest
    busy: boolean
    error?: string
    currentSessionId: string | null
    onReply: Props['onReply']
}

function PermissionCard({ request, busy, error, currentSessionId, onReply }: CardProps) {
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState('')
    const reasonId = useId()
    const otherSession = request.sessionID !== currentSessionId
    const save = request.save ?? []
    const canAlways = save.length > 0
    const saveText = save.join(', ')

    const submitReject = (event: FormEvent) => {
        event.preventDefault()
        onReply(request, 'reject', reason)
    }

    return (
        <article className={styles.card} aria-busy={busy}>
            <header className={styles.head}>
                <strong className={styles.action}>{request.action}</strong>
                {otherSession && (
                    <span className={styles.origin} title={`sessionID: ${request.sessionID}`}>
                        Child session / other session (…{request.sessionID.slice(-8)})
                    </span>
                )}
                {busy && <span className={styles.sending}>Sending…</span>}
            </header>

            {request.message && <p className={styles.message}>{request.message}</p>}

            {request.resources.length > 0 && (
                <ul className={styles.resources}>
                    {request.resources.map((resource, index) => (
                        <li key={index}>
                            <code>{resource}</code>
                        </li>
                    ))}
                </ul>
            )}

            {canAlways && (
                <p className={styles.note}>
                    “Always allow” will save: <code>{saveText}</code>
                </p>
            )}

            {error && (
                <p className={styles.error} role="alert">
                    {error}
                </p>
            )}

            <div className={styles.actions}>
                <button
                    type="button"
                    className={styles.primary}
                    disabled={busy}
                    onClick={() => onReply(request, 'once')}
                >
                    Allow once
                </button>
                {canAlways && (
                    <button
                        type="button"
                        className={styles.secondary}
                        disabled={busy}
                        title={`Always allow this pattern: ${saveText}`}
                        onClick={() => onReply(request, 'always')}
                    >
                        Always allow
                    </button>
                )}
                <button
                    type="button"
                    className={styles.danger}
                    disabled={busy}
                    aria-expanded={rejecting}
                    onClick={() => setRejecting((v) => !v)}
                >
                    Reject…
                </button>
            </div>

            {rejecting && (
                <form className={styles.reject} onSubmit={submitReject}>
                    <label htmlFor={reasonId} className={styles.srOnly}>
                        Reason for rejecting (optional)
                    </label>
                    <input
                        id={reasonId}
                        type="text"
                        value={reason}
                        disabled={busy}
                        placeholder="Reason (optional; shared with the AI)"
                        onChange={(e) => setReason(e.target.value)}
                    />
                    <button type="submit" className={styles.danger} disabled={busy}>
                        Reject
                    </button>
                </form>
            )}
        </article>
    )
}
