import { Bad, gallerySlug, pages as checkPages, pin as checkPin, slugOk, text } from './validate.js'
import { refresh } from './live.js'
import { cookie, cookies, mac, same, sign, verify } from './auth.js'

const CSP = "default-src 'self'; connect-src 'self' https://*.mega.co.nz; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const json = (data, init = {}) => new Response(typeof data === 'string' ? data : JSON.stringify(data), {
  status: init.status || 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...init.headers }
})
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const id = () => crypto.randomUUID().replace(/-/g, '')

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, env, url)
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Not allowed', { status: 405 })
      const [first] = url.pathname.split('/').filter(Boolean)
      if (first === 'studio') return page(env, url, '/studio')
      return await galleryPage(req, env, url, first)
    } catch (e) {
      if (e instanceof Bad) return json({ error: e.message, code: e.code }, { status: e.status })
      if (/UNIQUE.*galleries\.slug/.test(e.message)) return json({ error: 'Another gallery already uses that web address.' }, { status: 409 })
      console.error(e)
      return json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
    }
  }
}

async function page(env, url, file, meta, status = 200) {
  const res = await env.ASSETS.fetch(new URL(file, url.origin))
  let html = await res.text()
  if (meta) html = html.replace(/<title>.*?<\/title>/, () => meta)
  return new Response(html, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': CSP, 'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-cache' } })
}

async function galleryPage(req, env, url, slug) {
  const g = slugOk(slug) && await env.DB.prepare('SELECT * FROM galleries WHERE slug=?').bind(slug).first()
  if (!g || (!g.published && !await isAdmin(req, env))) return page(env, url, '/gallery', '<title>Gallery not found</title>', 404)
  let meta = `<title>${esc(g.title)} by NADTODO</title><meta property="og:title" content="${esc(g.title)}">`
  if (g.published && g.access === 'public' && g.cover) meta += `<meta property="og:image" content="${url.origin}/api/g/${g.slug}/cover?v=${g.cover}">`
  return page(env, url, '/gallery', meta)
}

const isAdmin = async (req, env) => verify(env.SESSION_SECRET, 'admin|' + await mac(env.SESSION_SECRET, env.ADMIN_PASSWORD || ''), cookies(req).studio)

async function limit(env, key, max, minutes) {
  const now = Date.now(), reset = now + minutes * 6e4
  const r = await env.DB.prepare(`INSERT INTO attempts(key,count,reset) VALUES(?1,1,?2) ON CONFLICT(key) DO UPDATE SET
    count=CASE WHEN reset<?3 THEN 1 ELSE count+1 END, reset=CASE WHEN reset<?3 THEN ?2 ELSE reset END RETURNING count`).bind(key, reset, now).first()
  if (r.count > max) throw new Bad('Too many tries. Please wait a few minutes and try again.', 429)
}
const ip = req => req.headers.get('CF-Connecting-IP') || 'local'

async function body(req) {
  if (!(req.headers.get('Content-Type') || '').includes('application/json')) throw new Bad('Unexpected request.', 415)
  try { const v = await req.json(); if (v && typeof v === 'object') return v } catch {}
  throw new Bad('Unexpected request.')
}

async function api(req, env, url) {
  const parts = url.pathname.split('/').slice(2), m = req.method
  if (m !== 'GET' && req.headers.get('Origin') !== url.origin) throw new Bad('Unexpected request.', 403)
  if (parts[0] === 'g') return publicApi(req, env, url, parts.slice(1))
  if (parts[0] !== 'studio') throw new Bad('Not found.', 404)
  if (parts[1] === 'login' && m === 'POST') {
    await limit(env, 'login:' + ip(req), 10, 15)
    const { password } = await body(req)
    if (!env.ADMIN_PASSWORD || !await same(env.SESSION_SECRET, String(password), env.ADMIN_PASSWORD)) throw new Bad('That password is not right.', 401)
    await env.DB.prepare('DELETE FROM attempts WHERE key=?').bind('login:' + ip(req)).run()
    const token = await sign(env.SESSION_SECRET, 'admin|' + await mac(env.SESSION_SECRET, env.ADMIN_PASSWORD), 14)
    return json({ ok: true }, { headers: { 'Set-Cookie': cookie(url, 'studio', token, { days: 14, strict: true }) } })
  }
  if (parts[1] === 'logout' && m === 'POST') return json({ ok: true }, { headers: { 'Set-Cookie': cookie(url, 'studio', '', { days: 0, strict: true }) } })
  if (!await isAdmin(req, env)) throw new Bad('Please log in.', 401, 'login')
  return studioApi(req, env, url, parts.slice(1))
}

// ---------- My Studio ----------
const savePages = (env, gid, list) => [
  env.DB.prepare('DELETE FROM pages WHERE gallery_id=?').bind(gid),
  ...list.map((p, i) => env.DB.prepare('INSERT INTO pages(gallery_id,folder,slug,title,position,hidden,photos) VALUES(?,?,?,?,?,?,?)')
    .bind(gid, p.folder, p.slug, p.title, i, p.hidden, JSON.stringify(p.photos)))
]

async function studioApi(req, env, url, [root, gid, sub]) {
  const m = req.method, db = env.DB
  if (root !== 'galleries') throw new Bad('Not found.', 404)
  if (!gid) {
    if (m === 'GET') {
      const { results } = await db.prepare(`SELECT id,slug,title,source,published,access,cover,photo_count,created_at,synced_at,
        (SELECT COUNT(*) FROM favourites f JOIN visitors v ON v.id=f.visitor_id WHERE v.gallery_id=g.id) AS favourites FROM galleries g ORDER BY created_at DESC`).all()
      return json(results)
    }
    if (m === 'POST') {
      const b = await body(req), g = id(), now = Date.now(), list = checkPages(b.pages)
      if (b.source !== 'mega') throw new Bad('Only MEGA folders are supported for now.')
      const count = list.reduce((a, p) => a + p.photos.length, 0)
      await db.batch([
        db.prepare('INSERT INTO galleries(id,slug,title,source,link,folder,photo_count,created_at,synced_at) VALUES(?,?,?,?,?,?,?,?,?)')
          .bind(g, gallerySlug(b.slug), text(b.title, 'Gallery name'), 'mega', text(b.link, 'Folder link', 500), text(b.folder, 'Folder', 40), count, now, now),
        ...savePages(env, g, list)
      ])
      return json({ id: g }, { status: 201 })
    }
    throw new Bad('Not found.', 404)
  }
  const g = await db.prepare('SELECT * FROM galleries WHERE id=?').bind(gid).first()
  if (!g) throw new Bad('That gallery no longer exists.', 404)

  if (!sub && m === 'GET') {
    const { results } = await db.prepare('SELECT folder,slug,title,hidden,photos FROM pages WHERE gallery_id=? ORDER BY position').bind(gid).all()
    return json(`{"gallery":${JSON.stringify(g)},"pages":${pagesJson(results)}}`)
  }
  if (!sub && m === 'PUT') {
    const b = await body(req), access = b.access === 'pin' ? 'pin' : 'public'
    const pin = access === 'pin' ? checkPin(b.pin) : null
    if (!Array.isArray(b.pages)) throw new Bad('The page list is missing.')
    const seen = new Set()
    const updates = b.pages.map((p, i) => {
      if (!slugOk(p.slug)) throw new Bad('Use only small letters, numbers and dashes in page addresses.')
      if (seen.has(p.slug)) throw new Bad(`Two pages use the address "${p.slug}".`)
      seen.add(p.slug)
      return db.prepare('UPDATE pages SET slug=?,title=?,hidden=?,position=? WHERE gallery_id=? AND folder=?').bind(p.slug, text(p.title, 'Page name'), p.hidden ? 1 : 0, i, gid, String(p.folder))
    })
    if (b.pages.length && b.pages.every(p => p.hidden)) throw new Bad('Keep at least one page visible.')
    await db.batch([
      db.prepare('UPDATE galleries SET title=?,slug=?,published=?,access=?,pin=?,downloads=? WHERE id=?')
        .bind(text(b.title, 'Gallery name'), gallerySlug(b.slug), b.published ? 1 : 0, access, pin, b.downloads ? 1 : 0, gid), ...updates
    ])
    return json({ ok: true })
  }
  if (!sub && m === 'DELETE') {
    await db.batch([
      db.prepare('DELETE FROM favourites WHERE visitor_id IN (SELECT id FROM visitors WHERE gallery_id=?)').bind(gid),
      ...['visitors', 'pages'].map(t => db.prepare(`DELETE FROM ${t} WHERE gallery_id=?`).bind(gid)),
      db.prepare('DELETE FROM galleries WHERE id=?').bind(gid)
    ])
    await env.COVERS.delete(gid)
    return json({ ok: true })
  }
  if (sub === 'shapes' && m === 'PUT') { // Photo sizes measured in the owner's browser, for photos added since the last visit.
    const { shapes } = await body(req), { results } = await db.prepare('SELECT folder,photos FROM pages WHERE gallery_id=?').bind(gid).all()
    const ok = v => Array.isArray(v) && v.length === 2 && v.every(n => Number.isInteger(n) && n > 0 && n <= 1e5), updates = []
    for (const r of results) {
      let hit = false
      const photos = JSON.parse(r.photos)
      for (const p of photos) if (!p.w && ok(shapes?.[p.id])) { [p.w, p.h] = shapes[p.id]; hit = true }
      if (hit) updates.push(db.prepare('UPDATE pages SET photos=? WHERE gallery_id=? AND folder=? AND photos=?').bind(JSON.stringify(photos), gid, r.folder, r.photos))
    }
    if (updates.length) await db.batch(updates)
    return json({ ok: true })
  }
  if (sub === 'cover' && m === 'PUT') {
    if (req.headers.get('Content-Type') !== 'image/jpeg') throw new Bad('The cover must be a JPEG image.')
    const data = await req.arrayBuffer()
    if (!data.byteLength || data.byteLength > 5e6) throw new Bad('That cover image is too large.')
    const v = String(Date.now())
    await env.COVERS.put(gid, data)
    await db.prepare('UPDATE galleries SET cover=? WHERE id=?').bind(v, gid).run()
    return json({ cover: v })
  }
  if (sub === 'cover' && m === 'GET') return coverResponse(env, gid)
  if (sub === 'favourites' && m === 'GET') {
    const { results } = await db.prepare('SELECT v.id,v.name,f.photo FROM visitors v JOIN favourites f ON f.visitor_id=v.id WHERE v.gallery_id=? ORDER BY v.created_at,f.created_at').bind(gid).all()
    return json(results)
  }
  throw new Bad('Not found.', 404)
}
// Photos are already JSON text in the database, so they are joined in without parsing them.
const pagesJson = rows => `[${rows.map(({ photos, ...p }) => `${JSON.stringify(p).slice(0, -1)},"photos":${photos}}`).join(',')}]`

async function coverResponse(env, gid) {
  const data = await env.COVERS.get(gid, 'stream')
  if (!data) throw new Bad('No cover yet.', 404)
  return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000', 'X-Content-Type-Options': 'nosniff' } })
}

// ---------- Client galleries ----------
async function publicApi(req, env, url, [slug, sub]) {
  const m = req.method, db = env.DB
  const g = slugOk(slug) && await db.prepare('SELECT * FROM galleries WHERE slug=?').bind(slug).first()
  const admin = g && await isAdmin(req, env)
  if (!g || (!g.published && !admin)) throw new Bad('This gallery is not available.', 404)
  const jar = cookies(req), scope = `gallery|${g.id}|${g.pin}`

  if (sub === 'unlock' && m === 'POST') {
    await limit(env, `pin:${g.id}:${ip(req)}`, 8, 15)
    await limit(env, `pin:${g.id}`, 200, 60)
    const b = await body(req)
    if (g.access === 'pin' && !await same(env.SESSION_SECRET, String(b.pin), g.pin)) throw new Bad('That PIN is not right.', 401)
    return json({ ok: true }, { headers: { 'Set-Cookie': cookie(url, 'g_' + g.id, await sign(env.SESSION_SECRET, scope, 30)) } })
  }
  if (g.access === 'pin' && !admin && !await verify(env.SESSION_SECRET, scope, jar['g_' + g.id])) {
    if (!sub && m === 'GET') return json({ locked: true, title: g.title })
    throw new Bad('Please enter the PIN.', 401, 'locked')
  }
  if (!sub && m === 'GET') {
    const { results } = await db.prepare("SELECT slug,title,photos FROM pages WHERE gallery_id=? AND hidden=0 AND photos<>'[]' ORDER BY position").bind(g.id).all()
    const info = { slug: g.slug, title: g.title, source: g.source, folder: g.folder, downloads: !!g.downloads, cover: g.cover, draft: !g.published, version: g.synced_at, owner: admin ? g.id : undefined }
    return json(`{"gallery":${JSON.stringify(info)},"pages":${pagesJson(results)}}`)
  }
  if (sub === 'live' && m === 'GET') {
    // If MEGA cannot answer, visitors keep the last known gallery.
    try { return json(await refresh(env, g)) } catch (e) { console.warn('Folder check failed:', e.message); return json({ version: g.synced_at, more: false, error: admin ? e.message : undefined }) }
  }
  if (sub === 'cover' && m === 'GET') return coverResponse(env, g.id)
  if (sub === 'favourites') {
    const vid = jar['v_' + g.id] || ''
    const visitor = vid && await db.prepare('SELECT id,name FROM visitors WHERE id=? AND gallery_id=?').bind(vid, g.id).first()
    if (m === 'GET') {
      if (!visitor) return json({ photos: [] })
      const { results } = await db.prepare('SELECT photo FROM favourites WHERE visitor_id=?').bind(visitor.id).all()
      return json({ name: visitor.name, photos: results.map(r => r.photo) })
    }
    if (m === 'POST') {
      const b = await body(req), headers = {}
      if (typeof b.photo !== 'string' || !/^[\w-]{1,64}$/.test(b.photo)) throw new Bad('That photo is not valid.')
      const known = await db.prepare('SELECT 1 FROM pages WHERE gallery_id=? AND hidden=0 AND instr(photos,?)>0').bind(g.id, `"id":"${b.photo}"`).first()
      if (!known) throw new Bad('That photo is not in this gallery.', 404)
      let who = visitor?.id
      if (!who) {
        if (!b.name) throw new Bad('Please add your name first.', 400, 'name')
        await limit(env, `visitor:${g.id}:${ip(req)}`, 20, 60)
        who = id()
        await db.prepare('INSERT INTO visitors(id,gallery_id,name,created_at) VALUES(?,?,?,?)').bind(who, g.id, text(b.name, 'Your name', 80), Date.now()).run()
        headers['Set-Cookie'] = cookie(url, 'v_' + g.id, who, { days: 365 })
      }
      if (b.on) await db.prepare('INSERT OR IGNORE INTO favourites VALUES(?,?,?)').bind(who, b.photo, Date.now()).run()
      else await db.prepare('DELETE FROM favourites WHERE visitor_id=? AND photo=?').bind(who, b.photo).run()
      return json({ ok: true }, { headers })
    }
  }
  throw new Bad('Not found.', 404)
}
