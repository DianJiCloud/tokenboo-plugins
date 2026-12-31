// A static, npm-compatible package document keeps DSH's normal integrity checks.
// Publish versioned files first, then the package document, and the index last.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const base = 'https://huahao-base.oss-cn-guangzhou.aliyuncs.com/tokenboo/plugins/'
const root = new URL('../', import.meta.url)
const read = path => JSON.parse(readFileSync(new URL(path, root)))
const pkg = read('plugins/dsh/package.json')
const { name, version } = pkg

export function buildSite(sourceIndex, archive, previous) {
  const plugin = sourceIndex.plugins.find(item => item.name === name)
  const current = plugin.versions.find(item => item.version === version)
  if (!current || current.engines.dsh !== pkg.engines.dsh) throw Error('Regenerate the tagged DSH index first')
  if (previous && (previous.name !== name || !previous.versions)) throw Error('Unexpected registry document')
  const dist = {
    tarball: base + 'files/' + name + '-' + version + '.tgz',
    integrity: 'sha512-' + createHash('sha512').update(archive).digest('base64'),
    shasum: createHash('sha1').update(archive).digest('hex'),
  }
  const old = previous?.versions[version]
  if (old && old.dist?.integrity !== dist.integrity) throw Error('Archive changed for a published version')
  const versions = { ...previous?.versions, [version]: { ...pkg, dist } }
  const published = new Date(current.publishTimestamp * 1000).toISOString()
  const time = { created: published, ...previous?.time, modified: published, [version]: published }
  const metadata = { name, 'dist-tags': { latest: version }, versions, time }
  const entry = { ...plugin, homepage: 'https://tokenboo.com/docs/dsh-plugin' }
  delete entry.repository
  const icon = Buffer.from(entry.icon.split(',')[1], 'base64')
  const hash = createHash('sha256').update(icon).digest('hex').slice(0, 12)
  entry.icon = 'icons/' + name + '-' + hash + '.png'
  entry.versions = plugin.versions
    .filter(release => Object.hasOwn(versions, release.version))
    .map(release => ({ ...release, source: { type: 'npm', registry: base + 'npm/' } }))
  return { index: { ...sourceIndex, plugins: [entry] }, metadata }
}

if (import.meta.main) {
  const output = process.argv[2]
  if (!output) throw Error('Pass the path to an empty output directory')
  const source = read('index.json')
  const current = source.plugins.find(entry => entry.name === name).versions[0]
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  if (current.version !== version || git('rev-parse', 'refs/tags/' + name + '@' + version + '^{commit}') !== current.source.commit ||
      git('status', '--porcelain', '--', 'plugins/dsh') || git('diff', '--name-only', current.source.commit, '--', 'plugins/dsh'))
    throw Error('Package must match the tag and Git index')
  const response = await fetch(base + 'npm/' + name, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok && response.status !== 404) throw Error('Registry read failed: ' + response.status)
  const previous = response.ok ? await response.json() : undefined
  for (const dir of ['icons', 'npm', 'files']) mkdirSync(join(output, dir), { recursive: true })
  const target = join(output, 'files')
  execFileSync('npm', ['pack', '--workspace', name, '--ignore-scripts', '--pack-destination', target], { cwd: root })
  const file = join(target, name + '-' + version + '.tgz')
  const { index, metadata } = buildSite(source, readFileSync(file), previous)
  const write = (path, body) => writeFileSync(join(output, path), JSON.stringify(body, null, 2) + '\n')
  write('index.json', index)
  write('npm/' + name, metadata)
  writeFileSync(join(output, index.plugins[0].icon), readFileSync(new URL('plugins/dsh/' + pkg.icon, root)))
  console.log(name + '@' + version, metadata.versions[version].dist.integrity)
}
