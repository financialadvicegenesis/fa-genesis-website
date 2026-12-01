'use strict';
// ============================================================
// CROISSANCE (admin → « Croissance », 2026-12-01)
// ============================================================
// Logique pure (aucun accès disque ni réseau) : origine des inscriptions, normalisation des
// recherches sans résultat, et rapport de croissance (parcours, origine, demande non satisfaite,
// évolution par semaine). Les données sont lues par server.js et passées en paramètre.
//
// Vie privée : l'origine d'une inscription = un CANAL (Instagram, parrainage…) + la campagne
// éventuelle, jamais l'adresse complète de la page d'où vient la personne. Les recherches sans
// résultat sont comptées par jour, sans aucun lien avec une personne ni un appareil.

var DAY = 86400000;

// ── Origine des inscriptions ────────────────────────────────────────────────
var CHANNEL_LABELS = {
    parrainage: 'Parrainage',
    prospection: 'Invitation (prospection)',
    instagram: 'Instagram',
    facebook: 'Facebook',
    tiktok: 'TikTok',
    linkedin: 'LinkedIn',
    youtube: 'YouTube',
    x: 'X (Twitter)',
    snapchat: 'Snapchat',
    whatsapp: 'WhatsApp',
    email: 'E-mail',
    google: 'Google',
    recherche: 'Autre moteur de recherche',
    autre_site: 'Autre site',
    campagne: 'Autre campagne',
    app: 'Application (store, bouche-à-oreille)',
    direct: 'Accès direct au site',
    inconnu: 'Avant la mesure (origine inconnue)'
};

function _clean(s, max) {
    return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9._\- ]/g, '').trim().slice(0, max || 40);
}
function _host(h) {
    h = String(h || '').toLowerCase().trim();
    if (!/^[a-z0-9.-]{3,80}$/.test(h)) return '';
    return h.replace(/^www\./, '').replace(/^(m|l|lm|mobile)\./, '');
}

// Données envoyées par le formulaire d'inscription (acquisition.js) → objet rangé sur le compte.
function sanitizeAcquisition(input, opts) {
    opts = opts || {};
    var a = (input && typeof input === 'object') ? input : {};
    var platform = ['android', 'ios', 'web'].indexOf(a.platform) !== -1 ? a.platform : (opts.platform || 'web');
    var out = {
        source: _clean(a.source, 32),
        medium: _clean(a.medium, 32),
        campaign: _clean(a.campaign, 48),
        ref_host: _host(a.ref_host),
        platform: platform,
        captured_at: (typeof a.at === 'number' && a.at > 0 && a.at <= Date.now() + DAY) ? new Date(a.at).toISOString() : null
    };
    out.channel = channelOf(out, opts.referredBy);
    return out;
}

var SOURCE_MAP = [
    [/^(prospect|prospection|invitation|invite|recrutement)/, 'prospection'],
    [/^(instagram|insta|ig)$/, 'instagram'],
    [/^(facebook|fb|meta)$/, 'facebook'],
    [/^(tiktok|tt)$/, 'tiktok'],
    [/^(linkedin|li|lnkd)$/, 'linkedin'],
    [/^(youtube|yt)$/, 'youtube'],
    [/^(x|twitter)$/, 'x'],
    [/^(snapchat|snap)$/, 'snapchat'],
    [/^(whatsapp|wa)$/, 'whatsapp'],
    [/^(email|e-mail|mail|newsletter|brevo|sendinblue)$/, 'email'],
    [/^(google|adwords|gads)$/, 'google'],
    [/^(parrainage|referral|ref)$/, 'parrainage']
];
var HOST_MAP = [
    [/(^|\.)instagram\.com$/, 'instagram'],
    [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'facebook'],
    [/(^|\.)tiktok\.com$/, 'tiktok'],
    [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
    [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
    [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'x'],
    [/(^|\.)snapchat\.com$/, 'snapchat'],
    [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
    [/^(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|mail\.yahoo\.com)$/, 'email'],
    [/(^|\.)google\.[a-z.]{2,6}$/, 'google'],
    [/(^|\.)(bing\.com|duckduckgo\.com|qwant\.com|ecosia\.org|yahoo\.com|search\.brave\.com|startpage\.com)$/, 'recherche']
];
var OWN_HOSTS = /(^|\.)(fagenesis\.com|onrender\.com|github\.io|localhost)$/;

function channelOf(acq, referredBy) {
    if (referredBy) return 'parrainage';
    if (!acq) return 'inconnu';
    var src = _clean(acq.source, 32);
    if (src) {
        for (var i = 0; i < SOURCE_MAP.length; i++) if (SOURCE_MAP[i][0].test(src)) return SOURCE_MAP[i][1];
        return 'campagne';
    }
    var h = _host(acq.ref_host);
    if (h && !OWN_HOSTS.test(h)) {
        for (var j = 0; j < HOST_MAP.length; j++) if (HOST_MAP[j][0].test(h)) return HOST_MAP[j][1];
        return 'autre_site';
    }
    if (acq.platform === 'android' || acq.platform === 'ios') return 'app';
    return 'direct';
}

// ── Recherches sans résultat ────────────────────────────────────────────────
function _fold(s) {
    s = String(s == null ? '' : s).toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s;
}
// Texte d'une recherche, réduit au strict nécessaire : minuscules, sans e-mail, lien ni suite de
// chiffres (un numéro de téléphone tapé dans la recherche ne doit jamais être conservé).
function normDemandText(s) {
    s = _fold(s);
    s = s.replace(/\S+@\S+/g, ' ').replace(/https?:\/\/\S+|www\.\S+/g, ' ').replace(/\d{2,}/g, ' ');
    s = s.replace(/[^a-z0-9' -]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length >= 2 ? s.slice(0, 40) : '';
}

// Métier GENESIS évoqué par une recherche libre (« photographe mariage » → photographer).
var TYPE_KEYWORDS = {
    photographer: ['photo', 'shooting', 'portrait'],
    videographer: ['video', 'videaste', 'montage', 'clip', 'film', 'tournage'],
    marketer: ['marketing', 'marketeur', 'publicite', 'pub', 'ads'],
    media: ['media', 'presse', 'podcast', 'magazine', 'journalis'],
    community_manager: ['community', 'reseaux sociaux', 'social media', 'cm'],
    graphiste: ['graphis', 'logo', 'design', 'illustrat', 'branding', 'charte'],
    developpeur_web: ['develop', 'site web', 'site internet', 'application', 'appli', 'web'],
    pilote_drone: ['drone'],
    consultant: ['consult', 'conseil', 'coach', 'strategie', 'business plan'],
    coworking: ['cowork', 'bureau', 'salle de reunion', 'espace de travail'],
    animateur_evenementiel: ['evenement', 'animat', 'dj', 'soiree', 'mariage', 'anniversaire'],
    influencer: ['influen', 'ugc', 'createur de contenu']
};
function typeFromText(text) {
    var t = _fold(text);
    if (!t) return '';
    var keys = Object.keys(TYPE_KEYWORDS);
    for (var i = 0; i < keys.length; i++) {
        var kws = TYPE_KEYWORDS[keys[i]];
        for (var j = 0; j < kws.length; j++) {
            var kw = kws[j];
            if (kw.length <= 3 ? new RegExp('(^|[^a-z])' + kw + '([^a-z]|$)').test(t) : t.indexOf(kw) !== -1) return keys[i];
        }
    }
    return '';
}

// Recherche suivante d'une même personne : « affinage » (on tape la suite, on ajoute une ville)
// ou « élargissement » (on efface) ? Sert à ne compter qu'UNE recherche sans résultat quand
// l'annuaire est interrogé à chaque lettre tapée.
function _ext(a, b) { // b prolonge-t-il a ?
    if (!a) return true;
    if (!b) return false;
    return b.indexOf(a) === 0;
}
function compareSearches(prev, next) {
    if (!prev || !next || prev.category !== next.category) return 'other';
    var refine = _ext(prev.term, next.term) && _ext(prev.city, next.city);
    var broaden = _ext(next.term, prev.term) && _ext(next.city, prev.city);
    if (refine && !broaden) return 'refine';
    if (broaden && !refine) return 'broaden';
    if (refine && broaden) return 'same';
    return 'other';
}

// ── Rapport ─────────────────────────────────────────────────────────────────
function _t(iso) { var t = iso ? new Date(iso).getTime() : NaN; return isNaN(t) ? null : t; }
function _orderEmail(o) {
    return String((o && ((o.client_info && o.client_info.email) || o.client_email || o.email || o.user_email)) || '').toLowerCase();
}
function _orderPaid(o) {
    return !!o && (o.deposit_paid === true || o.balance_paid === true || o.client_validated === true || Number(o.amount_paid) > 0);
}
function _orderCancelled(o) { return !!o && (o.status === 'cancelled' || o.status === 'refunded' || !!o.refunded_at); }
function _orderPaidAt(o) { return _t(o.deposit_paid_at) || _t(o.paid_at) || _t(o.balance_paid_at) || _t(o.client_validated_at) || _t(o.created_at); }
// Montant réellement réglé par le client (même calcul que le « Revenu total » du tableau de bord).
function _orderAmount(o) {
    var a = 0;
    if (o.deposit_paid) a += Number(o.deposit_amount) || 0;
    if (o.balance_paid) a += Number(o.balance_amount) || 0;
    if (!a && Number(o.amount_paid) > 0) a = Number(o.amount_paid);
    if (!a && (o.deposit_paid || o.client_validated)) a = Number(o.total_amount) || 0;
    return a;
}
function _round2(n) { return Math.round(n * 100) / 100; }
function _median(arr) {
    if (!arr.length) return null;
    var s = arr.slice().sort(function(a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function _mondayUTC(t) {
    var d = new Date(t); d.setUTCHours(0, 0, 0, 0);
    var wd = (d.getUTCDay() + 6) % 7; // lundi = 0
    return d.getTime() - wd * DAY;
}

/**
 * data : { users, partners, orders, requests, guests, signals, now, days }   (days = 0 → depuis le début)
 * deps : { clientOrderCompleted, partnerIsListed, partnerListedInType, serviceCategoryOf, partnerTypes, typeLabel }
 */
function buildReport(data, deps) {
    var now = data.now || Date.now();
    var days = data.days || 0;
    var since = days ? now - days * DAY : 0;
    var prevSince = days ? since - days * DAY : null;
    var users = data.users || [], partners = data.partners || [], orders = data.orders || [];
    var requests = data.requests || [], guests = data.guests || [], signals = data.signals || [];
    var types = (deps.partnerTypes || []).filter(function(t) { return t.value !== 'other'; });
    var label = deps.typeLabel || function(t) { return t; };
    function inP(t) { return t !== null && t >= since && t <= now; }
    function inPrev(t) { return prevSince !== null && t !== null && t >= prevSince && t < since; }

    var partnerById = {};
    partners.forEach(function(p) { if (p && p.id) partnerById[p.id] = p; });
    function orderCategory(o) {
        var p = partnerById[o.partner_id];
        if (!p) return '';
        var sid = o.partner_service_id || o.service_id;
        var s = sid ? (p.services || []).find(function(x) { return x && x.id === sid; }) : null;
        return s ? deps.serviceCategoryOf(s, p) : (p.partner_type || '');
    }

    // Commandes payées (hors annulées / remboursées), par client
    var paidOrders = orders.filter(function(o) { return _orderPaid(o) && !_orderCancelled(o); });
    var byEmail = {};
    paidOrders.forEach(function(o) {
        var em = _orderEmail(o); if (!em) return;
        (byEmail[em] = byEmail[em] || []).push(o);
    });

    // ── Indicateurs (période et période précédente) ──
    function kpi(fnCur) { return { cur: fnCur(inP), prev: days ? fnCur(inPrev) : null }; }
    var kpis = {
        new_clients: kpi(function(f) { return users.filter(function(u) { return f(_t(u.createdAt || u.created_at)); }).length; }),
        new_partners: kpi(function(f) { return partners.filter(function(p) { return f(_t(p.createdAt || p.created_at)); }).length; }),
        paid_orders: kpi(function(f) { return paidOrders.filter(function(o) { return f(_orderPaidAt(o)); }).length; }),
        gmv: kpi(function(f) { return _round2(paidOrders.filter(function(o) { return f(_orderPaidAt(o)); }).reduce(function(s, o) { return s + _orderAmount(o); }, 0)); }),
        completed: kpi(function(f) {
            return orders.filter(function(o) {
                return deps.clientOrderCompleted(o) && f(_t(o.client_validated_at || o.balance_paid_at || o.completed_at || o.updated_at));
            }).length;
        }),
        guests: kpi(function(f) { return guests.filter(function(g) { return f(_t(g.first_seen)); }).length; })
    };

    // ── Parcours clients (inscrits pendant la période) ──
    var cohortClients = users.filter(function(u) { return inP(_t(u.createdAt || u.created_at)); });
    var cFirst = 0, cDone = 0, cRepeat = 0, delays = [];
    cohortClients.forEach(function(u) {
        var mine = byEmail[String(u.email || '').toLowerCase()] || [];
        if (!mine.length) return;
        cFirst++;
        if (mine.some(deps.clientOrderCompleted)) cDone++;
        if (mine.length >= 2) cRepeat++;
        var first = Math.min.apply(null, mine.map(_orderPaidAt).filter(function(x) { return x !== null; }));
        var created = _t(u.createdAt || u.created_at);
        if (isFinite(first) && created !== null && first >= created) delays.push((first - created) / DAY);
    });
    var medDelay = _median(delays);
    var funnelClients = [
        { key: 'signup', label: 'Inscrits', n: cohortClients.length },
        { key: 'first_order', label: 'Première commande payée', n: cFirst },
        { key: 'completed', label: 'Prestation terminée', n: cDone },
        { key: 'repeat', label: 'Deuxième commande (fidélisés)', n: cRepeat }
    ];

    // ── Parcours prestataires (inscrits pendant la période) ──
    var cohortPartners = partners.filter(function(p) { return inP(_t(p.createdAt || p.created_at)); });
    function pSent(p) {
        var st = (p.verification && p.verification.status) || 'none';
        return st === 'submitted' || st === 'verified' || p.accountStatus === 'active' || !!p.verification_grandfathered;
    }
    function pActive(p) { return p.accountStatus === 'active'; }
    function pService(p) { return (p.services || []).some(function(s) { return s && s.active !== false; }); }
    var funnelPartners = [
        { key: 'signup', label: 'Inscrits', n: cohortPartners.length },
        { key: 'dossier', label: 'Justificatifs envoyés', n: cohortPartners.filter(pSent).length },
        { key: 'active', label: 'Compte validé', n: cohortPartners.filter(pActive).length },
        { key: 'service', label: 'Prestation publiée', n: cohortPartners.filter(function(p) { return pActive(p) && pService(p); }).length },
        { key: 'mission', label: 'Première mission terminée', n: cohortPartners.filter(function(p) { return !!p.first_mission_completed_at; }).length }
    ];
    var siretPending = cohortPartners.filter(function(p) { return p.verification && p.verification.siret_pending && !p.verification.legal_profile; }).length;
    function biggestDrop(steps) {
        var best = null;
        for (var i = 1; i < steps.length; i++) {
            var lost = steps[i - 1].n - steps[i].n;
            if (lost > 0 && (!best || lost > best.lost)) best = { from: steps[i - 1].label, to: steps[i].label, lost: lost, of: steps[i - 1].n };
        }
        return best;
    }

    // ── Origine des inscriptions ──
    var acq = {};
    function row(ch) { return acq[ch] || (acq[ch] = { channel: ch, label: CHANNEL_LABELS[ch] || ch, clients: 0, clients_ordered: 0, partners: 0, partners_active: 0 }); }
    cohortClients.forEach(function(u) {
        var ch = channelOf(u.acquisition || null, u.referredBy);
        var r = row(ch); r.clients++;
        if ((byEmail[String(u.email || '').toLowerCase()] || []).length) r.clients_ordered++;
    });
    cohortPartners.forEach(function(p) {
        var ch = channelOf(p.acquisition || null, p.referredBy);
        var r = row(ch); r.partners++;
        if (pActive(p)) r.partners_active++;
    });
    var acquisition = Object.keys(acq).map(function(k) { return acq[k]; })
        .sort(function(a, b) { return (b.clients + b.partners) - (a.clients + a.partners); });
    var campaigns = {};
    cohortClients.concat(cohortPartners).forEach(function(x) {
        var c = x.acquisition && x.acquisition.campaign;
        if (c) campaigns[c] = (campaigns[c] || 0) + 1;
    });

    // ── Demande non satisfaite ──
    var sinceDay = since ? new Date(since).toISOString().slice(0, 10) : '';
    var sig = signals.filter(function(s) { return s && s.day >= sinceDay; });
    var misses = {};
    sig.forEach(function(s) {
        var k = [s.source, s.term || '', s.category || '', s.city || ''].join('|');
        var m = misses[k] || (misses[k] = { source: s.source, term: s.term || '', category: s.category || '', city: s.city || '', count: 0, last_day: '' });
        m.count += s.count || 1;
        if (s.day > m.last_day) m.last_day = s.day;
    });
    var missList = Object.keys(misses).map(function(k) {
        var m = misses[k];
        m.type = m.category || typeFromText(m.term);
        m.type_label = m.type ? label(m.type) : '';
        return m;
    }).sort(function(a, b) { return b.count - a.count || (b.last_day > a.last_day ? 1 : -1); });

    // Devis restés sans prestataire : personne d'autre dans le secteur, ou aucun prestataire
    // contacté n'a accepté (transfert par Jérémie).
    var quoteMisses = [];
    requests.forEach(function(r) {
        if (!r || r.transferred_from || !inP(_t(r.created_at))) return;
        var noOne = !!r.no_transfer_candidates_at || (r.transfer && (r.transfer.status === 'no_candidates' || r.transfer.status === 'none_accepted'));
        if (!noOne) return;
        var p = partnerById[r.partner_id];
        var cat = (r.transfer && r.transfer.category) || (p && p.partner_type) || '';
        quoteMisses.push({ category: cat, type_label: cat ? label(cat) : '', reason: r.no_transfer_candidates_at || (r.transfer && r.transfer.status === 'no_candidates') ? 'no_candidates' : 'none_accepted', created_at: r.created_at });
    });

    // Offre et demande par métier → métiers à recruter en priorité
    var byType = {};
    types.forEach(function(t) { byType[t.value] = { type: t.value, label: label(t.value), listed: 0, orders: 0, quotes: 0, missed_searches: 0, missed_jeremie: 0, missed_quotes: 0 }; });
    partners.forEach(function(p) {
        if (!deps.partnerIsListed(p)) return;
        types.forEach(function(t) { if (deps.partnerListedInType(p, t.value)) byType[t.value].listed++; });
    });
    paidOrders.forEach(function(o) { if (!inP(_orderPaidAt(o))) return; var c = orderCategory(o); if (byType[c]) byType[c].orders++; });
    requests.forEach(function(r) {
        if (!r || r.transferred_from || !inP(_t(r.created_at))) return;
        var p = partnerById[r.partner_id]; var c = (r.transfer && r.transfer.category) || (p && p.partner_type) || '';
        if (byType[c]) byType[c].quotes++;
    });
    missList.forEach(function(m) {
        if (!byType[m.type]) return;
        if (m.source === 'jeremie') byType[m.type].missed_jeremie += m.count; else byType[m.type].missed_searches += m.count;
    });
    quoteMisses.forEach(function(q) { if (byType[q.category]) byType[q.category].missed_quotes++; });
    var supply = Object.keys(byType).map(function(k) {
        var x = byType[k];
        x.unmet = x.missed_searches + x.missed_jeremie + x.missed_quotes;
        x.demand = x.orders + x.quotes;
        // Priorité de recrutement : demandes non satisfaites d'abord (un métier demandé SANS aucun
        // prestataire passe devant), puis demande par prestataire visible.
        x.priority = x.unmet * 3 + (!x.listed && (x.unmet || x.demand) ? 5 : 0) + (x.demand ? x.demand / Math.max(1, x.listed) : 0);
        return x;
    }).sort(function(a, b) { return b.priority - a.priority || a.listed - b.listed; });

    // ── Évolution sur 12 semaines ──
    var weeks = [];
    var w0 = _mondayUTC(now) - 11 * 7 * DAY;
    for (var i = 0; i < 12; i++) weeks.push({ week_start: new Date(w0 + i * 7 * DAY).toISOString().slice(0, 10), t: w0 + i * 7 * DAY, clients: 0, partners: 0, paid_orders: 0, gmv: 0 });
    function wIdx(t) { if (t === null || t < w0) return -1; var k = Math.floor((t - w0) / (7 * DAY)); return k >= 0 && k < 12 ? k : -1; }
    users.forEach(function(u) { var k = wIdx(_t(u.createdAt || u.created_at)); if (k >= 0) weeks[k].clients++; });
    partners.forEach(function(p) { var k = wIdx(_t(p.createdAt || p.created_at)); if (k >= 0) weeks[k].partners++; });
    paidOrders.forEach(function(o) { var k = wIdx(_orderPaidAt(o)); if (k >= 0) { weeks[k].paid_orders++; weeks[k].gmv += _orderAmount(o); } });
    weeks.forEach(function(w) { w.gmv = _round2(w.gmv); delete w.t; });

    var withAcq = cohortClients.concat(cohortPartners).filter(function(x) { return x.acquisition; }).length;
    return {
        ok: true,
        period_days: days,
        generated_at: new Date(now).toISOString(),
        kpis: kpis,
        funnel_clients: { steps: funnelClients, biggest_drop: biggestDrop(funnelClients), median_days_to_first_order: medDelay === null ? null : Math.round(medDelay * 10) / 10 },
        funnel_partners: { steps: funnelPartners, biggest_drop: biggestDrop(funnelPartners), siret_pending: siretPending },
        acquisition: { rows: acquisition, measured: withAcq, total: cohortClients.length + cohortPartners.length, campaigns: campaigns },
        unmet: {
            searches: missList.filter(function(m) { return m.source === 'search'; }).slice(0, 60),
            jeremie: missList.filter(function(m) { return m.source === 'jeremie'; }).slice(0, 30),
            quotes: quoteMisses,
            total: missList.reduce(function(s, m) { return s + m.count; }, 0) + quoteMisses.length
        },
        supply: supply,
        weekly: weeks
    };
}

module.exports = {
    CHANNEL_LABELS: CHANNEL_LABELS,
    sanitizeAcquisition: sanitizeAcquisition,
    channelOf: channelOf,
    normDemandText: normDemandText,
    typeFromText: typeFromText,
    compareSearches: compareSearches,
    buildReport: buildReport
};
