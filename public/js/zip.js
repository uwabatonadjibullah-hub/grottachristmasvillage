// Packs photos into a ZIP without compressing them (JPEGs do not get smaller).
const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
export function crc32(bytes) { let c = ~0; for (let i = 0; i < bytes.length; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8); return ~c >>> 0 }

export class Zip {
  constructor() { this.parts = []; this.central = []; this.offset = 0; this.names = new Set(); this.count = 0 }
  async add(path, blob) {
    path = path.replace(/[\\:*?"<>|]/g, '_')
    const dot = path.lastIndexOf('.'), stem = dot > 0 ? path.slice(0, dot) : path, ext = dot > 0 ? path.slice(dot) : ''
    for (let i = 2; this.names.has(path.toLowerCase()); i++) path = `${stem} (${i})${ext}`
    this.names.add(path.toLowerCase())
    const name = new TextEncoder().encode(path), crc = crc32(new Uint8Array(await blob.arrayBuffer())), size = blob.size
    const common = v => { v.setUint16(0, 20, true); v.setUint16(2, 0x800, true); v.setUint16(8, 33, true); v.setUint32(10, crc, true); v.setUint32(14, size, true); v.setUint32(18, size, true); v.setUint16(22, name.length, true) }
    const local = new Uint8Array(30), l = new DataView(local.buffer)
    l.setUint32(0, 0x04034b50, true); common(new DataView(local.buffer, 4)); l.setUint16(12, 33, true); l.setUint16(10, 0, true)
    const cen = new Uint8Array(46), c = new DataView(cen.buffer)
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); common(new DataView(cen.buffer, 6)); c.setUint16(12, 0, true); c.setUint16(14, 33, true); c.setUint32(42, this.offset, true)
    this.parts.push(local, name, blob); this.central.push(cen, name)
    this.offset += 30 + name.length + size; this.count++
  }
  finish() {
    const size = this.central.reduce((a, b) => a + b.length, 0), end = new Uint8Array(22), e = new DataView(end.buffer)
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.count, true); e.setUint16(10, this.count, true); e.setUint32(12, size, true); e.setUint32(16, this.offset, true)
    return new Blob([...this.parts, ...this.central, end], { type: 'application/zip' })
  }
}
