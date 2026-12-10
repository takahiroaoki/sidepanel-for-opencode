import { describe, expect, it, vi } from 'vitest'
import {
    ApiError,
    BASIC_AUTH_USERNAME,
    base64EncodeUtf8,
    buildAuthHeader,
    buildHeaders,
    connectAndDetect,
    createApiClient,
    type FetchLike,
    normalizeV2Message,
} from '@/sidepanel/lib/apiClient'
import type { ConnectionSettings, V2SessionMessage } from '@/types/opencode'

const settings: ConnectionSettings = {
    serverUrl: 'http://localhost:4096/',
    password: 'secret',
    maxContextLength: 30000,
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

type Route = (init?: RequestInit) => Response | Promise<Response>

/** Builds a fetch mock keyed by "METHOD path". Records every call. */
function mockFetch(routes: Record<string, Route>) {
    const calls: { url: string; init?: RequestInit }[] = []
    const fn: FetchLike = async (url, init) => {
        calls.push({ url, init })
        const path = url.replace('http://localhost:4096', '')
        const key = `${init?.method ?? 'GET'} ${path}`
        const route = routes[key]
        if (!route) return new Response('not found', { status: 404 })
        return route(init)
    }
    return { fetch: vi.fn(fn), calls }
}

const headersOf = (init?: RequestInit) => (init?.headers ?? {}) as Record<string, string>

describe('Basic auth', () => {
    it('uses the fixed "opencode" username with the password', () => {
        expect(BASIC_AUTH_USERNAME).toBe('opencode')
        expect(buildAuthHeader('secret')).toBe(`Basic ${btoa('opencode:secret')}`)
    })

    it('encodes non-ASCII passwords as UTF-8', () => {
        const header = buildAuthHeader('パス🔑')
        const decoded = new TextDecoder().decode(Uint8Array.from(atob((header ?? '').slice(6)), (c) => c.charCodeAt(0)))
        expect(decoded).toBe('opencode:パス🔑')
    })

    it('encodes UTF-8 credentials safely', () => {
        const encoded = base64EncodeUtf8('ユーザー:パス🔑')
        const decoded = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)))
        expect(decoded).toBe('ユーザー:パス🔑')
    })

    it('omits the header when password is empty', () => {
        expect(buildAuthHeader('')).toBeUndefined()
        expect(buildHeaders({ password: '' })).toEqual({})
    })

    it('attaches Authorization to every API request', async () => {
        const m = mockFetch({
            'GET /api/session?parentID=null&archived=false': () => json({ data: [], cursor: {} }),
            'POST /api/session/s1/interrupt': () => json({ interrupted: true }),
        })
        const client = createApiClient(settings, m.fetch)
        await client.listSessions()
        await client.interrupt('s1')
        expect(m.calls).toHaveLength(2)
        for (const c of m.calls) expect(headersOf(c.init).Authorization).toBe(`Basic ${btoa('opencode:secret')}`)
    })
})

describe('connectAndDetect', () => {
    it('connects to a V2 server via /api/info', async () => {
        const m = mockFetch({
            'GET /api/info': () => json({ version: '2.4.3', pid: 1, urls: ['http://127.0.0.1:4096'], paths: {} }),
        })
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toEqual({ status: 'connected', serverVersion: '2.4.3' })
        expect(m.calls[0].url).toBe('http://localhost:4096/api/info')
        expect(headersOf(m.calls[0].init).Authorization).toMatch(/^Basic /)
    })

    it('reports an auth error on 401 (password only, no username hint)', async () => {
        const m = mockFetch({
            'GET /api/info': () => json({ _tag: 'UnauthorizedError', message: 'Authentication required' }, 401),
        })
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toMatchObject({ status: 'error', errorKind: 'auth' })
        expect(state.errorMessage).toContain('Password')
        expect(state.errorMessage).not.toContain('Username')
        expect(m.calls).toHaveLength(1)
    })

    it('reports CORS/origin rejection on 403 ForbiddenError', async () => {
        const m = mockFetch({
            'GET /api/info': () => json({ _tag: 'ForbiddenError', message: 'Origin not allowed' }, 403),
        })
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toMatchObject({ status: 'error', errorKind: 'cors' })
        expect(state.errorMessage).toContain('Origin not allowed')
    })

    it('reports starting on 503', async () => {
        const m = mockFetch({ 'GET /api/info': () => json({}, 503) })
        expect(await connectAndDetect(settings, m.fetch)).toMatchObject({ status: 'error', errorKind: 'starting' })
    })

    it('reports "V2 server not found" on 404 without calling V1 endpoints', async () => {
        const m = mockFetch({})
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toMatchObject({ status: 'error', errorKind: 'unknown' })
        expect(state.errorMessage).toContain('opencode serve')
        expect(state.errorMessage).toContain('404')
        expect(m.calls.map((c) => c.url)).toEqual(['http://localhost:4096/api/info'])
    })

    it('reports "V2 server not found" when /api/info returns HTML', async () => {
        const m = mockFetch({
            'GET /api/info': () =>
                new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }),
        })
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toMatchObject({ status: 'error', errorKind: 'unknown' })
        expect(state.errorMessage).toContain('opencode serve')
        expect(m.calls).toHaveLength(1)
    })

    it('reports "V2 server not found" when /api/info JSON has an unexpected shape', async () => {
        const m = mockFetch({ 'GET /api/info': () => json({ healthy: true }) })
        const state = await connectAndDetect(settings, m.fetch)
        expect(state).toMatchObject({ status: 'error', errorKind: 'unknown' })
        expect(state.errorMessage).toContain('opencode serve')
    })

    it('reports network error on TypeError (Failed to fetch)', async () => {
        const fetchImpl: FetchLike = async () => {
            throw new TypeError('Failed to fetch')
        }
        const state = await connectAndDetect(settings, fetchImpl)
        expect(state).toMatchObject({ status: 'error', errorKind: 'network' })
        expect(state.errorMessage).toContain('Failed to fetch')
    })

    it('rejects invalid URLs without fetching', async () => {
        const m = mockFetch({})
        expect(await connectAndDetect({ ...settings, serverUrl: 'localhost:4096' }, m.fetch)).toMatchObject({
            status: 'error',
            errorKind: 'unknown',
        })
        expect(m.calls).toHaveLength(0)
    })
})

describe('V2 client', () => {
    const session = (id: string, updated: number, title?: string) => ({
        id,
        projectID: 'p',
        title,
        location: { directory: '/repo' },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 1, updated },
    })

    it('lists sessions sorted by updated desc', async () => {
        const m = mockFetch({
            'GET /api/session?parentID=null&archived=false': () =>
                json({ data: [session('a', 10, 'A'), session('b', 30), session('c', 20)], cursor: {} }),
        })
        const list = await createApiClient(settings, m.fetch).listSessions()
        expect(list.map((s) => s.id)).toEqual(['b', 'c', 'a'])
        expect(list[2]).toEqual({ id: 'a', title: 'A', directory: '/repo', createdAt: 1, updatedAt: 10 })
    })

    it('creates a session with an empty body', async () => {
        const m = mockFetch({ 'POST /api/session': () => json({ data: session('new', 5) }) })
        const s = await createApiClient(settings, m.fetch).createSession()
        expect(s.id).toBe('new')
        expect(m.calls[0].init?.body).toBe('{}')
        expect(headersOf(m.calls[0].init)['Content-Type']).toBe('application/json')
    })

    it('sends a prompt as { text }', async () => {
        const m = mockFetch({
            'POST /api/session/s1/prompt': () =>
                json({ data: { id: 'msg_1', sessionID: 's1', type: 'user', time: { created: 1 } } }),
        })
        const res = await createApiClient(settings, m.fetch).sendPrompt('s1', 'hello')
        expect(JSON.parse(String(m.calls[0].init?.body))).toEqual({ text: 'hello' })
        expect(res).toEqual({ id: 'msg_1' })
    })

    it('runs a command as { name, text } (204) and strips the leading slash', async () => {
        const m = mockFetch({ 'POST /api/session/s1/command': () => new Response(null, { status: 204 }) })
        await createApiClient(settings, m.fetch).runCommand('s1', '/review', 'HEAD~1')
        expect(JSON.parse(String(m.calls[0].init?.body))).toEqual({ name: 'review', text: 'HEAD~1' })
    })

    it('lists commands with location[directory] and normalizes names', async () => {
        const m = mockFetch({
            'GET /api/command?location%5Bdirectory%5D=%2Frepo': () =>
                json({
                    location: { directory: '/repo' },
                    data: [{ name: '/init', description: 'setup' }, { name: 'review' }],
                }),
        })
        const cmds = await createApiClient(settings, m.fetch).listCommands('/repo')
        expect(cmds).toEqual([
            { name: 'init', description: 'setup' },
            { name: 'review', description: undefined },
        ])
    })

    it('checks active sessions', async () => {
        const m = mockFetch({ 'GET /api/session/active': () => json({ data: { s1: { type: 'running' } } }) })
        const client = createApiClient(settings, m.fetch)
        expect(await client.isSessionActive('s1')).toBe(true)
        expect(await client.isSessionActive('s2')).toBe(false)
    })

    it('lists messages oldest-first and normalizes types', async () => {
        const data: V2SessionMessage[] = [
            { id: 'm4', type: 'idle', outcome: 'succeeded', time: { created: 4 } },
            {
                id: 'm3',
                type: 'assistant',
                time: { created: 3, completed: 5 },
                content: [
                    { type: 'reasoning', text: 'thinking' },
                    {
                        type: 'tool',
                        id: 't1',
                        name: 'read',
                        state: { status: 'completed', input: { p: 1 }, content: [{ type: 'text', text: 'out' }] },
                        time: { created: 3 },
                    },
                    { type: 'text', text: 'Answer' },
                ],
            },
            { id: 'm2', type: 'user', text: 'Q', time: { created: 2 } },
        ]
        const m = mockFetch({ 'GET /api/session/s1/message?order=desc&limit=200': () => json({ data, cursor: {} }) })
        const msgs = await createApiClient(settings, m.fetch).listMessages('s1')
        expect(msgs.map((x) => x.id)).toEqual(['m2', 'm3'])
        expect(msgs[0]).toMatchObject({ role: 'user', parts: [{ type: 'text', text: 'Q' }] })
        expect(msgs[1].parts).toEqual([
            { type: 'reasoning', text: 'thinking' },
            {
                type: 'tool',
                id: 't1',
                name: 'read',
                status: 'completed',
                input: { p: 1 },
                output: 'out',
                error: undefined,
            },
            { type: 'text', text: 'Answer' },
        ])
        expect(msgs[1].streaming).toBe(false)
    })

    it('throws ApiError with server message on failure', async () => {
        const m = mockFetch({
            'POST /api/session/s1/prompt': () =>
                json({ _tag: 'SessionNotFoundError', message: 'Session not found' }, 404),
        })
        const err = await createApiClient(settings, m.fetch)
            .sendPrompt('s1', 'x')
            .catch((e: unknown) => e)
        expect(err).toBeInstanceOf(ApiError)
        expect(err).toMatchObject({ status: 404, tag: 'SessionNotFoundError', message: 'Session not found' })
    })

    describe('permissions', () => {
        const req = (id: string, sessionID = 's1') => ({
            id,
            sessionID,
            action: 'shell',
            resources: ['ls -la'],
            save: ['ls *'],
        })

        it('lists pending requests without a location', async () => {
            const m = mockFetch({
                'GET /api/permission/request': () =>
                    json({ data: [req('per_1'), { id: 'bad' }, null, req('per_2', 'child')] }),
            })
            const list = await createApiClient(settings, m.fetch).listPermissions()
            expect(list).toEqual([req('per_1'), req('per_2', 'child')])
        })

        it('lists pending requests with location[directory]', async () => {
            const m = mockFetch({
                'GET /api/permission/request?location%5Bdirectory%5D=%2Frepo%20x': () =>
                    json({ location: { directory: '/repo x' }, data: [req('per_1')] }),
            })
            const list = await createApiClient(settings, m.fetch).listPermissions('/repo x')
            expect(list.map((p) => p.id)).toEqual(['per_1'])
            expect(decodeURIComponent(m.calls[0].url)).toBe(
                'http://localhost:4096/api/permission/request?location[directory]=/repo x',
            )
        })

        it('returns [] for a malformed list body', async () => {
            const m = mockFetch({ 'GET /api/permission/request': () => json({ data: 'nope' }) })
            expect(await createApiClient(settings, m.fetch).listPermissions()).toEqual([])
        })

        it('replies with { decision } to the encoded session / request path (204)', async () => {
            const m = mockFetch({
                'POST /api/session/ses%2Fchild/permission/per%201/reply': () => new Response(null, { status: 204 }),
            })
            const res = await createApiClient(settings, m.fetch).replyPermission('ses/child', 'per 1', {
                decision: 'once',
            })
            expect(res).toEqual({ alreadyResolved: false })
            expect(m.calls[0].init?.method).toBe('POST')
            expect(JSON.parse(String(m.calls[0].init?.body))).toEqual({ decision: 'once' })
            expect(headersOf(m.calls[0].init).Authorization).toBe(buildAuthHeader('secret'))
        })

        it('includes a trimmed message and omits a blank one', async () => {
            const m = mockFetch({ 'POST /api/session/s1/permission/p1/reply': () => json({ ok: true }) })
            const client = createApiClient(settings, m.fetch)
            await client.replyPermission('s1', 'p1', { decision: 'reject', message: '  use rg instead  ' })
            await client.replyPermission('s1', 'p1', { decision: 'always', message: '   ' })
            expect(JSON.parse(String(m.calls[0].init?.body))).toEqual({ decision: 'reject', message: 'use rg instead' })
            expect(JSON.parse(String(m.calls[1].init?.body))).toEqual({ decision: 'always' })
        })

        it('treats 404 as already resolved', async () => {
            const m = mockFetch({
                'POST /api/session/s1/permission/p1/reply': () =>
                    json({ _tag: 'NotFoundError', message: 'not found' }, 404),
            })
            expect(await createApiClient(settings, m.fetch).replyPermission('s1', 'p1', { decision: 'once' })).toEqual({
                alreadyResolved: true,
            })
        })

        it('throws ApiError on other HTTP errors', async () => {
            const m = mockFetch({ 'POST /api/session/s1/permission/p1/reply': () => json({ message: 'boom' }, 500) })
            const err = await createApiClient(settings, m.fetch)
                .replyPermission('s1', 'p1', { decision: 'once' })
                .catch((e: unknown) => e)
            expect(err).toBeInstanceOf(ApiError)
            expect(err).toMatchObject({ status: 500, message: 'boom' })
        })
    })

    it('event stream URL', () => {
        expect(createApiClient(settings).getEventStreamUrl()).toBe('http://localhost:4096/api/event')
    })
})

describe('normalizeV2Message', () => {
    it('drops succeeded idle markers but keeps failures', () => {
        expect(normalizeV2Message({ id: 'i', type: 'idle', outcome: 'succeeded', time: { created: 1 } })).toBeNull()
        expect(
            normalizeV2Message({
                id: 'i',
                type: 'idle',
                outcome: 'failed',
                error: { type: 'x', message: 'bad' },
                time: { created: 1 },
            }),
        ).toMatchObject({ role: 'system', parts: [{ type: 'error', message: 'bad' }] })
    })
})
