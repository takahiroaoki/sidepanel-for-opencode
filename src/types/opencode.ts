/**
 * OpenCode REST API / SSE type definitions.
 *
 * Targets the OpenCode V2 API (`/api/*`, `opencode serve`) only. Shapes follow
 * the server's own OpenAPI document (`GET /openapi.json`, opencode v2.x).
 * - The `Normalized*` types are the version-independent model used by the UI.
 */

// ---------------------------------------------------------------------------
// V2 API
// ---------------------------------------------------------------------------

/** `GET /api/info` */
export interface ServerInfo {
    version: string
    pid: number
    hostname?: string
    urls: string[]
    paths: Record<string, string>
    capabilities?: Record<string, unknown>
}

export interface V2ModelRef {
    id: string
    providerID: string
    variant?: string
}

export interface V2Tokens {
    input: number
    output: number
    reasoning: number
    cache: { read: number; write: number }
}

export type V2SessionOutcome = 'succeeded' | 'failed' | 'interrupted'

export interface V2SessionInfo {
    id: string
    parentID?: string
    projectID: string
    agent?: string
    model?: V2ModelRef
    title?: string
    location: { directory: string }
    subpath?: string
    cost: number
    tokens: V2Tokens
    outcome?: V2SessionOutcome
    time: {
        created: number
        updated: number
        busy?: number
        idle?: number
        viewed?: number
        archived?: number
    }
    metadata?: Record<string, unknown>
}

export interface V2Cursor {
    previous?: string | null
    next?: string | null
}

/** `GET /api/session` */
export interface V2SessionsResponse {
    data: V2SessionInfo[]
    cursor: V2Cursor
}

/** `POST /api/session` */
export interface V2SessionCreateResponse {
    data: V2SessionInfo
}

export interface V2StructuredError {
    type: string
    message: string
    status?: number
}

export interface V2ToolTextContent {
    type: 'text'
    text: string
}

export interface V2ToolFileContent {
    type: 'file'
    [key: string]: unknown
}

export type V2ToolContent = V2ToolTextContent | V2ToolFileContent

export type V2ToolState =
    | { status: 'streaming'; input?: unknown; [key: string]: unknown }
    | { status: 'running'; input: unknown; metadata?: Record<string, unknown> }
    | { status: 'completed'; input: unknown; content: V2ToolContent[]; metadata?: Record<string, unknown> }
    | {
          status: 'error'
          input: unknown
          error: V2StructuredError
          content?: V2ToolContent[]
          metadata?: Record<string, unknown>
      }

export interface V2AssistantText {
    type: 'text'
    text: string
}

export interface V2AssistantReasoning {
    type: 'reasoning'
    text: string
    time?: { created: number; completed?: number }
}

export interface V2AssistantTool {
    type: 'tool'
    id: string
    name: string
    executed?: boolean
    state: V2ToolState
    time: { created: number; ran?: number; completed?: number }
}

export type AssistantContent = V2AssistantText | V2AssistantReasoning | V2AssistantTool

interface V2MessageBase {
    id: string
    metadata?: Record<string, unknown>
    time: { created: number; completed?: number }
}

export interface V2UserMessage extends V2MessageBase {
    type: 'user'
    text: string
    files?: unknown[]
    agents?: unknown[]
    skills?: unknown[]
}

export interface V2AssistantMessage extends V2MessageBase {
    type: 'assistant'
    agent?: string
    model?: V2ModelRef
    content: AssistantContent[]
    finish?: 'stop' | 'length' | 'tool-calls' | 'content-filter' | 'error' | 'unknown'
    error?: V2StructuredError
    time: { created: number; firstToken?: number; streamed?: number; completed?: number }
}

export interface V2SyntheticMessage extends V2MessageBase {
    type: 'synthetic'
    text: string
    description?: string
}

export interface V2SystemMessage extends V2MessageBase {
    type: 'system'
    text: string
    description?: string
}

export interface V2SkillMessage extends V2MessageBase {
    type: 'skill'
    skill: string
    name: string
    text: string
}

export interface V2ShellMessage extends V2MessageBase {
    type: 'shell'
    shellID: string
    command: string
    status: 'running' | 'exited' | 'timeout' | 'killed'
    exit?: number | string
    output?: { output: string; cursor: number; size: number; truncated: boolean }
}

export interface V2CompactionMessage extends V2MessageBase {
    type: 'compaction'
    [key: string]: unknown
}

export interface V2IdleMessage extends V2MessageBase {
    type: 'idle'
    outcome: V2SessionOutcome
    error?: V2StructuredError
}

export interface V2AgentSwitchedMessage extends V2MessageBase {
    type: 'agent-switched'
    agent: string
    previous?: string
}

export interface V2ModelSwitchedMessage extends V2MessageBase {
    type: 'model-switched'
    model?: V2ModelRef
    [key: string]: unknown
}

export interface V2LocationSwitchedMessage extends V2MessageBase {
    type: 'location-switched'
    [key: string]: unknown
}

export type V2SessionMessage =
    | V2UserMessage
    | V2AssistantMessage
    | V2SyntheticMessage
    | V2SystemMessage
    | V2SkillMessage
    | V2ShellMessage
    | V2CompactionMessage
    | V2IdleMessage
    | V2AgentSwitchedMessage
    | V2ModelSwitchedMessage
    | V2LocationSwitchedMessage

export type V2SessionMessageType = V2SessionMessage['type']

/** `GET /api/session/{id}/message` */
export interface V2MessagesResponse {
    data: V2SessionMessage[]
    cursor: V2Cursor
}

export type V2Delivery = Record<string, unknown>

/** `POST /api/session/{id}/prompt` */
export interface V2PromptBody {
    text: string
    id?: string
    files?: unknown[]
    agents?: unknown[]
    skills?: unknown[]
    metadata?: Record<string, unknown>
    delivery?: V2Delivery | null
    resume?: boolean | null
}

/** `POST /api/session/{id}/prompt` response (`Session.Inbox.User`). */
export interface V2PromptResponse {
    data: {
        id: string
        sessionID: string
        type: 'user'
        time: { created: number }
        [key: string]: unknown
    }
}

/** `POST /api/session/{id}/command` (204 No Content) */
export interface V2CommandBody {
    name: string
    /** The command's arguments. */
    text: string
    files?: unknown[]
    delivery?: V2Delivery | null
}

export interface V2CommandInfo {
    name: string
    description?: string
}

/** `GET /api/command` */
export interface V2CommandsResponse {
    location: { directory: string }
    data: V2CommandInfo[]
}

/** `POST /api/session/{id}/interrupt` */
export interface V2InterruptResponse {
    interrupted: boolean
}

/** `GET /api/session/active` */
export interface V2ActiveSessionsResponse {
    data: Record<string, { type: 'running' }>
}

export interface V2LocationRef {
    directory: string
    [key: string]: unknown
}

export type PermissionDecision = 'once' | 'always' | 'reject'

export interface V2PermissionSource {
    type: 'tool'
    messageID: string
    id: string
}

/** A pending permission request (`permission.asked` payload / `GET /api/permission/request` item). */
export interface V2PermissionRequest {
    id: string
    sessionID: string
    action: string
    resources: string[]
    /** Patterns persisted when replying `always`. */
    save?: string[]
    metadata?: Record<string, unknown>
    source?: V2PermissionSource
    message?: string
}

/** `GET /api/permission/request` */
export interface V2PermissionRequestsResponse {
    location?: V2LocationRef
    data: V2PermissionRequest[]
}

/** `POST /api/session/{sessionID}/permission/{requestID}/reply` */
export interface V2PermissionReplyBody {
    decision: PermissionDecision
    message?: string
}

/** Payload of each `data:` line on `GET /api/event`. */
export interface V2Event {
    id: string
    type: string
    created?: number
    data: Record<string, unknown>
    location?: unknown
    metadata?: Record<string, unknown>
}

/** Error body (e.g. `{"_tag":"UnauthorizedError","message":"Authentication required"}`). */
export interface V2ApiError {
    _tag: string
    message: string
}

// ---------------------------------------------------------------------------
// Normalized (UI) model
// ---------------------------------------------------------------------------

export interface ConnectionSettings {
    serverUrl: string
    /** Basic auth password (the username is always `opencode`). */
    password: string
    maxContextLength: number
}

export type ConnectionErrorKind = 'auth' | 'cors' | 'network' | 'starting' | 'unknown'

export interface ConnectionState {
    status: 'idle' | 'connecting' | 'connected' | 'error'
    serverVersion?: string
    errorKind?: ConnectionErrorKind
    errorMessage?: string
}

export interface NormalizedSession {
    id: string
    title?: string
    directory?: string
    createdAt: number
    updatedAt: number
}

export type NormalizedRole = 'user' | 'assistant' | 'system'

export type NormalizedPart =
    | { type: 'text'; text: string }
    | { type: 'reasoning'; text: string }
    | {
          type: 'tool'
          id: string
          name: string
          status: 'pending' | 'running' | 'completed' | 'error'
          input?: unknown
          output?: string
          error?: string
      }
    | { type: 'error'; message: string }

export interface NormalizedMessage {
    id: string
    role: NormalizedRole
    /** Optional sub-label (e.g. "synthetic", "shell", "idle"). */
    label?: string
    createdAt: number
    parts: NormalizedPart[]
    /** True for client-side optimistic messages not yet confirmed by the server. */
    pending?: boolean
    /** True while text is still streaming in. */
    streaming?: boolean
}

export interface NormalizedCommand {
    /** Command name without the leading `/`. */
    name: string
    description?: string
}

export type NormalizedEvent =
    | { kind: 'connected' }
    | { kind: 'busy'; sessionID: string }
    | { kind: 'idle'; sessionID: string; outcome?: 'succeeded' | 'failed' | 'interrupted'; error?: string }
    | { kind: 'text-delta'; sessionID: string; messageID: string; ordinal: number; delta: string }
    | { kind: 'text-ended'; sessionID: string; messageID: string; ordinal: number; text: string }
    | { kind: 'message-updated'; sessionID: string }
    | { kind: 'sessions-changed'; sessionID?: string }
    | { kind: 'permission-asked'; request: V2PermissionRequest }
    | { kind: 'permission-replied'; sessionID: string; requestID: string; reply?: PermissionDecision }

export interface PageContext {
    title: string
    url: string
    selectedText: string
    bodyText: string
    truncated: boolean
}

export type ContextMode = 'none' | 'full' | 'selection'
