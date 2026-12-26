import test from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { compare } from '../src/live.js'

const master = Buffer.alloc(16, 7), link = `https://mega.nz/folder/abcd1234#${master.toString('base64url')}`
const enc = (alg, key, iv, d) => { const c = createCipheriv(alg, key, iv).setAutoPadding(false); return Buffer.concat([c.update(d), c.final()]) }
function node(h, p, t, name) {
  const key = randomBytes(t ? 16 : 32), k = t ? key : Buffer.from(key.subarray(0, 16).map((b, i) => b ^ key[i + 16]))
  const a = Buffer.from('MEGA' + JSON.stringify({ n: name })), pad = Buffer.concat([a, Buffer.alloc((16 - a.length % 16) % 16)])
  return { h, p, t, s: 10, k: 'root0000:' + enc('aes-128-ecb', master, null, key).toString('base64url'), a: enc('aes-128-cbc', k, Buffer.alloc(16), pad).toString('base64url'), fa: '700:0*AAAAAAAAAAA/700:1*BBBBBBBBBBB' }
}
const base = () => [node('root0000', '', 1, 'GROTTA'), node('dirA', 'root0000', 1, 'NIGHT'), node('a2', 'dirA', 0, 'IMG_2.jpg'), node('a10', 'dirA', 0, 'IMG_10.jpg'), node('mov', 'dirA', 0, 'clip.mp4')]
// Runs until settled, the way repeated requests do.
async function settle(f, rows = [], skipped = []) {
  let r, steps = 0
  while ((r = await compare({ f }, link, rows, skipped))) {
    rows = r.rows.map(({ changed, isNew, ...x }) => x); skipped = r.skipped; steps++
    assert.ok(steps < 20, 'never settles')
  }
  return { rows, skipped, steps }
}
const view = rows => rows.map(r => `${r.title}:${r.photos.map(p => p.n)}`)

test('live folder: add, delete, move and new subfolders', async () => {
  const f = base(); let s = await settle(f)
  assert.deepEqual(view(s.rows), ['NIGHT:IMG_2.jpg,IMG_10.jpg']); assert.deepEqual(s.skipped, ['mov'])
  assert.equal(s.rows[0].photos[0].p, '700*BBBBBBBBBBB')
  s.rows[0].title = 'Evening'; s.rows[0].photos[0].w = 5
  assert.equal(await compare({ f }, link, s.rows, s.skipped), null)

  f.push(node('a5', 'dirA', 0, 'IMG_5.jpg')); s = await settle(f, s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:IMG_2.jpg,IMG_5.jpg,IMG_10.jpg']); assert.equal(s.rows[0].photos[0].w, 5)

  f.splice(2, 1); s = await settle(f, s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:IMG_5.jpg,IMG_10.jpg'])

  s.rows[0].slug = 'evening'
  f.push(node('dirB', 'root0000', 1, 'Évening'), node('dirC', 'dirB', 1, 'deep'), node('b1', 'dirC', 0, 'x.PNG')); s = await settle(f, s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:IMG_5.jpg,IMG_10.jpg', 'Évening:x.PNG']); assert.equal(s.rows[1].slug, 'evening-2'); assert.equal(s.rows[1].hidden, 0)

  f.find(n => n.h === 'a5').p = 'dirB'; s = await settle(f, s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:IMG_10.jpg', 'Évening:IMG_5.jpg,x.PNG'])

  const kept = f.filter(n => !['dirB', 'dirC', 'b1', 'a5'].includes(n.h)); s = await settle(kept, s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:IMG_10.jpg'])

  s.rows[0].hidden = 1; s = await settle(kept.filter(n => n.h !== 'a10'), s.rows, s.skipped)
  assert.deepEqual(view(s.rows), ['Evening:']); assert.equal(s.rows[0].hidden, 1)
})
test('live folder: large additions arrive in steps, bad answers change nothing', async () => {
  const f = base(); for (let i = 0; i < 150; i++) f.push(node('n' + i, 'dirA', 0, `P${i}.jpg`))
  const s = await settle(f); assert.equal(s.rows[0].photos.length, 152); assert.equal(s.steps, 4)
  await assert.rejects(compare({ f: [] }, link, s.rows, [])); await assert.rejects(compare(-9, link, s.rows, []))
})
