import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
    ConnectionSettings,
    ConnectionState,
    ContextMode,
    NormalizedCommand,
    NormalizedEvent,
    NormalizedMessage,
    NormalizedPart,
    NormalizedSession,
    PermissionDecision,
    V2PermissionRequest,
} from '#/types/opencode'
import { type SSEStatus, useSSE } from '#hooks/useSSE/useSSE'
import { connectAndDetect, createApiClient, type OpenCodeClient } from '#lib/apiClient/apiClient'
import { type PendingSend, reconcilePending } from '#lib/optimistic/optimistic'
import { buildPromptWithContext, getActivePageContext, PageContextError } from '#lib/pageContext/pageContext'
import { PermissionTracker, upsertPermission } from '#lib/permission/permission'
import { parseSlashCommand } from '#lib/slashCommand/slashCommand'
import { normalizeV2Event } from '#lib/sseClient/sseClient'

/** Streaming text keyed by assistant message ID, then content ordinal. */
type StreamMap = Record<string, { createdAt: number; texts: Record<number, string> }>

const REFETCH_DEBOUNCE_MS = 250
const POLL_INTERVAL_MS = 3000

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const omitKey = <T>(record: Record<string, T>, key: string): Record<string, T> => {
    if (!(key in record)) return record
    const next = { ...record }
    delete next[key]
    return next
}

/** Overlays streamed text onto a fetched (possibly incomplete) assistant message. */
export function mergeStream(message: NormalizedMessage, texts: Record<number, string>): NormalizedMessage {
    const parts = [...message.parts]
    const ordinals = Object.keys(texts)
        .map(Number)
        .sort((a, b) => a - b)
    for (const ordinal of ordinals) {
        const text = texts[ordinal]
        const existing = parts[ordinal]
        if (existing?.type === 'text') {
            if (text.length > existing.text.length) parts[ordinal] = { type: 'text', text }
        } else if (ordinal >= parts.length) {
            parts.push({ type: 'text', text })
        } else if (!parts.some((p) => p.type === 'text' && p.text.startsWith(text))) {
            parts.push({ type: 'text', text })
        }
    }
    return { ...message, parts, streaming: true }
}

export function useOpenCode(
    settings: ConnectionSettings,
    sessionId: string | null,
    setSessionId: (id: string | null) => void,
    enabled: boolean,
) {
    const [connection, setConnection] = useState<ConnectionState>({ status: 'idle' })
    const [client, setClient] = useState<OpenCodeClient | null>(null)
    const [sessions, setSessions] = useState<NormalizedSession[]>([])
    const [sessionsLoading, setSessionsLoading] = useState(false)
    const [messages, setMessages] = useState<NormalizedMessage[]>([])
    const [messagesLoading, setMessagesLoading] = useState(false)
    const [optimistic, setOptimistic] = useState<PendingSend[]>([])
    const [streams, setStreams] = useState<StreamMap>({})
    const [busy, setBusy] = useState(false)
    const [sending, setSending] = useState(false)
    const [commands, setCommands] = useState<NormalizedCommand[]>([])
    /** Pending permission requests (current and child / other sessions). */
    const [permissions, setPermissions] = useState<V2PermissionRequest[]>([])
    const [replyingPermissions, setReplyingPermissions] = useState<Record<string, boolean>>({})
    const [permissionErrors, setPermissionErrors] = useState<Record<string, string>>({})
    const [sendError, setSendError] = useState<string | null>(null)
    const [contextError, setContextError] = useState<string | null>(null)
    const [listError, setListError] = useState<string | null>(null)
    const [reconnectNonce, setReconnectNonce] = useState(0)

    const currentDirectory = sessions.find((s) => s.id === sessionId)?.directory

    // Latest values for async callbacks / event handlers.
    const latest = useRef({ client, sessionId, sessions, messages, currentDirectory })
    useLayoutEffect(() => {
        latest.current = { client, sessionId, sessions, messages, currentDirectory }
    })
    const messageRequestSeq = useRef(0)
    /** Generation counter: only the newest session-list request may update state. */
    const sessionReqRef = useRef(0)
    const localSeq = useRef(0)
    const refetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const sessionsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    /** Generation counter: only the newest permission-list request may update state. */
    const permissionReqRef = useRef(0)
    /** Permission IDs currently being replied to (synchronous double-submit guard). */
    const replyingRef = useRef(new Set<string>())
    /**
     * Resolved IDs (kept for the connection) + SSE asks, so a list snapshot never
     * revives a resolved request nor drops one asked while the list was loading.
     */
    const permissionTracker = useRef(new PermissionTracker())

    // ------------------------------------------------------------------ connect
    // biome-ignore lint/correctness/useExhaustiveDependencies: reconnectNonce is the manual reconnect trigger
    useEffect(() => {
        if (!enabled) return
        let cancelled = false
        setConnection({ status: 'connecting' })
        setClient(null)
        connectAndDetect(settings).then((state) => {
            if (cancelled) return
            setConnection(state)
            if (state.status === 'connected') {
                setClient(createApiClient(settings))
            }
        })
        return () => {
            cancelled = true
        }
    }, [settings, enabled, reconnectNonce])

    const reconnect = useCallback(() => setReconnectNonce((n) => n + 1), [])

    // ----------------------------------------------------------------- sessions
    const loadSessions = useCallback(async () => {
        const c = latest.current.client
        if (!c) return
        const seq = ++sessionReqRef.current
        setSessionsLoading(true)
        try {
            const list = await c.listSessions()
            // Drop responses superseded by a newer request (or by createSession / reconnect).
            if (seq !== sessionReqRef.current || latest.current.client !== c) return
            setSessions(list)
            setListError(null)
            const current = latest.current.sessionId
            if (!current || !list.some((s) => s.id === current)) setSessionId(list[0]?.id ?? null)
        } catch (error) {
            if (seq === sessionReqRef.current) setListError(`Failed to load sessions: ${errorText(error)}`)
        } finally {
            if (seq === sessionReqRef.current) setSessionsLoading(false)
        }
    }, [setSessionId])

    const scheduleSessionsReload = useCallback(() => {
        clearTimeout(sessionsTimer.current)
        sessionsTimer.current = setTimeout(() => void loadSessions(), 500)
    }, [loadSessions])

    useEffect(() => {
        if (client) void loadSessions()
        else {
            sessionReqRef.current++
            setSessions([])
            setSessionsLoading(false)
        }
    }, [client, loadSessions])

    const createSession = useCallback(async () => {
        const c = latest.current.client
        if (!c) return null
        try {
            const created = await c.createSession()
            // Invalidate in-flight list requests that predate this session; they would drop it.
            sessionReqRef.current++
            setSessionsLoading(false)
            setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)])
            setSessionId(created.id)
            setListError(null)
            return created
        } catch (error) {
            setListError(`Failed to create session: ${errorText(error)}`)
            return null
        }
    }, [setSessionId])

    // ----------------------------------------------------------------- messages
    const loadMessages = useCallback(async (opts: { clearStreams?: boolean } = {}) => {
        const { client: c, sessionId: id } = latest.current
        if (!c || !id) return
        const seq = ++messageRequestSeq.current
        try {
            const list = await c.listMessages(id)
            if (seq !== messageRequestSeq.current || latest.current.sessionId !== id) return
            setMessages(list)
            setListError(null)
            // Drop only the optimistic sends the server has confirmed (1:1, new messages only).
            setOptimistic((prev) => (prev.length ? reconcilePending(prev, list) : prev))
            setStreams((prev) => {
                if (opts.clearStreams) return {}
                const next: StreamMap = {}
                for (const [mid, s] of Object.entries(prev)) {
                    const fetched = list.find((m) => m.id === mid)
                    if (!fetched || fetched.streaming) next[mid] = s
                }
                return next
            })
        } catch (error) {
            if (seq === messageRequestSeq.current) setListError(`Failed to load messages: ${errorText(error)}`)
        }
    }, [])

    const scheduleRefetch = useCallback(
        (opts: { clearStreams?: boolean; immediate?: boolean } = {}) => {
            clearTimeout(refetchTimer.current)
            refetchTimer.current = setTimeout(
                () => void loadMessages({ clearStreams: opts.clearStreams }),
                opts.immediate ? 0 : REFETCH_DEBOUNCE_MS,
            )
        },
        [loadMessages],
    )

    // Session switch: reset view state and load history + running state.
    useEffect(() => {
        setMessages([])
        setOptimistic([])
        setStreams({})
        setBusy(false)
        setSendError(null)
        // Permission requests are kept across session switches (child sessions included).
        if (!client || !sessionId) return
        let cancelled = false
        setMessagesLoading(true)
        void loadMessages().finally(() => !cancelled && setMessagesLoading(false))
        client
            .isSessionActive(sessionId)
            .then((active) => !cancelled && active && setBusy(true))
            .catch(() => {})
        return () => {
            cancelled = true
        }
    }, [client, sessionId, loadMessages])

    // ----------------------------------------------------------------- commands
    useEffect(() => {
        if (!client) {
            setCommands([])
            return
        }
        let cancelled = false
        client
            .listCommands(currentDirectory)
            .then((list) => !cancelled && setCommands(list))
            .catch((error: unknown) => console.warn('[sidepanel-for-opencode] failed to list commands', error))
        return () => {
            cancelled = true
        }
    }, [client, currentDirectory])

    // -------------------------------------------------------------- permissions
    const loadPermissions = useCallback(async () => {
        const c = latest.current.client
        if (!c) return
        const seq = ++permissionReqRef.current
        const tracker = permissionTracker.current
        const token = tracker.beginLoad()
        try {
            const list = await c.listPermissions(latest.current.currentDirectory)
            if (seq !== permissionReqRef.current || latest.current.client !== c) return
            setPermissions((prev) => tracker.reconcile(token, list, prev))
            tracker.settle(token)
        } catch (error) {
            console.warn('[sidepanel-for-opencode] failed to list permission requests', error)
        }
    }, [])

    // Connect / location change: (re)load pending requests.
    // biome-ignore lint/correctness/useExhaustiveDependencies: currentDirectory is a trigger to reload on location change
    useEffect(() => {
        if (client) {
            void loadPermissions()
            return
        }
        permissionReqRef.current++
        permissionTracker.current.reset()
        setPermissions([])
        setPermissionErrors({})
    }, [client, currentDirectory, loadPermissions])

    const removePermission = useCallback((requestId: string) => {
        permissionTracker.current.markResolved(requestId)
        setPermissions((prev) => prev.filter((p) => p.id !== requestId))
        setPermissionErrors((prev) => omitKey(prev, requestId))
    }, [])

    const replyPermission = useCallback(
        async (request: V2PermissionRequest, decision: PermissionDecision, message?: string): Promise<boolean> => {
            const c = latest.current.client
            if (!c || replyingRef.current.has(request.id)) return false
            replyingRef.current.add(request.id)
            setReplyingPermissions((prev) => ({ ...prev, [request.id]: true }))
            setPermissionErrors((prev) => omitKey(prev, request.id))
            try {
                // Always the request's own session (a child session's request 404s under the parent).
                await c.replyPermission(request.sessionID, request.id, { decision, message })
                removePermission(request.id)
                // `always` / `reject` may resolve other pending requests too.
                if (decision === 'always' || decision === 'reject') void loadPermissions()
                return true
            } catch (error) {
                setPermissionErrors((prev) => ({
                    ...prev,
                    [request.id]: `Failed to respond to permission request: ${errorText(error)}`,
                }))
                return false
            } finally {
                replyingRef.current.delete(request.id)
                setReplyingPermissions((prev) => omitKey(prev, request.id))
            }
        },
        [loadPermissions, removePermission],
    )

    // ------------------------------------------------------------------- events
    const handleEvent = useCallback(
        (event: NormalizedEvent) => {
            const current = latest.current.sessionId
            if (event.kind === 'connected') return
            if (event.kind === 'sessions-changed') {
                scheduleSessionsReload()
                return
            }
            if (event.kind === 'permission-asked') {
                permissionTracker.current.markAsked(event.request.id)
                setPermissions((prev) => upsertPermission(prev, event.request))
                return
            }
            if (event.kind === 'permission-replied') {
                removePermission(event.requestID)
                return
            }
            // Idle (succeeded / failed / interrupted) may abort pending requests: resync.
            if (event.kind === 'idle') void loadPermissions()
            if (event.sessionID !== current) {
                if (event.kind === 'idle') scheduleSessionsReload() // updated time changed
                return
            }
            switch (event.kind) {
                case 'busy':
                    setBusy(true)
                    break
                case 'idle':
                    setBusy(false)
                    if (event.outcome === 'failed' && event.error) setSendError(`Run failed: ${event.error}`)
                    scheduleRefetch({ clearStreams: true, immediate: true })
                    scheduleSessionsReload()
                    break
                case 'text-delta':
                    setBusy(true)
                    setStreams((prev) => {
                        const entry = prev[event.messageID] ?? { createdAt: Date.now(), texts: {} }
                        return {
                            ...prev,
                            [event.messageID]: {
                                ...entry,
                                texts: {
                                    ...entry.texts,
                                    [event.ordinal]: (entry.texts[event.ordinal] ?? '') + event.delta,
                                },
                            },
                        }
                    })
                    break
                case 'text-ended':
                    setStreams((prev) => {
                        const entry = prev[event.messageID] ?? { createdAt: Date.now(), texts: {} }
                        return {
                            ...prev,
                            [event.messageID]: { ...entry, texts: { ...entry.texts, [event.ordinal]: event.text } },
                        }
                    })
                    scheduleRefetch()
                    break
                case 'message-updated':
                    scheduleRefetch()
                    break
            }
        },
        [scheduleRefetch, scheduleSessionsReload, loadPermissions, removePermission],
    )

    const sseStatus: SSEStatus = useSSE({
        url: client?.getEventStreamUrl() ?? null,
        headers: client?.headers ?? {},
        enabled: !!client,
        onEvent: (raw) => {
            const event = normalizeV2Event(raw)
            if (event) handleEvent(event)
        },
        onReconnect: () => {
            void loadSessions()
            void loadPermissions()
            scheduleRefetch({ immediate: true })
        },
        onHttpError: (status) => {
            if (status === 401) {
                setConnection({
                    status: 'error',
                    errorKind: 'auth',
                    errorMessage: 'Event stream authentication failed (401).',
                })
            }
        },
    })

    // Fallback polling while busy and SSE is down.
    useEffect(() => {
        if (!busy || !client || !sessionId || sseStatus === 'open') return
        const timer = setInterval(() => {
            void loadMessages()
            client
                .isSessionActive(sessionId)
                .then((active) => {
                    if (!active) {
                        setBusy(false)
                        scheduleRefetch({ clearStreams: true, immediate: true })
                    }
                })
                .catch(() => {})
        }, POLL_INTERVAL_MS)
        return () => clearInterval(timer)
    }, [busy, client, sessionId, sseStatus, loadMessages, scheduleRefetch])

    useEffect(
        () => () => {
            clearTimeout(refetchTimer.current)
            clearTimeout(sessionsTimer.current)
        },
        [],
    )

    // ------------------------------------------------------------- send / stop
    const send = useCallback(
        async (input: string, mode: ContextMode): Promise<boolean> => {
            const c = latest.current.client
            const text = input.trim()
            if (!c || !text) return false
            setSendError(null)
            setContextError(null)
            setSending(true)
            try {
                let id = latest.current.sessionId
                if (!id) {
                    const created = await createSession()
                    if (!created) return false
                    id = created.id
                }

                const command = parseSlashCommand(text, commands.length > 0 ? commands : undefined)
                let payload = text
                if (!command && mode !== 'none') {
                    try {
                        const context = await getActivePageContext(settings.maxContextLength)
                        payload = buildPromptWithContext(text, context, mode)
                    } catch (error) {
                        setContextError(
                            error instanceof PageContextError
                                ? error.message
                                : `Failed to read page content: ${errorText(error)}`,
                        )
                        return false
                    }
                }

                const shownText = command ? text : payload
                const localId = `local-${++localSeq.current}-${Date.now()}`
                const pendingSend: PendingSend = {
                    message: {
                        id: localId,
                        role: 'user',
                        createdAt: Date.now(),
                        parts: [{ type: 'text', text: shownText }],
                        pending: true,
                    },
                    matchText: shownText.trim(),
                    // Snapshot of messages already shown for this session: these can never confirm this send.
                    knownIds: new Set(latest.current.sessionId === id ? latest.current.messages.map((m) => m.id) : []),
                }
                const removePending = () => setOptimistic((prev) => prev.filter((p) => p.message.id !== localId))
                setOptimistic((prev) => [...prev, pendingSend])
                setBusy(true)
                try {
                    if (command) {
                        await c.runCommand(id, command.name, command.args)
                    } else {
                        const { id: serverId } = await c.sendPrompt(id, payload)
                        if (serverId) {
                            setOptimistic((prev) =>
                                prev.map((p) => (p.message.id === localId ? { ...p, serverId } : p)),
                            )
                        }
                    }
                } catch (error) {
                    removePending()
                    setBusy(false)
                    setSendError(`Failed to send ${command ? 'command' : 'prompt'}: ${errorText(error)}`)
                    return false
                }
                if (command) {
                    // Commands show up as server-side messages, not as the raw "/name" text.
                    setTimeout(removePending, 4000)
                }
                scheduleRefetch()
                return true
            } finally {
                setSending(false)
            }
        },
        [commands, createSession, scheduleRefetch, settings.maxContextLength],
    )

    const interrupt = useCallback(async () => {
        const { client: c, sessionId: id } = latest.current
        if (!c || !id) return
        try {
            await c.interrupt(id)
        } catch (error) {
            setSendError(`Failed to abort: ${errorText(error)}`)
            return
        }
        // Resync in case the `session.execution.interrupted` event is missed (e.g. SSE down).
        setTimeout(() => {
            c.isSessionActive(id)
                .then((active) => !active && setBusy(false))
                .catch(() => setBusy(false))
            scheduleRefetch({ clearStreams: true, immediate: true })
        }, 500)
    }, [scheduleRefetch])

    // --------------------------------------------------------- display model
    const displayMessages = useMemo(() => {
        const merged = messages.map((m) => (streams[m.id] ? mergeStream(m, streams[m.id].texts) : m))
        const orphanStreams: NormalizedMessage[] = Object.entries(streams)
            .filter(([mid]) => !messages.some((m) => m.id === mid))
            .map(([mid, s]) => ({
                id: mid,
                role: 'assistant',
                createdAt: s.createdAt,
                streaming: true,
                parts: Object.keys(s.texts)
                    .map(Number)
                    .sort((a, b) => a - b)
                    .map((o): NormalizedPart => ({ type: 'text', text: s.texts[o] })),
            }))
        return [...merged, ...optimistic.map((p) => p.message), ...orphanStreams]
    }, [messages, streams, optimistic])

    return {
        connection,
        sseStatus,
        reconnect,
        sessions,
        sessionsLoading,
        loadSessions,
        createSession,
        messages: displayMessages,
        messagesLoading,
        reloadMessages: () => scheduleRefetch({ immediate: true }),
        busy,
        sending,
        send,
        interrupt,
        commands,
        permissions,
        replyingPermissions,
        permissionErrors,
        loadPermissions,
        replyPermission,
        sendError,
        contextError,
        listError,
        clearErrors: () => {
            setSendError(null)
            setContextError(null)
        },
    }
}
