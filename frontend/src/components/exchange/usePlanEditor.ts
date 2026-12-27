import { createContext, useContext, useEffect, useState } from 'react';
import { exchangeApi, type PlanChange, type PlanView } from '../../api/exchangeClient';
import { useActionKey, useFormError } from '../../lib/actions';

/** Причина корректировки подписанного плана. Одна на все формы страницы. */
export const CorrectionReason = createContext('');

/** Правка условий плана Минфином: загрузка, сохранение новой версии и ошибка рядом с формой. */
export function usePlanEditor(
  planId: number | undefined,
  onSaved: () => void,
  onError: (reason: unknown) => void,
) {
  const [plan, setPlan] = useState<PlanView | null>(null);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const key = useActionKey();
  const reason = useContext(CorrectionReason);
  const failure = useFormError(onError);

  useEffect(() => {
    if (planId === undefined) return;
    let active = true;
    exchangeApi
      .getPlan(planId)
      .then((next) => {
        if (active) setPlan(next);
      })
      .catch((reason: unknown) => {
        if (active) onError(reason);
      });
    return () => {
      active = false;
    };
  }, [planId, reload, onError]);

  /** true — сохранено. */
  async function save(changes: PlanChange[]): Promise<boolean> {
    if (planId === undefined) return false;
    setSaving(true);
    failure.clear();
    try {
      // Версию могли изменить в соседнем разделе, поэтому берём текущую.
      const { revision } = await exchangeApi.getPlan(planId);
      await exchangeApi.changePlan(planId, revision, changes, key.current(), reason.trim());
      key.reset();
      onSaved();
      return true;
    } catch (reason) {
      failure.report(reason);
      return false;
    } finally {
      setSaving(false);
      setReload((value) => value + 1);
    }
  }

  return {
    plan: plan && plan.id === planId ? plan : null,
    saving,
    save,
    error: failure.error,
    /** Введено другое значение — это уже другое намерение. */
    touched: key.reset,
  };
}
