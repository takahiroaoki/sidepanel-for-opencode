import type { ContextMode, PageContext } from '../../types/opencode'

export const DEFAULT_MAX_CONTEXT_LENGTH = 30_000

export class PageContextError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'PageContextError'
    }
}

const RESTRICTED_PREFIXES = [
    'chrome://',
    'chrome-extension://',
    'chrome-search://',
    'chrome-untrusted://',
    'devtools://',
    'edge://',
    'brave://',
    'opera://',
    'vivaldi://',
    'about:',
    'view-source:',
    'https://chrome.google.com/webstore',
    'https://chromewebstore.google.com',
    'https://microsoftedge.microsoft.com/addons',
]

/** URLs where Chrome never allows script injection. */
export function isRestrictedUrl(url: string | undefined): boolean {
    if (!url) return false
    const lower = url.toLowerCase()
    return RESTRICTED_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

export function truncateText(text: string, maxLength: number): { text: string; truncated: boolean } {
    const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : DEFAULT_MAX_CONTEXT_LENGTH
    if (text.length <= limit) return { text, truncated: false }
    return { text: text.slice(0, limit), truncated: true }
}

/** Collapses runs of blank lines / trailing spaces produced by innerText. */
export function compactWhitespace(text: string): string {
    return text
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

interface RawPage {
    title: string
    url: string
    selectedText: string
    bodyText: string
}

/**
 * Executed inside the target page via chrome.scripting.executeScript.
 * Must be self-contained (no closures / imports).
 */
function extractFromPage(): RawPage {
    return {
        title: document.title,
        url: location.href,
        selectedText: window.getSelection()?.toString() ?? '',
        // biome-ignore lint/performance/useDomNodeTextContent: innerText intentionally returns the rendered (visible) text
        bodyText: document.body?.innerText ?? '',
    }
}

/** Maps chrome.scripting errors to actionable messages (exported for tests). */
export function friendlyInjectionError(error: unknown, url?: string): PageContextError {
    const message = error instanceof Error ? error.message : String(error)
    if (/cannot access a chrome|chrome:\/\/|extensions gallery|cannot be scripted|chrome-extension/i.test(message)) {
        return new PageContextError(
            'This page (a browser-internal page, the Web Store, etc.) cannot be read. Run on a regular web page, or turn off “Attach page content”.',
        )
    }
    // Checked before the generic permission branch: file:// errors also say "Cannot access contents of url".
    if (/file:\/\//i.test(message) || url?.startsWith('file://')) {
        return new PageContextError(
            'To read local files, turn on “Allow access to file URLs” in the extension details.',
        )
    }
    if (/cannot access contents of|permission|host/i.test(message)) {
        return new PageContextError(
            `Access to this page${url ? ` (${url})` : ''} is not allowed. ` +
                'In chrome://extensions, open this extension’s “Details” and set “Site access” to “On all sites”. ' +
                'If it is restricted to “On click”, clicking the extension icon in the toolbar on this tab grants temporary access.',
        )
    }
    return new PageContextError(`Failed to read page content: ${message}`)
}

/** Extracts title / URL / selection / body text from the active tab. */
export async function getActivePageContext(maxLength: number = DEFAULT_MAX_CONTEXT_LENGTH): Promise<PageContext> {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new PageContextError('No active tab found.')
    if (isRestrictedUrl(tab.url)) {
        throw new PageContextError(
            `This page (${tab.url}) cannot be read due to browser restrictions. Run on a regular web page, or turn off “Attach page content”.`,
        )
    }

    let raw: RawPage | undefined
    try {
        const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractFromPage })
        raw = results[0]?.result as RawPage | undefined
    } catch (error) {
        throw friendlyInjectionError(error, tab.url)
    }
    if (!raw) throw new PageContextError('Could not read page content (empty result).')

    const body = truncateText(compactWhitespace(raw.bodyText), maxLength)
    const selection = truncateText(raw.selectedText.trim(), maxLength)
    return {
        title: raw.title || tab.title || '',
        url: raw.url || tab.url || '',
        selectedText: selection.text,
        bodyText: body.text,
        truncated: body.truncated || selection.truncated,
    }
}

/** Returns a backtick fence longer than any backtick run inside `text`. */
export function fenceFor(text: string): string {
    const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length))
    return '`'.repeat(Math.max(3, longest + 1))
}

function codeBlock(text: string): string {
    const fence = fenceFor(text)
    return `${fence}text\n${text}\n${fence}`
}

/**
 * Combines the user's message with page context as Markdown.
 * - `none`: user text only.
 * - `full`: title, URL, selection (if any) and page body.
 * - `selection`: title, URL and the selected text only.
 */
export function buildPromptWithContext(userText: string, context: PageContext | null, mode: ContextMode): string {
    const text = userText.trim()
    if (mode === 'none' || !context) return text

    const lines: string[] = [
        text,
        '',
        '---',
        '',
        '## Current Web Page',
        '',
        `- Title: ${context.title || '(untitled)'}`,
        `- URL: ${context.url}`,
    ]

    const selection = context.selectedText.trim()
    if (mode === 'selection') {
        lines.push('', '### Selected Text', '')
        lines.push(selection ? codeBlock(selection) : '(No text selected)')
    } else {
        if (selection) lines.push('', '### Selected Text', '', codeBlock(selection))
        lines.push('', `### Page Body${context.truncated ? ' (truncated at the character limit)' : ''}`, '')
        lines.push(context.bodyText ? codeBlock(context.bodyText) : '(No body text)')
    }
    return lines.join('\n')
}
