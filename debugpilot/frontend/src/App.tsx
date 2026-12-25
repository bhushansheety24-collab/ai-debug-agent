import { useEffect, useState } from 'react'
import { api, LOGGED_OUT, type User } from './api.ts'
import { useAction, useMeta, useQuery, useRoute } from './hooks.ts'
import { JobPage } from './pages/job.tsx'
import { JobsPage } from './pages/jobs.tsx'
import { LoginPage } from './pages/login.tsx'
import { NewJobPage } from './pages/new-job.tsx'
import { RepositoriesPage } from './pages/repositories.tsx'
import { Band, Body, Button, ErrorNotice, LinkButton, Loading } from './ui.tsx'

function App() {
  const session = useQuery('session', api.session)
  // Undefined until someone logs in or out here.
  const [changed, setChanged] = useState<User | null>()
  const user = changed === undefined ? session.data?.user : changed

  const { reload } = session
  useEffect(() => {
    const onLoggedOut = () => {
      setChanged(null)
      reload()
    }
    window.addEventListener(LOGGED_OUT, onLoggedOut)
    return () => window.removeEventListener(LOGGED_OUT, onLoggedOut)
  }, [reload])

  if (user) return <Shell user={user} />
  if (session.data) {
    return (
      <LoginPage
        canRegister={session.data.canRegister}
        onLoggedIn={setChanged}
      />
    )
  }
  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-24">
      {session.error ? (
        <>
          <ErrorNotice error={session.error} />
          <Button onClick={reload}>Try again</Button>
        </>
      ) : (
        <Loading />
      )}
    </main>
  )
}

const LINKS = [
  { href: '#/', label: 'Jobs', section: undefined },
  { href: '#/repositories', label: 'Repositories', section: 'repositories' },
]

function Shell({ user }: { user: User }) {
  const { path, query } = useRoute()
  const [section, id] = path
  const logout = useAction()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [section, id])

  let page = <NotFound />
  if (!section) page = <JobsPage />
  if (section === 'new') {
    const from = query.get('from')
    page = <NewJobPage key={from} from={from} />
  }
  if (section === 'repositories') page = <RepositoriesPage />
  if (section === 'jobs' && id) page = <JobPage key={id} id={id} />

  return (
    <div className="min-h-screen">
      <header className="bg-band text-band-ink">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:gap-x-6 sm:px-6">
          <a href="#/" className="font-wide flex items-center gap-2.5">
            <img src="/favicon.svg" alt="" className="size-7" />
            <span className="sr-only sm:not-sr-only">DebugPilot</span>
          </a>
          <nav className="flex gap-1 text-sm">
            {LINKS.map(({ href, label, section: target }) => {
              const isCurrent = target === section
              return (
                <a
                  key={href}
                  href={href}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`rounded-md px-2 py-2 sm:px-3 ${isCurrent ? 'bg-band-raised font-medium' : 'text-band-muted hover:text-band-ink'}`}
                >
                  {label}
                </a>
              )
            })}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="hidden text-band-muted sm:inline">
              {user.name}
            </span>
            <Button
              variant="band"
              busy={logout.busy}
              onClick={() =>
                logout.run(async () => {
                  await api.logout()
                  window.dispatchEvent(new Event(LOGGED_OUT))
                })
              }
            >
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main>
        <ErrorNotice error={logout.error} />
        {page}
      </main>
    </div>
  )
}

function NotFound() {
  useMeta('Page not found', 'This page does not exist.')
  return (
    <>
      <Band>
        <p className="font-mono text-band-accent">Error 404</p>
        <h1 className="font-wide mt-2 text-3xl sm:text-4xl">
          This page does not exist.
        </h1>
      </Band>
      <Body>
        <LinkButton href="#/">Go to your jobs</LinkButton>
      </Body>
    </>
  )
}

export default App
