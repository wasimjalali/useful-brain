// node --test scripts/deploy-preflight-test.mjs (the -test.mjs name keeps Vitest from collecting it). Reads the real Wrangler
// configs and the preview runbook; touches no Cloudflare account.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { existenceCheck, targetResources } from './deploy-preflight.mjs'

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

test('staging mirrors preview on its own names', () => {
  assert.deepEqual(
    names('staging'),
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

test('production and unknown targets are refused', () => {
  assert.throws(() => targetResources('production'), /unknown target/)
  assert.throws(() => targetResources('nope'), /unknown target/)
})
