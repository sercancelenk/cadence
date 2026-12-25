/** Icons of the formatting toolbar: 24px grid, one stroke width, so they read as one set. */
const PATHS = {
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z',
  italic: 'M11 5h6M7 19h6M14.5 5l-5 14',
  underline: 'M7 4.5V11a5 5 0 0 0 10 0V4.5M6 20h12',
  strike:
    'M4 12h16M16.5 7.5C16 5.8 14.3 5 12 5 9.4 5 7.6 6.3 7.6 8.3c0 1.2.6 2 1.6 2.6M7.4 16c.5 1.9 2.2 3 4.7 3 2.7 0 4.5-1.3 4.5-3.4 0-.6-.1-1.1-.4-1.6',
  highlight: 'M9 14.5l6.8-8.9a1.8 1.8 0 0 1 2.6-.3l1 .8a1.8 1.8 0 0 1 .3 2.6L13 17.5l-4.5.5zM4 21h9',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  clear: 'M9 19l-5.3-5.3a1.6 1.6 0 0 1 0-2.3l7.2-7.2a1.6 1.6 0 0 1 2.3 0l5.6 5.6a1.6 1.6 0 0 1 0 2.3L12 19zM7.5 8.5l7.5 7.5M9 19h11',
  text: 'M5 6.5V5h14v1.5M12 5v14M9.5 19h5',
  quote: 'M9.5 7C6.5 8 5 10.2 5 13.5V17h5v-5H7.2M18.5 7c-3 1-4.5 3.2-4.5 6.5V17h5v-5h-2.8',
  bullets: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  numbers: 'M10 6h10M10 12h10M10 18h10M4 4.5l1.5-.7V9M4 15.2c.2-.7.8-1.1 1.5-1.1.9 0 1.5.5 1.5 1.3 0 1.3-3 2.2-3 3.9h3',
  tasks: 'M12 6.5h8M12 17.5h8M3.5 6.5l1.7 1.7L8.5 5M3.5 17.5l1.7 1.7 3.3-3.2',
  codeBlock:
    'M6 4h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5',
  diagram:
    'M9 3.5h6v5H9zM3.5 15.5h6v5h-6zM14.5 15.5h6v5h-6zM12 8.5V12M6.5 15.5V12h11v3.5',
  divider: 'M4 12h16M7 6.5h10M7 17.5h10',
  link: 'M10 13.5a4 4 0 0 0 5.7.3l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10.5a4 4 0 0 0-5.7-.3l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2',
  unlink:
    'M12.5 16.7l-1.2 1.2a4 4 0 0 1-5.7-5.7l1.9-1.9M11.5 7.3l1.2-1.2a4 4 0 0 1 5.7 5.7l-1.9 1.9M4 4l16 16',
  image:
    'M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4zM3.5 17l5-5 4.5 4.5 2.5-2.5 5 4.5M15.5 8.8h.01',
  file: 'M19.5 11.5l-7.6 7.6a4.7 4.7 0 0 1-6.7-6.7l8-8a3.2 3.2 0 0 1 4.5 4.5l-7.8 7.8a1.6 1.6 0 0 1-2.3-2.3l7.1-7.1',
  date: 'M6 5h12a2.5 2.5 0 0 1 2.5 2.5V18a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 18V7.5A2.5 2.5 0 0 1 6 5zM3.5 9.5h17M8 3v4M16 3v4',
  table: 'M5.5 4h13A2.5 2.5 0 0 1 21 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4zM3 9.5h18M3 15h18M10 9.5V20',
  undo: 'M8.5 6L4 10.5 8.5 15M4 10.5h10.5a4.7 4.7 0 0 1 0 9.5H11',
  redo: 'M15.5 6l4.5 4.5-4.5 4.5M20 10.5H9.5a4.7 4.7 0 0 0 0 9.5H13',
} as const;

export type EditorIconName = keyof typeof PATHS;

export function EditorIcon({ name }: { name: EditorIconName }) {
  return (
    <svg
      className="ui-ic"
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
