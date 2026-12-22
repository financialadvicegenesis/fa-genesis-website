'use strict';
// Reconstruction des comptes prestataires à partir de ce qui reste dans les autres collections
// (2026-12-22, la collection `partners` a été perdue). Logique PURE : lit des tableaux, renvoie un plan.
// Ne retrouve que l'IDENTITÉ (id, e-mail, nom, métier, société, pays, contrat signé) : profil, prestations,
// photos, portfolio et mot de passe ne sont stockés nulle part ailleurs.

function _lc(s) { return String(s || '').trim().toLowerCase(); }
function _validEmail(s) { return /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(String(s || '').trim()); }
function _t(s) { var t = Date.parse(s); return isNaN(t) ? null : t; }
function _splitName(full) {
    var parts = String(full || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return { prenom: '', nom: '' };
    return { prenom: parts[0], nom: parts.slice(1).join(' ') };
}

function plan(src, opts) {
    opts = opts || {};
    var now = opts.now || new Date().toISOString();
    var byId = {};
    function get(id) {
        if (!byId[id]) byId[id] = { id: id, emails: [], name: '', type: null, company: null, country: null, sources: {}, firstAt: null, contract: null, activity: false };
        return byId[id];
    }
    function addEmail(a, e) { if (_validEmail(e) && a.emails.indexOf(_lc(e)) === -1) a.emails.push(_lc(e)); }
    function seen(a, kind, at) { a.sources[kind] = (a.sources[kind] || 0) + 1; var t = _t(at); if (t != null && (a.firstAt == null || t < a.firstAt)) a.firstAt = t; }

    (src.contracts || []).forEach(function(c) {
        if (!c || c.type !== 'partnership' || !c.partner_id) return;
        var a = get(c.partner_id);
        addEmail(a, c.partner_email);
        if (c.partner_name) a.name = a.name || c.partner_name;
        a.type = a.type || c.partner_type || null; a.company = a.company || c.partner_company || null; a.country = a.country || c.partner_country || null;
        seen(a, 'contrat', c.signed_at || c.created_at);
        if (c.status === 'signed' && (!a.contract || (_t(c.signed_at) || 0) > (_t(a.contract.signed_at) || 0))) a.contract = c;
    });
    (src.orders || []).forEach(function(o) {
        if (!o || !o.partner_id) return;
        var a = get(o.partner_id);
        addEmail(a, o.partner_email);
        if (o.partner_name && !a.name) a.name = o.partner_name;
        a.activity = true; seen(a, 'commandes', o.created_at || o.createdAt);
    });
    (src.dispatches || []).forEach(function(d) {
        var id = d && (d.claimed_by_partner_id || d.partner_id); if (!id) return;
        var a = get(id); addEmail(a, d.partner_email); if (d.partner_type && !a.type) a.type = d.partner_type;
        a.activity = true; seen(a, 'missions', d.created_at);
    });
    (src.payouts || []).forEach(function(p) {
        if (!p || !p.partner_id) return;
        var a = get(p.partner_id); addEmail(a, p.partner_email); a.activity = true; seen(a, 'versements', p.created_at);
    });
    (src.wallets || []).forEach(function(w) { if (w && w.partner_id) { var a = get(w.partner_id); a.activity = true; seen(a, 'portefeuille', null); } });
    (src.reviews || []).forEach(function(r) { var id = r && (r.partner_id || r.partnerId); if (id) { var a = get(id); a.activity = true; seen(a, 'avis', r.created_at || r.createdAt); } });
    (src.requests || []).forEach(function(r) { if (r && r.partner_id) { var a = get(r.partner_id); addEmail(a, r.partner_email); seen(a, 'devis', r.created_at); } });

    // E-mails de prestataires vus seulement dans les notifications (sans identifiant) : compte à créer.
    var knownEmails = {};
    Object.keys(byId).forEach(function(id) { byId[id].emails.forEach(function(e) { knownEmails[e] = id; }); });
    var clientEmails = {}; (src.users || []).forEach(function(u) { if (u && u.email) clientEmails[_lc(u.email)] = true; });
    var orphanEmails = {};
    (src.notifications || []).forEach(function(n) {
        if (!n || n.role !== 'partner' || !_validEmail(n.email)) return;
        var e = _lc(n.email);
        if (knownEmails[e]) { seen(byId[knownEmails[e]], 'notifications', n.created_at || n.createdAt); return; }
        if (!orphanEmails[e]) orphanEmails[e] = { n: 0, first: null };
        orphanEmails[e].n++; var t = _t(n.created_at || n.createdAt); if (t != null && (orphanEmails[e].first == null || t < orphanEmails[e].first)) orphanEmails[e].first = t;
    });

    var existingIds = {}, existingEmails = {};
    (src.existingPartners || []).forEach(function(p) { if (p) { if (p.id) existingIds[p.id] = 1; if (p.email) existingEmails[_lc(p.email)] = 1; } });

    var accounts = [], missingEmail = [], skipped = [];
    Object.keys(byId).forEach(function(id) {
        var a = byId[id];
        if (existingIds[id] || a.emails.some(function(e) { return existingEmails[e]; })) { skipped.push(id); return; }
        if (!a.emails.length) { missingEmail.push({ id: id, name: a.name || null, sources: Object.keys(a.sources) }); return; }
        accounts.push(_build(a, a.emails[0], now));
    });
    Object.keys(orphanEmails).forEach(function(e) {
        if (existingEmails[e]) return;
        var a = { id: opts.newId ? opts.newId() : ('PTR-' + Math.random().toString(36).slice(2, 10).toUpperCase()), emails: [e], name: '', type: null, company: null, country: null,
            sources: { notifications: orphanEmails[e].n }, firstAt: orphanEmails[e].first, contract: null, activity: false, orphan: true };
        accounts.push(_build(a, e, now));
    });
    // Une adresse = UN compte (la connexion se fait par e-mail) : si deux identifiants portent la même adresse,
    // on garde celui qui a un contrat signé, sinon le plus actif, sinon le plus renseigné ; l'autre est signalé.
    var byEmail = {}, duplicates = [];
    function score(a) { return (a.contract_signed ? 1000 : 0) + (a.accountStatus === 'active' ? 100 : 0) + (a.restored_from || []).length; }
    accounts.forEach(function(a) {
        var k = _lc(a.email), cur = byEmail[k];
        if (!cur) { byEmail[k] = a; return; }
        var keep = score(a) > score(cur) ? a : cur, drop = keep === a ? cur : a;
        byEmail[k] = keep; duplicates.push({ id: drop.id, email: k, kept: keep.id });
    });
    accounts = Object.keys(byEmail).map(function(k) { return byEmail[k]; });
    // Adresses de test : jamais comptées comme de vrais prestataires.
    accounts.forEach(function(a) { if (/^test[-_.]/.test(a.email) || /@fagenesis\.com$/.test(a.email)) a.is_test = true; });
    accounts.sort(function(x, y) { return String(x.email).localeCompare(String(y.email)); });
    return { accounts: accounts, missing_email: missingEmail, skipped_existing: skipped, duplicates: duplicates };
}

function _build(a, email, now) {
    var nm = _splitName(a.name);
    var created = a.firstAt != null ? new Date(a.firstAt).toISOString() : now;
    var acc = {
        id: a.id, email: email, prenom: nm.prenom, nom: nm.nom, company: a.company || undefined,
        partner_type: a.type || 'other', country: a.country || 'France',
        // Actif seulement si le compte a réellement travaillé (commande, mission, versement, avis) ;
        // sinon en attente : il passe par la validation habituelle.
        accountStatus: (a.activity || a.contract) ? 'active' : 'pending',
        services: [], portfolio: [],
        createdAt: created, updatedAt: now,
        restored_at: now, restored_from: Object.keys(a.sources), needs_profile_rebuild: true
    };
    if (a.contract) {
        var c = a.contract;
        acc.contract_signed = true; acc.contract_signed_at = c.signed_at; acc.contract_signature_name = c.signature_name || undefined;
        acc.contract_version = c.contract_version || undefined; acc.contract_id = c.id; acc.contract_signature_ip = c.signed_ip || undefined;
    }
    if (!a.company) delete acc.company;
    // Un compte qui a réellement travaillé (commande, mission, versement, avis) avait été validé avant la perte :
    // on ne lui redemande pas de justificatifs (même régime que les prestataires historiques).
    // Contrat de partenariat signé (décision FA GENESIS 2026-12-22 : ces comptes étaient vérifiés) = opérationnel.
    if (a.activity || a.contract) { acc.verification_grandfathered = true; acc.verification_grandfathered_at = now; acc.verification_restored = true; }
    return acc;
}

// Prestations retrouvées d'après les commandes (2026-12-22) : nom, public et prix réellement payés par les clients.
// Créées INACTIVES (`restored_draft`) : le prestataire les vérifie et les active. Le prix est celui de la dernière commande
// (remise du prestataire remise en place) : il peut différer du tarif affiché avant la perte.
function serviceDrafts(partner, orders, newId) {
    var AUD = { etudiant: 1, particulier: 1, entreprise: 1 };
    var byKey = {};
    (orders || []).forEach(function(o) {
        if (!o || o.product_type !== 'partner_service' || o.partner_id !== partner.id) return;
        if (/cancel|refund/i.test(String(o.status || '')) || o.refunded || o.cancelled) return;
        var label = String(o.product_name || '').trim();
        var price = (Number(o.total_amount) || 0) + (Number(o.promo_discount_amount) || 0);
        if (!label || !(price > 0) || /^coworking$/i.test(label)) return;
        var aud = o.client_info && AUD[o.client_info.client_type] ? o.client_info.client_type : 'particulier';
        var key = (o.partner_service_id || label.toLowerCase()) + '|' + aud;
        var at = Date.parse(o.created_at || '') || 0;
        if (!byKey[key] || at >= byKey[key].at) byKey[key] = { at: at, id: o.partner_service_id || null, label: label, price: Math.round(price * 100) / 100, audience: aud };
    });
    return Object.keys(byKey).map(function(k) {
        var d = byKey[k];
        return { id: d.id || newId(), category: partner.partner_type || 'other', label: d.label.slice(0, 120), description: '', price: d.price, pricing_type: 'fixed', active: false,
            audience: d.audience, discount_pct: null, discount_ends_at: null, discount_since: null, image: '', features: [], payment_mode: null, deposit_pct: null, installment_count: null, restored_draft: true };
    });
}

// ── Reliaison (2026-12-22) ───────────────────────────────────────────────────────────────────────
// Tout ce qui porte un identifiant de prestataire inconnu (commande, mission, versement, portefeuille, avis, devis, contrat,
// justificatif) est rattaché au compte qui a la MÊME ADRESSE E-MAIL (celle retrouvée dans ces mêmes enregistrements).
// Sans adresse ou sans compte correspondant : jamais deviné, listé à part.
var _REL = [
    { key: 'orders', fields: ['partner_id'], mail: ['partner_email'] },
    { key: 'dispatches', fields: ['partner_id', 'claimed_by_partner_id'], mail: ['partner_email'] },
    { key: 'payouts', fields: ['partner_id'], mail: ['partner_email'] },
    { key: 'wallets', fields: ['partner_id'], mail: [] },
    { key: 'reviews', fields: ['partner_id', 'partnerId'], mail: [] },
    { key: 'requests', fields: ['partner_id'], mail: ['partner_email'] },
    { key: 'contracts', fields: ['partner_id'], mail: ['partner_email'] }
];
function relinkPlan(src) {
    var partners = src.partners || [], known = {}, byMail = {};
    partners.forEach(function(p) { if (p && p.id) { known[p.id] = true; if (p.email) byMail[_lc(p.email)] = p.id; } });
    var info = {}; // id inconnu -> { emails:{}, names:{}, counts:{} }
    function unk(id) { return info[id] || (info[id] = { emails: {}, names: {}, counts: {} }); }
    _REL.forEach(function(c) {
        (src[c.key] || []).forEach(function(r) {
            if (!r) return;
            c.fields.forEach(function(f) {
                var id = r[f]; if (!id || known[id]) return;
                var u = unk(id); u.counts[c.key] = (u.counts[c.key] || 0) + 1;
                c.mail.forEach(function(m) { if (_validEmail(r[m])) u.emails[_lc(r[m])] = true; });
                var nm = String(r.partner_name || r.partner_company || '').trim(); if (nm && nm.length < 80 && !/@/.test(nm)) u.names[nm] = true;
            });
        });
    });
    var moves = [], unmatched = [], conflicts = [];
    var walletTargets = {}; (src.wallets || []).forEach(function(w) { if (w && w.partner_id && known[w.partner_id]) walletTargets[w.partner_id] = true; });
    Object.keys(info).forEach(function(id) {
        var u = info[id], to = null, email = null;
        Object.keys(u.emails).forEach(function(e) { if (!to && byMail[e]) { to = byMail[e]; email = e; } });
        if (!to) { unmatched.push({ id: id, emails: Object.keys(u.emails), names: Object.keys(u.names).slice(0, 3), counts: u.counts }); return; }
        var skipWallet = !!(u.counts.wallets && walletTargets[to]);
        if (skipWallet) conflicts.push({ from: id, to: to, why: 'portefeuille déjà présent sur le compte : à fusionner à la main' });
        moves.push({ from: id, to: to, email: email, counts: u.counts, skipWallets: skipWallet });
    });
    return { moves: moves, unmatched: unmatched, conflicts: conflicts };
}
// Applique les déplacements sur les tableaux (modifiés en place). Renvoie les collections touchées.
function applyRelink(src, moves) {
    var map = {}; moves.forEach(function(m) { map[m.from] = m; });
    var touched = {};
    _REL.forEach(function(c) {
        (src[c.key] || []).forEach(function(r) {
            if (!r) return;
            c.fields.forEach(function(f) {
                var m = map[r[f]]; if (!m) return;
                if (c.key === 'wallets' && m.skipWallets) return;
                r[f] = m.to; touched[c.key] = (touched[c.key] || 0) + 1;
            });
        });
    });
    return touched;
}
// Justificatifs (GridFS) dont le propriétaire est un compte qui n'a plus ce fichier dans son dossier.
// Vidéo -> face_video ; pièces image / PDF, par date d'envoi -> identity, identity_back, registration, activity (places libres seulement).
function docRelinkPlan(files, partners) {
    var byId = {}, ref = {};
    (partners || []).forEach(function(p) {
        if (!p || !p.id) return; byId[p.id] = p;
        var d = (p.verification && p.verification.docs) || {};
        Object.keys(d).forEach(function(k) { if (d[k] && d[k].id) ref[d[k].id] = true; });
    });
    var per = {}, orphanOwners = [];
    (files || []).forEach(function(f) {
        if (!f || ref[f.id]) return;
        if (!f.owner || !byId[f.owner]) { orphanOwners.push({ id: f.id, owner: f.owner || null, size: f.size || 0, type: f.contentType || null, created_at: f.created_at || null }); return; }
        (per[f.owner] = per[f.owner] || []).push(f);
    });
    var assigns = [];
    Object.keys(per).forEach(function(pid) {
        var docs = ((byId[pid].verification && byId[pid].verification.docs) || {});
        var list = per[pid].sort(function(a, b) { return (_t(a.created_at) || 0) - (_t(b.created_at) || 0); });
        var imgKinds = ['identity', 'identity_back', 'registration', 'activity'].filter(function(k) { return !docs[k]; });
        list.forEach(function(f) {
            var isVid = /^video\//.test(f.contentType || '');
            var kind = isVid ? (docs.face_video ? null : 'face_video') : (imgKinds.shift() || null);
            if (isVid && kind) docs.face_video = true; // réserve la place pour la suite de la boucle
            assigns.push({ partner_id: pid, file_id: f.id, kind: kind, content_type: f.contentType || null, size: f.size || 0, uploaded_at: f.created_at || null });
        });
    });
    return { assigns: assigns, orphan_files: orphanOwners };
}

module.exports = { plan: plan, serviceDrafts: serviceDrafts, relinkPlan: relinkPlan, applyRelink: applyRelink, docRelinkPlan: docRelinkPlan };
