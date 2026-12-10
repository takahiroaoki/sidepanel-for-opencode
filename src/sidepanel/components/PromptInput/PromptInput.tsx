import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ContextMode, NormalizedCommand } from '#/types/opencode'
import type { ContextPrefs } from '#hooks/useSettings/useSettings'
import { filterCommands, getSlashQuery, parseSlashCommand } from '#lib/slashCommand/slashCommand'
import styles from './PromptInput.module.css'

interface Props {
    busy: boolean
    sending: boolean
    disabled: boolean
    commands: NormalizedCommand[]
    contextPrefs: ContextPrefs
    onContextPrefsChange: (prefs: ContextPrefs) => void
    onSend: (text: string, mode: ContextMode) => Promise<boolean>
    onInterrupt: () => void
    contextError: string | null
    sendError: string | null
    onClearErrors: () => void
}

const MAX_SUGGESTIONS = 8

export function contextModeOf(prefs: ContextPrefs): ContextMode {
    if (!prefs.attachPage) return 'none'
    return prefs.selectionOnly ? 'selection' : 'full'
}

export function PromptInput({
    busy,
    sending,
    disabled,
    commands,
    contextPrefs,
    onContextPrefsChange,
    onSend,
    onInterrupt,
    contextError,
    sendError,
    onClearErrors,
}: Props) {
    const [text, setText] = useState('')
    const [activeIndex, setActiveIndex] = useState(0)
    const [popupDismissed, setPopupDismissed] = useState(false)
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const listId = useId()

    const locked = busy || sending
    const query = getSlashQuery(text)
    const suggestions = useMemo(
        () => (query === null ? [] : filterCommands(commands, query).slice(0, MAX_SUGGESTIONS)),
        [commands, query],
    )
    const popupOpen = !locked && !popupDismissed && suggestions.length > 0
    const command = parseSlashCommand(text, commands.length > 0 ? commands : undefined)

    // biome-ignore lint/correctness/useExhaustiveDependencies: reset the highlight whenever the query changes
    useEffect(() => setActiveIndex(0), [query])

    // Auto-grow the textarea.
    // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
    useEffect(() => {
        const el = textareaRef.current
        if (!el) return
        el.style.height = 'auto'
        el.style.height = `${Math.min(el.scrollHeight, 220)}px`
    }, [text])

    // Refocus when the run finishes.
    useEffect(() => {
        if (!locked) textareaRef.current?.focus()
    }, [locked])

    const submit = async () => {
        const value = text.trim()
        if (!value || locked || disabled) return
        const ok = await onSend(value, contextModeOf(contextPrefs))
        if (ok) {
            setText('')
            setPopupDismissed(false)
        }
    }

    const applySuggestion = (name: string) => {
        setText(`/${name} `)
        setPopupDismissed(true)
        textareaRef.current?.focus()
    }

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        // Never act while an IME is composing (e.g. Japanese conversion).
        if (e.nativeEvent.isComposing || e.keyCode === 229) return

        if (popupOpen) {
            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActiveIndex((i) => (i + 1) % suggestions.length)
                return
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length)
                return
            }
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
                e.preventDefault()
                applySuggestion(suggestions[activeIndex].name)
                return
            }
            if (e.key === 'Escape') {
                e.preventDefault()
                setPopupDismissed(true)
                return
            }
        }

        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void submit()
        }
    }

    const hint = command
        ? `Run /${command.name} as a command (page content is not attached)`
        : 'Enter to send · Shift+Enter for newline · / for commands'

    return (
        <div className={styles.wrap}>
            {(contextError || sendError) && (
                <div className={styles.error} role="alert">
                    <span>{contextError ?? sendError}</span>
                    <button
                        type="button"
                        className={styles.dismiss}
                        onClick={onClearErrors}
                        aria-label="Dismiss errors"
                    >
                        ✕
                    </button>
                </div>
            )}

            <div className={styles.options}>
                <label className={styles.switch}>
                    <input
                        type="checkbox"
                        role="switch"
                        aria-checked={contextPrefs.attachPage}
                        checked={contextPrefs.attachPage}
                        onChange={(e) => onContextPrefsChange({ ...contextPrefs, attachPage: e.target.checked })}
                    />
                    <span className={styles.track} aria-hidden="true" />
                    Attach page content
                </label>
                <label className={`${styles.check} ${contextPrefs.attachPage ? '' : styles.muted}`}>
                    <input
                        type="checkbox"
                        checked={contextPrefs.selectionOnly}
                        disabled={!contextPrefs.attachPage}
                        onChange={(e) => onContextPrefsChange({ ...contextPrefs, selectionOnly: e.target.checked })}
                    />
                    Selected text only
                </label>
            </div>

            <div className={`${styles.box} ${locked ? styles.locked : ''}`}>
                {popupOpen && (
                    // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: custom autocomplete popup; focus stays in the textarea
                    <ul className={styles.popup} role="listbox" id={listId} aria-label="Command suggestions">
                        {suggestions.map((c, i) => (
                            // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the textarea (mouse and keyboard selection)
                            <li
                                key={c.name}
                                // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: option of the custom autocomplete listbox
                                role="option"
                                aria-selected={i === activeIndex}
                                className={i === activeIndex ? styles.active : undefined}
                                onMouseDown={(e) => {
                                    e.preventDefault()
                                    applySuggestion(c.name)
                                }}
                                onMouseEnter={() => setActiveIndex(i)}
                            >
                                <span className={styles.cmdName}>/{c.name}</span>
                                {c.description && <span className={styles.cmdDesc}>{c.description}</span>}
                            </li>
                        ))}
                    </ul>
                )}
                {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-expanded/aria-controls describe the autocomplete popup */}
                <textarea
                    ref={textareaRef}
                    className={styles.textarea}
                    value={text}
                    onChange={(e) => {
                        setText(e.target.value)
                        setPopupDismissed(false)
                    }}
                    onKeyDown={onKeyDown}
                    readOnly={locked}
                    disabled={disabled}
                    rows={2}
                    placeholder={
                        disabled
                            ? 'Connect to a server first'
                            : locked
                              ? 'Waiting for the response…'
                              : 'Ask about this page…  (/ for commands)'
                    }
                    aria-label="Prompt"
                    aria-controls={popupOpen ? listId : undefined}
                    aria-expanded={popupOpen}
                    aria-autocomplete="list"
                />
                <div className={styles.footer}>
                    <span className={styles.hint}>{hint}</span>
                    {busy ? (
                        <button type="button" className={`${styles.button} ${styles.stop}`} onClick={onInterrupt}>
                            <span className={styles.stopIcon} aria-hidden="true" />
                            Stop
                        </button>
                    ) : (
                        <button
                            type="button"
                            className={styles.button}
                            onClick={() => void submit()}
                            disabled={disabled || sending || !text.trim()}
                        >
                            {sending ? 'Sending…' : 'Send'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    )
}
