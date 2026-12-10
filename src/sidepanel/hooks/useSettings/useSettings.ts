import { useCallback, useEffect, useState } from 'react'
import type { ConnectionSettings } from '#/types/opencode'
import { DEFAULT_MAX_CONTEXT_LENGTH } from '#lib/pageContext/pageContext'

export const DEFAULT_SETTINGS: ConnectionSettings = {
    serverUrl: 'http://localhost:4096',
    password: '',
    maxContextLength: DEFAULT_MAX_CONTEXT_LENGTH,
}

export interface ContextPrefs {
    /** “Attach page content” */
    attachPage: boolean
    /** “Selected text only” */
    selectionOnly: boolean
}

export const DEFAULT_CONTEXT_PREFS: ContextPrefs = { attachPage: true, selectionOnly: false }

const KEY_SETTINGS = 'settings'
const KEY_SESSION = 'selectedSessionId'
const KEY_CONTEXT = 'contextPrefs'

/** chrome.storage.local when available (extension), in-memory otherwise (plain `vite` dev page). */
const memoryStore: Record<string, unknown> = {}
const hasChromeStorage = () => typeof chrome !== 'undefined' && !!chrome.storage?.local

async function storageGet(keys: string[]): Promise<Record<string, unknown>> {
    if (hasChromeStorage()) return chrome.storage.local.get(keys)
    return Object.fromEntries(keys.filter((k) => k in memoryStore).map((k) => [k, memoryStore[k]]))
}

async function storageSet(items: Record<string, unknown>): Promise<void> {
    if (hasChromeStorage()) return chrome.storage.local.set(items)
    Object.assign(memoryStore, items)
}

async function storageRemove(key: string): Promise<void> {
    if (hasChromeStorage()) return chrome.storage.local.remove(key)
    delete memoryStore[key]
}

/**
 * Builds clean settings from stored data. Only known keys are copied, so
 * obsolete keys from older versions (e.g. `username`) are ignored and are
 * dropped from storage on the next save.
 */
export function sanitizeSettings(value: unknown): ConnectionSettings {
    const v = (typeof value === 'object' && value !== null ? value : {}) as Partial<
        Record<keyof ConnectionSettings, unknown>
    >
    const max = Number(v.maxContextLength)
    return {
        serverUrl:
            typeof v.serverUrl === 'string' && v.serverUrl.trim() ? v.serverUrl.trim() : DEFAULT_SETTINGS.serverUrl,
        password: typeof v.password === 'string' ? v.password : '',
        maxContextLength: Number.isFinite(max) && max > 0 ? Math.floor(max) : DEFAULT_SETTINGS.maxContextLength,
    }
}

export function useSettings() {
    const [settings, setSettings] = useState<ConnectionSettings>(DEFAULT_SETTINGS)
    const [sessionId, setSessionIdState] = useState<string | null>(null)
    const [contextPrefs, setContextPrefsState] = useState<ContextPrefs>(DEFAULT_CONTEXT_PREFS)
    const [loaded, setLoaded] = useState(false)

    useEffect(() => {
        let cancelled = false
        storageGet([KEY_SETTINGS, KEY_SESSION, KEY_CONTEXT])
            .then((items) => {
                if (cancelled) return
                setSettings(sanitizeSettings(items[KEY_SETTINGS]))
                setSessionIdState(typeof items[KEY_SESSION] === 'string' ? (items[KEY_SESSION] as string) : null)
                const prefs = items[KEY_CONTEXT] as Partial<ContextPrefs> | undefined
                setContextPrefsState({ ...DEFAULT_CONTEXT_PREFS, ...(prefs ?? {}) })
            })
            .catch((error: unknown) => console.error('[sidepanel-for-opencode] failed to load settings', error))
            .finally(() => !cancelled && setLoaded(true))
        return () => {
            cancelled = true
        }
    }, [])

    const saveSettings = useCallback(async (next: ConnectionSettings) => {
        const clean = sanitizeSettings(next)
        setSettings(clean)
        await storageSet({ [KEY_SETTINGS]: clean })
    }, [])

    const setSessionId = useCallback((id: string | null) => {
        setSessionIdState(id)
        const op = id ? storageSet({ [KEY_SESSION]: id }) : storageRemove(KEY_SESSION)
        op.catch((error: unknown) => console.error('[sidepanel-for-opencode] failed to persist session', error))
    }, [])

    const setContextPrefs = useCallback((next: ContextPrefs) => {
        setContextPrefsState(next)
        storageSet({ [KEY_CONTEXT]: next }).catch((error: unknown) =>
            console.error('[sidepanel-for-opencode] failed to persist context prefs', error),
        )
    }, [])

    return { settings, saveSettings, sessionId, setSessionId, contextPrefs, setContextPrefs, loaded }
}
