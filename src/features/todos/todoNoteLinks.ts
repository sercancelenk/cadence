import type { EntityLinkPickerOption } from '../../components/ui/EntityLinkPicker';
import type { EntityLinkPillItem } from '../../components/ui/EntityLinkPills';
import { truncateEntityLinkLabel } from '../../lib/noteTodoLinks';
import { t } from '../../lib/i18n';
import type { NoteTodoLink } from '../../model';

/** Pill strip for one task: a link whose note is gone is shown as an orphan, never dropped. */
export function linkedNotePills(
  links: readonly NoteTodoLink[] | undefined,
  noteTitleById: ReadonlyMap<string, string>,
): EntityLinkPillItem[] {
  if (!links || links.length === 0) return [];
  return links.map((link) => {
    const title = noteTitleById.get(link.noteId);
    return {
      id: link.noteId,
      label: truncateEntityLinkLabel(title ?? t('Deleted note')),
      orphan: title === undefined,
    };
  });
}

/** Every note as a picker option, sorted by label. Built once per page, shared by all rows. */
export function noteLinkOptions(noteTitleById: ReadonlyMap<string, string>): EntityLinkPickerOption[] {
  return [...noteTitleById.entries()]
    .map(([id, title]) => ({ id, label: title.trim() || t('Untitled note') }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Notes a task can still be linked to. Only called for the row whose picker
 * is open: computing it per row costs rows x notes x links.
 */
export function availableNoteOptions(
  allOptions: readonly EntityLinkPickerOption[],
  links: readonly NoteTodoLink[] | undefined,
): EntityLinkPickerOption[] {
  if (!links || links.length === 0) return [...allOptions];
  const linked = new Set(links.map((l) => l.noteId));
  return allOptions.filter((o) => !linked.has(o.id));
}
