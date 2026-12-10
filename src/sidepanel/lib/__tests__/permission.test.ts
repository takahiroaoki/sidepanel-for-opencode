import { describe, expect, it } from 'vitest'
import { PermissionTracker, reconcilePermissions, upsertPermission } from '@/sidepanel/lib/permission'
import type { V2PermissionRequest } from '@/types/opencode'

const req = (id: string, extra: Partial<V2PermissionRequest> = {}): V2PermissionRequest => ({
    id,
    sessionID: 's1',
    action: 'shell',
    resources: [`cmd ${id}`],
    ...extra,
})
const ids = (list: readonly V2PermissionRequest[]) => list.map((p) => p.id)
const none = new Set<string>()

describe('reconcilePermissions', () => {
    it('excludes resolved IDs from the snapshot regardless of timing', () => {
        const result = reconcilePermissions({
            snapshot: [req('a'), req('b'), req('c')],
            current: [req('a'), req('c')],
            resolvedIds: new Set(['b']),
            askedDuringLoad: none,
        })
        expect(ids(result)).toEqual(['a', 'c'])
    })

    it('keeps unresolved requests asked during the load, without duplicating snapshot IDs', () => {
        const live = req('b', { message: 'from SSE' })
        const result = reconcilePermissions({
            snapshot: [req('a'), req('b')],
            current: [req('a'), live, req('n')],
            resolvedIds: none,
            askedDuringLoad: new Set(['b', 'n']),
        })
        expect(ids(result)).toEqual(['a', 'b', 'n'])
        expect(result[1]).toBe(live) // newer SSE version wins, in snapshot position
    })

    it('drops current items that are neither in the snapshot nor asked during the load', () => {
        const result = reconcilePermissions({
            snapshot: [req('a')],
            current: [req('a'), req('old')],
            resolvedIds: none,
            askedDuringLoad: none,
        })
        expect(ids(result)).toEqual(['a'])
    })

    it('collapses duplicate IDs within the snapshot', () => {
        const result = reconcilePermissions({
            snapshot: [req('a'), req('b'), req('a', { message: 'dup' })],
            current: [],
            resolvedIds: none,
            askedDuringLoad: none,
        })
        expect(ids(result)).toEqual(['a', 'b'])
    })

    it('does not keep an SSE-asked request once it is resolved', () => {
        const result = reconcilePermissions({
            snapshot: [],
            current: [req('n')],
            resolvedIds: new Set(['n']),
            askedDuringLoad: new Set(['n']),
        })
        expect(result).toEqual([])
    })
})

describe('PermissionTracker (load / SSE interleavings)', () => {
    it('does not revive a request answered with always/reject when the follow-up load still lists it', () => {
        const t = new PermissionTracker()
        let state = [req('a'), req('b')]
        // reply('a', 'always') succeeds → removed + resolved, then loadPermissions() starts
        t.markResolved('a')
        state = state.filter((p) => p.id !== 'a')
        const token = t.beginLoad()
        // server has not applied the reply yet: snapshot still contains `a`
        state = t.reconcile(token, [req('a'), req('b')], state)
        expect(ids(state)).toEqual(['b'])
        // even a much later load with a stale snapshot does not revive it
        state = t.reconcile(t.beginLoad(), [req('a'), req('b')], state)
        expect(ids(state)).toEqual(['b'])
    })

    it('keeps a request asked via SSE while the load is in flight', () => {
        const t = new PermissionTracker()
        let state = [req('a')]
        const token = t.beginLoad()
        t.markAsked('n')
        state = upsertPermission(state, req('n'))
        state = t.reconcile(token, [req('a')], state) // snapshot predates `n`
        expect(ids(state)).toEqual(['a', 'n'])
        t.settle(token)
    })

    it('does not revive a request replied via SSE while the load is in flight', () => {
        const t = new PermissionTracker()
        let state = [req('a'), req('b')]
        const token = t.beginLoad()
        t.markResolved('a') // permission.replied
        state = state.filter((p) => p.id !== 'a')
        state = t.reconcile(token, [req('a'), req('b')], state)
        expect(ids(state)).toEqual(['b'])
    })

    it('does not duplicate a request present in both the snapshot and an SSE ask', () => {
        const t = new PermissionTracker()
        let state: V2PermissionRequest[] = []
        const token = t.beginLoad()
        t.markAsked('a')
        state = upsertPermission(state, req('a'))
        state = upsertPermission(state, req('a')) // duplicated event
        state = t.reconcile(token, [req('a'), req('b')], state)
        expect(ids(state)).toEqual(['a', 'b'])
    })

    it('un-resolves an ID that is asked again (defensive)', () => {
        const t = new PermissionTracker()
        t.markResolved('a')
        const token = t.beginLoad()
        t.markAsked('a')
        expect(t.resolvedIds.has('a')).toBe(false)
        expect(ids(t.reconcile(token, [req('a')], [req('a')]))).toEqual(['a'])
    })

    it('settle() forgets asks covered by the snapshot', () => {
        const t = new PermissionTracker()
        t.markAsked('x')
        const token = t.beginLoad()
        t.settle(token)
        // `x` is no longer in the server snapshot → it is dropped by the next load
        expect(t.reconcile(t.beginLoad(), [], [req('x')])).toEqual([])
    })

    it('caps remembered resolved IDs and clears them on reset', () => {
        const t = new PermissionTracker(3)
        for (const id of ['a', 'b', 'c', 'd']) t.markResolved(id)
        expect([...t.resolvedIds]).toEqual(['b', 'c', 'd'])
        t.reset()
        expect(t.resolvedIds.size).toBe(0)
    })

    it('tokens taken before reset never count later asks as pre-existing', () => {
        const t = new PermissionTracker()
        t.markAsked('a')
        t.reset()
        const token = t.beginLoad()
        t.markAsked('n')
        expect(ids(t.reconcile(token, [], [req('n')]))).toEqual(['n'])
    })
})
