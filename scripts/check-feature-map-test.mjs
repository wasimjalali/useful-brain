// node --test scripts/check-feature-map-test.mjs (the -test.mjs name keeps Vitest from collecting it). Builds a small repo in a temp folder
// and runs the real command on it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-feature-map.mjs')

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'feature-map-'))
  for (const [path, text] of Object.entries(files)) {
    if (text === undefined) continue
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function run(root, args = []) {
  try {
    return { code: 0, out: execFileSync('node', [SCRIPT, join(root, 'FEATURE_MAP.md'), ...args], { encoding: 'utf8', stdio: 'pipe' }) }
  } catch (e) {
    return { code: e.status, out: e.stderr }
  }
}

const INDEX = '# Map\n\n## Areas\n\n- [Home](docs/features/home.md)\n\n## Gaps\n\n- none\n'
const AREA = (covered) => `# Home\n\nHome: load\n  Path:     /\n  Expected: it loads\n  Covered:  ${covered}\n`
const GOOD = {
  'FEATURE_MAP.md': INDEX,
  'docs/features/home.md': AREA('e2e/home.spec.ts,\n            src/home.test.ts'),
  'e2e/home.spec.ts': '',
  'src/home.test.ts': '',
}

test('a true map passes and names the spec folder and count', () => {
  const r = run(repo(GOOD))
  assert.equal(r.code, 0)
  assert.match(r.out, /1 specs in e2e\//)
})

test('a Covered path that does not exist fails, continuation lines included', () => {
  const r = run(repo({ ...GOOD, 'src/home.test.ts': undefined, 'docs/features/home.md': AREA('e2e/home.spec.ts,\n            src/gone.test.ts') }))
  assert.equal(r.code, 1)
  assert.match(r.out, /Covered names src\/gone\.test\.ts/)
})

test('a spec no area names fails, unless listed under Unmapped specs', () => {
  const extra = { ...GOOD, 'e2e/other.spec.ts': '' }
  assert.match(run(repo(extra)).out, /e2e\/other\.spec\.ts: no area names it/)
  const listed = { ...extra, 'FEATURE_MAP.md': INDEX + '\n## Unmapped specs\n\n- `e2e/other.spec.ts`: manual only\n' }
  assert.equal(run(repo(listed)).code, 0)
})

test('Unmapped specs may not list a missing spec or one the map already names', () => {
  const missing = run(repo({ ...GOOD, 'FEATURE_MAP.md': INDEX + '\n## Unmapped specs\n\n- `e2e/gone.spec.ts`\n' }))
  assert.match(missing.out, /Unmapped specs lists e2e\/gone\.spec\.ts, which doesn't exist/)
  const named = run(repo({ ...GOOD, 'FEATURE_MAP.md': INDEX + '\n## Unmapped specs\n\n- `e2e/home.spec.ts`\n' }))
  assert.match(named.out, /Unmapped specs lists e2e\/home\.spec\.ts, which the map names/)
})

test('brace shorthand, long lines, an unlinked area file and a link to a missing one fail', () => {
  const r = run(repo({
    ...GOOD,
    'FEATURE_MAP.md': INDEX + '- [Gone](docs/features/gone.md)\n',
    'docs/features/home.md': AREA('e2e/home.spec.ts, src/home.test.ts') + `\nSee \`e2e/{home,other}.spec.ts\`.\n${'x'.repeat(1001)}\n`,
    'docs/features/orphan.md': '# Orphan\n',
  }))
  assert.equal(r.code, 1)
  assert.match(r.out, /brace shorthand/)
  assert.match(r.out, /line is 1001 characters/)
  assert.match(r.out, /orphan\.md: not linked/)
  assert.match(r.out, /links docs\/features\/gone\.md, which doesn't exist/)
})

test('--app reads Covered paths and the spec folder from a subfolder', () => {
  const sub = Object.fromEntries(Object.entries(GOOD).map(([p, t]) => [p.startsWith('e2e/') || p.startsWith('src/') ? `app/${p}` : p, t]))
  assert.equal(run(repo(sub), ['--app', 'app']).code, 0)
  assert.equal(run(repo(sub)).code, 1)
})

test('a missing spec folder fails; --specs points at another one', () => {
  const tests = { ...GOOD, 'e2e/home.spec.ts': undefined, 'tests/home.spec.ts': '', 'tests/other.spec.ts': '',
    'docs/features/home.md': AREA('tests/home.spec.ts, src/home.test.ts') }
  const root = repo(tests)
  assert.match(run(root).out, /no spec folder e2e; pass --specs/)
  const r = run(root, ['--specs', 'tests'])
  assert.equal(r.code, 1)
  assert.match(r.out, /tests\/other\.spec\.ts: no area names it/)
})

test('route-folder paths, ./ paths, list and bold Covered forms and anchored links all read', () => {
  const r = run(repo({
    'FEATURE_MAP.md': '# Map\n\n- [Home](./docs/features/home.md#load)\n',
    'docs/features/home.md': '# Home\n\nHome: load\n- Path: /\n- Covered: ./e2e/home.spec.ts,\n  src/routes/$lang/(app)/+page.test.ts\n' +
      '\nHome: other\n**Covered:** src/app/[id]/page.test.tsx, src/gone.test.ts\n',
    'e2e/home.spec.ts': '',
  }))
  assert.equal(r.code, 1)
  // Each Covered path is read whole (none of them exist here), and the ./ spec counts as named.
  assert.deepEqual(r.out.trim().split('\n').slice(1).map(l => l.trim()), [
    'docs/features/home.md:5: Covered names src/routes/$lang/(app)/+page.test.ts, which doesn\'t exist',
    'docs/features/home.md:9: Covered names src/app/[id]/page.test.tsx, which doesn\'t exist',
    'docs/features/home.md:9: Covered names src/gone.test.ts, which doesn\'t exist',
  ])
})

test('specs under node_modules are skipped', () => {
  assert.equal(run(repo({ ...GOOD, 'e2e/node_modules/pkg/x.spec.ts': '' })).code, 0)
})

test('a bad argument prints usage and exits 2', () => {
  const root = repo(GOOD)
  for (const args of [['--app'], ['--nope', 'x'], ['--specs'], ['--no-e2e', '--specs', 'e2e']]) assert.equal(run(root, args).code, 2)
})

test('bold-then-colon and deeply indented Covered fields are checked too', () => {
  const r = run(repo({ ...GOOD,
    'docs/features/home.md': AREA('e2e/home.spec.ts, src/home.test.ts') +
      '\nHome: more\n**Covered**: src/gone-a.test.ts\n\nHome: nested\n    - Covered: src/gone-b.test.ts\n' }))
  assert.equal(r.code, 1)
  assert.match(r.out, /src\/gone-a\.test\.ts, which doesn't exist/)
  assert.match(r.out, /src\/gone-b\.test\.ts, which doesn't exist/)
})

test('a spec folder that exists but holds no specs fails', () => {
  const r = run(repo({ ...GOOD, 'docs/readme.md': '' }), ['--specs', 'docs'])
  assert.equal(r.code, 1)
  assert.match(r.out, /no specs in docs\/; pass --specs/)
})

test('--no-e2e passes with no spec folder, says so, and still checks Covered paths and links', () => {
  const noSpecs = { ...GOOD, 'e2e/home.spec.ts': undefined, 'docs/features/home.md': AREA('src/home.test.ts,\n            workers/brain/test/app.test.ts'), 'workers/brain/test/app.test.ts': '' }
  const ok = run(repo(noSpecs), ['--no-e2e'])
  assert.equal(ok.code, 0)
  assert.match(ok.out, /no E2E specs checked \(--no-e2e\)/)
  assert.match(run(repo(noSpecs)).out, /no spec folder e2e/)
  const broken = run(repo({ ...noSpecs, 'workers/brain/test/app.test.ts': undefined, 'docs/features/orphan.md': '# Orphan\n' }), ['--no-e2e'])
  assert.equal(broken.code, 1)
  assert.match(broken.out, /Covered names workers\/brain\/test\/app\.test\.ts, which doesn't exist/)
  assert.match(broken.out, /orphan\.md: not linked/)
})
