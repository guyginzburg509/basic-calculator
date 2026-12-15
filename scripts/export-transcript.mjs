#!/usr/bin/env node
/**
 * Copies the Claude Code session log(s) for this project into LLM_Transcript/
 * and renders a readable LLM_Transcript/TRANSCRIPT.txt from them.
 *
 * Usage:  node scripts/export-transcript.mjs [sessionDir]
 * Default sessionDir: ~/.claude/projects/<this project's folder, path-encoded>
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const projectDir = resolve(import.meta.dirname, '..');
const encoded = projectDir.replace(/[^A-Za-z0-9]/g, '-').replace(/^([A-Z])/, (c) => c.toLowerCase());
const sessionDir = process.argv[2] ?? join(homedir(), '.claude', 'projects', encoded);
const outDir = join(projectDir, 'LLM_Transcript');

const TOOL_INPUT_LIMIT = 4000;
const TOOL_RESULT_LIMIT = 2500;
// Tool results that carry the human's own words are kept in full.
const HUMAN_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode']);

const clip = (text, limit) =>
  text.length <= limit ? text : `${text.slice(0, limit)}\n… [truncated ${text.length - limit} characters - full text in the .jsonl]`;

const asText = (content) =>
  typeof content === 'string'
    ? content
    : (content ?? []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');

function render(file) {
  const entries = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const toolNames = new Map();
  const out = [];
  const section = (label, time, body) => {
    out.push(`\n${'='.repeat(100)}\n${label}${time ? `   [${time.replace('T', ' ').slice(0, 19)} UTC]` : ''}\n${'-'.repeat(100)}\n${body.trim()}\n`);
  };

  for (const e of entries) {
    if (e.isSidechain) continue;
    if (e.type === 'attachment' && e.attachment?.type === 'queued_command') {
      const text = asText(e.attachment.prompt);
      if (text.startsWith('<task-notification>')) section('SYSTEM (background task finished)', e.timestamp, text);
      else section('USER (message sent while Claude was working)', e.timestamp, text);
      continue;
    }
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    const content = e.message?.content;
    if (typeof content === 'string') {
      section(e.type === 'user' ? 'USER' : 'CLAUDE', e.timestamp, content);
      continue;
    }
    for (const block of content ?? []) {
      if (block.type === 'text' && block.text.trim()) {
        section(e.type === 'user' ? 'USER' : 'CLAUDE', e.timestamp, block.text);
      } else if (block.type === 'thinking' && block.thinking?.trim()) {
        section("CLAUDE (internal reasoning)", e.timestamp, block.thinking);
      } else if (block.type === 'tool_use') {
        toolNames.set(block.id, block.name);
        section(`CLAUDE → TOOL CALL: ${block.name}`, e.timestamp, clip(JSON.stringify(block.input, null, 2), TOOL_INPUT_LIMIT));
      } else if (block.type === 'tool_result') {
        const name = toolNames.get(block.tool_use_id) ?? 'tool';
        const text = asText(block.content);
        if (HUMAN_TOOLS.has(name)) section(`USER (response via ${name})`, e.timestamp, text);
        else section(`TOOL RESULT: ${name}${block.is_error ? ' (error)' : ''}`, e.timestamp, clip(text, TOOL_RESULT_LIMIT));
      }
    }
  }
  return out.join('');
}

mkdirSync(outDir, { recursive: true });
const logs = readdirSync(sessionDir)
  .filter((f) => f.endsWith('.jsonl'))
  .map((f) => join(sessionDir, f))
  .sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
if (logs.length === 0) throw new Error(`No .jsonl session logs found in ${sessionDir}`);

const header = [
  'AI SESSION TRANSCRIPT - Calculator assignment',
  'Tool: Claude Code (VS Code extension), model: Claude Opus 5.5',
  'Contains every user prompt, every model response, every tool call and (truncated) tool output, in order.',
  'The raw session log(s) are in this folder as .jsonl files (embedded screenshots replaced by a placeholder to fit the 5 MB limit).',
  '',
].join('\n');

/**
 * Screenshots Claude looked at are stored in the log as base64 images, which
 * would push the submission past its 5 MB limit. Replace only those blobs with
 * a placeholder; every prompt, response and tool call is kept verbatim.
 */
const BASE64 = /^[A-Za-z0-9+/=\r\n]+$/;
function stripImages(value) {
  if (typeof value === 'string') {
    return value.length > 20_000 && BASE64.test(value) ? `[image omitted from the copy: ${value.length} base64 characters]` : value;
  }
  if (Array.isArray(value)) return value.map(stripImages);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripImages(v)]));
  }
  return value;
}

const body = logs.map((file) => {
  const stripped = readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => (line.trim() ? JSON.stringify(stripImages(JSON.parse(line))) : line))
    .join('\n');
  writeFileSync(join(outDir, basename(file)), stripped, 'utf8');
  return `\n#### Session ${basename(file, '.jsonl')}\n${render(file)}`;
});
writeFileSync(join(outDir, 'TRANSCRIPT.txt'), header + body.join('\n'), 'utf8');
console.log(`Copied ${logs.length} session log(s) and wrote ${join(outDir, 'TRANSCRIPT.txt')}`);
