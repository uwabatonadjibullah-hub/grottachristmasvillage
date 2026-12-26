const enc = new TextEncoder()
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export async function mac(secret, msg) {
  if (!secret) throw new Error('SESSION_SECRET is not set')
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64u(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))
}
// Compares keyed digests, so timing says nothing about the secret value.
export async function same(secret, a, b) {
  const [x, y] = await Promise.all([mac(secret, 'cmp:' + a), mac(secret, 'cmp:' + b)])
  let d = x.length ^ y.length
  for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i)
  return d === 0
}
export async function sign(secret, scope, days) {
  const exp = Date.now() + days * 864e5
  return `${exp}.${await mac(secret, `${scope}|${exp}`)}`
}
export async function verify(secret, scope, token) {
  const [exp, sig] = (token || '').split('.')
  if (!sig || !(Number(exp) > Date.now())) return false
  return same(secret, sig, await mac(secret, `${scope}|${exp}`))
}
export function cookies(req) {
  return Object.fromEntries((req.headers.get('Cookie') || '').split(/;\s*/).filter(Boolean).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)] }))
}
export const cookie = (url, name, value, { days = 30, strict = false } = {}) =>
  `${name}=${value}; Path=/; HttpOnly; Max-Age=${Math.round(days * 86400)}; SameSite=${strict ? 'Strict' : 'Lax'}${url.protocol === 'https:' ? '; Secure' : ''}`
