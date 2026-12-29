import { useEffect, useState } from 'react';
import { exchangeApi, type ProcessView, type RunDetails } from '../../api/exchangeClient';
import type { Stage } from '../../lib/workspace';

/** У старого согласования статус больше не меняется. Номер текущей версии живёт в плане. */
export function useRevision(
  planId: number | undefined,
  watch: boolean,
  pulse: number,
  report: (e: unknown) => void,
) {
  const [snapshot, setSnapshot] = useState<{ id: number; revision: number } | null>(null);
  useEffect(() => {
    if (!planId || !watch) return;
    let active = true;
    let timer = 0;
    const poll = async () => {
      try {
        const { id, revision } = await exchangeApi.getPlan(planId);
        if (active)
          setSnapshot((prev) => (prev?.id === id && prev.revision === revision ? prev : { id, revision }));
      } catch (e) {
        if (active) report(e);
      }
      if (active) timer = window.setTimeout(() => void poll(), 3000);
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [planId, watch, pulse, report]);
  return watch && snapshot?.id === planId ? snapshot?.revision : undefined;
}

export function useActiveAllocation(
  planId: number | undefined,
  revision: number | undefined,
  report: (e: unknown) => void,
) {
  const [signed, setSigned] = useState<number | null>(null);
  useEffect(() => {
    if (!planId || !revision || revision <= 1) return;
    let active = true;
    exchangeApi
      .listAllocations(planId)
      .then(({ items }) => {
        if (active) setSigned(items.some((item) => item.active) ? planId : null);
      })
      .catch((e) => {
        if (active) report(e);
      });
    return () => {
      active = false;
    };
  }, [planId, revision, report]);
  return !!planId && signed === planId;
}

/** Детали того же расчёта используются и при переходе из причины остановки к договору. */
export function useRunData(
  view: ProcessView | null,
  stage: Stage,
  requested: string | null,
  report: (e: unknown) => void,
) {
  const last = view?.runs?.at(-1);
  const selected = (stage === 'result' && view?.runs?.find((r) => r.run_id === Number(requested))) || last;
  const detailed = !!view && ['FINANCE', 'CONTROL'].includes(view.agency);
  const id = detailed && (stage === 'result' || last?.gap) ? selected?.run_id : undefined;
  const [data, setData] = useState<RunDetails | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setFailed(false);
    exchangeApi
      .getRun(id)
      .then((r) => {
        if (active) setData(r);
      })
      .catch((e) => {
        if (active) {
          setFailed(true);
          report(e);
        }
      });
    return () => {
      active = false;
    };
  }, [id, report, attempt]);
  return { details: data?.run_id === id ? data : null, failed, retry: () => setAttempt((n) => n + 1) };
}
