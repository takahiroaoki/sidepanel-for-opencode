import type { ContextMode, PageContext } from '../../types/opencode'

export const DEFAULT_MAX_CONTEXT_LENGTH = 30_000

export class PageContextError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PageContextError'
  }
}

const RESTRICTED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'chrome-search://',
  'chrome-untrusted://',
  'devtools://',
  'edge://',
  'brave://',
  'opera://',
  'vivaldi://',
  'about:',
  'view-source:',
  'https://chrome.google.com/webstore',
  'https://chromewebstore.google.com',
  'https://microsoftedge.microsoft.com/addons',
]

/** URLs where Chrome never allows script injection. */
export function isRestrictedUrl(url: string | undefined): boolean {
  if (!url) return false
  const lower = url.toLowerCase()
  return RESTRICTED_PREFIXES.some((prefix) => lower.startsWith(prefix))
}

export function truncateText(text: string, maxLength: number): { text: string; truncated: boolean } {
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : DEFAULT_MAX_CONTEXT_LENGTH
  if (text.length <= limit) return { text, truncated: false }
  return { text: text.slice(0, limit), truncated: true }
}

/** Collapses runs of blank lines / trailing spaces produced by innerText. */
export function compactWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

interface RawPage {
  title: string
  url: string
  selectedText: string
  bodyText: string
}

/**
 * Executed inside the target page via chrome.scripting.executeScript.
 * Must be self-contained (no closures / imports).
 */
function extractFromPage(): RawPage {
  return {
    title: document.title,
    url: location.href,
    selectedText: window.getSelection()?.toString() ?? '',
    bodyText: document.body?.innerText ?? '',
  }
}

/** Maps chrome.scripting errors to actionable messages (exported for tests). */
export function friendlyInjectionError(error: unknown, url?: string): PageContextError {
  const message = error instanceof Error ? error.message : String(error)
  if (/cannot access a chrome|chrome:\/\/|extensions gallery|cannot be scripted|chrome-extension/i.test(message)) {
    return new PageContextError('このページ（ブラウザ内部ページ / Web ストア等）は内容を読み取れません。通常の Web ページで実行するか、「ページ内容を添付」を OFF にしてください。')
  }
  // Checked before the generic permission branch: file:// errors also say "Cannot access contents of url".
  if (/file:\/\//i.test(message) || url?.startsWith('file://')) {
    return new PageContextError('ローカルファイルを読み取るには、拡張機能の詳細で「ファイルの URL へのアクセスを許可する」を ON にしてください。')
  }
  if (/cannot access contents of|permission|host/i.test(message)) {
    return new PageContextError(
      `このページ${url ? `（${url}）` : ''}へのアクセスが許可されていません。` +
        'chrome://extensions の本拡張機能の「詳細」で「サイトへのアクセス」を「すべてのサイト」にしてください。' +
        '「クリック時」に制限している場合は、このタブでツールバーの拡張機能アイコンをクリックすると一時的に許可されます。',
    )
  }
  return new PageContextError(`ページ内容の取得に失敗しました: ${message}`)
}

/** Extracts title / URL / selection / body text from the active tab. */
export async function getActivePageContext(maxLength: number = DEFAULT_MAX_CONTEXT_LENGTH): Promise<PageContext> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) throw new PageContextError('アクティブなタブが見つかりません。')
  if (isRestrictedUrl(tab.url)) {
    throw new PageContextError(
      `このページ（${tab.url}）はブラウザの制限により内容を読み取れません。通常の Web ページで実行するか、「ページ内容を添付」を OFF にしてください。`,
    )
  }

  let raw: RawPage | undefined
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractFromPage })
    raw = results[0]?.result as RawPage | undefined
  } catch (error) {
    throw friendlyInjectionError(error, tab.url)
  }
  if (!raw) throw new PageContextError('ページ内容を取得できませんでした（結果が空です）。')

  const body = truncateText(compactWhitespace(raw.bodyText), maxLength)
  const selection = truncateText(raw.selectedText.trim(), maxLength)
  return {
    title: raw.title || tab.title || '',
    url: raw.url || tab.url || '',
    selectedText: selection.text,
    bodyText: body.text,
    truncated: body.truncated || selection.truncated,
  }
}

/** Returns a backtick fence longer than any backtick run inside `text`. */
export function fenceFor(text: string): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length))
  return '`'.repeat(Math.max(3, longest + 1))
}

function codeBlock(text: string): string {
  const fence = fenceFor(text)
  return `${fence}text\n${text}\n${fence}`
}

/**
 * Combines the user's message with page context as Markdown.
 * - `none`: user text only.
 * - `full`: title, URL, selection (if any) and page body.
 * - `selection`: title, URL and the selected text only.
 */
export function buildPromptWithContext(userText: string, context: PageContext | null, mode: ContextMode): string {
  const text = userText.trim()
  if (mode === 'none' || !context) return text

  const lines: string[] = [
    text,
    '',
    '---',
    '',
    '## 参照中の Web ページ',
    '',
    `- タイトル: ${context.title || '(無題)'}`,
    `- URL: ${context.url}`,
  ]

  const selection = context.selectedText.trim()
  if (mode === 'selection') {
    lines.push('', '### 選択テキスト', '')
    lines.push(selection ? codeBlock(selection) : '(選択テキストはありません)')
  } else {
    if (selection) lines.push('', '### 選択テキスト', '', codeBlock(selection))
    lines.push('', `### ページ本文${context.truncated ? '（上限文字数で切り詰め済み）' : ''}`, '')
    lines.push(context.bodyText ? codeBlock(context.bodyText) : '(本文テキストはありません)')
  }
  return lines.join('\n')
}
