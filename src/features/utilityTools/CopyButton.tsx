import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';

type Props = {
  text: string;
  label?: string;
};

/** Small copy button used across ephemeral Utilities tools. */
export function CopyButton({ text, label = t('Copy') }: Props) {
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
    };
  }, []);

  const flash = (ok: boolean) => {
    if (timerRef.current != null) clearTimeout(timerRef.current);
    setDone(ok);
    setFailed(!ok);
    timerRef.current = setTimeout(() => {
      setDone(false);
      setFailed(false);
      timerRef.current = null;
    }, 1200);
  };

  return (
    <button
      type="button"
      className="btn btn--ghost btn--small"
      disabled={!text}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => flash(true),
          () => flash(false),
        );
      }}
    >
      {failed ? t('Copy failed') : done ? t('Copied') : label}
    </button>
  );
}
