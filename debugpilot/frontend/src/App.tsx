function App() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-6 py-4">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="text-lg font-semibold tracking-tight">
            DebugPilot
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16">
        <h1 className="max-w-2xl text-4xl font-bold tracking-tight text-balance sm:text-5xl">
          Welcome to DebugPilot
        </h1>
        <p className="mt-4 text-xl font-medium text-teal-700">
          Autonomous AI Debugging Agent
        </p>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-slate-600">
          DebugPilot is being built to take an error message and a code
          repository, investigate the root cause, and help your team get to a
          fix faster.
        </p>
        <p className="mt-8 max-w-2xl border-l-4 border-teal-700 pl-4 text-slate-600">
          The project is in its foundation phase. Debugging features are not
          available yet.
        </p>
      </main>
    </div>
  )
}

export default App
