/**
 * Plain text → stored rich body fields, through the same pipeline "Open file as a new note" uses
 * for a .txt file (`createNoteFromText` in features/notes/noteFileActions.ts). Kept in its own
 * module so the editor schema it pulls in is loaded only when a quick capture arrives.
 */
import { importFileToDoc } from '../../lib/noteImport';
import { richPayloadFromDoc } from '../../lib/richText';
import { richBodyFieldsFromPayload, type RichTextBodyFields } from '../../lib/richTextBody';

export function plainTextToBodyFields(text: string): RichTextBodyFields {
  return richBodyFieldsFromPayload(richPayloadFromDoc(importFileToDoc(text, 'txt')));
}
