import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

const subscribeToHash = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** The route is the part after `#`, so any static web server can host the page. */
export function useRoute(): { path: string[]; query: URLSearchParams } {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash)
  const [path = '', query = ''] = hash.replace(/^#/, '').split('?')
  return {
    path: path.split('/').filter(Boolean),
    query: new URLSearchParams(query),
  }
}

export function useMeta(title: string, description: string): void {
  useEffect(() => {
    document.title = `${title} · DebugPilot`
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', description)
  }, [title, description])
}

/**
 * Loads data when `key` changes, and again every `interval` milliseconds unless it
 * is null. Keeps the last data if a later request fails.
 */
export function useQuery<T>(
  key: string,
  load: () => Promise<T>,
  interval: (data: T | undefined) => number | null = () => null,
): { data: T | undefined; error: Error | undefined; reload: () => void } {
  const [state, setState] = useState<{ key: string; data?: T; error?: Error }>({
    key,
  })
  const [version, setVersion] = useState(0)
  const latest = useRef({ load, interval })
  useEffect(() => {
    latest.current = { load, interval }
  })

  useEffect(() => {
    let active = true
    let timer: number | undefined
    let data: T | undefined
    const run = async () => {
      let error: Error | undefined
      try {
        data = await latest.current.load()
      } catch (caught) {
        error = caught as Error
      }
      if (!active) return
      setState((previous) => ({
        key,
        data: data ?? (previous.key === key ? previous.data : undefined),
        error,
      }))
      const delay = latest.current.interval(data)
      if (delay !== null) timer = window.setTimeout(run, delay)
    }
    void run()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [key, version])

  const reload = useCallback(() => setVersion((value) => value + 1), [])
  const isCurrent = state.key === key
  return {
    data: isCurrent ? state.data : undefined,
    error: isCurrent ? state.error : undefined,
    reload,
  }
}

/** Runs something on request, one at a time, and keeps its error. */
export function useAction(): {
  run: (action: () => Promise<unknown>) => Promise<void>
  busy: boolean
  error: Error | undefined
} {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Error>()
  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (caught) {
      setError(caught as Error)
    } finally {
      setBusy(false)
    }
  }, [])
  return { run, busy, error }
}
