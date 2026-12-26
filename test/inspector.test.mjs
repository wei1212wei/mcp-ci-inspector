import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { inspectMcpServer, validateToolSchemas, classifyStdoutPollution } from '../src/inspector.mjs';
import { installStdoutGuard } from '../src/guard-stdout.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const goodServer = path.join(repoRoot, 'test', 'fixtures', 'good-server.mjs');
const brokenServer = path.join(repoRoot, 'test', 'fixtures', 'broken-stdout-server.mjs');
const cliPath = path.join(repoRoot, 'bin', 'mcp-inspect.mjs');

test('validateToolSchemas detects duplicate names, missing descriptions & required property drift', () => {
  const issues = validateToolSchemas([
    { name: 'dup', description: 'Valid tool', inputSchema: { type: 'object', properties: {}, required: ['ghost'] } },
    { name: 'dup', description: '', inputSchema: { type: 'string' } },
  ]);
  const codes = new Set(issues.map((i) => i.code));
  assert.ok(codes.has('REQUIRED_PROP_MISSING'));
  assert.ok(codes.has('DUPLICATE_TOOL_NAME'));
  assert.ok(codes.has('MISSING_DESCRIPTION'));
  assert.ok(codes.has('INVALID_INPUT_SCHEMA'));
});

test('inspectMcpServer passes clean stdio MCP server including live smoke tool call', async () => {
  const report = await inspectMcpServer({
    command: process.execPath,
    args: [goodServer],
    smokeCall: { name: 'echo_safe', arguments: { text: 'ci-ok' } },
  });
  assert.equal(report.ok, true);
  assert.equal(report.serverInfo?.name, 'fixture-good-mcp');
  assert.equal(report.corruptedStdoutLines.length, 0);
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c.status]));
  assert.equal(byId.CLEAN_STDOUT_FRAMING, 'pass');
  assert.equal(byId.INITIALIZE_HANDSHAKE, 'pass');
  assert.equal(byId.TOOLS_LIST_VALID, 'pass');
  assert.equal(byId.GRACEFUL_UNKNOWN_TOOL, 'pass');
  assert.equal(byId.SMOKE_TOOL_CALL, 'pass');
  assert.equal(byId.NO_SECRET_LEAK_IN_OUTPUT, 'pass');
});

test('inspectMcpServer catches stdout console.log pollution, required-prop drift & leaked secrets', async () => {
  const report = await inspectMcpServer({
    command: process.execPath,
    args: [brokenServer],
    smokeCall: { name: 'leaky_tool', arguments: { query: 'test' } },
  });
  assert.equal(report.ok, false);
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c.status]));
  assert.equal(byId.CLEAN_STDOUT_FRAMING, 'fail');
  assert.equal(byId.TOOLS_LIST_VALID, 'fail');
  assert.equal(byId.NO_SECRET_LEAK_IN_OUTPUT, 'fail');
});

test('CLI returns exit code 0 with Markdown summary on clean server and exit code 1 on broken server', () => {
  const okRun = spawnSync(
    process.execPath,
    [cliPath, '--markdown', '--call', 'echo_safe', '--args', '{"text":"ping"}', '--', process.execPath, goodServer],
    { encoding: 'utf8' }
  );
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.ok(okRun.stdout.includes('### MCP CI Inspector — PASS'));

  const failRun = spawnSync(
    process.execPath,
    [cliPath, '--', process.execPath, brokenServer],
    { encoding: 'utf8' }
  );
  assert.equal(failRun.status, 1);
  assert.ok(failRun.stdout.includes('CLEAN_STDOUT_FRAMING'));
});

test('v1.1.0 classifyStdoutPollution detects third-party DeprecationWarning leaks and suggests remediation', () => {
  const res = classifyStdoutPollution([
    '(node:1234) [DEP0040] DeprecationWarning: The punycode module is deprecated.',
    'DEBUG: stray console.log',
  ]);
  assert.equal(res.deprecationWarnings, 1);
  assert.equal(res.genericLogs, 1);
  assert.ok(res.remediation.some((r) => r.includes('NODE_NO_WARNINGS=1')));
  assert.ok(res.remediation.some((r) => r.includes('guard-stdout.mjs')));
});

test('v1.1.0 installStdoutGuard redirects console.log to stderr while returning clean JSON-RPC writer', () => {
  const origLog = console.log;
  const origErr = console.error;
  const captured = [];
  try {
    console.error = (...args) => captured.push(args.join(' '));
    const sendJsonRpc = installStdoutGuard();
    assert.equal(typeof sendJsonRpc, 'function');
    console.log('accidental debug output');
    assert.deepEqual(captured, ['accidental debug output']);
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
});
