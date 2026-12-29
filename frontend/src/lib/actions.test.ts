import { describe, expect, it } from 'vitest';
import { ApiError } from '../types';
import { outcomeUnknown } from './actions';

describe('ключ действия', () => {
  it('сохраняется, если неизвестно, дошёл ли платёж', () => {
    expect(outcomeUnknown(new ApiError({ message: 'Сервер не отвечает.', kind: 'network' }))).toBe(true);
    expect(outcomeUnknown(new ApiError({ message: 'Сбой', kind: 'http', status: 502 }))).toBe(true);
  });

  it('меняется после понятного отказа', () => {
    expect(outcomeUnknown(new ApiError({ message: 'Больше предела', kind: 'http', status: 409 }))).toBe(false);
    expect(outcomeUnknown(new Error('ошибка экрана'))).toBe(false);
  });
});
