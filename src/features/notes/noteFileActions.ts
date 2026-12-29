import type { Note } from '../../model';
import { trackUserOperation } from '../../lib/pendingSaveFlush';
import { documentTabFile, type ToolFilePayload } from '../../lib/toolFileExport';
import type { RichTextBodyFields } from '../../lib/richTextBody';
import { richPayloadFromDoc } from '../../lib/richText';
import { richBodyFieldsFromPayload } from '../../lib/richTextBody';
import {
  NOTE_IMPORT_MAX_BYTES,
  importFileToDoc,
  noteImportExtension,
  titleFromFileName,
} from '../../lib/noteImport';
import { t } from '../../lib/i18n';

export type SaveNoteResult = { ok: boolean; path?: string; canceled?: boolean; error?: string };

export type SaveNoteDeps = {
  /** Latest copy of the selected note — read AFTER `flush` resolves. */
  getNote: () => Note | undefined;
  /** Decrypted body of a locked note, or null when it is not unlocked. */
  getLockedBody: (noteId: string) => RichTextBodyFields | null;
  /** Drains the editor buffer and pending AppData save. */
  flush: () => Promise<void>;
  /** Desktop bridge; undefined in the plain web build. */
  saveFile: ((payload: ToolFilePayload) => Promise<SaveNoteResult>) | undefined;
  notify: {
    success: (title: string, description?: string) => void;
    error: (title: string, description?: string) => void;
  };
};

type NoteBodyFields = { noteId: string } & RichTextBodyFields;

/**
 * Body of a locked note that may be written out. The editor buffer is only
 * trusted while the note is still decrypted: locking does not clear it, so
 * using it on its own would write plaintext of a note that is locked again.
 */
export function pickLockedBody(
  noteId: string,
  latest: NoteBodyFields | null,
  decrypted: NoteBodyFields | null,
): RichTextBodyFields | null {
  if (!decrypted || decrypted.noteId !== noteId) return null;
  return latest && latest.noteId === noteId ? latest : decrypted;
}

export type SaveNoteOutcome = 'saved' | 'canceled' | 'error' | 'locked' | 'none';

/** Shift+Cmd+S / Shift+Ctrl+S: save the open note to a file (plain Cmd+S is the immediate save). */
export function isSaveNoteShortcut(e: KeyboardEvent): boolean {
  return Boolean(
    (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S' || e.code === 'KeyS'),
  );
}

export async function saveNoteToDisk(deps: SaveNoteDeps): Promise<SaveNoteOutcome> {
  if (!deps.getNote()) return 'none';

  // Commit in-flight typing first, then read: the note we export must be the
  // one on screen, not the copy from before the editor buffer drained.
  try {
    await deps.flush();
  } catch {
    // The editor buffer has been handed over to the workspace by now, so the file
    // below still holds what is on screen; only the write to disk failed. Writing
    // the file is a way to rescue the text, so tell the user and carry on.
    deps.notify.error(
      t('Changes not saved to your workspace'),
      t('The note is still being written to the file you choose, but your latest changes could not be saved to Cadence.'),
    );
  }
  const note = deps.getNote();
  if (!note) return 'none';

  let fields: RichTextBodyFields;
  if (note.locked) {
    const unlocked = deps.getLockedBody(note.id);
    if (!unlocked) {
      deps.notify.error(t('Note is locked'), t('Unlock this note before saving it to a file.'));
      return 'locked';
    }
    fields = unlocked;
  } else {
    fields = { body: note.body ?? '', bodyFormat: note.bodyFormat };
  }

  if (!deps.saveFile) {
    deps.notify.error(t('Saving files needs the desktop app'));
    return 'error';
  }

  // Every format is prepared; the extension typed in the save dialog picks which one is written.
  const result = await deps.saveFile(documentTabFile({ title: note.title, body: fields.body, bodyFormat: fields.bodyFormat }));

  if (result.ok) {
    deps.notify.success(t('Note saved'), result.path);
    return 'saved';
  }
  if (result.canceled) return 'canceled';
  deps.notify.error(t('Could not save note'), result.error ?? t('Unknown error'));
  return 'error';
}

export type OpenNoteResult = {
  ok: boolean;
  name?: string;
  ext?: string;
  text?: string;
  canceled?: boolean;
  error?: string;
};

export type ImportedNoteFields = {
  title: string;
  body: string;
  bodyFormat: RichTextBodyFields['bodyFormat'];
  bodyPlainText?: string;
};

export type ImportNoteDeps = {
  /** Desktop bridge (native open dialog); undefined in the plain web build. */
  openFile: (() => Promise<OpenNoteResult>) | undefined;
  /**
   * Adds a brand-new note holding these fields — never touches existing notes.
   * Returns false when the note was not created (e.g. the workspace is
   * write-protected after a failed load), so the user is not told it worked.
   */
  createNote: (fields: ImportedNoteFields) => boolean;
  notify: SaveNoteDeps['notify'];
};

export type ImportNoteOutcome = 'imported' | 'canceled' | 'error';

export function createNoteFromText(
  name: string,
  ext: string,
  text: string,
  deps: Pick<ImportNoteDeps, 'createNote' | 'notify'>,
): ImportNoteOutcome {
  const doc = importFileToDoc(text, ext);
  const fields = richBodyFieldsFromPayload(richPayloadFromDoc(doc));
  const title = titleFromFileName(name);
  const created = deps.createNote({
    title,
    body: fields.body,
    bodyFormat: fields.bodyFormat,
    bodyPlainText: fields.bodyPlainText,
  });
  if (!created) {
    deps.notify.error(t('Could not import note'), t('Your workspace is not writable right now.'));
    return 'error';
  }
  deps.notify.success(t('Note imported'), title || name);
  return 'imported';
}

/** "Open file…": pick a document and import it as a NEW note. */
export async function importFileAsNote(deps: ImportNoteDeps): Promise<ImportNoteOutcome> {
  if (!deps.openFile) {
    deps.notify.error(t('Opening files needs the desktop app'));
    return 'error';
  }
  const result = await deps.openFile();
  if (result.canceled) return 'canceled';
  if (!result.ok || typeof result.text !== 'string') {
    deps.notify.error(t('Could not open file'), result.error ?? t('Unknown error'));
    return 'error';
  }
  return createNoteFromText(result.name ?? '', result.ext ?? 'txt', result.text, deps);
}

/** Drag-and-drop: the browser reads the file; no path crosses into main. */
export async function importDroppedFile(
  file: File,
  deps: Pick<ImportNoteDeps, 'createNote' | 'notify'>,
): Promise<ImportNoteOutcome> {
  const ext = noteImportExtension(file.name);
  if (!ext) {
    deps.notify.error(t('Unsupported file'), t('Only .md, .markdown, .txt and .html files can be opened.'));
    return 'error';
  }
  if (file.size > NOTE_IMPORT_MAX_BYTES) {
    deps.notify.error(t('File too large'), t('Notes can be imported from files up to 5 MB.'));
    return 'error';
  }
  // The note is created only after the file is read: a sign-out waits for it.
  return trackUserOperation(async () => {
    const text = (await file.text()).replace(/\r\n?/g, '\n');
    return createNoteFromText(file.name, ext, text, deps);
  });
}
