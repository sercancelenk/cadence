/**
 * Desktop sticky notes (macOS): the read-only "display model" a sticky window draws. Built here, in the
 * main window's renderer (the only place that can read note content), from a note's stored body, and sent
 * to main, which checks it again (electron/stickies/validation.cjs `sanitizeDisplayModel`) before a sticky
 * window draws it with DOM text nodes. Pure: no React, no editor schema.
 *
 * Only ProseMirror bodies get tickable tasks (`taskIndex`). A legacy markdown body is shown read-only:
 * ticking it would mean rewriting markdown text, and the first edit in Cadence turns it into ProseMirror
 * anyway (see `stickyToggleTask.ts`).
 */
import { extractPlainText, parseRichDoc, type RichTextDoc } from '../../lib/richText';
import type { Note } from '../../model';
import { t } from '../../lib/i18n';

/** About how much text a sticky shows; main refuses more than 6000 characters in any case. */
export const STICKY_TEXT_MAX = 4000;
/** Same caps main applies (validation.cjs MAX_TASK_INDEX, MAX_BLOCKS, depth 0..8, title 200). */
export const STICKY_TASK_INDEX_MAX = 9999;
export const STICKY_BLOCKS_MAX = 300;
export const STICKY_DEPTH_MAX = 8;
export const STICKY_TITLE_MAX = 200;

export type StickyRun = { text: string; bold?: true; italic?: true; code?: true; strike?: true };

export type StickyBlockType = 'heading' | 'paragraph' | 'bullet' | 'ordered' | 'task';

export type StickyBlock = {
  type: StickyBlockType;
  runs: StickyRun[];
  /** Headings only, 1–6. */
  level?: number;
  /** Bullet, ordered and task blocks: list nesting, 0 = top level. */
  depth?: number;
  /** Task blocks only. */
  checked?: boolean;
  /**
   * Task blocks only: the task's position among every task item of the stored document, in document
   * order. Absent = drawn read-only (legacy markdown body, or past {@link STICKY_TASK_INDEX_MAX}).
   */
  taskIndex?: number;
};

export type StickyDisplayModel = { title: string; blocks: StickyBlock[]; truncated: boolean };

/** How the stored body is read: the same three cases `resolveRichTextContent` distinguishes. */
export type StickyBodyKind = 'prosemirror' | 'markdown' | 'empty' | 'unreadable';

/**
 * Which of the stored forms a note body is in, as the editor reads it (lib/richTextImport.ts
 * `resolveRichTextContent`): `prosemirror` JSON, legacy markdown (explicit, or no format and not JSON),
 * or nothing. A body marked ProseMirror that does not parse is `unreadable`: shown empty, never ticked.
 */
export function stickyBodyKind(note: Pick<Note, 'body' | 'bodyFormat'>): StickyBodyKind {
  const raw = note.body?.trim() ?? '';
  if (!raw) return 'empty';
  if (note.bodyFormat === 'prosemirror') return parseRichDoc(raw) ? 'prosemirror' : 'unreadable';
  if (note.bodyFormat === 'markdown') return 'markdown';
  return parseRichDoc(raw) ? 'prosemirror' : 'markdown';
}

/**
 * Every `taskItem` node of a document in document order (depth-first, parent before its nested items).
 * The one definition of "task number N": the display model and the toggle both use it.
 */
export function collectTaskItems(doc: RichTextDoc): RichTextDoc[] {
  const out: RichTextDoc[] = [];
  const walk = (node: RichTextDoc) => {
    if (node.type === 'taskItem') out.push(node);
    const kids = node.content;
    if (!Array.isArray(kids)) return;
    for (const child of kids) {
      if (child && typeof child === 'object') walk(child);
    }
  };
  walk(doc);
  return out;
}

/** A note's revision as the sticky windows see it: its `updatedAt`, which every content change moves. */
export function stickyRevision(note: Pick<Note, 'updatedAt'>): string {
  return note.updatedAt;
}

/** The sticky's title: the note's title, else the first line of its text, else "Untitled". */
export function stickyTitle(note: Pick<Note, 'title'>, plainText: string): string {
  const own = (note.title ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const firstLine = plainText
    .split('\n')
    .map((l) => l.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim())
    .find((l) => l.length > 0);
  return (own || firstLine || t('Untitled')).slice(0, STICKY_TITLE_MAX);
}

type Budget = { left: number; truncated: boolean };

type ListContext = { kind: 'bullet' | 'ordered' | 'task'; depth: number } | null;

function runFromText(node: RichTextDoc, text: string): StickyRun {
  const run: StickyRun = { text };
  for (const mark of node.marks ?? []) {
    if (mark?.type === 'bold') run.bold = true;
    else if (mark?.type === 'italic') run.italic = true;
    else if (mark?.type === 'code') run.code = true;
    else if (mark?.type === 'strike') run.strike = true;
  }
  return run;
}

/** Inline content of a text block as runs. Line breaks become "\n"; date chips show their label. */
function inlineRuns(node: RichTextDoc): StickyRun[] {
  const runs: StickyRun[] = [];
  const walk = (n: RichTextDoc) => {
    if (typeof n.text === 'string') {
      if (n.text) runs.push(runFromText(n, n.text));
      return;
    }
    if (n.type === 'hardBreak') {
      runs.push({ text: '\n' });
      return;
    }
    if (n.type === 'dateChip' && n.attrs) {
      const label =
        (typeof n.attrs.label === 'string' && n.attrs.label) || (typeof n.attrs.iso === 'string' ? n.attrs.iso : '');
      if (label) runs.push({ text: label });
      return;
    }
    if (n.type === 'image') return;
    for (const child of n.content ?? []) {
      if (child && typeof child === 'object') walk(child);
    }
  };
  for (const child of node.content ?? []) {
    if (child && typeof child === 'object') walk(child);
  }
  return runs;
}

/** Cuts runs to the budget; marks the model truncated when anything is cut. */
function spend(runs: StickyRun[], budget: Budget): StickyRun[] {
  const kept: StickyRun[] = [];
  for (const run of runs) {
    if (budget.left <= 0) {
      budget.truncated = true;
      break;
    }
    if (run.text.length > budget.left) {
      kept.push({ ...run, text: run.text.slice(0, budget.left) });
      budget.left = 0;
      budget.truncated = true;
      break;
    }
    budget.left -= run.text.length;
    kept.push(run);
  }
  return kept;
}

function hasText(runs: StickyRun[]): boolean {
  return runs.some((r) => r.text.trim().length > 0);
}

/**
 * The display model of a ProseMirror document. Tasks carry `taskIndex` only when `tickable`, taken from
 * {@link collectTaskItems} by node identity, so the number always names the same task item the toggle
 * finds, whatever this walk shows or skips.
 */
export function buildStickyDisplayModelFromDoc(
  doc: RichTextDoc,
  title: string,
  { tickable }: { tickable: boolean },
): StickyDisplayModel {
  const taskIndexOf = new Map<RichTextDoc, number>();
  collectTaskItems(doc).forEach((node, i) => taskIndexOf.set(node, i));
  const budget: Budget = { left: STICKY_TEXT_MAX, truncated: false };
  const blocks: StickyBlock[] = [];

  const push = (block: StickyBlock) => {
    if (blocks.length >= STICKY_BLOCKS_MAX) {
      budget.truncated = true;
      return;
    }
    blocks.push(block);
  };
  const full = () => budget.left <= 0 || blocks.length >= STICKY_BLOCKS_MAX;

  const textBlock = (node: RichTextDoc, list: ListContext, first: boolean, task?: RichTextDoc) => {
    const runs = spend(inlineRuns(node), budget);
    if (task) {
      const block: StickyBlock = {
        type: 'task',
        runs,
        depth: Math.min(list?.depth ?? 0, STICKY_DEPTH_MAX),
        checked: task.attrs?.checked === true,
      };
      const index = taskIndexOf.get(task);
      if (tickable && index !== undefined && index <= STICKY_TASK_INDEX_MAX) block.taskIndex = index;
      push(block);
      return;
    }
    if (list && first && list.kind !== 'task') {
      push({ type: list.kind, runs, depth: Math.min(list.depth, STICKY_DEPTH_MAX) });
      return;
    }
    if (node.type === 'heading') {
      if (!hasText(runs)) return;
      const raw = node.attrs?.level;
      const level = typeof raw === 'number' && Number.isInteger(raw) ? Math.min(6, Math.max(1, raw)) : 1;
      push({ type: 'heading', level, runs });
      return;
    }
    if (!hasText(runs)) return;
    push({ type: 'paragraph', runs });
  };

  const walk = (node: RichTextDoc, list: ListContext) => {
    if (full()) {
      budget.truncated = true;
      return;
    }
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        textBlock(node, list, false);
        return;
      case 'codeBlock': {
        const text = inlineRuns(node).map((r) => r.text).join('');
        if (!text.trim()) return;
        const runs = spend([{ text, code: true }], budget);
        push({ type: 'paragraph', runs });
        return;
      }
      case 'bulletList':
      case 'orderedList':
      case 'taskList': {
        const kind = node.type === 'bulletList' ? 'bullet' : node.type === 'orderedList' ? 'ordered' : 'task';
        const depth = list ? list.depth + 1 : 0;
        for (const item of node.content ?? []) {
          if (item && typeof item === 'object') walk(item, { kind, depth });
        }
        return;
      }
      case 'listItem':
      case 'taskItem': {
        const isTask = node.type === 'taskItem';
        let shownFirst = false;
        for (const child of node.content ?? []) {
          if (!child || typeof child !== 'object') continue;
          if (!shownFirst && (child.type === 'paragraph' || child.type === 'heading')) {
            shownFirst = true;
            if (full()) {
              budget.truncated = true;
              break;
            }
            textBlock(child, list, true, isTask ? node : undefined);
          } else {
            walk(child, list);
          }
        }
        // A task item with no text line still shows its box.
        if (isTask && !shownFirst && !full()) textBlock({ type: 'paragraph' }, list, true, node);
        return;
      }
      case 'table': {
        for (const row of node.content ?? []) {
          if (!row || typeof row !== 'object') continue;
          if (full()) {
            budget.truncated = true;
            break;
          }
          const cells = (row.content ?? []).map((cell) => extractPlainText(cell).replace(/\s+/g, ' ').trim());
          const text = cells.filter(Boolean).join(' | ');
          if (text) push({ type: 'paragraph', runs: spend([{ text }], budget) });
          // Task items inside a table cell are not shown, so not numbered here; they keep their number
          // in collectTaskItems, which counts every task item of the document.
        }
        return;
      }
      case 'horizontalRule':
      case 'image':
        return;
      default:
        for (const child of node.content ?? []) {
          if (child && typeof child === 'object') walk(child, list);
        }
    }
  };

  walk(doc, null);
  return { title, blocks, truncated: budget.truncated };
}

/** Converts legacy markdown to a ProseMirror doc (lib/richTextImport.ts `markdownToRichDoc`). */
export type MarkdownToDoc = (markdown: string) => RichTextDoc;

/**
 * The display model of a note, or null for a locked note (its body is not readable here and must never
 * leave the app). `markdownToDoc` is needed only for a legacy markdown body; without it such a body is
 * shown as its plain text, read-only.
 */
export function buildStickyDisplayModel(
  note: Pick<Note, 'title' | 'body' | 'bodyFormat' | 'bodyPlainText' | 'locked'>,
  markdownToDoc?: MarkdownToDoc,
): StickyDisplayModel | null {
  if (note.locked) return null;
  const kind = stickyBodyKind(note);
  if (kind === 'prosemirror') {
    const doc = parseRichDoc(note.body.trim())!;
    return buildStickyDisplayModelFromDoc(doc, stickyTitle(note, extractPlainText(doc)), { tickable: true });
  }
  if (kind === 'markdown') {
    if (markdownToDoc) {
      const doc = markdownToDoc(note.body);
      return buildStickyDisplayModelFromDoc(doc, stickyTitle(note, extractPlainText(doc)), { tickable: false });
    }
    const lines = note.body.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const budget: Budget = { left: STICKY_TEXT_MAX, truncated: false };
    const blocks: StickyBlock[] = [];
    for (const line of lines) {
      if (budget.left <= 0 || blocks.length >= STICKY_BLOCKS_MAX) {
        budget.truncated = true;
        break;
      }
      blocks.push({ type: 'paragraph', runs: spend([{ text: line }], budget) });
    }
    return { title: stickyTitle(note, note.body), blocks, truncated: budget.truncated };
  }
  return { title: stickyTitle(note, note.bodyPlainText ?? ''), blocks: [], truncated: false };
}
