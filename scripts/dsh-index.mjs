// DSH format 1 pins a Git commit and a package directory. Generate from a
// package tag so changes to the other clients never silently move a release.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const directory = 'plugins/dsh'
const read = file => JSON.parse(readFileSync(new URL(file, root), 'utf8'))
const pkg = read(directory + '/package.json')
const meta = lang => read(directory + '/locale/' + lang + '.json').meta
const repository = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')

export function buildIndex(commit, publishTimestamp, previous = []) {
  if (!/^[a-f0-9]{40}$/.test(commit) || !Number.isSafeInteger(publishTimestamp) || publishTimestamp <= 0)
    throw Error('Expected a full Git commit and a Unix timestamp in seconds')
  const release = {
    version: pkg.version,
    publishTimestamp,
    source: { type: 'git', url: repository, commit, path: directory },
    engines: { dsh: pkg.engines.dsh },
  }
  const prior = previous.find(item => item.version === pkg.version)
  if (prior && prior.source.commit !== commit) throw Error('Bump the package version before republishing')
  const icon = readFileSync(new URL(directory + '/' + pkg.icon, root))
  if (icon.length > 32768) throw Error('DSH inline icon exceeds 32 KiB')
  const en = meta('en')
  const zh = meta('zh')
  return {
    format: 1,
    title: { en: 'Tokenboo plugins', zh: 'Tokenboo 拓普插件' },
    plugins: [{
      name: pkg.name,
      title: { en: en.title, zh: zh.title },
      description: { en: en.description, zh: zh.description },
      author: pkg.author,
      icon: 'data:image/png;base64,' + icon.toString('base64'),
      homepage: pkg.homepage,
      repository: { url: repository, directory },
      metadata: { keywords: pkg.keywords },
      versions: [release, ...previous.filter(item => item.version !== pkg.version)],
    }],
  }
}

if (import.meta.main) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  const tag = 'refs/tags/' + pkg.name + '@' + pkg.version
  const commit = git('rev-parse', '--verify', tag + '^{commit}')
  if (git('status', '--porcelain', '--', directory) || git('diff', '--name-only', commit, '--', directory))
    throw Error('The DSH package must match ' + tag)
  const timestamp = Number(git('show', '-s', '--format=%ct', commit))
  const path = new URL('index.json', root)
  const previous = existsSync(path) ? read('index.json').plugins.find(p => p.name === pkg.name)?.versions : []
  const index = buildIndex(commit, timestamp, previous)
  writeFileSync(path, JSON.stringify(index, null, 2) + '\n')
  console.log(pkg.name + '@' + pkg.version, commit, fileURLToPath(path))
}
