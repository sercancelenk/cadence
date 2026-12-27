import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * Escape that no other plugin of the editor wanted (the slash menu, for one). The lowest priority makes it the last to
 * be asked. `onEscape` returns true when it took the key; the event then stops at the editor, so nothing around it acts
 * on the same key press.
 */
export function createFreeEscapeExtension(onEscape: () => boolean): Extension {
  return Extension.create({
    name: 'freeEscape',
    priority: 1,
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('freeEscape'),
          props: {
            handleKeyDown: (_view, event) => {
              // 229: the key belongs to an input method (Safari sends it after the composition ended).
              if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || !onEscape()) return false;
              event.stopPropagation();
              return true;
            },
          },
        }),
      ];
    },
  });
}
