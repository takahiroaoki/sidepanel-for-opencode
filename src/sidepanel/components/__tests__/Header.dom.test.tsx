import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { SSEStatus } from '@/sidepanel//hooks/useSSE'
import { Header } from '@/sidepanel/components/Header'
import type { ConnectionState } from '@/types/opencode'

function renderHeader(connection: ConnectionState, sseStatus: SSEStatus = 'idle') {
    const onOpenSettings = vi.fn()
    const onReconnect = vi.fn()
    render(
        <Header
            connection={connection}
            sseStatus={sseStatus}
            onOpenSettings={onOpenSettings}
            onReconnect={onReconnect}
        />,
    )
    return { onOpenSettings, onReconnect, user: userEvent.setup() }
}

const badge = () => screen.getByRole('button', { name: /Idle|Connecting|Connected|Reconnecting|Error/ })

describe('Header', () => {
    it.each<[ConnectionState, SSEStatus, string, string]>([
        [{ status: 'idle' }, 'idle', 'Idle', 'Not connected'],
        [{ status: 'connecting' }, 'idle', 'Connecting', 'Connecting…'],
        [{ status: 'connected' }, 'open', 'Connected', 'Connected'],
        [{ status: 'connected', serverVersion: '2.1.0' }, 'open', 'Connected', 'Connected (OpenCode v2.1.0)'],
        [
            { status: 'connected', serverVersion: '2.1.0' },
            'retrying',
            'Reconnecting',
            'Reconnecting event stream (OpenCode v2.1.0)',
        ],
        [
            { status: 'error', errorMessage: 'Authentication failed (401).' },
            'idle',
            'Error',
            'Authentication failed (401).',
        ],
        [{ status: 'error' }, 'idle', 'Error', 'Error'],
    ])('renders %j (SSE %s) as "%s"', (connection, sseStatus, label, title) => {
        renderHeader(connection, sseStatus)
        expect(badge()).toHaveTextContent(label)
        expect(badge()).toHaveAttribute('title', `${title}\nClick to reconnect`)
    })

    it('shows the server version next to the Connected badge only when connected', () => {
        const { unmount } = render(
            <Header
                connection={{ status: 'connected', serverVersion: '2.1.0' }}
                sseStatus="open"
                onOpenSettings={vi.fn()}
                onReconnect={vi.fn()}
            />,
        )
        expect(screen.getByText('v2.1.0')).toBeInTheDocument()
        unmount()

        renderHeader({ status: 'error', serverVersion: '2.1.0' })
        expect(screen.queryByText('v2.1.0')).not.toBeInTheDocument()
    })

    it('reconnects when the badge is clicked and opens settings from the gear button', async () => {
        const { user, onReconnect, onOpenSettings } = renderHeader({ status: 'connected' }, 'open')

        await user.click(badge())
        expect(onReconnect).toHaveBeenCalledTimes(1)

        await user.click(screen.getByRole('button', { name: 'Settings' }))
        expect(onOpenSettings).toHaveBeenCalledTimes(1)
    })
})
