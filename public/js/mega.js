// Reads shared MEGA folders straight from MEGA. Decryption happens on this device.
const API = 'https://g.api.mega.co.nz/cs'
const wait = ms => new Promise(r => setTimeout(r, ms))
export const fromB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
export const toB64 = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function parseLink(link) {
  const s = String(link).trim()
  const m = s.match(/^https?:\/\/mega\.(?:nz|io|co\.nz)\/folder\/([\w-]{8})#([\w-]{22})(?:\/folder\/([\w-]{8}))?/) || s.match(/^https?:\/\/mega\.(?:nz|co\.nz)\/#F!([\w-]{8})!([\w-]{22})(?:!([\w-]{8}))?/)
  return m ? { folder: m[1], key: m[2], sub: m[3] || null } : null
}

const errors = { [-2]: 'That MEGA link is not valid.', [-9]: 'MEGA cannot find that folder. Check that it is still shared.', [-11]: 'MEGA says this folder is not shared.', [-16]: 'MEGA has blocked this folder.', [-17]: 'MEGA\'s download limit has been reached. Please try again later.', [-18]: 'MEGA is busy. Please try again soon.' }
export const fail = code => Object.assign(new Error(errors[code] || `MEGA could not answer (${code}).`), { code })

let seq
export async function call(folder, commands, { tries: max = 6, timeout = 20000 } = {}) {
  seq ??= Math.floor(Math.random() * 1e9)
  for (let tries = 0; ; tries++) {
    let out
    try {
      const res = await fetch(`${API}?id=${seq++}&n=${folder}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(commands), signal: AbortSignal.timeout(timeout) })
      out = res.ok ? await res.json() : -3
    } catch { out = -3 }
    if (Array.isArray(out) && out[0] !== -3) return out
    const code = Array.isArray(out) ? out[0] : out
    if (code !== -3 || tries >= max - 1) throw fail(code === -3 ? -18 : code)
    await wait(400 * 2 ** tries)
  }
}

// WebCrypto only offers padded CBC, so a valid padding block is added before decrypting.
export async function cbc(key, data) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt', 'decrypt'])
  const pad = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: data.slice(-16) }, k, new Uint8Array(0)))
  const all = new Uint8Array(data.length + 16)
  all.set(data); all.set(pad, data.length)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, k, all))
}
export async function ecb(key, data) {
  const out = await cbc(key, data)
  for (let i = 16; i < out.length; i++) out[i] ^= data[i - 16]
  return out
}
export const fold = k => k.length === 32 ? k.slice(0, 16).map((b, i) => b ^ k[i + 16]) : k

async function readNode(n, master, root) {
  const parts = String(n.k || '').split('/').map(p => p.split(':'))
  const enc = (parts.find(p => p[0] === root) || parts[0] || [])[1]
  if (!enc) return null
  const key = await ecb(master, fromB64(enc))
  const raw = new TextDecoder().decode(await cbc(fold(key), fromB64(n.a)))
  if (!raw.startsWith('MEGA{')) return null
  return { key, name: JSON.parse(raw.slice(4).replace(/\0+$/, '')).n || 'Untitled' }
}

export const IMAGE = /\.(jpe?g|png|webp|gif|heic|heif|tiff?|avif)$/i
export const order = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
export const slugify = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'page'
// The width and height are 0 until the photo has been measured.
export function photoOf(n, { key, name }) {
  const fa = t => { const m = (n.fa || '').split('/').find(x => new RegExp(`^\\d+:${t}\\*`).test(x)); return m ? m.replace(`:${t}*`, '*') : null }
  return { id: n.h, n: name.slice(0, 200), k: toB64(key), t: fa(0), p: fa(1), s: n.s, w: 0, h: 0 }
}

// Returns { folder, name, pages: [{ folder, name, photos }], skipped }
export async function readFolder(link) {
  const l = parseLink(link)
  if (!l) throw new Error('Paste a full MEGA folder link, including the part after #.')
  const [tree] = await call(l.folder, [{ a: 'f', c: 1, ca: 1, r: 1 }])
  if (typeof tree === 'number') throw fail(tree)
  const share = tree.f[0].h, rootId = l.sub || share, master = fromB64(l.key)
  const nodes = (await Promise.all(tree.f.map(async n => { try { const d = await readNode(n, master, share); return d && { ...n, ...d } } catch { return null } }))).filter(Boolean)
  const byId = new Map(nodes.map(n => [n.h, n])), root = byId.get(rootId)
  if (!root) throw new Error('That link\'s key does not open the folder. Copy the full link again.')
  const pages = new Map(), seen = { skipped: 0 }
  // Photos in deeper folders belong to the first-level folder above them.
  const pageOf = n => { let last = root, p = n; const path = []; while (p && p.h !== rootId) { path.push(p); p = byId.get(p.p) } if (!p) return null; const top = path.at(-1); return top && top.t === 1 ? top : last }
  for (const n of nodes) {
    if (n.t !== 0) continue
    const top = pageOf(n)
    if (!top) continue
    if (!IMAGE.test(n.name)) { seen.skipped++; continue }
    if (!pages.has(top.h)) pages.set(top.h, { folder: top.h, name: top.name, root: top === root, photos: [] })
    pages.get(top.h).photos.push(photoOf(n, n))
  }
  const list = [...pages.values()].sort((a, b) => b.root - a.root || order.compare(a.name, b.name))
  list.forEach(p => p.photos.sort((a, b) => order.compare(a.n, b.n)))
  return { folder: l.folder, name: root.name, pages: list, skipped: seen.skipped }
}

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif' }
const canShow = p => TYPES[p.n.split('.').pop().toLowerCase()]

export class Mega {
  constructor(folder) { this.folder = folder; this.urls = new Map(); this.queues = new Map() }

  // Small images MEGA already made: 'p' is about 1024px, 't' is a 240px square.
  image(photo, size = 'p') {
    const ref = photo[size]
    if (!ref) return canShow(photo) ? this.original(photo) : Promise.reject(new Error('No preview'))
    const [group, handle] = ref.split('*'), q = `${size}${group}`
    return new Promise((resolve, reject) => {
      if (!this.queues.has(q)) { this.queues.set(q, []); setTimeout(() => this.flush(q, group, size), 30) }
      this.queues.get(q).push({ handle, photo, resolve, reject })
    })
  }
  flush(q, group, size) {
    const jobs = this.queues.get(q); this.queues.delete(q)
    for (let i = 0; i < jobs.length; i += 6) this.fetchImages(q, jobs.slice(i, i + 6), size)
  }
  url(q, handle, fresh) {
    const old = this.urls.get(q)
    if (!fresh && old && Date.now() - old.at < 6e5) return old.url
    const url = call(this.folder, [{ a: 'ufa', fah: handle, ssl: 2, r: 1 }]).then(([r]) => { if (!r?.p) throw fail(r); return r.p })
    this.urls.set(q, { url, at: Date.now() })
    url.catch(() => this.urls.delete(q))
    return url
  }
  async fetchImages(q, jobs, size) {
    const waiting = new Map()
    for (const j of jobs) waiting.set(j.handle, [...(waiting.get(j.handle) || []), j])
    let error
    for (let tries = 0; tries < 4 && waiting.size; tries++) {
      try {
        const handles = [...waiting.keys()], base = await this.url(q, handles[0], tries > 0)
        const post = new Uint8Array(handles.length * 8)
        handles.forEach((h, i) => post.set(fromB64(h), i * 8))
        const res = await fetch(`${base}/${size === 'p' ? 1 : 0}`, { method: 'POST', body: post, signal: AbortSignal.timeout(6000 * (tries + 1)) })
        if (!res.ok) throw fail(res.status === 509 ? -17 : -18)
        const data = new Uint8Array(await res.arrayBuffer()), view = new DataView(data.buffer)
        for (let at = 0; at + 12 <= data.length;) {
          const handle = toB64(data.slice(at, at + 8)), len = view.getUint32(at + 8, true), part = data.slice(at + 12, at + 12 + len)
          at += 12 + len
          const list = waiting.get(handle)
          if (!list || part.length < len || !len) continue
          waiting.delete(handle)
          for (const j of list) cbc(fold(fromB64(j.photo.k)), part.slice(0, len - len % 16)).then(b => j.resolve(new Blob([b], { type: b[0] === 0x52 ? 'image/webp' : 'image/jpeg' })), j.reject)
        }
      } catch (e) { error = e; console.warn('MEGA preview retry:', e.message); if (e.code === -17) break; await wait(300 * (tries + 1)) }
    }
    for (const list of waiting.values()) for (const j of list) j.reject(error || new Error('Preview not available'))
  }

  // The full file, exactly as it was uploaded.
  async original(photo, signal) {
    let error
    for (let tries = 0; tries < 3; tries++) {
      try {
        const [r] = await call(this.folder, [{ a: 'g', g: 1, n: photo.id, ssl: 2 }])
        if (typeof r === 'number' || !r.g) throw fail(typeof r === 'number' ? r : r.e || -18)
        const res = await fetch(r.g, { signal })
        if (!res.ok) throw fail(res.status === 509 ? -17 : -18)
        const data = await res.arrayBuffer()
        if (data.byteLength !== photo.s) throw new Error('The download was cut short.')
        const full = fromB64(photo.k), counter = new Uint8Array(16)
        counter.set(full.slice(16, 24))
        const key = await crypto.subtle.importKey('raw', fold(full), 'AES-CTR', false, ['decrypt'])
        return new Blob([await crypto.subtle.decrypt({ name: 'AES-CTR', counter, length: 64 }, key, data)], { type: canShow(photo) || 'application/octet-stream' })
      } catch (e) { if (signal?.aborted || [-17, -9, -11, -16].includes(e.code)) throw e; error = e; await wait(600 * (tries + 1)) }
    }
    throw error
  }
}
