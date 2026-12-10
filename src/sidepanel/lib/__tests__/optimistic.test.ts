import { describe, expect, it } from 'vitest'
import { messageText, type PendingSend, reconcilePending } from '@/sidepanel/lib/optimistic'
import type { NormalizedMessage } from '@/types/opencode'

const userMsg = (id: string, text: string, createdAt: number): NormalizedMessage => ({
    id,
    role: 'user',
    createdAt,
    parts: [{ type: 'text', text }],
})

const assistantMsg = (id: string, text: string, createdAt: number): NormalizedMessage => ({
    id,
    role: 'assistant',
    createdAt,
    parts: [{ type: 'text', text }],
})

const pending = (
    localId: string,
    text: string,
    createdAt: number,
    knownIds: string[] = [],
    serverId?: string,
): PendingSend => ({
    message: { ...userMsg(localId, text, createdAt), pending: true },
    matchText: text,
    knownIds: new Set(knownIds),
    serverId,
})

const ids = (list: PendingSend[]) => list.map((p) => p.message.id)

describe('reconcilePending', () => {
    it('keeps the pending send when only an older identical message exists in history', () => {
        const history = [userMsg('m1', 'hello', 1), assistantMsg('m2', 'hi', 2)]
        const p = pending('local-1', 'hello', 10, ['m1', 'm2'])
        // Refetch has not yet picked up the new message.
        expect(ids(reconcilePending([p], history))).toEqual(['local-1'])
    })

    it('confirms the pending send once a NEW identical message arrives, ignoring the old one', () => {
        const history = [userMsg('m1', 'hello', 1), assistantMsg('m2', 'hi', 2)]
        const p = pending('local-1', 'hello', 10, ['m1', 'm2'])
        expect(reconcilePending([p], [...history, userMsg('m3', 'hello', 11)])).toEqual([])
    })

    it('confirms exactly one of two identical consecutive sends when only one arrived', () => {
        const p1 = pending('local-1', 'same', 10, ['m0'])
        const p2 = pending('local-2', 'same', 11, ['m0'])
        const fetched = [userMsg('m0', 'earlier', 1), userMsg('m5', 'same', 12)]
        expect(ids(reconcilePending([p1, p2], fetched))).toEqual(['local-2'])
        // When the second one arrives too, both are confirmed.
        expect(reconcilePending([p1, p2], [...fetched, userMsg('m6', 'same', 13)])).toEqual([])
    })

    it('prioritizes server ID matches over text matches', () => {
        // p1 (older) has no server ID yet; p2 knows its server ID "m7".
        const p1 = pending('local-1', 'dup', 10)
        const p2 = pending('local-2', 'dup', 11, [], 'm7')
        const fetched = [userMsg('m7', 'dup', 12)]
        // m7 belongs to p2 (ID match); p1 must not steal it by text.
        expect(ids(reconcilePending([p1, p2], fetched))).toEqual(['local-1'])
    })

    it('confirms by server ID even if the stored text differs from matchText', () => {
        const p = pending('local-1', 'original text', 10, [], 'msg_1')
        expect(reconcilePending([p], [userMsg('msg_1', 'server-normalized text', 11)])).toEqual([])
    })

    it('falls back to text matching when the server ID is not (yet) present', () => {
        const p = pending('local-1', 'hello', 10, [], 'inbox_123')
        expect(reconcilePending([p], [userMsg('msg_9', 'hello', 11)])).toEqual([])
    })

    it('ignores assistant messages and other pending (client-side) messages', () => {
        const p = pending('local-1', 'hello', 10)
        const fetched: NormalizedMessage[] = [
            assistantMsg('a1', 'hello', 11),
            { ...userMsg('x', 'hello', 12), pending: true },
        ]
        expect(ids(reconcilePending([p], fetched))).toEqual(['local-1'])
    })

    it('returns an empty list unchanged', () => {
        expect(reconcilePending([], [userMsg('m1', 'x', 1)])).toEqual([])
    })
})

describe('messageText', () => {
    it('joins text parts and trims', () => {
        const m: NormalizedMessage = {
            id: 'm',
            role: 'user',
            createdAt: 0,
            parts: [
                { type: 'text', text: ' a ' },
                { type: 'reasoning', text: 'r' },
                { type: 'text', text: 'b ' },
            ],
        }
        expect(messageText(m)).toBe('a \nb')
    })
})
