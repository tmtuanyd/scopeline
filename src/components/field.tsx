"use client";

import { useId, type ComponentProps, type ReactNode } from "react";

const CONTROL =
  "w-full rounded-md bg-surface px-2.5 text-base text-ink ring-1 ring-inset ring-line placeholder:text-ink-3 hover:ring-line-strong focus:outline-2 focus:-outline-offset-1 focus:outline-logged aria-invalid:ring-over disabled:opacity-60";

type Common = { label: string; hint?: ReactNode; error?: string | undefined; hideLabel?: boolean };

function Field({ id, label, hint, error, hideLabel = false, children }: Common & { id: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-medium text-ink-2"}>
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-note`} className="text-sm text-over-text">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-note`} className="text-sm text-ink-3">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

function useControl({ hint, error }: Pick<Common, "hint" | "error">) {
  const id = useId();
  return { id, "aria-invalid": error ? true : undefined, "aria-describedby": hint || error ? `${id}-note` : undefined } as const;
}

export function TextField({ label, hint, error, hideLabel, className = "", ...props }: Common & ComponentProps<"input">) {
  const control = useControl({ hint, error });
  return (
    <Field id={control.id} label={label} hint={hint} error={error} hideLabel={hideLabel ?? false}>
      <input {...control} className={`${CONTROL} h-9 ${className}`} {...props} />
    </Field>
  );
}

export function TextArea({ label, hint, error, hideLabel, className = "", rows = 3, ...props }: Common & ComponentProps<"textarea">) {
  const control = useControl({ hint, error });
  return (
    <Field id={control.id} label={label} hint={hint} error={error} hideLabel={hideLabel ?? false}>
      <textarea {...control} rows={rows} className={`${CONTROL} py-2 leading-relaxed ${className}`} {...props} />
    </Field>
  );
}

export function SelectField({ label, hint, error, hideLabel, className = "", children, ...props }: Common & ComponentProps<"select">) {
  const control = useControl({ hint, error });
  return (
    <Field id={control.id} label={label} hint={hint} error={error} hideLabel={hideLabel ?? false}>
      <select {...control} className={`${CONTROL} h-9 ${className}`} {...props}>
        {children}
      </select>
    </Field>
  );
}

export function FormError({ message }: { message: string | null }) {
  return (
    <p role="alert" className={message ? "rounded-md bg-over-soft px-3 py-2 text-sm text-over-text" : "sr-only"}>
      {message}
    </p>
  );
}
