'use strict';
/**
 * Admin → « À traiter » (2026-12-05) : UN seul calcul de tout ce qui attend une action de
 * l'équipe, avec les MÊMES règles que chaque section de l'admin (sinon le compteur de l'accueil
 * et la liste de la section se contredisent). Logique pure, testable sans serveur.
 *
 * Pour chaque type : { count, oldest } — oldest = date ISO de l'élément le plus ancien (pour
 * afficher depuis combien de temps il attend), null si inconnue.
 *
 * Règles (alignées sur les routes admin correspondantes) :
 *  - verification        : dossier prestataire envoyé, à examiner (verification.status 'submitted')
 *  - students            : certificat étudiant à examiner (/api/admin/students : 'pending', ou
 *                          renouvellement envoyé par un étudiant encore vérifié)
 *  - app_messages        : messages de l'app ADRESSÉS À FA GENESIS, non lus. Les échanges
 *                          client ↔ prestataire n'en font pas partie (leur « lu » appartient au
 *                          prestataire, l'admin ne fait que les superviser).
 *  - site_messages       : formulaire de contact, statut 'unread' (les indésirables sont 'spam')
 *  - support             : tickets 'open' (en attente d'une réponse de FA GENESIS)
 *  - disputes            : litiges 'escalated_admin' (Jérémie a passé la main) ou 'open' (Jérémie
 *                          indisponible à l'ouverture). 'jeremie_triage' = en cours avec Jérémie.
 *  - payouts             : versements 'pending' (/api/admin/payouts/pending)
 *  - partner_withdrawals : retraits prestataires 'pending' ou 'failed' ('processing' = Wise en cours)
 *  - client_withdrawals  : virements GENESIS SAFE à faire au client (/api/admin/client-withdrawals)
 *  - images              : photos de portfolio / prestation en attente de décision humaine
 *  - incidents           : incidents de la vigie ouverts, graves ou importants, ayant déclenché une
 *                          alerte (src.incidents = Vigie.openCounts() : { count, oldest })
 */
var KEYS = ['verification', 'students', 'app_messages', 'site_messages', 'support', 'disputes',
    'payouts', 'partner_withdrawals', 'client_withdrawals', 'images', 'incidents'];

function _ts(v) { var t = v ? Date.parse(v) : NaN; return isNaN(t) ? null : t; }
function _add(acc, date) {
    acc.count++;
    var t = _ts(date);
    if (t !== null && (acc.oldest === null || t < acc.oldest)) acc.oldest = t;
}

function buildTodo(src) {
    src = src || {};
    var out = {};
    KEYS.forEach(function(k) { out[k] = { count: 0, oldest: null }; });

    (src.partners || []).forEach(function(p) {
        if (!p) return;
        var v = p.verification || {};
        if (v.status === 'submitted') _add(out.verification, v.submitted_at || p.updated_at);
        (p.portfolio || []).forEach(function(it) {
            if (it && it.moderation && it.moderation.status === 'pending') _add(out.images, it.moderation.analyzedAt);
        });
        (p.services || []).forEach(function(s) {
            if (s && s.image_moderation && s.image_moderation.status === 'pending') _add(out.images, s.image_moderation.analyzedAt);
        });
    });

    var certs = src.certificates || {};
    (src.users || []).forEach(function(u) {
        if (!u || u.accountType !== 'etudiant') return;
        var pending = u.student_status === 'pending' || (u.student_renewal_pending && u.student_status === 'verified');
        if (pending) _add(out.students, (certs[u.id] || {}).submitted_at);
    });

    (src.chat || []).forEach(function(m) {
        if (m && m.from_type === 'client' && (m.to_type || 'admin') === 'admin' && !m.read_at && !m.deleted_for_everyone) {
            _add(out.app_messages, m.created_at);
        }
    });
    (src.messages || []).forEach(function(m) { if (m && m.status === 'unread') _add(out.site_messages, m.created_at); });
    (src.tickets || []).forEach(function(t) { if (t && t.status === 'open') _add(out.support, t.updated_at || t.created_at); });
    (src.disputes || []).forEach(function(d) {
        if (d && (d.status === 'escalated_admin' || d.status === 'open')) _add(out.disputes, d.created_at);
    });
    (src.payouts || []).forEach(function(p) { if (p && p.status === 'pending') _add(out.payouts, p.created_at); });
    (src.withdrawals || []).forEach(function(w) {
        if (w && (w.status === 'pending' || w.status === 'failed')) _add(out.partner_withdrawals, w.created_at);
    });

    // Même dédoublonnage que /api/admin/client-withdrawals : dernière occurrence de chaque commande.
    var seen = {}, orders = src.orders || [];
    for (var i = orders.length - 1; i >= 0; i--) {
        var o = orders[i];
        if (!o || !o.id || seen[o.id]) continue;
        seen[o.id] = true;
        if (o.withdrawal_bank && o.withdrawal_bank.iban && !o.withdrawal_bank_paid) {
            _add(out.client_withdrawals, o.withdrawal_bank.requested_at || o.refunded_at || o.updated_at);
        }
    }

    if (src.incidents && src.incidents.count) {
        out.incidents.count = src.incidents.count;
        out.incidents.oldest = _ts(src.incidents.oldest);
    }

    var total = 0;
    KEYS.forEach(function(k) {
        total += out[k].count;
        out[k].oldest = out[k].oldest === null ? null : new Date(out[k].oldest).toISOString();
    });
    return { items: out, total: total };
}

module.exports = { buildTodo: buildTodo, KEYS: KEYS };
