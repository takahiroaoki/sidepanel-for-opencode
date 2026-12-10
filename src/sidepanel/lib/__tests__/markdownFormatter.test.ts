import { describe, expect, it } from 'vitest'
import { isSafeHref, parseInline, parseMarkdownBlocks } from '@/sidepanel/lib/markdownFormatter'

describe('parseMarkdownBlocks', () => {
    it('splits text and fenced code blocks', () => {
        const src = 'Intro\n\n```ts\nconst a = 1\n```\nOutro'
        expect(parseMarkdownBlocks(src)).toEqual([
            { type: 'text', text: 'Intro' },
            { type: 'code', lang: 'ts', code: 'const a = 1', closed: true },
            { type: 'text', text: 'Outro' },
        ])
    })

    it('treats an unclosed fence (streaming) as code to the end', () => {
        expect(parseMarkdownBlocks('```py\nprint(1)')).toEqual([
            { type: 'code', lang: 'py', code: 'print(1)', closed: false },
        ])
    })

    it('requires the closing fence to be at least as long', () => {
        const blocks = parseMarkdownBlocks('````md\n```js\nx\n```\n````')
        expect(blocks).toEqual([{ type: 'code', lang: 'md', code: '```js\nx\n```', closed: true }])
    })

    it('keeps HTML as plain text', () => {
        expect(parseMarkdownBlocks('<img src=x onerror=alert(1)>')).toEqual([
            { type: 'text', text: '<img src=x onerror=alert(1)>' },
        ])
    })
})

describe('parseInline', () => {
    it('parses inline code, bold and links', () => {
        expect(parseInline('Use `npm i` and **bold** [docs](https://x.dev).')).toEqual([
            { type: 'text', text: 'Use ' },
            { type: 'code', text: 'npm i' },
            { type: 'text', text: ' and ' },
            { type: 'bold', text: 'bold' },
            { type: 'text', text: ' ' },
            { type: 'link', text: 'docs', href: 'https://x.dev' },
            { type: 'text', text: '.' },
        ])
    })

    it('does not linkify javascript: URLs', () => {
        expect(parseInline('[x](javascript:alert(1))')).toEqual([{ type: 'text', text: '[x](javascript:alert(1))' }])
        expect(isSafeHref('javascript:alert(1)')).toBe(false)
    })

    it('linkifies bare URLs without trailing punctuation', () => {
        expect(parseInline('see https://example.com/a.')).toEqual([
            { type: 'text', text: 'see ' },
            { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
            { type: 'text', text: '.' },
        ])
    })
})
