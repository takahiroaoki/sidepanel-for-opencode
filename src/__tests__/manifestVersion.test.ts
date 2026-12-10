import { describe, expect, it } from 'vitest'
import { isChromeVersion, resolveExtensionVersion } from '../manifestVersion'

describe('resolveExtensionVersion', () => {
    it('uses package.json version by default', () => {
        expect(resolveExtensionVersion('0.1.0', undefined)).toBe('0.1.0')
        expect(resolveExtensionVersion('0.1.0', '')).toBe('0.1.0')
    })

    it('prefers a valid EXT_VERSION', () => {
        expect(resolveExtensionVersion('0.1.0', '1.2.3')).toBe('1.2.3')
        expect(resolveExtensionVersion('0.1.0', '1.2.3.4')).toBe('1.2.3.4')
        expect(resolveExtensionVersion('0.1.0', '2')).toBe('2')
    })

    it('ignores an invalid EXT_VERSION with a warning', () => {
        const warnings: string[] = []
        expect(resolveExtensionVersion('0.1.0', 'v1.2.3', (m) => warnings.push(m))).toBe('0.1.0')
        expect(resolveExtensionVersion('0.1.0', '1.2.3-beta.1', (m) => warnings.push(m))).toBe('0.1.0')
        expect(warnings).toHaveLength(2)
    })

    it('strips semver pre-release/build suffixes from package.json version', () => {
        expect(resolveExtensionVersion('0.2.0-beta.1', undefined)).toBe('0.2.0')
        expect(resolveExtensionVersion('0.2.0+build.5', undefined)).toBe('0.2.0')
    })

    it('throws when package.json version is unusable', () => {
        expect(() => resolveExtensionVersion('latest', undefined)).toThrow()
    })
})

describe('isChromeVersion', () => {
    it('validates format and range', () => {
        expect(isChromeVersion('1.2.3')).toBe(true)
        expect(isChromeVersion('1.2.3.4.5')).toBe(false)
        expect(isChromeVersion('1.70000')).toBe(false)
        expect(isChromeVersion('1.a')).toBe(false)
    })
})
