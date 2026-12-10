import type { NormalizedEvent } from '#/types/opencode'
import type { FetchLike } from '#lib/apiClient/apiClient'
import { isPermissionDecision, parsePermissionRequest } from '#lib/permission/permission'

// ---------------------------------------------------------------------------
// Line-based SSE parser (pure, chunk-boundary safe)
// ---------------------------------------------------------------------------

export interface SSEMessage {
    /** Event type (`event:` field of this frame); `'message'` when absent, per the HTML spec. */
    event: string
    /**
     * The stream's *last event ID* at dispatch time (HTML spec semantics):
     * it persists across frames until a new `id:` line changes it, and an
     * empty `id:` line resets it to `''`. It is NOT reset per frame.
     */
    lastEventId: string
    /** JSON-parsed `data:` payload. */
    data: unknown
}

/**
 * Incremental SSE parser following the HTML Living Standard
 * ("Interpreting an event stream"), with JSON payloads.
 *
 * - Lines end with LF, CRLF or CR, also when split across chunks.
 * - Lines starting with `:` are comments (`: heartbeat`) and are ignored.
 * - `data:` lines are buffered and joined with `\n`; a blank line dispatches.
 * - A blank line with no buffered data dispatches nothing; it only clears the
 *   pending `event:` type (the last event ID is kept).
 * - `event:` applies to the current frame only and is reset after each blank line.
 * - `id:` sets the stream's last event ID (persistent); values containing NUL are ignored.
 * - `retry:` and unknown fields are ignored.
 * - Invalid JSON is reported via `onInvalid` and skipped (never throws).
 * - At end of stream, an incomplete frame (no terminating blank line) is discarded.
 */
export class SSEParser {
    private buffer = ''
    private dataLines: string[] = []
    private eventType = ''
    private lastId = ''
    private readonly onInvalid?: (raw: string, error: unknown) => void

    constructor(options: { onInvalid?: (raw: string, error: unknown) => void } = {}) {
        this.onInvalid = options.onInvalid
    }

    /** Last event ID seen on this stream (usable as a `Last-Event-ID` header on reconnect). */
    get lastEventId(): string {
        return this.lastId
    }

    /** Feeds a decoded text chunk and returns completed messages. */
    feed(chunk: string): SSEMessage[] {
        this.buffer += chunk
        const out: SSEMessage[] = []
        const lineBreak = /\r\n|\n|\r/g
        let start = 0
        for (;;) {
            const match = lineBreak.exec(this.buffer)
            if (match === null) break
            // A trailing lone "\r" may be the first half of "\r\n": wait for more data.
            if (match[0] === '\r' && match.index === this.buffer.length - 1) break
            const line = this.buffer.slice(start, match.index)
            start = match.index + match[0].length
            const message = this.processLine(line)
            if (message) out.push(message)
        }
        this.buffer = this.buffer.slice(start)
        return out
    }

    /**
     * End of stream: processes a buffered final line ending in a lone CR, then
     * discards any incomplete frame (per spec). Returns completed messages.
     */
    flush(): SSEMessage[] {
        const out: SSEMessage[] = []
        if (this.buffer.endsWith('\r')) {
            const message = this.processLine(this.buffer.slice(0, -1))
            if (message) out.push(message)
        }
        this.buffer = ''
        this.dataLines = []
        this.eventType = ''
        return out
    }

    private processLine(line: string): SSEMessage | null {
        if (line === '') return this.dispatch()
        if (line.startsWith(':')) return null // comment / heartbeat
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let value = colon === -1 ? '' : line.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)
        switch (field) {
            case 'data':
                this.dataLines.push(value)
                break
            case 'event':
                this.eventType = value
                break
            case 'id':
                if (!value.includes('\0')) this.lastId = value
                break
            default:
                break // retry / unknown fields
        }
        return null
    }

    private dispatch(): SSEMessage | null {
        const event = this.eventType || 'message'
        this.eventType = ''
        if (this.dataLines.length === 0) return null
        const raw = this.dataLines.join('\n')
        this.dataLines = []
        try {
            return { event, lastEventId: this.lastId, data: JSON.parse(raw) as unknown }
        } catch (error) {
            this.onInvalid?.(raw, error)
            return null
        }
    }
}

// ---------------------------------------------------------------------------
// Event normalization (pure)
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined)

const V2_MESSAGE_UPDATE_TYPES = new Set([
    'session.step.ended',
    'session.step.failed',
    'session.tool.called',
    'session.tool.success',
    'session.tool.failed',
    'session.reasoning.ended',
    'session.inbox.delivered',
    'session.synthetic',
    'session.skill.activated',
    'session.shell.ended',
    'session.compaction.ended',
    'session.retry.scheduled',
])

const V2_SESSION_LIST_TYPES = new Set([
    'session.created',
    'session.renamed',
    'session.deleted',
    'session.archived',
    'session.unarchived',
])

/** Converts a V2 `/api/event` payload (`{ id, type, data }`) to a NormalizedEvent. */
export function normalizeV2Event(raw: unknown): NormalizedEvent | null {
    if (!isRecord(raw) || typeof raw.type !== 'string') return null
    const type = raw.type
    const data = isRecord(raw.data) ? raw.data : {}
    if (type === 'server.connected') return { kind: 'connected' }

    if (type === 'permission.asked') {
        const request = parsePermissionRequest(data)
        return request ? { kind: 'permission-asked', request } : null
    }
    if (type === 'permission.replied') {
        const requestID = str(data.requestID) ?? str(data.id)
        if (!requestID) return null
        const reply = isPermissionDecision(data.reply) ? data.reply : undefined
        return {
            kind: 'permission-replied',
            sessionID: str(data.sessionID) ?? '',
            requestID,
            ...(reply ? { reply } : {}),
        }
    }

    const sessionID = str(data.sessionID)
    if (!sessionID) return null

    switch (type) {
        case 'session.execution.started':
            return { kind: 'busy', sessionID }
        case 'session.execution.succeeded':
            return { kind: 'idle', sessionID, outcome: 'succeeded' }
        case 'session.execution.failed': {
            const error = isRecord(data.error) ? str(data.error.message) : undefined
            return { kind: 'idle', sessionID, outcome: 'failed', error }
        }
        case 'session.execution.interrupted':
            return { kind: 'idle', sessionID, outcome: 'interrupted' }
        case 'session.idle':
            return { kind: 'idle', sessionID }
        case 'session.text.delta': {
            const messageID = str(data.assistantMessageID)
            const delta = str(data.delta)
            if (!messageID || delta === undefined) return null
            return { kind: 'text-delta', sessionID, messageID, ordinal: num(data.ordinal) ?? 0, delta }
        }
        case 'session.text.ended': {
            const messageID = str(data.assistantMessageID)
            const text = str(data.text)
            if (!messageID || text === undefined) return null
            return { kind: 'text-ended', sessionID, messageID, ordinal: num(data.ordinal) ?? 0, text }
        }
    }
    if (V2_SESSION_LIST_TYPES.has(type)) return { kind: 'sessions-changed', sessionID }
    if (V2_MESSAGE_UPDATE_TYPES.has(type) || type.startsWith('session.tool.')) {
        // session.tool.input.* / progress are high-frequency; ignore them.
        if (type.startsWith('session.tool.input.') || type === 'session.tool.progress') return null
        return { kind: 'message-updated', sessionID }
    }
    return null
}

// ---------------------------------------------------------------------------
// fetch + ReadableStream subscription (no EventSource: needs Authorization)
// ---------------------------------------------------------------------------

export class SSEHttpError extends Error {
    readonly status: number
    constructor(status: number) {
        super(`SSE request failed: HTTP ${status}`)
        this.name = 'SSEHttpError'
        this.status = status
    }
}

export interface SubscribeOptions {
    headers: Record<string, string>
    signal: AbortSignal
    onOpen?: () => void
    onMessage: (message: SSEMessage) => void
    fetchImpl?: FetchLike
}

/**
 * Subscribes to an SSE endpoint. Resolves when the server closes the stream
 * (or the signal aborts); rejects on HTTP / network errors.
 */
export async function subscribeSSE(url: string, options: SubscribeOptions): Promise<void> {
    const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
    const res = await fetchImpl(url, {
        headers: { ...options.headers, Accept: 'text/event-stream', 'Cache-Control': 'no-cache' },
        signal: options.signal,
    })
    if (!res.ok || !res.body) throw new SSEHttpError(res.status)
    options.onOpen?.()

    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    const parser = new SSEParser({
        onInvalid: (raw) => console.warn('[sidepanel-for-opencode] invalid SSE JSON skipped', raw.slice(0, 200)),
    })
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            for (const message of parser.feed(decoder.decode(value, { stream: true }))) options.onMessage(message)
        }
        for (const message of parser.feed(decoder.decode())) options.onMessage(message)
        for (const message of parser.flush()) options.onMessage(message)
    } finally {
        reader.releaseLock()
    }
}
