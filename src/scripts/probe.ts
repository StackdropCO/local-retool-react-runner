import { readConfig } from '../config.js'
import { connectMcp } from '../mcpClient.js'
import { MCP_URL } from '../paths.js'

async function main() {
  const url = MCP_URL || readConfig().mcpUrl
  if (!url) throw new Error('Set RETOOL_MCP_URL or save an MCP URL in the control panel.')

  const mcp = await connectMcp(url)
  try {
    const groups = await mcp.listGroups()
    console.log(`[probe] Retool MCP is reachable. Visible groups returned: ${groups.length}.`)
  } finally {
    await mcp.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exit(1)
})
