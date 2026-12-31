import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { buildIndex } from '../scripts/dsh-index.mjs'

const data = path => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'))
const commit = 'ab'.repeat(20)
const stamp = 1800000000

test('the DSH index pins the tagged subdirectory and matches the package', () => {
  const pkg = data('plugins/dsh/package.json')
  const index = buildIndex(commit, stamp)
  assert.equal(index.format, 1)
  const [plugin] = index.plugins
  assert.equal(plugin.name, pkg.name)
  assert.equal(plugin.title.zh, data('plugins/dsh/locale/zh.json').meta.title)
  assert.equal(plugin.versions[0].version, pkg.version)
  assert.equal(plugin.versions[0].publishTimestamp, stamp)
  assert.deepEqual(plugin.versions[0].source, {
    type: 'git', url: 'https://github.com/DianJiCloud/tokenboo-plugins', commit, path: 'plugins/dsh',
  })
  assert.equal(plugin.versions[0].engines.dsh, pkg.engines.dsh)
  assert.deepEqual(Buffer.from(plugin.icon.split(',')[1], 'base64'),
    readFileSync(new URL('../plugins/dsh/icon.png', import.meta.url)))
})

test('a moving reference must not replace a release commit', () => {
  assert.throws(() => buildIndex('main', stamp))
  assert.throws(() => buildIndex(commit.slice(0, 7), stamp))
  assert.throws(() => buildIndex(commit, NaN))
})

test('the catalog does not offer an API-key-only Codex plugin', () => {
  assert.ok(!data('.agents/plugins/marketplace.json').plugins.some(entry => entry.name === 'tokenboo'))
})

test('a published version cannot silently change commits', () => {
  const [{ versions }] = buildIndex(commit, stamp).plugins
  assert.throws(() => buildIndex('cd'.repeat(20), stamp, versions), /Bump/)
  assert.deepEqual(buildIndex(commit, stamp, versions).plugins[0].versions, versions)
})

test('the OSS index resolves the entire package without GitHub and rejects a changed archive', async () => {
  const { buildSite } = await import('../scripts/dsh-oss.mjs')
  const pkg = data('plugins/dsh/package.json')
  const source = buildIndex(commit, stamp)
  const bytes = Buffer.from('example tarball')
  const { index, metadata } = buildSite(source, bytes)
  const [entry] = index.plugins
  const version = entry.versions[0]
  assert.equal(version.version, pkg.version)
  assert.equal(version.source.type, 'npm')
  assert.equal(version.source.registry, 'https://huahao-base.oss-cn-guangzhou.aliyuncs.com/tokenboo/plugins/npm/')
  assert.equal(metadata['dist-tags'].latest, pkg.version)
  assert.equal(Date.parse(metadata.time[pkg.version]), stamp * 1000)
  assert.equal(metadata.versions[pkg.version].dist.tarball, new URL('../files/dsh-tokenboo-' + pkg.version + '.tgz', version.source.registry).href)
  assert.match(metadata.versions[pkg.version].dist.integrity, /^sha512-/)
  assert.doesNotMatch(JSON.stringify(index), /github/i)
  assert.throws(() => buildSite(source, Buffer.from('replacement'), metadata), /changed/)
  assert.deepEqual(buildSite(source, bytes, metadata), { index, metadata })
})
