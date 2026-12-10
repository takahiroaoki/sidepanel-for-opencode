import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { formatUpdated, SessionBar, sessionLabel, shortId } from '@/sidepanel/components/SessionBar'
import type { NormalizedSession } from '@/types/opencode'

const NOW = new Date(2026, 11, 9, 15, 30) // 2026-12-09 15:30 local

const session = (id: string, extra: Partial<NormalizedSession> = {}): NormalizedSession => ({
    id,
    title: `Title ${id}`,
    directory: `/work/${id}`,
    createdAt: new Date(2026, 11, 9, 9, 5).getTime(),
    updatedAt: new Date(2026, 11, 9, 9, 5).getTime(),
    ...extra,
})

function renderBar(overrides: Partial<ComponentProps<typeof SessionBar>> = {}) {
    const props: ComponentProps<typeof SessionBar> = {
        sessions: [session('a'), session('b')],
        sessionId: 'a',
        loading: false,
        disabled: false,
        onSelect: vi.fn(),
        onReload: vi.fn(),
        onCreate: vi.fn(),
        ...overrides,
    }
    const view = render(<SessionBar {...props} />)
    return { props, ...view, user: userEvent.setup() }
}

describe('shortId', () => {
    it('keeps short IDs and abbreviates long ones', () => {
        expect(shortId('ses_short')).toBe('ses_short')
        expect(shortId('ses_0123456789abcdef')).toBe('ses_…abcdef')
    })
})

describe('formatUpdated', () => {
    it('shows only the time for today', () => {
        expect(formatUpdated(new Date(2026, 11, 9, 9, 5).getTime(), NOW)).toBe('09:05')
    })

    it('shows month/day for earlier days of this year', () => {
        expect(formatUpdated(new Date(2026, 0, 3, 23, 59).getTime(), NOW)).toBe('1/3 23:59')
    })

    it('includes the year for other years', () => {
        expect(formatUpdated(new Date(2025, 11, 31, 0, 0).getTime(), NOW)).toBe('2025/12/31 00:00')
    })
})

describe('sessionLabel', () => {
    it('prefers the trimmed title and falls back to the short ID', () => {
        const updatedAt = Date.now()
        const time = formatUpdated(updatedAt)
        expect(sessionLabel(session('a', { title: '  My chat  ', updatedAt }))).toBe(`My chat (${time})`)
        expect(sessionLabel(session('ses_0123456789abcdef', { title: '   ', updatedAt }))).toBe(`ses_…abcdef (${time})`)
        expect(sessionLabel(session('b', { title: undefined, updatedAt }))).toBe(`b (${time})`)
    })
})

describe('SessionBar', () => {
    it('lists the sessions and selects the current one', () => {
        renderBar()
        const select = screen.getByRole('combobox', { name: 'Session' })
        expect(select).toHaveValue('a')
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
            expect.stringContaining('Title a'),
            expect.stringContaining('Title b'),
        ])
        expect(select).toHaveAttribute('title', 'Title a\n/work/a')
    })

    it('reports the chosen session', async () => {
        const { user, props } = renderBar()
        await user.selectOptions(screen.getByRole('combobox', { name: 'Session' }), 'b')
        expect(props.onSelect).toHaveBeenCalledWith('b')
    })

    it('shows "No sessions" and disables the select when the list is empty', () => {
        renderBar({ sessions: [], sessionId: null })
        expect(screen.getByRole('combobox', { name: 'Session' })).toBeDisabled()
        expect(screen.getByRole('option', { name: 'No sessions' })).toBeInTheDocument()
    })

    it('shows "Loading…" while the first load is in progress', () => {
        renderBar({ sessions: [], sessionId: null, loading: true })
        expect(screen.getByRole('option', { name: 'Loading…' })).toBeInTheDocument()
    })

    it('still shows a selected session that is missing from the list', () => {
        renderBar({ sessionId: 'ses_0123456789abcdef' })
        expect(screen.getByRole('option', { name: 'ses_…abcdef' })).toBeInTheDocument()
        expect(screen.getByRole('combobox', { name: 'Session' })).toHaveValue('ses_0123456789abcdef')
    })

    it('wires reload and create', async () => {
        const { user, props } = renderBar()
        await user.click(screen.getByRole('button', { name: 'Reload session list' }))
        expect(props.onReload).toHaveBeenCalledTimes(1)

        await user.click(screen.getByRole('button', { name: '+ New' }))
        expect(props.onCreate).toHaveBeenCalledTimes(1)
    })

    it('disables all controls when not connected', async () => {
        const { user, props } = renderBar({ disabled: true })
        expect(screen.getByRole('combobox', { name: 'Session' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Reload session list' })).toBeDisabled()
        expect(screen.getByRole('button', { name: '+ New' })).toBeDisabled()

        await user.click(screen.getByRole('button', { name: '+ New' }))
        expect(props.onCreate).not.toHaveBeenCalled()
    })
})
