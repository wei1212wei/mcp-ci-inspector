// Clean reference stdio MCP server fixture (strict stderr logging, clean JSON-RPC stdout)
import readline from 'node:readline';

const TOOLS = [
  {
    name: 'echo_safe',
    description: 'Echoes sanitized plain text back to verify round-trip MCP tool execution.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Plain text input to echo.' },
      },
      required: ['text'],
    },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
}

console.error('[good-server] listening on stdio');

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === 'initialize') {
    return send({
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture-good-mcp', version: '1.0.0' },
      },
    });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') {
    return send({ id, result: { tools: TOOLS } });
  }
  if (method === 'tools/call') {
    if (params?.name === 'echo_safe' && typeof params?.arguments?.text === 'string') {
      return send({
        id,
        result: { content: [{ type: 'text', text: `echo:${params.arguments.text}` }] },
      });
    }
    return send({
      id,
      result: { isError: true, content: [{ type: 'text', text: `Unknown or invalid tool: ${params?.name}` }] },
    });
  }
  if (id !== undefined) {
    send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
});

rl.on('close', () => process.exit(0));
