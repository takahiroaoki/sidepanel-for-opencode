import { act, renderHook } from '@testing-library/react'
import { useCallback, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mergeStream, useOpenCode } from '@/sidepanel/hooks/useOpenCode'
import { type SSEStatus, type UseSSEOptions, useSSE } from '@/sidepanel/hooks/useSSE'
import { connectAndDetect, createApiClient, type OpenCodeClient } from '@/sidepanel/lib/apiClient'
import { getActivePageContext, PageContextError } from '@/sidepanel/lib/pageContext'
import type {
    ConnectionSettings,
    ConnectionState,
    NormalizedMessage,
    NormalizedSession,
    V2PermissionRequest,
} from '@/types/opencode'

vi.mock('@/sidepanel/lib/apiClient', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/sidepanel/lib/apiClient')>()
    return { ...actual, connectAndDetect: vi.fn(), createApiClient: vi.fn() }
})
vi.mock('@/sidepanel/lib/pageContext', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/sidepanel/lib/pageContext')>()
    return { ...actual, getActivePageContext: vi.fn() }
})
vi.mock('@/sidepanel/hooks/useSSE', () => ({ useSSE: vi.fn() }))

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SETTINGS: ConnectionSettings = { serverUrl: 'http://localhost:4096', password: 'pw', maxContextLength: 5000 }
const CONNECTED: ConnectionState = { status: 'connected', serverVersion: '2.0.0' }

const session = (id: string, extra: Partial<NormalizedSession> = {}): NormalizedSession => ({
    id,
    title: `Session ${id}`,
    directory: `/work/${id}`,
    createdAt: 1,
    updatedAt: 2,
    ...extra,
})

const userMessage = (id: string, text: string, createdAt = 10): NormalizedMessage => ({
    id,
    role: 'user',
    createdAt,
    parts: [{ type: 'text', text }],
})

const assistantMessage = (id: string, text: string, extra: Partial<NormalizedMessage> = {}): NormalizedMessage => ({
    id,
    role: 'assistant',
    createdAt: 20,
    parts: [{ type: 'text', text }],
    ...extra,
})

const permissionRequest = (id: string, extra: Partial<V2PermissionRequest> = {}): V2PermissionRequest => ({
    id,
    sessionID: 's1',
    action: 'bash',
    resources: ['ls'],
    save: ['ls *'],
    ...extra,
})

function makeClient(overrides: Partial<OpenCodeClient> = {}): OpenCodeClient {
    return {
        headers: { Authorization: 'Basic test' },
        listSessions: vi.fn().mockResolvedValue([session('s1'), session('s2')]),
        createSession: vi.fn().mockResolvedValue(session('new')),
        isSessionActive: vi.fn().mockResolvedValue(false),
        listMessages: vi.fn().mockResolvedValue([]),
        sendPrompt: vi.fn().mockResolvedValue({ id: 'srv-1' }),
        runCommand: vi.fn().mockResolvedValue(undefined),
        listCommands: vi.fn().mockResolvedValue([]),
        interrupt: vi.fn().mockResolvedValue(undefined),
        listPermissions: vi.fn().mockResolvedValue([]),
        replyPermission: vi.fn().mockResolvedValue({ alreadyResolved: false }),
        getEventStreamUrl: () => 'http://localhost:4096/api/event',
        ...overrides,
    }
}

let sseOptions: UseSSEOptions
let sseStatus: SSEStatus

/** Advances fake timers (flushing promises) inside act(). */
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const settle = async () => {
    for (let i = 0; i < 3; i++) await advance(0)
}

/** Feeds a raw V2 SSE payload to the hook, like the real event stream would. */
const emit = (type: string, data: Record<string, unknown> = {}) =>
    act(() => sseOptions.onEvent({ id: 'evt', type, data }))

interface SetupOptions {
    client?: OpenCodeClient
    sessionId?: string | null
    enabled?: boolean
    connection?: ConnectionState
}

async function setup(options: SetupOptions = {}) {
    const client = options.client ?? makeClient()
    vi.mocked(connectAndDetect).mockResolvedValue(options.connection ?? CONNECTED)
    vi.mocked(createApiClient).mockReturnValue(client)
    const selected = vi.fn()

    const hook = renderHook(
        (props: { enabled: boolean }) => {
            const [id, setId] = useState<string | null>(options.sessionId === undefined ? 's1' : options.sessionId)
            // Like useSettings().setSessionId, the callback must be referentially stable.
            const select = useCallback((next: string | null) => {
                selected(next)
                setId(next)
            }, [])
            const oc = useOpenCode(SETTINGS, id, select, props.enabled)
            return { oc, id, setId }
        },
        { initialProps: { enabled: options.enabled ?? true } },
    )
    await settle()
    return { client, selected, ...hook }
}

describe('mergeStream', () => {
    const base = (parts: NormalizedMessage['parts']): NormalizedMessage => ({
        id: 'a1',
        role: 'assistant',
        createdAt: 1,
        parts,
    })

    it('prefers the streamed text when it is longer than the fetched text', () => {
        const merged = mergeStream(base([{ type: 'text', text: 'Hel' }]), { 0: 'Hello' })
        expect(merged.parts).toEqual([{ type: 'text', text: 'Hello' }])
        expect(merged.streaming).toBe(true)
    })

    it('keeps the fetched text when it is already at least as long', () => {
        const merged = mergeStream(base([{ type: 'text', text: 'Hello world' }]), { 0: 'Hello' })
        expect(merged.parts).toEqual([{ type: 'text', text: 'Hello world' }])
    })

    it('appends streamed text for ordinals that are not fetched yet, in ordinal order', () => {
        const merged = mergeStream(base([{ type: 'text', text: 'one' }]), { 2: 'three', 1: 'two' })
        expect(merged.parts).toEqual([
            { type: 'text', text: 'one' },
            { type: 'text', text: 'two' },
            { type: 'text', text: 'three' },
        ])
    })

    it('does not duplicate streamed text already present in another text part', () => {
        const tool = { type: 'tool', id: 't', name: 'bash', status: 'completed' } as const
        const parts = [tool, { type: 'text', text: 'Answer: 42' }] as NormalizedMessage['parts']
        expect(mergeStream(base(parts), { 0: 'Answer' }).parts).toEqual(parts)
        // ...but adds it when no text part matches.
        expect(mergeStream(base(parts), { 0: 'Different' }).parts).toEqual([
            ...parts,
            { type: 'text', text: 'Different' },
        ])
    })

    it('does not mutate the input message', () => {
        const message = base([{ type: 'text', text: 'a' }])
        mergeStream(message, { 0: 'abc', 1: 'x' })
        expect(message.parts).toEqual([{ type: 'text', text: 'a' }])
        expect(message.streaming).toBeUndefined()
    })
})

describe('useOpenCode', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        sseStatus = 'open'
        vi.mocked(useSSE).mockImplementation((options) => {
            sseOptions = options
            return sseStatus
        })
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.mocked(getActivePageContext).mockReset()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        vi.mocked(connectAndDetect).mockReset()
        vi.mocked(createApiClient).mockReset()
    })

    // -------------------------------------------------------------- connection
    describe('connection', () => {
        it('does nothing while disabled (settings not loaded yet)', async () => {
            const { result } = await setup({ enabled: false })
            expect(connectAndDetect).not.toHaveBeenCalled()
            expect(result.current.oc.connection).toEqual({ status: 'idle' })
        })

        it('connects, creates a client with the settings and loads sessions', async () => {
            const { result, client } = await setup()

            expect(connectAndDetect).toHaveBeenCalledWith(SETTINGS)
            expect(createApiClient).toHaveBeenCalledWith(SETTINGS)
            expect(result.current.oc.connection).toEqual(CONNECTED)
            expect(result.current.oc.sessions.map((s) => s.id)).toEqual(['s1', 's2'])
            expect(client.listCommands).toHaveBeenCalled()
            expect(client.listPermissions).toHaveBeenCalled()
            // The event stream is subscribed with the client's URL and headers.
            expect(sseOptions.url).toBe('http://localhost:4096/api/event')
            expect(sseOptions.headers).toEqual({ Authorization: 'Basic test' })
            expect(sseOptions.enabled).toBe(true)
        })

        it('shows "connecting" until detection finishes', async () => {
            let resolve: (state: ConnectionState) => void = () => {}
            vi.mocked(connectAndDetect).mockReturnValue(new Promise((r) => (resolve = r)))
            vi.mocked(createApiClient).mockReturnValue(makeClient())
            const noop = vi.fn()
            const { result } = renderHook(() => useOpenCode(SETTINGS, null, noop, true))
            expect(result.current.connection).toEqual({ status: 'connecting' })

            await act(async () => resolve(CONNECTED))
            expect(result.current.connection).toEqual(CONNECTED)
        })

        it('keeps the error state and creates no client when detection fails', async () => {
            const error: ConnectionState = { status: 'error', errorKind: 'cors', errorMessage: 'Origin was rejected' }
            const { result } = await setup({ connection: error })

            expect(result.current.oc.connection).toEqual(error)
            expect(createApiClient).not.toHaveBeenCalled()
            expect(result.current.oc.sessions).toEqual([])
            expect(sseOptions.enabled).toBe(false)
        })

        it('reconnect() re-runs the detection', async () => {
            const { result } = await setup()
            expect(connectAndDetect).toHaveBeenCalledTimes(1)

            act(() => result.current.oc.reconnect())
            await settle()

            expect(connectAndDetect).toHaveBeenCalledTimes(2)
        })

        it('turns an event-stream 401 into an auth error but ignores other statuses', async () => {
            const { result } = await setup()

            act(() => sseOptions.onHttpError?.(500))
            expect(result.current.oc.connection).toEqual(CONNECTED)

            act(() => sseOptions.onHttpError?.(401))
            expect(result.current.oc.connection).toEqual({
                status: 'error',
                errorKind: 'auth',
                errorMessage: 'Event stream authentication failed (401).',
            })
        })

        it('resyncs sessions, permissions and messages when the event stream reconnects', async () => {
            const { client } = await setup()
            vi.mocked(client.listSessions).mockClear()
            vi.mocked(client.listPermissions).mockClear()
            vi.mocked(client.listMessages).mockClear()

            act(() => sseOptions.onReconnect?.())
            await advance(0)

            expect(client.listSessions).toHaveBeenCalledTimes(1)
            expect(client.listPermissions).toHaveBeenCalledTimes(1)
            expect(client.listMessages).toHaveBeenCalledWith('s1')
        })
    })

    // ---------------------------------------------------------------- sessions
    describe('sessions', () => {
        it('selects the first session when none is selected', async () => {
            const { result, selected } = await setup({ sessionId: null })
            expect(selected).toHaveBeenCalledWith('s1')
            expect(result.current.id).toBe('s1')
        })

        it('keeps the stored selection when it still exists', async () => {
            const { selected } = await setup({ sessionId: 's2' })
            expect(selected).not.toHaveBeenCalled()
        })

        it('falls back to the first session when the stored selection no longer exists', async () => {
            const { selected } = await setup({ sessionId: 'deleted' })
            expect(selected).toHaveBeenCalledWith('s1')
        })

        it('clears the selection when the server has no sessions', async () => {
            const client = makeClient({ listSessions: vi.fn().mockResolvedValue([]) })
            const { selected, result } = await setup({ client, sessionId: 's1' })
            expect(selected).toHaveBeenCalledWith(null)
            expect(result.current.id).toBeNull()
        })

        it('reports a list error when loading sessions fails, and clears it on success', async () => {
            const client = makeClient({
                listSessions: vi
                    .fn()
                    .mockRejectedValueOnce(new Error('HTTP 500'))
                    .mockResolvedValue([session('s1'), session('s2')]),
            })
            // No stored selection, so no message request can overwrite the shared list error.
            const { result } = await setup({ client, sessionId: null })
            expect(result.current.oc.listError).toBe('Failed to load sessions: HTTP 500')
            expect(result.current.oc.sessionsLoading).toBe(false)

            await act(async () => result.current.oc.loadSessions())
            expect(result.current.oc.listError).toBeNull()
            expect(result.current.oc.sessions).toHaveLength(2)
        })

        it('createSession puts the new session first and selects it', async () => {
            const { result, selected, client } = await setup()

            let created: NormalizedSession | null = null
            await act(async () => {
                created = await result.current.oc.createSession()
            })

            expect(client.createSession).toHaveBeenCalledTimes(1)
            expect(created).toEqual(session('new'))
            expect(result.current.oc.sessions.map((s) => s.id)).toEqual(['new', 's1', 's2'])
            expect(selected).toHaveBeenLastCalledWith('new')
            expect(result.current.id).toBe('new')
        })

        it('createSession reports a failure and returns null', async () => {
            const client = makeClient({ createSession: vi.fn().mockRejectedValue(new Error('disk full')) })
            const { result } = await setup({ client })

            let created: NormalizedSession | null = session('sentinel')
            await act(async () => {
                created = await result.current.oc.createSession()
            })

            expect(created).toBeNull()
            expect(result.current.oc.listError).toBe('Failed to create session: disk full')
            expect(result.current.oc.sessions.map((s) => s.id)).toEqual(['s1', 's2'])
        })

        it('loads history for the selected session and restores the running state', async () => {
            const client = makeClient({
                listMessages: vi.fn(async (id: string) =>
                    id === 's1' ? [userMessage('m1', 'first')] : [userMessage('m2', 'second')],
                ),
                isSessionActive: vi.fn(async (id: string) => id === 's2'),
            })
            const { result } = await setup({ client })
            expect(result.current.oc.messages.map((m) => m.id)).toEqual(['m1'])
            expect(result.current.oc.busy).toBe(false)

            act(() => result.current.setId('s2'))
            await settle()

            expect(client.listMessages).toHaveBeenCalledWith('s2')
            expect(result.current.oc.messages.map((m) => m.id)).toEqual(['m2'])
            expect(result.current.oc.busy).toBe(true)
            expect(result.current.oc.messagesLoading).toBe(false)
        })

        it('reports an error when messages cannot be loaded', async () => {
            const client = makeClient({ listMessages: vi.fn().mockRejectedValue(new Error('gone')) })
            const { result } = await setup({ client })
            expect(result.current.oc.listError).toBe('Failed to load messages: gone')
        })

        it('reloads the session list (debounced) when the server announces session changes', async () => {
            const { client } = await setup()
            vi.mocked(client.listSessions).mockClear()

            await emit('session.created', { sessionID: 's3' })
            await emit('session.renamed', { sessionID: 's3' })
            await advance(499)
            expect(client.listSessions).not.toHaveBeenCalled()
            await advance(1)
            expect(client.listSessions).toHaveBeenCalledTimes(1)
        })
    })

    // -------------------------------------------------------------------- send
    describe('send', () => {
        it('ignores empty input and a missing connection', async () => {
            const { result, client } = await setup()
            let ok = true
            await act(async () => {
                ok = await result.current.oc.send('   ', 'none')
            })
            expect(ok).toBe(false)
            expect(client.sendPrompt).not.toHaveBeenCalled()

            const offline = await setup({ connection: { status: 'error', errorKind: 'network' } })
            await act(async () => {
                ok = await offline.result.current.oc.send('hello', 'none')
            })
            expect(ok).toBe(false)
        })

        it('sends the trimmed prompt without page context and shows a pending message', async () => {
            const { result, client } = await setup()

            let ok = false
            await act(async () => {
                ok = await result.current.oc.send('  hello  ', 'none')
            })

            expect(ok).toBe(true)
            expect(getActivePageContext).not.toHaveBeenCalled()
            expect(client.sendPrompt).toHaveBeenCalledWith('s1', 'hello')
            expect(result.current.oc.busy).toBe(true)
            expect(result.current.oc.sending).toBe(false)
            const pending = result.current.oc.messages.at(-1)
            expect(pending).toMatchObject({ role: 'user', pending: true, parts: [{ type: 'text', text: 'hello' }] })
        })

        it('replaces the pending message once the server returns the matching user message', async () => {
            const { result, client } = await setup()
            await act(async () => {
                await result.current.oc.send('hello', 'none')
            })
            vi.mocked(client.listMessages).mockResolvedValue([userMessage('srv-1', 'hello')])

            await advance(250)

            expect(result.current.oc.messages).toEqual([userMessage('srv-1', 'hello')])
        })

        it('attaches the page content using the configured max length', async () => {
            vi.mocked(getActivePageContext).mockResolvedValue({
                title: 'Example Page',
                url: 'https://example.com/a',
                selectedText: 'picked',
                bodyText: 'body text',
                truncated: false,
            })
            const { result, client } = await setup()

            await act(async () => {
                await result.current.oc.send('Summarize', 'full')
            })

            expect(getActivePageContext).toHaveBeenCalledWith(5000)
            const payload = vi.mocked(client.sendPrompt).mock.calls[0][1]
            expect(payload.startsWith('Summarize')).toBe(true)
            expect(payload).toContain('## Current Web Page')
            expect(payload).toContain('- Title: Example Page')
            expect(payload).toContain('body text')
            // The optimistic bubble shows exactly what was sent.
            expect(result.current.oc.messages.at(-1)?.parts).toEqual([{ type: 'text', text: payload }])
        })

        it('omits the page body in selection mode', async () => {
            vi.mocked(getActivePageContext).mockResolvedValue({
                title: 'T',
                url: 'https://example.com',
                selectedText: 'only this',
                bodyText: 'SHOULD NOT APPEAR',
                truncated: false,
            })
            const { result, client } = await setup()
            await act(async () => {
                await result.current.oc.send('Explain', 'selection')
            })
            const payload = vi.mocked(client.sendPrompt).mock.calls[0][1]
            expect(payload).toContain('only this')
            expect(payload).not.toContain('SHOULD NOT APPEAR')
        })

        it('reports a page-context error and does not send', async () => {
            vi.mocked(getActivePageContext).mockRejectedValue(new PageContextError('No active tab found.'))
            const { result, client } = await setup()

            let ok = true
            await act(async () => {
                ok = await result.current.oc.send('hi', 'full')
            })

            expect(ok).toBe(false)
            expect(result.current.oc.contextError).toBe('No active tab found.')
            expect(client.sendPrompt).not.toHaveBeenCalled()
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.sending).toBe(false)
            expect(result.current.oc.messages).toEqual([])
        })

        it('wraps unexpected page-context failures', async () => {
            vi.mocked(getActivePageContext).mockRejectedValue(new Error('tabs API down'))
            const { result } = await setup()
            await act(async () => {
                await result.current.oc.send('hi', 'full')
            })
            expect(result.current.oc.contextError).toBe('Failed to read page content: tabs API down')
        })

        it('runs known slash commands without page context and drops the placeholder later', async () => {
            const client = makeClient({ listCommands: vi.fn().mockResolvedValue([{ name: 'review' }]) })
            const { result } = await setup({ client })
            expect(result.current.oc.commands).toEqual([{ name: 'review' }])

            let ok = false
            await act(async () => {
                ok = await result.current.oc.send('/review src/app.ts', 'full')
            })

            expect(ok).toBe(true)
            expect(client.runCommand).toHaveBeenCalledWith('s1', 'review', 'src/app.ts')
            expect(client.sendPrompt).not.toHaveBeenCalled()
            expect(getActivePageContext).not.toHaveBeenCalled()
            expect(result.current.oc.messages.at(-1)?.pending).toBe(true)

            await advance(4000)
            expect(result.current.oc.messages.some((m) => m.pending)).toBe(false)
        })

        it('treats unknown slash commands as a normal prompt', async () => {
            const client = makeClient({ listCommands: vi.fn().mockResolvedValue([{ name: 'review' }]) })
            const { result } = await setup({ client })
            await act(async () => {
                await result.current.oc.send('/nope foo', 'none')
            })
            expect(client.runCommand).not.toHaveBeenCalled()
            expect(client.sendPrompt).toHaveBeenCalledWith('s1', '/nope foo')
        })

        it('rolls back the pending message and reports the error when sending fails', async () => {
            const client = makeClient({ sendPrompt: vi.fn().mockRejectedValue(new Error('HTTP 500')) })
            const { result } = await setup({ client })

            let ok = true
            await act(async () => {
                ok = await result.current.oc.send('hello', 'none')
            })

            expect(ok).toBe(false)
            expect(result.current.oc.sendError).toBe('Failed to send prompt: HTTP 500')
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.messages).toEqual([])
        })

        it('reports command failures as command errors', async () => {
            const client = makeClient({
                listCommands: vi.fn().mockResolvedValue([{ name: 'review' }]),
                runCommand: vi.fn().mockRejectedValue(new Error('bad args')),
            })
            const { result } = await setup({ client })
            await act(async () => {
                await result.current.oc.send('/review', 'none')
            })
            expect(result.current.oc.sendError).toBe('Failed to send command: bad args')
        })

        it('creates a session first when none is selected', async () => {
            const client = makeClient({ listSessions: vi.fn().mockResolvedValue([]) })
            const { result } = await setup({ client, sessionId: null })

            let ok = false
            await act(async () => {
                ok = await result.current.oc.send('hello', 'none')
            })
            await settle()

            expect(ok).toBe(true)
            expect(client.createSession).toHaveBeenCalledTimes(1)
            expect(client.sendPrompt).toHaveBeenCalledWith('new', 'hello')
            expect(result.current.id).toBe('new')
        })

        it('clearErrors resets send and context errors', async () => {
            vi.mocked(getActivePageContext).mockRejectedValue(new PageContextError('nope'))
            const { result } = await setup()
            await act(async () => {
                await result.current.oc.send('hi', 'full')
            })
            expect(result.current.oc.contextError).toBe('nope')

            act(() => result.current.oc.clearErrors())
            expect(result.current.oc.contextError).toBeNull()
            expect(result.current.oc.sendError).toBeNull()
        })
    })

    // --------------------------------------------------------------- interrupt
    describe('interrupt', () => {
        it('aborts the run, then resyncs the busy state after a short delay', async () => {
            const { result, client } = await setup()
            await act(async () => {
                await result.current.oc.send('long task', 'none')
            })
            expect(result.current.oc.busy).toBe(true)
            vi.mocked(client.listMessages).mockClear()

            await act(async () => result.current.oc.interrupt())
            expect(client.interrupt).toHaveBeenCalledWith('s1')
            expect(result.current.oc.busy).toBe(true)

            await advance(500)
            expect(client.isSessionActive).toHaveBeenLastCalledWith('s1')
            expect(result.current.oc.busy).toBe(false)
            expect(client.listMessages).toHaveBeenCalledWith('s1')
        })

        it('keeps running state when the server still reports the session as active', async () => {
            const { result, client } = await setup()
            await act(async () => {
                await result.current.oc.send('task', 'none')
            })
            vi.mocked(client.isSessionActive).mockResolvedValue(true)

            await act(async () => result.current.oc.interrupt())
            await advance(500)

            expect(result.current.oc.busy).toBe(true)
        })

        it('reports a failure to abort', async () => {
            const client = makeClient({ interrupt: vi.fn().mockRejectedValue(new Error('nope')) })
            const { result } = await setup({ client })

            await act(async () => result.current.oc.interrupt())
            await advance(500)

            expect(result.current.oc.sendError).toBe('Failed to abort: nope')
            expect(client.isSessionActive).toHaveBeenCalledTimes(1) // only the initial history load
        })
    })

    // ------------------------------------------------------------- permissions
    describe('permissions', () => {
        it('loads pending requests after connecting', async () => {
            const client = makeClient({ listPermissions: vi.fn().mockResolvedValue([permissionRequest('p1')]) })
            const { result } = await setup({ client })
            expect(result.current.oc.permissions).toEqual([permissionRequest('p1')])
        })

        it('replies "once" to the request’s own session and removes it without a re-list', async () => {
            const request = permissionRequest('p1', { sessionID: 'child-session' })
            const client = makeClient({ listPermissions: vi.fn().mockResolvedValue([request]) })
            const { result } = await setup({ client })
            vi.mocked(client.listPermissions).mockClear()

            let ok = false
            await act(async () => {
                ok = await result.current.oc.replyPermission(request, 'once')
            })

            expect(ok).toBe(true)
            expect(client.replyPermission).toHaveBeenCalledWith('child-session', 'p1', {
                decision: 'once',
                message: undefined,
            })
            expect(result.current.oc.permissions).toEqual([])
            expect(result.current.oc.replyingPermissions).toEqual({})
            expect(client.listPermissions).not.toHaveBeenCalled()
        })

        it.each(['always', 'reject'] as const)(
            're-lists pending requests after "%s" (it may resolve others)',
            async (decision) => {
                const request = permissionRequest('p1')
                const sibling = permissionRequest('p2')
                const client = makeClient({ listPermissions: vi.fn().mockResolvedValue([request, sibling]) })
                const { result } = await setup({ client })
                // After the reply the server only still knows about p2.
                vi.mocked(client.listPermissions).mockResolvedValue([sibling])
                vi.mocked(client.listPermissions).mockClear()

                await act(async () => {
                    await result.current.oc.replyPermission(
                        request,
                        decision,
                        decision === 'reject' ? 'not now' : undefined,
                    )
                })

                expect(client.replyPermission).toHaveBeenCalledWith('s1', 'p1', {
                    decision,
                    message: decision === 'reject' ? 'not now' : undefined,
                })
                expect(client.listPermissions).toHaveBeenCalledTimes(1)
                expect(result.current.oc.permissions.map((p) => p.id)).toEqual(['p2'])
            },
        )

        it('keeps the request and records an error when the reply fails', async () => {
            const request = permissionRequest('p1')
            const client = makeClient({
                listPermissions: vi.fn().mockResolvedValue([request]),
                replyPermission: vi.fn().mockRejectedValue(new Error('HTTP 500')),
            })
            const { result } = await setup({ client })

            let ok = true
            await act(async () => {
                ok = await result.current.oc.replyPermission(request, 'once')
            })

            expect(ok).toBe(false)
            expect(result.current.oc.permissions).toEqual([request])
            expect(result.current.oc.permissionErrors).toEqual({
                p1: 'Failed to respond to permission request: HTTP 500',
            })
            expect(result.current.oc.replyingPermissions).toEqual({})

            // A retry clears the stale error first.
            vi.mocked(client.replyPermission).mockResolvedValue({ alreadyResolved: false })
            await act(async () => {
                await result.current.oc.replyPermission(request, 'once')
            })
            expect(result.current.oc.permissionErrors).toEqual({})
            expect(result.current.oc.permissions).toEqual([])
        })

        it('guards against a double submit while a reply is in flight', async () => {
            const request = permissionRequest('p1')
            let finish: () => void = () => {}
            const client = makeClient({
                listPermissions: vi.fn().mockResolvedValue([request]),
                replyPermission: vi
                    .fn()
                    .mockReturnValue(new Promise((resolve) => (finish = () => resolve({ alreadyResolved: false })))),
            })
            const { result } = await setup({ client })

            let first: Promise<boolean> = Promise.resolve(false)
            act(() => {
                first = result.current.oc.replyPermission(request, 'once')
            })
            expect(result.current.oc.replyingPermissions).toEqual({ p1: true })

            let second = true
            await act(async () => {
                second = await result.current.oc.replyPermission(request, 'once')
            })
            expect(second).toBe(false)
            expect(client.replyPermission).toHaveBeenCalledTimes(1)

            await act(async () => {
                finish()
                await first
            })
            expect(result.current.oc.replyingPermissions).toEqual({})
        })

        it('adds requests announced over SSE (also from other sessions) and removes replied ones', async () => {
            const { result } = await setup()

            await emit('permission.asked', {
                id: 'p9',
                sessionID: 'child',
                action: 'edit',
                resources: ['a.ts'],
                save: ['*.ts'],
            })
            expect(result.current.oc.permissions).toEqual([
                { id: 'p9', sessionID: 'child', action: 'edit', resources: ['a.ts'], save: ['*.ts'] },
            ])

            await emit('permission.replied', { sessionID: 'child', requestID: 'p9', reply: 'once' })
            expect(result.current.oc.permissions).toEqual([])
        })

        it('a stale snapshot cannot revive a request that was just resolved', async () => {
            const request = permissionRequest('p1')
            const client = makeClient({ listPermissions: vi.fn().mockResolvedValue([request]) })
            const { result } = await setup({ client })
            await emit('permission.replied', { sessionID: 's1', requestID: 'p1' })
            expect(result.current.oc.permissions).toEqual([])

            // Server snapshot (taken before the reply) still lists p1.
            await act(async () => result.current.oc.loadPermissions())
            expect(result.current.oc.permissions).toEqual([])
        })
    })

    // ------------------------------------------------------------------ events
    describe('event handling', () => {
        it('marks the session busy and shows streamed text as an in-progress assistant message', async () => {
            const { result } = await setup()
            await emit('session.execution.started', { sessionID: 's1' })
            expect(result.current.oc.busy).toBe(true)

            await emit('session.text.delta', { sessionID: 's1', assistantMessageID: 'a1', ordinal: 0, delta: 'Hel' })
            await emit('session.text.delta', { sessionID: 's1', assistantMessageID: 'a1', ordinal: 0, delta: 'lo' })

            const last = result.current.oc.messages.at(-1)
            expect(last).toMatchObject({
                id: 'a1',
                role: 'assistant',
                streaming: true,
                parts: [{ type: 'text', text: 'Hello' }],
            })
        })

        it('overlays streamed text on the fetched message until the run goes idle', async () => {
            const { result, client } = await setup()
            vi.mocked(client.listMessages).mockResolvedValue([assistantMessage('a1', 'He', { streaming: true })])
            await emit('session.text.delta', {
                sessionID: 's1',
                assistantMessageID: 'a1',
                ordinal: 0,
                delta: 'Hello wor',
            })
            await advance(0)
            await emit('session.text.ended', {
                sessionID: 's1',
                assistantMessageID: 'a1',
                ordinal: 0,
                text: 'Hello world',
            })
            await advance(250) // debounced refetch

            const merged = result.current.oc.messages.find((m) => m.id === 'a1')
            expect(merged).toMatchObject({ streaming: true, parts: [{ type: 'text', text: 'Hello world' }] })

            vi.mocked(client.listMessages).mockResolvedValue([assistantMessage('a1', 'Hello world!')])
            await emit('session.execution.succeeded', { sessionID: 's1' })
            await advance(0)

            expect(result.current.oc.busy).toBe(false)
            const final = result.current.oc.messages.find((m) => m.id === 'a1')
            expect(final?.streaming).toBeUndefined()
            expect(final?.parts).toEqual([{ type: 'text', text: 'Hello world!' }])
        })

        it('shows the failure reason when a run fails', async () => {
            const { result } = await setup()
            await emit('session.execution.started', { sessionID: 's1' })
            await emit('session.execution.failed', { sessionID: 's1', error: { message: 'rate limited' } })
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.sendError).toBe('Run failed: rate limited')
        })

        it('does not show an error for interrupted runs', async () => {
            const { result } = await setup()
            await emit('session.execution.started', { sessionID: 's1' })
            await emit('session.execution.interrupted', { sessionID: 's1' })
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.sendError).toBeNull()
        })

        it('ignores message events of other sessions but still refreshes the session list on idle', async () => {
            const { result, client } = await setup()
            vi.mocked(client.listSessions).mockClear()

            await emit('session.execution.started', { sessionID: 's2' })
            await emit('session.text.delta', { sessionID: 's2', assistantMessageID: 'x', ordinal: 0, delta: 'hi' })
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.messages).toEqual([])

            await emit('session.execution.succeeded', { sessionID: 's2' })
            await advance(500)
            expect(client.listSessions).toHaveBeenCalledTimes(1)
        })

        it('ignores unknown or malformed events', async () => {
            const { result } = await setup()
            act(() => sseOptions.onEvent(null))
            act(() => sseOptions.onEvent({ type: 'something.else', data: { sessionID: 's1' } }))
            await emit('server.connected')
            expect(result.current.oc.busy).toBe(false)
            expect(result.current.oc.messages).toEqual([])
        })

        it('polls while busy and the event stream is down, and stops when the session finishes', async () => {
            sseStatus = 'retrying'
            const { result, client } = await setup()
            await emit('session.execution.started', { sessionID: 's1' })
            expect(result.current.oc.busy).toBe(true)
            vi.mocked(client.listMessages).mockClear()
            vi.mocked(client.isSessionActive).mockResolvedValue(true)

            await advance(3000)
            expect(client.listMessages).toHaveBeenCalledTimes(1)
            expect(result.current.oc.busy).toBe(true)

            vi.mocked(client.isSessionActive).mockResolvedValue(false)
            await advance(3000)
            expect(result.current.oc.busy).toBe(false)
        })

        it('does not poll while the event stream is open', async () => {
            const { client } = await setup()
            await emit('session.execution.started', { sessionID: 's1' })
            vi.mocked(client.listMessages).mockClear()
            await advance(10_000)
            expect(client.listMessages).not.toHaveBeenCalled()
        })
    })
})
