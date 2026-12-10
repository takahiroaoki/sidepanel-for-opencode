import { useEffect, useState } from 'react'
import styles from './App.module.css'
import { ConnectionBanner } from './components/ConnectionBanner/ConnectionBanner'
import { Header } from './components/Header/Header'
import { MessageList } from './components/MessageList/MessageList'
import { PermissionList } from './components/PermissionList/PermissionList'
import { PromptInput } from './components/PromptInput/PromptInput'
import { SessionBar } from './components/SessionBar/SessionBar'
import { SettingsModal } from './components/SettingsModal/SettingsModal'
import { useOpenCode } from './hooks/useOpenCode/useOpenCode'
import { useSettings } from './hooks/useSettings/useSettings'

export default function App() {
    const { settings, saveSettings, sessionId, setSessionId, contextPrefs, setContextPrefs, loaded } = useSettings()
    const oc = useOpenCode(settings, sessionId, setSessionId, loaded)
    const [settingsOpen, setSettingsOpen] = useState(false)

    // First run with an auth error and no password: open settings right away.
    useEffect(() => {
        if (oc.connection.status === 'error' && oc.connection.errorKind === 'auth' && !settings.password)
            setSettingsOpen(true)
    }, [oc.connection.status, oc.connection.errorKind, settings.password])

    const connected = oc.connection.status === 'connected'
    const emptyHint = !connected
        ? 'Connect to an OpenCode server\nand your conversation will appear here.'
        : sessionId
          ? 'No messages yet.\nAsk a question about the page you have open.'
          : 'No sessions yet.\nCreate one with “+ New”, or just send a message.'

    return (
        <div className={styles.app}>
            <Header
                connection={oc.connection}
                sseStatus={oc.sseStatus}
                onOpenSettings={() => setSettingsOpen(true)}
                onReconnect={oc.reconnect}
            />
            <ConnectionBanner
                connection={oc.connection}
                serverUrl={settings.serverUrl}
                onRetry={oc.reconnect}
                onOpenSettings={() => setSettingsOpen(true)}
            />
            <PermissionList
                permissions={oc.permissions}
                replying={oc.replyingPermissions}
                errors={oc.permissionErrors}
                currentSessionId={sessionId}
                onReply={(request, decision, message) => void oc.replyPermission(request, decision, message)}
            />
            <SessionBar
                sessions={oc.sessions}
                sessionId={sessionId}
                loading={oc.sessionsLoading}
                disabled={!connected}
                onSelect={setSessionId}
                onReload={() => {
                    void oc.loadSessions()
                    oc.reloadMessages()
                }}
                onCreate={() => void oc.createSession()}
            />
            {oc.listError && (
                <div className={styles.listError} role="alert">
                    {oc.listError}
                </div>
            )}
            <MessageList
                messages={oc.messages}
                loading={oc.messagesLoading}
                busy={oc.busy}
                sessionId={sessionId}
                emptyHint={emptyHint}
            />
            <PromptInput
                busy={oc.busy}
                sending={oc.sending}
                disabled={!connected}
                commands={oc.commands}
                contextPrefs={contextPrefs}
                onContextPrefsChange={setContextPrefs}
                onSend={oc.send}
                onInterrupt={() => void oc.interrupt()}
                contextError={oc.contextError}
                sendError={oc.sendError}
                onClearErrors={oc.clearErrors}
            />
            <SettingsModal
                open={settingsOpen}
                settings={settings}
                onSave={saveSettings}
                onClose={() => setSettingsOpen(false)}
            />
        </div>
    )
}
