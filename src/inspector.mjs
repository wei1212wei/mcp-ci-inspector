// Zero-dependency stdio MCP Server Smoke-Test & Protocol/Security Auditor (Node 18+, MIT)
import { spawn } from 'node:child_process';

export const SECRET_PATTERNS = [
  { type: 'ANTHROPIC_KEY', regex: /\bsk-ant-(?:api\d+-)?[A-Za-z0-9_-]{20,}\b/g },
  { type: 'OPENAI_KEY', regex: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { type: 'GITHUB_TOKEN', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { type: 'GOOGLE_API_KEY', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'AWS_ACCESS_KEY', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'STRIPE_KEY', regex: /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}\b/g },
  { type: 'STRIPE_WEBHOOK', regex: /\bwhsec_[0-9A-Za-z]{16,}\b/g },
  { type: 'SLACK_TOKEN', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g },
  { type: 'JWT_TOKEN', regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  { type: 'PRIVATE_KEY_HEADER', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { type: 'DB_CREDENTIAL_URL', regex: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s]+:[^@\s]+@[^\s]+/gi },
];

export function scanForSecrets(text) {
  const str = String(text ?? '');
  const found = [];
  for (const { type, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    if (regex.test(str)) {
      found.push(type);
    }
  }
  return found;
}

export function validateToolSchemas(tools) {
  const issues = [];
  if (!Array.isArray(tools)) {
    return [{ code: 'TOOLS_NOT_ARRAY', detail: 'tools/list result.tools must be an array' }];
  }

  const seen = new Set();
  for (let i = 0; i < tools.length; i += 1) {
    const tool = tools[i];
    if (!tool || typeof tool !== 'object') {
      issues.push({ code: 'INVALID_TOOL_ENTRY', detail: `tools[${i}] is not an object` });
      continue;
    }

    const name = typeof tool.name === 'string' ? tool.name.trim() : '';
    if (!name) {
      issues.push({ code: 'MISSING_TOOL_NAME', detail: `tools[${i}] is missing a non-empty string name` });
    } else if (seen.has(name)) {
      issues.push({ code: 'DUPLICATE_TOOL_NAME', detail: `Duplicate tool name "${name}"` });
    } else {
      seen.add(name);
    }

    if (typeof tool.description !== 'string' || tool.description.trim().length < 4) {
      issues.push({
        code: 'MISSING_DESCRIPTION',
        detail: `Tool "${name || i}" needs a clear description (>=4 chars) for reliable LLM routing`,
      });
    }

    const schema = tool.inputSchema;
    if (!schema || typeof schema !== 'object' || schema.type !== 'object') {
      issues.push({
        code: 'INVALID_INPUT_SCHEMA',
        detail: `Tool "${name || i}" inputSchema must be a JSON Schema object with type: "object"`,
      });
    } else {
      const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
      if (Array.isArray(schema.required)) {
        for (const reqKey of schema.required) {
          if (!Object.prototype.hasOwnProperty.call(props, reqKey)) {
            issues.push({
              code: 'REQUIRED_PROP_MISSING',
              detail: `Tool "${name || i}" lists "${reqKey}" in required[], but it is missing from inputSchema.properties`,
            });
          }
        }
      }
    }

    const secretHits = scanForSecrets(JSON.stringify(tool));
    if (secretHits.length > 0) {
      issues.push({
        code: 'SECRET_IN_TOOL_METADATA',
        detail: `Tool "${name || i}" schema/description contains secret-like pattern(s): ${secretHits.join(', ')}`,
      });
    }
  }

  return issues;
}

export function classifyStdoutPollution(lines) {
  const details = {
    deprecationWarnings: 0,
    ansiEscapes: 0,
    genericLogs: 0,
    remediation: [],
  };
  for (const ln of lines) {
    if (/(DeprecationWarning|ExperimentalWarning|FutureWarning|UserWarning|Warning:)/i.test(ln)) {
      details.deprecationWarnings += 1;
    } else if (/\x1b\[[0-9;]*m/.test(ln)) {
      details.ansiEscapes += 1;
    } else {
      details.genericLogs += 1;
    }
  }
  if (details.deprecationWarnings > 0) {
    details.remediation.push('Suppress noisy runtime warnings via NODE_NO_WARNINGS=1 / PYTHONWARNINGS=ignore or redirect warnings to stderr');
  }
  if (details.genericLogs > 0 || details.ansiEscapes > 0) {
    details.remediation.push('Redirect app/dependency console.log() to stderr (see src/guard-stdout.mjs)');
  }
  return details;
}

export async function inspectMcpServer({
  command,
  args = [],
  cwd = process.cwd(),
  timeoutMs = 4000,
  maxLatencyMs = 2000,
  smokeCall = null,
}) {
  if (!command) {
    throw new Error('Missing MCP server command to spawn.');
  }

  const checks = [];
  const corruptedStdoutLines = [];
  const stderrChunks = [];
  const timings = {};
  const pending = new Map();

  let serverInfo = null;
  let protocolVersion = null;
  let tools = [];
  let childExited = false;
  let exitCode = null;
  let spawnError = null;

  const child = spawn(command, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  child.on('error', (err) => {
    spawnError = err;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    pending.clear();
  });

  child.on('exit', (code) => {
    childExited = true;
    exitCode = code;
    for (const { reject, timer } of pending.values()) {
      clearTimeout(timer);
      reject(new Error(`MCP server exited unexpectedly (code=${code}) before responding`));
    }
    pending.clear();
  });

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderrChunks.push(chunk);
  });

  let stdoutBuffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    let idx;
    while ((idx = stdoutBuffer.indexOf('\n')) !== -1) {
      const rawLine = stdoutBuffer.slice(0, idx).replace(/\r$/, '');
      stdoutBuffer = stdoutBuffer.slice(idx + 1);
      if (!rawLine.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(rawLine);
      } catch {
        corruptedStdoutLines.push(rawLine.slice(0, 140));
        continue;
      }
      if (!msg || msg.jsonrpc !== '2.0') {
        corruptedStdoutLines.push(rawLine.slice(0, 140));
        continue;
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        entry.resolve(msg);
      }
    }
  });

  let nextId = 1;
  function sendRequest(method, params = {}) {
    const id = nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      if (spawnError) return reject(spawnError);
      if (childExited) return reject(new Error(`Server already exited (code=${exitCode})`));
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for "${method}" response`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(payload);
    });
  }

  function sendNotification(method, params = {}) {
    if (!childExited && !child.stdin.destroyed) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    }
  }

  try {
    // 1. Initialize handshake
    const t0 = performance.now();
    const initResp = await sendRequest('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcp-ci-inspector', version: '1.0.0' },
    });
    timings.initializeMs = Math.round(performance.now() - t0);

    if (initResp.error || !initResp.result || !initResp.result.protocolVersion) {
      checks.push({
        id: 'INITIALIZE_HANDSHAKE',
        status: 'fail',
        detail: `Invalid initialize response: ${JSON.stringify(initResp.error || initResp.result).slice(0, 160)}`,
      });
    } else {
      protocolVersion = initResp.result.protocolVersion;
      serverInfo = initResp.result.serverInfo || null;
      checks.push({
        id: 'INITIALIZE_HANDSHAKE',
        status: 'pass',
        detail: `Handshake OK (${serverInfo?.name || 'unnamed'} ${serverInfo?.version || ''}, protocol ${protocolVersion}, ${timings.initializeMs}ms)`.replace(/\s+/g, ' '),
      });
      sendNotification('notifications/initialized', {});
    }

    // 2. tools/list + schema validation
    const t1 = performance.now();
    const listResp = await sendRequest('tools/list', {});
    timings.toolsListMs = Math.round(performance.now() - t1);

    if (listResp.error || !listResp.result || !Array.isArray(listResp.result.tools)) {
      checks.push({
        id: 'TOOLS_LIST_VALID',
        status: 'fail',
        detail: `tools/list failed: ${JSON.stringify(listResp.error || listResp.result).slice(0, 160)}`,
      });
    } else {
      tools = listResp.result.tools;
      const schemaIssues = validateToolSchemas(tools);
      if (schemaIssues.length === 0) {
        checks.push({
          id: 'TOOLS_LIST_VALID',
          status: 'pass',
          detail: `${tools.length} tool(s) passed JSON Schema & metadata checks (${timings.toolsListMs}ms)`,
        });
      } else {
        checks.push({
          id: 'TOOLS_LIST_VALID',
          status: 'fail',
          detail: schemaIssues.map((x) => `[${x.code}] ${x.detail}`).join('; '),
        });
      }
    }

    // 3. Unknown tool graceful error handling (must not crash)
    const t2 = performance.now();
    const errResp = await sendRequest('tools/call', {
      name: '__mcp_ci_inspector_unknown_tool__',
      arguments: {},
    });
    timings.unknownToolMs = Math.round(performance.now() - t2);

    const handledGracefully = Boolean(errResp.error) || Boolean(errResp.result?.isError);
    checks.push({
      id: 'GRACEFUL_UNKNOWN_TOOL',
      status: handledGracefully ? 'pass' : 'fail',
      detail: handledGracefully
        ? `Returned structured error without crashing (${timings.unknownToolMs}ms)`
        : 'Server returned success for an unknown tool name instead of JSON-RPC error or isError: true',
    });

    // 4. Optional live smoke tool call + latency + secret-leak audit
    if (smokeCall && smokeCall.name) {
      const t3 = performance.now();
      const callResp = await sendRequest('tools/call', {
        name: smokeCall.name,
        arguments: smokeCall.arguments || {},
      });
      timings.smokeCallMs = Math.round(performance.now() - t3);

      const hasValidContent =
        !callResp.error &&
        callResp.result &&
        !callResp.result.isError &&
        Array.isArray(callResp.result.content);

      checks.push({
        id: 'SMOKE_TOOL_CALL',
        status: hasValidContent ? 'pass' : 'fail',
        detail: hasValidContent
          ? `Tool "${smokeCall.name}" succeeded in ${timings.smokeCallMs}ms (${callResp.result.content.length} content block(s))`
          : `Tool "${smokeCall.name}" failed: ${JSON.stringify(callResp.error || callResp.result).slice(0, 160)}`,
      });

      checks.push({
        id: 'LATENCY_BUDGET',
        status: timings.smokeCallMs <= maxLatencyMs ? 'pass' : 'fail',
        detail: `${timings.smokeCallMs}ms vs max ${maxLatencyMs}ms budget`,
      });

      const secretHits = scanForSecrets(JSON.stringify(callResp.result ?? {}));
      checks.push({
        id: 'NO_SECRET_LEAK_IN_OUTPUT',
        status: secretHits.length === 0 ? 'pass' : 'fail',
        detail:
          secretHits.length === 0
            ? 'No credential patterns detected in tool output'
            : `Detected secret-like token(s) in tool response: ${secretHits.join(', ')}`,
      });
    }
  } catch (err) {
    checks.push({
      id: 'PROTOCOL_EXECUTION',
      status: 'fail',
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // 5. Clean stdin-EOF shutdown check
  let cleanShutdown = false;
  if (!childExited) {
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        if (!childExited) child.kill('SIGTERM');
        resolve();
      }, 1200);
      child.once('exit', () => {
        clearTimeout(killTimer);
        cleanShutdown = true;
        resolve();
      });
      if (!child.stdin.destroyed) {
        child.stdin.end();
      }
    });
  } else {
    cleanShutdown = exitCode === 0;
  }

  checks.push({
    id: 'CLEAN_SHUTDOWN',
    status: cleanShutdown ? 'pass' : 'warn',
    detail: cleanShutdown
      ? 'Server exited cleanly when stdin closed'
      : 'Server did not exit on stdin EOF within 1200ms (terminated via SIGTERM)',
  });

  // 6. Strict stdout framing check (catches console.log / print / dependency DeprecationWarning pollution!)
  const pollutionSummary = classifyStdoutPollution(corruptedStdoutLines);
  const pollutionHint =
    pollutionSummary.remediation.length > 0 ? ` Fix: ${pollutionSummary.remediation.join('; ')}.` : '';
  const pollutionTags = [];
  if (pollutionSummary.deprecationWarnings > 0) pollutionTags.push(`${pollutionSummary.deprecationWarnings} warning(s)`);
  if (pollutionSummary.ansiEscapes > 0) pollutionTags.push(`${pollutionSummary.ansiEscapes} ANSI log(s)`);
  if (pollutionSummary.genericLogs > 0) pollutionTags.push(`${pollutionSummary.genericLogs} plain log(s)`);

  checks.unshift({
    id: 'CLEAN_STDOUT_FRAMING',
    status: corruptedStdoutLines.length === 0 ? 'pass' : 'fail',
    detail:
      corruptedStdoutLines.length === 0
        ? 'Zero non-JSON-RPC lines leaked onto stdout'
        : `${corruptedStdoutLines.length} corrupted non-JSON-RPC stdout line(s) [${pollutionTags.join(', ')}] (e.g. "${corruptedStdoutLines[0]}").${pollutionHint}`,
  });

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    command,
    args,
    serverInfo,
    protocolVersion,
    toolsCount: tools.length,
    toolNames: tools.map((t) => t.name).filter(Boolean),
    timings,
    checks,
    corruptedStdoutLines,
    stdoutPollution: pollutionSummary,
    stderrPreview: stderrChunks.join('').trim().slice(0, 400),
  };
}

export function formatTextReport(report) {
  const lines = [];
  const header = report.ok ? 'PASS' : 'FAIL';
  lines.push(`mcp-ci-inspector [${header}] — ${report.command} ${report.args.join(' ')}`.trim());
  if (report.serverInfo?.name) {
    lines.push(`Server: ${report.serverInfo.name} ${report.serverInfo.version || ''} | Protocol: ${report.protocolVersion} | Tools: ${report.toolsCount}`);
  }
  lines.push('');
  for (const check of report.checks) {
    const badge = check.status === 'pass' ? '✓' : check.status === 'warn' ? '!' : '✗';
    lines.push(`  ${badge} ${check.id}: ${check.detail}`);
  }
  return lines.join('\n');
}

export function formatMarkdownReport(report) {
  const lines = [
    `### MCP CI Inspector — ${report.ok ? 'PASS' : 'FAIL'}`,
    '',
    `- **Command:** \`${[report.command, ...report.args].join(' ')}\``,
    `- **Server:** ${report.serverInfo?.name ? `\`${report.serverInfo.name}\` (${report.serverInfo.version || 'unversioned'})` : 'unknown'} | **Protocol:** \`${report.protocolVersion || 'n/a'}\` | **Tools:** \`${report.toolsCount}\``,
    '',
    '| Check | Status | Details |',
    '| :--- | :--- | :--- |',
  ];
  for (const check of report.checks) {
    const icon = check.status === 'pass' ? 'PASS' : check.status === 'warn' ? 'WARN' : 'FAIL';
    lines.push(`| \`${check.id}\` | **${icon}** | ${check.detail.replace(/\|/g, '\\|')} |`);
  }
  return lines.join('\n');
}
