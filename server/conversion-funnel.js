'use strict';
/**
 * GENESIS CONVERSION FUNNEL (admin › Croissance › « Conversion », 2026-12-20, prompt 4 de FA GENESIS).
 * Logique pure. Deux populations, JAMAIS reliées personne par personne :
 *  1. APPAREILS INVITÉS (guest_visits, mesure anonyme CNIL) : de l'ouverture de l'app jusqu'au compte
 *     client créé depuis cet appareil. Une personne = un appareil (téléphone + ordinateur = 2 ; données
 *     effacées = nouvel appareil). Chaque étape compte des APPAREILS UNIQUES, jamais des ouvertures.
 *  2. COMPTES CLIENTS (users, commandes, devis) : de l'inscription (tous canaux : app, site) à la
 *     prestation terminée. L'appareil invité n'est jamais rattaché au compte créé (changement
 *     d'identifiant à l'inscription = rupture assumée, expliquée dans l'interface).
 * Commandes : mêmes règles que Finance (déjà filtrées par _growthSource : ni ORD-DEMO, ni avant
 * FINANCE_REAL_START, ni comptes de test).
 */
var GP = require('./growth-performance');
var DAY = 86400000;

var RULES = {
    small: 5,                 // dénominateur < 5 : « petit échantillon », taux non interprété
    unpaid_abandon_hours: 24, // commande créée non payée depuis plus de 24 h = abandonnée
    paid_stale_days: 30,      // payée, non terminée depuis plus de 30 jours = à suivre
    reco_fiche_intent: 10,    // recommandation si fiche → intention < 10 % (sur au moins 20 appareils)
    reco_intent_signup: 30,   // intention → inscription < 30 % (sur au moins 10)
    reco_signup_paid: 20,     // inscription → commande payée < 20 % (sur au moins 10)
    reco_min_fiche: 20,
    reco_min: 10
};
// Correspondance des 12 événements demandés avec les données réelles de GENESIS.
var STEPS = [
    { key: 'app_open', label: 'Ouverture de l’app sans compte', source: 'guest', basis: 'appareils', mapping: '1re ouverture en mode invité (tous les choix : client, prestataire, connexion)' },
    { key: 'guest_session', label: 'Visite en tant que futur client', source: 'guest', basis: 'appareils', mapping: 'entrée « client » (ni « Je propose mes services », ni connexion à un compte existant)' },
    { key: 'provider_list_view', label: 'Liste de prestataires vue', source: 'guest', basis: 'appareils', mapping: 'écran Prestataires ou Explorer, ou conversation avec Jérémie' },
    { key: 'provider_profile_view', label: 'Fiche prestataire ouverte', source: 'guest', basis: 'appareils', mapping: 'action provider_profile', action: 'provider_profile' },
    { key: 'service_view', label: 'Prestation consultée', source: 'guest', basis: 'appareils', mapping: 'action service_view (mesurée depuis le 20 déc. 2026)', action: 'service_view' },
    { key: 'booking_intent', label: 'Intention de réservation ou de contact', source: 'guest', basis: 'appareils', mapping: 'actions booking_attempt (depuis le 20 déc. 2026) ou contact_attempt' },
    { key: 'quote_request', label: 'Demande de devis tentée', source: 'guest', basis: 'appareils', mapping: 'action quote_attempt (l’invité est invité à créer son compte)', action: 'quote_attempt' },
    { key: 'signup_started', label: 'Inscription ouverte', source: 'guest', basis: 'appareils', mapping: 'action signup_opened', action: 'signup_opened' },
    { key: 'signup_completed', label: 'Compte client créé depuis l’appareil', source: 'guest', basis: 'appareils', mapping: 'issue signup_client de l’appareil' },
    { key: 'account_created', label: 'Comptes clients créés (tous canaux)', source: 'account', basis: 'comptes', mapping: 'comptes clients créés sur la période (app et site), comptes de test exclus' },
    { key: 'booking_created', label: 'Réservation ou demande de devis créée', source: 'account', basis: 'comptes', mapping: 'au moins une commande créée ou une demande de devis envoyée' },
    { key: 'payment_completed', label: 'Première commande payée', source: 'account', basis: 'comptes', mapping: 'au moins une commande payée (acompte ou totalité), à ce jour' },
    { key: 'service_completed', label: 'Prestation terminée', source: 'account', basis: 'comptes', mapping: 'au moins une prestation terminée (validée ou soldée), à ce jour' }
];

function _t(v) { var t = v ? new Date(v).getTime() : NaN; return isNaN(t) ? null : t; }
function _rate(n, of) { return of > 0 ? Math.round(n * 1000 / of) / 10 : null; }
function _median(arr) {
    if (!arr.length) return null;
    var a = arr.slice().sort(function(x, y) { return x - y; }), m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function _isClientGuest(g) { return g && g.entry !== 'partner' && g.outcome !== 'login'; }
function _act(g, a) { return !!(g.actions && g.actions[a]); }
function _sawList(g) { var s = g.screens || {}; return !!(s.prestataires || s.explorer || _act(g, 'jeremie')); }
function _intent(g) { return _act(g, 'booking_attempt') || _act(g, 'contact_attempt') || _act(g, 'quote_attempt'); }
function _signed(g) { return g.outcome === 'signup_client'; }
function _firstIntentAt(g) {
    var f = g.action_first || {}, best = null;
    ['booking_attempt', 'contact_attempt', 'quote_attempt'].forEach(function(a) { var t = _t(f[a]); if (t !== null && (best === null || t < best)) best = t; });
    return best;
}

// Préparation commune (comptes ↔ commandes / devis, indexés par e-mail)
function _prepare(data, deps) {
    var byEmail = {};
    function rec(em) { return byEmail[em] || (byEmail[em] = { created: [], paid: [], completed: [], requests: [] }); }
    (data.orders || []).forEach(function(o) {
        var em = GP.orderEmail(o); if (!em) return;
        var r = rec(em), c = _t(o.created_at || o.createdAt);
        if (c !== null) r.created.push(c);
        if (GP.orderPaid(o) && !GP.orderCancelled(o)) {
            var pt = GP.orderPaidAt(o); if (pt !== null) r.paid.push(pt);
            if (deps.clientOrderCompleted(o)) { var ct = GP.orderCompletedAt(o); if (ct !== null) r.completed.push(ct); }
        }
    });
    (data.requests || []).forEach(function(q) {
        if (!q || q.transferred_from) return;
        var em = String(q.client_email || '').toLowerCase(), t = _t(q.created_at);
        if (em && t !== null) rec(em).requests.push(t);
    });
    Object.keys(byEmail).forEach(function(k) { var r = byEmail[k]; ['created', 'paid', 'completed', 'requests'].forEach(function(f) { r[f].sort(function(a, b) { return a - b; }); }); });
    return byEmail;
}

// Entonnoir pour une période [a, b] : appareils arrivés et comptes créés dans la période, suivis à ce jour.
function _funnel(data, byEmail, a, b) {
    var all = (data.guests || []).filter(function(g) { var t = _t(g && g.first_seen); return t !== null && t >= a && t <= b; });
    var G = all.filter(_isClientGuest);
    var A = (data.users || []).filter(function(u) { var t = _t(u.createdAt || u.created_at); return t !== null && t >= a && t <= b; });
    function cnt(arr, f) { return arr.filter(f).length; }
    function ev(arr, act) { return arr.reduce(function(s, g) { return s + ((g.actions && g.actions[act]) || 0); }, 0); }
    var accts = A.map(function(u) { return byEmail[String(u.email || '').toLowerCase()] || { created: [], paid: [], completed: [], requests: [] }; });
    var out = {
        app_open: { n: all.length },
        guest_session: { n: G.length, excluded_partner: cnt(all, function(g) { return g.entry === 'partner'; }), excluded_login: cnt(all, function(g) { return g.entry !== 'partner' && g.outcome === 'login'; }) },
        provider_list_view: { n: cnt(G, _sawList) },
        provider_profile_view: { n: cnt(G, function(g) { return _act(g, 'provider_profile'); }), events: ev(G, 'provider_profile') },
        service_view: { n: cnt(G, function(g) { return _act(g, 'service_view'); }), events: ev(G, 'service_view') },
        booking_intent: { n: cnt(G, function(g) { return _act(g, 'booking_attempt') || _act(g, 'contact_attempt'); }), events: ev(G, 'booking_attempt') + ev(G, 'contact_attempt') },
        quote_request: { n: cnt(G, function(g) { return _act(g, 'quote_attempt'); }), events: ev(G, 'quote_attempt') },
        signup_started: { n: cnt(G, function(g) { return _act(g, 'signup_opened'); }), events: ev(G, 'signup_opened') },
        signup_completed: { n: cnt(G, _signed) },
        account_created: { n: A.length },
        booking_created: { n: accts.filter(function(r) { return r.created.length || r.requests.length; }).length },
        payment_completed: { n: accts.filter(function(r) { return r.paid.length; }).length },
        service_completed: { n: accts.filter(function(r) { return r.completed.length; }).length }
    };
    // Taux (sous-ensembles exacts : le numérateur est TOUJOURS inclus dans le dénominateur)
    var prof = G.filter(function(g) { return _act(g, 'provider_profile'); });
    var intent = G.filter(_intent);
    var paidOrders = (data.orders || []).filter(function(o) { var t = GP.orderPaid(o) ? GP.orderPaidAt(o) : null; return t !== null && t >= a && t <= b && !GP.orderCancelled(o); });
    var paidDone = paidOrders.filter(function(o) { return data._completed(o); });
    var rates = {
        fiche_intent: { n: prof.filter(_intent).length, of: prof.length },
        intent_signup: { n: intent.filter(_signed).length, of: intent.length },
        signup_paid: { n: out.payment_completed.n, of: A.length },
        order_completed: { n: paidDone.length, of: paidOrders.length, in_progress: paidOrders.length - paidDone.length }
    };
    Object.keys(rates).forEach(function(k) { rates[k].rate = _rate(rates[k].n, rates[k].of); });
    return { steps: out, rates: rates, G: G, A: A, accts: accts, prof: prof, intent: intent, paidOrders: paidOrders };
}

function buildConversion(data, deps, q) {
    var now = data.now || Date.now();
    data._completed = function(o) { return deps.clientOrderCompleted(o); };
    var first = null;
    (data.guests || []).forEach(function(g) { var t = _t(g && g.first_seen); if (t !== null && (first === null || t < first)) first = t; });
    (data.users || []).forEach(function(u) { var t = _t(u && (u.createdAt || u.created_at)); if (t !== null && (first === null || t < first)) first = t; });
    var range = GP.parseRange(q || {}, now, first || now);
    if (range.error) return { ok: false, error: range.error };
    var byEmail = _prepare(data, deps);
    var cur = _funnel(data, byEmail, range.from, range.to);
    var prev = range.prevFrom !== null ? _funnel(data, byEmail, range.prevFrom, range.prevTo) : null;
    var ordersSince = _t(data.ordersSince) || 0;

    // Mesures récentes : 1re date connue de chaque action datée (action_first) et des actions récentes
    var since = { action_first: null, service_view: null, booking_attempt: null };
    (data.guests || []).forEach(function(g) {
        var f = g && g.action_first; if (!f) return;
        Object.keys(f).forEach(function(k) {
            var t = _t(f[k]); if (t === null) return;
            if (since.action_first === null || t < since.action_first) since.action_first = t;
            if ((k === 'service_view' || k === 'booking_attempt') && (since[k] === null || t < since[k])) since[k] = t;
        });
    });

    // ── A. Étapes ──
    var steps = STEPS.map(function(s) {
        var c = cur.steps[s.key], p = prev ? prev.steps[s.key] : null;
        var o = { key: s.key, label: s.label, source: s.source, basis: s.basis, mapping: s.mapping, n: c.n, events: c.events !== undefined ? c.events : null, prev: p ? p.n : null };
        if (s.key === 'guest_session') { o.excluded_partner = c.excluded_partner; o.excluded_login = c.excluded_login; }
        var ms = s.key === 'service_view' ? since.service_view : (s.key === 'booking_intent' ? since.booking_attempt : null);
        if (s.key === 'service_view' || s.key === 'booking_intent') {
            if (ms === null) o.measured_since = null; else if (ms > range.from) o.measured_since = GP.dayKey(ms);
            if (ms === null || ms > range.to) o.not_measured = s.key === 'service_view';
        }
        if (s.source === 'account' && ordersSince > range.from && s.key !== 'account_created') o.orders_since = GP.dayKey(ordersSince);
        // Période précédente pas (entièrement) mesurée : pas de valeur, jamais un 0 trompeur.
        if (p && ((s.key === 'service_view' || s.key === 'booking_intent') && (ms === null || ms > range.prevFrom))) o.prev = null, o.prev_unmeasured = true;
        if (p && s.source === 'account' && s.key !== 'account_created' && ordersSince > range.prevFrom) o.prev = null, o.prev_unmeasured = true;
        // Part d'une base qui CONTIENT l'étape (les actions des invités ne s'enchaînent pas dans un ordre fixe).
        var base = s.key === 'guest_session' ? 'app_open' : (s.source === 'guest' && s.key !== 'app_open' ? 'guest_session' : (s.source === 'account' && s.key !== 'account_created' ? 'account_created' : null));
        if (base && !o.not_measured) { o.of_base = _rate(c.n, cur.steps[base].n); o.base_label = { app_open: 'des ouvertures sans compte', guest_session: 'des visites futur client', account_created: 'des comptes créés' }[base]; }
        return o;
    });

    // ── B. Taux ──
    var RATE_DEFS = {
        fiche_intent: { label: 'Fiche → intention', num: 'appareils ayant manifesté une intention (réservation, contact ou devis)', den: 'appareils ayant ouvert au moins une fiche prestataire', scope: 'Appareils invités arrivés sur la période (futurs clients), suivis jusqu’à aujourd’hui. Chaque appareil compte une fois, même s’il a ouvert plusieurs fiches.' },
        intent_signup: { label: 'Intention → inscription', num: 'appareils ayant créé un compte client', den: 'appareils ayant manifesté une intention', scope: 'Mêmes appareils invités. Un compte créé ensuite sur un autre appareil ou sur le site n’est pas vu ici (aucun lien entre appareil et compte).' },
        signup_paid: { label: 'Inscription → commande payée', num: 'nouveaux clients ayant payé au moins une commande (à ce jour)', den: 'comptes clients créés sur la période (tous canaux)', scope: 'Suivi de cohorte : comptes créés sur la période, commandes payées jusqu’à aujourd’hui. Comptes de test exclus.' },
        order_completed: { label: 'Commande payée → prestation terminée', num: 'commandes terminées (validées ou soldées)', den: 'commandes payées sur la période, ni annulées ni remboursées', scope: 'Commandes dont le 1er paiement tombe dans la période, suivies jusqu’à aujourd’hui ; les commandes récentes peuvent être encore en cours.' }
    };
    var rates = Object.keys(RATE_DEFS).map(function(k) {
        var r = cur.rates[k], p = prev ? prev.rates[k] : null, d = RATE_DEFS[k];
        var o = { key: k, label: d.label, numerator: d.num, denominator: d.den, scope: d.scope, n: r.n, of: r.of, rate: r.rate,
                  status: r.of === 0 ? 'insufficient' : (r.of < RULES.small ? 'small' : 'ok'),
                  prev_rate: p ? p.rate : null, prev_of: p ? p.of : null, delta_pts: null };
        // Comparaison impossible si la mesure a commencé pendant la période précédente.
        var started = k === 'fiche_intent' ? since.booking_attempt : ((k === 'signup_paid' || k === 'order_completed') ? ordersSince : null);
        if (p && started !== null && started > range.prevFrom) { o.prev_rate = null; o.prev_of = null; o.prev_note = 'Pas de comparaison : mesure commencée le ' + GP.frDate(started) + ', pendant la période précédente.'; p = null; }
        if (p && p.rate !== null && r.rate !== null && p.of >= RULES.small && r.of >= RULES.small) o.delta_pts = Math.round((r.rate - p.rate) * 10) / 10;
        if (k === 'order_completed') o.in_progress = r.in_progress;
        if ((k === 'signup_paid' || k === 'order_completed') && ordersSince > range.from) o.orders_since = GP.dayKey(ordersSince);
        return o;
    });

    // ── C. Abandons ──
    var G = cur.G;
    var consultNoAction = cur.prof.filter(function(g) { return !_intent(g) && !_act(g, 'signup_opened') && !_signed(g); }).length;
    var intentNoSignup = cur.intent.filter(function(g) { return !_signed(g); }).length;
    var openedNoAccount = G.filter(function(g) { return _act(g, 'signup_opened') && !_signed(g); }).length;
    var opened = G.filter(function(g) { return _act(g, 'signup_opened'); }).length;
    var signupNoOrder = cur.accts.filter(function(r) { return !r.paid.length; }).length;
    var signupNothing = cur.accts.filter(function(r) { return !r.created.length && !r.requests.length; }).length;
    var unpaid = (data.orders || []).filter(function(o) { var c = _t(o.created_at || o.createdAt); return c !== null && c >= range.from && c <= range.to && !GP.orderPaid(o) && !GP.orderCancelled(o); });
    var unpaidOld = unpaid.filter(function(o) { return now - _t(o.created_at || o.createdAt) > RULES.unpaid_abandon_hours * 3600000; }).length;
    var createdInRange = (data.orders || []).filter(function(o) { var c = _t(o.created_at || o.createdAt); return c !== null && c >= range.from && c <= range.to; }).length;
    var notDone = cur.paidOrders.filter(function(o) { return !data._completed(o); });
    var notDoneOld = notDone.filter(function(o) { return now - GP.orderPaidAt(o) > RULES.paid_stale_days * DAY; }).length;
    var abandons = [
        { key: 'consult_no_action', label: 'Consultent sans agir', population: 'appareils invités', n: consultNoAction, of: cur.prof.length, of_label: 'appareils ayant ouvert une fiche', detail: 'Ont ouvert au moins une fiche, sans intention ni inscription.' },
        { key: 'intent_no_signup', label: 'Intention sans inscription', population: 'appareils invités', n: intentNoSignup, of: cur.intent.length, of_label: 'appareils avec une intention', detail: 'Ont tenté de réserver, contacter ou demander un devis, sans créer de compte depuis cet appareil.' },
        { key: 'signup_opened_no_account', label: 'Inscription ouverte, non terminée', population: 'appareils invités', n: openedNoAccount, of: opened, of_label: 'appareils ayant ouvert l’inscription', detail: 'Ont ouvert le formulaire d’inscription sans aller jusqu’au compte.' },
        { key: 'signup_no_order', label: 'Inscrits sans commande payée', population: 'comptes clients', n: signupNoOrder, of: cur.A.length, of_label: 'comptes créés sur la période', detail: signupNothing + ' n’ont encore ni commande ni demande de devis.' },
        { key: 'order_unpaid', label: 'Commandes créées non payées', population: 'commandes', old: unpaidOld, n: unpaid.length, of: createdInRange, of_label: 'commandes créées sur la période', detail: unpaidOld + ' depuis plus de ' + RULES.unpaid_abandon_hours + ' h (considérées abandonnées).' },
        { key: 'paid_not_completed', label: 'Payées, prestation non terminée', population: 'commandes', old: notDoneOld, n: notDone.length, of: cur.paidOrders.length, of_label: 'commandes payées sur la période', detail: notDoneOld + ' payée' + (notDoneOld > 1 ? 's' : '') + ' depuis plus de ' + RULES.paid_stale_days + ' jours ; les autres peuvent être simplement en cours.' }
    ];
    abandons.forEach(function(x) { x.share = _rate(x.n, x.of); x.small = x.of < RULES.small; });
    var main = abandons.filter(function(x) { return !x.small && x.n > 0; }).sort(function(a, b) { return (b.share - a.share) || (b.n - a.n); })[0];
    if (main) main.main = true;

    // ── D. Délais (médianes) ──
    function delays(arr) { var m = _median(arr); return { n: arr.length, median_ms: m === null ? null : Math.round(m) }; }
    var dFirstProf = [], dProfIntent = [], dIntentSignup = [];
    G.forEach(function(g) {
        var f = g.action_first || {}, fs = _t(g.first_seen), pv = _t(f.provider_profile), it = _firstIntentAt(g), oa = _t(g.outcome_at);
        if (fs !== null && pv !== null && pv >= fs) dFirstProf.push(pv - fs);
        if (pv !== null && it !== null && it >= pv) dProfIntent.push(it - pv);
        if (it !== null && _signed(g) && oa !== null && oa >= it) dIntentSignup.push(oa - it);
    });
    var dSignupPaid = [], dPaidDone = [];
    cur.A.forEach(function(u, i) {
        var c = _t(u.createdAt || u.created_at), r = cur.accts[i];
        if (c === null || c < ordersSince || !r.paid.length) return;
        var fp = r.paid.filter(function(t) { return t >= c; })[0];
        if (fp !== undefined) dSignupPaid.push(fp - c);
    });
    cur.paidOrders.forEach(function(o) {
        if (!data._completed(o)) return;
        var pt = GP.orderPaidAt(o), ct = GP.orderCompletedAt(o);
        if (pt !== null && ct !== null && ct >= pt) dPaidDone.push(ct - pt);
    });
    var guestTimed = since.action_first !== null ? GP.dayKey(since.action_first) : null;
    var timings = [
        Object.assign({ key: 'visit_profile', label: 'Première visite → première fiche ouverte', population: 'appareils invités', measured_since: guestTimed }, delays(dFirstProf)),
        Object.assign({ key: 'profile_intent', label: 'Fiche ouverte → intention', population: 'appareils invités', measured_since: guestTimed }, delays(dProfIntent)),
        Object.assign({ key: 'intent_signup', label: 'Intention → compte créé', population: 'appareils invités', measured_since: guestTimed }, delays(dIntentSignup)),
        Object.assign({ key: 'signup_paid', label: 'Inscription → première commande payée', population: 'comptes clients', measured_since: ordersSince > range.from ? GP.dayKey(ordersSince) : null }, delays(dSignupPaid)),
        Object.assign({ key: 'paid_done', label: 'Paiement → prestation terminée', population: 'commandes', measured_since: null }, delays(dPaidDone))
    ];
    timings.forEach(function(t) { t.status = t.n === 0 ? 'insufficient' : (t.n < RULES.small ? 'small' : 'ok'); });

    // ── E. Cohortes (semaine ou mois d'arrivée), suivies jusqu'à aujourd'hui ──
    var gran = range.days <= 120 ? 'week' : 'month';
    function bucketStart(t) {
        var d = new Date(t);
        if (gran === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
        var day = (d.getUTCDay() + 6) % 7;
        return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY;
    }
    var gB = {}, aB = {};
    G.forEach(function(g) {
        var k = bucketStart(_t(g.first_seen));
        var b = gB[k] || (gB[k] = { start: k, size: 0, profile: 0, intent: 0, signup: 0 });
        b.size++; if (_act(g, 'provider_profile')) b.profile++; if (_intent(g)) b.intent++; if (_signed(g)) b.signup++;
    });
    cur.A.forEach(function(u, i) {
        var c = _t(u.createdAt || u.created_at), k = bucketStart(c), r = cur.accts[i];
        var b = aB[k] || (aB[k] = { start: k, size: 0, paid: 0, paid_7d: 0, paid_30d: 0, completed: 0, age_days: Math.floor((now - k) / DAY) });
        b.size++;
        var fp = r.paid.filter(function(t) { return t >= c; })[0];
        if (r.paid.length) b.paid++;
        if (fp !== undefined && fp - c <= 7 * DAY) b.paid_7d++;
        if (fp !== undefined && fp - c <= 30 * DAY) b.paid_30d++;
        if (r.completed.length) b.completed++;
    });
    function rows(map, f) { return Object.keys(map).map(function(k) { return map[k]; }).sort(function(a, b) { return a.start - b.start; }).slice(-12).map(f); }
    var cohorts = {
        granularity: gran,
        guests: rows(gB, function(b) { return { start: GP.dayKey(b.start), size: b.size, profile: b.profile, intent: b.intent, signup: b.signup, profile_pct: _rate(b.profile, b.size), intent_pct: _rate(b.intent, b.size), signup_pct: _rate(b.signup, b.size) }; }),
        accounts: rows(aB, function(b) {
            // Un taux « en 7 / 30 jours » n'a de sens que si chaque compte de la cohorte a eu ce délai.
            var full7 = now - (b.start + (gran === 'month' ? 31 : 7) * DAY) >= 7 * DAY, full30 = now - (b.start + (gran === 'month' ? 31 : 7) * DAY) >= 30 * DAY;
            return { start: GP.dayKey(b.start), size: b.size, paid: b.paid, completed: b.completed, paid_pct: _rate(b.paid, b.size), completed_pct: _rate(b.completed, b.size),
                     paid_7d_pct: full7 ? _rate(b.paid_7d, b.size) : null, paid_30d_pct: full30 ? _rate(b.paid_30d, b.size) : null,
                     before_orders: b.start < ordersSince };
        })
    };

    // ── Recommandations (règles fixes, données à l'appui, indicateur de réussite) ──
    var R = {}; rates.forEach(function(r) { R[r.key] = r; });
    var recos = [];
    if (R.fiche_intent.of >= RULES.reco_min_fiche && R.fiche_intent.rate < RULES.reco_fiche_intent)
        recos.push({ step: 'Fiche → intention', priority: 'HAUTE', text: 'Les fiches attirent mais déclenchent peu d’intentions : mettre en avant prix, photos des prestations et avis, et un bouton de réservation visible.', data: R.fiche_intent.n + ' intention' + (R.fiche_intent.n > 1 ? 's' : '') + ' sur ' + R.fiche_intent.of + ' appareils ayant ouvert une fiche (' + String(R.fiche_intent.rate).replace('.', ',') + ' %).', metric: 'Taux fiche → intention' });
    if (R.intent_signup.of >= RULES.reco_min && R.intent_signup.rate < RULES.reco_intent_signup)
        recos.push({ step: 'Intention → inscription', priority: 'HAUTE', text: 'L’inscription demandée au moment de réserver fait perdre des clients : vérifier la longueur du formulaire et expliquer en une phrase pourquoi le compte protège le paiement.', data: R.intent_signup.n + ' compte' + (R.intent_signup.n > 1 ? 's' : '') + ' créé' + (R.intent_signup.n > 1 ? 's' : '') + ' sur ' + R.intent_signup.of + ' appareils avec une intention.', metric: 'Taux intention → inscription' });
    if (R.signup_paid.of >= RULES.reco_min && R.signup_paid.rate < RULES.reco_signup_paid)
        recos.push({ step: 'Inscription → commande payée', priority: 'MOYENNE', text: 'Les nouveaux inscrits commandent peu : leur proposer des prestataires adaptés (Jérémie) dans les premiers jours.', data: R.signup_paid.n + ' sur ' + R.signup_paid.of + ' nouveaux comptes ont payé une commande.', metric: 'Taux inscription → commande payée' });
    var ab = {}; abandons.forEach(function(x) { ab[x.key] = x; });
    if (unpaidOld >= 3) recos.push({ step: 'Commande → paiement', priority: 'MOYENNE', text: 'Des commandes restent non payées : vérifier le parcours de paiement (carte, PayPal) sur téléphone.', data: unpaidOld + ' commandes créées non payées depuis plus de ' + RULES.unpaid_abandon_hours + ' h.', metric: 'Commandes créées non payées' });
    if (notDoneOld >= 1) recos.push({ step: 'Paiement → prestation terminée', priority: 'À SURVEILLER', text: 'Des prestations payées ne sont pas terminées après ' + RULES.paid_stale_days + ' jours : vérifier avec les prestataires et les clients concernés.', data: notDoneOld + ' commande' + (notDoneOld > 1 ? 's' : '') + ' concernée' + (notDoneOld > 1 ? 's' : '') + '.', metric: 'Payées non terminées depuis plus de ' + RULES.paid_stale_days + ' jours' });

    var limits = [
        'Les appareils invités et les comptes ne sont jamais reliés (mesure anonyme) : le parcours se lit en deux parties, avec chacune son périmètre.',
        'Un appareil n’est pas une personne : une même personne sur téléphone et ordinateur compte deux fois ; une personne qui efface les données de l’app devient un nouvel appareil.',
        'Les actions répétées (plusieurs fiches ouvertes, plusieurs tentatives) ne comptent qu’une fois par appareil ; le nombre d’événements est indiqué à part.'
    ];
    if (since.action_first === null || since.action_first > range.from) limits.push('Délais des invités et ordre des actions : mesurés depuis le ' + (since.action_first === null ? '20 déc. 2026' : GP.frDate(since.action_first)) + ' seulement.');
    if (ordersSince > range.from) limits.push('Commandes réelles comptées depuis le ' + GP.frDate(ordersSince) + ' (mêmes règles que Finance) : les comptes plus anciens ont une partie de leur historique non comptée.');
    if (!recos.length) recos.push({ step: '', priority: 'À SURVEILLER', text: 'Pas de recommandation : aucun seuil n’est franchi, ou les volumes sont encore trop faibles pour conclure.', data: '', metric: '' });

    return {
        ok: true,
        generated_at: new Date(now).toISOString(),
        range: { kind: range.kind, label: range.label, days: range.days, from: GP.dayKey(range.from), to: GP.dayKey(range.to),
                 prev_from: range.prevFrom !== null ? GP.dayKey(range.prevFrom) : null, prev_to: range.prevTo !== null ? GP.dayKey(range.prevTo) : null },
        steps: steps, rates: rates, abandons: abandons, timings: timings, cohorts: cohorts, recommendations: recos,
        rules: RULES, limits: limits,
        bridge: 'Partie 1 : appareils invités arrivés sur la période. Partie 2 : comptes clients créés sur la période (tous canaux). Les deux populations se recoupent sans pouvoir être reliées : ne pas diviser l’une par l’autre.'
    };
}

module.exports = { RULES: RULES, STEPS: STEPS, buildConversion: buildConversion };
