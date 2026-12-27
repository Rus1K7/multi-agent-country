import { useRef, useState } from 'react';
import { ApiError } from '../types';

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Не удалось выполнить действие.';
}

/**
 * Дошло ли действие, неизвестно: ответа нет или сервер сбился. Ключ надо сохранить,
 * тогда повтор вернёт прежний результат, а не проведёт второй платёж.
 */
export function outcomeUnknown(reason: unknown): boolean {
  return reason instanceof ApiError && (reason.kind === 'network' || (reason.status ?? 0) >= 500);
}

/** Один ключ на одно намерение: повтор после сбоя сети не создаст второе действие. */
export function useActionKey(): { current: () => string; reset: () => void; settle: (reason: unknown) => void } {
  const key = useRef<string | null>(null);
  return {
    current: () => (key.current ??= crypto.randomUUID()),
    reset: () => {
      key.current = null;
    },
    /** Отказ: новая попытка — новое действие, если только прежняя не потерялась в пути. */
    settle: (reason) => {
      if (!outcomeUnknown(reason)) key.current = null;
    },
  };
}

/**
 * Отказ показываем рядом с формой, которую человек заполнял. Потерю связи и
 * сессии обрабатывает страница: они касаются всего экрана.
 */
export function useFormError(onPageError: (reason: unknown) => void) {
  const [error, setError] = useState<string | null>(null);
  return {
    error,
    clear: () => setError(null),
    report: (reason: unknown): void => {
      if (reason instanceof ApiError && reason.kind === 'http' && reason.status !== 401) {
        setError(reason.message);
      } else {
        onPageError(reason);
      }
    },
  };
}

/** «обучение, стажировки» -> список без пустых и повторов. */
export function parseList(text: string): string[] {
  return [...new Set(text.split(',').map((item) => item.trim()).filter(Boolean))];
}

/** Одна отправка формы: ключ, занятость и ошибка рядом с формой. */
export function useSend({ onSaved, onError }: { onSaved: () => void; onError: (reason: unknown) => void }) {
  const [sending, setSending] = useState(false);
  const key = useActionKey();
  const failure = useFormError(onError);
  async function send(action: (key: string) => Promise<unknown>): Promise<boolean> {
    setSending(true);
    failure.clear();
    try {
      await action(key.current());
      key.reset();
      onSaved();
      return true;
    } catch (reason) {
      key.settle(reason);
      failure.report(reason);
      return false;
    } finally {
      setSending(false);
    }
  }
  return { sending, send, error: failure.error };
}
