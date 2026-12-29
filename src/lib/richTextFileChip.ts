/** How an attached file looks inside the editor: its name, what it is, and buttons to open it or save a copy. */
import { fileKind, type FileAttachment } from './richTextFileAttachment';
import { fileStatus, openFileAttachment, saveFileAttachment } from './richTextAttachmentStore';
import { t, tc } from './i18n';

/** Fired on the chip (bubbles) when there is something to tell the user; the editor shows it as a notice. */
export const FILE_NOTICE_EVENT = 'cadence-file-notice';

function button(label: string, name: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn btn--sm rich-editor-file__btn';
  b.textContent = label;
  b.setAttribute('aria-label', `${label}: ${name}`);
  // A press must not move the caret or start dragging the node.
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
}

export function createFileChip(initial: FileAttachment): {
  dom: HTMLElement;
  update: (next: FileAttachment) => void;
  destroy: () => void;
} {
  const dom = document.createElement('div');
  dom.className = 'rich-editor-file';
  dom.contentEditable = 'false';
  let file: FileAttachment | null = null;
  let destroyed = false;

  const notice = (message: string) =>
    dom.dispatchEvent(new CustomEvent<string>(FILE_NOTICE_EVENT, { bubbles: true, detail: message }));

  const render = (next: FileAttachment) => {
    if (file && file.id === next.id && file.name === next.name && file.info === next.info) return;
    file = next;
    dom.dataset.attachmentId = next.id;

    const badge = document.createElement('span');
    badge.className = 'rich-editor-file__badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = fileKind(next.name).slice(0, 4) || 'FILE';

    const name = document.createElement('span');
    name.className = 'rich-editor-file__name';
    name.textContent = next.name;
    name.title = next.name;
    const info = document.createElement('span');
    info.className = 'rich-editor-file__info';
    info.textContent = next.info;
    const text = document.createElement('span');
    text.className = 'rich-editor-file__text';
    text.append(name, info);

    const open = button(tc('action', 'Open'), next.name);
    open.hidden = true;
    open.addEventListener('click', () => {
      void openFileAttachment(next).then(notice);
    });
    const save = button(t('Save a copy'), next.name);
    save.addEventListener('click', () => {
      void saveFileAttachment(next).then((message) => message && notice(message));
    });
    dom.replaceChildren(badge, text, open, save);

    void fileStatus(next).then((status) => {
      if (destroyed || file !== next) return;
      open.hidden = !status.openable || !status.onDevice;
      save.hidden = !status.onDevice;
      dom.classList.toggle('is-missing', !status.onDevice);
      if (!status.onDevice) info.textContent = t('Not on this device');
    });
  };

  render(initial);
  return {
    dom,
    update: render,
    destroy: () => {
      destroyed = true;
    },
  };
}
