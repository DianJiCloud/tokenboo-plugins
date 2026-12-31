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

test('the Codex catalog resolves the packaged skill, not an external user directory', () => {
  const entry = data('.agents/plugins/marketplace.json').plugins.find(item => item.name === 'tokenboo')
  assert.deepEqual(entry.source, { source: 'local', path: './plugins/codex' })
  assert.equal(data('plugins/codex/plugin.json').name, entry.name)
  const skill = readFileSync(new URL('../plugins/codex/skills/tokenboo-media/SKILL.md', import.meta.url), 'utf8')
  assert.match(skill, /^---\nname: tokenboo-media\n/)
})

test('a published version cannot silently change commits', () => {
  const [{ versions }] = buildIndex(commit, stamp).plugins
  assert.throws(() => buildIndex('cd'.repeat(20), stamp, versions), /Bump/)
  assert.deepEqual(buildIndex(commit, stamp, versions).plugins[0].versions, versions)
})
