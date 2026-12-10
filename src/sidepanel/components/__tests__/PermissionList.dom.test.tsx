import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { PermissionList } from '@/sidepanel/components/PermissionList'
import type { V2PermissionRequest } from '@/types/opencode'

const request = (id: string, extra: Partial<V2PermissionRequest> = {}): V2PermissionRequest => ({
    id,
    sessionID: 'ses_current',
    action: 'bash',
    resources: ['npm test'],
    save: ['npm *'],
    ...extra,
})

function renderList(overrides: Partial<ComponentProps<typeof PermissionList>> = {}) {
    const props: ComponentProps<typeof PermissionList> = {
        permissions: [request('p1')],
        replying: {},
        errors: {},
        currentSessionId: 'ses_current',
        onReply: vi.fn(),
        ...overrides,
    }
    const view = render(<PermissionList {...props} />)
    return { props, ...view, user: userEvent.setup() }
}

describe('PermissionList', () => {
    it('renders nothing when there are no pending requests', () => {
        const { container } = renderList({ permissions: [] })
        expect(container).toBeEmptyDOMElement()
    })

    it('lists each request with its action, resources, message and the pending count', () => {
        renderList({
            permissions: [
                request('p1', { message: 'Run the test suite' }),
                request('p2', { action: 'edit', resources: ['a.ts', 'b.ts'], save: [] }),
            ],
        })

        const section = screen.getByRole('region', { name: 'Pending permission requests' })
        expect(within(section).getByText('Pending permission requests')).toBeInTheDocument()
        expect(within(section).getByText('2')).toBeInTheDocument()
        expect(screen.getByText('bash')).toBeInTheDocument()
        expect(screen.getByText('Run the test suite')).toBeInTheDocument()
        expect(screen.getByText('npm test')).toBeInTheDocument()
        expect(screen.getByText('a.ts')).toBeInTheDocument()
        expect(screen.getByText('b.ts')).toBeInTheDocument()
    })

    it('replies "once" with the request', async () => {
        const { user, props } = renderList()
        await user.click(screen.getByRole('button', { name: 'Allow once' }))
        expect(props.onReply).toHaveBeenCalledWith(props.permissions[0], 'once')
    })

    it('offers "Always allow" only when there is something to save, and shows the pattern', async () => {
        const { user, props } = renderList()
        expect(screen.getByText('npm *')).toBeInTheDocument()
        const always = screen.getByRole('button', { name: 'Always allow' })
        expect(always).toHaveAttribute('title', 'Always allow this pattern: npm *')

        await user.click(always)
        expect(props.onReply).toHaveBeenCalledWith(props.permissions[0], 'always')
    })

    it('hides "Always allow" when the request has no save patterns', () => {
        renderList({ permissions: [request('p1', { save: undefined })] })
        expect(screen.queryByRole('button', { name: 'Always allow' })).not.toBeInTheDocument()
        expect(screen.queryByText(/will save/)).not.toBeInTheDocument()
    })

    it('rejects with an optional reason through the inline form', async () => {
        const { user, props } = renderList()
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument()

        const toggle = screen.getByRole('button', { name: 'Reject…' })
        expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await user.click(toggle)
        expect(toggle).toHaveAttribute('aria-expanded', 'true')

        await user.type(screen.getByRole('textbox', { name: 'Reason for rejecting (optional)' }), 'too risky')
        await user.click(screen.getByRole('button', { name: 'Reject' }))

        expect(props.onReply).toHaveBeenCalledWith(props.permissions[0], 'reject', 'too risky')
    })

    it('rejects with an empty reason when none is typed (Enter submits the form)', async () => {
        const { user, props } = renderList()
        await user.click(screen.getByRole('button', { name: 'Reject…' }))
        await user.type(screen.getByRole('textbox'), '{Enter}')
        expect(props.onReply).toHaveBeenCalledWith(props.permissions[0], 'reject', '')
    })

    it('collapses the reject form when the toggle is clicked again', async () => {
        const { user } = renderList()
        await user.click(screen.getByRole('button', { name: 'Reject…' }))
        await user.click(screen.getByRole('button', { name: 'Reject…' }))
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    })

    it('disables every action and shows progress while a reply is in flight', async () => {
        const { user, props } = renderList({ replying: { p1: true } })
        expect(screen.getByText('Sending…')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Allow once' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Always allow' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Reject…' })).toBeDisabled()
        expect(screen.getByRole('article')).toHaveAttribute('aria-busy', 'true')

        await user.click(screen.getByRole('button', { name: 'Allow once' }))
        expect(props.onReply).not.toHaveBeenCalled()
    })

    it('only affects the busy request, not the others', () => {
        renderList({ permissions: [request('p1'), request('p2')], replying: { p1: true } })
        const [first, second] = screen.getAllByRole('article')
        expect(within(first).getByRole('button', { name: 'Allow once' })).toBeDisabled()
        expect(within(second).getByRole('button', { name: 'Allow once' })).toBeEnabled()
    })

    it('shows a per-request error', () => {
        renderList({
            permissions: [request('p1'), request('p2')],
            errors: { p2: 'Failed to respond to permission request: HTTP 500' },
        })
        const [first, second] = screen.getAllByRole('article')
        expect(within(first).queryByRole('alert')).not.toBeInTheDocument()
        expect(within(second).getByRole('alert')).toHaveTextContent('Failed to respond to permission request: HTTP 500')
    })

    it('labels requests that belong to another (child) session', () => {
        renderList({
            permissions: [request('p1'), request('p2', { sessionID: 'ses_child_0123456789abcdef' })],
        })
        const [own, other] = screen.getAllByRole('article')
        expect(within(own).queryByText(/Child session/)).not.toBeInTheDocument()
        const label = within(other).getByText(/Child session \/ other session/)
        expect(label).toHaveTextContent('(…89abcdef)')
        expect(label).toHaveAttribute('title', 'sessionID: ses_child_0123456789abcdef')
    })
})
