import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backoffDelay, type UseSSEOptions, useSSE } from '@/sidepanel/hooks/useSSE'
import { SSEHttpError, type SubscribeOptions, subscribeSSE } from '@/sidepanel/lib/sseClient'

vi.mock('@/sidepanel/lib/sseClient', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/sidepanel/lib/sseClient')>()
    return { ...actual, subscribeSSE: vi.fn() }
})

interface Call {
    url: string
    options: SubscribeOptions
    /** Simulates the server accepting the stream. */
    open: () => void
    /** Simulates the server closing the stream normally. */
    end: () => void
    /** Simulates a network / HTTP failure. */
    fail: (error: unknown) => void
}

const calls: Call[] = []

function installSubscribeMock() {
    calls.length = 0
    vi.mocked(subscribeSSE).mockImplementation((url, options) => {
        return new Promise<void>((resolve, reject) => {
            const call: Call = {
                url,
                options,
                open: () => options.onOpen?.(),
                end: () => resolve(),
                fail: (error) => reject(error),
            }
            // Real subscribeSSE rejects/resolves when aborted; mimic by resolving.
            options.signal.addEventListener('abort', () => resolve(), { once: true })
            calls.push(call)
        })
    })
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)))
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

function render(overrides: Partial<UseSSEOptions> = {}) {
    const props: UseSSEOptions = {
        url: 'http://localhost:4096/api/event',
        headers: { Authorization: 'Basic abc' },
        enabled: true,
        onEvent: vi.fn(),
        onReconnect: vi.fn(),
        onHttpError: vi.fn(),
        ...overrides,
    }
    const hook = renderHook((p: UseSSEOptions) => useSSE(p), { initialProps: props })
    return { props, ...hook }
}

describe('backoffDelay', () => {
    afterEach(() => vi.restoreAllMocks())

    it('doubles from 1s up to a 30s cap (jitter excluded)', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0)
        expect([1, 2, 3, 4, 5, 6, 7, 20].map(backoffDelay)).toEqual([
            1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000,
        ])
    })

    it('adds less than 250ms of jitter', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0.999)
        expect(backoffDelay(1)).toBe(1000 + 249)
    })

    it('treats attempt 0 like the first attempt', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0)
        expect(backoffDelay(0)).toBe(1000)
    })
})

describe('useSSE', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(Math, 'random').mockReturnValue(0)
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        installSubscribeMock()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('stays idle and does not subscribe when disabled or without a URL', async () => {
        const disabled = render({ enabled: false })
        const noUrl = render({ url: null })
        await flush()

        expect(disabled.result.current).toBe('idle')
        expect(noUrl.result.current).toBe('idle')
        expect(subscribeSSE).not.toHaveBeenCalled()
    })

    it('connects with the given URL and headers, then reports open', async () => {
        const { result } = render()
        await flush()

        expect(result.current).toBe('connecting')
        expect(calls).toHaveLength(1)
        expect(calls[0].url).toBe('http://localhost:4096/api/event')
        expect(calls[0].options.headers).toEqual({ Authorization: 'Basic abc' })

        act(() => calls[0].open())
        expect(result.current).toBe('open')
    })

    it('forwards event payloads to the latest onEvent callback', async () => {
        const first = vi.fn()
        const second = vi.fn()
        const { rerender, props } = render({ onEvent: first })
        await flush()

        rerender({ ...props, onEvent: second })
        act(() => calls[0].options.onMessage({ event: 'message', lastEventId: '', data: { type: 'x' } }))

        expect(first).not.toHaveBeenCalled()
        expect(second).toHaveBeenCalledWith({ type: 'x' })
        // Swapping callbacks must not re-subscribe.
        expect(calls).toHaveLength(1)
    })

    it('does not call onReconnect on the first open but does after a reconnect', async () => {
        const { result, props } = render()
        await flush()
        act(() => calls[0].open())
        expect(props.onReconnect).not.toHaveBeenCalled()

        act(() => calls[0].end())
        await flush()
        expect(result.current).toBe('retrying')

        await advance(1000)
        expect(calls).toHaveLength(2)
        act(() => calls[1].open())
        expect(result.current).toBe('open')
        expect(props.onReconnect).toHaveBeenCalledTimes(1)
    })

    it('backs off exponentially across consecutive failures and resets after a successful open', async () => {
        render()
        await flush()
        expect(calls).toHaveLength(1)

        // 1st failure → wait 1000ms.
        act(() => calls[0].fail(new Error('down')))
        await advance(999)
        expect(calls).toHaveLength(1)
        await advance(1)
        expect(calls).toHaveLength(2)

        // 2nd consecutive failure → wait 2000ms.
        act(() => calls[1].fail(new Error('down')))
        await advance(1999)
        expect(calls).toHaveLength(2)
        await advance(1)
        expect(calls).toHaveLength(3)

        // Opens successfully, then drops: the delay is back to 1000ms.
        act(() => calls[2].open())
        act(() => calls[2].end())
        await advance(1000)
        expect(calls).toHaveLength(4)
    })

    it('reports HTTP 401 via onHttpError and keeps retrying', async () => {
        const { result, props } = render()
        await flush()

        act(() => calls[0].fail(new SSEHttpError(401)))
        await flush()

        expect(props.onHttpError).toHaveBeenCalledWith(401)
        expect(console.warn).not.toHaveBeenCalled()
        expect(result.current).toBe('retrying')

        await advance(1000)
        expect(calls).toHaveLength(2)
    })

    it('logs non-HTTP failures without calling onHttpError', async () => {
        const { props } = render()
        await flush()
        const failure = new TypeError('network down')

        act(() => calls[0].fail(failure))
        await flush()

        expect(console.warn).toHaveBeenCalledWith('[sidepanel-for-opencode] SSE disconnected', failure)
        expect(props.onHttpError).not.toHaveBeenCalled()
    })

    it('aborts the stream and resubscribes when the URL changes', async () => {
        const { rerender, props } = render()
        await flush()
        const firstSignal = calls[0].options.signal

        rerender({ ...props, url: 'http://localhost:5000/api/event' })
        await flush()

        expect(firstSignal.aborted).toBe(true)
        expect(calls).toHaveLength(2)
        expect(calls[1].url).toBe('http://localhost:5000/api/event')
        expect(calls[1].options.signal.aborted).toBe(false)
    })

    it('resubscribes when header values change but not when only the object identity changes', async () => {
        const { rerender, props } = render()
        await flush()

        rerender({ ...props, headers: { Authorization: 'Basic abc' } })
        await flush()
        expect(calls).toHaveLength(1)

        rerender({ ...props, headers: { Authorization: 'Basic changed' } })
        await flush()
        expect(calls).toHaveLength(2)
        expect(calls[1].options.headers).toEqual({ Authorization: 'Basic changed' })
    })

    it('aborts on unmount, cancels a pending retry and stops reporting', async () => {
        const { unmount, props } = render()
        await flush()
        act(() => calls[0].fail(new Error('down')))
        await flush()

        unmount()
        expect(calls[0].options.signal.aborted).toBe(true)

        await advance(60_000)
        expect(calls).toHaveLength(1)
        expect(props.onReconnect).not.toHaveBeenCalled()
    })

    it('does not report errors caused by its own abort', async () => {
        const { rerender, props } = render()
        await flush()

        // A rejection that arrives after the signal was aborted must be ignored.
        rerender({ ...props, enabled: false })
        act(() => calls[0].fail(new SSEHttpError(401)))
        await flush()

        expect(props.onHttpError).not.toHaveBeenCalled()
        expect(console.warn).not.toHaveBeenCalled()
    })

    it('returns to idle when disabled', async () => {
        const { result, rerender, props } = render()
        await flush()
        act(() => calls[0].open())
        expect(result.current).toBe('open')

        rerender({ ...props, enabled: false })
        await flush()
        expect(result.current).toBe('idle')
    })
})
