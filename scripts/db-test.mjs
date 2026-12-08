// Runs every supabase/tests/*.sql against the linked test project.
// Each file works in one transaction, ends with ROLLBACK and prints "<name>: all checks passed".
// Usage: npm run db:test   (extra CLI flags are passed through, e.g. npm run db:test -- --yes)
//
// --prepend=<file.sql>: run a not-yet-applied migration first, inside the same transaction
// (the test's own ROLLBACK undoes it too). Nothing is applied to the database.
//   npm run db:test -- --yes --prepend=supabase/migrations/<version>_<name>.sql
// --only=<substring>: run only the test files whose name contains it.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = join('supabase', 'tests')
const args = process.argv.slice(2)
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const prepend = option('prepend')
const only = option('only')
const extra = args.filter((a) => !a.startsWith('--prepend=') && !a.startsWith('--only='))

const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql') && (!only || f.includes(only)))
  .sort()
const work = prepend ? mkdtempSync(join(tmpdir(), 'db-test-')) : null
const migration = prepend ? readFileSync(prepend, 'utf8') : ''
let failed = 0

for (const file of files) {
  let path = join(dir, file)
  if (work) {
    // BEGIN → migration → the test (its own BEGIN only warns; its ROLLBACK undoes everything)
    path = join(work, file)
    writeFileSync(path, `begin;\n${migration}\n${readFileSync(join(dir, file), 'utf8')}`)
  }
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
      output.match(/FAIL[^"\\]*/)?.[0] ??
      output.match(/ERROR:[^"\\]*/)?.[0] ??
      output.trim().split('\n').slice(-3).join('\n')
    console.log(`✗ ${file}\n  ${reason}`)
  }
}

if (work) rmSync(work, { recursive: true, force: true })
console.log(failed ? `${failed} of ${files.length} failed` : `${files.length} passed`)
process.exit(failed ? 1 : 0)
