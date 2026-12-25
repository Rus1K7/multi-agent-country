import { useId, type ReactNode } from 'react';

interface BaseFieldProps {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  unit?: string;
  hint?: ReactNode;
  error?: string;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  className?: string;
  id?: string;
  name?: string;
}

function FieldMessage({
  id,
  hint,
  error,
}: {
  id: string;
  hint?: ReactNode;
  error?: string;
}) {
  return (
    <>
      {error ? (
        <p className="field-error" id={id} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint" id={id}>
          {hint}
        </p>
      ) : null}
    </>
  );
}

function FieldLabel({
  htmlFor,
  label,
  required,
}: {
  htmlFor: string;
  label: string;
  required?: boolean;
}) {
  return (
    <label htmlFor={htmlFor} className="field-label">
      {label}
      {required ? <span className="required" aria-hidden="true"> *</span> : null}
    </label>
  );
}

export function NumberField({
  label,
  value,
  onValueChange,
  unit,
  hint,
  error,
  disabled,
  required,
  placeholder,
  className = '',
  id: providedId,
  name,
  inputMode = 'decimal',
}: BaseFieldProps & { inputMode?: 'decimal' | 'numeric' }) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const messageId = `${id}-message`;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`.trim()}>
      <FieldLabel htmlFor={id} label={label} required={required} />
      <div className="input-wrap">
        <input
          id={id}
          name={name ?? id}
          type="text"
          className="input"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          inputMode={inputMode}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={hint || error ? messageId : undefined}
          autoComplete="off"
        />
        {unit ? <span className="input-unit">{unit}</span> : null}
      </div>
      <FieldMessage id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function TextField({
  label,
  value,
  onValueChange,
  unit,
  hint,
  error,
  disabled,
  required,
  placeholder,
  className = '',
  id: providedId,
  name,
}: BaseFieldProps) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const messageId = `${id}-message`;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`.trim()}>
      <FieldLabel htmlFor={id} label={label} required={required} />
      <div className="input-wrap">
        <input
          id={id}
          name={name ?? id}
          type="text"
          className="input"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={hint || error ? messageId : undefined}
          autoComplete="off"
        />
        {unit ? <span className="input-unit">{unit}</span> : null}
      </div>
      <FieldMessage id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function DateField({
  label,
  value,
  onValueChange,
  hint,
  error,
  disabled,
  required,
  className = '',
  id: providedId,
  name,
}: BaseFieldProps) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const messageId = `${id}-message`;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`.trim()}>
      <FieldLabel htmlFor={id} label={label} required={required} />
      <div className="input-wrap">
        <input
          id={id}
          name={name ?? id}
          type="date"
          className="input input--date"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={hint || error ? messageId : undefined}
        />
      </div>
      <FieldMessage id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function SelectField({
  label,
  value,
  onValueChange,
  options,
  hint,
  error,
  disabled,
  required,
  className = '',
  id: providedId,
  name,
}: BaseFieldProps & {
  options: Array<{ value: string; label: string; disabled?: boolean }>;
}) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const messageId = `${id}-message`;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`.trim()}>
      <FieldLabel htmlFor={id} label={label} required={required} />
      <div className="input-wrap">
        <select
          id={id}
          name={name ?? id}
          className="input input--select"
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={hint || error ? messageId : undefined}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <FieldMessage id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function TextAreaField({
  label,
  value,
  onValueChange,
  hint,
  error,
  disabled,
  required,
  placeholder,
  className = '',
  id: providedId,
  name,
  rows = 3,
}: BaseFieldProps & { rows?: number }) {
  const generatedId = useId();
  const id = providedId ?? generatedId;
  const messageId = `${id}-message`;
  return (
    <div className={`field ${error ? 'field--error' : ''} ${className}`.trim()}>
      <FieldLabel htmlFor={id} label={label} required={required} />
      <div className="input-wrap input-wrap--textarea">
        <textarea
          id={id}
          name={name ?? id}
          className="input input--textarea"
          value={value}
          rows={rows}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={hint || error ? messageId : undefined}
        />
      </div>
      <FieldMessage id={messageId} hint={hint} error={error} />
    </div>
  );
}

export function CheckboxField({
  label,
  description,
  checked,
  onChange,
  disabled,
  className = '',
}: {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  return (
    <label className={`checkbox-field ${className}`.trim()} htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
      />
      <span className="checkbox-box" aria-hidden="true" />
      <span className="checkbox-text">
        <span className="checkbox-label">{label}</span>
        {description ? <span className="checkbox-description">{description}</span> : null}
      </span>
    </label>
  );
}
