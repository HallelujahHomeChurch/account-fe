import { strict as assert } from 'node:assert'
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

for (const previous of [false, true])
  for (const failedSmoke of [false, true]) {
    test(`booking release isolates the index and recovers on failed smoke (previous=${previous}, failure=${failedSmoke})`, () => {
      const dir = mkdtempSync(join(tmpdir(), 'booking-publication-'))
      const file = (key, value, executable = false) => {
        writeFileSync(join(dir, key), value)
        if (executable) chmodSync(join(dir, key), 0o755)
      }
      try {
        for (const key of ['bin', 'dist', 'dist/assets', 'remote'])
          mkdirSync(join(dir, key), { recursive: true })
        file(
          'dist/index.html',
          '<script src="/assets/hash.js"></script>',
        )
        file('dist/assets/hash.js', 'ok')
        file('remote/account-index', 'account')
        if (previous) file('remote/booking-index', 'old')
        file(
          'bin/az',
          `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2),remote=process.env.FIXTURE
const val=k=>args[args.indexOf(k)+1];const file=remote+'/booking-index'
if(val('--auth-mode')!=='login')process.exit(90)
if(args[2]==='upload-batch'){if(val('--destination-path')!=='booking/assets')process.exit(91);fs.writeFileSync(remote+'/assets','ok')}
else if(args[2]==='exists')console.log(String(fs.existsSync(file)))
else if(args[2]==='download')fs.copyFileSync(file,val('--file'))
else if(args[2]==='delete')fs.unlinkSync(file)
else if(args[2]==='upload'&&val('--name').startsWith('booking/releases/'))fs.copyFileSync(val('--file'),remote+'/immutable')
else if(args[2]==='upload'&&val('--name')==='booking/index.html'&&fs.existsSync(remote+'/assets'))fs.copyFileSync(val('--file'),file)
else process.exit(92)
`,
          true,
        )
        file(
          'bin/curl',
          `#!/usr/bin/env node
const fs=require('node:fs'),args=process.argv.slice(2)
if(process.env.FAIL_SMOKE==='true')process.exit(22)
fs.copyFileSync(process.env.FIXTURE+'/booking-index',args[args.indexOf('-o')+1])
`,
          true,
        )
        const run = spawnSync(
          'bash',
          [resolve('scripts/publish-booking.sh'), join(dir, 'dist')],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              PATH: join(dir, 'bin') + ':' + process.env.PATH,
              STORAGE_ACCOUNT: 'test',
              STORAGE_CONTAINER: 'site',
              GITHUB_SHA: 'test-sha',
              RUNNER_TEMP: dir,
              FIXTURE: join(dir, 'remote'),
              FAIL_SMOKE: String(failedSmoke),
            },
          },
        )
        assert.equal(run.status, failedSmoke ? 1 : 0, run.stderr)
        assert.equal(
          readFileSync(join(dir, 'remote/account-index'), 'utf8'),
          'account',
        )
        assert.equal(
          existsSync(join(dir, 'remote/booking-index')),
          !failedSmoke || previous,
        )
        assert.equal(
          readFileSync(join(dir, 'remote/immutable'), 'utf8'),
          readFileSync(join(dir, 'dist/index.html'), 'utf8'),
        )
        if (!failedSmoke || previous)
          assert.equal(
            readFileSync(join(dir, 'remote/booking-index'), 'utf8'),
            failedSmoke
              ? 'old'
              : readFileSync(join(dir, 'dist/index.html'), 'utf8'),
          )
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  }
