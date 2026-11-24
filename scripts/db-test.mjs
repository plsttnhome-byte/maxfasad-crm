// Runs every supabase/tests/*.sql against the linked test project.
// Each file works in one transaction, ends with ROLLBACK and prints "<name>: all checks passed".
// Usage: npm run db:test   (extra CLI flags are passed through, e.g. npm run db:test -- --yes)
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const dir = join('supabase', 'tests')
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
const extra = process.argv.slice(2)
let failed = 0

for (const file of files) {
  const path = join(dir, file)
  const run = spawnSync('npx', ['supabase', 'db', 'query', '--remote', ...extra, '-f', path], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
  if (/all checks passed/.test(output)) {
    console.log(`✓ ${file}`)
  } else {
    failed += 1
    const reason =
      output.match(/FAIL[^"\\]*/)?.[0] ?? output.trim().split('\n').slice(-3).join('\n')
    console.log(`✗ ${file}\n  ${reason}`)
  }
}

console.log(failed ? `${failed} of ${files.length} failed` : `${files.length} passed`)
process.exit(failed ? 1 : 0)
