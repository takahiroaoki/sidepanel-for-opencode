import { useId, useState, type FormEvent } from 'react'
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
    <section className={styles.wrap} aria-label="権限の承認待ち">
      <div className={styles.title}>
        権限の承認待ち <span className={styles.count}>{permissions.length}</span>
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
            子セッション / 別セッション (…{request.sessionID.slice(-8)})
          </span>
        )}
        {busy && <span className={styles.sending}>送信中…</span>}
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
          「常に許可」で保存: <code>{saveText}</code>
        </p>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => onReply(request, 'once')}>
          1回許可
        </button>
        {canAlways && (
          <button
            type="button"
            className={styles.secondary}
            disabled={busy}
            title={`次のパターンを常に許可: ${saveText}`}
            onClick={() => onReply(request, 'always')}
          >
            常に許可
          </button>
        )}
        <button
          type="button"
          className={styles.danger}
          disabled={busy}
          aria-expanded={rejecting}
          onClick={() => setRejecting((v) => !v)}
        >
          拒否…
        </button>
      </div>

      {rejecting && (
        <form className={styles.reject} onSubmit={submitReject}>
          <label htmlFor={reasonId} className={styles.srOnly}>
            拒否の理由（任意）
          </label>
          <input
            id={reasonId}
            type="text"
            value={reason}
            disabled={busy}
            placeholder="理由（任意・AI に伝わります）"
            onChange={(e) => setReason(e.target.value)}
          />
          <button type="submit" className={styles.danger} disabled={busy}>
            拒否する
          </button>
        </form>
      )}
    </article>
  )
}
