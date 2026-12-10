import { memo, useMemo } from 'react'
import { CopyButton } from '#components/CopyButton/CopyButton'
import { type MdInline, parseInline, parseMarkdownBlocks } from '#lib/markdownFormatter/markdownFormatter'
import styles from './Markdown.module.css'

function Inline({ nodes }: { nodes: MdInline[] }) {
    return (
        <>
            {nodes.map((n, i) => {
                switch (n.type) {
                    case 'code':
                        return (
                            <code key={i} className={styles.inlineCode}>
                                {n.text}
                            </code>
                        )
                    case 'bold':
                        return <strong key={i}>{n.text}</strong>
                    case 'link':
                        return (
                            <a key={i} href={n.href} target="_blank" rel="noopener noreferrer" className={styles.link}>
                                {n.text}
                            </a>
                        )
                    default:
                        return <span key={i}>{n.text}</span>
                }
            })}
        </>
    )
}

/** Renders text lines; `# heading` lines are emphasized. All content is rendered as React text nodes. */
function TextBlock({ text }: { text: string }) {
    const lines = text.split('\n')
    return (
        <div className={styles.text}>
            {lines.map((line, i) => {
                const heading = /^(#{1,6})\s+(.*)$/.exec(line)
                if (heading) {
                    return (
                        <div key={i} className={styles.heading} data-level={heading[1].length}>
                            <Inline nodes={parseInline(heading[2])} />
                        </div>
                    )
                }
                return (
                    <div key={i} className={line.trim() === '' ? styles.blank : undefined}>
                        <Inline nodes={parseInline(line)} />
                    </div>
                )
            })}
        </div>
    )
}

function CodeBlock({ lang, code, closed }: { lang: string; code: string; closed: boolean }) {
    return (
        <div className={styles.codeBlock}>
            <div className={styles.codeHeader}>
                <span className={styles.lang}>{lang || 'text'}</span>
                {!closed && <span className={styles.streaming}>…</span>}
                <CopyButton text={code} />
            </div>
            <pre className={styles.pre}>
                <code>{code}</code>
            </pre>
        </div>
    )
}

export const Markdown = memo(function Markdown({ source }: { source: string }) {
    const blocks = useMemo(() => parseMarkdownBlocks(source), [source])
    return (
        <div className={styles.markdown}>
            {blocks.map((b, i) =>
                b.type === 'code' ? (
                    <CodeBlock key={i} lang={b.lang} code={b.code} closed={b.closed} />
                ) : (
                    <TextBlock key={i} text={b.text} />
                ),
            )}
        </div>
    )
})
