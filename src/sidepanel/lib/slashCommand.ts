import type { NormalizedCommand } from '../../types/opencode'

export interface ParsedSlashCommand {
    /** Command name without the leading `/`. */
    name: string
    /** Everything after the first whitespace (trimmed). */
    args: string
}

/** Strips leading `/` characters and surrounding whitespace: "/review" -> "review". */
export function normalizeCommandName(name: string): string {
    return name.trim().replace(/^\/+/, '')
}

const COMMAND_RE = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/

/**
 * Parses `/name args...` into `{ name, args }`. Returns `null` for normal text.
 *
 * - The input must start with `/` (leading whitespace is ignored).
 * - `/ foo`, `//foo`, `/usr/bin ...` (path-like) are not commands.
 * - When `knownCommands` is given, unknown names are treated as normal text.
 */
export function parseSlashCommand(
    input: string,
    knownCommands?: readonly Pick<NormalizedCommand, 'name'>[],
): ParsedSlashCommand | null {
    const match = COMMAND_RE.exec(input.trimStart())
    if (!match) return null
    const name = match[1]
    const args = (match[2] ?? '').trim()
    if (knownCommands && !knownCommands.some((c) => normalizeCommandName(c.name) === name)) {
        return null
    }
    return { name, args }
}

/**
 * While the user is typing the command name (`/rev`, no whitespace yet),
 * returns the partial name ("rev"). Otherwise `null`.
 */
export function getSlashQuery(input: string): string | null {
    const match = /^\/([^\s/]*)$/.exec(input)
    return match ? match[1] : null
}

/** Prefix matches first, then substring matches; case-insensitive. */
export function filterCommands<T extends Pick<NormalizedCommand, 'name'>>(commands: readonly T[], query: string): T[] {
    const q = query.toLowerCase()
    const prefix: T[] = []
    const contains: T[] = []
    for (const c of commands) {
        const name = normalizeCommandName(c.name).toLowerCase()
        if (name.startsWith(q)) prefix.push(c)
        else if (name.includes(q)) contains.push(c)
    }
    return [...prefix, ...contains]
}
