// node --test scripts/deploy-preflight-test.mjs (the -test.mjs name keeps Vitest from collecting it). Reads the real Wrangler
// configs and the preview runbook; touches no Cloudflare account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    'vectorize:useful-brain-preview-bge-m3',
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
test('staging mirrors preview on its own names', () => {
  assert.deepEqual(
    names('staging').filter((name) => name !== 'kv:OAUTH_KV'),
    names('preview').map((name) => name.replace('-preview-bge-m3', '-staging-bge-m3').replace(/-preview$/, '-staging')),
  )
})

test('the demo checks only its two databases', () => {
  assert.deepEqual(names('demo'), ['d1:useful-brain-corpus-demo', 'd1:useful-brain-operations-demo'])
})

test('every database points at a migrations folder that exists', () => {
  for (const target of ['preview', 'staging', 'demo']) {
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

test('production and unknown targets are refused', () => {
  assert.throws(() => targetResources('production'), /unknown target/)
  assert.throws(() => targetResources('nope'), /unknown target/)
})

// The gate's own script from deploy.yml, run with the values GitHub would pass it.
function gate({ repository = 'wasimjalali/useful-brain', event = 'push', ref = 'refs/heads/main', enabled = 'true' }) {
  const workflow = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
  const script = /- id: gate\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)[1].replace(/^ {10}/gm, '')
  const dir = mkdtempSync(join(tmpdir(), 'gate-'))
  try {
    const output = join(dir, 'output')
    writeFileSync(output, '')
    const run = spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, REPOSITORY: repository, EVENT: event, REF: ref, ENABLED: enabled, PREVIEW_ENABLED: '' },
    })
    return { status: run.status, outputs: readFileSync(output, 'utf8').trim().split('\n').filter(Boolean), log: run.stdout }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

test('our repository deploys staging and the demo on a push, and the demo by hand', () => {
  assert.deepEqual(gate({}).outputs, ['target=staging', 'demo=true', 'ci=true'])
  assert.deepEqual(gate({ event: 'workflow_dispatch' }).outputs, ['target=', 'demo=true', 'ci=true'])
})

test('a copy of the repository deploys staging and never the demo', () => {
  const repository = 'someone/useful-brain'
  assert.deepEqual(gate({ repository }).outputs, ['target=staging', 'demo=false', 'ci=true'])
  const manual = gate({ repository, event: 'workflow_dispatch' })
  assert.equal(manual.status, 1)
  assert.deepEqual(manual.outputs, [])
})

test('with deploys off, a push still runs CI and deploys nothing', () => {
  for (const repository of ['wasimjalali/useful-brain', 'someone/useful-brain']) {
    assert.deepEqual(gate({ repository, enabled: '' }).outputs, ['ci=true'])
  }
})
