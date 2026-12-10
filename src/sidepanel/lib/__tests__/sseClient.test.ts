import { describe, expect, it } from 'vitest'
import { normalizeV2Event, SSEParser, subscribeSSE } from '@/sidepanel/lib/sseClient'

describe('SSEParser', () => {
    it('parses a single data event terminated by a blank line', () => {
        const p = new SSEParser()
        expect(p.feed('data: {"type":"server.connected","data":{}}\n\n')).toEqual([
            { event: 'message', lastEventId: '', data: { type: 'server.connected', data: {} } },
        ])
    })

    it('ignores ": heartbeat" comment lines', () => {
        const p = new SSEParser()
        expect(p.feed(': heartbeat\n\n')).toEqual([])
        expect(p.feed(':\n: another\n\ndata: {"a":1}\n\n').map((m) => m.data)).toEqual([{ a: 1 }])
    })

    it('handles events split across arbitrary chunk boundaries', () => {
        const payload = 'data: {"type":"session.text.delta","data":{"delta":"こんにちは"}}\n\n'
        const p = new SSEParser()
        const results = []
        for (const ch of payload) results.push(...p.feed(ch))
        expect(results).toHaveLength(1)
        expect(results[0].data).toEqual({ type: 'session.text.delta', data: { delta: 'こんにちは' } })
    })

    it('supports CRLF, including CR and LF in different chunks', () => {
        const p = new SSEParser()
        expect(p.feed('data: {"x":1}\r')).toEqual([])
        expect(p.feed('\n\r')).toEqual([])
        const out = p.feed('\n')
        expect(out.map((m) => m.data)).toEqual([{ x: 1 }])
    })

    it('joins multiple data lines with newline', () => {
        const p = new SSEParser()
        expect(p.feed('data: {"a":\ndata: 2}\n\n').map((m) => m.data)).toEqual([{ a: 2 }])
    })

    it('captures event and id fields', () => {
        const p = new SSEParser()
        const [m] = p.feed('event: update\nid: 7\ndata: {"ok":true}\n\n')
        expect(m).toEqual({ event: 'update', lastEventId: '7', data: { ok: true } })
    })

    it('event type applies to one frame only and defaults to "message"', () => {
        const p = new SSEParser()
        const out = p.feed('event: custom\ndata: 1\n\ndata: 2\n\n')
        expect(out.map((m) => m.event)).toEqual(['custom', 'message'])
    })

    it('a blank line without data does not dispatch but clears the pending event type', () => {
        const p = new SSEParser()
        expect(p.feed('event: orphan\n\n')).toEqual([])
        expect(p.feed('data: {"a":1}\n\n')).toEqual([{ event: 'message', lastEventId: '', data: { a: 1 } }])
    })

    it('last event ID persists across frames (also through data-less frames) until changed', () => {
        const p = new SSEParser()
        const out = p.feed('id: 1\ndata: 1\n\ndata: 2\n\nid: 3\n\ndata: 4\n\n')
        expect(out.map((m) => [m.data, m.lastEventId])).toEqual([
            [1, '1'],
            [2, '1'],
            [4, '3'],
        ])
        expect(p.lastEventId).toBe('3')
    })

    it('an empty id resets the last event ID; ids containing NUL are ignored', () => {
        const p = new SSEParser()
        const out = p.feed('id: 5\ndata: 1\n\nid\ndata: 2\n\nid: 6\ndata: 3\n\nid: a\0b\ndata: 4\n\n')
        expect(out.map((m) => m.lastEventId)).toEqual(['5', '', '6', '6'])
    })

    it('ignores retry and unknown fields', () => {
        const p = new SSEParser()
        expect(p.feed('retry: 1000\nfoo: bar\ndata: {"x":1}\n\n').map((m) => m.data)).toEqual([{ x: 1 }])
    })

    it('skips invalid JSON without throwing and keeps parsing', () => {
        const invalid: string[] = []
        const p = new SSEParser({ onInvalid: (raw) => invalid.push(raw) })
        const out = p.feed('data: {broken\n\ndata: {"ok":1}\n\n')
        expect(out.map((m) => m.data)).toEqual([{ ok: 1 }])
        expect(invalid).toEqual(['{broken'])
    })

    it('flush() discards an incomplete frame at end of stream (per spec)', () => {
        const p = new SSEParser()
        expect(p.feed('data: {"tail":true}\n')).toEqual([])
        expect(p.flush()).toEqual([])
        // State is reset: the discarded data does not leak into the next frame.
        expect(p.feed('data: {"next":1}\n\n').map((m) => m.data)).toEqual([{ next: 1 }])
    })

    it('flush() completes a frame whose final blank line ended with a lone CR', () => {
        const p = new SSEParser()
        expect(p.feed('data: {"cr":1}\r\r')).toEqual([])
        expect(p.flush().map((m) => m.data)).toEqual([{ cr: 1 }])
    })
})

describe('subscribeSSE', () => {
    it('reads a fetch ReadableStream, sends headers and parses multi-byte chars across chunks', async () => {
        const bytes = new TextEncoder().encode(': heartbeat\n\ndata: {"t":"日本語"}\n\n')
        // Split in the middle of a multi-byte character.
        const cut = bytes.indexOf(0xe6) + 1
        const chunks = [bytes.slice(0, cut), bytes.slice(cut)]
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                for (const c of chunks) controller.enqueue(c)
                controller.close()
            },
        })
        let seenHeaders: HeadersInit | undefined
        const received: unknown[] = []
        let opened = false
        await subscribeSSE('http://localhost:4096/api/event', {
            headers: { Authorization: 'Basic abc' },
            signal: new AbortController().signal,
            onOpen: () => (opened = true),
            onMessage: (m) => received.push(m.data),
            fetchImpl: async (_url, init) => {
                seenHeaders = init?.headers
                return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
            },
        })
        expect(opened).toBe(true)
        expect(received).toEqual([{ t: '日本語' }])
        expect(seenHeaders).toMatchObject({ Authorization: 'Basic abc', Accept: 'text/event-stream' })
    })

    it('rejects on HTTP error', async () => {
        await expect(
            subscribeSSE('http://x/api/event', {
                headers: {},
                signal: new AbortController().signal,
                onMessage: () => {},
                fetchImpl: async () => new Response('{}', { status: 401 }),
            }),
        ).rejects.toMatchObject({ status: 401 })
    })
})

describe('normalizeV2Event', () => {
    const ev = (type: string, data: Record<string, unknown>) => ({ id: 'evt_1', type, created: 1, data })

    it('maps server.connected', () => {
        expect(normalizeV2Event(ev('server.connected', { stream: 'x' }))).toEqual({ kind: 'connected' })
    })

    it('maps execution lifecycle', () => {
        expect(normalizeV2Event(ev('session.execution.started', { sessionID: 's1' }))).toEqual({
            kind: 'busy',
            sessionID: 's1',
        })
        expect(normalizeV2Event(ev('session.execution.succeeded', { sessionID: 's1' }))).toEqual({
            kind: 'idle',
            sessionID: 's1',
            outcome: 'succeeded',
        })
        expect(
            normalizeV2Event(
                ev('session.execution.failed', { sessionID: 's1', error: { type: 'x', message: 'boom' } }),
            ),
        ).toEqual({ kind: 'idle', sessionID: 's1', outcome: 'failed', error: 'boom' })
        expect(normalizeV2Event(ev('session.execution.interrupted', { sessionID: 's1' }))).toMatchObject({
            kind: 'idle',
            outcome: 'interrupted',
        })
    })

    it('maps text delta / ended', () => {
        expect(
            normalizeV2Event(
                ev('session.text.delta', { sessionID: 's1', assistantMessageID: 'm1', ordinal: 0, delta: 'He' }),
            ),
        ).toEqual({ kind: 'text-delta', sessionID: 's1', messageID: 'm1', ordinal: 0, delta: 'He' })
        expect(
            normalizeV2Event(
                ev('session.text.ended', { sessionID: 's1', assistantMessageID: 'm1', ordinal: 2, text: 'Hello' }),
            ),
        ).toEqual({ kind: 'text-ended', sessionID: 's1', messageID: 'm1', ordinal: 2, text: 'Hello' })
    })

    it('maps step / tool / inbox events to message-updated, ignoring high-frequency tool input', () => {
        for (const type of [
            'session.step.ended',
            'session.tool.called',
            'session.tool.success',
            'session.tool.failed',
            'session.inbox.delivered',
        ]) {
            expect(normalizeV2Event(ev(type, { sessionID: 's1' }))).toEqual({
                kind: 'message-updated',
                sessionID: 's1',
            })
        }
        expect(normalizeV2Event(ev('session.tool.input.delta', { sessionID: 's1' }))).toBeNull()
    })

    it('maps session list changes', () => {
        for (const type of ['session.created', 'session.renamed', 'session.deleted']) {
            expect(normalizeV2Event(ev(type, { sessionID: 's2' }))).toEqual({
                kind: 'sessions-changed',
                sessionID: 's2',
            })
        }
    })

    it('maps permission.asked to a full request', () => {
        expect(
            normalizeV2Event(
                ev('permission.asked', {
                    id: 'per_1',
                    sessionID: 's1',
                    action: 'bash',
                    resources: ['ls'],
                    message: 'run ls',
                }),
            ),
        ).toEqual({
            kind: 'permission-asked',
            request: { id: 'per_1', sessionID: 's1', action: 'bash', resources: ['ls'], message: 'run ls' },
        })
    })

    it('maps permission.asked with save / source / metadata from a child session', () => {
        const event = normalizeV2Event(
            ev('permission.asked', {
                id: 'per_2',
                sessionID: 'ses_child_12345678',
                action: 'shell',
                resources: ['git status', 42, 'git diff'],
                save: ['git *'],
                metadata: { command: 'git status' },
                source: { type: 'tool', messageID: 'msg_1', id: 'call_1' },
            }),
        )
        expect(event).toEqual({
            kind: 'permission-asked',
            request: {
                id: 'per_2',
                sessionID: 'ses_child_12345678',
                action: 'shell',
                resources: ['git status', 'git diff'],
                save: ['git *'],
                metadata: { command: 'git status' },
                source: { type: 'tool', messageID: 'msg_1', id: 'call_1' },
            },
        })
    })

    it('drops malformed permission.asked fields safely', () => {
        expect(normalizeV2Event(ev('permission.asked', { sessionID: 's1', action: 'x' }))).toBeNull()
        expect(normalizeV2Event(ev('permission.asked', { id: 'p', action: 'x' }))).toBeNull()
        expect(
            normalizeV2Event(
                ev('permission.asked', {
                    id: 'p',
                    sessionID: 's1',
                    resources: 'ls',
                    save: null,
                    source: { type: 'x' },
                }),
            ),
        ).toEqual({
            kind: 'permission-asked',
            request: { id: 'p', sessionID: 's1', action: 'permission', resources: [] },
        })
    })

    it('maps permission.replied (requestID, reply)', () => {
        expect(
            normalizeV2Event(ev('permission.replied', { sessionID: 's1', requestID: 'per_1', reply: 'always' })),
        ).toEqual({
            kind: 'permission-replied',
            sessionID: 's1',
            requestID: 'per_1',
            reply: 'always',
        })
        expect(normalizeV2Event(ev('permission.replied', { sessionID: 's1', id: 'per_2', reply: 'bogus' }))).toEqual({
            kind: 'permission-replied',
            sessionID: 's1',
            requestID: 'per_2',
        })
        expect(normalizeV2Event(ev('permission.replied', { sessionID: 's1' }))).toBeNull()
    })

    it('returns null for unknown / malformed events', () => {
        expect(normalizeV2Event(ev('pty.created', { sessionID: 's1' }))).toBeNull()
        expect(normalizeV2Event({ nope: true })).toBeNull()
        expect(normalizeV2Event(null)).toBeNull()
        expect(normalizeV2Event(ev('session.text.delta', { sessionID: 's1' }))).toBeNull()
    })
})

describe('normalizeV2Event (V1-shaped payloads)', () => {
    it('ignores legacy V1 `{ type, properties }` events (V2 only)', () => {
        expect(
            normalizeV2Event({ type: 'message.updated', properties: { info: { id: 'm', sessionID: 's1' } } }),
        ).toBeNull()
        expect(normalizeV2Event({ type: 'session.idle', properties: { sessionID: 'a' } })).toBeNull()
    })

    it('maps the V2 session.idle event using data.sessionID', () => {
        expect(normalizeV2Event({ id: 'e', type: 'session.idle', data: { sessionID: 'a' } })).toEqual({
            kind: 'idle',
            sessionID: 'a',
        })
    })
})
