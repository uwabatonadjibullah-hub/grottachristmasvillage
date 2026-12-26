import { h, icon, iconBtn, api, dialog, toast, copy, size, photos as count, pool } from './dom.js'
import { Mega, readFolder } from './mega.js'

const app = document.getElementById('app')
let dirty = false
addEventListener('beforeunload', e => { if (dirty) e.preventDefault() })
addEventListener('popstate', route)
const go = path => { if (dirty && !confirm('Leave without saving your changes?')) return; dirty = false; history.pushState({}, '', path); route() }
const to = path => ({ href: path, onClick: e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); go(path) } })
const slugify = s => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'page'

route()
async function route() {
  dirty = false; scrollTo(0, 0)
  const [, , id] = location.pathname.split('/')
  try { id ? await editor(id) : await home() }
  catch (e) { if (e.code === 'login') return login(); app.replaceChildren(top(), h('div', { className: 'empty' }, h('p', { className: 'error' }, e.message), h('a', { className: 'btn', ...to('/studio') }, 'All galleries'))) }
}
function login() {
  const err = h('p', { className: 'error', role: 'alert' }), input = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true })
  app.replaceChildren(h('div', { className: 'login' }, h('form', { onSubmit: async e => { e.preventDefault(); err.textContent = ''; try { await api('studio/login', 'POST', { password: input.value }); route() } catch (x) { err.textContent = x.message; input.select() } } },
    h('h1', {}, 'My Studio'), h('label', { for: 'pw' }, 'Password'), input, err, h('button', { className: 'btn solid' }, 'Log in'))))
  input.focus()
}
const top = (...right) => h('header', { className: 'top' }, h('h1', {}, h('a', to('/studio'), 'My Studio')), ...right, h('button', { className: 'link', onClick: async () => { await api('studio/logout', 'POST', {}); dirty = false; login() } }, 'Log out'))
const status = g => [g.published ? 'Published' : 'Draft', g.access === 'pin' ? 'needs a PIN' : 'open to anyone with the link'].join(', ')

async function home() {
  const list = await api('studio/galleries')
  const add = () => h('button', { className: 'btn solid', onClick: create }, 'New gallery')
  app.replaceChildren(top(), h('main', { className: 'wrap' }, list.length ? [
    h('div', { className: 'row between' }, h('h2', {}, `Galleries (${list.length})`), add()),
    h('div', { className: 'cards' }, list.map(g => h('a', { className: 'card', ...to('/studio/' + g.id) },
      h('div', { className: 'pic' }, g.cover ? h('img', { src: `/api/studio/galleries/${g.id}/cover?v=${g.cover}`, alt: '', loading: 'lazy' }) : h('span', { className: 'soft' }, 'No cover yet')),
      h('h2', {}, g.title), h('p', { className: 'soft' }, status(g)), h('p', { className: 'soft' }, count(g.photo_count) + (g.favourites ? `, ${g.favourites} favourites` : '')))))
  ] : h('div', { className: 'empty' }, h('h2', {}, 'Create your first gallery'), h('p', { className: 'soft' }, 'Paste a shared MEGA folder link. Each subfolder becomes a page.'), add())))
}

// ---------- Reading a folder ----------
// Photo shapes are measured once here, so client pages never jump while loading.
async function measure(folder, pages, known, progress) {
  const all = pages.flatMap(p => p.photos), src = new Mega(folder), todo = all.filter(p => { const k = known.get(p.id); if (k) { p.w = k.w; p.h = k.h } return !k })
  let done = 0; const failed = []
  await pool(todo, 18, async p => {
    try { const b = await createImageBitmap(await src.image(p)); p.w = b.width; p.h = b.height; b.close() } catch { p.w = 3; p.h = 2; failed.push(p.n) }
    progress(++done, todo.length)
  })
  return failed
}
function uniqueSlugs(pages) { const used = new Set(); for (const p of pages) { let s = p.slug, i = 2; while (used.has(s)) s = `${p.slug}-${i++}`; p.slug = s; used.add(s) } return pages }

function create() {
  const err = h('p', { className: 'error', role: 'alert' }), link = h('input', { type: 'url', id: 'link', required: true, placeholder: 'https://mega.nz/folder/…' }), btn = h('button', { className: 'btn solid' }, 'Read folder')
  const area = h('form', { className: 'stack', onSubmit: async e => {
    e.preventDefault(); err.textContent = ''; btn.disabled = true; btn.textContent = 'Reading…'
    try {
      if (/drive\.google\.com/.test(link.value)) throw new Error('Google Drive is not connected yet. Use a MEGA folder for now.')
      const f = await readFolder(link.value)
      if (!f.pages.length) throw new Error('No photos were found in that folder.')
      confirmStep(f, link.value.trim())
    } catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Read folder' }
  } }, h('div', { className: 'field' }, h('label', { for: 'link' }, 'Shared MEGA folder link'), link), err, btn)
  const d = dialog('New gallery', area)
  link.focus()

  function confirmStep(f, url) {
    const title = h('input', { type: 'text', id: 'title', value: f.name, required: true, maxlength: '120' }), slug = h('input', { type: 'text', id: 'slug', value: slugify(f.name), required: true, maxlength: '60' })
    let touched = false
    title.addEventListener('input', () => { if (!touched) slug.value = slugify(title.value) }); slug.addEventListener('input', () => touched = true)
    const go2 = h('button', { className: 'btn solid' }, 'Create gallery'), bar = h('progress', { max: 1, value: 0, hidden: true }), note = h('p', { className: 'soft', 'aria-live': 'polite' })
    err.textContent = ''
    area.replaceWith(h('form', { className: 'stack', onSubmit: async e => {
      e.preventDefault(); err.textContent = ''; go2.disabled = true; bar.hidden = false
      try {
        note.textContent = 'Preparing photos…'
        const failed = await measure(f.folder, f.pages, new Map(), (n, all) => { bar.max = all; bar.value = n; note.textContent = `Preparing ${n} of ${count(all)}. Keep this open.` })
        if (!d.isConnected) return
        const pages = uniqueSlugs(f.pages.map(p => ({ folder: p.folder, title: p.root && f.pages.length > 1 ? 'Highlights' : p.name, slug: slugify(p.root && f.pages.length > 1 ? 'Highlights' : p.name), photos: p.photos })))
        const { id } = await api('studio/galleries', 'POST', { source: 'mega', link: url, folder: f.folder, title: title.value, slug: slug.value, pages })
        d.close(); go('/studio/' + id); toast(failed.length ? `Created. ${count(failed.length)} had no preview.` : 'Gallery created. Now choose a cover.')
      } catch (x) { err.textContent = x.message; note.textContent = ''; go2.disabled = false; bar.hidden = true }
    } }, h('div', { className: 'field' }, h('label', { for: 'title' }, 'Gallery name'), title),
      h('div', { className: 'field' }, h('label', { for: 'slug' }, 'Web address'), h('div', { className: 'address' }, h('span', {}, location.host + '/'), slug)),
      h('div', {}, h('p', { className: 'soft' }, f.pages.length > 1 ? `${f.pages.length} pages found` : 'One page, no subfolders'), h('div', { className: 'found' }, f.pages.map(p => h('div', {}, h('span', {}, p.root && f.pages.length > 1 ? 'Highlights (photos outside subfolders)' : p.name), h('span', {}, count(p.photos.length)))))),
      f.skipped ? h('p', { className: 'soft' }, `${f.skipped} other files were skipped because they are not photos.`) : null, note, bar, err, go2))
    title.select()
  }
}

// ---------- One gallery ----------
async function editor(id) {
  const data = await api('studio/galleries/' + id), g = data.gallery, src = new Mega(g.folder)
  let pages = data.pages
  const favs = await api(`studio/galleries/${id}/favourites`)
  const change = () => { dirty = true; saveNote.textContent = 'Not saved yet' }
  const field = (label, input, hint) => { input.id = 'f' + Math.random().toString(36).slice(2); input.addEventListener('input', change); return h('div', { className: 'field' }, h('label', { for: input.id }, label), input.dataset.prefix ? h('div', { className: 'address' }, h('span', {}, input.dataset.prefix), input) : input, hint && h('p', { className: 'soft' }, hint)) }
  const check = (type, name, on, ...label) => { const i = h('input', { type, name, checked: on, onChange: change }); return [i, h('label', { className: 'check' }, i, h('span', {}, ...label))] }

  const title = h('input', { type: 'text', value: g.title, maxlength: '120' }), slug = h('input', { type: 'text', value: g.slug, maxlength: '60', 'data-prefix': location.host + '/' })
  const pin = h('input', { type: 'text', value: g.pin || '', inputmode: 'numeric', maxlength: '8', autocomplete: 'off' })
  const [open, openL] = check('radio', 'access', g.access !== 'pin', 'Anyone with the link'), [locked, lockedL] = check('radio', 'access', g.access === 'pin', 'People with the PIN')
  const pinField = field('PIN', pin, '4 to 8 numbers. Changing it locks out anyone using the old one.')
  const [pub, pubL] = check('checkbox', 'pub', !!g.published, 'Published. Clients can open this gallery.'), [down, downL] = check('checkbox', 'down', !!g.downloads, 'Clients can download photos')
  const sync1 = () => { pinField.hidden = !locked.checked; if (locked.checked && !pin.value) pin.value = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0') }
  open.addEventListener('change', sync1); locked.addEventListener('change', sync1); sync1()

  const pageList = h('div', { className: 'pages' })
  function drawPages() {
    pageList.replaceChildren(...pages.map((p, i) => {
      const move = n => () => {
        [pages[i], pages[i + n]] = [pages[i + n], pages[i]]; change(); drawPages()
        const b = pageList.children[i + n].querySelectorAll('.arrows button'); (n < 0 ? b[0].disabled ? b[1] : b[0] : b[1].disabled ? b[0] : b[1]).focus()
      }
      const row = h('div', { className: 'page-row' + (p.hidden ? ' hidden-page' : '') + (pages.length > 1 ? '' : ' only') },
        pages.length > 1 && h('span', { className: 'grip', title: 'Drag to move', onPointerdown: e => dragPage(e, row) }, icon('grip')),
        h('input', { type: 'text', value: p.title, maxlength: '120', 'aria-label': 'Page name', onInput: e => { p.title = e.target.value; change() } }),
        h('input', { type: 'text', value: p.slug, maxlength: '60', 'aria-label': 'Page web address', onInput: e => { p.slug = e.target.value; change() } }),
        pages.length > 1 && h('div', { className: 'row arrows', style: { gap: 0, flexWrap: 'nowrap' } }, iconBtn('up', 'Move up', move(-1), { disabled: i === 0 }), iconBtn('down', 'Move down', move(1), { disabled: i === pages.length - 1 })),
        h('div', { className: 'meta soft' }, `/${slug.value}/${p.slug}, ${count(p.photos.length)}`, pages.length > 1 && h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: !p.hidden, onChange: e => { p.hidden = e.target.checked ? 0 : 1; change(); drawPages() } }), 'Show')))
      row.page = p
      return row
    }))
  }
  // The dragged row stays put in the document and its neighbours move around it, so touch dragging is not interrupted.
  function dragPage(e, row) {
    if (e.button) return
    e.preventDefault()
    const grip = e.currentTarget, grab = e.clientY - row.getBoundingClientRect().top
    let y = e.clientY, shift = 0, frame
    const step = () => {
      const edge = y < 80 ? -10 : y > innerHeight - 140 ? 10 : 0
      if (edge) scrollBy(0, edge)
      const mid = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }, top = y - grab, half = row.offsetHeight / 2
      while (row.previousElementSibling && top + half < mid(row.previousElementSibling)) row.after(row.previousElementSibling)
      while (row.nextElementSibling && top + half > mid(row.nextElementSibling)) row.before(row.nextElementSibling)
      shift = top - (row.getBoundingClientRect().top - shift)
      row.style.transform = `translateY(${shift}px)`
      frame = requestAnimationFrame(step)
    }
    const move = ev => { y = ev.clientY }, end = () => {
      cancelAnimationFrame(frame); step() // settles a quick drop that ended between two frames
      cancelAnimationFrame(frame); grip.removeEventListener('pointermove', move); grip.removeEventListener('lostpointercapture', end)
      const order = [...pageList.children].map(r => r.page), moved = order.some((p, i) => p !== pages[i])
      pages.splice(0, pages.length, ...order)
      if (moved) change()
      drawPages()
    }
    grip.setPointerCapture(e.pointerId); row.classList.add('dragging')
    grip.addEventListener('pointermove', move); grip.addEventListener('lostpointercapture', end)
    step()
  }
  drawPages()

  const coverBox = h('div', { className: 'cover-now' }), coverBtn = h('button', { className: 'btn', onClick: pickCover }), drawCover = () => { coverBtn.textContent = g.cover ? 'Change cover' : 'Choose cover'; coverBox.replaceChildren(g.cover ? h('img', { src: `/api/studio/galleries/${id}/cover?v=${g.cover}`, alt: 'Current cover' }) : h('p', { className: 'soft' }, 'No cover yet')) }
  drawCover()
  async function setCover(blob) {
    const bmp = await createImageBitmap(blob), scale = Math.min(1, 2560 / Math.max(bmp.width, bmp.height)), c = h('canvas', { width: Math.round(bmp.width * scale), height: Math.round(bmp.height * scale) })
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    const jpeg = await new Promise(r => c.toBlob(r, 'image/jpeg', .84))
    const res = await fetch(`/api/studio/galleries/${id}/cover`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg }), out = await res.json()
    if (!res.ok) throw new Error(out.error)
    g.cover = out.cover; drawCover()
  }
  function pickCover() {
    const thumbs = h('div', { className: 'thumbs' }), choose = h('select', { 'aria-label': 'Page', onChange: () => fill(pages[choose.value]) }, pages.map((p, i) => h('option', { value: String(i) }, p.title))), note = h('p', { className: 'soft', 'aria-live': 'polite' }, 'Wide photos work best.')
    const io = new IntersectionObserver(l => l.forEach(async x => { if (!x.isIntersecting) return; io.unobserve(x.target); try { x.target.append(h('img', { src: URL.createObjectURL(await src.image(x.target.photo, 't')), alt: '' })) } catch {} }), { rootMargin: '300px' })
    const fill = p => thumbs.replaceChildren(...p.photos.map(photo => { const b = h('button', { type: 'button', 'aria-label': 'Use ' + photo.n, onClick: () => use(() => src.original(photo).catch(() => src.image(photo))) }); b.photo = photo; io.observe(b); return b }))
    let busy
    const use = async get => { if (busy) return; busy = true; note.textContent = 'Preparing the cover…'; note.className = 'soft'; try { await setCover(await get()); d.close(); toast('Cover saved') } catch (e) { note.textContent = 'That image could not be used. ' + e.message; note.className = 'error' } finally { busy = false } }
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onChange: () => file.files[0] && use(async () => file.files[0]) })
    const d = dialog('Choose a cover', h('div', { className: 'row' }, pages.length > 1 && choose, h('button', { className: 'btn', onClick: () => file.click() }, 'Upload an image'), file), note, thumbs)
    d.classList.add('picker'); d.addEventListener('close', () => io.disconnect()); fill(pages[0])
  }

  const syncNote = h('p', { className: 'soft', 'aria-live': 'polite' }, 'Last read ' + new Date(g.synced_at).toLocaleString()), syncBtn = h('button', { className: 'btn', onClick: resync }, 'Sync folder')
  async function resync() {
    if (dirty) return toast('Save your changes first.')
    syncBtn.disabled = true
    try {
      syncNote.className = 'soft'; syncNote.textContent = 'Reading the folder…'
      const f = await readFolder(g.link)
      if (!f.pages.length) throw new Error('The folder has no photos now, so nothing was changed.')
      const known = new Map(pages.flatMap(p => p.photos).map(p => [p.id, p])), old = new Map(pages.map(p => [p.folder, p])), fresh = new Map(f.pages.map(p => [p.folder, p]))
      await measure(f.folder, f.pages, known, (n, all) => syncNote.textContent = `Preparing ${n} of ${count(all)}. Keep this open.`)
      const kept = pages.filter(p => fresh.has(p.folder)).map(p => ({ ...p, photos: fresh.get(p.folder).photos })), added = f.pages.filter(p => !old.has(p.folder)).map(p => { const t = p.root ? 'Highlights' : p.name; return { folder: p.folder, title: t, slug: slugify(t), hidden: 0, photos: p.photos } })
      const next = uniqueSlugs([...kept, ...added]), ids = new Set(next.flatMap(p => p.photos.map(x => x.id)))
      const plus = [...ids].filter(x => !known.has(x)).length, minus = [...known.keys()].filter(x => !ids.has(x)).length
      if (next.every(p => p.hidden)) next[0].hidden = 0
      await api(`studio/galleries/${id}/sync`, 'PUT', { pages: next })
      await editor(id); toast(plus || minus ? `Synced. ${plus} added, ${minus} removed.` : 'Already up to date.')
    } catch (e) { syncNote.textContent = e.message; syncNote.className = 'error' } finally { syncBtn.disabled = false }
  }

  const saveNote = h('p', { className: 'soft', role: 'status' }), saveBtn = h('button', { className: 'btn solid', onClick: async () => {
    saveBtn.disabled = true; saveNote.className = 'soft'
    try {
      await api('studio/galleries/' + id, 'PUT', { title: title.value, slug: slug.value, published: pub.checked, access: locked.checked ? 'pin' : 'public', pin: pin.value, downloads: down.checked, pages: pages.map(({ photos, ...p }) => p) })
      Object.assign(g, { slug: slug.value, title: title.value, published: pub.checked }); dirty = false; saveNote.textContent = 'Saved'; drawPages(); view.href = '/' + g.slug
    } catch (e) { saveNote.textContent = e.message; saveNote.className = 'error' } finally { saveBtn.disabled = false }
  } }, 'Save changes')

  const byId = new Map(pages.flatMap(p => p.photos.map(x => [x.id, x]))), people = new Map()
  for (const f of favs) { if (!people.has(f.id)) people.set(f.id, { name: f.name, files: [] }); people.get(f.id).files.push(byId.get(f.photo)?.n || 'Photo no longer in the folder') }
  const view = h('a', { className: 'btn', href: '/' + g.slug, target: '_blank' }, 'View')
  const total = pages.reduce((a, p) => a + p.photos.reduce((x, y) => x + y.s, 0), 0)
  const remove = () => { const d = dialog('Delete this gallery?', h('div', { className: 'stack' }, h('p', {}, `"${g.title}" and its favourites will be removed for good. The photos in MEGA are not touched.`), h('div', { className: 'row' }, h('button', { className: 'btn danger', onClick: async () => { try { await api('studio/galleries/' + id, 'DELETE'); d.close(); dirty = false; go('/studio'); toast('Gallery deleted') } catch (e) { toast(e.message) } } }, 'Delete gallery'), h('button', { className: 'btn', onClick: () => d.close() }, 'Keep it')))) }

  app.replaceChildren(top(), h('main', { className: 'wrap' },
    h('a', { className: 'link', ...to('/studio') }, 'All galleries'),
    h('div', { className: 'row between' }, h('div', {}, h('h2', {}, g.title), h('p', { className: 'soft' }, `${count(byId.size)}, ${size(total)}`)), h('div', { className: 'row' }, view, h('button', { className: 'btn', onClick: () => { copy(`${location.origin}/${g.slug}`, g.published ? 'Link copied' : 'Link copied. Publish the gallery before you send it.') } }, 'Copy link'))),
    h('div', { className: 'cols' },
      h('div', {},
        h('section', { className: 'panel' }, h('h2', {}, 'Gallery'), field('Name', title), field('Web address', slug, 'Changing this breaks links you already sent.'), pubL),
        h('section', { className: 'panel' }, h('h2', {}, 'Who can open it'), openL, lockedL, pinField, downL),
        h('section', { className: 'panel' }, h('h2', {}, 'Folder'), h('p', { className: 'soft' }, 'Keep this folder shared in MEGA, or the photos will stop showing.'), syncNote, h('div', { className: 'row' }, syncBtn, h('a', { className: 'link', href: g.link, target: '_blank', rel: 'noreferrer' }, 'Open in MEGA')))),
      h('div', {},
        h('section', { className: 'panel' }, h('h2', {}, 'Cover'), coverBox, h('div', {}, coverBtn)),
        h('section', { className: 'panel' }, h('h2', {}, 'Pages'), pages.length > 1 && h('p', { className: 'soft' }, 'Drag a page to move it. Clients see the pages in this order, starting with the first.'), pageList),
        h('section', { className: 'panel' }, h('h2', {}, 'Favourites'), people.size ? [...people.values()].map(p => h('div', { className: 'who' }, h('div', { className: 'row between' }, h('strong', {}, `${p.name} (${p.files.length})`), h('button', { className: 'link', onClick: () => copy(p.files.join('\n'), 'File names copied') }, 'Copy file names')), h('p', { className: 'names' }, p.files.join(', ')))) : h('p', { className: 'soft' }, 'Photos your clients pick will appear here.')),
        h('section', { className: 'panel' }, h('h2', {}, 'Delete'), h('div', {}, h('button', { className: 'btn danger', onClick: remove }, 'Delete gallery')))))),
    h('div', { className: 'savebar' }, saveNote, saveBtn))
}
