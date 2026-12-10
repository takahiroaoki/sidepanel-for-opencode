import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildServeCommand, ConnectionBanner, extensionOrigin } from '@/sidepanel/components/ConnectionBanner'
import { CopyButton } from '@/sidepanel/components/CopyButton'
import type { ConnectionErrorKind, ConnectionState } from '@/types/opencode'

function renderBanner(overrides: Partial<ComponentProps<typeof ConnectionBanner>> = {}) {
    const props: ComponentProps<typeof ConnectionBanner> = {
        connection: { status: 'error', errorKind: 'network', errorMessage: 'fetch failed' },
        serverUrl: 'http://localhost:4096',
        onRetry: vi.fn(),
        onOpenSettings: vi.fn(),
        ...overrides,
    }
    const view = render(<ConnectionBanner {...props} />)
    return { props, ...view, user: userEvent.setup() }
}

describe('extensionOrigin / buildServeCommand', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('uses the real extension ID when running as an extension', () => {
        vi.stubGlobal('chrome', { runtime: { id: 'abcdefghijklmnop' } })
        expect(extensionOrigin()).toBe('chrome-extension://abcdefghijklmnop')
    })

    it('falls back to a placeholder outside of an extension', () => {
        vi.stubGlobal('chrome', undefined)
        expect(extensionOrigin()).toBe('chrome-extension://<EXTENSION_ID>')
        vi.stubGlobal('chrome', { runtime: {} })
        expect(extensionOrigin()).toBe('chrome-extension://<EXTENSION_ID>')
    })

    it('derives the port from the Server URL', () => {
        vi.stubGlobal('chrome', { runtime: { id: 'ext' } })
        expect(buildServeCommand('http://localhost:5000')).toBe(
            'opencode serve --port 5000 --cors chrome-extension://ext',
        )
        expect(buildServeCommand('https://example.test')).toBe(
            'opencode serve --port 443 --cors chrome-extension://ext',
        )
        expect(buildServeCommand('http://example.test')).toBe('opencode serve --port 80 --cors chrome-extension://ext')
    })

    it('keeps the default port for an unparsable Server URL', () => {
        vi.stubGlobal('chrome', { runtime: { id: 'ext' } })
        expect(buildServeCommand('not a url')).toBe('opencode serve --port 4096 --cors chrome-extension://ext')
    })
})

describe('ConnectionBanner', () => {
    afterEach(() => vi.unstubAllGlobals())

    it.each<ConnectionState['status']>(['idle', 'connecting', 'connected'])('renders nothing while %s', (status) => {
        const { container } = renderBanner({ connection: { status } })
        expect(container).toBeEmptyDOMElement()
    })

    it.each<[ConnectionErrorKind, string, RegExp]>([
        ['auth', 'Authentication error', /Check the Password in Settings/],
        ['cors', 'Origin (CORS) was rejected', /allowed via --cors/],
        ['network', 'Cannot connect to the server', /server is running and the Server URL is correct/],
        ['starting', 'Server is starting', /Wait a moment/],
        ['unknown', 'Connection error', /Check the Server URL/],
    ])('shows guidance for "%s" errors', (errorKind, title, hint) => {
        renderBanner({ connection: { status: 'error', errorKind } })
        const alert = screen.getByRole('alert')
        expect(alert).toHaveTextContent(title)
        expect(alert).toHaveTextContent(hint)
    })

    it('falls back to the generic guidance when the error has no kind', () => {
        renderBanner({ connection: { status: 'error' } })
        expect(screen.getByRole('alert')).toHaveTextContent('Connection error')
    })

    it('shows the detailed error message when present', () => {
        renderBanner({
            connection: { status: 'error', errorKind: 'auth', errorMessage: 'Authentication failed (401).' },
        })
        expect(screen.getByText('Authentication failed (401).')).toBeInTheDocument()
    })

    it('offers a ready-to-run server command with the port and extension origin', () => {
        vi.stubGlobal('chrome', { runtime: { id: 'myextid' } })
        renderBanner({ serverUrl: 'http://127.0.0.1:7777' })
        expect(screen.getByText('opencode serve --port 7777 --cors chrome-extension://myextid')).toBeInTheDocument()
    })

    it('wires the Settings and Reconnect buttons', async () => {
        const { user, props } = renderBanner()
        await user.click(screen.getByRole('button', { name: 'Settings' }))
        expect(props.onOpenSettings).toHaveBeenCalledTimes(1)

        await user.click(screen.getByRole('button', { name: 'Reconnect' }))
        expect(props.onRetry).toHaveBeenCalledTimes(1)
    })

    it('copies the server command to the clipboard', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined)
        vi.stubGlobal('chrome', { runtime: { id: 'ext' } })
        const user = userEvent.setup()
        // Define the clipboard after userEvent.setup(), which installs its own stub.
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
        render(
            <ConnectionBanner
                connection={{ status: 'error', errorKind: 'network' }}
                serverUrl="http://localhost:4096"
                onRetry={vi.fn()}
                onOpenSettings={vi.fn()}
            />,
        )

        await user.click(screen.getByRole('button', { name: 'Copy' }))

        expect(writeText).toHaveBeenCalledWith('opencode serve --port 4096 --cors chrome-extension://ext')
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument()
    })
})

describe('CopyButton', () => {
    afterEach(() => {
        vi.useRealTimers()
        Reflect.deleteProperty(navigator, 'clipboard')
    })

    it('shows "Copied" and returns to the label after a moment', async () => {
        vi.useFakeTimers()
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
        render(<CopyButton text="hello" />)

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
        })
        expect(writeText).toHaveBeenCalledWith('hello')
        expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()

        await act(async () => void (await vi.advanceTimersByTimeAsync(1500)))
        expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument()
    })

    it('shows "Failed" when the clipboard is unavailable or rejects', async () => {
        vi.useFakeTimers()
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
            configurable: true,
        })
        render(<CopyButton text="x" label="Copy command" />)

        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Copy command' }))
        })
        expect(screen.getByRole('button', { name: 'Failed' })).toBeInTheDocument()

        await act(async () => void (await vi.advanceTimersByTimeAsync(1500)))
        expect(screen.getByRole('button', { name: 'Copy command' })).toBeInTheDocument()
    })
})
