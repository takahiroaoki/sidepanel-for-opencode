import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { contextModeOf, PromptInput } from '@/sidepanel/components/PromptInput'
import { DEFAULT_CONTEXT_PREFS } from '@/sidepanel/hooks/useSettings'
import type { NormalizedCommand } from '@/types/opencode'

const COMMANDS: NormalizedCommand[] = [
    { name: 'review', description: 'Review changes' },
    { name: 'rename', description: 'Rename a symbol' },
    { name: 'init' },
]

function renderInput(overrides: Partial<ComponentProps<typeof PromptInput>> = {}) {
    const props: ComponentProps<typeof PromptInput> = {
        busy: false,
        sending: false,
        disabled: false,
        commands: COMMANDS,
        contextPrefs: DEFAULT_CONTEXT_PREFS,
        onContextPrefsChange: vi.fn(),
        onSend: vi.fn().mockResolvedValue(true),
        onInterrupt: vi.fn(),
        contextError: null,
        sendError: null,
        onClearErrors: vi.fn(),
        ...overrides,
    }
    const view = render(<PromptInput {...props} />)
    return { props, ...view, user: userEvent.setup() }
}

const prompt = () => screen.getByRole('textbox', { name: 'Prompt' })

describe('contextModeOf', () => {
    it('maps the preferences to a context mode', () => {
        expect(contextModeOf({ attachPage: false, selectionOnly: false })).toBe('none')
        // "Selected text only" is irrelevant while attaching is off.
        expect(contextModeOf({ attachPage: false, selectionOnly: true })).toBe('none')
        expect(contextModeOf({ attachPage: true, selectionOnly: false })).toBe('full')
        expect(contextModeOf({ attachPage: true, selectionOnly: true })).toBe('selection')
    })
})

describe('PromptInput: sending', () => {
    it('disables Send until there is non-blank text', async () => {
        const { user } = renderInput()
        const send = screen.getByRole('button', { name: 'Send' })
        expect(send).toBeDisabled()

        await user.type(prompt(), '   ')
        expect(send).toBeDisabled()

        await user.type(prompt(), 'hi')
        expect(send).toBeEnabled()
    })

    it('sends the trimmed text with the current context mode and clears the box on success', async () => {
        const { user, props } = renderInput()
        await user.type(prompt(), '  What is this page?  ')
        await user.click(screen.getByRole('button', { name: 'Send' }))

        expect(props.onSend).toHaveBeenCalledWith('What is this page?', 'full')
        expect(prompt()).toHaveValue('')
    })

    it('keeps the text when the send fails', async () => {
        const onSend = vi.fn().mockResolvedValue(false)
        const { user } = renderInput({ onSend })
        await user.type(prompt(), 'keep me')
        await user.click(screen.getByRole('button', { name: 'Send' }))

        expect(onSend).toHaveBeenCalledTimes(1)
        expect(prompt()).toHaveValue('keep me')
    })

    it('submits on Enter but inserts a newline on Shift+Enter', async () => {
        const { user, props } = renderInput()
        await user.type(prompt(), 'line one')
        await user.keyboard('{Shift>}{Enter}{/Shift}')
        expect(props.onSend).not.toHaveBeenCalled()
        await user.keyboard('line two')
        expect(prompt()).toHaveValue('line one\nline two')

        await user.keyboard('{Enter}')
        expect(props.onSend).toHaveBeenCalledWith('line one\nline two', 'full')
    })

    it('does not submit when Enter confirms an IME conversion (isComposing)', () => {
        const { props } = renderInput()
        fireEvent.change(prompt(), { target: { value: 'こんにちは' } })

        fireEvent.keyDown(prompt(), { key: 'Enter', isComposing: true })
        expect(props.onSend).not.toHaveBeenCalled()

        // Some browsers report keyCode 229 for key events during composition.
        fireEvent.keyDown(prompt(), { key: 'Enter', keyCode: 229 })
        expect(props.onSend).not.toHaveBeenCalled()

        // A normal Enter afterwards does submit.
        fireEvent.keyDown(prompt(), { key: 'Enter' })
        expect(props.onSend).toHaveBeenCalledWith('こんにちは', 'full')
    })

    it('uses the mode derived from the context toggles', async () => {
        const { user, props } = renderInput({ contextPrefs: { attachPage: true, selectionOnly: true } })
        await user.type(prompt(), 'explain')
        await user.keyboard('{Enter}')
        expect(props.onSend).toHaveBeenCalledWith('explain', 'selection')
    })

    it('sends with mode "none" when page content is not attached', async () => {
        const { user, props } = renderInput({ contextPrefs: { attachPage: false, selectionOnly: false } })
        await user.type(prompt(), 'plain')
        await user.keyboard('{Enter}')
        expect(props.onSend).toHaveBeenCalledWith('plain', 'none')
    })
})

describe('PromptInput: context toggles', () => {
    it('reports changes to "Attach page content" and "Selected text only"', async () => {
        const { user, props } = renderInput()

        await user.click(screen.getByRole('switch', { name: 'Attach page content' }))
        expect(props.onContextPrefsChange).toHaveBeenLastCalledWith({ attachPage: false, selectionOnly: false })

        await user.click(screen.getByRole('checkbox', { name: 'Selected text only' }))
        expect(props.onContextPrefsChange).toHaveBeenLastCalledWith({ attachPage: true, selectionOnly: true })
    })

    it('disables "Selected text only" while page content is not attached', () => {
        renderInput({ contextPrefs: { attachPage: false, selectionOnly: false } })
        expect(screen.getByRole('switch', { name: 'Attach page content' })).not.toBeChecked()
        expect(screen.getByRole('checkbox', { name: 'Selected text only' })).toBeDisabled()
    })
})

describe('PromptInput: slash commands', () => {
    it('suggests matching commands while typing the command name', async () => {
        const { user } = renderInput()
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

        await user.type(prompt(), '/re')

        const options = screen.getAllByRole('option')
        expect(options.map((o) => o.textContent)).toEqual(['/reviewReview changes', '/renameRename a symbol'])
        expect(options[0]).toHaveAttribute('aria-selected', 'true')
        expect(prompt()).toHaveAttribute('aria-expanded', 'true')
    })

    it('shows no popup for unknown names or once arguments are being typed', async () => {
        const { user } = renderInput()
        await user.type(prompt(), '/zzz')
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

        await user.clear(prompt())
        await user.type(prompt(), '/review src')
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    })

    it('moves the highlight with the arrow keys (wrapping) and applies it with Enter without sending', async () => {
        const { user, props } = renderInput()
        await user.type(prompt(), '/re')

        await user.keyboard('{ArrowDown}')
        expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
        await user.keyboard('{ArrowDown}')
        expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true')
        await user.keyboard('{ArrowUp}')
        expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')

        await user.keyboard('{Enter}')
        expect(prompt()).toHaveValue('/rename ')
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
        expect(props.onSend).not.toHaveBeenCalled()
    })

    it('applies the highlighted suggestion with Tab', async () => {
        const { user } = renderInput()
        await user.type(prompt(), '/ini')
        await user.keyboard('{Tab}')
        expect(prompt()).toHaveValue('/init ')
    })

    it('applies a suggestion with the mouse', async () => {
        const { user } = renderInput()
        await user.type(prompt(), '/re')
        await user.click(screen.getByRole('option', { name: /\/rename/ }))
        expect(prompt()).toHaveValue('/rename ')
    })

    it('closes the popup with Escape, and Enter then sends instead of completing', async () => {
        const { user, props } = renderInput()
        await user.type(prompt(), '/review')
        expect(screen.getByRole('listbox')).toBeInTheDocument()

        await user.keyboard('{Escape}')
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

        await user.keyboard('{Enter}')
        expect(props.onSend).toHaveBeenCalledWith('/review', 'full')
    })

    it('explains that a recognized command runs without page content', async () => {
        const { user } = renderInput()
        expect(screen.getByText(/Enter to send/)).toBeInTheDocument()

        await user.type(prompt(), '/review src/app.ts')
        expect(screen.getByText('Run /review as a command (page content is not attached)')).toBeInTheDocument()
    })
})

describe('PromptInput: states', () => {
    it('shows Stop while busy, locks the textarea and interrupts on click', async () => {
        const { user, props } = renderInput({ busy: true })
        expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()
        expect(prompt()).toHaveAttribute('readonly')
        expect(prompt()).toHaveAttribute('placeholder', 'Waiting for the response…')

        await user.click(screen.getByRole('button', { name: 'Stop' }))
        expect(props.onInterrupt).toHaveBeenCalledTimes(1)
    })

    it('does not submit while locked (busy)', () => {
        const { props } = renderInput({ busy: true })
        fireEvent.change(prompt(), { target: { value: 'x' } })
        fireEvent.keyDown(prompt(), { key: 'Enter' })
        expect(props.onSend).not.toHaveBeenCalled()
    })

    it('shows a disabled "Sending…" button while a send is in flight', () => {
        renderInput({ sending: true })
        expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    })

    it('is fully disabled when not connected', () => {
        const { props } = renderInput({ disabled: true })
        expect(prompt()).toBeDisabled()
        expect(prompt()).toHaveAttribute('placeholder', 'Connect to a server first')
        expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
        expect(props.onSend).not.toHaveBeenCalled()
    })

    it('focuses the textarea again once the run finishes', () => {
        const { rerender, props } = renderInput({ busy: true })
        expect(prompt()).not.toHaveFocus()
        rerender(<PromptInput {...props} busy={false} />)
        expect(prompt()).toHaveFocus()
    })
})

describe('PromptInput: errors', () => {
    it('shows nothing without errors', () => {
        renderInput()
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('shows the context error (preferred over the send error) and lets the user dismiss it', async () => {
        const { user, props } = renderInput({
            contextError: 'No active tab found.',
            sendError: 'Failed to send prompt: x',
        })
        expect(screen.getByRole('alert')).toHaveTextContent('No active tab found.')
        expect(screen.queryByText('Failed to send prompt: x')).not.toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Dismiss errors' }))
        expect(props.onClearErrors).toHaveBeenCalledTimes(1)
    })

    it('shows the send error when there is no context error', () => {
        renderInput({ sendError: 'Failed to send prompt: x' })
        expect(screen.getByRole('alert')).toHaveTextContent('Failed to send prompt: x')
    })
})
