import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { exchangeApi, type PlanChange, type PlanView } from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';
import { ApiError } from '../../types';

/** Причина корректировки подписанного плана. Одна на все формы страницы. */
export const CorrectionReason = createContext('');

/** Правка условий плана Минфином: загрузка, сохранение новой версии и ошибка рядом с формой. */
export function usePlanEditor(
  planId: number | undefined,
  onSaved: () => void,
  onError: (reason: unknown) => void,
) {
  const reason = useContext(CorrectionReason);
  return usePlanChanges(planId, onSaved, onError, reason.trim());
}

/** Условия Минфина и сведения ведомства редактируются относительно версии, показанной в форме. */
export function usePlanChanges(
  planId: number | undefined,
  onSaved: (revision: number) => void,
  onError: (reason: unknown) => void,
  reason = '',
) {
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const key = useActionKey();
  const failure = useFormError(onError);
  const report = useRef(onError);

  // Смена обработчика при обновлении страницы не должна подменять версию открытой формы.
  useEffect(() => {
    report.current = onError;
  }, [onError]);

  useEffect(() => {
    setPlan(null);
    setBlocked(null);
    key.reset();
    failure.clear();
    if (planId === undefined) return;
    let active = true;
    exchangeApi
      .getPlan(planId)
      .then((next) => {
        if (active) setPlan(next);
      })
      .catch((reason: unknown) => {
        if (active) report.current(reason);
      });
    return () => {
      active = false;
    };
  }, [planId]);

  /** true — сохранено. */
  async function save(changes: PlanChange[]): Promise<boolean> {
    if (!plan || plan.id !== planId || saving || blocked || !changes.length) return false;
    setSaving(true);
    failure.clear();
    try {
      const { revision } = await exchangeApi.changePlan(planId, plan.revision, changes, key.current(), reason);
      key.reset();
      onSaved(revision);
      // Не открываем следующий редактор по старым значениям, пока не получили весь план.
      try {
        setPlan(await exchangeApi.getPlan(planId));
      } catch (error) {
        setBlocked(
          `Версия ${revision} сохранена. Данные не обновились. Откройте раздел заново перед следующей правкой.`,
        );
        report.current(error);
      }
      return true;
    } catch (error) {
      key.settle(error);
      if (error instanceof ApiError && error.status === 409) {
        setBlocked(
          `План изменился. Ваши правки к версии ${plan.revision} не сохранены. Скопируйте нужные значения, обновите страницу и заново откройте форму, чтобы сверить данные.`,
        );
      } else {
        failure.report(error);
      }
      return false;
    } finally {
      setSaving(false);
    }
  }

  return {
    plan: plan && plan.id === planId ? plan : null,
    saving,
    save,
    blocked: Boolean(blocked),
    error: blocked ?? failure.error,
    /** Введено другое значение — это уже другое намерение. */
    touched: key.reset,
  };
}
