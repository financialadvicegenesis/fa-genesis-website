'use strict';
// Documents du dirigeant (pur : types acceptés, signature réelle du fichier, classement). Aucun accès disque ni réseau.
var MAX_BYTES = 15 * 1048576;
var CATEGORIES = { contrat: 'Contrat', facture: 'Facture', juridique: 'Juridique', finance: 'Finance', strategie: 'Stratégie', rapport: 'Rapport', autre: 'Autre' };
// Dossier = même liste de services que les tâches.
var DEPTS = require('./admin-tasks').DEPTS;
var TYPES = {
    pdf: { mime: 'application/pdf', sig: 'pdf' },
    png: { mime: 'image/png', sig: 'png' },
    jpg: { mime: 'image/jpeg', sig: 'jpg' }, jpeg: { mime: 'image/jpeg', sig: 'jpg' },
    docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sig: 'zip' },
    xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sig: 'zip' },
    pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', sig: 'zip' },
    txt: { mime: 'text/plain; charset=utf-8', sig: 'text' }, md: { mime: 'text/plain; charset=utf-8', sig: 'text' }, csv: { mime: 'text/csv; charset=utf-8', sig: 'text' }
};
function cleanName(name) {
    var n = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '').replace(/\s+/g, ' ').trim();
    if (n.length > 120) { var m = /\.[A-Za-z0-9]{1,5}$/.exec(n); n = n.slice(0, 120 - (m ? m[0].length : 0)) + (m ? m[0] : ''); }
    return n || 'document';
}
function extOf(name) { var m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
function _sigOk(kind, head) {
    if (!head || !head.length) return false;
    var h = Buffer.isBuffer(head) ? head : Buffer.from(head);
    if (kind === 'pdf') return h.slice(0, 4).toString('latin1') === '%PDF';
    if (kind === 'png') return h.length >= 4 && h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47;
    if (kind === 'jpg') return h.length >= 3 && h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
    if (kind === 'zip') return h.length >= 4 && h[0] === 0x50 && h[1] === 0x4b && (h[2] === 3 || h[2] === 5);
    if (kind === 'text') { for (var i = 0; i < h.length; i++) if (h[i] === 0) return false; return true; }
    return false;
}
// head = premiers octets (null avant réception) ; size = taille connue ou null. → { ok, name, ext, mime } | { ok:false, error }
function classify(name, head, size) {
    var clean = cleanName(name), ext = extOf(clean), t = TYPES[ext];
    if (!t) return { ok: false, error: 'Format non accepté. Formats acceptés : PDF, Word, Excel, PowerPoint, images (JPG, PNG), texte (TXT, MD, CSV).' };
    if (size != null && size > MAX_BYTES) return { ok: false, error: 'Fichier trop lourd (' + Math.round(MAX_BYTES / 1048576) + ' Mo maximum).' };
    if (head != null && !_sigOk(t.sig, head)) return { ok: false, error: 'Le contenu ne correspond pas à l’extension « .' + ext + ' ».' };
    return { ok: true, name: clean, ext: ext, mime: t.mime };
}
function normalizeMeta(m, base) {
    m = m || {}; var o = Object.assign({}, base || {});
    if (m.dept !== undefined || !base) { o.dept = m.dept || 'direction'; if (!DEPTS[o.dept]) return { error: 'Service inconnu.' }; }
    if (m.category !== undefined || !base) { o.category = m.category || 'autre'; if (!CATEGORIES[o.category]) return { error: 'Catégorie inconnue.' }; }
    if (m.note !== undefined || !base) o.note = String(m.note == null ? '' : m.note).replace(/\s+/g, ' ').trim().slice(0, 500);
    if (m.name !== undefined) { var n = cleanName(m.name); if (!n || n === 'document' && !m.name) return { error: 'Nom invalide.' }; o.name = n; }
    return { meta: o };
}
module.exports = { MAX_BYTES: MAX_BYTES, CATEGORIES: CATEGORIES, DEPTS: DEPTS, classify: classify, normalizeMeta: normalizeMeta, cleanName: cleanName };
