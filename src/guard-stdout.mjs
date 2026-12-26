// Drop-in zero-dependency stdout protection shim for stdio MCP servers (Node 18+, MIT)
// Import at the VERY TOP of your MCP server entrypoint (before third-party libraries)
// so accidental console.log() calls go to stderr and never corrupt JSON-RPC framing.

export function installStdoutGuard({ redirectConsoleLog = true } = {}) {
  const rawStdoutWrite = process.stdout.write.bind(process.stdout);

  if (redirectConsoleLog) {
    console.log = (...args) => {
      console.error(...args);
    };
    console.info = (...args) => {
      console.error(...args);
    };
    console.debug = (...args) => {
      console.error(...args);
    };
  }

  return function sendJsonRpc(messageObj) {
    return rawStdoutWrite(JSON.stringify({ jsonrpc: '2.0', ...messageObj }) + '\n');
  };
}
