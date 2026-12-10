import type {
    ConnectionErrorKind,
    ConnectionSettings,
    ConnectionState,
    NormalizedCommand,
    NormalizedMessage,
    NormalizedPart,
    NormalizedSession,
    ServerInfo,
    V2ActiveSessionsResponse,
    V2CommandBody,
    V2CommandsResponse,
    V2MessagesResponse,
    V2PermissionReplyBody,
    V2PermissionRequest,
    V2PermissionRequestsResponse,
    V2PromptBody,
    V2PromptResponse,
    V2SessionCreateResponse,
    V2SessionInfo,
    V2SessionMessage,
    V2SessionsResponse,
    V2ToolContent,
} from '#/types/opencode'
import { parsePermissionRequest } from '#lib/permission/permission'
import { normalizeCommandName } from '#lib/slashCommand/slashCommand'

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

/** Calls the global fetch unbound-safe (avoids "Illegal invocation" when stored on objects). */
const defaultFetch: FetchLike = (input, init) => globalThis.fetch(input, init)

const DETECT_TIMEOUT_MS = 8000
const MESSAGE_PAGE_LIMIT = 200

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ApiError extends Error {
    readonly status: number
    readonly tag?: string

    constructor(message: string, status: number, tag?: string) {
        super(message)
        this.name = 'ApiError'
        this.status = status
        this.tag = tag
    }
}

// ---------------------------------------------------------------------------
// Auth / URL helpers
// ---------------------------------------------------------------------------

/** UTF-8 safe Base64 (btoa alone fails on non-Latin1 characters). */
export function base64EncodeUtf8(input: string): string {
    const bytes = new TextEncoder().encode(input)
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary)
}

/** Fixed Basic auth username used by `opencode serve` (V2). */
export const BASIC_AUTH_USERNAME = 'opencode'

/** Returns `Basic base64("opencode:<password>")`, or `undefined` when no password is configured. */
export function buildAuthHeader(password: string): string | undefined {
    if (!password) return undefined
    return `Basic ${base64EncodeUtf8(`${BASIC_AUTH_USERNAME}:${password}`)}`
}

export function buildHeaders(
    settings: Pick<ConnectionSettings, 'password'>,
    extra: Record<string, string> = {},
): Record<string, string> {
    const headers: Record<string, string> = { ...extra }
    const auth = buildAuthHeader(settings.password)
    if (auth) headers.Authorization = auth
    return headers
}

export function normalizeBaseUrl(serverUrl: string): string {
    return serverUrl.trim().replace(/\/+$/, '')
}

async function readJson(res: Response): Promise<unknown> {
    try {
        const text = await res.text()
        return text ? (JSON.parse(text) as unknown) : undefined
    } catch {
        return undefined
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isServerInfo(value: unknown): value is ServerInfo {
    return isRecord(value) && typeof value.version === 'string' && Array.isArray(value.urls)
}

function errorMessageFromBody(body: unknown): { message?: string; tag?: string } {
    // V2 error body: { _tag, message }
    if (!isRecord(body)) return {}
    return {
        tag: typeof body._tag === 'string' ? body._tag : undefined,
        message: typeof body.message === 'string' ? body.message : undefined,
    }
}

function timeoutSignal(ms: number): AbortSignal | undefined {
    return typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined
}

function errorState(kind: ConnectionErrorKind, message: string): ConnectionState {
    return { status: 'error', errorKind: kind, errorMessage: message }
}

// ---------------------------------------------------------------------------
// Connection check
// ---------------------------------------------------------------------------

const NOT_V2_MESSAGE =
    'OpenCode V2 server (opencode serve) not found. Check that the Server URL / port points to opencode serve (V1 servers are not supported).'

/**
 * Verifies the server is an OpenCode V2 server via `GET /api/info`.
 * 404 / non-JSON (e.g. HTML) responses are reported as "V2 server not found".
 */
export async function connectAndDetect(
    settings: ConnectionSettings,
    fetchImpl: FetchLike = defaultFetch,
): Promise<ConnectionState> {
    const base = normalizeBaseUrl(settings.serverUrl)
    if (!/^https?:\/\//i.test(base)) {
        return errorState('unknown', `Invalid Server URL: "${settings.serverUrl}"`)
    }
    const headers = buildHeaders(settings, { Accept: 'application/json' })

    let res: Response
    try {
        res = await fetchImpl(`${base}/api/info`, { headers, signal: timeoutSignal(DETECT_TIMEOUT_MS) })
    } catch (error) {
        return networkErrorState(error)
    }

    const contentType = res.headers.get('content-type') ?? ''
    const isHtml = contentType.includes('text/html')

    if (res.status === 401) {
        return errorState(
            'auth',
            settings.password
                ? 'Authentication failed (401). Check the Password.'
                : 'Authentication required (401). Set the server password shown in the startup log of opencode serve.',
        )
    }
    if (res.status === 403) {
        const { tag, message } = errorMessageFromBody(await readJson(res))
        const detail = tag === 'ForbiddenError' && message ? ` (${message})` : ''
        return errorState('cors', `Origin was rejected (403)${detail}. Allow the extension origin with --cors.`)
    }
    if (res.status === 503) {
        return errorState('starting', 'Server is starting (503). Wait a moment, then reconnect.')
    }

    if (res.status === 404 || isHtml) {
        return errorState('unknown', `${NOT_V2_MESSAGE} (HTTP ${res.status}${isHtml ? ', HTML response' : ''})`)
    }
    if (res.ok) {
        const body = await readJson(res)
        if (isServerInfo(body)) return { status: 'connected', serverVersion: body.version }
        return errorState('unknown', `${NOT_V2_MESSAGE} (unexpected response format from /api/info)`)
    }

    const { message } = errorMessageFromBody(await readJson(res))
    return errorState('unknown', `Unexpected response (HTTP ${res.status})${message ? `: ${message}` : ''}`)
}

function networkErrorState(error: unknown): ConnectionState {
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        return errorState('network', 'The server did not respond (timeout).')
    }
    const detail = error instanceof Error ? error.message : String(error)
    return errorState(
        'network',
        `Cannot connect to the server (${detail}). The server may not be running, the URL may be wrong, or CORS may have rejected the request.`,
    )
}

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

export function normalizeV2Session(s: V2SessionInfo): NormalizedSession {
    return {
        id: s.id,
        title: s.title,
        directory: s.location?.directory,
        createdAt: s.time.created,
        updatedAt: s.time.updated,
    }
}

function sortSessions(sessions: NormalizedSession[]): NormalizedSession[] {
    return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)
}

function toolContentText(content: V2ToolContent[] | undefined): string | undefined {
    if (!content) return undefined
    const text = content
        .map((c) => (c.type === 'text' && typeof c.text === 'string' ? c.text : `[${c.type}]`))
        .join('\n')
    return text || undefined
}

export function normalizeV2Message(m: V2SessionMessage): NormalizedMessage | null {
    const base = { id: m.id, createdAt: m.time.created }
    switch (m.type) {
        case 'user':
            return { ...base, role: 'user', parts: [{ type: 'text', text: m.text }] }
        case 'synthetic':
            return {
                ...base,
                role: 'user',
                label: m.description ?? 'synthetic',
                parts: [{ type: 'text', text: m.text }],
            }
        case 'assistant': {
            const parts: NormalizedPart[] = m.content.map((c): NormalizedPart => {
                if (c.type === 'text') return { type: 'text', text: c.text }
                if (c.type === 'reasoning') return { type: 'reasoning', text: c.text }
                const state = c.state
                const status = state.status === 'streaming' ? 'pending' : state.status
                return {
                    type: 'tool',
                    id: c.id,
                    name: c.name,
                    status,
                    input: 'input' in state ? state.input : undefined,
                    output:
                        'content' in state ? toolContentText(state.content as V2ToolContent[] | undefined) : undefined,
                    error: state.status === 'error' ? state.error.message : undefined,
                }
            })
            if (m.error) parts.push({ type: 'error', message: m.error.message })
            return { ...base, role: 'assistant', label: m.agent, parts, streaming: m.time.completed === undefined }
        }
        case 'system':
            return {
                ...base,
                role: 'system',
                label: m.description ?? 'system',
                parts: [{ type: 'text', text: m.text }],
            }
        case 'skill':
            return {
                ...base,
                role: 'system',
                label: 'skill',
                parts: [{ type: 'text', text: `Skill loaded: ${m.name}` }],
            }
        case 'shell': {
            const out = m.output?.output ? `\n${m.output.output}` : ''
            return {
                ...base,
                role: 'system',
                label: `shell (${m.status})`,
                parts: [{ type: 'text', text: `\`\`\`sh\n$ ${m.command}${out}\n\`\`\`` }],
            }
        }
        case 'compaction':
            return {
                ...base,
                role: 'system',
                label: 'compaction',
                parts: [{ type: 'text', text: 'Context compacted' }],
            }
        case 'idle':
            if (m.outcome === 'failed') {
                return {
                    ...base,
                    role: 'system',
                    label: 'failed',
                    parts: [{ type: 'error', message: m.error?.message ?? 'Execution failed' }],
                }
            }
            if (m.outcome === 'interrupted') {
                return { ...base, role: 'system', label: 'interrupted', parts: [{ type: 'text', text: 'Interrupted' }] }
            }
            return null
        case 'agent-switched':
            return { ...base, role: 'system', label: 'agent', parts: [{ type: 'text', text: `Agent → ${m.agent}` }] }
        case 'model-switched': {
            const model = m.model ? `${m.model.providerID}/${m.model.id}` : 'model'
            return { ...base, role: 'system', label: 'model', parts: [{ type: 'text', text: `Model → ${model}` }] }
        }
        case 'location-switched':
            return null
        default:
            return null
    }
}

function sortMessages(messages: NormalizedMessage[]): NormalizedMessage[] {
    return [...messages].sort((a, b) => a.createdAt - b.createdAt)
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export interface OpenCodeClient {
    readonly headers: Record<string, string>
    listSessions(): Promise<NormalizedSession[]>
    createSession(): Promise<NormalizedSession>
    isSessionActive(sessionId: string): Promise<boolean>
    listMessages(sessionId: string): Promise<NormalizedMessage[]>
    /** Resolves with the server-assigned message ID when the API returns one (V2). */
    sendPrompt(sessionId: string, text: string): Promise<{ id?: string }>
    runCommand(sessionId: string, name: string, args: string): Promise<void>
    listCommands(directory?: string): Promise<NormalizedCommand[]>
    interrupt(sessionId: string): Promise<void>
    /** Pending permission requests (`GET /api/permission/request`), optionally scoped to a directory. */
    listPermissions(directory?: string): Promise<V2PermissionRequest[]>
    /**
     * Replies to a permission request. `sessionId` must be the request's own session
     * (child sessions included). A 404 (already answered / aborted elsewhere) resolves
     * with `{ alreadyResolved: true }` instead of throwing.
     */
    replyPermission(
        sessionId: string,
        requestId: string,
        body: V2PermissionReplyBody,
    ): Promise<{ alreadyResolved: boolean }>
    getEventStreamUrl(): string
}

export function createApiClient(settings: ConnectionSettings, fetchImpl: FetchLike = defaultFetch): OpenCodeClient {
    const base = normalizeBaseUrl(settings.serverUrl)
    const headers = buildHeaders(settings)

    async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
        const init: RequestInit = {
            method,
            headers: {
                ...headers,
                Accept: 'application/json',
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
        }
        let res: Response
        try {
            res = await fetchImpl(`${base}${path}`, init)
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error)
            throw new ApiError(`Network error: ${detail}`, 0)
        }
        if (res.status === 204) return undefined as T
        const json = await readJson(res)
        if (!res.ok) {
            const { message, tag } = errorMessageFromBody(json)
            throw new ApiError(message ?? `HTTP ${res.status} ${res.statusText}`.trim(), res.status, tag)
        }
        return json as T
    }

    const sid = (id: string) => encodeURIComponent(id)
    const locationQuery = (directory?: string) =>
        directory ? `?${encodeURIComponent('location[directory]')}=${encodeURIComponent(directory)}` : ''

    return {
        headers,
        async listSessions() {
            const res = await request<V2SessionsResponse>('GET', '/api/session?parentID=null&archived=false')
            return sortSessions((res?.data ?? []).map(normalizeV2Session))
        },
        async createSession() {
            const res = await request<V2SessionCreateResponse>('POST', '/api/session', {})
            return normalizeV2Session(res.data)
        },
        async isSessionActive(sessionId) {
            const res = await request<V2ActiveSessionsResponse>('GET', '/api/session/active')
            return res?.data?.[sessionId]?.type === 'running'
        },
        async listMessages(sessionId) {
            const res = await request<V2MessagesResponse>(
                'GET',
                `/api/session/${sid(sessionId)}/message?order=desc&limit=${MESSAGE_PAGE_LIMIT}`,
            )
            const normalized = (res?.data ?? [])
                .map(normalizeV2Message)
                .filter((m): m is NormalizedMessage => m !== null)
            return sortMessages(normalized)
        },
        async sendPrompt(sessionId, text) {
            const body: V2PromptBody = { text }
            const res = await request<V2PromptResponse | undefined>(
                'POST',
                `/api/session/${sid(sessionId)}/prompt`,
                body,
            )
            const id = res?.data?.id
            return typeof id === 'string' ? { id } : {}
        },
        async runCommand(sessionId, name, args) {
            const body: V2CommandBody = { name: normalizeCommandName(name), text: args }
            await request('POST', `/api/session/${sid(sessionId)}/command`, body)
        },
        async listCommands(directory) {
            const res = await request<V2CommandsResponse>('GET', `/api/command${locationQuery(directory)}`)
            return (res?.data ?? []).map((c) => ({ name: normalizeCommandName(c.name), description: c.description }))
        },
        async interrupt(sessionId) {
            await request('POST', `/api/session/${sid(sessionId)}/interrupt`)
        },
        async listPermissions(directory) {
            const res = await request<V2PermissionRequestsResponse | undefined>(
                'GET',
                `/api/permission/request${locationQuery(directory)}`,
            )
            const data: unknown = res?.data
            if (!Array.isArray(data)) return []
            return data.map(parsePermissionRequest).filter((p): p is V2PermissionRequest => p !== null)
        },
        async replyPermission(sessionId, requestId, body) {
            const message = body.message?.trim()
            const payload: V2PermissionReplyBody = { decision: body.decision, ...(message ? { message } : {}) }
            try {
                await request('POST', `/api/session/${sid(sessionId)}/permission/${sid(requestId)}/reply`, payload)
            } catch (error) {
                if (error instanceof ApiError && error.status === 404) return { alreadyResolved: true }
                throw error
            }
            return { alreadyResolved: false }
        },
        getEventStreamUrl() {
            return `${base}/api/event`
        },
    }
}
