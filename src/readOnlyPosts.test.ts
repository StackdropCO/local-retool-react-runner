import { describe, expect, it } from 'vitest'
import { isReadOnlyPost, parseReadOnlyPosts, readOnlyPostsFor } from './readOnlyPosts.js'

describe('read-only POST allowlist', () => {
  it('is empty unless configured', () => {
    expect(parseReadOnlyPosts(undefined)).toEqual({})
    expect(isReadOnlyPost('POST', '/search', readOnlyPostsFor({}, { resourceName: 'id-1' }))).toBe(false)
  })

  it('matches a resource by id or display name, exact path only', () => {
    const config = parseReadOnlyPosts({ 'id-1': ['/search'], 'Orders API': ['orders/query/'] })
    const allowed = readOnlyPostsFor(config, { resourceName: 'id-1', displayName: 'Orders API' })
    expect(isReadOnlyPost('post', '/search?x=1', allowed)).toBe(true)
    expect(isReadOnlyPost('POST', 'orders/query', allowed)).toBe(true)
    expect(isReadOnlyPost('POST', '/search/more', allowed)).toBe(false)
    expect(isReadOnlyPost('PUT', '/search', allowed)).toBe(false)
    const other = readOnlyPostsFor(config, { resourceName: 'id-2', displayName: 'Other' })
    expect(isReadOnlyPost('POST', '/search', other)).toBe(false)
  })

  it('rejects malformed config', () => {
    expect(() => parseReadOnlyPosts(['/search'])).toThrow(/must be an object/)
    expect(() => parseReadOnlyPosts({ api: '/search' })).toThrow(/list of non-empty paths/)
    expect(() => parseReadOnlyPosts({ api: ['/'] })).toThrow(/list of non-empty paths/)
  })
})
