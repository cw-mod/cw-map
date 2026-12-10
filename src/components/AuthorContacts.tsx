import { Cat, Compass, Send } from 'lucide-react';
import { NAVIGATOR_SCRIPT_URL } from './GameNavigatorButton';

export const AUTHOR_CW_URL = 'https://catwar.su/cat965285';
export const AUTHOR_TELEGRAM_URL = 'https://t.me/polexka';
export const AUTHOR_VK_URL = 'https://vk.ru/id1129137766';

const linkClass =
  'inline-flex items-center gap-1 rounded-md p-1 text-gray-500 underline-offset-2 transition-colors hover:text-gray-700 hover:underline @[36rem]:px-1.5 @[36rem]:py-0.5';

export function AuthorContacts() {
  return (
    <nav
      aria-label="Контакты автора"
      className="flex min-w-0 items-center gap-0.5 text-[11px] leading-none text-gray-400 @[36rem]:gap-1.5"
    >
      <span className="hidden shrink-0 @[36rem]:inline">
        Вопросы, предложения, помощь:
      </span>
      <a
        href={AUTHOR_CW_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="Профиль CW"
        aria-label="Профиль CW"
        className={linkClass}
      >
        <Cat className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden @[36rem]:inline">Профиль CW</span>
      </a>
      <a
        href={AUTHOR_TELEGRAM_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="Telegram"
        aria-label="Telegram"
        className={linkClass}
      >
        <Send className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden @[36rem]:inline">Telegram</span>
      </a>
      <a
        href={AUTHOR_VK_URL}
        target="_blank"
        rel="noopener noreferrer"
        title="ВКонтакте"
        aria-label="ВКонтакте"
        className={linkClass}
      >
        <span
          aria-hidden="true"
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[9px] font-bold leading-none"
        >
          VK
        </span>
        <span className="hidden @[36rem]:inline">ВКонтакте</span>
      </a>
      <span aria-hidden="true" className="mx-0.5 text-gray-300">
        ·
      </span>
      <a
        href={NAVIGATOR_SCRIPT_URL}
        target="_blank"
        rel="noopener"
        title="Userscript: навигатор для игровой"
        aria-label="Userscript: навигатор для игровой"
        className={linkClass}
      >
        <Compass className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden @[36rem]:inline">Навигатор для игровой</span>
      </a>
    </nav>
  );
}
