#!/usr/bin/env node
// CLI entrypoint for mcp-ci-inspector (Zero Dependencies, Node 18+, MIT)
import { inspectMcpServer, formatTextReport, formatMarkdownReport } from '../src/inspector.mjs';

function printHelp() {
  console.log(`mcp-ci-inspector (Zero-Dependency Stdio MCP Server CI Auditor)

Usage:
  node bin/mcp-inspect.mjs [options] -- <command> [args...]

Options:
  --call <toolName>    Invoke a live tool smoke test via tools/call
  --args <json>        JSON arguments object for --call (default: {})
  --timeout <ms>       Per-request timeout in ms (default: 4000)
  --max-ms <ms>        Max latency budget for --call in ms (default: 2000)
  --markdown           Output a GitHub PR / CI Markdown summary table
  --json               Output raw JSON report
  -h, --help           Show this help text

Example:
  node bin/mcp-inspect.mjs --call echo_safe --args '{"text":"hello"}' -- node server.mjs`);
}

function parseCliArgs(argv) {
  const opts = {
    timeoutMs: 4000,
    maxLatencyMs: 2000,
    callTool: null,
    callArgsJson: '{}',
    markdown: false,
    json: false,
    help: false,
    serverCmd: [],
  };

  const sepIdx = argv.indexOf('--');
  const flagPart = sepIdx === -1 ? argv : argv.slice(0, sepIdx);
  if (sepIdx !== -1) {
    opts.serverCmd = argv.slice(sepIdx + 1);
  }

  for (let i = 0; i < flagPart.length; i += 1) {
    const arg = flagPart[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--markdown') {
      opts.markdown = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--call' && flagPart[i + 1]) {
      opts.callTool = flagPart[++i];
    } else if (arg === '--args' && flagPart[i + 1]) {
      opts.callArgsJson = flagPart[++i];
    } else if (arg === '--timeout' && flagPart[i + 1]) {
      opts.timeoutMs = Number(flagPart[++i]) || 4000;
    } else if (arg === '--max-ms' && flagPart[i + 1]) {
      opts.maxLatencyMs = Number(flagPart[++i]) || 2000;
    } else if (sepIdx === -1) {
      opts.serverCmd = flagPart.slice(i);
      break;
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || opts.serverCmd.length === 0) {
    printHelp();
    process.exit(opts.help ? 0 : 2);
  }

  let smokeCall = null;
  if (opts.callTool) {
    let parsedArgs;
    try {
      parsedArgs = JSON.parse(opts.callArgsJson);
    } catch (err) {
      console.error(`Error: invalid JSON passed to --args: ${err.message}`);
      process.exit(2);
    }
    smokeCall = { name: opts.callTool, arguments: parsedArgs };
  }

  const [command, ...args] = opts.serverCmd;
  const report = await inspectMcpServer({
    command,
    args,
    timeoutMs: opts.timeoutMs,
    maxLatencyMs: opts.maxLatencyMs,
    smokeCall,
  });

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (opts.markdown) {
    console.log(formatMarkdownReport(report));
  } else {
    console.log(formatTextReport(report));
  }

  process.exit(report.ok ? 0 : 1);
}

main();
