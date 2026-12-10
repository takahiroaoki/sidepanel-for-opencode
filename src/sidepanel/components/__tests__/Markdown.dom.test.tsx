import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from '@/sidepanel/components/Markdown'

describe('Markdown', () => {
    it('renders http(s) links as anchors that open safely in a new tab', () => {
        render(<Markdown source="See [the docs](https://example.com/docs?a=1) now" />)
        const link = screen.getByRole('link', { name: 'the docs' })
        expect(link).toHaveAttribute('href', 'https://example.com/docs?a=1')
        expect(link).toHaveAttribute('target', '_blank')
        expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    })

    it('allows mailto links', () => {
        render(<Markdown source="[mail me](mailto:me@example.com)" />)
        expect(screen.getByRole('link', { name: 'mail me' })).toHaveAttribute('href', 'mailto:me@example.com')
    })

    it.each([
        ['javascript:', '[click](javascript:alert(1))'],
        ['data:', '[click](data:text/html;base64,PHNjcmlwdD4=)'],
        ['vbscript:', '[click](vbscript:msgbox(1))'],
        ['file:', '[click](file:///etc/passwd)'],
        ['relative', '[click](/relative/path)'],
    ])('does not create an anchor for %s URLs', (_name, source) => {
        const { container } = render(<Markdown source={source} />)
        expect(screen.queryByRole('link')).not.toBeInTheDocument()
        expect(container.querySelector('a')).toBeNull()
        // The original text is still visible to the user.
        expect(container).toHaveTextContent('click')
    })

    it('turns bare URLs into links without swallowing trailing punctuation', () => {
        render(<Markdown source="Visit https://example.com/path, then relax." />)
        const link = screen.getByRole('link')
        expect(link).toHaveAttribute('href', 'https://example.com/path')
        expect(link).toHaveTextContent('https://example.com/path')
    })

    it('renders raw HTML as inert text (no elements are created)', () => {
        const { container } = render(
            <Markdown source={'<img src=x onerror="alert(1)"><script>alert(2)</script> <b>not bold</b>'} />,
        )
        expect(container.querySelector('img')).toBeNull()
        expect(container.querySelector('script')).toBeNull()
        expect(container.querySelector('b')).toBeNull()
        expect(container).toHaveTextContent('<img src=x onerror="alert(1)"><script>alert(2)</script> <b>not bold</b>')
    })

    it('renders inline code and bold text', () => {
        const { container } = render(<Markdown source="Use `npm test` and **be careful**" />)
        expect(container.querySelector('code')).toHaveTextContent('npm test')
        expect(container.querySelector('strong')).toHaveTextContent('be careful')
    })

    it('renders heading lines emphasized with their level', () => {
        const { container } = render(<Markdown source={'## Title\nbody'} />)
        const heading = container.querySelector('[data-level]')
        expect(heading).toHaveAttribute('data-level', '2')
        expect(heading).toHaveTextContent('Title')
        expect(heading).not.toHaveTextContent('##')
    })

    it('renders fenced code blocks verbatim with a language label and a copy button', () => {
        const { container } = render(<Markdown source={'Before\n```ts\nconst a = "<div>"\n  indented\n```\nAfter'} />)
        const pre = container.querySelector('pre')
        expect(pre).toHaveTextContent('const a = "<div>" indented')
        expect(pre?.textContent).toBe('const a = "<div>"\n  indented')
        expect(screen.getByText('ts')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
        expect(container).toHaveTextContent('Before')
        expect(container).toHaveTextContent('After')
        // Markup inside code is not interpreted.
        expect(container.querySelector('pre div')).toBeNull()
    })

    it('labels code blocks without a language as "text"', () => {
        render(<Markdown source={'```\nplain\n```'} />)
        expect(screen.getByText('text')).toBeInTheDocument()
    })

    it('marks an unclosed fence (still streaming) with an ellipsis', () => {
        const { container, rerender } = render(<Markdown source={'```js\nconsole.log(1)'} />)
        const header = container.querySelector('pre')?.previousElementSibling as HTMLElement
        expect(within(header).getByText('…')).toBeInTheDocument()

        rerender(<Markdown source={'```js\nconsole.log(1)\n```'} />)
        const closedHeader = container.querySelector('pre')?.previousElementSibling as HTMLElement
        expect(within(closedHeader).queryByText('…')).not.toBeInTheDocument()
    })

    it('renders nothing visible for an empty source', () => {
        const { container } = render(<Markdown source="" />)
        expect(container).toHaveTextContent('')
        expect(container.querySelector('pre')).toBeNull()
    })
})
