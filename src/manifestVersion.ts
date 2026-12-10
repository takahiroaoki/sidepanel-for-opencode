/** Chrome manifest `version`: 1–4 dot-separated integers (each 0–65535). */
export const CHROME_VERSION_RE = /^\d+(?:\.\d+){0,3}$/

export function isChromeVersion(value: string): boolean {
    return CHROME_VERSION_RE.test(value) && value.split('.').every((n) => Number(n) <= 65535)
}

/**
 * Resolves the manifest version.
 * - `envVersion` (EXT_VERSION) wins when it is a valid Chrome version.
 * - Otherwise `package.json` version is used (semver pre-release / build suffix stripped).
 */
export function resolveExtensionVersion(
    packageVersion: string,
    envVersion: string | undefined,
    warn: (message: string) => void = () => {},
): string {
    const env = envVersion?.trim()
    if (env) {
        if (isChromeVersion(env)) return env
        warn(`EXT_VERSION="${env}" is not a valid Chrome manifest version; falling back to package.json version.`)
    }
    const base = packageVersion.trim().replace(/[-+].*$/, '')
    if (!isChromeVersion(base)) {
        throw new Error(`package.json version "${packageVersion}" cannot be used as a Chrome manifest version.`)
    }
    return base
}
