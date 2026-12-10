import type { PermissionDecision, V2PermissionRequest, V2PermissionSource } from '../../types/opencode'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

const stringArray = (v: unknown): string[] | undefined =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined

export function isPermissionDecision(value: unknown): value is PermissionDecision {
    return value === 'once' || value === 'always' || value === 'reject'
}

function parseSource(value: unknown): V2PermissionSource | undefined {
    if (!isRecord(value) || value.type !== 'tool') return undefined
    const messageID = str(value.messageID)
    const id = str(value.id)
    return messageID && id ? { type: 'tool', messageID, id } : undefined
}

/**
 * Safely extracts a permission request from untrusted JSON
 * (`permission.asked` event data or a `GET /api/permission/request` item).
 * Returns `null` when `id` / `sessionID` are missing.
 */
export function parsePermissionRequest(value: unknown): V2PermissionRequest | null {
    if (!isRecord(value)) return null
    const id = str(value.id)
    const sessionID = str(value.sessionID)
    if (!id || !sessionID) return null
    const request: V2PermissionRequest = {
        id,
        sessionID,
        action: str(value.action) ?? 'permission',
        resources: stringArray(value.resources) ?? [],
    }
    const save = stringArray(value.save)
    if (save) request.save = save
    if (isRecord(value.metadata)) request.metadata = value.metadata
    const source = parseSource(value.source)
    if (source) request.source = source
    const message = str(value.message)
    if (message) request.message = message
    return request
}

/** Replaces a request with the same `id`, or appends it. */
export function upsertPermission(list: V2PermissionRequest[], request: V2PermissionRequest): V2PermissionRequest[] {
    const index = list.findIndex((p) => p.id === request.id)
    if (index === -1) return [...list, request]
    const next = [...list]
    next[index] = request
    return next
}

// ---------------------------------------------------------------------------
// List reconciliation (snapshot from `listPermissions` vs. live SSE state)
// ---------------------------------------------------------------------------

export interface ReconcileInput {
    /** Result of `listPermissions` (may predate replies made while it was in flight). */
    snapshot: readonly V2PermissionRequest[]
    /** Current UI state at the time the snapshot is applied. */
    current: readonly V2PermissionRequest[]
    /**
     * IDs confirmed as resolved (reply success, 404 already-resolved, SSE `permission.replied`).
     * Request IDs are never reused, so these are excluded regardless of snapshot timing.
     */
    resolvedIds: ReadonlySet<string>
    /** IDs announced via SSE `permission.asked` after the snapshot request started. */
    askedDuringLoad: ReadonlySet<string>
}

/**
 * Merges a permission-list snapshot with live state (pure):
 * - snapshot items are kept unless resolved (duplicates collapse to one entry);
 * - unresolved items asked via SSE during the load are kept; if the snapshot has
 *   the same ID, the (newer) SSE version replaces it in place.
 */
export function reconcilePermissions({
    snapshot,
    current,
    resolvedIds,
    askedDuringLoad,
}: ReconcileInput): V2PermissionRequest[] {
    const live = new Map(
        current.filter((p) => askedDuringLoad.has(p.id) && !resolvedIds.has(p.id)).map((p) => [p.id, p] as const),
    )
    let result: V2PermissionRequest[] = []
    for (const item of snapshot) {
        if (resolvedIds.has(item.id)) continue
        result = upsertPermission(result, live.get(item.id) ?? item)
    }
    for (const item of live.values()) result = upsertPermission(result, item)
    return result
}

/** Upper bound of remembered resolved IDs (oldest are forgotten first). */
export const RESOLVED_ID_LIMIT = 1000

/**
 * Bookkeeping for permission requests over one connection.
 * Call `reset()` when disconnecting or switching servers.
 */
export class PermissionTracker {
    private readonly resolved = new Set<string>()
    /** Sequence number of the latest SSE `permission.asked` per ID. */
    private readonly asked = new Map<string, number>()
    private seq = 0
    private readonly limit: number

    constructor(limit = RESOLVED_ID_LIMIT) {
        this.limit = limit
    }

    get resolvedIds(): ReadonlySet<string> {
        return this.resolved
    }

    /** SSE `permission.asked`: a (defensively) re-asked ID is no longer considered resolved. */
    markAsked(id: string): void {
        this.resolved.delete(id)
        this.asked.set(id, ++this.seq)
    }

    /** Reply success / 404 already-resolved / SSE `permission.replied`. */
    markResolved(id: string): void {
        this.asked.delete(id)
        this.resolved.delete(id) // re-insert as newest
        this.resolved.add(id)
        while (this.resolved.size > this.limit) {
            const oldest = this.resolved.values().next().value
            if (oldest === undefined) break
            this.resolved.delete(oldest)
        }
    }

    /** Call right before requesting a snapshot; pass the token to `reconcile`. */
    beginLoad(): number {
        return this.seq
    }

    /** Applies a snapshot requested at `token` onto `current`. */
    reconcile(token: number, snapshot: readonly V2PermissionRequest[], current: readonly V2PermissionRequest[]) {
        const askedDuringLoad = new Set<string>()
        for (const [id, seq] of this.asked) if (seq > token) askedDuringLoad.add(id)
        return reconcilePermissions({ snapshot, current, resolvedIds: this.resolved, askedDuringLoad })
    }

    /**
     * Forgets "asked" marks covered by a snapshot requested at `token`.
     * Only call for the newest applied load (older tokens are always <= newer ones).
     */
    settle(token: number): void {
        for (const [id, seq] of this.asked) if (seq <= token) this.asked.delete(id)
    }

    reset(): void {
        this.resolved.clear()
        this.asked.clear()
        // `seq` stays monotonic so tokens from before the reset never look newer.
    }
}
