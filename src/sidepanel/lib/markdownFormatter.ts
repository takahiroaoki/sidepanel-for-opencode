/**
 * Minimal, safe Markdown structuring.
 * Produces plain data that React renders as elements (never HTML strings).
 */

export type MdBlock = { type: 'text'; text: string } | { type: 'code'; lang: string; code: string; closed: boolean }

export type MdInline =
    | { type: 'text'; text: string }
    | { type: 'code'; text: string }
    | { type: 'bold'; text: string }
    | { type: 'link'; text: string; href: string }

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/

/** Splits Markdown into text blocks and fenced code blocks. Unclosed fences (while streaming) run to the end. */
export function parseMarkdownBlocks(source: string): MdBlock[] {
    const lines = source.replace(/\r\n?/g, '\n').split('\n')
    const blocks: MdBlock[] = []
    let text: string[] = []

    const flushText = () => {
        const joined = text.join('\n')
        if (joined.trim() !== '') blocks.push({ type: 'text', text: joined.replace(/^\n+|\n+$/g, '') })
        text = []
    }

    for (let i = 0; i < lines.length; i++) {
        const open = FENCE_OPEN.exec(lines[i])
        if (!open) {
            text.push(lines[i])
            continue
        }
        flushText()
        const fence = open[1]
        const fenceChar = fence[0]
        const closeRe = new RegExp(`^ {0,3}\\${fenceChar}{${fence.length},}\\s*$`)
        const code: string[] = []
        let closed = false
        i++
        for (; i < lines.length; i++) {
            if (closeRe.test(lines[i])) {
                closed = true
                break
            }
            code.push(lines[i])
        }
        blocks.push({ type: 'code', lang: open[2] ?? '', code: code.join('\n'), closed })
    }
    flushText()
    return blocks
}

/** Only http(s) / mailto links are rendered as anchors. */
export function isSafeHref(href: string): boolean {
    return /^(https?:|mailto:)/i.test(href.trim())
}

const INLINE_RE =
    /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g

/** Parses inline code, **bold**, [links](url) and bare URLs. */
export function parseInline(text: string): MdInline[] {
    const out: MdInline[] = []
    let last = 0
    const pushText = (t: string) => {
        if (!t) return
        const prev = out[out.length - 1]
        if (prev?.type === 'text') prev.text += t
        else out.push({ type: 'text', text: t })
    }
    for (const m of text.matchAll(INLINE_RE)) {
        const index = m.index ?? 0
        pushText(text.slice(last, index))
        if (m[1] !== undefined) {
            out.push({ type: 'code', text: m[2].replace(/^ (.*) $/s, '$1') })
        } else if (m[3] !== undefined) {
            out.push({ type: 'bold', text: m[3] })
        } else if (m[4] !== undefined && m[5] !== undefined) {
            if (isSafeHref(m[5])) out.push({ type: 'link', text: m[4], href: m[5] })
            else pushText(m[0])
        } else if (m[6] !== undefined) {
            out.push({ type: 'link', text: m[6], href: m[6] })
        }
        last = index + m[0].length
    }
    pushText(text.slice(last))
    return out
}
