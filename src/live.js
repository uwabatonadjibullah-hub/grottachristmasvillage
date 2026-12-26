import { IMAGE, cbc, call, ecb, fail, fold, fromB64, order, parseLink, photoOf, slugify } from '../public/js/mega.js'

const BATCH = 40 // New files opened per request, to stay inside the free plan's processing limit.
const text = new TextDecoder()

// Compares the shared folder with the saved gallery. Only new files need decrypting; the rest are matched by id.
// Returns null when nothing changed, or { rows, removed, skipped, more }.
export async function compare(tree, link, rows, skippedList) {
  const l = parseLink(link), files = tree?.f
  if (!l || !Array.isArray(files) || !files.length) throw new Error('MEGA sent no folder list.')
  const share = files[0].h, rootId = l.sub || share, byId = new Map(files.map(n => [n.h, n]))
  if (!byId.has(rootId)) throw new Error('The shared folder was not found.')
  const topOf = n => { let p = n; while (p && p.p !== rootId) p = byId.get(p.p); return p ? (p.t === 1 ? p.h : rootId) : null }

  const known = new Map(rows.flatMap(r => r.photos.map(p => [p.id, p]))), ignored = new Set(skippedList)
  const found = new Map(), fresh = [], skipped = []
  for (const n of files) {
    if (n.t !== 0) continue
    const top = topOf(n)
    if (!top) continue
    if (ignored.has(n.h)) { skipped.push(n.h); continue }
    if (!known.has(n.h)) { fresh.push([n, top]); continue }
    if (!found.has(top)) found.set(top, [])
    found.get(top).push(known.get(n.h))
  }

  const now = fresh.slice(0, BATCH), have = new Set(rows.map(r => r.folder))
  const newTops = [...new Set(now.map(([, top]) => top))].filter(t => !have.has(t) && t !== rootId)
  const names = await read([...now.map(([n]) => n), ...newTops.map(t => byId.get(t))], share, fromB64(l.key))
  for (const [n, top] of now) {
    const d = names.get(n.h)
    if (!d || !IMAGE.test(d.name)) { skipped.push(n.h); continue }
    if (!found.has(top)) found.set(top, [])
    found.get(top).push(photoOf(n, d))
  }

  const next = [], removed = []
  for (const r of rows) {
    if (!byId.has(r.folder)) { removed.push(r.folder); continue }
    const list = found.get(r.folder) || [], ids = new Set(r.photos.map(p => p.id))
    const changed = list.length !== r.photos.length || list.some(p => !ids.has(p.id))
    next.push({ ...r, photos: changed ? list.sort((a, b) => order.compare(a.n, b.n)) : r.photos, changed })
  }
  const slugs = new Set(next.map(r => r.slug)), added = []
  for (const [folder, photos] of found) if (!have.has(folder)) added.push({ folder, title: folder === rootId ? 'Highlights' : (names.get(folder)?.name || 'New page').trim().slice(0, 120) || 'New page', photos })
  added.sort((a, b) => order.compare(a.title, b.title))
  let position = Math.max(-1, ...rows.map(r => r.position))
  for (const a of added) {
    const base = slugify(a.title); let slug = base, i = 2
    while (slugs.has(slug)) slug = `${base}-${i++}`
    slugs.add(slug)
    next.push({ ...a, slug, hidden: 0, position: ++position, photos: a.photos.sort((x, y) => order.compare(x.n, y.n)), changed: true, isNew: true })
  }
  const more = fresh.length > BATCH, dirty = removed.length || next.some(r => r.changed)
  return dirty || skipped.length !== skippedList.length ? { rows: next, removed, skipped, more, dirty: !!dirty } : null
}

async function read(nodes, share, master) {
  const jobs = []
  let size = 0
  for (const n of nodes) {
    const parts = String(n.k || '').split('/').map(p => p.split(':')), enc = (parts.find(p => p[0] === share) || parts[0])[1]
    let data; try { data = fromB64(enc) } catch { continue }
    if (data.length !== 16 && data.length !== 32) continue
    jobs.push({ n, data, at: size }); size += data.length
  }
  const out = new Map()
  if (!jobs.length) return out
  const all = new Uint8Array(size)
  for (const j of jobs) all.set(j.data, j.at)
  const keys = await ecb(master, all) // Every key is opened in one step.
  await Promise.all(jobs.map(async j => {
    try {
      const key = keys.slice(j.at, j.at + j.data.length), raw = text.decode(await cbc(fold(key), fromB64(j.n.a)))
      if (raw.startsWith('MEGA{')) out.set(j.n.h, { key, name: JSON.parse(raw.slice(4).replace(/\0+$/, '')).n || 'Untitled' })
    } catch {}
  }))
  return out
}

const recent = new Map()
// Brings the saved gallery up to date with its folder. Returns { version, more }.
export async function refresh(env, g) {
  const same = { version: g.synced_at, more: false }
  if (Date.now() - (recent.get(g.id) || 0) < 2000) return same
  const l = parseLink(g.link)
  const [tree] = await call(l.folder, [{ a: 'f', c: 1, ca: 1, r: 1 }], { tries: 1, timeout: 8000 })
  if (typeof tree === 'number') throw fail(tree)
  const { results } = await env.DB.prepare('SELECT folder,slug,title,hidden,position,photos FROM pages WHERE gallery_id=? ORDER BY position').bind(g.id).all()
  const diff = await compare(tree, g.link, results.map(r => ({ ...r, photos: JSON.parse(r.photos) })), JSON.parse(g.skipped))
  if (!diff?.more) { if (recent.size > 500) recent.clear(); recent.set(g.id, Date.now()) }
  if (!diff) return same
  const version = diff.dirty ? Math.max(Date.now(), g.synced_at + 1) : g.synced_at
  const count = diff.rows.reduce((a, r) => a + r.photos.length, 0)
  await env.DB.batch([
    ...diff.removed.map(f => env.DB.prepare('DELETE FROM pages WHERE gallery_id=? AND folder=?').bind(g.id, f)),
    ...diff.rows.filter(r => r.changed).map(r => r.isNew
      ? env.DB.prepare('INSERT INTO pages(gallery_id,folder,slug,title,position,hidden,photos) VALUES(?,?,?,?,?,0,?) ON CONFLICT(gallery_id,folder) DO UPDATE SET photos=excluded.photos').bind(g.id, r.folder, r.slug, r.title, r.position, JSON.stringify(r.photos))
      : env.DB.prepare('UPDATE pages SET photos=? WHERE gallery_id=? AND folder=?').bind(JSON.stringify(r.photos), g.id, r.folder)),
    env.DB.prepare('UPDATE galleries SET photo_count=?,synced_at=?,skipped=? WHERE id=?').bind(count, version, JSON.stringify(diff.skipped), g.id)
  ])
  return { version, more: diff.more }
}
