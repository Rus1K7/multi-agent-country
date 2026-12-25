import { CASES, CASE_GROUPS } from '../data/cases';
import { useApp } from '../state/AppContext';

export function ExamplesSelect() {
  const { mode, loadedCaseId, loadCase, isLoadingPlan, isRunning, isSaving } = useApp();
  if (mode !== 'examples') return null;
  const disabled = isLoadingPlan || isRunning || isSaving;
  return (
    <label className="examples-select">
      <span className="visually-hidden">Учебный пример</span>
      <select
        value={loadedCaseId ?? ''}
        onChange={(event) => {
          const value = event.target.value;
          if (value) void loadCase(value);
        }}
        disabled={disabled}
        aria-label="Учебный пример"
      >
        <option value="">Учебные примеры ТЗ…</option>
        {CASE_GROUPS.map((group) => (
          <optgroup key={group} label={group}>
            {CASES.filter((entry) => entry.group === group).map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
