export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue
    if (k === 'style') Object.assign(el.style, v)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v)
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v
    else el.setAttribute(k === 'className' ? 'class' : k, v === true ? '' : v)
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false))
  return el
}
const paths = {
  grip: 'M4 8h16M4 12h16M4 16h16',
  heart: 'M12 20.5 4.2 12.7a5 5 0 0 1 7.1-7.1l.7.7.7-.7a5 5 0 0 1 7.1 7.1z', download: 'M12 3v13m-5-5 5 5 5-5M5 21h14',
  share: 'M14 5l7 6-7 6v-4c-6 0-9 2-11 6 0-7 4-10 11-10z', play: 'M6 4l14 8-14 8z', more: 'M12 5h.01M12 12h.01M12 19h.01',
  back: 'M20 12H4m7-7-7 7 7 7', left: 'M15 4l-8 8 8 8', right: 'M9 4l8 8-8 8', close: 'M5 5l14 14M19 5 5 19', pause: 'M8 5v14M16 5v14', up: 'M12 19V5m-6 6 6-6 6 6', down: 'M12 5v14m-6-6 6 6 6-6'
}
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon icon-' + name); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', paths[name]); s.append(p)
  return s
}
export const iconBtn = (name, label, onClick, props) => h('button', { type: 'button', className: 'icon-btn', 'aria-label': label, title: label, onClick, ...props }, icon(name))
export async function api(path, method = 'GET', data) {
  let res
  try { res = await fetch('/api/' + path, { method, headers: data ? { 'Content-Type': 'application/json' } : {}, body: data && JSON.stringify(data) }) }
  catch { throw new Error('No connection. Check your internet and try again.') }
  const out = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong.'), { status: res.status, code: out.code })
  return out
}
export function dialog(title, ...content) {
  const d = h('dialog', { 'aria-label': title }, h('div', { className: 'dialog-head' }, h('h2', {}, title), iconBtn('close', 'Close', () => d.close())), ...content)
  d.addEventListener('close', () => d.remove())
  d.addEventListener('click', e => { if (e.target === d) d.close() })
  document.body.append(d); d.showModal()
  return d
}
let timer
export function toast(msg) {
  document.querySelector('.toast')?.remove()
  const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body
  const t = h('div', { className: 'toast', role: 'status' }, msg)
  host.append(t); clearTimeout(timer); timer = setTimeout(() => t.remove(), 4000)
}
export async function copy(text, done = 'Link copied') {
  try { await navigator.clipboard.writeText(text); toast(done) } catch { dialog('Copy this', h('p', { className: 'copy-text' }, text)) }
}
export const size = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB'
export const photos = n => `${n} ${n === 1 ? 'photo' : 'photos'}`
export async function pool(items, limit, fn) { const it = items.entries(); await Promise.all(Array.from({ length: limit }, async () => { for (const [i, x] of it) await fn(x, i) })) }
export function save(blob, name) { const url = URL.createObjectURL(blob), a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 6e4) }
