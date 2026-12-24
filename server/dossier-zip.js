'use strict';
// Archive ZIP en flux (sans dépendance) : fichiers non compressés (photos et vidéos le sont déjà), avec descripteur de
// données, donc aucun fichier n'est chargé entièrement en mémoire. Sert au « Dossier complet » d'un prestataire dans l'admin.
var CRC = (function() { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crcUpdate(crc, buf) { crc = ~crc >>> 0; for (var i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8); return ~crc >>> 0; }
function dosTime(d) { return { time: ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF, date: (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF }; }

function create(out) {
    var offset = 0, entries = [], names = {}, when = dosTime(new Date());
    function write(buf) {
        offset += buf.length;
        return new Promise(function(resolve) { if (out.write(buf) === false) out.once('drain', resolve); else resolve(); });
    }
    function safeName(n) {
        n = String(n || 'fichier').replace(/\\/g, '/').replace(/[\u0000-\u001f<>:"|?*]/g, '_').split('/').filter(function(seg) { return seg && seg !== '.' && seg !== '..'; }).join('/') || 'fichier';
        var base = n, i = 1; while (names[n]) { var dot = base.lastIndexOf('.'); n = dot > base.lastIndexOf('/') ? base.slice(0, dot) + ' (' + (++i) + ')' + base.slice(dot) : base + ' (' + (++i) + ')'; }
        names[n] = true; return n;
    }
    function header(nameBuf) {
        var h = Buffer.alloc(30 + nameBuf.length);
        h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0808, 6); h.writeUInt16LE(0, 8);
        h.writeUInt16LE(when.time, 10); h.writeUInt16LE(when.date, 12); h.writeUInt32LE(0, 14); h.writeUInt32LE(0, 18); h.writeUInt32LE(0, 22);
        h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28); nameBuf.copy(h, 30); return h;
    }
    async function finishEntry(e, crc, size) {
        var d = Buffer.alloc(16); d.writeUInt32LE(0x08074b50, 0); d.writeUInt32LE(crc, 4); d.writeUInt32LE(size, 8); d.writeUInt32LE(size, 12);
        e.crc = crc; e.size = size; entries.push(e); await write(d);
    }
    return {
        async addBuffer(name, buf) {
            buf = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8');
            var nb = Buffer.from(safeName(name), 'utf8'), e = { name: nb, offset: offset };
            await write(header(nb)); if (buf.length) await write(buf); await finishEntry(e, crcUpdate(0, buf), buf.length);
        },
        // readable : flux Node ; en cas d'erreur de lecture, le fichier est consigné comme vide et l'archive continue.
        async addStream(name, readable) {
            var nb = Buffer.from(safeName(name), 'utf8'), e = { name: nb, offset: offset };
            await write(header(nb));
            var crc = 0, size = 0;
            await new Promise(function(resolve) {
                readable.on('data', function(chunk) {
                    crc = crcUpdate(crc, chunk); size += chunk.length; offset += chunk.length;
                    if (out.write(chunk) === false) { readable.pause(); out.once('drain', function() { readable.resume(); }); }
                });
                readable.on('end', resolve); readable.on('error', resolve);
            });
            await finishEntry(e, crc, size);
        },
        async finish() {
            var start = offset, size = 0;
            for (var i = 0; i < entries.length; i++) {
                var e = entries[i], c = Buffer.alloc(46 + e.name.length);
                c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(0, 10);
                c.writeUInt16LE(when.time, 12); c.writeUInt16LE(when.date, 14); c.writeUInt32LE(e.crc, 16); c.writeUInt32LE(e.size, 20); c.writeUInt32LE(e.size, 24);
                c.writeUInt16LE(e.name.length, 28); c.writeUInt32LE(e.offset, 42); e.name.copy(c, 46);
                size += c.length; await write(c);
            }
            var end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(start, 16);
            await write(end); out.end();
        }
    };
}
// « data:image/jpeg;base64,… » → { ext, buf } ; autre chose (adresse web, vide) → null.
function decodeDataUrl(v) {
    var m = /^data:([a-z0-9.+\/-]+);base64,([A-Za-z0-9+\/=\s]+)$/i.exec(String(v || ''));
    if (!m) return null;
    var map = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
    try { return { ext: map[m[1].toLowerCase()] || 'bin', buf: Buffer.from(m[2].replace(/\s+/g, ''), 'base64') }; } catch (e) { return null; }
}
module.exports = { create: create, decodeDataUrl: decodeDataUrl, crcUpdate: crcUpdate };
