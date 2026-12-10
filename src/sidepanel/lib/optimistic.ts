import type { NormalizedMessage, NormalizedPart } from '../../types/opencode'

/**
 * A client-side "sending…" user message waiting to be confirmed by the server.
 */
export interface PendingSend {
    /** Message rendered in the list (role: 'user', pending: true). */
    message: NormalizedMessage
    /** Text expected to appear as a server-side user message. */
    matchText: string
    /** IDs of messages already known (fetched) when this send started. Never matched. */
    knownIds: ReadonlySet<string>
    /** Server-assigned ID returned by the send API, when available (V2 prompt). */
    serverId?: string
}

/** Concatenated text of a message's text parts (trimmed). */
export function messageText(message: NormalizedMessage): string {
    return message.parts
        .filter((p): p is Extract<NormalizedPart, { type: 'text' }> => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim()
}

/**
 * Returns the pending sends that are still unconfirmed after a refetch.
 *
 * Matching is 1:1 — each fetched message confirms at most one pending send:
 * 1. Server ID match (highest priority).
 * 2. Otherwise, the oldest *new* user message (not in the pending send's
 *    `knownIds`, not already consumed, not reserved as another pending send's
 *    server ID) whose text equals `matchText`.
 *
 * Pending sends are processed oldest first, so with identical texts sent
 * twice and only one delivered, exactly one pending send is confirmed.
 */
export function reconcilePending(
    pending: readonly PendingSend[],
    fetched: readonly NormalizedMessage[],
): PendingSend[] {
    const consumed = new Set<string>()
    const confirmed = new Set<PendingSend>()
    const fetchedIds = new Set(fetched.map((m) => m.id))
    const reservedServerIds = new Set(pending.map((p) => p.serverId).filter((id): id is string => !!id))

    // Pass 1: exact server ID matches.
    for (const p of pending) {
        if (p.serverId && fetchedIds.has(p.serverId) && !consumed.has(p.serverId)) {
            consumed.add(p.serverId)
            confirmed.add(p)
        }
    }

    // Pass 2: text match against new user messages, oldest pending first.
    const candidates = fetched.filter((m) => m.role === 'user' && !m.pending).sort((a, b) => a.createdAt - b.createdAt)
    const ordered = pending.filter((p) => !confirmed.has(p)).sort((a, b) => a.message.createdAt - b.message.createdAt)
    for (const p of ordered) {
        const hit = candidates.find(
            (m) =>
                !consumed.has(m.id) &&
                !p.knownIds.has(m.id) &&
                !(reservedServerIds.has(m.id) && m.id !== p.serverId) &&
                messageText(m) === p.matchText,
        )
        if (hit) {
            consumed.add(hit.id)
            confirmed.add(p)
        }
    }

    return pending.filter((p) => !confirmed.has(p))
}
