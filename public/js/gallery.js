import { h, icon, iconBtn, api, dialog, toast, copy, size, photos as count, pool, save } from './dom.js'
import { Mega } from './mega.js'
import { Zip } from './zip.js'

const app = document.getElementById('app')
const [slug, wanted] = location.pathname.split('/').filter(Boolean)
const PART = 1.2e9 // Each ZIP stays below this so phones and older browsers can save it.
let g, pages, source, favs = new Set(), sections = [], startSlug, visible = 0

boot()
async function boot() {
  try {
    const data = await api('g/' + slug)
    if (data.locked) return gate(data.title)
    g = data.gallery
    pages = data.pages
    source = new Mega(g.folder)
    api(`g/${slug}/favourites`).then(f => { favs = new Set(f.photos); document.querySelectorAll('.tile').forEach(t => markTile(t)) }).catch(() => {})
    shapes()
    show()
    freshen()
  } catch (e) {
    app.replaceChildren(h('div', { className: 'gate' }, h('h1', {}, e.status === 404 ? 'Gallery not found' : 'Could not open'), h('p', { className: 'soft' }, e.status === 404 ? 'Check the link, or ask NADTODO for a new one.' : e.message)))
  }
}

// Photos added to the folder since the owner last looked have no size yet, so 3:2 is used until they load.
const shapes = () => pages.forEach(p => p.photos.forEach(x => { if (!x.w) { x.w = 3; x.h = 2; x.guess = true } }))
async function measured(p) {
  const i = new Image(); i.src = await preview(p); await i.decode()
  if (p.guess) { p.w = i.naturalWidth; p.h = i.naturalHeight; p.guess = false; sections.forEach(s => { if (s.page.photos.includes(p)) s.width = 0 }); relayout() }
  return i
}
// The page opens with the saved list at once, then the shared folder is checked and any change is shown.
async function freshen() {
  try {
    let r, n = 0
    do r = await api(`g/${slug}/live`); while (r.more && ++n < 60)
    if (r.version !== g.version) {
      const data = await api('g/' + slug)
      if (data.locked) return
      g = data.gallery; pages = data.pages; shapes(); show(true)
    }
    const todo = g.owner ? pages.flatMap(p => p.photos).filter(p => p.guess) : [], sizes = {}
    if (!todo.length) return
    await pool(todo, 6, async p => { try { await measured(p); sizes[p.id] = [p.w, p.h] } catch {} })
    await api(`studio/galleries/${g.owner}/shapes`, 'PUT', { shapes: sizes })
  } catch (e) { console.warn('Folder check:', e.message) }
}

function gate(title) {
  const err = h('p', { className: 'error', role: 'alert' }), input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '8', 'aria-label': 'PIN', required: true })
  const btn = h('button', { className: 'btn solid' }, 'Open gallery')
  app.replaceChildren(h('div', { className: 'gate' }, h('h1', {}, title), h('p', { className: 'soft' }, 'Enter the PIN you were given.'),
    h('form', { onSubmit: async e => { e.preventDefault(); btn.disabled = true; err.textContent = ''; try { await api(`g/${slug}/unlock`, 'POST', { pin: input.value }); await boot() } catch (x) { err.textContent = x.message; btn.disabled = false; input.select() } } }, input, err, btn)))
  input.focus()
}

// ---------- Page ----------
const single = () => pages.length < 2
const url = (page, photo) => `/${g.slug}${page && !single() ? '/' + page.slug : ''}${photo ? '?photo=' + photo.id : ''}`
let grid, more, tabs, nav, coverImg

function show(again) {
  const y = scrollY, was = location.pathname.split('/')[2], opened = sections.length
  if (!again) coverImg = g.cover && h('img', { src: `/api/g/${slug}/cover?v=${g.cover}`, alt: '', onLoad: e => e.target.classList.add('ready') })
  tabs = h('nav', { className: 'tabs', 'aria-label': 'Pages' }, single() ? [] : pages.map((p, i) => h('a', { href: url(p), onClick: e => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); history.pushState({}, '', url(p)); open(i) } }, p.title)))
  nav = h('div', { className: 'nav' },
    h('div', { className: 'nav-title' }, h('h2', {}, g.title), h('p', {}, 'NADTODO')),
    !single() && tabs,
    h('div', { className: 'tools' },
      iconBtn('heart', 'My favourites', showFavs), g.downloads && iconBtn('download', 'Download', () => downloadMenu(), { className: 'icon-btn wide' }),
      iconBtn('share', 'Share gallery', () => share(), { className: 'icon-btn wide' }), iconBtn('play', 'Slideshow', slideshow, { className: 'icon-btn wide' }),
      iconBtn('more', 'More', moreMenu, { className: 'icon-btn menu-btn' })))
  if (!single() && matchMedia('(max-width:979px)').matches) nav.append(tabs)
  matchMedia('(max-width:979px)').addEventListener('change', e => { if (!single()) e.matches ? nav.append(tabs) : nav.children[0].after(tabs) })
  grid = h('main', {}); more = h('div', { className: 'more' })
  app.replaceChildren(
    g.draft ? h('div', { className: 'notice' }, 'Draft preview. Only you can see this.') : '',
    h('header', { className: 'cover' }, coverImg, h('div', { className: 'cover-text' }, h('h1', {}, g.title), h('button', { className: 'btn', onClick: () => toMenu(true) }, 'View gallery')), h('div', { className: 'brand' }, 'NADTODO')),
    nav, grid, more, h('footer', { className: 'foot' }, 'NADTODO'))
  sections = []; visible = 0
  if (!pages.length) return grid.append(h('p', { className: 'more soft' }, 'Photos will appear here soon.'))
  const first = again && startSlug || wanted, at = Math.max(0, pages.findIndex(p => p.slug === first))
  open(at, false)
  if (again) {
    for (let i = 1; i < opened && at + i < pages.length; i++) addSection(at + i)
    const now = pages.findIndex(p => p.slug === was)
    if (now >= 0) setTab(now); else if (was) history.replaceState({}, '', url(pages[at]))
    return scrollTo({ top: y, behavior: 'instant' })
  }
  const pid = new URLSearchParams(location.search).get('photo')
  if (pid) { const i = pages.findIndex(p => p.photos.some(x => x.id === pid)); if (i >= 0) { if (i !== at) open(i, false); viewer(pages[i].photos, pages[i].photos.findIndex(x => x.id === pid)) } }
  else if (wanted) toMenu(false)
}
const toMenu = smooth => { const y = grid.offsetTop - nav.offsetHeight; scrollTo({ top: y, behavior: smooth && !matchMedia('(prefers-reduced-motion:reduce)').matches ? 'smooth' : 'instant' }) }

function open(i, jump = true) {
  startSlug = pages[i].slug; sections = []; grid.replaceChildren()
  addSection(i); setTab(i)
  if (jump) toMenu(false)
}
function addSection(i) {
  const p = pages[i], box = h('div', { className: 'grid' })
  const s = { i, page: p, box, el: h('section', { 'aria-label': p.title }, sections.length ? h('h3', { className: 'section-title' }, p.title) : null, box) }
  s.tiles = p.photos.map((photo, n) => tile(p, photo, n))
  box.append(...s.tiles); sections.push(s); grid.append(s.el)
  layout(s); s.tiles.forEach(t => seen.observe(t))
  const next = pages[i + 1]
  more.replaceChildren(...(next ? [h('p', { className: 'soft' }, `Next: ${next.title}`), h('button', { className: 'btn', onClick: () => addSection(i + 1) }, 'Load more')]
    : single() ? [] : [h('button', { className: 'btn', onClick: () => toMenu(true) }, 'Back to top')]))
}
function setTab(i) {
  if (single()) return
  visible = i
  ;[...tabs.children].forEach((a, n) => n === i ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'))
  const a = tabs.children[i]
  tabs.scrollTo({ left: a.offsetLeft - tabs.offsetLeft - tabs.clientWidth / 2 + a.offsetWidth / 2 })
}

function layout(s) {
  const w = innerWidth, cols = w < 900 ? 2 : w < 1200 ? 3 : w < 1700 ? 4 : 5, gap = w < 600 ? 4 : 6
  const full = s.box.clientWidth, edge = w < 600 ? gap / 2 : gap / 2, cw = (full - edge * 2 - gap * (cols - 1)) / cols, tops = Array(cols).fill(0)
  s.width = full
  s.page.photos.forEach((p, i) => {
    const c = tops.indexOf(Math.min(...tops)), height = Math.round(cw * p.h / p.w)
    Object.assign(s.tiles[i].style, { width: cw + 'px', height: height + 'px', transform: `translate(${edge + c * (cw + gap)}px,${tops[c]}px)` })
    tops[c] += height + gap
  })
  s.box.style.height = Math.max(0, ...tops) + 'px'
}
let raf
function relayout() { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => sections.forEach(s => s.box.clientWidth !== s.width && layout(s))) }
new ResizeObserver(relayout).observe(document.body)

let last = 0
addEventListener('scroll', () => {
  if (!nav) return
  const y = scrollY, menuAt = grid.offsetTop - nav.offsetHeight
  if (Math.abs(y - last) > 6) { nav.classList.toggle('away', y > menuAt + 80 && y > last); last = y }
  const s = sections.findLast(s => s.el.getBoundingClientRect().top < innerHeight / 3) || sections[0]
  if (s && s.i !== visible) { setTab(s.i); history.replaceState({}, '', url(s.page)) }
}, { passive: true })
addEventListener('popstate', () => { if (!pages?.length) return; document.querySelector('.viewer')?.close(); const i = Math.max(0, pages.findIndex(p => p.slug === location.pathname.split('/')[2])); if (i !== visible) open(i) })

// ---------- Photos ----------
const urls = new Map()
function preview(p) {
  if (!urls.has(p.id)) { const u = source.image(p).then(b => URL.createObjectURL(b)); urls.set(p.id, u); u.catch(() => urls.delete(p.id)) }
  return urls.get(p.id)
}
const seen = new IntersectionObserver(list => list.forEach(async ({ isIntersecting, target }) => {
  if (!isIntersecting) return
  seen.unobserve(target)
  try { const src = await preview(target.photo); if (target.photo.guess) await measured(target.photo); target.querySelector('.open').append(h('img', { src, alt: target.photo.n })) }
  catch { setTimeout(() => target.isConnected && (target.tries = (target.tries || 0) + 1) < 4 && seen.observe(target), 5000) }
}), { rootMargin: '900px 0px' })

function tile(page, photo, n) {
  const t = h('div', { className: 'tile' }, h('button', { type: 'button', className: 'open', 'aria-label': 'Open ' + photo.n, onClick: () => viewer(page.photos, n) }),
    h('div', { className: 'actions' }, iconBtn('heart', 'Favourite', () => favourite(photo), { className: 'icon-btn fav' }), g.downloads && iconBtn('download', 'Download photo', () => downloadOne(photo)), iconBtn('share', 'Share photo', () => share(page, photo))))
  t.photo = photo; markTile(t)
  return t
}
function markTile(t) {
  const on = favs.has(t.photo.id)
  t.querySelector('.fav').classList.toggle('on', on); t.querySelector('.fav').setAttribute('aria-pressed', on)
  t.querySelector('.mark')?.remove()
  if (on) t.append(h('span', { className: 'mark' }, icon('heart')))
}

async function favourite(photo, name) {
  const on = !favs.has(photo.id)
  const set = v => { v ? favs.add(photo.id) : favs.delete(photo.id); document.querySelectorAll('.tile').forEach(t => t.photo === photo && markTile(t)); document.dispatchEvent(new Event('favs')) }
  set(on)
  try { await api(`g/${slug}/favourites`, 'POST', { photo: photo.id, on, name }) }
  catch (e) { set(!on); if (e.code === 'name') return askName(photo); toast(e.message); throw e }
}
function askName(photo) {
  const input = h('input', { type: 'text', maxlength: '80', required: true, autocomplete: 'name', id: 'who' })
  const d = dialog('Save your favourites', h('form', { className: 'stack', onSubmit: async e => { e.preventDefault(); try { await favourite(photo, input.value); d.close(); toast('Added to your favourites') } catch {} } },
    h('p', { className: 'soft' }, 'NADTODO will see your name next to the photos you pick.'), h('label', { for: 'who' }, 'Your name'), input, h('button', { className: 'btn solid' }, 'Save')))
  input.focus()
}
const favPhotos = () => pages.flatMap(p => p.photos).filter(p => favs.has(p.id))
function showFavs() {
  const list = favPhotos()
  if (!list.length) return dialog('My favourites', h('p', { className: 'soft' }, 'Tap the heart on any photo and it will be saved here.'))
  const d = dialog('My favourites', h('p', { className: 'soft' }, count(list.length) + ' chosen'), h('div', { className: 'menu' },
    h('button', { onClick: () => { d.close(); viewer(list, 0) } }, 'View them'), g.downloads && h('button', { onClick: () => { d.close(); downloadMenu() } }, 'Download them')))
}
function moreMenu() {
  const go = f => () => { d.close(); f() }
  const d = dialog(g.title, h('div', { className: 'menu' }, g.downloads && h('button', { onClick: go(() => downloadMenu()) }, 'Download'), h('button', { onClick: go(() => share()) }, 'Share'), h('button', { onClick: go(slideshow) }, 'Slideshow')))
}
async function share(page, photo) {
  const link = location.origin + url(page, photo)
  if (navigator.share && matchMedia('(hover:none)').matches) { try { await navigator.share({ title: g.title, url: link }) } catch {} } else copy(link)
}
const slideshow = () => viewer(sections.flatMap(s => s.page.photos), 0, true)

// ---------- Full size view ----------
const swaps = new Map() // Sharper copies made from the original, kept for the last few photos only.
function viewer(list, at, playing = false) {
  if (!list.length) return
  let timer, ctl, moved, x0
  const stage = h('div', { className: 'stage' }), name = h('p', { className: 'name' })
  const heart = iconBtn('heart', 'Favourite', () => favourite(list[at]).catch(() => {})), play = iconBtn('play', 'Slideshow', () => setPlay(!playing))
  const pageOf = p => pages.find(x => x.photos.some(y => y.id === p.id))
  const d = h('dialog', { className: 'viewer', 'aria-label': 'Photo' },
    h('button', { type: 'button', className: 'arrow prev', 'aria-label': 'Previous photo', onClick: () => !moved && go(-1) }, icon('left')), h('button', { type: 'button', className: 'arrow next', 'aria-label': 'Next photo', onClick: () => !moved && go(1) }, icon('right')),
    stage, name, h('div', { className: 'bar' }, iconBtn('back', 'Back to gallery', () => d.close()), heart, g.downloads && iconBtn('download', 'Download photo', () => downloadOne(list[at])), iconBtn('share', 'Share photo', () => share(pageOf(list[at]), list[at])), play))
  const setPlay = v => { playing = v; play.replaceChildren(icon(v ? 'pause' : 'play')); play.setAttribute('aria-label', v ? 'Pause slideshow' : 'Slideshow'); clearTimeout(timer); if (v) timer = setTimeout(() => go(1), 4000) }
  const go = n => { at = (at + n + list.length) % list.length; draw() }
  const mark = () => heart.classList.toggle('on', favs.has(list[at].id))
  async function draw() {
    const p = list[at], now = at, isNow = () => at === now && d.isConnected
    name.textContent = p.n; mark(); ctl?.abort(); ctl = new AbortController()
    const signal = ctl.signal
    if (playing) setPlay(true)
    try {
      const src = swaps.get(p.id) || await preview(p)
      if (!isNow()) return
      stage.replaceChildren(h('img', { src, alt: p.n }))
      for (const n of [1, -1]) preview(list[(at + n + list.length) % list.length]).catch(() => {})
      // Big screens need more than the 1024px preview, so the original replaces it after a pause.
      const need = Math.min(stage.clientWidth, stage.clientHeight * p.w / p.h) * devicePixelRatio
      if (playing || swaps.has(p.id) || innerWidth < 900 || need < 1200) return
      await new Promise(r => setTimeout(r, 700))
      if (!isNow() || signal.aborted) return
      const sharp = URL.createObjectURL(await source.original(p, signal)), img = h('img', { src: sharp, alt: p.n })
      await img.decode(); swaps.set(p.id, sharp)
      if (swaps.size > 6) { const [k, v] = swaps.entries().next().value; swaps.delete(k); URL.revokeObjectURL(v) }
      if (isNow()) stage.replaceChildren(img)
    } catch (e) { if (isNow() && !stage.firstChild) stage.replaceChildren(h('p', { className: 'soft' }, 'This photo could not be loaded. ' + e.message)) }
  }
  d.addEventListener('keydown', e => { const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (n && e.target.closest('dialog') === d) { e.preventDefault(); go(n) } })
  d.addEventListener('pointerdown', e => { x0 = e.isPrimary ? e.clientX : null; moved = false })
  d.addEventListener('touchend', e => { if (x0 == null || e.touches.length || visualViewport.scale > 1.05) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) { moved = true; go(dx < 0 ? 1 : -1); setTimeout(() => moved = false, 400) } else { moved = true; setTimeout(() => moved = false, 400) } })
  document.addEventListener('favs', mark)
  d.addEventListener('close', () => { clearTimeout(timer); ctl?.abort(); document.removeEventListener('favs', mark); d.remove() })
  document.body.append(d); d.showModal(); setPlay(playing); draw()
}

// ---------- Downloads ----------
async function downloadOne(p) {
  toast(`Downloading ${p.n}…`)
  try { save(await source.original(p), p.n); toast('Photo saved') } catch (e) { toast(e.message) }
}
function split(items) {
  const parts = [[]]; let total = 0
  for (const x of items) { if (total + x.photo.s > PART && parts.at(-1).length) { parts.push([]); total = 0 } parts.at(-1).push(x); total += x.photo.s }
  return parts
}
function downloadMenu() {
  const inPage = p => p.photos.map(photo => ({ photo, path: photo.n })), page = pages[visible] || pages[0]
  if (!page) return toast('There are no photos yet.')
  const all = pages.flatMap(p => p.photos.map(photo => ({ photo, path: single() ? photo.n : `${p.title}/${photo.n}` }))), chosen = favPhotos().map(photo => ({ photo, path: photo.n }))
  const groups = [!single() && [page.title, inPage(page)], [single() ? 'All photos' : 'Whole collection', all], chosen.length && ['My favourites', chosen]].filter(x => x && x[1].length)
  const status = h('div', { className: 'stack', 'aria-live': 'polite' })
  let stop
  const run = async (label, items) => {
    const buttons = d.querySelectorAll('.choice .btn'), bar = h('progress', { max: items.length, value: 0 }), text = h('p', { className: 'soft' }, 'Starting…')
    stop = new AbortController(); const signal = stop.signal
    status.replaceChildren(text, bar, h('button', { className: 'btn', onClick: () => stop.abort() }, 'Cancel'))
    buttons.forEach(b => b.disabled = true)
    try {
      const zip = new Zip(), failed = []; let done = 0, chain = Promise.resolve()
      await pool(items, 3, async x => {
        if (signal.aborted) return
        try { const blob = await source.original(x.photo, signal); chain = chain.then(() => zip.add(x.path, blob)); await chain }
        catch (e) { if (signal.aborted || e.code === -17) { stop.abort(); if (e.code === -17) throw e; return } failed.push(x.photo.n) }
        bar.value = ++done; text.textContent = `${done} of ${count(items.length)}. Keep this page open.`
      })
      if (signal.aborted) return status.replaceChildren(h('p', { className: 'soft' }, 'Download cancelled.'))
      if (zip.count) save(zip.finish(), `${g.title} - ${label}.zip`.replace(/[\\/:*?"<>|]/g, '_'))
      status.replaceChildren(h('p', { className: failed.length ? 'error' : 'soft' }, failed.length ? `Saved ${count(zip.count)}. These could not be downloaded: ${failed.join(', ')}` : `Done. ${count(zip.count)} saved.`))
    } catch (e) { status.replaceChildren(h('p', { className: 'error' }, e.message)) }
    finally { buttons.forEach(b => b.disabled = false) }
  }
  const d = dialog('Download', h('p', { className: 'soft' }, 'Full-size photos in a ZIP file. Large collections are split into parts.'),
    ...groups.flatMap(([label, items]) => split(items).map((part, i, list) => { const name = list.length > 1 ? `${label}, part ${i + 1} of ${list.length}` : label; return h('div', { className: 'choice' }, h('div', {}, name, h('p', { className: 'soft' }, `${count(part.length)}, ${size(part.reduce((a, x) => a + x.photo.s, 0))}`)), h('button', { className: 'btn', 'aria-label': 'Download ' + name, onClick: () => run(name, part) }, 'Download')) })), status)
  d.addEventListener('close', () => stop?.abort())
}
