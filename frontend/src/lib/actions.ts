import { useRef, useState } from 'react';
import { ApiError } from '../types';

export function messageOf(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Не удалось выполнить действие.';
}

/** Один ключ на одно намерение: повтор после сбоя сети не создаст второе действие. */
export function useActionKey(): { current: () => string; reset: () => void } {
  const key = useRef<string | null>(null);
  return {
    current: () => (key.current ??= crypto.randomUUID()),
    reset: () => {
      key.current = null;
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
