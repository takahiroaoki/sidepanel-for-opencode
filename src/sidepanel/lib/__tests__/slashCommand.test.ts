import { describe, expect, it } from 'vitest'
import { filterCommands, getSlashQuery, normalizeCommandName, parseSlashCommand } from '@/sidepanel/lib/slashCommand'

describe('parseSlashCommand', () => {
    it('parses a bare command', () => {
        expect(parseSlashCommand('/init')).toEqual({ name: 'init', args: '' })
    })

    it('parses a command with arguments (multi-line preserved)', () => {
        expect(parseSlashCommand('/review  HEAD~1 --strict ')).toEqual({ name: 'review', args: 'HEAD~1 --strict' })
        expect(parseSlashCommand('/goal fix bug\nsecond line')).toEqual({ name: 'goal', args: 'fix bug\nsecond line' })
    })

    it('ignores leading whitespace', () => {
        expect(parseSlashCommand('  /init')).toEqual({ name: 'init', args: '' })
    })

    it('returns null for normal text', () => {
        expect(parseSlashCommand('hello /init')).toBeNull()
        expect(parseSlashCommand('')).toBeNull()
        expect(parseSlashCommand('/')).toBeNull()
        expect(parseSlashCommand('/ init')).toBeNull()
        expect(parseSlashCommand('//comment')).toBeNull()
        expect(parseSlashCommand('/usr/bin/env is a path')).toBeNull()
    })

    it('treats unknown commands as normal text when a list is given', () => {
        const known = [{ name: 'init' }, { name: '/review' }]
        expect(parseSlashCommand('/review x', known)).toEqual({ name: 'review', args: 'x' })
        expect(parseSlashCommand('/unknown x', known)).toBeNull()
    })
})

describe('normalizeCommandName', () => {
    it('strips leading slashes and whitespace', () => {
        expect(normalizeCommandName('/review')).toBe('review')
        expect(normalizeCommandName(' //init ')).toBe('init')
        expect(normalizeCommandName('plain')).toBe('plain')
    })
})

describe('getSlashQuery / filterCommands', () => {
    it('returns the partial name while typing', () => {
        expect(getSlashQuery('/')).toBe('')
        expect(getSlashQuery('/rev')).toBe('rev')
        expect(getSlashQuery('/review ')).toBeNull()
        expect(getSlashQuery('text')).toBeNull()
    })

    it('ranks prefix matches before substring matches', () => {
        const cmds = [{ name: 'preview' }, { name: 'review' }, { name: 'init' }]
        expect(filterCommands(cmds, 'rev').map((c) => c.name)).toEqual(['review', 'preview'])
        expect(filterCommands(cmds, '').map((c) => c.name)).toEqual(['preview', 'review', 'init'])
    })
})
