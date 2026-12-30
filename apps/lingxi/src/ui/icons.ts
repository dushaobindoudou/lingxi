// Central icon source for the management window ("主界面").
//
// Two families, one module, so every surface in this window agrees on what an icon looks like:
//
// 1. UI glyphs — Lucide v1.48.0 (ISC License, https://lucide.dev), stroke icons inlined as
//    strings so they inherit `currentColor`. Only the glyphs this window actually uses are
//    vendored here; add a new one by copying its inner markup from lucide-static's icons/
//    directory into LUCIDE_PATHS.
// 2. Agent brand marks — the same SVG files the host integrations ship under
//    integrations/hosts/*, imported as build-time asset URLs, so the main window and the
//    installed plugin present one identity per host. Codex and DSH previously had no mark
//    anywhere; theirs are simple-icons (CC0 4.0, https://simpleicons.org) with the brand
//    colour baked in, stored beside the others.
//
// Marks render as <img>, not inline markup — deliberately the same choice the bubble marks
// made (stage-fx.ts): an <img> is a hard sandbox for SVG, and every mark file is
// self-coloured so it needs no CSS recolouring to stay legible. Each mark pairs with a chip
// (`chip`) that the caller paints as the element's background — Cursor's near-white cube
// needs the dark ink chip, the others sit on tints of their own brand colour.
//
// `agentMark(id)` resolves an arbitrary agent id (registry id, event provider, ...) to a
// known host by the same substring heuristic the row navigation already uses (agentTarget in
// management.ts) - so "claude", "Claude Code" and "LINGXI_AGENT=claude" all land on one mark.
// Unknown ids have no mark; callers fall back to the two-letter badge they already render.

import claudeMarkUrl from '../../../../integrations/hosts/claude/assets/claude-mark.svg';
import codexMarkUrl from '../../../../integrations/hosts/codex/codex-mark.svg';
import cursorMarkUrl from '../../../../integrations/hosts/cursor/cursor-mark.svg';
import dshMarkUrl from '../../../../integrations/hosts/dsh/dsh-mark.svg';
import hermesMarkUrl from '../../../../integrations/hosts/hermes/hermes-mark.svg';
import agyMarkUrl from '../../../../integrations/hosts/agy/agy-mark.svg';
import workbuddyMarkUrl from '../../../../integrations/hosts/workbuddy/workbuddy-mark.svg';
import doubaoMarkData from '../../../../integrations/hosts/doubao/doubao-logo?raw';
import { resolveAgentHost } from './agent-hosts.ts';

export type IconName =
  | 'hanger' | 'scene' | 'close' | 'diagonal' | 'smile'
  | 'house'
  | 'bot'
  | 'heart'
  | 'music'
  | 'gamepad-2'
  | 'palette'
  | 'settings'
  | 'chevron-down'
  | 'chevron-right'
  | 'fish'
  | 'feather'
  | 'yarn'
  | 'target'
  | 'sparkles'
  | 'hand'
  | 'paw-print'
  | 'moon'
  | 'droplets'
  | 'volume-2'
  | 'volume-x'
  | 'cat'
  | 'box'
  | 'bell'
  | 'ribbon'
  | 'wind'
  | 'sprout'
  | 'flower-2'
  | 'clock'
  | 'sliders'
  | 'eye'
  | 'message'
  | 'shield'
  | 'maximize'
  | 'rotate-ccw'
  | 'undo'
  | 'footprints'
  | 'tag'
  | 'sun'
  | 'activity'
  | 'check'
  | 'wand';

/** Inner markup of Lucide v1.48.0 stroke icons, wrapped in the shared shell below. */
const LUCIDE_PATHS: Record<IconName, string> = {
  hanger: '<path d="M9.5 6a2.5 2.5 0 1 1 3.8 2.1Q12 9 12 10l9.3 7a1 1 0 0 1-.6 2H3.3a1 1 0 0 1-.6-2l9.3-7"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  smile: '<circle cx="12" cy="12" r="9.5"/><path d="M8 14q4 5 8 0M9 9v.6M15 9v.6"/>',
  scene: '<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="8" cy="9" r="1.4"/><path d="m3 18 5-4 3 2 5-6 6 7"/>',
  diagonal: '<path d="M6 18 18 6M7 6h11v11"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" /><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />',
  bot: '<path d="M12 8V4H8" /><rect width="16" height="12" x="4" y="8" rx="2" /><path d="M2 14h2" /><path d="M20 14h2" /><path d="M15 13v2" /><path d="M9 13v2" />',
  heart: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />',
  'gamepad-2': '<line x1="6" x2="10" y1="11" y2="11" /><line x1="8" x2="8" y1="9" y2="13" /><line x1="15" x2="15.01" y1="12" y2="12" /><line x1="18" x2="18.01" y1="10" y2="10" /><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z" />',
  palette: '<path d="M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z" /><circle cx="13.5" cy="6.5" r=".5" fill="currentColor" /><circle cx="17.5" cy="10.5" r=".5" fill="currentColor" /><circle cx="6.5" cy="12.5" r=".5" fill="currentColor" /><circle cx="8.5" cy="7.5" r=".5" fill="currentColor" />',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" />',
  'chevron-down': '<path d="m6 9 6 6 6-6" />',
  'chevron-right': '<path d="m9 18 6-6-6-6" />',
  fish: '<path d="M6.5 12c.94-3.46 4.94-6 8.5-6 3.56 0 6.06 2.54 7 6-.94 3.47-3.44 6-7 6s-7.56-2.53-8.5-6Z" /><path d="M18 12v.5" /><path d="M16 17.93a9.77 9.77 0 0 1 0-11.86" /><path d="M7 10.67C7 8 5.58 5.97 2.73 5.5c-1 1.5-1 5 .23 6.5-1.24 1.5-1.24 5-.23 6.5C5.58 18.03 7 16 7 13.33" />',
  feather: '<path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z" /><path d="M16 8 2 22" /><path d="M17.5 15H9" />',
  yarn: '<circle cx="11" cy="11" r="8" /><path d="M4.5 7.5c4.5 0 8.5 3.5 11 8" /><path d="M7.5 4.2c3.5 2.5 6.8 6 8.5 10.5" /><path d="M4.5 14.5c3-3.5 7-6.2 12-7" /><path d="M16.5 17c1.2 1.8 2.8 2.5 5 2" />',
  target: '<circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="6" /><circle cx="12" cy="12" r="2" />',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /><path d="M20 3v4" /><path d="M22 5h-4" /><path d="M4 17v2" /><path d="M5 18H3" />',
  hand: '<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />',
  'paw-print': '<circle cx="11" cy="4" r="2" /><circle cx="18" cy="8" r="2" /><circle cx="20" cy="16" r="2" /><path d="M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z" />',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />',
  droplets: '<path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z" /><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97" />',
  'volume-2': '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" /><path d="M16 9a5 5 0 0 1 0 6" /><path d="M19.364 18.364a9 9 0 0 0 0-12.728" />',
  'volume-x': '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" /><line x1="22" x2="16" y1="9" y2="15" /><line x1="16" x2="22" y1="9" y2="15" />',
  cat: '<path d="M12 5c.67 0 1.35.09 2 .26 1.78-2 5.03-2.84 6.42-2.26 1.4.58-.42 7-.42 7 .57 1.07 1 2.24 1 3.44C21 17.9 16.97 21 12 21s-9-3-9-7.56c0-1.25.5-2.4 1-3.44 0 0-1.89-6.42-.5-7 1.39-.58 4.72.23 6.5 2.23A9.04 9.04 0 0 1 12 5Z" /><path d="M8 14v.5" /><path d="M16 14v.5" /><path d="M11.25 16.25h1.5L12 17l-.75-.75Z" />',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" /><path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" />',
  bell: '<path d="M10.268 21a2 2 0 0 0 3.464 0" /><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />',
  ribbon: '<path d="M12 11.22C11 9.997 10 9 10 8a2 2 0 0 1 4 0c0 1-.998 2.002-2.01 3.22" /><path d="m12 18 2.57-3.5" /><path d="M6.243 9.016a7 7 0 0 1 11.507-.009" /><path d="M9.35 14.53 12 11.22" /><path d="M9.35 14.53C7.728 12.246 6 10.221 6 7a6 5 0 0 1 12 0c-.005 3.22-1.778 5.235-3.43 7.5l3.557 4.527a1 1 0 0 1-.203 1.43l-1.894 1.36a1 1 0 0 1-1.384-.215L12 18l-2.679 3.593a1 1 0 0 1-1.39.213l-1.865-1.353a1 1 0 0 1-.203-1.422z" />',
  wind: '<path d="M12.8 19.6A2 2 0 1 0 14 16H2" /><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2" /><path d="M9.8 4.4A2 2 0 1 1 11 8H2" />',
  sprout: '<path d="M7 20h10" /><path d="M10 20c5.5-2.5.8-6.4 3-10" /><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z" /><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z" />',
  'flower-2': '<path d="M12 5a3 3 0 1 1 3 3m-3-3a3 3 0 1 0-3 3m3-3v1M9 8a3 3 0 1 0 3 3M9 8h1m5 0a3 3 0 1 1-3 3m3-3h-1m-2 3v-1" /><circle cx="12" cy="8" r="2" /><path d="M12 10v12" /><path d="M12 22c4.2 0 7-1.667 7-5-4.2 0-7 1.667-7 5Z" /><path d="M12 22c-4.2 0-7-1.667-7-5 4.2 0 7 1.667 7 5Z" />',
  clock: '<circle cx="12" cy="12" r="9.5" /><path d="M12 7v5l3 2" />',
  sliders: '<line x1="21" x2="14" y1="6" y2="6" /><line x1="10" x2="3" y1="6" y2="6" /><line x1="21" x2="12" y1="12" y2="12" /><line x1="8" x2="3" y1="12" y2="12" /><line x1="21" x2="16" y1="18" y2="18" /><line x1="12" x2="3" y1="18" y2="18" /><circle cx="12" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="14" cy="18" r="2" />',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" /><circle cx="12" cy="12" r="3" />',
  message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />',
  maximize: '<path d="M15 3h6v6" /><path d="M9 21H3v-6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" />',
  'rotate-ccw': '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" />',
  undo: '<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />',
  footprints: '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z" /><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z" />',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" /><circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />',
  sun: '<circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" />',
  check: '<path d="M20 6 9 17l-5-5" />',
  wand: '<path d="m15 4-1 1" /><path d="m19 8-1 1" /><path d="M11 6 9 4" /><path d="M18 13l2 2" /><path d="M3 21 15 9" /><path d="m13 7 4 4" />',
};

/** A Lucide glyph as a standalone SVG that inherits `currentColor`. */
export function uiIcon(name: IconName): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LUCIDE_PATHS[name]}</svg>`;
}

export interface AgentMark {
  /** Substring matched (case-insensitively) against agent ids and provider names. */
  key: string;
  /** Human label, for title/alt text. */
  label: string;
  /** Chip background behind the mark. */
  chip: string;
  /** Build-time asset URL of the self-coloured mark SVG. */
  url: string;
}

const AGENT_MARKS: AgentMark[] = [
  { key: 'claude', label: 'Claude Code', chip: '#F6E3D6', url: claudeMarkUrl },
  { key: 'codex', label: 'Codex', chip: '#ECEAE6', url: codexMarkUrl },
  { key: 'dsh', label: 'DeepSeek Harness', chip: '#E7ECFF', url: dshMarkUrl },
  { key: 'agy', label: 'Antigravity', chip: '#EDF3FF', url: agyMarkUrl },
  { key: 'cursor', label: 'Cursor', chip: '#2F2A33', url: cursorMarkUrl },
  { key: 'workbuddy', label: 'WorkBuddy', chip: '#0AC89F', url: workbuddyMarkUrl },
  { key: 'doubao', label: '豆包', chip: '#E6EEFF', url: doubaoMarkData.trim() },
  { key: 'hermes', label: 'Hermes Agent', chip: '#EFEAFF', url: hermesMarkUrl },
];

/** The mark for a known host agent, or undefined - callers keep their letter-badge fallback. */
export function agentMark(id: string): AgentMark | undefined {
  const host = resolveAgentHost(id);
  return AGENT_MARKS.find((mark) => mark.key === host);
}

/** What an agent is shown as, anywhere - the bubble on the cat and every row in 主界面. */
export interface AgentLook {
  /** The display name: a known host's own name ("Claude Code") over a bare id ("claude"). */
  name: string;
  /** Image source for the icon, or null when only the letter badge is available. */
  src: string | null;
  /** Background behind the icon or badge. */
  chip: string;
  /** Up to two characters, for when there is no image (or it fails to load). */
  badge: string;
}

export interface AgentLookInput {
  id: string;
  provider?: string;
  name?: string;
  badge?: string;
  logo?: string | null;
  color?: string;
}

/**
 * The ONE rule for how an agent looks, so the cat's bubble and 主界面 can never disagree:
 *
 *   1. a known host (Claude Code, Codex, ...) -> the mark this app ships for it. A registered
 *      logo does not override it: registration is self-description, and it has already been
 *      wrong in practice (Claude registered wearing WorkBuddy's penguin from a shared file);
 *   2. any other agent -> the logo it registered, if it registered one;
 *   3. otherwise -> its two-letter badge on its colour.
 */
export function agentLook(input: AgentLookInput): AgentLook {
  const mark = agentMark(input.id) ?? (input.provider ? agentMark(input.provider) : undefined);
  const raw = input.name?.trim() ?? '';
  const bareId = !raw || raw === input.id || (mark !== undefined && raw.toLowerCase() === mark.key);
  const name = mark && bareId ? mark.label : raw || input.id;
  const badge = (input.badge?.trim() || input.id.slice(0, 2)).slice(0, 2);
  if (mark) return { name, src: mark.url, chip: mark.chip, badge };
  if (input.logo) {
    const src = input.logo.startsWith('data:')
      ? input.logo
      : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(input.logo)}`;
    return { name, src, chip: input.color || '#EFE6DA', badge };
  }
  return { name, src: null, chip: input.color || '#8b7865', badge };
}

/**
 * The icon for a look, as a round chip element: an <img> (a sandbox for agent-supplied SVG, as
 * on the bubble) that falls back to the letter badge if the image cannot be decoded.
 */
export function agentChip(look: AgentLook, className: string): HTMLElement {
  const chip = document.createElement('span');
  chip.className = className;
  chip.title = look.name;
  chip.style.backgroundColor = look.chip;
  const letters = () => {
    chip.replaceChildren(look.badge);
    chip.classList.add('agent-chip-letters');
  };
  if (look.src) {
    const img = document.createElement('img');
    img.src = look.src;
    img.alt = '';
    img.draggable = false;
    img.addEventListener('error', letters);
    chip.append(img);
  } else {
    letters();
  }
  return chip;
}
