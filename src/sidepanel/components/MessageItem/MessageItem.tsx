import { memo } from 'react'
import type { NormalizedMessage, NormalizedPart } from '#/types/opencode'
import { Markdown } from '#components/Markdown/Markdown'
import styles from './MessageItem.module.css'

type ToolPart = Extract<NormalizedPart, { type: 'tool' }>

function stringify(value: unknown): string {
    if (value === undefined) return ''
    if (typeof value === 'string') return value
    try {
        return JSON.stringify(value, null, 2)
    } catch {
        return String(value)
    }
}

function toolSummary(input: unknown): string {
    if (typeof input !== 'object' || input === null) return ''
    const rec = input as Record<string, unknown>
    for (const key of ['command', 'filePath', 'path', 'pattern', 'url', 'query', 'description']) {
        if (typeof rec[key] === 'string') return rec[key] as string
    }
    return ''
}

const MAX_TOOL_OUTPUT = 4000

const STATUS_CLASS: Record<ToolPart['status'], string> = {
    pending: styles.stPending,
    running: styles.stRunning,
    completed: styles.stCompleted,
    error: styles.stError,
}

function ToolCall({ part }: { part: ToolPart }) {
    const summary = toolSummary(part.input)
    const input = stringify(part.input)
    const output =
        part.output && part.output.length > MAX_TOOL_OUTPUT
            ? `${part.output.slice(0, MAX_TOOL_OUTPUT)}\n…`
            : part.output
    return (
        <details className={`${styles.collapsible} ${styles.tool}`}>
            <summary>
                <span
                    role="img"
                    className={`${styles.status} ${STATUS_CLASS[part.status]}`}
                    aria-label={part.status}
                    title={part.status}
                />
                <span className={styles.toolName}>{part.name}</span>
                {summary && <span className={styles.summaryText}>{summary}</span>}
            </summary>
            <div className={styles.body}>
                {input && (
                    <>
                        <div className={styles.sectionLabel}>input</div>
                        <pre className={styles.pre}>{input}</pre>
                    </>
                )}
                {output && (
                    <>
                        <div className={styles.sectionLabel}>output</div>
                        <pre className={styles.pre}>{output}</pre>
                    </>
                )}
                {part.error && <pre className={`${styles.pre} ${styles.errorText}`}>{part.error}</pre>}
            </div>
        </details>
    )
}

function Reasoning({ text, streaming }: { text: string; streaming: boolean }) {
    return (
        <details className={`${styles.collapsible} ${styles.reasoning}`}>
            <summary>
                <span className={styles.toolName}>Thinking{streaming ? '…' : ''}</span>
                <span className={styles.summaryText}>{text.replace(/\s+/g, ' ').slice(0, 80)}</span>
            </summary>
            <div className={`${styles.body} ${styles.reasoningBody}`}>{text}</div>
        </details>
    )
}

function Part({ part, streaming }: { part: NormalizedPart; streaming: boolean }) {
    switch (part.type) {
        case 'text':
            return part.text ? <Markdown source={part.text} /> : null
        case 'reasoning':
            return part.text.trim() ? <Reasoning text={part.text} streaming={streaming} /> : null
        case 'tool':
            return <ToolCall part={part} />
        case 'error':
            return <div className={styles.error}>{part.message}</div>
    }
}

const ROLE_LABEL = { user: 'You', assistant: 'Assistant', system: 'System' } as const

export const MessageItem = memo(function MessageItem({ message }: { message: NormalizedMessage }) {
    const streaming = !!message.streaming
    const hasVisibleText = message.parts.some((p) => (p.type === 'text' && p.text) || p.type !== 'text')
    return (
        <article className={`${styles.message} ${styles[message.role] ?? ''} ${message.pending ? styles.pending : ''}`}>
            <header className={styles.meta}>
                <span className={styles.role}>{ROLE_LABEL[message.role]}</span>
                {message.label && <span className={styles.label}>{message.label}</span>}
                {message.pending && <span className={styles.label}>sending…</span>}
                {streaming && <span className={styles.typing} role="img" aria-label="Generating" />}
            </header>
            <div className={styles.content}>
                {message.parts.map((part, i) => (
                    <Part key={i} part={part} streaming={streaming} />
                ))}
                {!hasVisibleText && streaming && <span className={styles.placeholder}>…</span>}
            </div>
        </article>
    )
})
