// node --test scripts/deploy-preflight-test.mjs (the -test.mjs name keeps Vitest from collecting it). Reads the real Wrangler
// configs and the preview runbook; touches no Cloudflare account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { blockResources, existenceCheck, hasNamespace, targetResources } from './deploy-preflight.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const names = (target) => targetResources(target).map((r) => `${r.kind}:${r.name}`).sort()

test('preview checks every resource the preview runbook creates, and nothing else', () => {
  assert.deepEqual(names('preview'), [
    'd1:useful-brain-corpus-preview',
    'd1:useful-brain-operations-preview',
    'queue:useful-brain-approval-resume-dlq-preview',
    'queue:useful-brain-approval-resume-preview',
    'queue:useful-brain-ingest-dlq-preview',
    'queue:useful-brain-ingest-preview',
    'r2:useful-brain-sources-preview',
    'vectorize:useful-brain-preview',
  ])
})

test("each preview check matches a command in the runbook's Check section", () => {
  const runbook = readFileSync(join(ROOT, 'docs/runbooks/preview.md'), 'utf8')
  const check = runbook.slice(runbook.indexOf('## Check'), runbook.indexOf('## Recreate'))
  for (const resource of targetResources('preview')) {
    const [command, ...rest] = existenceCheck(resource, 'preview')
    const subcommand = command === 'r2' ? rest.slice(0, 3) : rest.slice(0, 2)
    const line = `npx wrangler ${[command, ...subcommand].join(' ')}`
    assert.ok(check.includes(line), `runbook Check section is missing: ${line}`)
  }
})

// The token store for Claude and ChatGPT (decision 0023) is staging's alone, so it has no twin on the preview.
// Its index was made for BGE-M3 and keeps that name: a new one would have to be indexed again.
test('staging mirrors preview on its own names', () => {
  assert.deepEqual(
    names('staging').filter((name) => name !== 'kv:OAUTH_KV'),
    names('preview').map((name) => (name.startsWith('vectorize:') ? 'vectorize:useful-brain-staging-bge-m3' : name.replace(/-preview$/, '-staging'))),
  )
})

test('the demo checks only its two databases', () => {
  assert.deepEqual(names('demo'), ['d1:useful-brain-corpus-demo', 'd1:useful-brain-operations-demo'])
})

test('every database points at a migrations folder that exists', () => {
  for (const target of ['preview', 'staging', 'demo', 'production']) {
    for (const resource of targetResources(target).filter((r) => r.kind === 'd1')) {
      assert.ok(existsSync(join(ROOT, resource.migrationsDir)), `${resource.name}: ${resource.migrationsDir}`)
    }
  }
})

test('R2 checks carry the bucket jurisdiction', () => {
  const bucket = targetResources('preview').find((r) => r.kind === 'r2')
  assert.deepEqual(existenceCheck(bucket, 'preview'), ['r2', 'bucket', 'info', 'useful-brain-sources-preview', '--jurisdiction', 'eu'])
})

test('a KV namespace must exist by its id, and one bound without an id fails', () => {
  const [bound, unbound] = blockResources({ kv_namespaces: [{ binding: 'OAUTH_KV', id: 'a1' }, { binding: 'OAUTH_KV' }] }, 'x')
  assert.deepEqual(existenceCheck(bound, 'staging'), ['kv', 'namespace', 'list'])
  assert.equal(hasNamespace(bound, [{ id: 'a1', title: 'tokens' }]), true)
  assert.equal(hasNamespace(bound, [{ id: 'b2', title: 'other' }]), false)
  assert.equal(hasNamespace(unbound, [{ id: 'a1', title: 'tokens' }]), false)
})

test('an unknown target is refused', () => {
  assert.throws(() => targetResources('nope'), /unknown target/)
})

test("production mirrors preview on its own names, and docs/install.md creates each resource", () => {
  assert.deepEqual(names('production'), names('preview').map((name) => name.replace('-preview', '-production')))
  const guide = readFileSync(join(ROOT, 'docs/install.md'), 'utf8')
  const create = { d1: 'd1 create', r2: 'r2 bucket create', queue: 'queues create', vectorize: 'vectorize create' }
  for (const { kind, name } of targetResources('production')) {
    assert.match(guide, new RegExp(`npx wrangler ${create[kind]} ${name}( |\\n)`), `docs/install.md doesn't create ${kind} ${name}`)
  }
})

// Our own repository is public, so a fetch with no credentials works here and fails only in a company's private copy.
test('every git command that reaches GitHub signs in for itself, and leaves nothing behind', () => {
  const files = ['workflows/ci.yml', 'workflows/deploy.yml', 'workflows/ops.yml', 'workflows/pr-gates.yml', 'actions/demo-data/action.yml']
  const found = []
  for (const file of files) {
    const source = readFileSync(join(ROOT, '.github', file), 'utf8')
    assert.doesNotMatch(source, /gh auth (setup-git|login)|extraheader|persist-credentials: true/, file)
    for (const step of source.split(/\n(?= +- )/)) {
      for (const line of step.split('\n').filter((text) => !text.trim().startsWith('#'))) {
        if (!/\bgit\b.*\b(fetch|pull|push|clone|ls-remote|submodule|remote update)\b/.test(line)) continue
        found.push(file)
        assert.ok(line.includes("git -c credential.helper= -c credential.helper='!gh auth git-credential' "), `${file}: ${line.trim()}`)
        assert.match(step, /GH_TOKEN: \$\{\{ github\.token \}\}/, `${file}: ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(found, ['workflows/deploy.yml'])
})

// The gate's own script from deploy.yml, run with the values GitHub would pass it.
function gate({ repository = 'wasimjalali/useful-brain', event = 'push', target = '', ref = 'refs/heads/main', enabled = 'true' }) {
  const workflow = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
  const script = /- id: gate\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)[1].replace(/^ {10}/gm, '')
  const dir = mkdtempSync(join(tmpdir(), 'gate-'))
  try {
    const output = join(dir, 'output')
    writeFileSync(output, '')
    const run = spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, REPOSITORY: repository, EVENT: event, CHOSEN: target, REF: ref, ENABLED: enabled, PREVIEW_ENABLED: '' },
    })
    return { status: run.status, outputs: readFileSync(output, 'utf8').trim().split('\n').filter(Boolean), log: run.stdout }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

test('our repository deploys staging and the demo on a push, and the demo by hand', () => {
  assert.deepEqual(gate({}).outputs, ['target=staging', 'demo=true', 'ci=true'])
  assert.deepEqual(gate({ event: 'workflow_dispatch', target: 'demo' }).outputs, ['target=', 'demo=true', 'ci=true'])
})

const refused = (run) => {
  assert.equal(run.status, 1)
  assert.match(run.log, /::error::/)
  assert.deepEqual(run.outputs, [])
}

test('a push to a copy of the repository runs CI and deploys nothing, and the demo is never its own', () => {
  const repository = 'someone/useful-brain'
  assert.deepEqual(gate({ repository }).outputs, ['target=', 'demo=false', 'ci=true'])
  refused(gate({ repository, event: 'workflow_dispatch', target: 'demo' }))
})

test('production deploys only by hand, from main or a version tag, in any repository', () => {
  for (const repository of ['wasimjalali/useful-brain', 'someone/useful-brain']) {
    const run = (ref) => gate({ repository, event: 'workflow_dispatch', target: 'production', ref })
    for (const ref of ['refs/heads/main', 'refs/tags/v1.0.0']) {
      assert.deepEqual(run(ref).outputs, ['target=production', 'demo=false', 'ci=true'])
    }
    for (const ref of ['refs/heads/feat/x', 'refs/heads/v1.0.0', 'refs/tags/nightly']) refused(run(ref))
    refused(gate({ repository, ref: 'refs/tags/v1.0.0' }))
  }
})

test('a run by hand with deploys off fails instead of passing with nothing deployed', () => {
  for (const target of ['demo', 'production']) refused(gate({ event: 'workflow_dispatch', target, enabled: '' }))
})

test('with deploys off, a push still runs CI and deploys nothing', () => {
  for (const repository of ['wasimjalali/useful-brain', 'someone/useful-brain']) {
    assert.deepEqual(gate({ repository, enabled: '' }).outputs, ['ci=true'])
  }
})

// ops.yml's rollback, run step by step against a made-up account: each Worker's versions, oldest first, and which is live.
const OLD = 'aaaaaaaaaaaa'
const BAD = 'bbbbbbbbbbbb'
const versionId = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const upload = (n, tag) => ({ id: versionId(n), metadata: { created_on: `2026-12-${10 + n}` }, annotations: { 'workers/tag': tag } })

const FAKE_NPX = `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(3)
const file = process.env.ACCOUNT
const account = JSON.parse(readFileSync(file, 'utf8'))
const config = args[args.indexOf('-c') + 1]
const worker = config === 'wrangler.jsonc' ? 'web' : config.split('/')[1]
if (args[0] === 'rollback') {
  account.calls.push(worker)
  if (account.fails !== worker) account[worker].live = args[1]
  writeFileSync(file, JSON.stringify(account))
  process.exit(account.fails === worker ? 1 : 0)
}
console.log(JSON.stringify(args[0] === 'versions' ? account[worker].versions : [{ versions: [{ version_id: account[worker].live }] }]))
`
const FAKE_CURL = `#!${process.execPath}
const account = JSON.parse(require('node:fs').readFileSync(process.env.ACCOUNT, 'utf8'))
const tag = ({ live, versions }) => versions.find(({ id }) => id === live).annotations['workers/tag']
console.log(JSON.stringify({ version: account.serves ?? tag(account.web), brain: tag(account.brain) }))
`
const FAKE_GH = `#!/bin/bash
case "$2" in
  */commits/v1.0.0 | */commits/${OLD}) echo ${OLD} ;;
  *) exit 1 ;;
esac
`

function rollback(account, { worker = 'all', version = 'v1.0.0', target = 'production' } = {}) {
  const workflow = readFileSync(join(ROOT, '.github/workflows/ops.yml'), 'utf8')
  const job = workflow.slice(workflow.indexOf('\n  rollback:\n'), workflow.indexOf('\n  demo-data:\n'))
  const scripts = [...job.matchAll(/- name: .*\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/g)].map(([, script]) => script.replace(/^ {10}/gm, ''))
  assert.equal(scripts.length, 3)
  const dir = mkdtempSync(join(tmpdir(), 'rollback-'))
  try {
    const file = join(dir, 'account.json')
    const output = join(dir, 'output')
    writeFileSync(file, JSON.stringify({ calls: [], ...account }))
    writeFileSync(output, '')
    for (const [name, text] of Object.entries({ npx: FAKE_NPX, curl: FAKE_CURL, gh: FAKE_GH, sleep: '#!/bin/bash\n' })) {
      writeFileSync(join(dir, name), text)
      chmodSync(join(dir, name), 0o755)
    }
    const env = {
      PATH: `${dir}:${process.env.PATH}`, ACCOUNT: file, RUNNER_TEMP: dir, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: 'someone/useful-brain',
      TARGET: target, WORKER: worker, VERSION: version, REASON: 'why', APP_URL: 'https://brain.example.com',
    }
    let status = 0
    let log = ''
    for (const script of scripts) {
      env.COMMIT = /^commit=(.*)$/m.exec(readFileSync(output, 'utf8'))?.[1] ?? ''
      const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], { encoding: 'utf8', env })
      status = run.status
      log += run.stdout + run.stderr
      if (status !== 0) break
    }
    const { calls, web, brain, ingestion } = JSON.parse(readFileSync(file, 'utf8'))
    return { status, log, calls, live: [web?.live, brain?.live, ingestion?.live] }
  } finally {
    rmSync(dir, { recursive: true })
  }
}
const at = (live, ...versions) => ({ live: versionId(live), versions })

test('a rollback finds each Worker by its commit, also after a deploy that stopped partway and ran again', () => {
  const run = rollback({
    web: at(2, upload(1, OLD), upload(2, BAD)),
    brain: at(3, upload(1, OLD), upload(2, BAD), upload(3, BAD)),
    ingestion: at(3, upload(1, OLD), upload(2, BAD), upload(3, BAD)),
  })
  assert.equal(run.status, 0, run.log)
  assert.deepEqual(run.live, [versionId(1), versionId(1), versionId(1)])
  assert.deepEqual(run.calls, ['web', 'brain', 'ingestion'])
})

test('a rollback leaves a Worker the bad deploy never reached, and a second run changes nothing', () => {
  const account = { web: at(1, upload(0, 'cccccccccccc'), upload(1, OLD)), brain: at(2, upload(1, OLD), upload(2, BAD)), ingestion: at(2, upload(1, OLD), upload(2, BAD)) }
  const run = rollback(account)
  assert.equal(run.status, 0, run.log)
  assert.deepEqual(run.calls, ['brain', 'ingestion'])
  const [web, brain, ingestion] = run.live
  const again = rollback({ web: { ...account.web, live: web }, brain: { ...account.brain, live: brain }, ingestion: { ...account.ingestion, live: ingestion } })
  assert.equal(again.status, 0, again.log)
  assert.deepEqual(again.calls, [])
})

test('a rollback changes nothing when one Worker has no version of that commit, or the repository has no such tag', () => {
  const account = { web: at(2, upload(1, OLD), upload(2, BAD)), brain: at(2, upload(1, OLD), upload(2, BAD)), ingestion: at(2, upload(2, BAD)) }
  for (const [version, message] of [['v1.0.0', /ingestion has no version of aaaaaaaaaaaa/], ['v9.9.9', /no commit or tag v9\.9\.9/]]) {
    const run = rollback(account, { version })
    assert.equal(run.status, 1)
    assert.match(run.log, message)
    assert.deepEqual(run.calls, [])
  }
})

test('a rollback that fails partway is red, and so is one after which the app serves another commit', () => {
  const both = () => at(2, upload(1, OLD), upload(2, BAD))
  const partway = rollback({ web: both(), brain: both(), ingestion: both(), fails: 'brain' })
  assert.equal(partway.status, 1)
  assert.deepEqual(partway.calls, ['web', 'brain'])
  const wrong = rollback({ web: both(), brain: both(), ingestion: both(), serves: BAD })
  assert.equal(wrong.status, 1)
  assert.match(wrong.log, /isn't serving aaaaaaaaaaaa/)
})

test('one Worker goes back alone, by commit or by version ID', () => {
  const both = () => at(2, upload(1, OLD), upload(2, BAD))
  for (const version of ['v1.0.0', versionId(1)]) {
    const run = rollback({ web: both(), brain: both(), ingestion: both() }, { worker: 'brain', version })
    assert.equal(run.status, 0, run.log)
    assert.deepEqual(run.calls, ['brain'])
  }
})

test('the demo rolls back with no Ingestion Worker', () => {
  const run = rollback({ web: at(2, upload(1, OLD), upload(2, BAD)), brain: at(2, upload(1, OLD), upload(2, BAD)) }, { target: 'demo' })
  assert.equal(run.status, 0, run.log)
  assert.deepEqual(run.calls, ['web', 'brain'])
})

test("ops.yml's gate wants a tag or commit, and a version ID only for one Worker", () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/ops.yml'), 'utf8')
  const script = /- id: gate\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)[1].replace(/^ {10}/gm, '')
  const allowed = (WORKER, VERSION) =>
    spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: '/dev/null', ENABLED: 'true', REF: 'refs/heads/main', JOB: 'rollback', TARGET: 'production', REASON: 'why', WORKER, VERSION },
    }).status === 0
  assert.deepEqual(['v1.0.0', OLD, versionId(1), '', 'main', 'v1 x'].map((version) => allowed('all', version)), [true, true, false, false, false, false])
  assert.equal(allowed('web', versionId(1)), true)
})
