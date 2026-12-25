import { useState } from 'react'
import { api } from '../api.ts'
import { useAction, useQuery, useMeta } from '../hooks.ts'
import {
  Band,
  Body,
  Breadcrumbs,
  Button,
  ErrorNotice,
  Field,
  INPUT,
  Loading,
} from '../ui.tsx'

interface Values {
  repositoryUrl: string
  errorMessage: string
  commitSha: string
}

/** `from` is the ID of a job to submit again. */
export function NewJobPage({ from }: { from: string | null }) {
  useMeta(
    'Debug an error',
    'Submit an error and its repository to get a cause, a fix and a test result.',
  )
  const initial = useQuery<Values>(`new ${from}`, async () => {
    if (!from) return { repositoryUrl: '', errorMessage: '', commitSha: '' }
    const job = await api.job(from)
    const { repositoryUrl } = await api.repository(job.repositoryId)
    return {
      repositoryUrl,
      errorMessage: job.errorMessage,
      commitSha: job.commitSha ?? '',
    }
  })
  return (
    <>
      <Band>
        <Breadcrumbs current="Debug an error" />
        <h1 className="font-wide text-3xl sm:text-4xl">What broke?</h1>
        <p className="mt-2 text-band-muted">
          Paste the error. You get a cause, a fix and a test result to decide
          on.
        </p>
      </Band>
      <Body>
        <div className="max-w-3xl">
          <ErrorNotice error={initial.error} />
          {initial.data ? (
            <JobForm initial={initial.data} />
          ) : (
            !initial.error && <Loading />
          )}
        </div>
      </Body>
    </>
  )
}

function JobForm({ initial }: { initial: Values }) {
  const { run, busy, error } = useAction()
  const repositories = useQuery('repositories', api.repositories)
  const [values, setValues] = useState(initial)
  const [autoRun, setAutoRun] = useState(true)
  const bind = (name: keyof Values) => ({
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues({ ...values, [name]: event.target.value }),
  })

  const submit = () =>
    run(async () => {
      const url = values.repositoryUrl.trim()
      const known = repositories.data?.find(
        (repository) =>
          repository.repositoryUrl.toLowerCase() === url.toLowerCase(),
      )
      const { id: repositoryId } = known ?? (await api.addRepository(url))
      const commitSha =
        values.commitSha.trim() || (await api.latestCommit(repositoryId)).sha
      const { id } = await api.createJob({
        repositoryId,
        commitSha,
        errorMessage: values.errorMessage,
        autoRun,
      })
      window.location.hash = `#/jobs/${id}`
    })

  return (
    <form
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Field label="Public GitHub repository">
        <input
          type="url"
          required
          list="repositories"
          placeholder="https://github.com/owner/repository"
          className={INPUT}
          {...bind('repositoryUrl')}
        />
        <datalist id="repositories">
          {repositories.data?.map(({ id, repositoryUrl }) => (
            <option key={id} value={repositoryUrl} />
          ))}
        </datalist>
      </Field>
      <Field
        label="Error message"
        hint="Include the stack trace. It points to the right files. Known kinds of secrets are masked before the AI sees it, but remove any you notice."
      >
        <textarea
          required
          rows={10}
          spellCheck={false}
          placeholder={
            "TypeError: Cannot read properties of undefined (reading 'name')\n    at greet (/app/src/user.js:2:15)"
          }
          className={`${INPUT} font-mono`}
          {...bind('errorMessage')}
        />
      </Field>
      <Field
        label="Commit"
        hint="The commit that produced the error. Leave it empty for the latest one of the default branch."
      >
        <input
          pattern="\s*[0-9a-fA-F]{4,40}\s*"
          title="4 to 40 characters of a commit SHA"
          spellCheck={false}
          className={`${INPUT} font-mono`}
          {...bind('commitSha')}
        />
      </Field>
      <label className="flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={autoRun}
          onChange={(event) => setAutoRun(event.target.checked)}
          className="mt-0.5 size-4 accent-accent"
        />
        <span>
          Run all steps by itself
          <span className="block text-muted">
            It stops when the fix is tested. Nothing is approved or sent to
            GitHub without you.
          </span>
        </span>
      </label>
      <ErrorNotice error={error} />
      <Button type="submit" variant="primary" busy={busy}>
        Start debugging
      </Button>
    </form>
  )
}
