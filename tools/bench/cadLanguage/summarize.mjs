// Results of run.mjs → Markdown: passes per run and round, and a per-prompt
// matrix of the round each run first passed in.
//   node summarize.mjs <runsDir>
// <runsDir>/<run>/r<N>.json are run.mjs outputs (round N's answers, every
// answer present: a round copies the previous round's and rewrites the failed).
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'


const [runsDir] = process.argv.slice(2)
const runs = readdirSync(runsDir, {withFileTypes: true}).filter((d) => d.isDirectory()).map((d) => d.name).sort()
const table = {}
const ids = new Set()
for (const run of runs) {
  table[run] = []
  for (let n = 1; existsSync(join(runsDir, run, `r${n}.json`)); n++) {
    const {results} = JSON.parse(readFileSync(join(runsDir, run, `r${n}.json`), 'utf8'))
    table[run].push(Object.fromEntries(results.map((r) => [r.id, r])))
    results.forEach((r) => ids.add(r.id))
  }
}
const maxRounds = Math.max(...Object.values(table).map((r) => r.length))
const passes = (round) => Object.values(round).filter((r) => r.pass).length
const tries = [...Array(maxRounds).keys()].map((i) => `Pass after try ${i + 1}`).join(' | ')
const lines = [`| Run | ${tries} | Built, try 1 |`, `|---|${'---|'.repeat(maxRounds + 1)}`]
for (const run of runs) {
  const rounds = table[run]
  const cells = [...Array(maxRounds).keys()].map((i) => (rounds[i] ? `${passes(rounds[i])}/${ids.size}` : ''))
  const built = rounds[0] ? Object.values(rounds[0]).filter((r) => r.built).length : 0
  lines.push(`| ${run} | ${cells.join(' | ')} | ${built}/${ids.size} |`)
}
lines.push('', `| Prompt | ${runs.join(' | ')} |`, `|---|${'---|'.repeat(runs.length)}`)
for (const id of [...ids].sort()) {
  const cells = runs.map((run) => {
    const n = table[run].findIndex((round) => round[id]?.pass)
    return n < 0 ? '✗' : `${n + 1}`
  })
  lines.push(`| ${id} | ${cells.join(' | ')} |`)
}
process.stdout.write(`${lines.join('\n')}\n`)
