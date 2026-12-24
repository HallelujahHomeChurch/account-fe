import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {test} from 'node:test'

const publisher = resolve('scripts/static-version.sh')

function fixture(change) {
  const dir = mkdtempSync(join(tmpdir(), 'static-version-'))
  const put = (file, content) => writeFileSync(join(dir, file), content, {mode: 0o755})
  put('az', `#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> events
case "$3" in
  upload)
    while [[ "$1" != --file ]]; do shift; done
    cp "$2" blob ;;
  exists) [[ -f blob ]] && echo true || echo false ;;
  delete) rm blob ;;
  *) exit 3 ;;
esac
`)
  put('curl', `#!/usr/bin/env bash
set -euo pipefail
while (( $# > 1 )); do
  case "$1" in -D) headers="$2"; shift ;; -o) body="$2"; shift ;; esac
  shift
done
printf '%s\n' "$1" >> events
cp blob "$body"
printf 'Content-Type: application/json\r\nCache-Control: %s\r\n' "\${TEST_CACHE:-no-store}" > "$headers"
printf 200
`)
  put('sleep', '#!/bin/sh\nexit 0\n')
  const execute = (action, index, vars = {}) => spawnSync('bash', [publisher, action, index, 'https://site.example.invalid'], {
    cwd: dir, encoding: 'utf8', env: {...process.env, PATH: `${dir}:${process.env.PATH}`, STORAGE_ACCOUNT: 'fixture', STORAGE_CONTAINER: 'site', ...vars},
  })
  try { change({put, execute, read: file => readFileSync(join(dir, file), 'utf8')}) }
  finally { rmSync(dir, {recursive: true, force: true}) }
}

const marker = id => `    <meta name="hhc-app-release" content="${id}">\n`

test('publishes a no-store JSON version and verifies both origins', () => fixture(({put, execute, read}) => {
  put('new.html', marker('release-002'))
  const out = execute('publish', 'new.html')
  assert.equal(out.status, 0, out.stderr)
  assert.equal(read('blob'), '{"version":"release-002"}\n')
  assert.match(read('events'), /--name version .*--content-type application\/json --content-cache-control no-store/)
  assert.match(read('events'), /https:\/\/fixture\.blob\.core\.windows\.net\/site\/version\nhttps:\/\/site\.example\.invalid\/version/)
}))

test('restores a tagged previous version or removes the probe for a legacy rollback', () => fixture(({put, execute, read}) => {
  put('previous.html', marker('release-001'))
  assert.equal(execute('restore', 'previous.html').status, 0)
  assert.equal(read('blob'), '{"version":"release-001"}\n')
  put('legacy.html', '<div id="root"></div>')
  assert.equal(execute('restore', 'legacy.html').status, 0)
  assert.throws(() => read('blob'), {code: 'ENOENT'})
  assert.equal(execute('restore', 'missing.html').status, 0)
}))

test('fails for an invalid entry marker or a cacheable version response', () => fixture(({put, execute}) => {
  put('invalid.html', marker('invalid!'))
  assert.notEqual(execute('publish', 'invalid.html').status, 0)
  put('new.html', marker('release-002'))
  assert.notEqual(execute('publish', 'new.html', {TEST_CACHE: 'public, max-age=60'}).status, 0)
}))

test('workflow verifies the shell before publishing the probe and repairs it only after the previous shell', () => {
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8')
  const verify = workflow.indexOf('- name: Verify static origin')
  const publish = workflow.indexOf('scripts/static-version.sh publish')
  const restoreShell = workflow.indexOf('- name: Restore previous index and version')
  const restoreVersion = workflow.indexOf('scripts/static-version.sh restore')
  assert.ok(verify >= 0 && verify < publish && publish < restoreShell && restoreShell < restoreVersion)
  assert.match(workflow.slice(restoreShell, restoreVersion), /previous-index\.html/)
})
