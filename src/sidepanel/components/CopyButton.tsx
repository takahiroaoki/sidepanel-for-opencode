import { useEffect, useState } from 'react'
import styles from './CopyButton.module.css'

interface Props {
    text: string
    label?: string
    className?: string
}

export function CopyButton({ text, label = 'Copy', className }: Props) {
    const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')

    useEffect(() => {
        if (state === 'idle') return
        const timer = setTimeout(() => setState('idle'), 1500)
        return () => clearTimeout(timer)
    }, [state])

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text)
            setState('copied')
        } catch {
            setState('failed')
        }
    }

    return (
        <button type="button" className={`${styles.button} ${className ?? ''}`} onClick={copy} aria-live="polite">
            {state === 'copied' ? 'Copied' : state === 'failed' ? 'Failed' : label}
        </button>
    )
}
