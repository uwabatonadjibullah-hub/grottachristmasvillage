export const RESERVED = new Set(['studio', 'api', 'gallery', 'index', 'js', 'css', 'fonts', 'favicon', 'robots', 'admin', 'login'])
export class Bad extends Error { constructor(message, status = 400, code) { super(message); this.status = status; this.code = code } }

export const slugOk = s => typeof s === 'string' && s.length <= 60 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)
export function gallerySlug(s) {
  if (!slugOk(s)) throw new Bad('Use only small letters, numbers and dashes in the web address.')
  if (RESERVED.has(s)) throw new Bad(`"${s}" is used by the app. Choose another web address.`)
  return s
}
export function text(v, label, max = 120) {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s) throw new Bad(`${label} is missing.`)
  if (s.length > max) throw new Bad(`${label} is too long.`)
  return s
}
export function pin(v) {
  if (typeof v !== 'string' || !/^\d{4,8}$/.test(v)) throw new Bad('The PIN must be 4 to 8 numbers.')
  return v
}
const b64 = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)
const attr = v => v == null || (typeof v === 'string' && /^\d+\*[\w-]{11}$/.test(v))
const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max

// Pages found in the shared folder: [{ folder, slug, title, photos: [{ id, n, k, t, p, s, w, h }] }]
export function pages(list) {
  if (!Array.isArray(list) || !list.length || list.length > 200) throw new Bad('No photos were found in that folder.')
  const slugs = new Set(), folders = new Set()
  return list.map(p => {
    if (!b64(p?.folder) || folders.has(p.folder)) throw new Bad('The folder list is not valid.')
    folders.add(p.folder)
    if (!slugOk(p.slug)) throw new Bad('A page has a web address that is not valid.')
    if (slugs.has(p.slug)) throw new Bad(`Two pages use the address "${p.slug}".`)
    slugs.add(p.slug)
    if (!Array.isArray(p.photos)) throw new Bad('The photo list is not valid.')
    const photos = p.photos.map(x => {
      if (!b64(x.id) || !b64(x.k) || !attr(x.t) || !attr(x.p) || !int(x.s, 1e12) || !int(x.w, 1e5) || !int(x.h, 1e5) || typeof x.n !== 'string') throw new Bad('A photo entry is not valid.')
      return { id: x.id, n: x.n.slice(0, 200), k: x.k, t: x.t ?? null, p: x.p ?? null, s: x.s, w: x.w || 3, h: x.h || 2 }
    })
    return { folder: p.folder, slug: p.slug, title: text(p.title, 'Page name'), hidden: p.hidden ? 1 : 0, photos }
  })
}
