import test from 'node:test'
import assert from 'node:assert/strict'
import { parseLink } from '../public/js/mega.js'
import { Zip, crc32 } from '../public/js/zip.js'
import { gallerySlug, pages, pin } from '../src/validate.js'
import { sign, verify } from '../src/auth.js'

test('reads both styles of MEGA folder link', () => {
  const key = 'A'.repeat(22)
  assert.deepEqual(parseLink(` https://mega.nz/folder/abcd1234#${key} `), { folder: 'abcd1234', key, sub: null })
  assert.equal(parseLink(`https://mega.nz/folder/abcd1234#${key}/folder/zzzz9999`).sub, 'zzzz9999')
  assert.equal(parseLink(`https://mega.nz/#F!abcd1234!${key}`).folder, 'abcd1234')
  assert.equal(parseLink('https://mega.nz/folder/abcd1234'), null)
  assert.equal(parseLink('https://evil.test/folder/abcd1234#' + key), null)
})
test('zip has correct checksums and renames duplicates', async () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926)
  const z = new Zip()
  await z.add('a.jpg', new Blob(['one'])); await z.add('A.jpg', new Blob(['two']))
  const { writeFileSync, mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path')
  const f = join(mkdtempSync(join(tmpdir(), 'zip-')), 't.zip')
  writeFileSync(f, Buffer.from(await z.finish().arrayBuffer()))
  const { execFileSync } = await import('node:child_process')
  const tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'bsdtar'
  assert.match(execFileSync(tar, ['-tf', f]).toString(), /a\.jpg\r?\nA \(2\)\.jpg/)
  assert.equal(execFileSync(tar, ['-xOf', f, 'A (2).jpg']).toString(), 'two')
})
test('rejects bad addresses, PINs and duplicate pages', () => {
  for (const s of ['studio', 'api', 'Kim', 'a b', '-a', '']) assert.throws(() => gallerySlug(s))
  assert.equal(gallerySlug('kim-2'), 'kim-2')
  assert.throws(() => pin('12a4')); assert.equal(pin('0042'), '0042')
  const p = (folder, slug) => ({ folder, slug, title: 'x', photos: [] })
  assert.throws(() => pages([p('a', 'x'), p('b', 'x')]))
})
test('session tokens cannot be reused for another gallery or altered', async () => {
  const t = await sign('s', 'gallery|1|1234', 1)
  assert.equal(await verify('s', 'gallery|1|1234', t), true)
  assert.equal(await verify('s', 'gallery|2|1234', t), false)
  assert.equal(await verify('s', 'gallery|1|9999', t), false)
  assert.equal(await verify('s', 'gallery|1|1234', '9' + t), false)
  assert.equal(await verify('s', 'gallery|1|1234', undefined), false)
})
