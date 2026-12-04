import { describe, it, expect } from 'vitest'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOL_ROOT, authDir, logsDir } from './paths.js'

describe('paths', () => {
  it('derives the tool root and namespaced dirs (portable, no hardcoded home)', () => {
    expect(TOOL_ROOT).toBe(dirname(fileURLToPath(new URL('../package.json', import.meta.url))))
    expect(authDir()).toBe(join(TOOL_ROOT, '.mcp-auth'))
    expect(authDir('example.com')).toBe(join(TOOL_ROOT, '.mcp-auth', 'example.com'))
    expect(logsDir()).toBe(join(TOOL_ROOT, 'logs'))
  })
})
