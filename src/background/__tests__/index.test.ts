import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type InstalledListener = () => void

function stubChrome(setPanelBehavior: (opts: { openPanelOnActionClick: boolean }) => Promise<void>) {
    const listeners: InstalledListener[] = []
    vi.stubGlobal('chrome', {
        sidePanel: { setPanelBehavior },
        runtime: { onInstalled: { addListener: (fn: InstalledListener) => listeners.push(fn) } },
    })
    return listeners
}

async function loadBackground() {
    vi.resetModules()
    await import('@/background/index')
}

describe('background service worker', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('enables opening the side panel on action click at start-up', async () => {
        const setPanelBehavior = vi.fn().mockResolvedValue(undefined)
        stubChrome(setPanelBehavior)

        await loadBackground()

        expect(setPanelBehavior).toHaveBeenCalledTimes(1)
        expect(setPanelBehavior).toHaveBeenCalledWith({ openPanelOnActionClick: true })
        expect(console.error).not.toHaveBeenCalled()
    })

    it('re-applies the behavior when the extension is installed or updated', async () => {
        const setPanelBehavior = vi.fn().mockResolvedValue(undefined)
        const listeners = stubChrome(setPanelBehavior)

        await loadBackground()
        expect(listeners).toHaveLength(1)

        listeners[0]()

        expect(setPanelBehavior).toHaveBeenCalledTimes(2)
        expect(setPanelBehavior).toHaveBeenLastCalledWith({ openPanelOnActionClick: true })
    })

    it('logs (and does not throw) when setPanelBehavior rejects', async () => {
        const failure = new Error('boom')
        const setPanelBehavior = vi.fn().mockRejectedValue(failure)
        stubChrome(setPanelBehavior)

        await loadBackground()
        // Let the rejected promise's catch handler run.
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(console.error).toHaveBeenCalledWith('[sidepanel-for-opencode] setPanelBehavior failed', failure)
    })
})
