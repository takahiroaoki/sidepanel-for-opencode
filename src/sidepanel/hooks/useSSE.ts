import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SSEHttpError, subscribeSSE } from '@/sidepanel/lib/sseClient'

export type SSEStatus = 'idle' | 'connecting' | 'open' | 'retrying'

export interface UseSSEOptions {
    url: string | null
    headers: Record<string, string>
    enabled: boolean
    /** Raw JSON payload of each `data:` event. */
    onEvent: (data: unknown) => void
    /** Called when the stream re-opens after a disconnect (use it to refetch state). */
    onReconnect?: () => void
    /** Called when the stream is rejected with an HTTP status (e.g. 401). */
    onHttpError?: (status: number) => void
}

const BASE_DELAY_MS = 1000
const MAX_DELAY_MS = 30_000

export function backoffDelay(attempt: number): number {
    const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1))
    return exp + Math.floor(Math.random() * 250)
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
        const timer = setTimeout(resolve, ms)
        signal.addEventListener(
            'abort',
            () => {
                clearTimeout(timer)
                resolve()
            },
            { once: true },
        )
    })
}

/** Subscribes to SSE via fetch + ReadableStream, reconnecting with exponential backoff. */
export function useSSE({ url, headers, enabled, onEvent, onReconnect, onHttpError }: UseSSEOptions): SSEStatus {
    const [status, setStatus] = useState<SSEStatus>('idle')
    const callbacks = useRef({ onEvent, onReconnect, onHttpError })
    useLayoutEffect(() => {
        callbacks.current = { onEvent, onReconnect, onHttpError }
    })

    // Re-subscribe only when the header *values* change.
    const headersKey = JSON.stringify(headers)

    useEffect(() => {
        if (!enabled || !url) {
            setStatus('idle')
            return
        }
        const controller = new AbortController()
        const { signal } = controller
        const requestHeaders = JSON.parse(headersKey) as Record<string, string>

        void (async () => {
            let attempt = 0
            let openedBefore = false
            while (!signal.aborted) {
                setStatus(attempt === 0 ? 'connecting' : 'retrying')
                try {
                    await subscribeSSE(url, {
                        headers: requestHeaders,
                        signal,
                        onOpen: () => {
                            setStatus('open')
                            if (openedBefore) callbacks.current.onReconnect?.()
                            openedBefore = true
                            attempt = 0
                        },
                        onMessage: (message) => callbacks.current.onEvent(message.data),
                    })
                } catch (error) {
                    if (signal.aborted) break
                    if (error instanceof SSEHttpError) callbacks.current.onHttpError?.(error.status)
                    else console.warn('[sidepanel-for-opencode] SSE disconnected', error)
                }
                if (signal.aborted) break
                attempt += 1
                setStatus('retrying')
                await sleep(backoffDelay(attempt), signal)
            }
        })()

        return () => controller.abort()
    }, [enabled, url, headersKey])

    return status
}
