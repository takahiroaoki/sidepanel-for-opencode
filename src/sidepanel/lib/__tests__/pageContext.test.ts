import { describe, expect, it } from 'vitest'
import {
    buildPromptWithContext,
    compactWhitespace,
    fenceFor,
    friendlyInjectionError,
    isRestrictedUrl,
    PageContextError,
    truncateText,
} from '@/sidepanel/lib/pageContext'
import type { PageContext } from '@/types/opencode'

const ctx: PageContext = {
    title: 'Example Page',
    url: 'https://example.com/a',
    selectedText: 'selected words',
    bodyText: 'Body line 1\nBody line 2',
    truncated: false,
}

describe('truncateText', () => {
    it('keeps short text', () => {
        expect(truncateText('abc', 5)).toEqual({ text: 'abc', truncated: false })
        expect(truncateText('abcde', 5)).toEqual({ text: 'abcde', truncated: false })
    })

    it('trims to maxLength and flags truncation', () => {
        expect(truncateText('abcdef', 4)).toEqual({ text: 'abcd', truncated: true })
    })

    it('falls back to default for invalid limits', () => {
        const long = 'x'.repeat(30_001)
        expect(truncateText(long, 0)).toEqual({ text: 'x'.repeat(30_000), truncated: true })
        expect(truncateText(long, Number.NaN).text).toHaveLength(30_000)
    })
})

describe('compactWhitespace', () => {
    it('collapses blank lines and trailing spaces', () => {
        expect(compactWhitespace('  a  \r\n\r\n\r\n\nb\t\n')).toBe('a\n\nb')
    })
})

describe('isRestrictedUrl', () => {
    it('detects browser-internal pages', () => {
        for (const url of [
            'chrome://extensions',
            'edge://settings',
            'chrome-extension://abc/x.html',
            'about:blank',
            'https://chromewebstore.google.com/detail/x',
        ]) {
            expect(isRestrictedUrl(url)).toBe(true)
        }
        expect(isRestrictedUrl('https://example.com')).toBe(false)
        expect(isRestrictedUrl(undefined)).toBe(false)
    })
})

describe('buildPromptWithContext', () => {
    it('mode none returns only the user text', () => {
        expect(buildPromptWithContext('  hello  ', ctx, 'none')).toBe('hello')
    })

    it('null context returns only the user text', () => {
        expect(buildPromptWithContext('hello', null, 'full')).toBe('hello')
    })

    it('mode full includes title, URL, selection and body as Markdown', () => {
        const out = buildPromptWithContext('Summarize this', ctx, 'full')
        expect(out.startsWith('Summarize this\n\n---\n')).toBe(true)
        expect(out).toContain('## Current Web Page')
        expect(out).toContain('- Title: Example Page')
        expect(out).toContain('- URL: https://example.com/a')
        expect(out).toContain('### Selected Text\n\n```text\nselected words\n```')
        expect(out).toContain('### Page Body\n\n```text\nBody line 1\nBody line 2\n```')
        expect(out).not.toContain('truncated')
    })

    it('mode full marks truncated bodies and omits empty selections', () => {
        const out = buildPromptWithContext('Q', { ...ctx, selectedText: '', truncated: true }, 'full')
        expect(out).not.toContain('### Selected Text')
        expect(out).toContain('### Page Body (truncated at the character limit)')
    })

    it('mode selection includes only the selection (no body)', () => {
        const out = buildPromptWithContext('Explain', ctx, 'selection')
        expect(out).toContain('- Title: Example Page')
        expect(out).toContain('```text\nselected words\n```')
        expect(out).not.toContain('Body line 1')
        expect(out).not.toContain('### Page Body')
    })

    it('mode selection with no selection says so', () => {
        const out = buildPromptWithContext('Explain', { ...ctx, selectedText: '   ' }, 'selection')
        expect(out).toContain('(No text selected)')
    })

    it('uses a longer fence when content contains backticks', () => {
        const body = 'code:\n```js\nx\n```'
        expect(fenceFor(body)).toBe('````')
        const out = buildPromptWithContext('Q', { ...ctx, selectedText: '', bodyText: body }, 'full')
        expect(out).toContain('````text\ncode:\n```js\nx\n```\n````')
    })
})

describe('friendlyInjectionError', () => {
    it('guides to site access settings on permission errors', () => {
        const err = friendlyInjectionError(
            new Error(
                'Cannot access contents of url "https://example.com/". Extension manifest must request permission to access this host.',
            ),
            'https://example.com/',
        )
        expect(err).toBeInstanceOf(PageContextError)
        expect(err.message).toContain('Site access')
        expect(err.message).toContain('https://example.com/')
        expect(err.message).toContain('extension icon')
    })

    it('reports file:// access before the generic permission message', () => {
        const err = friendlyInjectionError(
            new Error('Cannot access contents of url "file:///tmp/a.html".'),
            'file:///tmp/a.html',
        )
        expect(err.message).toContain('Allow access to file URLs')
    })

    it('reports browser-internal pages', () => {
        expect(friendlyInjectionError(new Error('Cannot access a chrome:// URL')).message).toContain(
            'browser-internal page',
        )
    })

    it('falls back to the raw message', () => {
        expect(friendlyInjectionError(new Error('boom')).message).toBe('Failed to read page content: boom')
    })
})
