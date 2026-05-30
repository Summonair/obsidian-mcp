# @summonair/obsidian-mcp

An MCP server that gives Claude direct read/write access to your Obsidian vault. It can fetch and search notes, create notes on demand, and automatically log every Claude session as a structured markdown file with YAML frontmatter and tags.

## Features

- Read, write, append, list, and search vault notes
- Auto-record Claude sessions to `Claude Sessions/` with YAML frontmatter
- Tag sessions by project, type (feature/bugfix/refactor/…), language, and domain
- Toggle recording on/off at runtime or at install time via env var
- Call `end_session` on demand to append a closing summary

## Requirements

- Node.js 18+
- An Obsidian vault on disk

## Installation

### 1. Add to Claude Code CLI

```bash
claude mcp add obsidian -s user \
  -e OBSIDIAN_VAULT_PATH=/path/to/your/vault \
  -- npx @summonair/obsidian-mcp
```

To disable session recording by default:

```bash
claude mcp add obsidian -s user \
  -e OBSIDIAN_VAULT_PATH=/path/to/your/vault \
  -e OBSIDIAN_SESSIONS_ENABLED=false \
  -- npx @summonair/obsidian-mcp
```

### 2. Add to Claude Desktop

Edit `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "obsidian": {
      "command": "npx",
      "args": ["-y", "@summonair/obsidian-mcp"],
      "env": {
        "OBSIDIAN_VAULT_PATH": "/path/to/your/vault",
        "OBSIDIAN_SESSIONS_ENABLED": "true"
      }
    }
  }
}
```

### 3. From source

```bash
git clone https://github.com/Summonair/obsidian-mcp
cd obsidian-mcp
npm install && npm run build
# then point the command at: node /path/to/obsidian-mcp/dist/index.js
```

### 4. Add to `~/CLAUDE.md` (auto-session enforcement)

Create or append to `~/CLAUDE.md` to make Claude automatically start, log, and end sessions:

```markdown
## Obsidian Session Recording

The `obsidian` MCP server connects to my Obsidian vault. When it is available, follow all rules below automatically without being asked.

### At the start of every conversation

1. Call `recording_status` — if recording is disabled, skip the rest.
2. Determine the following from context:
   - **title**: short imperative phrase describing the task (e.g. "Add OAuth login", "Fix pagination bug")
   - **project**: the repo or project name — read from the current directory name or `package.json` name field if available; otherwise omit
   - **type**: `feature` | `bugfix` | `refactor` | `research` | `question` | `setup` | `other`
   - **tags**: add extra tags when relevant (e.g. `lang/typescript`, `domain/auth`, `tool/docker`)
3. Call `start_session` with all fields populated.

### During the conversation

Call `log_session` for: significant code written (`Code`), bugs found (`Bug`), decisions made (`Decision`),
commands run (`Output`), things researched (`Research`), errors fixed (`Fix`), or next steps (`Next Steps`).
Keep entries concise. Do not log every message.

### At the end of the conversation

Only call `end_session` when the user explicitly says they are done (e.g. "close the session", "summarize and save"). The session file is useful as-is from the logged entries even without a closing summary.

### Toggling recording

- "stop recording" → `toggle_recording(enabled: false)`
- "start recording" → `toggle_recording(enabled: true)`
- "are you recording?" → call `recording_status` and report back
```

---

## Tools

### Vault

| Tool | Description |
|---|---|
| `read_note` | Read a note by relative path |
| `write_note` | Create or overwrite a note |
| `append_note` | Append to an existing note (creates if missing) |
| `list_notes` | List `.md` files in a directory, optionally recursive |
| `search_notes` | Search by filename or content keyword |

### Sessions

| Tool | Description |
|---|---|
| `start_session` | Create a session log with YAML frontmatter and tags |
| `log_session` | Append a labeled section to the active session |
| `end_session` | Write summary, flip status to `completed`, close session |
| `get_active_session` | Return the current session file path |
| `recording_status` | Show whether recording is on and which session is active |
| `toggle_recording` | Enable or disable recording at runtime |

---

## Session file format

Each session is saved to `Claude Sessions/session-<timestamp>-<title>.md`:

```markdown
---
title: "Add OAuth login"
date: 2026-05-29
tags: ["claude/session", "type/feature", "project/my-app", "lang/typescript", "domain/auth"]
project: "my-app"
type: feature
---

# Add OAuth login

**Date:** 2026-05-29 22:30:00 UTC
**Project:** my-app
**Context:** User wants to add GitHub OAuth to the Express app

---

## Code

\`\`\`typescript
// auth middleware
\`\`\`

## Decision

Used passport-github2 over manual OAuth flow to avoid reinventing token exchange.

---

## Session Summary

**Ended:** 2026-05-29 23:15:00 UTC

Built GitHub OAuth login using passport-github2. Added /auth/github and /auth/github/callback routes. Sessions persisted with express-session. Next step: add logout route and protect dashboard pages.
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `OBSIDIAN_VAULT_PATH` | *(required)* | Absolute path to your Obsidian vault |
| `OBSIDIAN_SESSIONS_ENABLED` | `true` | Set to `false` to disable session recording at startup |
