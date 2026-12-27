const TOKEN_KEY = 'nordgard.v2.token';

/** Сессия живёт во вкладке: в соседней можно войти от другого ведомства. */
export function readToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function writeToken(token: string | null): void {
  try {
    if (token) window.sessionStorage.setItem(TOKEN_KEY, token);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Без хранилища сессия пропадёт при перезагрузке страницы.
  }
}
