/**
 * Background service worker.
 *
 * Chrome-recommended way to open/close the side panel when the toolbar icon
 * is clicked: let Chrome handle the action click via setPanelBehavior.
 * (No default_popup is declared, so the action click is free for this.)
 */
function enableOpenOnActionClick(): void {
    chrome.sidePanel
        .setPanelBehavior({ openPanelOnActionClick: true })
        .catch((error: unknown) => console.error('[sidepanel-for-opencode] setPanelBehavior failed', error))
}

// Runs on every service worker start-up.
enableOpenOnActionClick()

// Also (re)apply on install / update.
chrome.runtime.onInstalled.addListener(() => {
    enableOpenOnActionClick()
})
