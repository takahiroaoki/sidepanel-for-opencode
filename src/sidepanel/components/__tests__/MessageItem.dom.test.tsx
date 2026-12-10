import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MessageItem } from '@/sidepanel/components/MessageItem'
import type { NormalizedMessage, NormalizedPart } from '@/types/opencode'

const message = (parts: NormalizedPart[], extra: Partial<NormalizedMessage> = {}): NormalizedMessage => ({
    id: 'm1',
    role: 'assistant',
    createdAt: 1,
    parts,
    ...extra,
})

describe('MessageItem', () => {
    it.each([
        ['user', 'You'],
        ['assistant', 'Assistant'],
        ['system', 'System'],
    ] as const)('labels %s messages as "%s"', (role, label) => {
        render(<MessageItem message={message([{ type: 'text', text: 'hi' }], { role })} />)
        expect(screen.getByText(label)).toBeInTheDocument()
    })

    it('renders text parts as Markdown and skips empty ones', () => {
        render(
            <MessageItem
                message={message([
                    { type: 'text', text: 'Hello **world**' },
                    { type: 'text', text: '' },
                ])}
            />,
        )
        expect(screen.getByText('world').tagName).toBe('STRONG')
    })

    it('shows the optional label and the "sending…" marker for pending messages', () => {
        render(
            <MessageItem
                message={message([{ type: 'text', text: 'x' }], { role: 'user', label: 'shell', pending: true })}
            />,
        )
        expect(screen.getByText('shell')).toBeInTheDocument()
        expect(screen.getByText('sending…')).toBeInTheDocument()
    })

    it('shows a generating indicator and a placeholder while streaming without text', () => {
        render(<MessageItem message={message([], { streaming: true })} />)
        expect(screen.getByRole('img', { name: 'Generating' })).toBeInTheDocument()
        expect(screen.getByText('…')).toBeInTheDocument()
    })

    it('does not show the generating indicator for finished messages', () => {
        render(<MessageItem message={message([{ type: 'text', text: 'done' }])} />)
        expect(screen.queryByRole('img', { name: 'Generating' })).not.toBeInTheDocument()
    })

    it('does not show the placeholder once any visible part exists', () => {
        render(
            <MessageItem
                message={message([{ type: 'tool', id: 't1', name: 'bash', status: 'running' }], { streaming: true })}
            />,
        )
        expect(screen.queryByText('…')).not.toBeInTheDocument()
    })

    it('renders error parts', () => {
        render(<MessageItem message={message([{ type: 'error', message: 'Rate limit exceeded' }])} />)
        expect(screen.getByText('Rate limit exceeded')).toBeInTheDocument()
    })

    describe('reasoning', () => {
        it('is collapsed by default, showing a one-line preview', () => {
            render(<MessageItem message={message([{ type: 'reasoning', text: 'First line\n\nsecond   line' }])} />)
            const details = screen.getByText('Thinking').closest('details')
            expect(details).not.toHaveAttribute('open')
            expect(
                within(details as HTMLElement).getByText('First line second line', { selector: 'span' }),
            ).toBeInTheDocument()
        })

        it('shows an ellipsis while still streaming and hides blank reasoning', () => {
            const { rerender } = render(
                <MessageItem message={message([{ type: 'reasoning', text: 'thinking' }], { streaming: true })} />,
            )
            expect(screen.getByText('Thinking…')).toBeInTheDocument()

            rerender(<MessageItem message={message([{ type: 'reasoning', text: '   \n ' }])} />)
            expect(screen.queryByText(/Thinking/)).not.toBeInTheDocument()
        })
    })

    describe('tool calls', () => {
        it('shows the tool name, a status indicator and a summary of the input', () => {
            render(
                <MessageItem
                    message={message([
                        {
                            type: 'tool',
                            id: 't1',
                            name: 'bash',
                            status: 'completed',
                            input: { command: 'npm test', timeout: 5 },
                        },
                    ])}
                />,
            )
            expect(screen.getByText('bash')).toBeInTheDocument()
            expect(screen.getByRole('img', { name: 'completed' })).toBeInTheDocument()
            expect(screen.getByText('npm test', { selector: 'span' })).toBeInTheDocument()
        })

        it('exposes input and output in the collapsible body', () => {
            const { container } = render(
                <MessageItem
                    message={message([
                        {
                            type: 'tool',
                            id: 't1',
                            name: 'read',
                            status: 'completed',
                            input: { filePath: '/a/b.ts' },
                            output: 'file contents',
                        },
                    ])}
                />,
            )
            const pres = [...container.querySelectorAll('pre')].map((p) => p.textContent)
            expect(pres).toEqual([JSON.stringify({ filePath: '/a/b.ts' }, null, 2), 'file contents'])
            expect(screen.getByText('/a/b.ts', { selector: 'span' })).toBeInTheDocument() // summary uses filePath
        })

        it('truncates very long output to 4000 characters', () => {
            const { container } = render(
                <MessageItem
                    message={message([
                        { type: 'tool', id: 't1', name: 'bash', status: 'completed', output: 'x'.repeat(5000) },
                    ])}
                />,
            )
            expect(container.querySelector('pre')?.textContent).toBe(`${'x'.repeat(4000)}\n…`)
        })

        it('shows the error text of failed tools and reflects their status', () => {
            render(
                <MessageItem
                    message={message([{ type: 'tool', id: 't1', name: 'bash', status: 'error', error: 'exit code 1' }])}
                />,
            )
            expect(screen.getByRole('img', { name: 'error' })).toBeInTheDocument()
            expect(screen.getByText('exit code 1')).toBeInTheDocument()
        })

        it('shows no summary for inputs without a recognizable field and renders no empty sections', () => {
            const { container } = render(
                <MessageItem
                    message={message([{ type: 'tool', id: 't1', name: 'custom', status: 'pending', input: { n: 1 } }])}
                />,
            )
            expect(container.querySelector('summary')?.textContent).toBe('custom')
            expect(screen.queryByText('output')).not.toBeInTheDocument()
        })
    })
})
