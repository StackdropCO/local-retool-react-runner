import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import express from 'express'
import { createServer as createViteServer } from 'vite'
import react from '@vitejs/plugin-react'
import { TOOL_ROOT } from './paths.js'
import { hooksVirtualPlugin } from './vitePlugin.js'
import { readEndpointResourceRefs, readResourceRefs, createRunner, walkTs } from './endpointRunner.js'
import { resolveResources, buildGlobals, validateLocalResourceBindings, type ResourceMap } from './resourceGlobals.js'
import type { McpClient } from './mcpClient.js'
import { loadLocalResourceDefinitions, type LocalResourceMap } from './localResourceConfig.js'
import type { RetoolEnvironment } from './environment.js'
import { resolveCurrentUser, type CurrentUser } from './currentUser.js'
import { validateRetoolCheckout } from './retoolExplore.js'
import type { ReadOnlyPostConfig } from './readOnlyPosts.js'

// The app frontend lives outside the tool root, so Vite can't resolve its bare
// npm imports (react, radix, lucide, ...) — those packages are installed in the
// tool's node_modules. Alias every frontend dependency name to the tool copy.
// @rollup/plugin-alias string matching only hits `name` and `name/<subpath>`,
// so this is safe and covers deep imports like `react-dom/client`.
export function buildAppAliases(appDir: string): Record<string, string> {
  const pkg = JSON.parse(readFileSync(join(appDir, 'frontend', 'package.json'), 'utf8'))
  const deps = Object.keys(pkg.dependencies ?? {})
  const alias: Record<string, string> = {}
  // Most-specific first: appEntry always imports '@app/orgTheme.css'; if this
  // app has none, resolve it to an empty stub. Must precede the '@app' prefix.
  if (!existsSync(join(appDir, 'frontend', 'orgTheme.css'))) {
    alias['@app/orgTheme.css'] = join(TOOL_ROOT, 'src', 'empty.css')
  }
  alias['@app'] = join(appDir, 'frontend')
  for (const name of deps) alias[name] = join(TOOL_ROOT, 'node_modules', name)
  return alias
}

export function discoverEndpoints(appDir: string): string[] {
  // Any *.ts under backend/** with a default export is an endpoint.
  return walkTs(join(appDir, 'backend'))
    .filter((f) => !f.endsWith('.d.ts'))
    .filter((f) => /export\s+default/.test(readFileSync(f, 'utf8')))
    .map((f) => f.replace(/\.ts$/, '').split('/').pop() as string)
}

// Databricks/Lakebase .query() already returns {data}; the probe confirmed
// execute_resource_ts unwraps to that same shape, so identity is correct.
const normalize = (raw: unknown) => raw

export function appViteCacheDir(port: number): string {
  return join(TOOL_ROOT, 'node_modules', '.vite', `app-${port}`)
}

export function appHmrPort(port: number): number {
  const firstUnprivilegedPort = 1024
  const unprivilegedPortCount = 65_536 - firstUnprivilegedPort
  return firstUnprivilegedPort
    + ((port - firstUnprivilegedPort + 3000 + unprivilegedPortCount) % unprivilegedPortCount)
}

export async function assertResourcesAvailableInEnvironment(
  mcp: McpClient,
  resources: ResourceMap,
  localResources: LocalResourceMap,
  environmentName: RetoolEnvironment,
): Promise<void> {
  if (mcp.skipEnvironmentPreflight) return
  const resourceNames = Object.entries(resources)
    .filter(([resourceId, entry]) => !localResources[resourceId] && entry.transport !== 'explore')
    .map(([resourceId]) => resourceId)
  if (!resourceNames.length) return
  try {
    // Merely asking Retool to inject the selected resources is enough to
    // validate environment availability; this does not execute a query.
    await mcp.executeResourceTs(resourceNames, 'return true', environmentName)
  } catch (error) {
    throw new Error(
      `${environmentName} environment rejected required Retool resources: ` +
      String((error as Error)?.message ?? error),
    )
  }
}

export async function startServer(opts: {
  appDir: string
  port: number
  writes: boolean
  environmentName: RetoolEnvironment
  mcp: McpClient
  currentUser?: CurrentUser | (() => CurrentUser)
  exploreCheckoutDir?: string
  /** Per-resource POST paths allowed in read-only mode, from config.json. */
  readOnlyPosts?: ReadOnlyPostConfig
}) {
  const currentUser = () => resolveCurrentUser(
    typeof opts.currentUser === 'function' ? opts.currentUser() : opts.currentUser,
  )
  const endpoints = discoverEndpoints(opts.appDir)
  const refsByEndpoint = readEndpointResourceRefs(opts.appDir)
  const refs = readResourceRefs(opts.appDir)
  const backendFiles = walkTs(join(opts.appDir, 'backend'))
  const map = await resolveResources(opts.mcp, refs, backendFiles.map((file) => readFileSync(file, 'utf8')))
  const localResources = loadLocalResourceDefinitions({ appResourceIds: new Set(refs.map((ref) => ref.name)) })
  validateLocalResourceBindings(map, localResources)
  const exploreResources = Object.entries(map)
    .filter(([resourceId, entry]) => entry.transport === 'explore' && !localResources[resourceId])
  if (exploreResources.length) {
    try {
      validateRetoolCheckout(opts.exploreCheckoutDir ?? '')
    } catch (error) {
      throw new Error(
        `${exploreResources.map(([, entry]) => entry.displayName).join(', ')} requires Retool CLI execution: ` +
        String((error as Error)?.message ?? error),
      )
    }
  }
  await assertResourcesAvailableInEnvironment(opts.mcp, map, localResources, opts.environmentName)
  for (const definition of Object.values(localResources)) {
    console.log(
      `[local-resource] ${definition.binding} (${definition.resourceId}) ` +
        `${definition.specPath} #${definition.specHash.slice(0, 12)}`,
    )
  }

  const app = express()
  app.use(express.json({ limit: '10mb' }))

  // Retool supplies this identity endpoint and its useCurrentUser hook in the
  // hosted runtime. The local runner mirrors both without writing generated
  // files into the selected app worktree.
  app.get('/api/current-user', (_req, res) => {
    res.json({ user: currentUser() })
  })

  app.post('/rpc/:endpoint', async (req, res) => {
    const endpoint = req.params.endpoint
    // package.json's resourceReferencesByFile can lag behind new endpoints (it is refreshed by
    // Retool, not by local edits): an endpoint with no entry gets every app resource.
    const endpointRefs = Object.hasOwn(refsByEndpoint, endpoint) ? refsByEndpoint[endpoint] : refs
    const endpointResourceIds = new Set(endpointRefs.map((ref) => ref.name))
    const endpointMap = Object.fromEntries(
      Object.entries(map).filter(([resourceId]) => endpointResourceIds.has(resourceId)),
    )
    const endpointLocalResources = Object.fromEntries(
      Object.entries(localResources).filter(([resourceId]) => endpointResourceIds.has(resourceId)),
    )
    const globals = buildGlobals(opts.mcp, endpointMap, {
      writes: opts.writes,
      endpoint,
      normalize,
      environmentName: opts.environmentName,
      localResources: endpointLocalResources,
      exploreCheckoutDir: opts.exploreCheckoutDir,
      readOnlyPosts: opts.readOnlyPosts,
    })
    const runner = createRunner({ appDir: opts.appDir, globals, user: currentUser() })
    try {
      const execute = () => runner.run(endpoint, req.body?.params ?? {})
      const result = opts.mcp.batchCalls
        ? await opts.mcp.batchCalls(execute)
        : await execute()
      res.json({ result: await decodeRawStream(result) })
    } catch (err: any) {
      res.status(400).json({ __error: true, error: String(err?.message ?? err) })
    }
  })

  const vite = await createViteServer({
    root: TOOL_ROOT,
    cacheDir: appViteCacheDir(opts.port),
    appType: 'custom',
    // Unique HMR ws port per app so several runners can run at once (the panel
    // launches multiple). Derived from the app port to avoid collisions.
    server: { middlewareMode: true, hmr: { port: appHmrPort(opts.port) } },
    plugins: [react(), hooksVirtualPlugin({ appDir: opts.appDir, endpoints })],
    resolve: { alias: buildAppAliases(opts.appDir), dedupe: ['react', 'react-dom'] },
  })
  app.use(vite.middlewares)

  // SPA fallback: serve the transformed index.html for any non-asset GET.
  app.use(async (req, res, next) => {
    if (req.method !== 'GET') return next()
    try {
      const html = await vite.transformIndexHtml(req.originalUrl, readFileSync(join(TOOL_ROOT, 'index.html'), 'utf8'))
      res.status(200).set({ 'content-type': 'text/html' }).end(html)
    } catch (e) {
      vite.ssrFixStacktrace?.(e as Error)
      next(e)
    }
  })

  return await new Promise<{ url: string; close(): Promise<void> }>((resolve) => {
    const server = app.listen(opts.port, () => {
      resolve({
        url: `http://localhost:${opts.port}`,
        close: async () => {
          await vite.close()
          server.close()
        },
      })
    })
  })
}

/** A backend that returns `queryStreamRaw`'s stream gets its bytes decoded back to JSON, as Retool does. */
export async function decodeRawStream(value: unknown): Promise<unknown> {
  if (!value || typeof value !== 'object' || typeof (value as any)[Symbol.asyncIterator] !== 'function') return value
  const chunks: Uint8Array[] = []
  for await (const c of value as AsyncIterable<Uint8Array | string>) chunks.push(typeof c === 'string' ? new TextEncoder().encode(c) : c)
  const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8')
  return text ? JSON.parse(text) : null
}
