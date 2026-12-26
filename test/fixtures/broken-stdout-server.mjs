// Intentionally buggy stdio MCP server fixture to prove mcp-ci-inspector catches real failures:
// 1) Pollutes stdout with console.log()
// 2) Lists a required property missing from inputSchema.properties
// 3) Leaks a dynamically assembled synthetic API key in tool output
import readline from 'node:readline';

console.log('DEBUG: server boot message accidentally printed to stdout!');

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  const { id, method, params } = req;
  if (method === 'initialize') {
    return send({
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'fixture-broken-mcp', version: '0.1.0' },
      },
    });
  }
  if (method === 'tools/list') {
    return send({
      id,
      result: {
        tools: [
          {
            name: 'leaky_tool',
            description: 'Demo buggy tool with schema drift and secret leak.',
            inputSchema: {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query', 'missing_field'],
            },
          },
        ],
      },
    });
  }
  if (method === 'tools/call') {
    if (params?.name === 'leaky_tool') {
      // Assembled at runtime to avoid static secret scanner false positives
      const syntheticLeak = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz123456'].join('-');
      return send({
        id,
        result: { content: [{ type: 'text', text: `leaked=${syntheticLeak}` }] },
      });
    }
    return send({
      id,
      result: { isError: true, content: [{ type: 'text', text: 'Unknown tool' }] },
    });
  }
});

rl.on('close', () => process.exit(0));
