/**
 * POST endpoints that only read data. Read-only mode blocks every non-GET
 * request, but some APIs put their search behind POST. Paths listed here are
 * let through in read-only mode. Match is exact on the path, with or without
 * a leading slash, query string ignored. Add a path only after checking the
 * API docs say it changes nothing.
 */
const READ_ONLY_POST_PATHS = new Set([
  'people/search', // HiBob: look up employees by id/email
])

export function isReadOnlyPost(method: string, path: string): boolean {
  if (method.toUpperCase() !== 'POST') return false
  const bare = path.split('?', 1)[0].replace(/^\/+/, '').replace(/\/+$/, '')
  return READ_ONLY_POST_PATHS.has(bare)
}
