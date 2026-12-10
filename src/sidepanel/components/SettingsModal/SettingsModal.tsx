import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import type { ConnectionSettings } from '#/types/opencode'
import { DEFAULT_SETTINGS } from '#hooks/useSettings/useSettings'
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
            setError('Server URL must be in the form http(s)://host:port.')
            return
        }
        await onSave(draft)
        onClose()
    }

    return (
        <dialog
            ref={dialogRef}
            className={styles.dialog}
            onClose={onClose}
            onCancel={onClose}
            aria-labelledby={`${ids.url}-title`}
        >
            <form className={styles.form} onSubmit={submit}>
                <header className={styles.header}>
                    <h2 id={`${ids.url}-title`}>Connection settings</h2>
                    <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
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
                            {showPassword ? 'Hide' : 'Show'}
                        </button>
                    </div>
                    <p className={styles.note}>
                        Enter the <code>server password</code> shown in the startup log of opencode serve (the username
                        is always <code>opencode</code>). The password is stored in this browser's chrome.storage.local.
                    </p>
                </div>

                <div className={styles.field}>
                    <label htmlFor={ids.max}>Max context characters</label>
                    <input
                        id={ids.max}
                        type="number"
                        min={1000}
                        max={500000}
                        step={1000}
                        value={draft.maxContextLength}
                        onChange={(e) => setDraft({ ...draft, maxContextLength: Number(e.target.value) })}
                    />
                    <p className={styles.note}>
                        Page body and selected text are truncated at this length (default 30,000).
                    </p>
                </div>

                {error && (
                    <p className={styles.error} role="alert">
                        {error}
                    </p>
                )}

                <footer className={styles.footer}>
                    <button
                        type="button"
                        className={styles.ghost}
                        onClick={() => setDraft({ ...DEFAULT_SETTINGS, password: draft.password })}
                    >
                        Reset to defaults
                    </button>
                    <button type="submit" className={styles.primary}>
                        Save and reconnect
                    </button>
                </footer>
            </form>
        </dialog>
    )
}
