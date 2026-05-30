#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";

const VAULT_PATH = process.env.OBSIDIAN_VAULT_PATH ?? "";
const SESSIONS_DIR = "Claude Sessions";

// Session recording toggle — set OBSIDIAN_SESSIONS_ENABLED=false to disable at install time
let recordingEnabled = process.env.OBSIDIAN_SESSIONS_ENABLED !== "false";
let activeSessionPath: string | null = null;

function vaultPath(relative: string): string {
  if (!VAULT_PATH) throw new Error("OBSIDIAN_VAULT_PATH is not set");
  const vaultRoot = path.resolve(VAULT_PATH);
  const resolved = path.resolve(vaultRoot, relative);
  if (resolved !== vaultRoot && !resolved.startsWith(vaultRoot + path.sep)) {
    throw new Error("Path escapes vault directory");
  }
  return resolved;
}

function ensureDir(filePath: string) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function sessionTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function formatDate(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

// ─── Server setup ─────────────────────────────────────────────────────────────

const server = new McpServer({
  name: "obsidian-mcp",
  version: "1.0.0",
});

// ─── Vault: read_note ─────────────────────────────────────────────────────────

server.tool(
  "read_note",
  "Read a note from the Obsidian vault by its relative path (e.g. 'folder/note.md')",
  { note_path: z.string().describe("Relative path to the note within the vault") },
  async ({ note_path }) => {
    try {
      const full = vaultPath(note_path);
      if (!fs.existsSync(full)) {
        return { content: [{ type: "text", text: `Note not found: ${note_path}` }], isError: true };
      }
      return { content: [{ type: "text", text: fs.readFileSync(full, "utf-8") }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Vault: write_note ────────────────────────────────────────────────────────

server.tool(
  "write_note",
  "Create or overwrite a note in the Obsidian vault",
  {
    note_path: z.string().describe("Relative path for the note (e.g. 'folder/note.md')"),
    content: z.string().describe("Full markdown content to write"),
    overwrite: z.boolean().optional().default(false).describe("Allow overwriting an existing note"),
  },
  async ({ note_path, content, overwrite }) => {
    try {
      const full = vaultPath(note_path);
      if (fs.existsSync(full) && !overwrite) {
        return {
          content: [{ type: "text", text: `Note already exists: ${note_path}. Set overwrite=true to replace it.` }],
          isError: true,
        };
      }
      ensureDir(full);
      fs.writeFileSync(full, content, "utf-8");
      return { content: [{ type: "text", text: `Written: ${note_path}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Vault: append_note ───────────────────────────────────────────────────────

server.tool(
  "append_note",
  "Append content to an existing note (or create it if it doesn't exist)",
  {
    note_path: z.string().describe("Relative path to the note"),
    content: z.string().describe("Markdown content to append"),
  },
  async ({ note_path, content }) => {
    try {
      const full = vaultPath(note_path);
      ensureDir(full);
      fs.appendFileSync(full, "\n" + content, "utf-8");
      return { content: [{ type: "text", text: `Appended to: ${note_path}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Vault: list_notes ────────────────────────────────────────────────────────

server.tool(
  "list_notes",
  "List all markdown notes in a vault directory (defaults to vault root)",
  {
    directory: z.string().optional().default("").describe("Relative directory path, empty for vault root"),
    recursive: z.boolean().optional().default(false).describe("List notes in subdirectories too"),
  },
  async ({ directory, recursive }) => {
    try {
      const full = vaultPath(directory);
      if (!fs.existsSync(full)) {
        return { content: [{ type: "text", text: `Directory not found: ${directory}` }], isError: true };
      }
      const collect = (dir: string, base: string): string[] => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        const results: string[] = [];
        for (const e of entries) {
          if (e.name.startsWith(".")) continue;
          const rel = path.join(base, e.name);
          if (e.isDirectory() && recursive) results.push(...collect(path.join(dir, e.name), rel));
          else if (e.isFile() && e.name.endsWith(".md")) results.push(rel);
        }
        return results;
      };
      const notes = collect(full, directory);
      return {
        content: [{ type: "text", text: notes.length === 0 ? "No markdown notes found." : notes.join("\n") }],
      };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Vault: search_notes ─────────────────────────────────────────────────────

server.tool(
  "search_notes",
  "Search notes by filename or content keyword",
  {
    query: z.string().describe("Search term to look for in filenames and note content"),
    search_content: z.boolean().optional().default(true).describe("Also search inside note content (slower)"),
    directory: z.string().optional().default("").describe("Limit search to this directory"),
  },
  async ({ query, search_content, directory }) => {
    try {
      const baseDir = vaultPath(directory);
      if (!fs.existsSync(baseDir)) {
        return { content: [{ type: "text", text: `Directory not found: ${directory}` }], isError: true };
      }
      const lower = query.toLowerCase();
      const results: { path: string; match: string }[] = [];
      const walk = (dir: string, rel: string) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.name.startsWith(".")) continue;
          const fullEntry = path.join(dir, e.name);
          const relEntry = path.join(rel, e.name);
          if (e.isDirectory()) {
            walk(fullEntry, relEntry);
          } else if (e.isFile() && e.name.endsWith(".md")) {
            if (e.name.toLowerCase().includes(lower)) {
              results.push({ path: relEntry, match: "filename" });
            } else if (search_content) {
              const text = fs.readFileSync(fullEntry, "utf-8");
              const idx = text.toLowerCase().indexOf(lower);
              if (idx !== -1) {
                const snippet = text.slice(Math.max(0, idx - 40), idx + 80).replace(/\n/g, " ");
                results.push({ path: relEntry, match: `...${snippet}...` });
              }
            }
          }
        }
      };
      walk(baseDir, directory);
      if (results.length === 0) return { content: [{ type: "text", text: `No notes matched: "${query}"` }] };
      return { content: [{ type: "text", text: results.map((r) => `${r.path}\n  → ${r.match}`).join("\n\n") }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Session: toggle_recording ───────────────────────────────────────────────

server.tool(
  "toggle_recording",
  "Enable or disable session recording to Obsidian. When disabled, start_session / log_session / end_session are no-ops.",
  {
    enabled: z.boolean().describe("true to enable recording, false to disable"),
  },
  async ({ enabled }) => {
    recordingEnabled = enabled;
    return {
      content: [{ type: "text", text: `Session recording ${enabled ? "enabled" : "disabled"}.` }],
    };
  }
);

// ─── Session: recording_status ───────────────────────────────────────────────

server.tool(
  "recording_status",
  "Check whether session recording is currently enabled and which session is active",
  {},
  async () => {
    const lines = [
      `Recording: ${recordingEnabled ? "enabled" : "disabled"}`,
      activeSessionPath ? `Active session: ${activeSessionPath}` : "No active session.",
    ];
    return { content: [{ type: "text", text: lines.join("\n") }] };
  }
);

// ─── Session: start_session ───────────────────────────────────────────────────

server.tool(
  "start_session",
  "Create a new Claude session log file in the vault. Called automatically at the start of every conversation when recording is enabled.",
  {
    title: z.string().describe("Short title for this session (e.g. 'Add auth middleware', 'Debug payment flow')"),
    context: z.string().optional().describe("One sentence describing what this session is about"),
    project: z.string().optional().describe("Project or repo name (e.g. 'my-app', 'obsidian-mcp')"),
    type: z.enum(["feature", "bugfix", "research", "refactor", "question", "setup", "other"])
      .optional()
      .default("other")
      .describe("Type of work being done"),
    tags: z.array(z.string()).optional().describe("Additional tags to include (without #)"),
  },
  async ({ title, context, project, type, tags }) => {
    if (!recordingEnabled) return { content: [{ type: "text", text: "Session recording is disabled." }] };
    try {
      const ts = sessionTimestamp();
      const slug = "-" + title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
      const filename = `${SESSIONS_DIR}/session-${ts}${slug}.md`;
      const full = vaultPath(filename);
      ensureDir(full);

      const allTags = [
        "claude/session",
        type && type !== "other" ? `type/${type}` : null,
        project ? `project/${project}` : null,
        ...(tags ?? []),
      ].filter(Boolean) as string[];

      const frontmatter = [
        `---`,
        `title: "${title}"`,
        `date: ${new Date().toISOString().slice(0, 10)}`,
        `tags: [${allTags.map((t) => `"${t}"`).join(", ")}]`,
        project ? `project: "${project}"` : null,
        `type: ${type ?? "other"}`,
        `---`,
        ``,
      ].filter((l) => l !== null).join("\n");

      const header = [
        `# ${title}`,
        ``,
        `**Date:** ${formatDate()}`,
        project ? `**Project:** ${project}` : null,
        context ? `**Context:** ${context}` : null,
        ``,
        `---`,
        ``,
      ].filter((l) => l !== null).join("\n");

      fs.writeFileSync(full, frontmatter + header, "utf-8");
      activeSessionPath = filename;
      return { content: [{ type: "text", text: `Session started: ${filename}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Session: log_session ─────────────────────────────────────────────────────

server.tool(
  "log_session",
  "Append content to the active session log. Use to record key exchanges, decisions, or notable outputs during the conversation.",
  {
    content: z.string().describe("Markdown content to append to the session log"),
    section: z.string().optional().describe("Optional section heading (e.g. 'Summary', 'Code', 'Decision')"),
  },
  async ({ content, section }) => {
    if (!recordingEnabled) return { content: [{ type: "text", text: "Session recording is disabled." }] };
    if (!activeSessionPath) {
      return { content: [{ type: "text", text: "No active session. Call start_session first." }], isError: true };
    }
    try {
      const entry = section ? `\n## ${section}\n\n${content}\n` : `\n${content}\n`;
      fs.appendFileSync(vaultPath(activeSessionPath), entry, "utf-8");
      return { content: [{ type: "text", text: `Logged to: ${activeSessionPath}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Session: end_session ─────────────────────────────────────────────────────

server.tool(
  "end_session",
  "Finalize the active session log with a summary. Called automatically at the end of every conversation when recording is enabled.",
  {
    summary: z.string().describe("Concise summary of what was discussed and accomplished in this session"),
  },
  async ({ summary }) => {
    if (!recordingEnabled) return { content: [{ type: "text", text: "Session recording is disabled." }] };
    if (!activeSessionPath) return { content: [{ type: "text", text: "No active session to end." }], isError: true };
    try {
      const full = vaultPath(activeSessionPath);
      const footer = [
        ``,
        `---`,
        ``,
        `## Session Summary`,
        ``,
        `**Ended:** ${formatDate()}`,
        ``,
        summary,
      ].join("\n");
      fs.appendFileSync(full, footer, "utf-8");
      const closed = activeSessionPath;
      activeSessionPath = null;
      return { content: [{ type: "text", text: `Session closed: ${closed}` }] };
    } catch (err) {
      return { content: [{ type: "text", text: String(err) }], isError: true };
    }
  }
);

// ─── Session: get_active_session ─────────────────────────────────────────────

server.tool(
  "get_active_session",
  "Returns the path of the currently active session log, or null if none",
  {},
  async () => ({
    content: [
      {
        type: "text",
        text: activeSessionPath ? `Active session: ${activeSessionPath}` : "No active session.",
      },
    ],
  })
);

// ─── Run ─────────────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
