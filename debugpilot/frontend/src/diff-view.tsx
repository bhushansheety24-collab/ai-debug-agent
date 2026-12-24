interface Line {
  kind: 'add' | 'remove' | 'context' | 'hunk'
  text: string
  before?: number
  after?: number
}

/** Splits a unified diff into files with numbered lines. */
function parse(diff: string): { path: string; lines: Line[] }[] {
  const files: { path: string; lines: Line[] }[] = []
  let before = 0
  let after = 0
  let left = { before: 0, after: 0 }
  for (const row of diff.replace(/\n$/, '').split('\n')) {
    // Changed lines may look like headers, so the size of the hunk decides.
    const inHunk = left.before > 0 || left.after > 0
    const lines = files.at(-1)?.lines
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row)
    if (inHunk && lines) {
      const text = row.slice(1)
      if (row.startsWith('+')) {
        lines.push({ kind: 'add', text, after: after++ })
        left.after--
      } else if (row.startsWith('-')) {
        lines.push({ kind: 'remove', text, before: before++ })
        left.before--
      } else if (!row.startsWith('\\')) {
        lines.push({
          kind: 'context',
          text,
          before: before++,
          after: after++,
        })
        left.before--
        left.after--
      }
    } else if (row.startsWith('--- ')) {
      files.push({ path: row.slice(4).replace(/^a\//, ''), lines: [] })
    } else if (hunk && lines) {
      before = Number(hunk[1])
      after = Number(hunk[3])
      left = { before: Number(hunk[2] ?? 1), after: Number(hunk[4] ?? 1) }
      if (lines.length > 0) lines.push({ kind: 'hunk', text: '⋯' })
    }
  }
  return files
}

const ROW = {
  add: 'bg-good-soft',
  remove: 'bg-bad-soft',
  context: '',
  hunk: 'bg-sunken text-muted',
}
const SIGN = { add: '+', remove: '−', context: '', hunk: '' }
const LABEL = { add: 'Added: ', remove: 'Removed: ', context: '', hunk: '' }

export function DiffView({ diff }: { diff: string }) {
  return (
    <div className="space-y-4">
      {parse(diff).map(({ path, lines }) => (
        <figure
          key={path}
          className="overflow-hidden rounded-md border border-line"
        >
          <figcaption className="border-b border-line bg-sunken px-3 py-2 font-mono text-xs wrap-anywhere">
            {path}
          </figcaption>
          <div className="overflow-x-auto" tabIndex={0} aria-label={path}>
            <table className="min-w-full font-mono text-xs leading-5">
              <tbody>
                {lines.map((line, index) => (
                  <tr key={index} className={ROW[line.kind]}>
                    <td className="w-10 px-2 text-right text-muted tabular-nums select-none">
                      {line.before}
                    </td>
                    <td className="w-10 px-2 text-right text-muted tabular-nums select-none">
                      {line.after}
                    </td>
                    <td
                      aria-hidden="true"
                      className="w-4 text-center select-none"
                    >
                      {SIGN[line.kind]}
                    </td>
                    <td className="pr-4 whitespace-pre">
                      <span className="sr-only">{LABEL[line.kind]}</span>
                      {line.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </figure>
      ))}
    </div>
  )
}
