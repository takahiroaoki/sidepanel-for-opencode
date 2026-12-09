import { useEffect, useState } from 'react'
import { ConnectionBanner } from './components/ConnectionBanner'
import { Header } from './components/Header'
import { MessageList } from './components/MessageList'
import { PermissionList } from './components/PermissionList'
import { PromptInput } from './components/PromptInput'
import { SessionBar } from './components/SessionBar'
import { SettingsModal } from './components/SettingsModal'
import { useOpenCode } from './hooks/useOpenCode'
import { useSettings } from './hooks/useSettings'
import styles from './App.module.css'

export default function App() {
  const { settings, saveSettings, sessionId, setSessionId, contextPrefs, setContextPrefs, loaded } = useSettings()
  const oc = useOpenCode(settings, sessionId, setSessionId, loaded)
  const [settingsOpen, setSettingsOpen] = useState(false)

  // First run with an auth error and no password: open settings right away.
  useEffect(() => {
    if (oc.connection.status === 'error' && oc.connection.errorKind === 'auth' && !settings.password) setSettingsOpen(true)
  }, [oc.connection.status, oc.connection.errorKind, settings.password])

  const connected = oc.connection.status === 'connected'
  const emptyHint = !connected
    ? 'OpenCode サーバーに接続すると\nここに会話が表示されます。'
    : sessionId
      ? 'メッセージはまだありません。\n開いているページについて質問してみましょう。'
      : 'セッションがありません。\n「＋新規」で作成するか、そのまま送信してください。'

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
