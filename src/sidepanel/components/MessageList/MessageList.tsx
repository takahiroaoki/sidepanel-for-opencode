import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { NormalizedMessage } from '#/types/opencode'
import { MessageItem } from '#components/MessageItem/MessageItem'
import styles from './MessageList.module.css'

interface Props {
    messages: NormalizedMessage[]
    loading: boolean
    busy: boolean
    sessionId: string | null
    emptyHint: string
}

const STICK_THRESHOLD_PX = 80

export function MessageList({ messages, loading, busy, sessionId, emptyHint }: Props) {
    const ref = useRef<HTMLDivElement>(null)
    const stickToBottom = useRef(true)
    const [showJump, setShowJump] = useState(false)

    const onScroll = () => {
        const el = ref.current
        if (!el) return
        const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD_PX
        stickToBottom.current = atBottom
        setShowJump(!atBottom)
    }

    const scrollToBottom = (smooth = false) => {
        const el = ref.current
        if (!el) return
        el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    }

    // Always jump to bottom when switching sessions.
    // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId is the intentional trigger
    useEffect(() => {
        stickToBottom.current = true
        setShowJump(false)
    }, [sessionId])

    // Follow new content only while the user is at (or near) the bottom.
    // biome-ignore lint/correctness/useExhaustiveDependencies: messages/busy are the intentional triggers
    useLayoutEffect(() => {
        if (stickToBottom.current) scrollToBottom()
    }, [messages, busy])

    const lastIsAssistantStreaming = messages.at(-1)?.role === 'assistant' && messages.at(-1)?.streaming

    return (
        <div className={styles.wrap}>
            <div ref={ref} className={styles.list} onScroll={onScroll} role="log" aria-live="polite" aria-busy={busy}>
                {messages.length === 0 ? (
                    <div className={styles.empty}>{loading ? 'Loading…' : emptyHint}</div>
                ) : (
                    messages.map((m) => <MessageItem key={m.id} message={m} />)
                )}
                {busy && !lastIsAssistantStreaming && (
                    <div className={styles.working}>
                        <span className={styles.spinner} aria-hidden="true" />
                        Generating response…
                    </div>
                )}
            </div>
            {showJump && (
                <button
                    type="button"
                    className={styles.jump}
                    onClick={() => scrollToBottom(true)}
                    aria-label="Jump to latest"
                >
                    ↓
                </button>
            )}
        </div>
    )
}
