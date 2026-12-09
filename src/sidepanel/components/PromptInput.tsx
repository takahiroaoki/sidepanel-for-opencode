import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { ContextMode, NormalizedCommand } from '../../types/opencode'
import type { ContextPrefs } from '../hooks/useSettings'
import { filterCommands, getSlashQuery, parseSlashCommand } from '../lib/slashCommand'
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

  useEffect(() => setActiveIndex(0), [query])

  // Auto-grow the textarea.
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
    ? `/${command.name} をコマンドとして実行（ページ内容は添付されません）`
    : 'Enter で送信 · Shift+Enter で改行 · / でコマンド'

  return (
    <div className={styles.wrap}>
      {(contextError || sendError) && (
        <div className={styles.error} role="alert">
          <span>{contextError ?? sendError}</span>
          <button type="button" className={styles.dismiss} onClick={onClearErrors} aria-label="エラーを閉じる">
            ✕
          </button>
        </div>
      )}

      <div className={styles.options}>
        <label className={styles.switch}>
          <input
            type="checkbox"
            role="switch"
            checked={contextPrefs.attachPage}
            onChange={(e) => onContextPrefsChange({ ...contextPrefs, attachPage: e.target.checked })}
          />
          <span className={styles.track} aria-hidden="true" />
          ページ内容を添付
        </label>
        <label className={`${styles.check} ${contextPrefs.attachPage ? '' : styles.muted}`}>
          <input
            type="checkbox"
            checked={contextPrefs.selectionOnly}
            disabled={!contextPrefs.attachPage}
            onChange={(e) => onContextPrefsChange({ ...contextPrefs, selectionOnly: e.target.checked })}
          />
          選択テキストのみ
        </label>
      </div>

      <div className={`${styles.box} ${locked ? styles.locked : ''}`}>
        {popupOpen && (
          <ul className={styles.popup} role="listbox" id={listId} aria-label="コマンド候補">
            {suggestions.map((c, i) => (
              <li
                key={c.name}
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
          placeholder={disabled ? 'サーバーに接続してください' : locked ? '応答を待っています…' : 'このページについて質問…  (/ でコマンド)'}
          aria-label="プロンプト"
          aria-controls={popupOpen ? listId : undefined}
          aria-expanded={popupOpen}
          aria-autocomplete="list"
        />
        <div className={styles.footer}>
          <span className={styles.hint}>{hint}</span>
          {busy ? (
            <button type="button" className={`${styles.button} ${styles.stop}`} onClick={onInterrupt}>
              <span className={styles.stopIcon} aria-hidden="true" />
              停止
            </button>
          ) : (
            <button
              type="button"
              className={styles.button}
              onClick={() => void submit()}
              disabled={disabled || sending || !text.trim()}
            >
              {sending ? '送信中…' : '送信'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
