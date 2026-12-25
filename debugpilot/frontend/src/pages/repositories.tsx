import { useState } from 'react'
import { api, type Repository } from '../api.ts'
import { useAction, useQuery, useMeta } from '../hooks.ts'
import {
  Band,
  Body,
  Button,
  ErrorNotice,
  Field,
  INPUT,
  Loading,
  Notice,
} from '../ui.tsx'

export function RepositoriesPage() {
  useMeta('Repositories', 'The GitHub repositories DebugPilot can look into.')
  const { data, error, reload } = useQuery('repositories', api.repositories)
  const add = useAction()
  const [url, setUrl] = useState('')
  const [success, setSuccess] = useState('')

  return (
    <>
      <Band>
        <h1 className="font-wide text-3xl sm:text-4xl">Repositories</h1>
      </Band>
      <Body>
        <form
          className="max-w-2xl space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            setSuccess('')
            void add.run(async () => {
              const { owner, name } = await api.addRepository(url.trim())
              setSuccess(`${owner ? `${owner}/` : ''}${name} was added.`)
              setUrl('')
              reload()
            })
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-60 flex-1">
              <Field label="Public GitHub repository">
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://github.com/owner/repository"
                  className={INPUT}
                />
              </Field>
            </div>
            <Button type="submit" variant="primary" busy={add.busy}>
              Add repository
            </Button>
          </div>
          <ErrorNotice error={add.error} />
          <div role="status">
            {success && <Notice tone="good">{success}</Notice>}
          </div>
        </form>
        <div className="mt-8">
          <ErrorNotice error={error} />
          {!data && !error && <Loading />}
          {data?.length === 0 && (
            <p className="text-muted">No repositories yet.</p>
          )}
          {!!data?.length && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {data.map((repository) => (
                <Row
                  key={repository.id}
                  repository={repository}
                  onDeleted={(label) => {
                    setSuccess(`${label} was deleted.`)
                    reload()
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      </Body>
    </>
  )
}

function Row({
  repository: { id, owner, name, repositoryUrl, defaultBranch },
  onDeleted,
}: {
  repository: Repository
  onDeleted: (label: string) => void
}) {
  const { run, busy, error } = useAction()
  const label = owner ? `${owner}/${name}` : name
  const remove = () => {
    if (
      !window.confirm(
        `Delete ${label} from DebugPilot, with all its jobs and reviews? The repository on GitHub is not affected.`,
      )
    ) {
      return
    }
    void run(async () => {
      await api.deleteRepository(id)
      onDeleted(label)
    })
  }
  return (
    <li className="space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <a
            href={repositoryUrl}
            target="_blank"
            rel="noreferrer"
            className="font-medium wrap-anywhere hover:underline"
          >
            {label}
          </a>
          {defaultBranch && (
            <p className="text-sm text-muted">Default branch {defaultBranch}</p>
          )}
        </div>
        <Button
          variant="danger"
          busy={busy}
          onClick={remove}
          aria-label={`Delete ${label}`}
        >
          Delete
        </Button>
      </div>
      <ErrorNotice error={error} />
    </li>
  )
}
