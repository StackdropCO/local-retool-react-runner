import { describe, expect, it, vi } from 'vitest'
import { createExploreRestResource, type ExploreRunner } from './exploreRestResource.js'
import { DEFAULT_EXPLORE_ROWS } from './retoolExplore.js'

const entry = { resourceName: 'fleet-uuid', displayName: 'Fleet 360', binding: 'fleet360' }

describe('createExploreRestResource', () => {
  it('serializes rawRequest input safely and preserves the Retool response shape', async () => {
    const explore = vi.fn<ExploreRunner>().mockResolvedValue({
      ran: true, truncated: false, data: { data: [{ uuid: 'one' }] },
    })
    const resource = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: false, endpoint: 'vehicles', explore,
    })
    const path = 'vehicle/`quoted`?filter="active"'

    await expect(resource.rawRequest({ method: 'get', path })).resolves.toEqual({ data: [{ uuid: 'one' }] })
    expect(explore).toHaveBeenCalledWith(
      `return await fleet360.rawRequest(${JSON.stringify({ method: 'GET', path })})`,
      expect.objectContaining({ rows: DEFAULT_EXPLORE_ROWS, allowMutative: true }),
    )
  })

  it('keeps query as a compatibility alias', async () => {
    const explore = vi.fn<ExploreRunner>().mockResolvedValue({ ran: true, data: { data: { ok: true } } })
    const resource = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: false, endpoint: 'vehicles', explore,
    })
    await expect(resource.query({ path: 'vehicle' })).resolves.toEqual({ data: { ok: true } })
  })

  it('lets configured read-only POSTs through in read-only mode', async () => {
    const explore = vi.fn<ExploreRunner>().mockResolvedValue({ ran: true, data: { data: { items: [] } } })
    const resource = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: false, endpoint: 'vehicles', explore,
      readOnlyPosts: new Set(['records/search']),
    })
    await expect(resource.rawRequest({ method: 'POST', path: '/records/search', body: '{}' }))
      .resolves.toEqual({ data: { items: [] } })
    await expect(resource.rawRequest({ method: 'POST', path: '/records/search/extra' }))
      .rejects.toThrow(/write blocked/i)
    await expect(resource.rawRequest({ method: 'DELETE', path: '/records/search' }))
      .rejects.toThrow(/write blocked/i)
    expect(explore).toHaveBeenCalledTimes(1)
  })

  it('blocks every POST in read-only mode when none are configured', async () => {
    const explore = vi.fn<ExploreRunner>()
    const resource = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: false, endpoint: 'vehicles', explore,
    })
    await expect(resource.rawRequest({ method: 'POST', path: '/records/search' }))
      .rejects.toThrow(/write blocked/i)
    expect(explore).not.toHaveBeenCalled()
  })

  it('blocks mutating methods before spawning unless writes are enabled', async () => {
    const explore = vi.fn<ExploreRunner>()
    const readOnly = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: false, endpoint: 'vehicles', explore,
    })
    await expect(readOnly.rawRequest({ method: 'POST', path: 'vehicle', body: { secret: true } }))
      .rejects.toThrow(/write blocked.*post/i)
    expect(explore).not.toHaveBeenCalled()

    explore.mockResolvedValue({ ran: true, data: { data: { ok: true } } })
    const writable = createExploreRestResource(entry, {
      checkoutDir: '/checkout', environmentName: 'staging', writes: true, endpoint: 'vehicles', explore,
    })
    await writable.rawRequest({ method: 'POST', path: 'vehicle' })
    expect(explore).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ allowMutative: true }))
  })
})
