import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { ConnectionSettings } from '../../types/opencode'
import { DEFAULT_SETTINGS } from '../hooks/useSettings'
import styles from './SettingsModal.module.css'

interface Props {
  open: boolean
  settings: ConnectionSettings
  onSave: (settings: ConnectionSettings) => Promise<void> | void
  onClose: () => void
}

export function SettingsModal({ open, settings, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(settings)
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const ids = { url: useId(), pass: useId(), max: useId() }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setDraft(settings)
      setError(null)
      setShowPassword(false)
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open, settings])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const url = new URL(draft.serverUrl.trim())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error()
    } catch {
      setError('Server URL は http(s)://host:port の形式で入力してください。')
      return
    }
    await onSave(draft)
    onClose()
  }

  return (
    <dialog ref={dialogRef} className={styles.dialog} onClose={onClose} onCancel={onClose} aria-labelledby={`${ids.url}-title`}>
      <form className={styles.form} onSubmit={submit}>
        <header className={styles.header}>
          <h2 id={`${ids.url}-title`}>接続設定</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="閉じる">
            ✕
          </button>
        </header>

        <div className={styles.field}>
          <label htmlFor={ids.url}>Server URL</label>
          <input
            id={ids.url}
            type="url"
            value={draft.serverUrl}
            placeholder={DEFAULT_SETTINGS.serverUrl}
            onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
            required
            spellCheck={false}
            autoComplete="off"
          />
        </div>

        <div className={styles.field}>
          <label htmlFor={ids.pass}>Password</label>
          <div className={styles.inline}>
            <input
              id={ids.pass}
              type={showPassword ? 'text' : 'password'}
              value={draft.password}
              onChange={(e) => setDraft({ ...draft, password: e.target.value })}
              spellCheck={false}
              autoComplete="current-password"
            />
            <button type="button" className={styles.ghost} onClick={() => setShowPassword((v) => !v)}>
              {showPassword ? '隠す' : '表示'}
            </button>
          </div>
          <p className={styles.note}>
            opencode serve の起動ログに表示される <code>server password</code> を入力してください（ユーザー名は <code>opencode</code> 固定）。
            パスワードはこのブラウザの chrome.storage.local に保存されます。
          </p>
        </div>

        <div className={styles.field}>
          <label htmlFor={ids.max}>コンテキスト最大文字数</label>
          <input
            id={ids.max}
            type="number"
            min={1000}
            max={500000}
            step={1000}
            value={draft.maxContextLength}
            onChange={(e) => setDraft({ ...draft, maxContextLength: Number(e.target.value) })}
          />
          <p className={styles.note}>ページ本文・選択テキストはこの文字数で切り詰めます（既定 30,000）。</p>
        </div>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <footer className={styles.footer}>
          <button type="button" className={styles.ghost} onClick={() => setDraft({ ...DEFAULT_SETTINGS, password: draft.password })}>
            既定値に戻す
          </button>
          <button type="submit" className={styles.primary}>
            保存して再接続
          </button>
        </footer>
      </form>
    </dialog>
  )
}
