import { defineManifest } from '@crxjs/vite-plugin'
import pkg from '../package.json' with { type: 'json' }
import { resolveExtensionVersion } from './manifestVersion.ts'

// package.json version by default; CI can override with EXT_VERSION (e.g. from a v1.2.3 tag).
const version = resolveExtensionVersion(pkg.version, process.env.EXT_VERSION, (message) =>
    console.warn(`[manifest] ${message}`),
)

export default defineManifest({
    manifest_version: 3,
    name: 'SidePanel for OpenCode',
    version,
    description:
        'Send the current page (title, URL, body or selection) to a local OpenCode server session from the Chrome side panel.',
    permissions: ['sidePanel', 'activeTab', 'scripting', 'storage'],
    // All http(s) pages: lets the side panel read the active tab after switching tabs
    // without re-clicking the action (also covers http://localhost / 127.0.0.1 for the API).
    host_permissions: ['http://*/*', 'https://*/*'],
    action: {
        default_title: 'SidePanel for OpenCode',
    },
    background: {
        service_worker: 'src/background/index.ts',
        type: 'module',
    },
    side_panel: {
        default_path: 'src/sidepanel/index.html',
    },
})
