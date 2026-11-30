import { useEffect, useRef, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";

import {
  MAX_CHAT_MESSAGE_LENGTH,
  type AddressMode,
} from "@/lib/chat-contract";

type MessageComposerProps = {
  value: string;
  isPending: boolean;
  /** Selected mode, for the one composer string that addresses the user (A31). */
  addressMode: AddressMode | null;
  onChange: (value: string) => void;
  onSubmit: () => void;
};

const subscribeToHydration = () => () => {};
const clientReady = () => true;
const serverNotReady = () => false;

export function MessageComposer({
  value,
  isPending,
  addressMode,
  onChange,
  onSubmit,
}: MessageComposerProps) {
  const isEmpty = value.trim().length === 0;
  const isReady = useSyncExternalStore(subscribeToHydration, clientReady, serverNotReady);
  const isTy = addressMode === "TY";
  const textarea = useRef<HTMLTextAreaElement>(null);
  const wasPending = useRef(false);

  useEffect(() => {
    if (wasPending.current && !isPending && window.matchMedia("(hover: hover) and (pointer: fine)").matches && document.activeElement === document.body) {
      textarea.current?.focus();
    }
    wasPending.current = isPending;
  }, [isPending]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isEmpty || isPending || !isReady) {
      return;
    }

    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }

    event.preventDefault();

    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }

    event.currentTarget.form?.requestSubmit();
  }

  return (
    <footer className="composer-region">
      <form
        className="composer"
        aria-busy={isPending}
        onSubmit={handleSubmit}
      >
        <div className="composer__field">
          <label htmlFor="chat-message">Ваш вопрос</label>
          <textarea
            ref={textarea}
            id="chat-message"
            name="message"
            value={value}
            disabled={isPending || !isReady}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={isPending ? "Навигатор отвечает…" : isTy ? "Напиши вопрос о курсах, сроках или оплате" : "Напишите вопрос о курсах, сроках или оплате"}
            aria-describedby="composer-hint"
            maxLength={MAX_CHAT_MESSAGE_LENGTH}
            rows={2}
          />
        </div>

        <button type="submit" disabled={isEmpty || isPending || !isReady}>
          {isPending ? "Навигатор отвечает…" : "Отправить"}
        </button>

        <p className="composer__hint" id="composer-hint">
          Enter — отправить · Shift+Enter — новая строка. Контакты Академии и
          помощь человека можно попросить прямо в диалоге.
        </p>
      </form>
    </footer>
  );
}
