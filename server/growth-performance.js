'use strict';
// GENESIS PERFORMANCE (admin → Croissance, 2026-12-20) — logique pure, testable sans serveur.
//
// Règles (voir CLAUDE.md) :
//  - périodes alignées sur des jours entiers UTC (même découpage que guest_visits / interest_signals) :
//    « 7 jours » = aujourd'hui + les 6 jours précédents, comparé aux 7 jours d'avant ;
//  - chaque indicateur dit ce qu'il compte (personnes, appareils, comptes, événements, commandes) ;
//  - une mesure qui a commencé APRÈS le début d'une période n'est jamais comparée (« Données
//    insuffisantes ») et la valeur est signalée « partielle » ; jamais de 0 à la place d'une absence ;
//  - aucune donnée inventée : tout vient des collections réelles (comptes de test exclus en amont).

var DAY = 86400000;
var DAYS_ALLOWED = [0, 7, 30, 90, 365];
var MAX_CUSTOM_DAYS = 1100;
var SMALL_SAMPLE = 5;

// Caches de conversion (2026-12-20, revue de performance) : les mêmes dates sont relues des millions de fois
// (une par appareil, par jour du graphique et par indicateur). Résultat identique, calcul ~10× plus rapide.
var _tCache = new Map(), _dkCache = new Map();
function _t(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isNaN(v) ? null : v;
    var c = _tCache.get(v);
    if (c !== undefined) return c;
    var t = Date.parse(v); t = isNaN(t) ? null : t;
    if (_tCache.size > 300000) _tCache.clear();
    _tCache.set(v, t);
    return t;
}
function dayKey(t) {
    var c = _dkCache.get(t);
    if (c !== undefined) return c;
    c = new Date(t).toISOString().slice(0, 10);
    if (_dkCache.size > 100000) _dkCache.clear();
    _dkCache.set(t, c);
    return c;
}
var _MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
function frDate(t) { var d = new Date(t); return d.getUTCDate() + ' ' + _MOIS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
function dayStart(key) { return Date.parse(key + 'T00:00:00.000Z'); }
function todayStart(now) { return dayStart(dayKey(now)); }
function _round2(n) { return Math.round(n * 100) / 100; }

// ── Période ─────────────────────────────────────────────────────────────────
// q = { days, from, to } ; firstDataAt = plus ancienne donnée connue (pour « Depuis le début »).
function parseRange(q, now, firstDataAt) {
    q = q || {}; now = now || Date.now();
    var today = todayStart(now);
    if (q.from || q.to) {
        var re = /^\d{4}-\d{2}-\d{2}$/;
        if (!re.test(String(q.from || '')) || !re.test(String(q.to || ''))) return { error: 'Dates invalides (format AAAA-MM-JJ).' };
        var f = dayStart(q.from), tt = dayStart(q.to);
        if (isNaN(f) || isNaN(tt)) return { error: 'Dates invalides.' };
        if (f > tt) return { error: 'La date de début doit précéder la date de fin.' };
        if (f > today) return { error: 'La période commence dans le futur.' };
        if (tt > today) tt = today;
        var n = Math.round((tt - f) / DAY) + 1;
        if (n > MAX_CUSTOM_DAYS) return { error: 'Période trop longue (3 ans maximum).' };
        var to = Math.min(tt + DAY - 1, now);
        return { kind: 'custom', days: n, from: f, to: to, prevFrom: f - n * DAY, prevTo: f - 1,
                 label: 'Du ' + q.from + ' au ' + dayKey(tt) };
    }
    var d = parseInt(q.days, 10);
    if (DAYS_ALLOWED.indexOf(d) === -1) d = 30;
    if (d === 0) {
        var start = firstDataAt ? todayStart(firstDataAt) : today;
        return { kind: 'all', days: Math.round((today - start) / DAY) + 1, from: start, to: now, prevFrom: null, prevTo: null, label: 'Depuis le début' };
    }
    var from = today - (d - 1) * DAY;
    return { kind: 'rolling', days: d, from: from, to: now, prevFrom: from - d * DAY, prevTo: from - 1, label: d === 365 ? '12 mois' : d + ' jours' };
}
function inR(t, a, b) { return t !== null && t >= a && t <= b; }
function dayInR(k, a, b) { return !!k && k >= dayKey(a) && k <= dayKey(b); }

// ── Commandes ───────────────────────────────────────────────────────────────
function orderEmail(o) { return String((o && ((o.client_info && o.client_info.email) || o.client_email || o.email || o.user_email)) || '').toLowerCase(); }
function orderPaid(o) { return !!o && (o.deposit_paid === true || o.balance_paid === true || o.client_validated === true || Number(o.amount_paid) > 0); }
function orderCancelled(o) { return !!o && (o.status === 'cancelled' || o.status === 'refunded' || !!o.refunded_at); }
// Date du 1er paiement — SANS repli sur la date de création (une commande créée n'est pas payée).
function orderPaidAt(o) { return _t(o.deposit_paid_at) || _t(o.paid_at) || _t(o.balance_paid_at) || _t(o.client_validated_at); }
// Date de fin — SANS repli sur updated_at (une modification ultérieure déplaçait la fin).
function orderCompletedAt(o) {
    if (o.client_validated && _t(o.client_validated_at)) return _t(o.client_validated_at);
    if (o.balance_paid && _t(o.balance_paid_at)) return _t(o.balance_paid_at);
    return _t(o.completed_at);
}
// Paiements datés d'une commande (acompte à sa date, solde à la sienne). Total = même montant que
// Growth._orderAmount / le « Revenu total » du tableau de bord.
function orderPayments(o) {
    var out = [];
    if (o.deposit_paid && Number(o.deposit_amount) > 0) out.push({ t: _t(o.deposit_paid_at) || orderPaidAt(o), amount: Number(o.deposit_amount) });
    if (o.balance_paid && Number(o.balance_amount) > 0) out.push({ t: _t(o.balance_paid_at) || orderPaidAt(o), amount: Number(o.balance_amount) });
    if (!out.length) {
        var a = Number(o.amount_paid) > 0 ? Number(o.amount_paid) : ((o.deposit_paid || o.client_validated) ? (Number(o.total_amount) || 0) : 0);
        if (a > 0) out.push({ t: orderPaidAt(o), amount: a });
    }
    return out;
}

// ── Préparation (une seule passe par collection) ────────────────────────────
function prepare(data, deps) {
    var now = data.now || Date.now();
    var completedFn = (deps && deps.clientOrderCompleted) || function(o) { return !!(o && (o.balance_paid || o.client_validated) && !orderCancelled(o)); };
    var guests = (data.guests || []).filter(function(g) { return g && g.outcome !== 'login' && _t(g.first_seen) !== null; });
    var users = (data.users || []).filter(Boolean);
    var orders = (data.orders || []).filter(Boolean);
    var paid = orders.filter(function(o) { return orderPaid(o) && !orderCancelled(o); });
    var firstPaidByEmail = {};
    paid.forEach(function(o) {
        var em = orderEmail(o), t = orderPaidAt(o);
        if (!em) return;
        // null = a payé, mais aucune date de paiement enregistrée (compté seulement « Depuis le début »)
        if (!(em in firstPaidByEmail)) firstPaidByEmail[em] = t;
        else if (t !== null && (firstPaidByEmail[em] === null || t < firstPaidByEmail[em])) firstPaidByEmail[em] = t;
    });
    var completedEmails = {};
    var completed = orders.filter(function(o) { return completedFn(o); });
    completed.forEach(function(o) { var em = orderEmail(o); if (em) completedEmails[em] = true; });
    var payments = [];
    paid.forEach(function(o) { orderPayments(o).forEach(function(p) { payments.push(p); }); });
    // Prises de contact = 1er message d'un client à un prestataire (une paire = un contact).
    var firstContact = {};
    (data.contacts || []).forEach(function(m) {
        if (!m || !m.client || !m.partner) return;
        var k = String(m.client).toLowerCase() + '|' + m.partner, t = _t(m.at);
        if (t === null) return;
        if (!(k in firstContact) || t < firstContact[k]) firstContact[k] = t;
    });
    var interest = (data.interest || []).filter(function(s) { return s && s.day && s.kind; });
    function minDay(kind) { var m = null; interest.forEach(function(s) { if (s.kind === kind && (!m || s.day < m)) m = s.day; }); return m ? dayStart(m) : null; }
    var activeMin = null;
    users.forEach(function(u) { (u.active_days || []).forEach(function(d) { if (!activeMin || d < activeMin) activeMin = d; }); });
    var actionFirstMin = {};
    guests.forEach(function(g) {
        var af = g.action_first || {};
        Object.keys(af).forEach(function(a) { var t = _t(af[a]); if (t !== null && (!(a in actionFirstMin) || t < actionFirstMin[a])) actionFirstMin[a] = t; });
    });
    var guestMin = null;
    guests.forEach(function(g) { var t = _t(g.first_seen); if (guestMin === null || t < guestMin) guestMin = t; });
    var firstDataAt = null;
    function seen(t) { if (t !== null && (firstDataAt === null || t < firstDataAt)) firstDataAt = t; }
    users.forEach(function(u) { seen(_t(u.createdAt || u.created_at)); });
    seen(guestMin);
    payments.forEach(function(p) { if (p.t !== null) seen(p.t); });
    return {
        now: now, guests: guests, users: users, orders: orders, paid: paid, completed: completed, payments: payments,
        firstPaidByEmail: firstPaidByEmail, completedEmails: completedEmails, firstContact: firstContact,
        requests: (data.requests || []).filter(function(r) { return r && !r.transferred_from; }),
        interest: interest, firstDataAt: firstDataAt,
        since: {
            guests: guestMin !== null ? todayStart(guestMin) : null,
            views: minDay('view'),
            services: minDay('service'),
            clients_active: activeMin ? dayStart(activeMin) : null,
            orders: _t(data.ordersSince) || 0,           // commandes réelles (règle Finance)
            accounts: 0, requests: 0, contacts: 0,
            signup_opened: guestMin !== null ? todayStart(guestMin) : null,
            action_first: actionFirstMin
        },
        completedFn: completedFn
    };
}

// Moment où un appareil invité a fait une action : horodatage exact depuis la mise en place
// d'action_first ; avant, rattaché à la première visite (le seul repère conservé).
function guestActionAt(g, a) {
    if (!g.actions || !g.actions[a]) return null;
    var af = g.action_first && _t(g.action_first[a]);
    return af !== null && af !== undefined ? af : _t(g.first_seen);
}
function guestActiveIn(g, a, b) {
    var days = g.days || [];
    if (days.length) return days.some(function(d) { return dayInR(d, a, b); });
    return inR(_t(g.first_seen), a, b) || inR(_t(g.last_seen), a, b);
}

// ── Indicateurs ─────────────────────────────────────────────────────────────
var KPI_DEFS = [
    { key: 'guests', label: 'Visiteurs invités', basis: 'appareils uniques', since: 'guests',
      help: 'Appareils entrés sans compte et actifs pendant la période (hors personnes qui se sont ensuite connectées à un compte existant). Un même visiteur sur deux appareils compte deux fois.' },
    { key: 'unique_visitors', label: 'Visiteurs uniques', basis: 'appareils invités + comptes clients', since: 'guests',
      help: 'Appareils invités actifs + clients connectés actifs (comptes distincts). Un invité qui crée son compte pendant la période peut compter deux fois : les deux ne sont jamais reliés (mesure anonyme).' },
    { key: 'profile_views', label: 'Fiches prestataires consultées', basis: 'événements', since: 'views',
      help: 'Ouvertures de fiche choisies par un visiteur ou un client (au plus une par visiteur, fiche et jour). Ce ne sont pas des personnes uniques. Prestataires, admin et comptes de test exclus.' },
    { key: 'quotes', label: 'Demandes de devis', basis: 'demandes', since: 'requests',
      help: 'Demandes de devis envoyées par des clients (hors demandes transmises automatiquement par Jérémie).' },
    { key: 'contacts', label: 'Prises de contact', basis: 'conversations', since: 'contacts',
      help: 'Premier message d’un client à un prestataire (une paire client–prestataire = un contact).' },
    { key: 'signup_opened', label: 'Ouvertures de l’inscription', basis: 'appareils uniques', since: 'signup_opened',
      help: 'Appareils invités qui ont ouvert le formulaire d’inscription. Avant la mise en place de l’horodatage exact, l’ouverture est rattachée à la première visite de l’appareil.' },
    { key: 'new_clients', label: 'Nouveaux comptes clients', basis: 'comptes', since: 'accounts',
      help: 'Comptes clients créés pendant la période (comptes de test exclus).' },
    { key: 'first_orders', label: 'Premières commandes payées', basis: 'clients', since: 'orders',
      help: 'Clients dont la toute première commande payée tombe dans la période.' },
    { key: 'revenue', label: 'Montant encaissé', basis: 'euros payés par les clients', unit: 'eur', since: 'orders',
      help: 'Acomptes, soldes et paiements uniques encaissés pendant la période (commandes annulées ou remboursées exclues). Même périmètre que Finance.' },
    { key: 'completed', label: 'Prestations terminées', basis: 'commandes', since: 'orders',
      help: 'Prestations terminées pendant la période (validées par le client ou soldées, tous modes de paiement).' }
];

// all = période « Depuis le début » : une donnée sans date (anomalie) y est comptée, jamais ailleurs.
function computeKpi(P, key, a, b, all) {
    function inA(t) { return t === null ? !!all : inR(t, a, b); }
    switch (key) {
        case 'guests': return P.guests.filter(function(g) { return guestActiveIn(g, a, b); }).length;
        case 'clients_active': return P.users.filter(function(u) { return (u.active_days || []).some(function(d) { return dayInR(d, a, b); }); }).length;
        case 'unique_visitors': return computeKpi(P, 'guests', a, b, all) + computeKpi(P, 'clients_active', a, b, all);
        case 'profile_views': return P.interest.reduce(function(s, x) { return s + (x.kind === 'view' && dayInR(x.day, a, b) ? (x.count || 1) : 0); }, 0);
        case 'service_views': return P.interest.reduce(function(s, x) { return s + (x.kind === 'service' && dayInR(x.day, a, b) ? (x.count || 1) : 0); }, 0);
        case 'quotes': return P.requests.filter(function(r) { return inR(_t(r.created_at || r.createdAt), a, b); }).length;
        case 'contacts': return Object.keys(P.firstContact).filter(function(k) { return inR(P.firstContact[k], a, b); }).length;
        case 'signup_opened': return P.guests.filter(function(g) { return inR(guestActionAt(g, 'signup_opened'), a, b); }).length;
        case 'new_clients': return P.users.filter(function(u) { return inR(_t(u.createdAt || u.created_at), a, b); }).length;
        case 'first_orders': return Object.keys(P.firstPaidByEmail).filter(function(e) { return inA(P.firstPaidByEmail[e]); }).length;
        case 'revenue': return _round2(P.payments.reduce(function(s, p) { return s + (inA(p.t) ? p.amount : 0); }, 0));
        case 'completed': return P.completed.filter(function(o) { return inA(orderCompletedAt(o)); }).length;
    }
    return null;
}

function trendOf(cur, prev) {
    if (cur === null || prev === null) return null;
    return cur > prev ? 'up' : (cur < prev ? 'down' : 'flat');
}
function pctOf(cur, prev) {
    if (cur === null || prev === null || prev === 0) return null;
    return Math.round((cur - prev) * 1000 / prev) / 10;
}

function buildKpis(P, range) {
    return KPI_DEFS.map(function(def) {
        var since = P.since[def.since];
        var out = { key: def.key, label: def.label, basis: def.basis, unit: def.unit || 'n', help: def.help,
                    cur: null, prev: null, delta: null, pct: null, trend: null, status: 'ok', partial_since: null, compare: 'ok' };
        if (since === null || since === undefined || since > range.to) { out.status = 'insufficient'; out.compare = 'insufficient'; return out; }
        out.cur = computeKpi(P, def.key, range.from, range.to, range.kind === 'all');
        if (since > range.from) out.partial_since = dayKey(since);
        if (def.key === 'unique_visitors') {
            var cs = P.since.clients_active;
            out.breakdown = { guests: computeKpi(P, 'guests', range.from, range.to),
                              clients: cs !== null && cs <= range.to ? computeKpi(P, 'clients_active', range.from, range.to) : null,
                              clients_since: cs !== null ? dayKey(cs) : null };
            if (cs !== null && cs > range.from) out.partial_since = dayKey(Math.max(cs, since));
            if (cs === null) out.note = 'Clients connectés : mesure pas encore démarrée, seuls les invités sont comptés.';
        }
        if (range.prevFrom === null) { out.compare = 'none'; return out; }
        var cmpSince = def.key === 'unique_visitors' ? Math.max(since, P.since.clients_active === null ? Infinity : P.since.clients_active) : since;
        if (cmpSince > range.prevFrom) { out.compare = 'insufficient'; return out; }
        out.prev = computeKpi(P, def.key, range.prevFrom, range.prevTo);
        out.delta = def.unit === 'eur' ? _round2(out.cur - out.prev) : out.cur - out.prev;
        out.pct = pctOf(out.cur, out.prev);
        out.trend = trendOf(out.cur, out.prev);
        return out;
    });
}

// ── Séries (graphiques) ─────────────────────────────────────────────────────
function mondayOf(t) { var d = new Date(todayStart(t)); var wd = (d.getUTCDay() + 6) % 7; return d.getTime() - wd * DAY; }
function buckets(range) {
    var span = range.to - range.from, out = [], cur, end;
    var gran = span <= 92 * DAY ? 'day' : (span <= 731 * DAY ? 'week' : 'month');
    if (gran === 'day') {
        for (cur = range.from; cur <= range.to; cur += DAY) out.push({ key: dayKey(cur), from: cur, to: Math.min(cur + DAY - 1, range.to) });
    } else if (gran === 'week') {
        for (cur = mondayOf(range.from); cur <= range.to; cur += 7 * DAY) out.push({ key: dayKey(Math.max(cur, range.from)), from: Math.max(cur, range.from), to: Math.min(cur + 7 * DAY - 1, range.to) });
    } else {
        var d = new Date(range.from); d = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
        while (d <= range.to) {
            var nx = new Date(d); nx = Date.UTC(nx.getUTCFullYear(), nx.getUTCMonth() + 1, 1);
            out.push({ key: dayKey(Math.max(d, range.from)).slice(0, 7), from: Math.max(d, range.from), to: Math.min(nx - 1, range.to) });
            d = nx;
        }
    }
    return { granularity: gran, list: out };
}
var SERIES_DEFS = [
    { key: 'guests', label: 'Visiteurs invités (appareils uniques)', kpi: 'guests', since: 'guests' },
    { key: 'clients_active', label: 'Clients connectés actifs (comptes uniques)', kpi: 'clients_active', since: 'clients_active' },
    { key: 'profile_views', label: 'Fiches consultées (événements)', kpi: 'profile_views', since: 'views' },
    { key: 'quotes', label: 'Demandes de devis', kpi: 'quotes', since: 'requests' },
    { key: 'new_clients', label: 'Inscriptions clients', kpi: 'new_clients', since: 'accounts' },
    { key: 'paid_orders', label: 'Commandes payées (1er paiement)', kpi: 'paid_orders', since: 'orders' },
    { key: 'completed', label: 'Prestations terminées', kpi: 'completed', since: 'orders' }
];
function buildSeries(P, range) {
    var bk = buckets(range);
    var paidAt = P.paid.map(orderPaidAt).filter(function(t) { return t !== null; });
    var series = SERIES_DEFS.map(function(def) {
        var since = P.since[def.since];
        var values = bk.list.map(function(b) {
            if (since === null || since === undefined || b.to < since) return null;   // pas encore mesuré : aucune barre (≠ 0)
            if (def.kpi === 'paid_orders') return paidAt.filter(function(t) { return inR(t, b.from, b.to); }).length;
            return computeKpi(P, def.kpi, b.from, b.to);
        });
        return { key: def.key, label: def.label, since: since !== null && since !== undefined ? dayKey(since) : null, values: values };
    });
    return { granularity: bk.granularity, buckets: bk.list.map(function(b) { return b.key; }), series: series };
}

// ── Parcours client (entonnoir) ─────────────────────────────────────────────
function guestDepth(g) {
    var a = g.actions || {};
    if (g.outcome === 'signup_client') return 5;
    if (a.signup_opened) return 4;
    if (a.quote_attempt || a.contact_attempt || a.booking_attempt) return 3;
    if (a.service_view) return 2;
    if (a.provider_profile) return 1;
    return 0;
}
function _rate(n, of) { return of > 0 ? Math.round(n * 1000 / of) / 10 : null; }
function buildFunnel(P, range) {
    var cohort = P.guests.filter(function(g) { return g.entry !== 'partner' && inR(_t(g.first_seen), range.from, range.to); });
    var labels = ['Visiteur invité', 'Consultation d’un prestataire', 'Consultation d’une prestation', 'Intention : réservation, devis ou contact', 'Ouverture de l’inscription', 'Compte client créé'];
    var counts = labels.map(function() { return 0; });
    cohort.forEach(function(g) { var d = guestDepth(g); for (var i = 0; i <= d; i++) counts[i]++; });
    var sinceSvc = P.since.action_first.service_view || null, sinceBook = P.since.action_first.booking_attempt || null;
    var guestSteps = labels.map(function(l, i) {
        var s = { label: l, n: counts[i], basis: 'appareils', rate: i ? _rate(counts[i], counts[i - 1]) : null, denominator: i ? labels[i - 1] : null };
        if (i === 2) s.measured_since = sinceSvc ? dayKey(sinceSvc) : null;
        if (i === 3 && sinceBook) s.note = 'Intention de réservation mesurée depuis le ' + dayKey(sinceBook) + ' (devis et contact avant).';
        return s;
    });
    if (!sinceSvc) guestSteps[2].note = 'Pas encore mesurée : comptée seulement quand l’appareil est allé plus loin.';
    else if (sinceSvc > range.from) guestSteps[2].note = 'Mesurée depuis le ' + frDate(sinceSvc) + ' : avant, comptée seulement quand l’appareil est allé plus loin.';
    var accounts = P.users.filter(function(u) { return inR(_t(u.createdAt || u.created_at), range.from, range.to); });
    var withPaid = accounts.filter(function(u) { return String(u.email || '').toLowerCase() in P.firstPaidByEmail; });
    var withDone = accounts.filter(function(u) { return !!P.completedEmails[String(u.email || '').toLowerCase()]; });
    var clientSteps = [
        { label: 'Nouveaux comptes clients', n: accounts.length, basis: 'comptes', rate: null, denominator: null },
        { label: 'Première commande payée', n: withPaid.length, basis: 'comptes', rate: _rate(withPaid.length, accounts.length), denominator: 'Nouveaux comptes clients' },
        { label: 'Prestation terminée', n: withDone.length, basis: 'comptes', rate: _rate(withDone.length, withPaid.length), denominator: 'Première commande payée' }
    ];
    var ordersSince = P.since.orders || 0;
    return {
        guest: { steps: guestSteps, cohort: 'Appareils invités arrivés pendant la période (entrée client), chacun compté à l’étape la plus avancée atteinte et dans toutes les étapes précédentes.' },
        client: { steps: clientSteps, cohort: 'Comptes clients créés pendant la période, suivis jusqu’à aujourd’hui (tous canaux, pas seulement les anciens invités).',
                  orders_partial_since: ordersSince > range.from ? dayKey(ordersSince) : null,
                  recent: range.to - range.from < 14 * DAY },
        bridge: 'Les comptes ne sont jamais reliés aux appareils invités (mesure anonyme) : les deux parties ne se suivent pas personne par personne.'
    };
}

// ── Synthèse hebdomadaire ───────────────────────────────────────────────────
function weeklyComment(k) {
    if (k.status === 'insufficient' || k.compare === 'insufficient' || k.prev === null) return 'Données insuffisantes pour comparer.';
    if (k.cur === 0 && k.prev === 0) return 'Aucune activité sur les deux semaines.';
    var small = Math.max(k.cur, k.prev) < SMALL_SAMPLE && k.unit !== 'eur';
    var dir = k.trend === 'up' ? 'En hausse' : (k.trend === 'down' ? 'En baisse' : 'Stable');
    if (small) return dir + ', mais petit volume (moins de ' + SMALL_SAMPLE + ') : à confirmer.';
    if (k.prev === 0) return 'Reprise : rien la semaine précédente.';
    if (k.pct !== null && k.pct >= 20) return 'Progression nette.';
    if (k.pct !== null && k.pct <= -20) return 'Recul marqué : point de blocage à examiner.';
    return dir === 'Stable' ? 'Stable.' : (k.trend === 'up' ? 'Légère hausse.' : 'Légère baisse.');
}
function buildWeekly(P, now) {
    var r = parseRange({ days: 7 }, now);
    return buildKpis(P, r).map(function(k) {
        return { key: k.key, label: k.label, basis: k.basis, unit: k.unit, cur: k.cur, prev: k.prev, delta: k.delta, pct: k.pct, trend: k.trend,
                 status: k.status, compare: k.compare, comment: weeklyComment(k) };
    });
}

// ── Rapport complet ─────────────────────────────────────────────────────────
function buildPerformance(data, deps, q) {
    var P = prepare(data, deps);
    var range = parseRange(q, P.now, P.firstDataAt);
    if (range.error) return { ok: false, error: range.error };
    return {
        ok: true,
        generated_at: new Date(P.now).toISOString(),
        range: { kind: range.kind, label: range.label, days: range.days, from: dayKey(range.from), to: dayKey(range.to),
                 prev_from: range.prevFrom !== null ? dayKey(range.prevFrom) : null, prev_to: range.prevTo !== null ? dayKey(range.prevTo) : null },
        kpis: buildKpis(P, range),
        series: buildSeries(P, range),
        funnel: buildFunnel(P, range),
        weekly: buildWeekly(P, P.now),
        measured_since: {
            guests: P.since.guests !== null ? dayKey(P.since.guests) : null,
            profile_views: P.since.views !== null ? dayKey(P.since.views) : null,
            service_views: P.since.services !== null ? dayKey(P.since.services) : null,
            clients_active: P.since.clients_active !== null ? dayKey(P.since.clients_active) : null,
            orders: P.since.orders ? dayKey(P.since.orders) : null
        }
    };
}

module.exports = {
    DAY: DAY, DAYS_ALLOWED: DAYS_ALLOWED, SMALL_SAMPLE: SMALL_SAMPLE, KPI_DEFS: KPI_DEFS,
    parseRange: parseRange, prepare: prepare, computeKpi: computeKpi, buildKpis: buildKpis, buildSeries: buildSeries,
    buildFunnel: buildFunnel, buildWeekly: buildWeekly, weeklyComment: weeklyComment, buildPerformance: buildPerformance,
    orderPaidAt: orderPaidAt, orderCompletedAt: orderCompletedAt, orderPayments: orderPayments, guestDepth: guestDepth, dayKey: dayKey,
    orderEmail: orderEmail, orderPaid: orderPaid, orderCancelled: orderCancelled, frDate: frDate
};
