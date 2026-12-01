import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

const index =
  '<script type="module" src="/assets/build.js"></script><link rel="stylesheet" href="/assets/build.css">'
const publisher = resolve('scripts/publish-booking.sh')

function fixture(t, previous) {
  const dir = mkdtempSync(join(tmpdir(), 'booking-publication-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const path of ['bin', 'dist/assets', 'remote/booking'])
    mkdirSync(join(dir, path), { recursive: true })
  const file = (key, value) => writeFileSync(join(dir, key), value)
  file('dist/index.html', index)
  file('dist/assets/build.js', 'export default 42;')
  file('dist/assets/build.css', 'body { display: block }')
  file('dist/assets/logo-BCy-QAbc.png', Buffer.from([137, 80, 78, 71]))
  file('remote/index.html', 'account')
  if (previous) file('remote/booking/index.html', 'previous')
  const binary = (name, body) => {
    file('bin/' + name, '#!/usr/bin/env node\n' + body)
    chmodSync(join(dir, 'bin', name), 0o755)
  }
  binary(
    'az',
    `
    const fs = require('fs'), path = require('path'), args = process.argv.slice(2)
    const val = k => args[args.indexOf(k)+1]
    if (val('--auth-mode') !== 'login') process.exit(60)
    const blob = path.join(process.env.FIXTURE, val('--name'))
    if (args[2] === 'exists') console.log(String(fs.existsSync(blob)))
    else if (args[2] === 'download') fs.copyFileSync(blob,val('--file'))
    else if (args[2] === 'delete') fs.unlinkSync(blob)
    else if (args[2] === 'upload') {
      if (val('--name') !== 'booking/index.html') {
        if (val('--overwrite') !== 'false' || val('--if-none-match') !== '*') process.exit(61)
        if (fs.existsSync(blob)) process.exit(1)
      }
      fs.mkdirSync(path.dirname(blob), {recursive:true})
      fs.copyFileSync(val('--file'),blob)
    } else process.exit(62)
  `,
  )
  binary(
    'curl',
    `
    const fs = require('fs'), args = process.argv.slice(2), url = new URL(args.find(x=>x.startsWith('https://')))
    if(url.origin !== 'https://booking.alive.org.tw') process.exit(60)
    const target = url.pathname === '/' ? '/index.html' : url.pathname
    const kind = target.split('.').pop(), failure = process.env.FAILURE
    if(failure === kind+'-missing') process.exit(22)
    fs.copyFileSync(process.env.FIXTURE+'/booking'+target,args[args.indexOf('-o')+1])
    if(failure === kind+'-bytes') fs.writeFileSync(args[args.indexOf('-o')+1],'wrong')
    process.stdout.write(failure === kind+'-mime' ? 'application/octet-stream' : {html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',png:'image/png'}[kind])
  `,
  )
  const run = (failure = '') =>
    spawnSync('bash', [publisher, join(dir, 'dist')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: join(dir, 'bin') + ':' + process.env.PATH,
        STORAGE_ACCOUNT: 'fixture',
        STORAGE_CONTAINER: 'site',
        GITHUB_SHA: 'sha',
        RUNNER_TEMP: dir,
        FIXTURE: join(dir, 'remote'),
        FAILURE: failure,
      },
    })
  const read = (key) =>
    existsSync(join(dir, key))
      ? readFileSync(join(dir, key), 'utf8')
      : undefined
  return { run, read, file, dir }
}

for (const failure of [
  'html-missing',
  'html-mime',
  'js-missing',
  'js-bytes',
  'js-mime',
  'css-missing',
  'css-bytes',
  'css-mime',
  'png-missing',
  'png-bytes',
  'png-mime',
]) {
  test('rolls back after public entry fails ' + failure, (t) => {
    const previous = !failure.endsWith('missing')
    const { run, read } = fixture(t, previous)
    assert.notEqual(run(failure).status, 0)
    assert.equal(
      read('remote/booking/index.html'),
      previous ? 'previous' : undefined,
    )
    assert.equal(read('remote/booking/releases/sha/index.html'), index)
    assert.equal(read('remote/index.html'), 'account')
  })
}
test('recovers the same immutable release after a failed first publish; rejects a different build for the same SHA', (t) => {
  const { run, read, file } = fixture(t, false)
  assert.equal(run('css-missing').status, 1)
  let result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(read('remote/booking/index.html'), index)
  result = run()
  assert.equal(result.status, 0, result.stderr)
  file('dist/index.html', index + '<title>Changed</title>')
  assert.notEqual(run().status, 0)
  assert.equal(read('remote/booking/releases/sha/index.html'), index)
  assert.equal(read('remote/booking/index.html'), index)
  file('dist/index.html', index)
  file('dist/assets/build.js', 'different bytes')
  assert.notEqual(run().status, 0)
  assert.equal(read('remote/booking/assets/build.js'), 'export default 42;')
  assert.equal(read('remote/index.html'), 'account')
})
test('rejects missing or external entries before publication', (t) => {
  const { run, read, file } = fixture(t, true)
  for (const markup of [
    '<script src="/assets/build.js"></script>',
    index.replace('/assets/build.css', 'https://other.test/style.css'),
  ]) {
    file('dist/index.html', markup)
    assert.notEqual(run().status, 0)
    assert.equal(read('remote/booking/releases/sha/index.html'), undefined)
    assert.equal(read('remote/booking/index.html'), 'previous')
  }
})

test('publishes and checks compiled Vite entry scripts, stylesheets, and brand images', (t) => {
  const { dir, run, read } = fixture(t, true)
  const build = spawnSync(
    'corepack',
    [
      'pnpm',
      'exec',
      'vite',
      'build',
      '--config',
      'vite.booking.config.ts',
      '--outDir',
      join(dir, 'dist'),
      '--emptyOutDir',
    ],
    { encoding: 'utf8' },
  )
  assert.equal(build.status, 0, build.stderr)
  assert.equal(run('png-missing').status, 1)
  assert.equal(read('remote/booking/index.html'), 'previous')
  assert.equal(run('css-mime').status, 1)
  assert.equal(read('remote/booking/index.html'), 'previous')
  assert.equal(run('js-bytes').status, 1)
  assert.equal(read('remote/booking/index.html'), 'previous')
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.equal(read('remote/booking/index.html'), read('dist/index.html'))
})
