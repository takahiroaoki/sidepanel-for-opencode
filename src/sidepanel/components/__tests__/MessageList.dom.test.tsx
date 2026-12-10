import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageList } from '@/sidepanel/components/MessageList'
import type { NormalizedMessage } from '@/types/opencode'

const msg = (id: string, text: string, extra: Partial<NormalizedMessage> = {}): NormalizedMessage => ({
    id,
    role: 'user',
    createdAt: 1,
    parts: [{ type: 'text', text }],
    ...extra,
})

function renderList(overrides: Partial<ComponentProps<typeof MessageList>> = {}) {
    const props: ComponentProps<typeof MessageList> = {
        messages: [],
        loading: false,
        busy: false,
        sessionId: 's1',
        emptyHint: 'No messages yet.',
        ...overrides,
    }
    const view = render(<MessageList {...props} />)
    return { props, ...view }
}

/** jsdom has no layout: fake the scroll geometry of the log element. */
function setScrollGeometry(el: HTMLElement, { scrollHeight, clientHeight, scrollTop }: Record<string, number>) {
    Object.defineProperty(el, 'scrollHeight', { value: scrollHeight, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: clientHeight, configurable: true })
    Object.defineProperty(el, 'scrollTop', { value: scrollTop, configurable: true, writable: true })
}

describe('MessageList', () => {
    const scrollTo = vi.fn()

    beforeEach(() => {
        scrollTo.mockReset()
        // Not implemented by jsdom.
        Element.prototype.scrollTo = scrollTo as unknown as typeof Element.prototype.scrollTo
    })

    afterEach(() => {
        Reflect.deleteProperty(Element.prototype, 'scrollTo')
    })

    it('shows the empty hint when there are no messages', () => {
        renderList()
        expect(screen.getByRole('log')).toHaveTextContent('No messages yet.')
    })

    it('shows "Loading…" instead of the hint while loading', () => {
        renderList({ loading: true })
        expect(screen.getByRole('log')).toHaveTextContent('Loading…')
        expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument()
    })

    it('renders every message in order', () => {
        renderList({ messages: [msg('1', 'first'), msg('2', 'second', { role: 'assistant' })] })
        const articles = screen.getAllByRole('article')
        expect(articles).toHaveLength(2)
        expect(articles[0]).toHaveTextContent('first')
        expect(articles[1]).toHaveTextContent('second')
        expect(screen.queryByText('No messages yet.')).not.toBeInTheDocument()
    })

    it('shows a progress line while busy, unless an assistant reply is already streaming', () => {
        const { rerender, props } = renderList({ busy: true, messages: [msg('1', 'question')] })
        expect(screen.getByText('Generating response…')).toBeInTheDocument()
        expect(screen.getByRole('log')).toHaveAttribute('aria-busy', 'true')

        rerender(
            <MessageList
                {...props}
                messages={[msg('1', 'question'), msg('2', 'partial', { role: 'assistant', streaming: true })]}
            />,
        )
        expect(screen.queryByText('Generating response…')).not.toBeInTheDocument()

        rerender(<MessageList {...props} busy={false} messages={[msg('1', 'question')]} />)
        expect(screen.queryByText('Generating response…')).not.toBeInTheDocument()
    })

    it('follows new content while the user is at the bottom', () => {
        const { rerender, props } = renderList({ messages: [msg('1', 'a')] })
        expect(scrollTo).toHaveBeenCalled()
        scrollTo.mockClear()

        rerender(<MessageList {...props} messages={[msg('1', 'a'), msg('2', 'b')]} />)
        expect(scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), behavior: 'auto' })
    })

    it('stops following once the user scrolls up and offers a jump button', async () => {
        const { rerender, props } = renderList({ messages: [msg('1', 'a')] })
        const log = screen.getByRole('log')
        setScrollGeometry(log, { scrollHeight: 2000, clientHeight: 500, scrollTop: 100 })
        fireEvent.scroll(log)

        const jump = screen.getByRole('button', { name: 'Jump to latest' })
        scrollTo.mockClear()
        rerender(<MessageList {...props} messages={[msg('1', 'a'), msg('2', 'b')]} />)
        expect(scrollTo).not.toHaveBeenCalled()

        await userEvent.setup().click(jump)
        expect(scrollTo).toHaveBeenCalledWith({ top: 2000, behavior: 'smooth' })
    })

    it('hides the jump button again when the user returns near the bottom', () => {
        renderList({ messages: [msg('1', 'a')] })
        const log = screen.getByRole('log')
        setScrollGeometry(log, { scrollHeight: 2000, clientHeight: 500, scrollTop: 100 })
        fireEvent.scroll(log)
        expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument()

        setScrollGeometry(log, { scrollHeight: 2000, clientHeight: 500, scrollTop: 1450 }) // 50px from bottom
        fireEvent.scroll(log)
        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
    })

    it('jumps to the bottom again when switching sessions', () => {
        const { rerender, props } = renderList({ messages: [msg('1', 'a')] })
        const log = screen.getByRole('log')
        setScrollGeometry(log, { scrollHeight: 2000, clientHeight: 500, scrollTop: 100 })
        fireEvent.scroll(log)
        expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeInTheDocument()

        // Like the app: the view is cleared on switch, then the new history arrives.
        rerender(<MessageList {...props} sessionId="s2" messages={[]} />)
        expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

        scrollTo.mockClear()
        rerender(<MessageList {...props} sessionId="s2" messages={[msg('9', 'other session')]} />)
        expect(scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), behavior: 'auto' })
    })
})
