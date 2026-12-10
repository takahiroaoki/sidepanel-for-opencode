import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CONTEXT_PREFS, DEFAULT_SETTINGS, useSettings } from '@/sidepanel/hooks/useSettings'

/** Minimal in-memory chrome.storage.local fake that records calls. */
function stubChromeStorage(initial: Record<string, unknown> = {}) {
    const data: Record<string, unknown> = { ...initial }
    const local = {
        get: vi.fn(async (keys: string[]) =>
            Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(data, items)
        }),
        remove: vi.fn(async (key: string) => {
            delete data[key]
        }),
    }
    vi.stubGlobal('chrome', { storage: { local } })
    return { data, local }
}

describe('useSettings (chrome.storage.local)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('starts with defaults and finishes loading when storage is empty', async () => {
        stubChromeStorage()
        const { result } = renderHook(() => useSettings())
        expect(result.current.loaded).toBe(false)

        await waitFor(() => expect(result.current.loaded).toBe(true))
        expect(result.current.settings).toEqual(DEFAULT_SETTINGS)
        expect(result.current.sessionId).toBeNull()
        expect(result.current.contextPrefs).toEqual(DEFAULT_CONTEXT_PREFS)
    })

    it('loads stored values, sanitizing settings and merging partial context prefs', async () => {
        const { local } = stubChromeStorage({
            settings: {
                serverUrl: ' http://127.0.0.1:5000 ',
                username: 'legacy',
                password: 'pw',
                maxContextLength: 1234.9,
            },
            selectedSessionId: 'ses_1',
            contextPrefs: { selectionOnly: true },
        })
        const { result } = renderHook(() => useSettings())

        await waitFor(() => expect(result.current.loaded).toBe(true))
        expect(local.get).toHaveBeenCalledWith(['settings', 'selectedSessionId', 'contextPrefs'])
        expect(result.current.settings).toEqual({
            serverUrl: 'http://127.0.0.1:5000',
            password: 'pw',
            maxContextLength: 1234,
        })
        expect(result.current.sessionId).toBe('ses_1')
        expect(result.current.contextPrefs).toEqual({ attachPage: true, selectionOnly: true })
    })

    it('ignores a non-string stored session id', async () => {
        stubChromeStorage({ selectedSessionId: 42 })
        const { result } = renderHook(() => useSettings())
        await waitFor(() => expect(result.current.loaded).toBe(true))
        expect(result.current.sessionId).toBeNull()
    })

    it('still reports loaded (with defaults) when reading storage fails', async () => {
        const { local } = stubChromeStorage()
        const failure = new Error('storage unavailable')
        local.get.mockRejectedValueOnce(failure)

        const { result } = renderHook(() => useSettings())

        await waitFor(() => expect(result.current.loaded).toBe(true))
        expect(result.current.settings).toEqual(DEFAULT_SETTINGS)
        expect(console.error).toHaveBeenCalledWith('[sidepanel-for-opencode] failed to load settings', failure)
    })

    it('saveSettings sanitizes, updates state and persists without legacy keys', async () => {
        const { data, local } = stubChromeStorage()
        const { result } = renderHook(() => useSettings())
        await waitFor(() => expect(result.current.loaded).toBe(true))

        await act(async () => {
            await result.current.saveSettings({
                serverUrl: ' http://example.test:9000 ',
                password: 'secret',
                maxContextLength: -1,
                // biome-ignore lint/suspicious/noExplicitAny: simulate a stale object carrying an obsolete key
                ...({ username: 'old' } as any),
            })
        })

        const expected = { serverUrl: 'http://example.test:9000', password: 'secret', maxContextLength: 30000 }
        expect(result.current.settings).toEqual(expected)
        expect(local.set).toHaveBeenCalledWith({ settings: expected })
        expect(data.settings).toEqual(expected)
    })

    it('setSessionId persists a session and removes the key when cleared', async () => {
        const { data, local } = stubChromeStorage()
        const { result } = renderHook(() => useSettings())
        await waitFor(() => expect(result.current.loaded).toBe(true))

        act(() => result.current.setSessionId('ses_9'))
        expect(result.current.sessionId).toBe('ses_9')
        await waitFor(() => expect(data.selectedSessionId).toBe('ses_9'))

        act(() => result.current.setSessionId(null))
        expect(result.current.sessionId).toBeNull()
        await waitFor(() => expect(local.remove).toHaveBeenCalledWith('selectedSessionId'))
        expect('selectedSessionId' in data).toBe(false)
    })

    it('setContextPrefs updates state and persists', async () => {
        const { data } = stubChromeStorage()
        const { result } = renderHook(() => useSettings())
        await waitFor(() => expect(result.current.loaded).toBe(true))

        act(() => result.current.setContextPrefs({ attachPage: false, selectionOnly: true }))

        expect(result.current.contextPrefs).toEqual({ attachPage: false, selectionOnly: true })
        await waitFor(() => expect(data.contextPrefs).toEqual({ attachPage: false, selectionOnly: true }))
    })

    it('logs persistence failures for session and prefs instead of throwing', async () => {
        const { local } = stubChromeStorage()
        const { result } = renderHook(() => useSettings())
        await waitFor(() => expect(result.current.loaded).toBe(true))
        local.set.mockRejectedValue(new Error('quota'))

        act(() => result.current.setSessionId('ses_x'))
        act(() => result.current.setContextPrefs({ attachPage: true, selectionOnly: false }))

        await waitFor(() => expect(console.error).toHaveBeenCalledTimes(2))
        expect(result.current.sessionId).toBe('ses_x')
    })

    it('does not update state after unmount while loading', async () => {
        const { local } = stubChromeStorage({ selectedSessionId: 'late' })
        let release: (value: Record<string, unknown>) => void = () => {}
        local.get.mockReturnValueOnce(
            new Promise((resolve) => {
                release = resolve
            }),
        )

        const { result, unmount } = renderHook(() => useSettings())
        unmount()
        release({ selectedSessionId: 'late' })
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(result.current.loaded).toBe(false)
        expect(result.current.sessionId).toBeNull()
    })
})

describe('useSettings (no chrome.storage: in-memory fallback)', () => {
    it('persists across hook instances within the same page', async () => {
        vi.stubGlobal('chrome', undefined)
        const first = renderHook(() => useSettings())
        await waitFor(() => expect(first.result.current.loaded).toBe(true))
        act(() => first.result.current.setSessionId('mem_1'))
        first.unmount()

        const second = renderHook(() => useSettings())
        await waitFor(() => expect(second.result.current.loaded).toBe(true))
        expect(second.result.current.sessionId).toBe('mem_1')

        act(() => second.result.current.setSessionId(null))
        second.unmount()
        const third = renderHook(() => useSettings())
        await waitFor(() => expect(third.result.current.loaded).toBe(true))
        expect(third.result.current.sessionId).toBeNull()
    })
})
