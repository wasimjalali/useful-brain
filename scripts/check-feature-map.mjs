// The feature map stays true and findable. FEATURE_MAP.md is the index: it links one file per area under
// docs/features/ (next to it). Across the index and those files:
//   1. every path a `Covered:` field names exists;
//   2. every E2E spec is named somewhere, or listed under the index's "## Unmapped specs" heading (a listed spec must
//      exist and be named nowhere else);
//   3. no brace shorthand in a path (`e2e/{a,b}.spec.ts`), so a search for one spec's path finds it;
//   4. no line over 1,000 characters;
//   5. every file in docs/features/ is linked from the index.
// Same command locally and in CI, from the repo root:
//   node scripts/check-feature-map.mjs FEATURE_MAP.md [--app <dir>] [--specs <dir> | --no-e2e]
// --app is the folder Covered paths are relative to (default: the repo root). --specs is the folder under it that
// holds the E2E specs (default: e2e; Playwright's scaffold uses tests). A missing spec folder fails, and the success
// line names the folder and how many specs it checked, so a wrong folder can't pass quietly.
// --no-e2e is for a repo with no E2E specs yet (Useful Brain: Vitest, workerd and Swift tests only). It skips rule 2,
// keeps rules 1, 3, 4 and 5, and says so in the success line. Drop the flag when the first spec lands.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

export const MAX_LINE = 1000
// A repo path: two or more segments ending in a source or doc extension, with an optional leading `./`. Segments may
// hold route-folder characters (`$lang`, `+page`, `[id]`, `(group)`); parentheses only as a whole `(group)` folder,
// so `(see e2e/a.spec.ts)` and `[spec](e2e/a.spec.ts)` read the path alone. Longer extensions come first and a word end
// follows, so `Today.tsx` is read whole, never as `Today.ts`.
const SEGMENT = String.raw`(?:\([\w-]+\)|[\w@$+[\]-][\w.@$+[\]-]*)`
const PATH = new RegExp(String.raw`(?<![\w/.$+-])(?:\.\/)?((?:${SEGMENT}\/)+[\w.@$+[\]-]+\.(?:tsx|ts|mts|cts|jsx|mjs|cjs|js|jsonc|json|svelte|vue|swift|py|md)(?!\w))`, 'g')
const SPEC = /\.spec\.[mc]?[jt]sx?$/
const BRACES = /`[^`\s]*\/[^`\s]*\{[^`}]*,[^`}]*\}[^`\s]*`/g
const UNMAPPED = /^## Unmapped specs\s*$/m

// Each `Covered:` field (`Covered:`, `- Covered:` or `**Covered:**`): its line plus the continuation lines indented
// deeper than it.
const FIELD = /^(\s*)(?:[-*]\s+)?(?:\*\*)?Covered(?:\*\*)?:/
const indent = l => l.length - l.trimStart().length
export function coveredFields(text) {
  const out = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = FIELD.exec(lines[i])
    if (!m) continue
    const field = { line: i + 1, text: lines[i] }
    while (i + 1 < lines.length && lines[i + 1].trim() && indent(lines[i + 1]) > m[1].length) field.text += ' ' + lines[++i].trim()
    out.push(field)
  }
  return out
}

// The specs the index's "## Unmapped specs" section lists (each item's first backticked path), and the index
// without that section, so a listed spec doesn't count as named.
export function splitUnmapped(index) {
  const m = UNMAPPED.exec(index)
  if (!m) return { listed: [], rest: index }
  const after = index.slice(m.index + m[0].length)
  const end = after.search(/^## /m)
  const section = end < 0 ? after : after.slice(0, end)
  return {
    listed: [...section.matchAll(/^- `([^`]+)`/gm)].map(x => x[1]),
    rest: index.slice(0, m.index) + (end < 0 ? '' : after.slice(end)),
  }
}

// files: [{ name, text }] with the index first. specs: spec paths relative to the app folder.
// exists(path relative to the app folder) -> bool. featureFiles: names in docs/features/. linked: names the index links.
export function checkMap({ files, specs, exists, featureFiles, linked }) {
  const errors = []
  for (const f of files) {
    f.text.split('\n').forEach((l, i) => {
      if (l.length > MAX_LINE) errors.push(`${f.name}:${i + 1}: line is ${l.length} characters (cap ${MAX_LINE}); wrap it`)
    })
    for (const m of f.text.matchAll(BRACES)) errors.push(`${f.name}: brace shorthand ${m[0]}: name each path in full`)
    for (const field of coveredFields(f.text)) {
      for (const m of field.text.matchAll(PATH)) {
        if (!exists(m[1])) errors.push(`${f.name}:${field.line}: Covered names ${m[1]}, which doesn't exist`)
      }
    }
  }
  for (const name of featureFiles) if (!linked.has(name)) errors.push(`docs/features/${name}: not linked from the index`)
  const { listed, rest } = splitUnmapped(files[0].text)
  const named = new Set()
  for (const text of [rest, ...files.slice(1).map(f => f.text)]) for (const m of text.matchAll(PATH)) named.add(m[1])
  for (const s of listed) {
    if (!specs.includes(s)) errors.push(`Unmapped specs lists ${s}, which doesn't exist`)
    else if (named.has(s)) errors.push(`Unmapped specs lists ${s}, which the map names: drop it from the list`)
  }
  for (const s of specs) {
    if (!named.has(s) && !listed.includes(s)) errors.push(`${s}: no area names it; add it to its entry's Covered line or to Unmapped specs`)
  }
  return errors
}

function specsUnder(dir, app) {
  const out = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'node_modules') out.push(...specsUnder(p, app)) } else if (SPEC.test(e.name)) out.push(relative(app, p))
  }
  return out.sort()
}

const USAGE = 'usage: node scripts/check-feature-map.mjs FEATURE_MAP.md [--app <dir>] [--specs <dir> | --no-e2e]'

export function parseArgs(argv) {
  const [indexPath, ...rest] = argv
  const opts = { indexPath, app: '.', specs: 'e2e', e2e: true }
  if (!indexPath || indexPath.startsWith('--')) return null
  let specsGiven = false
  for (let i = 0; i < rest.length; i += 2) {
    if (rest[i] === '--no-e2e') { opts.e2e = false; i -= 1; continue }
    const key = { '--app': 'app', '--specs': 'specs' }[rest[i]]
    if (!key || !rest[i + 1]) return null
    if (key === 'specs') specsGiven = true
    opts[key] = rest[i + 1]
  }
  if (specsGiven && !opts.e2e) return null
  return opts
}

function main(argv) {
  const opts = parseArgs(argv)
  if (!opts) {
    console.error(USAGE)
    process.exit(2)
  }
  const { indexPath } = opts
  const root = dirname(indexPath)
  const app = join(root, opts.app)
  const specDir = join(app, opts.specs)
  if (opts.e2e && !existsSync(specDir)) {
    console.error(`feature map: no spec folder ${relative(root, specDir) || '.'}; pass --specs <dir> (relative to --app)`)
    process.exit(1)
  }
  const featuresDir = join(root, 'docs', 'features')
  const index = readFileSync(indexPath, 'utf8')
  const linked = new Set([...index.matchAll(/\]\((?:\.\/)?docs\/features\/([\w.-]+\.md)(?:#[^)]*)?\)/g)].map(m => m[1]))
  const featureFiles = existsSync(featuresDir) ? readdirSync(featuresDir).filter(f => f.endsWith('.md')) : []
  const files = [{ name: indexPath, text: index }]
  const errors = []
  for (const name of linked) {
    const p = join(featuresDir, name)
    if (existsSync(p)) files.push({ name: `docs/features/${name}`, text: readFileSync(p, 'utf8') })
    else errors.push(`${indexPath}: links docs/features/${name}, which doesn't exist`)
  }
  const specs = opts.e2e ? specsUnder(specDir, app) : []
  errors.push(...checkMap({ files, specs, exists: p => existsSync(join(app, p)), featureFiles, linked }))
  if (opts.e2e && specs.length === 0) errors.push(`no specs in ${relative(root, specDir) || '.'}/; pass --specs <dir> for the folder that holds them`)
  if (errors.length === 0 && !opts.e2e) {
    console.log(`feature map: ${files.length - 1} area files, every Covered path exists, no E2E specs checked (--no-e2e)`)
    return
  }
  if (errors.length === 0) {
    const where = relative(root, specDir)
    console.log(`feature map: ${files.length - 1} area files, every Covered path exists, ${specs.length} specs in ${where}/ each named or listed unmapped`)
    return
  }
  console.error(`feature map: ${errors.length} problem(s):`)
  for (const e of errors) console.error(`  ${e}`)
  process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2))
