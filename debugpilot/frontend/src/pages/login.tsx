import { useEffect, useState } from 'react'
import { api, type User } from '../api.ts'
import { FlightPath, type StopState } from '../flight-path.tsx'
import { useAction, useMeta } from '../hooks.ts'
import { Button, ErrorNotice, Field, INPUT } from '../ui.tsx'

export function LoginPage({
  canRegister,
  onLoggedIn,
}: {
  canRegister: boolean
  onLoggedIn: (user: User) => void
}) {
  // Whoever can create an account usually has none yet.
  const [isNew, setIsNew] = useState(canRegister)
  const { run, busy, error } = useAction()
  const title = isNew ? 'Create account' : 'Log in'
  useMeta(
    title,
    isNew
      ? 'Create an account to find, fix and test errors with DebugPilot.'
      : 'Log in to DebugPilot to see your jobs and decide on fixes.',
  )

  const submit = (data: FormData) => {
    const text = (name: string) => String(data.get(name))
    const input = { email: text('email'), password: text('password') }
    void run(async () =>
      onLoggedIn(
        await (isNew
          ? api.register({ ...input, name: text('name') })
          : api.login(input)),
      ),
    )
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.25fr_1fr]">
      <div className="flex flex-col justify-between gap-8 bg-band px-6 py-8 text-band-ink sm:px-12 lg:py-12">
        <div className="font-wide flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-8" />
          DebugPilot
        </div>
        <div>
          <p className="font-wide max-w-xl text-4xl leading-[1.05] text-balance sm:text-6xl">
            Paste the error. Approve the fix.
          </p>
          <p className="mt-5 max-w-md text-band-muted sm:text-lg">
            Agents find the cause, write the change and test it. The last stop
            is always you.
          </p>
        </div>
        <div className="hidden sm:block">
          <DemoFlight />
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-md flex-col justify-center px-6 py-10">
        <h1 className="font-wide text-2xl">{title}</h1>
        <form
          className="mt-6 space-y-5"
          onSubmit={(event) => {
            event.preventDefault()
            submit(new FormData(event.currentTarget))
          }}
        >
          {isNew && (
            <Field label="Name">
              <input
                name="name"
                required
                maxLength={100}
                autoComplete="name"
                className={INPUT}
              />
            </Field>
          )}
          <Field label="E-mail address">
            <input
              name="email"
              type="email"
              required
              autoComplete="username"
              className={INPUT}
            />
          </Field>
          <Field
            label="Password"
            hint={isNew ? 'At least 10 characters.' : undefined}
          >
            <input
              name="password"
              type="password"
              required
              minLength={isNew ? 10 : undefined}
              maxLength={200}
              autoComplete={isNew ? 'new-password' : 'current-password'}
              className={INPUT}
            />
          </Field>
          <ErrorNotice error={error} />
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            className="w-full"
          >
            {title}
          </Button>
        </form>
        {canRegister && (
          <button
            type="button"
            className="mt-6 self-start py-2 text-sm text-accent underline"
            onClick={() => setIsNew(!isNew)}
          >
            {isNew ? 'I already have an account' : 'Create an account'}
          </button>
        )}
      </div>
    </main>
  )
}

/** Stops passed at each moment. The two analyses run together. */
const PASSED = [0, 1, 3, 4, 5, 6, 6, 6]

/** Shows the route of a job again and again. */
function DemoFlight() {
  const [step, setStep] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 7 : 0,
  )
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(
      () => setStep((value) => (value + 1) % PASSED.length),
      1_300,
    )
    return () => window.clearInterval(timer)
  }, [])
  const passed = PASSED[step]!
  const states = Array.from({ length: 7 }, (_, index): StopState => {
    if (index < passed) return 'done'
    if (index === 6) return passed === 6 ? 'you' : 'idle'
    return index === passed || (passed === 1 && index === 2) ? 'busy' : 'idle'
  })
  return <FlightPath states={states} />
}
