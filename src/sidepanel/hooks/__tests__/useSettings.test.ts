import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, sanitizeSettings } from '@/sidepanel/hooks/useSettings'

describe('sanitizeSettings', () => {
    it('has no username in defaults', () => {
        expect(DEFAULT_SETTINGS).toEqual({ serverUrl: 'http://localhost:4096', password: '', maxContextLength: 30000 })
    })

    it('ignores a legacy username key left in storage', () => {
        const stored = {
            serverUrl: 'http://127.0.0.1:5000',
            username: 'someone',
            password: 'pw',
            maxContextLength: 1000,
        }
        const clean = sanitizeSettings(stored)
        expect(clean).toEqual({ serverUrl: 'http://127.0.0.1:5000', password: 'pw', maxContextLength: 1000 })
        expect('username' in clean).toBe(false)
    })

    it('falls back to defaults for missing or invalid values', () => {
        expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
        expect(sanitizeSettings({ serverUrl: '  ', password: 1, maxContextLength: -5 })).toEqual(DEFAULT_SETTINGS)
    })
})
