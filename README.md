# mcp-ci-inspector (Zero-Dependency Stdio MCP Server CI Auditor, Node 18+, MIT)

[![CI](https://github.com/wei1212wei/mcp-ci-inspector/actions/workflows/ci.yml/badge.svg)](https://github.com/wei1212wei/mcp-ci-inspector/actions/workflows/ci.yml)

Smoke-test and audit **any stdio Model Context Protocol (MCP) server** — whether written in **Node.js, Python (FastMCP), Go, or Rust** — right in your terminal or GitHub Actions CI, with **zero runtime dependencies** (`0` `npm install` needed).

- **Design & Lint MCP Schemas Visually (100% Browser-Local):** [MCP Tool JSON Schema Builder & Config Linter](https://wei1212wei.github.io/mcp-schema-builder/)
- **Need a Clean Pure-Node MCP Server Starter?** [mcp-server-minimal-starter](https://github.com/wei1212wei/mcp-server-minimal-starter)
- **All 27 Free Zero-Backend Dev Tools:** https://wei1212wei.github.io/

---

## Why Run an MCP Protocol Auditor in CI?

Manually restarting Claude Desktop or Cursor after every commit is slow — and the nastiest MCP bugs fail silently:

1. **Corrupted `stdout` JSON-RPC framing (`CLEAN_STDOUT_FRAMING`, enhanced in `v1.1.0`):** One stray `console.log()`, `print()`, or **third-party dependency `DeprecationWarning` / `FutureWarning`** written to `stdout` breaks Claude/Cursor silently. `mcp-ci-inspector` classifies warning vs app stdout leaks, suggests exact fixes (`NODE_NO_WARNINGS=1` / `PYTHONWARNINGS=ignore`), and ships a zero-dep drop-in **`src/guard-stdout.mjs`** helper that redirects accidental `console.log()` calls to `stderr`.
2. **Schema & `required[]` drift (`TOOLS_LIST_VALID`):** Catches missing descriptions, duplicate tool names, invalid `inputSchema.type`, and `required` keys missing from `properties`.
3. **Unhandled bad tool calls (`GRACEFUL_UNKNOWN_TOOL`):** Sends a nonexistent tool call and verifies the server returns a structured JSON-RPC error or `isError: true` instead of crashing.
4. **Live smoke call, latency budget & secret-leak scan (`SMOKE_TOOL_CALL`, `LATENCY_BUDGET`, `NO_SECRET_LEAK_IN_OUTPUT`):** Runs a real `tools/call`, enforces `--max-ms`, and scans tool metadata & outputs for accidentally echoed API keys, JWTs, or DB credentials.
5. **Clean EOF shutdown (`CLEAN_SHUTDOWN`):** Verifies your server exits gracefully when `stdin` closes instead of leaking zombie processes.

---

## 20-Second Quickstart

```bash
# 1. Clone (zero npm dependencies!)
git clone https://github.com/wei1212wei/mcp-ci-inspector.git
cd mcp-ci-inspector

# 2. Run the built-in unit & live stdio MCP tests (Node 18+)
node --test

# 3. Audit ANY local stdio MCP server (Node, Python, Go, Rust...)
node bin/mcp-inspect.mjs -- node /path/to/your/mcp-server.mjs
node bin/mcp-inspect.mjs -- python3 /path/to/your/fastmcp_server.py

# 4. Run a live smoke tool call with latency cap & GitHub Actions Markdown report
node bin/mcp-inspect.mjs --markdown --max-ms 1500 \
  --call echo_safe --args '{"text":"hello"}' \
  -- node test/fixtures/good-server.mjs
```

---

## Full Zero-Dependency MIT Dev Starter Suite (All Green CI)

| Repository | Purpose |
| :--- | :--- |
| [mcp-ci-inspector](https://github.com/wei1212wei/mcp-ci-inspector) | Zero-dep stdio MCP server protocol, `stdout`-framing, schema & secret-leak CI auditor |
| [mcp-server-minimal-starter](https://github.com/wei1212wei/mcp-server-minimal-starter) | Pure Node 18+ JSON-RPC 2.0 stdio MCP server (`0` npm deps) with E2E stdio tests |
| [git-agent-hooks](https://github.com/wei1212wei/git-agent-hooks) | Native `.githooks` (`pre-commit` secrets/conflicts + `pre-push` main guard — zero Husky) |
| [claude-code-guardrails-kit](https://github.com/wei1212wei/claude-code-guardrails-kit) | Hardened `.claude/settings.json` + fail-closed `guard-bash.sh` & `guard-main-push.sh` (`v1.0.1`) |
| [llm-prompt-eval-starter](https://github.com/wei1212wei/llm-prompt-eval-starter) | Zero-dep LLM prompt regression runner with hard-fail `assert` vs soft `warn` severities (`v1.1.0`) |
| [ai-context-budget-cli](https://github.com/wei1212wei/ai-context-budget-cli) | Terminal & CI repo LLM token budget, agent-rule bloat & secret-leak auditor |
| [chrome-mv3-zero-backend-starter](https://github.com/wei1212wei/chrome-mv3-zero-backend-starter) | Review-friendly Chrome MV3 boilerplate + `privacy.html` + CWS preflight CLI |

---

## Want 50 Production AI Coding Prompts + 10 Lean Stack Rules + CLI Secret Redactor?

Grab our **[2026 AI Coding Agent Playbook & 50-Prompt Vault](https://weiwave3.gumroad.com/l/ai-coding-vault/LAUNCH25)** (**$3.75 one-time** — 25% off $5 with code `LAUNCH25`):
- 10 lean (`<35`-line) stack-specific `AGENTS.md` / `CLAUDE.md` templates
- 50 copy-paste debugging, architecture, security review & TDD prompts (Markdown + PromptSlash JSON)
- Standalone zero-dependency Node CLI log secret redactor

*(Free `$0+` Starter Pack also available at https://weiwave3.gumroad.com/l/dpxrvc)*

## License
MIT
