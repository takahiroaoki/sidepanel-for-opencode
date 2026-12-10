import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { SettingsModal } from '@/sidepanel/components/SettingsModal'
import { DEFAULT_SETTINGS } from '@/sidepanel/hooks/useSettings'
import { installDialogPolyfill } from '@/test/dialog'
import type { ConnectionSettings } from '@/types/opencode'

const SETTINGS: ConnectionSettings = { serverUrl: 'http://localhost:4096', password: 'secret', maxContextLength: 20000 }

function renderModal(overrides: Partial<ComponentProps<typeof SettingsModal>> = {}) {
    const props: ComponentProps<typeof SettingsModal> = {
        open: true,
        settings: SETTINGS,
        onSave: vi.fn().mockResolvedValue(undefined),
        onClose: vi.fn(),
        ...overrides,
    }
    const view = render(<SettingsModal {...props} />)
    return { props, ...view, user: userEvent.setup() }
}

const urlInput = () => screen.getByLabelText('Server URL')
const passwordInput = () => screen.getByLabelText('Password')
const maxInput = () => screen.getByLabelText('Max context characters')

describe('SettingsModal', () => {
    beforeAll(installDialogPolyfill)

    it('opens the dialog pre-filled with the current settings', () => {
        renderModal()
        expect(screen.getByRole('dialog', { name: 'Connection settings' })).toBeInTheDocument()
        expect(urlInput()).toHaveValue('http://localhost:4096')
        expect(passwordInput()).toHaveValue('secret')
        expect(maxInput()).toHaveValue(20000)
    })

    it('stays closed while `open` is false and opens when it becomes true', () => {
        const { rerender, props } = renderModal({ open: false })
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

        rerender(<SettingsModal {...props} open />)
        expect(screen.getByRole('dialog')).toBeInTheDocument()

        rerender(<SettingsModal {...props} open={false} />)
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('masks the password and toggles its visibility', async () => {
        const { user } = renderModal()
        expect(passwordInput()).toHaveAttribute('type', 'password')

        await user.click(screen.getByRole('button', { name: 'Show' }))
        expect(passwordInput()).toHaveAttribute('type', 'text')

        await user.click(screen.getByRole('button', { name: 'Hide' }))
        expect(passwordInput()).toHaveAttribute('type', 'password')
    })

    it('saves the edited values and closes', async () => {
        const { user, props } = renderModal()
        await user.clear(urlInput())
        await user.type(urlInput(), 'https://example.test:8443')
        await user.clear(passwordInput())
        await user.type(passwordInput(), 'new-pass')
        fireEvent.change(maxInput(), { target: { value: '50000' } })

        await user.click(screen.getByRole('button', { name: 'Save and reconnect' }))

        expect(props.onSave).toHaveBeenCalledWith({
            serverUrl: 'https://example.test:8443',
            password: 'new-pass',
            maxContextLength: 50000,
        })
        expect(props.onClose).toHaveBeenCalledTimes(1)
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('waits for an async save before closing', async () => {
        let finish: () => void = () => {}
        const onSave = vi.fn().mockReturnValue(new Promise<void>((resolve) => (finish = resolve)))
        const { user, props } = renderModal({ onSave })

        await user.click(screen.getByRole('button', { name: 'Save and reconnect' }))
        expect(onSave).toHaveBeenCalledTimes(1)
        expect(props.onClose).not.toHaveBeenCalled()

        finish()
        await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1))
    })

    it.each([
        ['ftp://example.com', 'unsupported scheme'],
        ['localhost:4096', 'missing http(s) scheme'],
        ['file:///tmp/x', 'file scheme'],
    ])('rejects the Server URL %s (%s) without saving', async (value) => {
        const { user, props } = renderModal()
        await user.clear(urlInput())
        await user.type(urlInput(), value)
        await user.click(screen.getByRole('button', { name: 'Save and reconnect' }))

        expect(screen.getByRole('alert')).toHaveTextContent('Server URL must be in the form http(s)://host:port.')
        expect(props.onSave).not.toHaveBeenCalled()
        expect(props.onClose).not.toHaveBeenCalled()
    })

    it('clears a previous validation error after a successful save', async () => {
        const { user, props } = renderModal()
        await user.clear(urlInput())
        await user.type(urlInput(), 'ftp://example.com')
        await user.click(screen.getByRole('button', { name: 'Save and reconnect' }))
        expect(screen.getByRole('alert')).toBeInTheDocument()

        await user.clear(urlInput())
        await user.type(urlInput(), 'http://127.0.0.1:4096')
        await user.click(screen.getByRole('button', { name: 'Save and reconnect' }))
        expect(props.onSave).toHaveBeenCalledWith(expect.objectContaining({ serverUrl: 'http://127.0.0.1:4096' }))
    })

    it('resets the URL and context length to defaults but keeps the password', async () => {
        const { user, props } = renderModal({
            settings: { serverUrl: 'http://example.test:1234', password: 'keep-me', maxContextLength: 99000 },
        })

        await user.click(screen.getByRole('button', { name: 'Reset to defaults' }))
        expect(urlInput()).toHaveValue(DEFAULT_SETTINGS.serverUrl)
        expect(maxInput()).toHaveValue(DEFAULT_SETTINGS.maxContextLength)
        expect(passwordInput()).toHaveValue('keep-me')
        // Resetting only edits the draft; nothing is saved until the user confirms.
        expect(props.onSave).not.toHaveBeenCalled()
    })

    it('closes from the ✕ button and on Escape (cancel)', async () => {
        const { user, props } = renderModal()
        await user.click(screen.getByRole('button', { name: 'Close' }))
        expect(props.onClose).toHaveBeenCalledTimes(1)

        fireEvent(screen.getByRole('dialog'), new Event('cancel'))
        expect(props.onClose).toHaveBeenCalledTimes(2)
    })

    it('discards unsaved edits when re-opened', async () => {
        const { user, rerender, props } = renderModal()
        await user.clear(urlInput())
        await user.type(urlInput(), 'http://typed-but-not-saved')
        await user.click(screen.getByRole('button', { name: 'Show' }))

        rerender(<SettingsModal {...props} open={false} />)
        rerender(<SettingsModal {...props} open />)

        expect(urlInput()).toHaveValue('http://localhost:4096')
        expect(passwordInput()).toHaveAttribute('type', 'password')
    })
})
