import type { ComponentProps, ReactNode } from 'react'
import type { Location, Severity } from './api.ts'
import type { Tone } from './job-state.ts'

const BUTTONS = {
  primary:
    'bg-signal text-on-signal hover:bg-signal-hover border-transparent font-semibold',
  secondary: 'bg-surface text-ink border-line hover:bg-sunken font-medium',
  band: 'bg-transparent text-band-ink border-band-raised hover:bg-band-raised font-medium',
  danger: 'bg-surface text-bad border-line hover:bg-bad-soft font-medium',
}

export function Button({
  variant = 'secondary',
  busy = false,
  className = '',
  disabled,
  children,
  ...props
}: ComponentProps<'button'> & {
  variant?: keyof typeof BUTTONS
  busy?: boolean
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-md border px-4 py-2 text-sm transition-colors disabled:opacity-60 ${BUTTONS[variant]} ${className}`}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

export function LinkButton(props: ComponentProps<'a'>) {
  return (
    <a
      {...props}
      className="inline-flex min-h-10 items-center justify-center rounded-md bg-signal px-5 py-2 text-sm font-semibold text-on-signal transition-colors hover:bg-signal-hover"
    />
  )
}

/** The dark top of a page. */
export function Band({ children }: { children: ReactNode }) {
  return (
    <div className="bg-band text-band-ink">
      <div className="mx-auto max-w-6xl px-4 pt-6 pb-8 sm:px-6 sm:pt-10">
        {children}
      </div>
    </div>
  )
}

/** The way back up. `current` is the page itself. */
export function Breadcrumbs({ current }: { current: string }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-4 text-sm">
      <ol className="flex gap-2 text-band-muted">
        <li>
          <a href="#/" className="underline hover:text-band-ink">
            Jobs
          </a>
        </li>
        <li aria-hidden="true">/</li>
        <li aria-current="page" className="truncate">
          {current}
        </li>
      </ol>
    </nav>
  )
}

export function Body({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</div>
}

export function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="inline-block size-3.5 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin"
    />
  )
}

const TONES: Record<Tone, string> = {
  neutral: 'bg-sunken text-muted',
  busy: 'bg-sunken text-accent',
  good: 'bg-good-soft text-good',
  warn: 'bg-warn-soft text-warn',
  bad: 'bg-bad-soft text-bad',
  you: 'bg-signal text-on-signal',
}

export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {tone === 'busy' && <Spinner />}
      {children}
    </span>
  )
}

const SEVERITY: Record<Severity, { label: string; tone: Tone }> = {
  LOW: { label: 'Low', tone: 'neutral' },
  MEDIUM: { label: 'Medium', tone: 'warn' },
  HIGH: { label: 'High', tone: 'bad' },
  CRITICAL: { label: 'Critical', tone: 'bad' },
}

export function SeverityBadge({
  value,
  noun,
}: {
  value: Severity
  noun: string
}) {
  const { label, tone } = SEVERITY[value]
  return (
    <Badge tone={tone}>
      {label} {noun}
    </Badge>
  )
}

export function Notice({
  tone,
  children,
}: {
  tone: 'good' | 'warn' | 'bad' | 'neutral'
  children: ReactNode
}) {
  return (
    <div
      role={tone === 'bad' ? 'alert' : undefined}
      className={`rounded-md px-4 py-3 text-sm wrap-anywhere ${TONES[tone]}`}
    >
      {children}
    </div>
  )
}

export function ErrorNotice({ error }: { error: Error | undefined }) {
  return error ? <Notice tone="bad">{error.message}</Notice> : null
}

// oxlint-disable-next-line react/only-export-components
export const INPUT =
  'w-full rounded-md border border-line bg-surface px-3 py-2 text-base text-ink placeholder:text-muted sm:text-sm'

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {hint && <span className="mt-1.5 block text-sm text-muted">{hint}</span>}
    </label>
  )
}

export function Place({ location }: { location: Location | null }) {
  return location ? (
    <code className="font-mono text-xs text-muted wrap-anywhere">
      {location.filePath}
      {location.lineNumber && `:${location.lineNumber}`}
    </code>
  ) : null
}

export function Loading() {
  return (
    <p role="status" className="flex items-center gap-2 py-8 text-muted">
      <Spinner /> Loading
    </p>
  )
}
