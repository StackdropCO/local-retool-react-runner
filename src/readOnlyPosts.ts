/**
 * POST endpoints that only read data. Read-only mode blocks every non-GET
 * request, but some APIs put their search behind POST. The runner ships with
 * no built-in list: each setup names its own paths per resource in
 * config.json, keyed by resource id or display name:
 *
 *   "readOnlyPosts": { "My REST resource": ["/people/search"] }
 *
 * Match is exact on the path, with or without leading or trailing slashes,
 * query string ignored. Add a path only after checking the API docs say it
 * changes nothing.
 */
export type ReadOnlyPostConfig = Record<string, string[]>

export function normalizePostPath(path: string): string {
  return path.split('?', 1)[0].replace(/^\/+/, '').replace(/\/+$/, '')
}

export function parseReadOnlyPosts(value: unknown): ReadOnlyPostConfig {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('config.json readOnlyPosts must be an object of resource name to path list')
  }
  const out: ReadOnlyPostConfig = {}
  for (const [resource, paths] of Object.entries(value)) {
    if (!Array.isArray(paths) || !paths.every((path) => typeof path === 'string' && normalizePostPath(path))) {
      throw new Error(`config.json readOnlyPosts["${resource}"] must be a list of non-empty paths`)
    }
    out[resource] = paths
  }
  return out
}

/** Paths allowed for one resource, matched by its id or its display name. */
export function readOnlyPostsFor(
  config: ReadOnlyPostConfig | undefined,
  resource: { resourceName: string; displayName?: string },
): Set<string> {
  const paths = [
    ...(config?.[resource.resourceName] ?? []),
    ...(resource.displayName ? config?.[resource.displayName] ?? [] : []),
  ]
  return new Set(paths.map(normalizePostPath))
}

export function isReadOnlyPost(method: string, path: string, allowed: ReadonlySet<string>): boolean {
  if (method.toUpperCase() !== 'POST' || !allowed.size) return false
  return allowed.has(normalizePostPath(path))
}
