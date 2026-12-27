import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ApiError,
  type ApiClient,
  type ApiMode,
  type FactInput,
  type FactResponse,
  type FieldError,
  type Plan,
  type PlanSummary,
  type Run,
  type RunSummary,
} from '../types';
import { createExamplesClient } from '../api/examplesClient';
import { createServerClient, setServerBaseUrl } from '../api/serverClient';
import { getCase } from '../data/cases';
import { planDataHash, planFingerprint } from '../lib/fingerprint';
import { summarizeRun, sortRuns, sortRunSummaries } from '../lib/runs';

type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface AppError {
  message: string;
  status?: number;
  kind?: string;
  code?: string;
  errors?: FieldError[];
  retry?: 'workspace' | 'calculate' | 'save' | null;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

export interface AppContextValue {
  ready: boolean;
  mode: ApiMode;
  api: ApiClient;
  currentPlan: Plan | null;
  activeScenario: string;
  runs: RunSummary[];
  recentRuns: Run[];
  latestRun: Run | null;
  dirty: boolean;
  stale: boolean;
  isRunning: boolean;
  isSaving: boolean;
  isLoadingPlan: boolean;
  isBusy: boolean;
  runStage: string | null;
  fieldErrors: FieldError[];
  fieldErrorMap: Record<string, FieldError>;
  globalError: AppError | null;
  toast: ToastMessage | null;
  loadedCaseId: string | null;
  caseHint: string | null;
  confirmDialog: ConfirmOptions | null;
  modeDialogOpen: boolean;
  setActiveScenario: (code: string) => void;
  updatePlan: (mutator: (draft: Plan) => void) => void;
  saveDraft: () => Promise<boolean>;
  calculate: () => Promise<Run | null>;
  loadCase: (caseId: string) => Promise<void>;
  loadExample: (example: 'budget' | 'cash') => Promise<void>;
  createDraft: () => Promise<void>;
  copyRun: (runId: string) => Promise<void>;
  openPlan: (planId: string) => Promise<void>;
  reloadCurrentPlan: () => Promise<void>;
  reloadWorkspace: () => Promise<void>;
  resetDemo: () => Promise<void>;
  addFact: (runId: string, input: FactInput) => Promise<FactResponse>;
  setMode: (next: ApiMode) => Promise<void>;
  updateServerUrl: (url: string) => Promise<void>;
  requestConfirm: (options: ConfirmOptions) => Promise<boolean>;
  resolveConfirm: (answer: boolean) => void;
  openModeDialog: () => void;
  closeModeDialog: () => void;
  dismissError: () => void;
  clearCaseHint: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  setFieldErrors: (errors: FieldError[]) => void;
  clearFieldErrors: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Основной режим — серверный (ТЗ, задача B1). Локальные примеры человек выбирает сам. */
function readMode(): ApiMode {
  try {
    return window.localStorage.getItem('nordgard.mode') === 'examples' ? 'examples' : 'server';
  } catch {
    return 'server';
  }
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage может быть недоступен в приватном режиме.
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

function lastPlanKey(mode: ApiMode): string {
  return `nordgard.lastPlanId.${mode}`;
}

function routeForFieldError(plan: Plan | null, error: FieldError): string | null {
  const path = error.path;
  if (path.startsWith('projects.')) {
    const match = /^projects\.(\d+)(?:\.(.+))?$/.exec(path);
    const index = match ? Number(match[1]) : -1;
    const project = plan && index >= 0 ? plan.projects[index] : undefined;
    const params = new URLSearchParams();
    if (project) params.set('project', project.id);
    if (error.scenario) params.set('scenario', error.scenario);
    const rest = match?.[2]?.split('.') ?? [];
    if (rest[0]) params.set('focus', rest[0]);
    return `/applications${params.toString() ? `?${params.toString()}` : ''}`;
  }
  if (path.startsWith('scenarios.')) {
    const match = /^scenarios\.(\d+)/.exec(path);
    const index = match ? Number(match[1]) : -1;
    const scenario = error.scenario ?? (plan && index >= 0 ? plan.scenarios[index]?.code : undefined);
    return `/budget${scenario ? `?scenario=${encodeURIComponent(scenario)}` : ''}`;
  }
  if (path.startsWith('service.') || path.startsWith('resource.')) return '/applications';
  if (path.startsWith('cash.') || path.startsWith('obligations.')) return '/obligations';
  if (path === 'scenario_codes') return '/budget';
  return null;
}

function describeUnknown(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Произошла неизвестная ошибка.';
}

export function AppProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [examplesApi] = useState<ApiClient>(() => {
    try {
      return createExamplesClient(window.localStorage);
    } catch {
      return createExamplesClient();
    }
  });
  const [serverApi] = useState<ApiClient>(() => createServerClient());
  const [mode, setModeState] = useState<ApiMode>(() => readMode());
  const [ready, setReady] = useState(false);
  const [currentPlan, setCurrentPlan] = useState<Plan | null>(null);
  const [activeScenario, setActiveScenarioState] = useState('S1');
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [recentRuns, setRecentRuns] = useState<Run[]>([]);
  const [latestRun, setLatestRun] = useState<Run | null>(null);
  const [savedFingerprint, setSavedFingerprint] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingPlan, setIsLoadingPlan] = useState(false);
  const [runStage, setRunStage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrorsState] = useState<FieldError[]>([]);
  const [globalError, setGlobalError] = useState<AppError | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [loadedCaseId, setLoadedCaseId] = useState<string | null>(null);
  const [caseHint, setCaseHint] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmOptions | null>(null);
  const [modeDialogOpen, setModeDialogOpen] = useState(false);

  const confirmResolver = useRef<((answer: boolean) => void) | null>(null);
  const runningRef = useRef(false);
  const savingRef = useRef(false);
  const loadingRef = useRef(false);
  const bootedRef = useRef(false);
  const toastCounter = useRef(0);

  const api = mode === 'examples' ? examplesApi : serverApi;
  const dirty = Boolean(
    currentPlan && savedFingerprint && planFingerprint(currentPlan) !== savedFingerprint,
  );
  const stale = Boolean(
    currentPlan && latestRun && planDataHash(currentPlan) !== latestRun.dataHash,
  );
  const isBusy = isRunning || isSaving || isLoadingPlan;
  const fieldErrorMap = useMemo(
    () =>
      Object.fromEntries(fieldErrors.map((entry) => [entry.path, entry])) as Record<
        string,
        FieldError
      >,
    [fieldErrors],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  function showToast(message: string, tone: ToastTone = 'info'): void {
    toastCounter.current += 1;
    setToast({ id: toastCounter.current, message, tone });
  }

  function setFieldErrors(errors: FieldError[]): void {
    setFieldErrorsState(errors);
  }

  function clearFieldErrors(): void {
    setFieldErrorsState([]);
  }

  function dismissError(): void {
    setGlobalError(null);
  }

  function clearCaseHint(): void {
    setCaseHint(null);
  }

  function requestConfirm(options: ConfirmOptions): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      confirmResolver.current = resolve;
      setConfirmDialog(options);
    });
  }

  function resolveConfirm(answer: boolean): void {
    confirmResolver.current?.(answer);
    confirmResolver.current = null;
    setConfirmDialog(null);
  }

  function openModeDialog(): void {
    setModeDialogOpen(true);
  }

  function closeModeDialog(): void {
    setModeDialogOpen(false);
  }

  function clearWorkspaceState(): void {
    setCurrentPlan(null);
    setRuns([]);
    setRecentRuns([]);
    setLatestRun(null);
    setSavedFingerprint(null);
    setActiveScenarioState('S1');
    setLoadedCaseId(null);
    setCaseHint(null);
    setFieldErrorsState([]);
    setGlobalError(null);
  }

  function handleApiError(
    error: unknown,
    options?: { plan?: Plan | null; retry?: AppError['retry'] },
  ): void {
    if (error instanceof ApiError) {
      const retry =
        error.status === 409
          ? 'workspace'
          : [401, 403, 404, 422].includes(error.status ?? 0)
            ? null
            : options?.retry ?? null;
      const appError: AppError = {
        message: error.message,
        status: error.status,
        kind: error.kind,
        code: error.code,
        errors: error.errors,
        retry,
      };
      if (error.kind === 'validation' || error.status === 422) {
        setFieldErrorsState(error.errors);
      } else {
        setFieldErrorsState([]);
      }
      setGlobalError(appError);
      // Планы на сервере открыты только Минфину: сразу предлагаем войти.
      if (error.status === 401 || error.status === 403) setModeDialogOpen(true);
      if (error.errors.length > 0) {
        const route = routeForFieldError(options?.plan ?? currentPlan, error.errors[0]);
        if (route) navigate(route);
      }
      return;
    }
    setFieldErrorsState([]);
    setGlobalError({
      message: describeUnknown(error),
      retry: options?.retry ?? null,
    });
  }

  async function applyWorkspace(
    plan: Plan,
    client: ApiClient,
    targetMode: ApiMode,
  ): Promise<{ runs: Run[]; latestRun: Run | null }> {
    const summaries = sortRunSummaries(await client.listRuns(plan.id));
    const recent: Run[] = [];
    for (const summary of summaries.slice(0, 2)) {
      try {
        recent.push(await client.getRun(summary.id));
      } catch {
        // Список запусков остаётся доступным, даже если один из них не открылся.
      }
    }
    setCurrentPlan(plan);
    setActiveScenarioState(
      plan.selectedScenarios[0] ?? plan.scenarios[0]?.code ?? 'S1',
    );
    setSavedFingerprint(planFingerprint(plan));
    setLoadedCaseId(plan.id.startsWith('case:') ? plan.id.slice(5) : null);
    setCaseHint(null);
    setRuns(summaries);
    setRecentRuns(recent);
    setLatestRun(recent[0] ?? null);
    setFieldErrorsState([]);
    setGlobalError(null);
    writeStorage(lastPlanKey(targetMode), plan.id);
    return { runs: recent, latestRun: recent[0] ?? null };
  }

  async function bootWorkspace(client: ApiClient, targetMode: ApiMode): Promise<void> {
    try {
      if (targetMode === 'examples') {
        const lastId = readStorage(lastPlanKey('examples'));
        if (lastId) {
          const plan = await client.getPlan(lastId);
          await applyWorkspace(plan, client, targetMode);
          return;
        }
        clearWorkspaceState();
        return;
      }
      const plans = await client.listPlans();
      const lastId = readStorage(lastPlanKey('server'));
      const chosen = plans.find((plan) => plan.id === lastId) ?? plans[0];
      if (!chosen) {
        clearWorkspaceState();
        return;
      }
      const plan = await client.getPlan(chosen.id);
      await applyWorkspace(plan, client, targetMode);
    } catch (error) {
      handleApiError(error, { retry: 'workspace' });
    }
  }

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const client = mode === 'examples' ? examplesApi : serverApi;
    setReady(false);
    void bootWorkspace(client, mode).finally(() => setReady(true));
    // Начальная загрузка выполняется один раз; дальше режим меняется явно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setActiveScenario(code: string): void {
    setActiveScenarioState(code);
  }

  function updatePlan(mutator: (draft: Plan) => void): void {
    if (runningRef.current || savingRef.current || loadingRef.current) return;
    setCurrentPlan((previous) => {
      if (!previous) return previous;
      const next = structuredClone(previous);
      mutator(next);
      return next;
    });
    setFieldErrorsState([]);
    setGlobalError((previous) => (previous?.kind === 'validation' ? null : previous));
  }

  async function saveDraft(): Promise<boolean> {
    if (!currentPlan || savingRef.current || runningRef.current || loadingRef.current) return false;
    if (!dirty) {
      showToast('Изменений нет — черновик уже сохранён.', 'info');
      return true;
    }
    savingRef.current = true;
    setIsSaving(true);
    setGlobalError(null);
    try {
      const result = await api.savePlan(currentPlan);
      const updated: Plan = {
        ...currentPlan,
        revision: result.revision,
        updatedAt: new Date().toISOString(),
      };
      setCurrentPlan(updated);
      setSavedFingerprint(planFingerprint(updated));
      setFieldErrorsState([]);
      showToast(`Черновик сохранён · версия ${result.revision}`, 'success');
      return true;
    } catch (error) {
      handleApiError(error, { plan: currentPlan, retry: 'save' });
      return false;
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  async function calculate(): Promise<Run | null> {
    if (!currentPlan || runningRef.current) return null;
    if (!currentPlan.selectedScenarios.length) {
      showToast('Выберите хотя бы один сценарий для расчёта.', 'warning');
      navigate('/budget');
      return null;
    }
    runningRef.current = true;
    setIsRunning(true);
    setGlobalError(null);
    setFieldErrorsState([]);
    setRunStage(dirty ? 'Сохранение черновика' : 'Проверка полей');
    let plan = currentPlan;
    try {
      if (dirty) {
        const result = await api.savePlan(plan);
        plan = { ...plan, revision: result.revision, updatedAt: new Date().toISOString() };
        setCurrentPlan(plan);
        setSavedFingerprint(planFingerprint(plan));
      }
      setRunStage('Расчёт');
      if (mode === 'examples') await sleep(320);
      const run = await api.runPlan(plan.id, plan.revision, plan.selectedScenarios);
      setLatestRun(run);
      setRecentRuns((previous) =>
        [run, ...previous.filter((entry) => entry.id !== run.id)].slice(0, 2),
      );
      setRuns((previous) =>
        sortRunSummaries([
          summarizeRun(run),
          ...previous.filter((entry) => entry.id !== run.id),
        ]),
      );
      setFieldErrorsState([]);
      setCaseHint(null);
      showToast(
        run.status === 'ok'
          ? `Расчёт № ${run.id} выполнен`
          : `Расчёт № ${run.id}: ${run.status === 'cash_gap' ? 'кассовый разрыв' : 'нужен другой набор'}`,
        run.status === 'ok' ? 'success' : 'warning',
      );
      navigate('/result');
      return run;
    } catch (error) {
      handleApiError(error, { plan, retry: 'calculate' });
      return null;
    } finally {
      runningRef.current = false;
      setIsRunning(false);
      setRunStage(null);
    }
  }

  function navigateForCase(result: {
    plan: Plan;
    runs: Run[];
    latestRun: Run | null;
  }, caseId: string): void {
    const definition = getCase(caseId);
    if (!definition) {
      navigate('/overview');
      return;
    }
    if (definition.view === 'overview') {
      navigate('/overview');
      return;
    }
    if (definition.view === 'result') {
      navigate(result.latestRun ? '/result' : '/overview');
      return;
    }
    if (definition.view === 'obligations') {
      const params = new URLSearchParams();
      if (result.latestRun) params.set('run', result.latestRun.id);
      if (definition.id === 'cash_gap') {
        params.set('focus', result.latestRun?.result.gap?.date ?? '2027-06-30');
      }
      navigate(`/obligations${params.toString() ? `?${params.toString()}` : ''}`);
      return;
    }
    if (definition.view === 'projects') {
      const params = new URLSearchParams();
      if (definition.focus?.projectId) params.set('project', definition.focus.projectId);
      if (definition.focus?.scenario) params.set('scenario', definition.focus.scenario);
      navigate(`/applications${params.toString() ? `?${params.toString()}` : ''}`);
      return;
    }
    if (definition.view === 'history') {
      const params = new URLSearchParams();
      if (result.latestRun) {
        params.set('run', result.latestRun.id);
        if (definition.factPrefill) {
          params.set('fact', '1');
          params.set('indicator', definition.factPrefill.indicator);
          params.set('scenario', definition.factPrefill.scenario);
          params.set('territory', definition.factPrefill.territory);
          params.set('date', definition.factPrefill.date);
          params.set('value', definition.factPrefill.value);
          params.set('source', definition.factPrefill.source);
        }
      }
      navigate(`/history${params.toString() ? `?${params.toString()}` : ''}`);
      return;
    }
    navigate('/overview');
  }

  async function loadCase(caseId: string): Promise<void> {
    if (mode !== 'examples') {
      showToast('Учебные примеры доступны в режиме локальных примеров.', 'warning');
      return;
    }
    if (runningRef.current || savingRef.current || loadingRef.current) return;
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Загрузить учебный пример?',
        message:
          'В текущем черновике есть несохранённые изменения. Они будут потеряны. Сохранённые расчёты останутся в истории.',
        confirmLabel: 'Загрузить пример',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    setFieldErrorsState([]);
    try {
      if (mode === 'examples') await sleep(180);
      const result = await examplesApi.loadCase?.(caseId);
      if (!result) throw new Error('Загрузчик примеров не поддерживает эту операцию.');
      const definition = getCase(caseId);
      const sorted = sortRuns(result.runs);
      const latest = result.latestRun ?? sorted[0] ?? null;
      setCurrentPlan(result.plan);
      setActiveScenarioState(
        result.plan.selectedScenarios[0] ?? result.plan.scenarios[0]?.code ?? 'S1',
      );
      setSavedFingerprint(planFingerprint(result.plan));
      setRuns(sorted.map(summarizeRun));
      setRecentRuns(sorted.slice(0, 2));
      setLatestRun(latest);
      setLoadedCaseId(caseId);
      setCaseHint(definition?.hint ?? null);
      setFieldErrorsState([]);
      setGlobalError(null);
      writeStorage(lastPlanKey('examples'), result.plan.id);
      showToast('Учебный пример загружен.', 'success');
      navigateForCase({ plan: result.plan, runs: sorted, latestRun: latest }, caseId);
    } catch (error) {
      handleApiError(error, { retry: 'workspace' });
      navigate('/overview');
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function loadExample(example: 'budget' | 'cash'): Promise<void> {
    if (runningRef.current || savingRef.current || loadingRef.current) return;
    if (mode === 'examples') {
      await loadCase(example === 'cash' ? 'cash_ok' : 'budget');
      return;
    }
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Открыть учебный пример?',
        message:
          'Несохранённые изменения текущего черновика будут потеряны. Продолжить?',
        confirmLabel: 'Открыть пример',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      const plan = await api.createPlan({
        year: currentPlan?.year ?? '2027',
        example,
      });
      await applyWorkspace(plan, api, 'server');
      navigate('/overview');
      showToast('Учебный пример загружен с сервера. Нажмите «Рассчитать».', 'success');
    } catch (error) {
      handleApiError(error);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function createDraft(): Promise<void> {
    if (runningRef.current || savingRef.current || loadingRef.current) return;
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Создать новый черновик?',
        message:
          'Несохранённые изменения текущего черновика будут потеряны. Сохранённые версии останутся в разделе «Мои расчёты».',
        confirmLabel: 'Создать черновик',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      const plan = await api.createPlan({
        year: currentPlan?.year ?? '2027',
        name: 'Черновик 2027',
      });
      await applyWorkspace(plan, api, mode);
      navigate('/budget');
      showToast('Черновик создан из учебного шаблона. Измените условия и запустите расчёт.', 'success');
    } catch (error) {
      handleApiError(error);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function copyRun(runId: string): Promise<void> {
    if (runningRef.current || savingRef.current || loadingRef.current) return;
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Создать копию для редактирования?',
        message:
          'Несохранённые изменения текущего черновика будут потеряны. Исходный расчёт и его история останутся доступны.',
        confirmLabel: 'Сделать копию',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      const plan = await api.copyRun(runId);
      await applyWorkspace(plan, api, mode);
      navigate('/budget');
      showToast('Создана копия расчёта. Исходная история сохранена.', 'success');
    } catch (error) {
      handleApiError(error);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function openPlan(planId: string): Promise<void> {
    if (loadingRef.current || runningRef.current || savingRef.current) return;
    if (currentPlan?.id === planId) {
      navigate('/overview');
      return;
    }
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Открыть другой расчёт?',
        message:
          'Несохранённые изменения текущего черновика будут потеряны. Сохранённые расчёты останутся в списке.',
        confirmLabel: 'Открыть расчёт',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      const plan = await api.getPlan(planId);
      await applyWorkspace(plan, api, mode);
      navigate('/overview');
    } catch (error) {
      handleApiError(error);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function reloadCurrentPlan(): Promise<void> {
    if (!currentPlan || loadingRef.current) return;
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Загрузить актуальную версию?',
        message:
          'Несохранённые изменения будут потеряны. Будут загружены последняя версия плана и её история.',
        confirmLabel: 'Загрузить версию',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      const plan = await api.getPlan(currentPlan.id);
      await applyWorkspace(plan, api, mode);
      showToast('Загружена актуальная версия плана.', 'success');
    } catch (error) {
      handleApiError(error);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function reloadWorkspace(): Promise<void> {
    if (loadingRef.current || runningRef.current || savingRef.current) return;
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Обновить данные?',
        message:
          'Несохранённые изменения будут потеряны. Вы уверены, что хотите загрузить сохранённую версию?',
        confirmLabel: 'Обновить',
      });
      if (!confirmed) return;
    }
    loadingRef.current = true;
    setIsLoadingPlan(true);
    setGlobalError(null);
    try {
      await bootWorkspace(api, mode);
    } finally {
      loadingRef.current = false;
      setIsLoadingPlan(false);
    }
  }

  async function resetDemo(): Promise<void> {
    if (mode !== 'examples') {
      showToast('Сброс доступен только для локальных примеров.', 'warning');
      return;
    }
    const confirmed = await requestConfirm({
      title: 'Сбросить учебные данные?',
      message:
        'Будут удалены все локальные черновики, копии и история запусков. Это действие нельзя отменить.',
      confirmLabel: 'Сбросить',
      tone: 'danger',
    });
    if (!confirmed) return;
    await examplesApi.resetLocalData?.();
    removeStorage(lastPlanKey('examples'));
    clearWorkspaceState();
    navigate('/overview');
    showToast('Локальные учебные данные удалены.', 'info');
  }

  async function addFact(runId: string, input: FactInput): Promise<FactResponse> {
    const response = await api.addFact(runId, input);
    setLatestRun((previous) => (previous?.id === runId ? response.run : previous));
    setRecentRuns((previous) =>
      previous.map((entry) => (entry.id === runId ? response.run : entry)),
    );
    setRuns((previous) =>
      previous.map((entry) =>
        entry.id === runId ? { ...entry, factsCount: response.run.facts.length } : entry,
      ),
    );
    showToast('Факт сохранён: прогноз и отклонение зафиксированы.', 'success');
    return response;
  }

  async function setMode(next: ApiMode): Promise<void> {
    if (next === mode) {
      setModeDialogOpen(false);
      return;
    }
    if (runningRef.current || savingRef.current || loadingRef.current) {
      showToast('Дождитесь окончания текущей операции.', 'warning');
      return;
    }
    if (dirty) {
      const confirmed = await requestConfirm({
        title: 'Сменить режим?',
        message:
          'Несохранённые изменения текущего черновика будут потеряны. Сохранённые данные останутся в своём режиме.',
        confirmLabel: 'Сменить режим',
      });
      if (!confirmed) return;
    }
    writeStorage('nordgard.mode', next);
    setModeState(next);
    setModeDialogOpen(false);
    clearWorkspaceState();
    setReady(false);
    const client = next === 'examples' ? examplesApi : serverApi;
    await bootWorkspace(client, next);
    setReady(true);
    navigate('/overview');
  }

  async function updateServerUrl(url: string): Promise<void> {
    setServerBaseUrl(url);
    if (mode === 'server') {
      await reloadWorkspace();
    }
  }

  // Начальная загрузка описана выше; остальные действия ниже намеренно
  // пересоздаются на каждом рендере и читают актуальное состояние.

  const value: AppContextValue = {
    ready,
    mode,
    api,
    currentPlan,
    activeScenario,
    runs,
    recentRuns,
    latestRun,
    dirty,
    stale,
    isRunning,
    isSaving,
    isLoadingPlan,
    isBusy,
    runStage,
    fieldErrors,
    fieldErrorMap,
    globalError,
    toast,
    loadedCaseId,
    caseHint,
    confirmDialog,
    modeDialogOpen,
    setActiveScenario,
    updatePlan,
    saveDraft,
    calculate,
    loadCase,
    loadExample,
    createDraft,
    copyRun,
    openPlan,
    reloadCurrentPlan,
    reloadWorkspace,
    resetDemo,
    addFact,
    setMode,
    updateServerUrl,
    requestConfirm,
    resolveConfirm,
    openModeDialog,
    closeModeDialog,
    dismissError,
    clearCaseHint,
    showToast,
    setFieldErrors,
    clearFieldErrors,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp должен использоваться внутри AppProvider.');
  return context;
}

export function knownPlansSummary(plans: PlanSummary[]): PlanSummary[] {
  return [...plans].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
