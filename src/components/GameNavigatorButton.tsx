import { Compass } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Served next to the site by GitHub Pages (public/cw-navigator.user.js). */
export const NAVIGATOR_SCRIPT_URL = './cw-navigator.user.js';

interface GameNavigatorButtonProps {
  fromId: string;
  toId: string;
  toLabel: string;
}

function scriptInstalled(): boolean {
  return Boolean(document.documentElement.dataset.cwNavigator);
}

/**
 * Hands the picked route to the CatWar userscript: the game tab then highlights
 * the next transition. Without the userscript, offers to install it.
 */
export function GameNavigatorButton({
  fromId,
  toId,
  toLabel,
}: GameNavigatorButtonProps) {
  const [installed, setInstalled] = useState(scriptInstalled);
  const [sentKey, setSentKey] = useState<string | null>(null);
  const routeKey = `${fromId}|${toId}`;
  const sent = sentKey === routeKey;

  useEffect(() => {
    const onReady = () => setInstalled(true);
    window.addEventListener('cwnav:ready', onReady);
    return () => {
      window.removeEventListener('cwnav:ready', onReady);
    };
  }, []);

  if (!installed) {
    return (
      <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
        Чтобы игровая сама подсвечивала нужный переход, поставьте{' '}
        <a
          href={NAVIGATOR_SCRIPT_URL}
          className="text-amber-700 underline"
          target="_blank"
          rel="noopener"
        >
          userscript навигатора
        </a>{' '}
        (нужен Tampermonkey или Violentmonkey).
      </p>
    );
  }

  const send = () => {
    const key = routeKey;
    const onAccepted = () => setSentKey(key);
    window.addEventListener('cwnav:accepted', onAccepted, { once: true });
    window.dispatchEvent(
      new CustomEvent('cwnav:target', {
        detail: JSON.stringify({ fromId, toId, toLabel }),
      }),
    );
  };

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={send}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-600 py-2 text-xs font-medium text-white transition-opacity hover:opacity-85"
      >
        <Compass className="h-4 w-4" />
        Вести в игровой
      </button>
      {sent && (
        <p className="mt-1 text-[11px] text-green-700">
          Цель «{toLabel}» передана. Откройте вкладку с игровой.
        </p>
      )}
    </div>
  );
}
