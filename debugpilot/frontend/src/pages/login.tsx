import { useState } from 'react'
import { api, type User } from '../api.ts'
import { useAction, useTitle } from '../hooks.ts'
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
  useTitle(title)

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
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-12">
      <div className="flex items-center gap-2.5 font-semibold">
        <img src="/favicon.svg" alt="" className="size-8" />
        DebugPilot
      </div>
      <h1 className="mt-8 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-muted">
        Paste an error, get a tested fix, and decide yourself whether it ships.
      </p>
      <form
        className="mt-8 space-y-5"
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
        <Button type="submit" variant="primary" busy={busy} className="w-full">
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
    </main>
  )
}
