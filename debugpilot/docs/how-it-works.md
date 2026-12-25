# How it works

[Back to the README](../../README.md)

What happens in each step, and how untrusted code and secrets are handled.

## How jobs are processed

1. The API stores the job as `PENDING`, adds its ID to the `debug-jobs` queue
   and marks it `QUEUED`.
2. A worker marks it `ANALYZING`, checks out the commit and scans the files.
3. It marks the job `COMPLETED`: the code is ready for the agents. With `autoRun`, they
   start now; see [Run all steps](api.md#run-all-steps).

Temporary problems, such as a network error or timeout, return the job to
`QUEUED`; it is tried again after 1 and 2 seconds and is `FAILED` after three
attempts. Problems that retrying cannot fix, such as a missing commit or a
repository that is too large, make it `FAILED` at once.

If Redis is unavailable, the API keeps running and accepts jobs as `PENDING`.
They are enqueued automatically when Redis reconnects or the API restarts. If a
worker crashes, another one resumes its job, usually within a minute.

## How repository checkout works

Checkout runs only in the worker, never in an HTTP request.

1. An abbreviated SHA is expanded through the GitHub API. The result must start
   with what was requested, so a branch with a SHA-like name cannot take its
   place.
2. An empty directory named after the job is created below `WORKSPACE_ROOT`.
3. Only that commit is downloaded, without history, submodules or Git LFS files.
4. The size and number of its files are checked before any is written.
5. The commit is checked out and `HEAD` is compared with the requested SHA. A
   mismatch or missing commit fails the job; no other commit is ever used.
6. The files are scanned.

Repositories are treated as untrusted. Git runs without a shell, hooks, filters,
user configuration or access to DebugPilot's secrets, and only over HTTPS.
Symlinks are written as plain text files. Nothing from a repository is executed
here.
The scanner opens only dependency manifests; files that may hold secrets, such as
`.env` or private keys, are counted but neither opened nor listed. They do exist
in the workspace, so code that reads files must check `isSensitiveFile`
(`src/checkout/scan-rules.ts`) first.

### Workspaces

A failed checkout is removed at once. Workspaces of finished jobs are removed
after `WORKSPACE_TTL_HOURS`, and those of deleted jobs at the next cleanup, which
runs when a worker starts and then hourly. Unfinished jobs keep theirs.

Do not point installations with different databases at the same `WORKSPACE_ROOT`:
each would remove the other's workspaces. Keep it outside this project, so that
its tools do not pick up the checked-out files.

## How the Error Analyzer works

The agent is in `src/ai/agents/error-analyzer`, a LangGraph graph: `START ->
parseError -> analyzeError -> validateAssessment -> END`.

1. **Parse.** Secrets in the error are masked, then its stack frames are read by
   code, without AI. JavaScript, Python, Java, C#, Go, Ruby, PHP, Rust and
   compiler messages are supported. Frames of libraries are
   marked, in Java and C# only for well-known packages.
2. **Analyze.** The model gets the error, its frames and the languages and
   frameworks found by the scanner. It gets no source code.
3. **Validate.** The answer must match the schema. The model names the origin by
   the number of a frame, so it cannot make up a location.

What the agents have in common, such as their queues, retries and storage, is in
`src/ai/agents/shared`.

## How the Code Analyzer works

The agent is in `src/ai/agents/code-analyzer`, a LangGraph graph: `START ->
selectFiles -> analyzeCode -> validateFindings -> END`.

1. **Select files.** File names, line numbers, function names and messages are
   taken from the error and looked up in the job's workspace. Source directories
   found by the scanner go before tests, and files imported by the best matches
   are added. A vague error falls back to entry points such as `main` or `index`.
2. **Analyze.** Up to 8 files are sent to the model with their imports, functions
   and numbered lines, 50,000 characters in all. Of files over 200 lines, only the
   start and the surroundings of relevant lines are sent.
3. **Validate.** The answer must match the schema. Findings about files the model
   was not shown are dropped, as are line numbers it did not see.

A failed attempt is repeated once after 10 seconds, except for a missing API key
or workspace.

It reads only source files inside the job's workspace, never changes or runs
them, and skips `node_modules`, `.git`, `dist`, `build`, `coverage`, `.next`,
`vendor`, generated files, files over `MAX_SCAN_FILE_KB`, symlinks, and files that
may hold secrets, such as `.env`. Passwords, tokens and keys written into the code
or error are masked before they are sent. That works by pattern and cannot catch
everything, so do not analyse repositories whose code must stay confidential.

## How the Root Cause agent works

The agent is in `src/ai/agents/root-cause`, a LangGraph graph: `START ->
collectEvidence -> diagnose -> validateDiagnosis -> END`.

1. **Collect evidence.** The files that the Code Analyzer used are read again from
   the workspace, those with findings first, with the same limits and protection
   of secrets.
2. **Diagnose.** The model gets the error, both analyses and this code. It is told
   to check the analyses against the code and to look for the origin of a wrong
   value instead of the place where it caused the error.
3. **Validate.** The answer must match the schema. Locations in files the model
   was not shown and findings that do not exist are dropped.

## How the Fix agent works

The agent is in `src/ai/agents/fix`, a LangGraph graph: `START -> readCode ->
proposeFix -> validateFix -> END`. It only stores a proposal. No file in the
workspace or on GitHub is changed.

1. **Read code.** The files of the diagnosis and those that the Code Analyzer used
   are read from the workspace, with the same limits and protection of secrets.
2. **Propose.** The model names the exact lines to replace and their replacement.
   It cannot create, rename or delete files.
3. **Validate.** Code, not the model, builds the diff. The whole answer is refused
   if one edit is of a file the model was not shown, replaces lines that do not
   exist, overlaps another, changes a line with a masked secret or adds invisible
   characters.

## How the Test agent works

The agent is in `src/ai/agents/test-run`, the sandbox in `src/sandbox`. This is the
only place where code of a repository runs, and it runs only inside a container.

1. **Plan.** The project of the changed files is looked up. Node.js projects need a
   `test` script in `package.json` and are installed with npm, from
   `package-lock.json` if there is one. Python projects are tested with pytest, which
   also runs unittest tests, and installed from `requirements*.txt`.
2. **Install.** A container gets a copy of the project, without files that may hold
   secrets, such as `.env`. It has network access for now, so only the package
   manager runs: npm without install scripts, and pip with ready-made packages from
   PyPI only. Requirements that are paths, URLs or options are refused.
3. **Test.** The network is removed for good. The tests run, the fix is written into
   the container, and the tests run again.

The container shares no files or settings with the worker's machine. The code runs
as an ordinary user without any special rights, on a read-only system, with limits
on memory, processors, processes, disk space and time. The container is deleted
afterwards.

What this means in practice:

- Tests that need the internet, a database or the files left out will fail.
- Packages that must be compiled or need an install script may not work.
- Containers share the kernel of the machine. For hostile repositories, run the
  worker on a machine of its own.
- The user of the worker must be allowed to use Docker, which amounts to
  administrator rights on that machine. The API does not need it.
- The first run downloads the image. Behind a proxy with its own certificate, set
  `SANDBOX_NODE_IMAGE` and `SANDBOX_PYTHON_IMAGE` to images that contain it.
