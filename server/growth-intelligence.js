'use strict';
/**
 * GENESIS GROWTH INTELLIGENCE (admin › Croissance › « Recommandations », 2026-12-20, prompt 5 de FA GENESIS).
 * Logique pure et DÉTERMINISTE : mêmes données → mêmes recommandations, même ordre. Aucune IA ici.
 * Entrées : rapports de GENESIS PERFORMANCE (growth-performance.js), DEMAND INTELLIGENCE
 * (demand-intelligence.js, période actuelle + période précédente) et CONVERSION FUNNEL
 * (conversion-funnel.js), tous sur 30 jours, + l'état d'activation des prestataires.
 * Règles :
 *  - aucune recommandation sans seuil minimal de données (RULES) ; échantillon petit = avertissement ;
 *  - une « hausse » / « baisse » n'est dite QUE si la période précédente était entièrement mesurée ;
 *  - chaque recommandation : titre, explication, données, priorité, action, indicateur à suivre.
 * Historique (collection growth_recommendations) : syncHistory(), statut traitée / ignorée,
 * commentaires, relevé quotidien de l'indicateur (évolution).
 */
var DAY = 86400000;

var RULES = {
    min_demand: 5,          // demande minimale d'un métier pour recommander de recruter / relancer
    strong_demand: 10,      // en dessous : avertissement « petit échantillon » ; au-dessus : priorité haute
    rise_factor: 1.5,       // hausse = ×1,5 ET au moins +5 par rapport à la période précédente
    rise_min: 5,
    fiche_views: 10,        // fiches : au moins 10 consultations…
    fiche_views_strong: 30, // …30 et plus = priorité haute
    fiche_quote_rate: 5,    // …pour moins de 5 % de devis
    interest_min: 20,       // intérêt d'un métier (recherches + consultations) pour une campagne
    interest_factor: 2,     // et au moins 2 × l'intérêt moyen des métiers consultés
    no_service_min: 3,      // prestataires visibles sans prestation
    no_service_strong: 10,
    unfinished_min: 3,      // inscriptions prestataires non terminées
    photos_min: 3,          // prestataires en ligne avec photos manquantes
    traffic_low: 20,        // moins de 20 appareils sans compte en 30 jours = trafic trop faible
    traffic_drop_pct: -30,  // baisse de 30 % ou plus…
    traffic_drop_min: 20,   // …sur au moins 20 la période précédente
    clients_drop_min: 10,
    fiche_intent: 10, fiche_intent_min: 20,      // repris de conversion-funnel.js
    intent_signup: 30, intent_signup_min: 10,
    signup_paid: 20, signup_paid_min: 10,
    signup_form_share: 60, signup_form_min: 10,
    unpaid_min: 3,
    history_snapshots: 90,
    comment_max: 500
};
var CATEGORIES = {
    recrutement: 'Recrutement',
    activation: 'Activation des prestataires',
    optimisation: 'Optimisation commerciale',
    acquisition: 'Acquisition client',
    conversion: 'Conversion'
};
var PRIORITIES = { haute: 'PRIORITÉ HAUTE', moyenne: 'PRIORITÉ MOYENNE', surveiller: 'À SURVEILLER' };
var P_ORDER = { haute: 0, moyenne: 1, surveiller: 2 };
var C_ORDER = { recrutement: 0, activation: 1, optimisation: 2, conversion: 3, acquisition: 4 };

function _pl(n, one, many) { return n + ' ' + (n > 1 ? (many || one + 's') : one); }
function _pct(v) { return v === null || v === undefined ? '—' : String(v).replace('.', ',') + ' %'; }
function _r1(v) { return Math.round(v * 10) / 10; }
function _kpi(perf, key) { return perf && perf.kpis ? perf.kpis.find(function(k) { return k.key === key; }) || null : null; }

// Demande par métier de la période précédente, seulement si cette période était entièrement mesurée.
function _prevDemandMap(cur, prev) {
    if (!prev || !prev.ok || !prev.range || !prev.measured_since) return null;
    var both = prev.measured_since.both;
    if (!both || both > prev.range.from) return null;
    var m = {}; (prev.rows || []).forEach(function(r) { m[r.type] = r.demand; });
    return m;
}
// Hausse annoncée seulement sur un volume suffisant (jamais « 0 → 6 » sur un petit échantillon).
function _rising(cur, prev) { return prev !== null && prev !== undefined && cur >= RULES.strong_demand && cur >= RULES.rise_factor * prev && cur - prev >= RULES.rise_min; }

/**
 * input = { perf, demand, demandPrev, conversion, activation: { no_service, photos, unfinished }, now }
 * Retourne { ok, recommendations: [...], coverage: [...], base }.
 */
function buildRecommendations(input) {
    var now = input.now || Date.now();
    var perf = input.perf, dem = input.demand, conv = input.conversion, act = input.activation || {};
    var recos = [], coverage = [];
    function add(r) {
        r.category_label = CATEGORIES[r.category];
        r.priority_label = PRIORITIES[r.priority];
        if (r.sample && r.sample.n < r.sample.min) r.sample.small = true;
        recos.push(r);
    }

    // ── Demande par métier (recrutement, activation par métier, optimisation, acquisition) ──
    var rows = dem && dem.ok ? dem.rows || [] : [];
    var prevMap = _prevDemandMap(dem, input.demandPrev);
    var totalDemand = dem && dem.ok ? dem.totals.demand : 0;
    var trendNote = prevMap ? null : 'Période précédente pas entièrement mesurée : aucune hausse ni baisse n’est annoncée.';
    rows.forEach(function(r) {
        if (r.type === 'other') return;
        var prevD = prevMap ? (prevMap[r.type] || 0) : null;
        var rise = _rising(r.demand, prevD);
        var dataBase = [
            { label: 'Demande (recherches + devis)', value: r.demand },
            { label: 'Recherches', value: r.searches + (r.searches_missed ? ' dont ' + r.searches_missed + ' sans résultat' : '') },
            { label: 'Demandes de devis', value: r.quotes },
            { label: 'Prestataires actifs / opérationnels', value: r.active + ' / ' + r.operational }
        ];
        if (prevD !== null) dataBase.push({ label: 'Demande sur la période précédente', value: prevD });
        var sample = { n: r.demand, min: RULES.strong_demand, label: 'demandes' };
        var notOperational = r.active - r.operational;
        // Recrutement : demande sans aucun prestataire, ou forte demande avec trop peu d'opérationnels
        if (!r.custom && r.demand >= RULES.min_demand && ((r.class === 'no_offer' && r.active === 0) || (r.class === 'strong_short' && notOperational <= 0))) {
            add({
                key: 'recrutement:' + r.type, category: 'recrutement',
                priority: r.demand >= RULES.strong_demand || rise ? 'haute' : 'moyenne',
                title: 'Recruter des prestataires : ' + r.label,
                explanation: (rise ? 'La demande en ' + r.label + ' augmente (' + prevD + ' → ' + r.demand + ')' : _pl(r.demand, 'demande') + ' en ' + r.label + ' sur 30 jours')
                    + (r.operational ? ' pour seulement ' + _pl(r.operational, 'prestataire opérationnel', 'prestataires opérationnels') + '.' : ', et aucun prestataire opérationnel ne peut y répondre.'),
                data: dataBase, sample: sample,
                action: { label: 'Trouver des prestataires ' + r.label, kind: 'prospects', type: r.type },
                metric: { key: 'operational:' + r.type, label: 'Prestataires opérationnels en ' + r.label, value: r.operational, unit: 'n', goal: 'up' }
            });
        }
        // Activation par métier : demande réelle, prestataires inscrits mais non opérationnels
        if (r.demand >= RULES.min_demand && notOperational > 0 && (r.class === 'no_offer' || r.class === 'strong_short')) {
            add({
                key: 'activation:' + r.type, category: 'activation',
                priority: r.demand >= RULES.strong_demand ? 'haute' : 'moyenne',
                title: 'Relancer les prestataires ' + r.label,
                explanation: _pl(notOperational, 'prestataire') + ' ' + r.label + ' ' + (notOperational > 1 ? 'sont visibles mais ne peuvent' : 'est visible mais ne peut') + ' pas encore être réservé' + (notOperational > 1 ? 's' : '') + ' (prestation avec prix ou devis, ou vérification manquante), alors que ' + _pl(r.demand, 'demande') + ' sont arrivées sur 30 jours.',
                data: dataBase, sample: sample,
                action: { label: 'Voir les prestataires ' + r.label, kind: 'partners', type: r.type },
                metric: { key: 'operational:' + r.type, label: 'Prestataires opérationnels en ' + r.label, value: r.operational, unit: 'n', goal: 'up' }
            });
        }
        // Optimisation : fiches consultées, peu de devis
        if (!r.custom && r.operational > 0 && r.consultations >= RULES.fiche_views) {
            var qr = _r1(r.quotes * 100 / r.consultations);
            if (qr < RULES.fiche_quote_rate) add({
                key: 'optimisation:fiches:' + r.type, category: 'optimisation',
                priority: r.consultations >= RULES.fiche_views_strong ? 'haute' : 'moyenne',
                title: 'Fiches ' + r.label + ' consultées, peu de devis',
                explanation: 'Les fiches et prestations ' + r.label + ' sont ouvertes ' + _pl(r.consultations, 'fois', 'fois') + ' pour ' + _pl(r.quotes, 'demande') + ' de devis (' + _pct(qr) + '). Vérifier les informations, les tarifs, les photos et les boutons de réservation.',
                data: [
                    { label: 'Consultations (fiches + prestations)', value: r.consultations },
                    { label: 'Demandes de devis', value: r.quotes },
                    { label: 'Devis / consultations', value: _pct(qr) },
                    { label: 'Profils complets / opérationnels', value: r.complete + ' / ' + r.operational }
                ],
                sample: { n: r.consultations, min: 20, label: 'consultations' },
                action: { label: 'Voir les fiches ' + r.label, kind: 'partners', type: r.type },
                metric: { key: 'quote_rate:' + r.type, label: 'Devis pour 100 consultations (' + r.label + ')', value: qr, unit: 'pct', goal: 'up' }
            });
        }
    });
    // Acquisition : intérêt nettement au-dessus de la moyenne, offre disponible
    var interested = rows.filter(function(r) { return r.type !== 'other' && (r.searches_found + r.consultations) > 0; });
    var avgInterest = interested.length ? interested.reduce(function(s, r) { return s + r.searches_found + r.consultations; }, 0) / interested.length : 0;
    interested.forEach(function(r) {
        var it = r.searches_found + r.consultations;
        if (r.custom || r.operational < 1 || it < RULES.interest_min || interested.length < 2 || it < RULES.interest_factor * avgInterest) return;
        add({
            key: 'acquisition:interet:' + r.type, category: 'acquisition',
            priority: 'surveiller',
            title: 'Intérêt marqué pour ' + r.label + ' : campagne dédiée à tester',
            explanation: r.label + ' attire ' + _pl(it, 'recherche ou consultation', 'recherches et consultations') + ' sur 30 jours, soit ' + String(_r1(it / avgInterest)).replace('.', ',') + ' × la moyenne des métiers consultés, et ' + _pl(r.operational, 'prestataire opérationnel', 'prestataires opérationnels') + ' peut répondre. Une campagne locale dédiée (lien de suivi) permettrait de mesurer cet intérêt.',
            data: [
                { label: 'Recherches qui trouvent', value: r.searches_found },
                { label: 'Consultations', value: r.consultations },
                { label: 'Moyenne des métiers consultés', value: String(_r1(avgInterest)).replace('.', ',') },
                { label: 'Demandes de devis', value: r.quotes }
            ],
            sample: { n: it, min: RULES.interest_min, label: 'recherches et consultations' },
            action: { label: 'Créer un lien de suivi', kind: 'tab', tab: 'outils' },
            metric: { key: 'quotes:' + r.type, label: 'Demandes de devis en ' + r.label, value: r.quotes, unit: 'n', goal: 'up' }
        });
    });
    if (!dem || !dem.ok) coverage.push({ category: 'recrutement', note: 'Rapport de demande indisponible.' });
    else if (totalDemand < RULES.min_demand) coverage.push({ category: 'recrutement', note: 'Demande totale sur 30 jours : ' + totalDemand + ' (au moins ' + RULES.min_demand + ' par métier nécessaires pour recommander un recrutement).' });
    if (trendNote && dem && dem.ok) coverage.push({ category: 'recrutement', note: trendNote });

    // ── Activation globale ──
    if (act.no_service >= RULES.no_service_min) add({
        key: 'activation:sans_prestation', category: 'activation',
        priority: act.no_service >= RULES.no_service_strong ? 'haute' : 'moyenne',
        title: _pl(act.no_service, 'prestataire visible', 'prestataires visibles') + ' sans prestation publiée',
        explanation: (act.no_service > 1 ? 'Ces prestataires sont validés mais n’apparaissent' : 'Ce prestataire est validé mais n’apparaît') + ' chez aucun client tant qu’' + (act.no_service > 1 ? 'ils n’ont' : 'il n’a') + ' pas publié de prestation (prix ou devis). Une campagne d’activation est recommandée.',
        data: [{ label: 'Prestataires visibles sans prestation', value: act.no_service }],
        sample: null,
        action: { label: 'Voir et relancer « Sans prestation »', kind: 'partners_svc', group: 'none' },
        metric: { key: 'no_service', label: 'Prestataires visibles sans prestation', value: act.no_service, unit: 'n', goal: 'down' }
    });
    if (act.unfinished >= RULES.unfinished_min) add({
        key: 'activation:verification', category: 'activation',
        priority: 'surveiller',
        title: _pl(act.unfinished, 'inscription prestataire non terminée', 'inscriptions prestataires non terminées'),
        explanation: 'Dossier de vérification jamais envoyé ou refusé. Les relances automatiques (notification + e-mail) sont en cours ; un contact direct peut débloquer les dossiers les plus anciens.',
        data: [{ label: 'Vérification non terminée', value: act.unfinished }],
        sample: null,
        action: { label: 'Voir « Vérification non terminée »', kind: 'partners_verif', group: 'unfinished' },
        metric: { key: 'unfinished', label: 'Inscriptions prestataires non terminées', value: act.unfinished, unit: 'n', goal: 'down' }
    });
    if (act.photos >= RULES.photos_min) add({
        key: 'optimisation:photos', category: 'optimisation',
        priority: 'surveiller',
        title: _pl(act.photos, 'prestataire en ligne', 'prestataires en ligne') + ' avec des photos manquantes',
        explanation: 'Photo de prestation, de profil ou portfolio manquant : ces fiches convainquent moins.',
        data: [{ label: 'Prestataires avec photos manquantes', value: act.photos }],
        sample: null,
        action: { label: 'Voir et relancer « Photos manquantes »', kind: 'partners_svc', group: 'photos' },
        metric: { key: 'photos', label: 'Prestataires en ligne avec photos manquantes', value: act.photos, unit: 'n', goal: 'down' }
    });

    // ── Conversion (rapport CONVERSION FUNNEL) ──
    var R = {}, A = {};
    if (conv && conv.ok) { conv.rates.forEach(function(x) { R[x.key] = x; }); conv.abandons.forEach(function(x) { A[x.key] = x; }); }
    function rateReco(k, min, max, prio, key, title, expl, actn, metricLabel) {
        var r = R[k]; if (!r) return;
        if (r.of < min) { if (r.of > 0) coverage.push({ category: 'conversion', note: r.label + ' : ' + r.of + ' cas sur 30 jours (au moins ' + min + ' nécessaires).' }); return; }
        if (r.rate >= max) return;
        add({ key: key, category: 'conversion', priority: prio, title: title,
            explanation: expl + ' Seuil : ' + max + ' %.',
            data: [{ label: r.label, value: _pct(r.rate) }, { label: 'Calcul', value: r.n + ' sur ' + r.of }, { label: 'Dénominateur', value: r.denominator }].concat(r.delta_pts !== null ? [{ label: 'Évolution', value: (r.delta_pts > 0 ? '+' : '') + String(r.delta_pts).replace('.', ',') + ' points' }] : []),
            sample: { n: r.of, min: 20, label: 'cas' }, action: actn,
            metric: { key: 'rate:' + k, label: metricLabel, value: r.rate, unit: 'pct', goal: 'up' } });
    }
    rateReco('fiche_intent', RULES.fiche_intent_min, RULES.fiche_intent, 'haute', 'conversion:fiche_intention', 'Les visiteurs consultent les fiches sans manifester d’intention',
        'Sur ' + (R.fiche_intent ? R.fiche_intent.of : 0) + ' appareils ayant ouvert une fiche, ' + (R.fiche_intent ? R.fiche_intent.n : 0) + ' seulement ont tenté de réserver, contacter ou demander un devis. Analyser les obstacles à la réservation : prix visibles, photos, avis, bouton de réservation.',
        { label: 'Voir l’entonnoir', kind: 'tab', tab: 'conversion' }, 'Taux fiche → intention');
    rateReco('intent_signup', RULES.intent_signup_min, RULES.intent_signup, 'haute', 'conversion:intention_inscription', 'L’inscription fait perdre les visiteurs décidés',
        'Parmi les appareils qui ont tenté de réserver ou de contacter, peu créent un compte. Vérifier la longueur du formulaire et le message qui explique pourquoi le compte protège le paiement.',
        { label: 'Voir l’entonnoir', kind: 'tab', tab: 'conversion' }, 'Taux intention → inscription');
    rateReco('signup_paid', RULES.signup_paid_min, RULES.signup_paid, 'moyenne', 'conversion:inscription_commande', 'Les nouveaux inscrits commandent peu',
        'Peu de comptes créés sur 30 jours ont payé une commande. Proposer aux nouveaux inscrits des prestataires adaptés (Jérémie) dans leurs premiers jours.',
        { label: 'Voir l’entonnoir', kind: 'tab', tab: 'conversion' }, 'Taux inscription → commande payée');
    var sf = A.signup_opened_no_account;
    if (sf && sf.of >= RULES.signup_form_min && sf.share >= RULES.signup_form_share) add({
        key: 'conversion:formulaire', category: 'conversion', priority: 'moyenne',
        title: 'Formulaire d’inscription souvent abandonné',
        explanation: sf.n + ' appareils sur ' + sf.of + ' ont ouvert l’inscription sans aller jusqu’au compte (' + _pct(sf.share) + '). Seuil : ' + RULES.signup_form_share + ' %.',
        data: [{ label: 'Inscriptions ouvertes non terminées', value: sf.n + ' sur ' + sf.of }],
        sample: { n: sf.of, min: 20, label: 'appareils' },
        action: { label: 'Voir l’entonnoir', kind: 'tab', tab: 'conversion' },
        metric: { key: 'signup_form', label: 'Part des inscriptions ouvertes non terminées', value: sf.share, unit: 'pct', goal: 'down' }
    });
    var up = A.order_unpaid, unpaidOld = up ? up.old || 0 : 0;
    if (unpaidOld >= RULES.unpaid_min) add({
        key: 'conversion:paiement', category: 'conversion', priority: 'moyenne',
        title: 'Des commandes restent non payées',
        explanation: unpaidOld + ' commandes créées sur 30 jours ne sont pas payées après 24 h. Vérifier le parcours de paiement (carte, PayPal) sur téléphone.',
        data: [{ label: 'Commandes créées non payées', value: up.n + ' sur ' + up.of }, { label: 'Dont depuis plus de 24 h', value: unpaidOld }],
        sample: { n: up.of, min: 10, label: 'commandes' },
        action: { label: 'Voir les commandes', kind: 'section', section: 'commandes' },
        metric: { key: 'unpaid', label: 'Commandes créées non payées depuis plus de 24 h', value: unpaidOld, unit: 'n', goal: 'down' }
    });
    var pn = A.paid_not_completed, stale = pn ? pn.old || 0 : 0;
    if (stale >= 1) add({
        key: 'conversion:prestations_en_attente', category: 'conversion', priority: 'surveiller',
        title: 'Prestations payées non terminées depuis plus de 30 jours',
        explanation: _pl(stale, 'commande payée', 'commandes payées') + ' depuis plus de 30 jours n’' + (stale > 1 ? 'ont' : 'a') + ' pas de prestation terminée. Vérifier avec les prestataires et les clients concernés.',
        data: [{ label: 'Payées non terminées depuis plus de 30 jours', value: stale }],
        sample: null,
        action: { label: 'Voir les commandes', kind: 'section', section: 'commandes' },
        metric: { key: 'stale', label: 'Payées non terminées depuis plus de 30 jours', value: stale, unit: 'n', goal: 'down' }
    });
    if (!conv || !conv.ok) coverage.push({ category: 'conversion', note: 'Rapport de conversion indisponible.' });

    // ── Acquisition (rapport PERFORMANCE) ──
    var g = _kpi(perf, 'guests'), nc = _kpi(perf, 'new_clients');
    if (g && g.status === 'ok' && !g.partial_since && g.cur < RULES.traffic_low) add({
        key: 'acquisition:trafic_faible', category: 'acquisition', priority: 'haute',
        title: 'Trop peu de visiteurs pour tirer des conclusions',
        explanation: _pl(g.cur, 'appareil') + ' sans compte en 30 jours (moins de ' + RULES.traffic_low + '). La priorité est d’amener des visiteurs (campagnes avec lien de suivi) avant d’optimiser le parcours.',
        data: [{ label: 'Appareils sans compte (30 jours)', value: g.cur }].concat(g.compare === 'ok' ? [{ label: 'Période précédente', value: g.prev }] : []),
        sample: null,
        action: { label: 'Créer un lien de suivi', kind: 'tab', tab: 'outils' },
        metric: { key: 'guests', label: 'Appareils sans compte sur 30 jours', value: g.cur, unit: 'n', goal: 'up' }
    });
    else if (g && g.compare === 'ok' && g.prev >= RULES.traffic_drop_min && g.pct !== null && g.pct <= RULES.traffic_drop_pct) add({
        key: 'acquisition:baisse_visiteurs', category: 'acquisition', priority: 'moyenne',
        title: 'Baisse des visiteurs sans compte',
        explanation: 'Les visiteurs sans compte passent de ' + g.prev + ' à ' + g.cur + ' (' + String(g.pct).replace('.', ',') + ' %) par rapport aux 30 jours précédents. Vérifier les campagnes en cours et l’origine des visites.',
        data: [{ label: 'Période actuelle', value: g.cur }, { label: 'Période précédente', value: g.prev }, { label: 'Évolution', value: String(g.pct).replace('.', ',') + ' %' }],
        sample: null,
        action: { label: 'Voir l’origine des inscrits', kind: 'tab', tab: 'indicateurs' },
        metric: { key: 'guests', label: 'Appareils sans compte sur 30 jours', value: g.cur, unit: 'n', goal: 'up' }
    });
    if (g && g.compare !== 'ok' && g.status === 'ok') coverage.push({ category: 'acquisition', note: 'Visiteurs : période précédente pas entièrement mesurée, pas de comparaison.' });
    if (nc && nc.compare === 'ok' && nc.prev >= RULES.clients_drop_min && nc.pct !== null && nc.pct <= RULES.traffic_drop_pct) add({
        key: 'acquisition:baisse_inscriptions', category: 'acquisition', priority: 'moyenne',
        title: 'Baisse des inscriptions clients',
        explanation: 'Les inscriptions clients passent de ' + nc.prev + ' à ' + nc.cur + ' (' + String(nc.pct).replace('.', ',') + ' %) par rapport aux 30 jours précédents.',
        data: [{ label: 'Période actuelle', value: nc.cur }, { label: 'Période précédente', value: nc.prev }],
        sample: null,
        action: { label: 'Voir l’origine des inscrits', kind: 'tab', tab: 'indicateurs' },
        metric: { key: 'new_clients', label: 'Inscriptions clients sur 30 jours', value: nc.cur, unit: 'n', goal: 'up' }
    });

    recos.sort(function(a, b) { return P_ORDER[a.priority] - P_ORDER[b.priority] || C_ORDER[a.category] - C_ORDER[b.category] || (a.key < b.key ? -1 : 1); });
    var base = dem && dem.ok ? { from: dem.range.from, to: dem.range.to, days: dem.range.days } : null;
    return { ok: true, generated_at: new Date(now).toISOString(), base: base, recommendations: recos, coverage: coverage };
}

// ── Historique ────────────────────────────────────────────────────────────
// Une entrée par clé (même recommandation d'un jour à l'autre). Statut open | done | ignored.
function syncHistory(history, recos, now) {
    now = now || Date.now();
    var day = new Date(now).toISOString().slice(0, 10), iso = new Date(now).toISOString();
    var byKey = {}; (history || []).forEach(function(h) { if (h && h.key) byKey[h.key] = h; });
    var seen = {}, changed = false;
    recos.forEach(function(r) {
        seen[r.key] = true;
        var h = byKey[r.key];
        if (!h) {
            h = byKey[r.key] = { key: r.key, category: r.category, status: 'open', first_seen: iso, comments: [], snapshots: [] };
            changed = true;
        }
        if (!h.active) { h.active = true; h.resolved_at = null; changed = true; if (h.status === 'done' && h.status_at && now - Date.parse(h.status_at) > 0) h.redetected_at = iso; }
        h.last_seen = iso;
        h.last = r;
        var snap = { day: day, priority: r.priority, value: r.metric ? r.metric.value : null };
        var lastSnap = h.snapshots[h.snapshots.length - 1];
        if (!lastSnap || lastSnap.day !== day) { h.snapshots.push(snap); changed = true; }
        else if (lastSnap.value !== snap.value || lastSnap.priority !== snap.priority) { h.snapshots[h.snapshots.length - 1] = snap; changed = true; }
        if (h.snapshots.length > RULES.history_snapshots) h.snapshots = h.snapshots.slice(-RULES.history_snapshots);
        // Ignorée puis plus grave : signalé (jamais rouvert sans l'admin)
        if (h.status === 'ignored' && h.status_priority && P_ORDER[r.priority] < P_ORDER[h.status_priority]) h.priority_raised = true;
    });
    Object.keys(byKey).forEach(function(k) {
        var h = byKey[k];
        if (!seen[k] && h.active) { h.active = false; h.resolved_at = iso; changed = true; }
    });
    var list = Object.keys(byKey).map(function(k) { return byKey[k]; });
    return { history: list, changed: changed };
}
function setStatus(history, key, status, by, now) {
    if (['open', 'done', 'ignored'].indexOf(status) === -1) return { ok: false, error: 'Statut inconnu.' };
    var h = (history || []).find(function(x) { return x.key === key; });
    if (!h) return { ok: false, error: 'Recommandation introuvable.', code: 404 };
    var iso = new Date(now || Date.now()).toISOString();
    h.status = status; h.status_at = iso; h.status_by = by || '';
    h.status_priority = h.last ? h.last.priority : null;
    h.status_value = h.last && h.last.metric ? h.last.metric.value : null;
    h.priority_raised = false; h.redetected_at = null;
    if (status === 'open') { h.status_priority = null; h.status_value = null; }
    return { ok: true, entry: h };
}
function addComment(history, key, text, by, now) {
    var h = (history || []).find(function(x) { return x.key === key; });
    if (!h) return { ok: false, error: 'Recommandation introuvable.', code: 404 };
    var t = String(text || '').replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, RULES.comment_max);
    if (t.length < 2) return { ok: false, error: 'Commentaire vide.' };
    h.comments = (h.comments || []).concat([{ at: new Date(now || Date.now()).toISOString(), by: by || '', text: t }]).slice(-50);
    return { ok: true, entry: h };
}
// Vue renvoyée à l'admin : évolution de l'indicateur (1re détection → traitement → aujourd'hui).
function historyView(history) {
    return (history || []).filter(function(h) { return h && h.last; }).map(function(h) {
        var s = h.snapshots || [], first = s[0] || null, cur = s[s.length - 1] || null;
        return {
            key: h.key, category: h.category, status: h.status, status_at: h.status_at || null, active: !!h.active,
            first_seen: h.first_seen, last_seen: h.last_seen, resolved_at: h.resolved_at || null,
            priority_raised: !!h.priority_raised, redetected_at: h.redetected_at || null,
            comments: h.comments || [], reco: h.last,
            evolution: { first: first ? first.value : null, first_day: first ? first.day : null, at_status: h.status_value === undefined ? null : h.status_value, current: cur ? cur.value : null, current_day: cur ? cur.day : null, days: s.length },
            snapshots: s.slice(-30)
        };
    }).sort(function(a, b) {
        if (a.active !== b.active) return a.active ? -1 : 1;
        var pa = a.reco ? P_ORDER[a.reco.priority] : 9, pb = b.reco ? P_ORDER[b.reco.priority] : 9;
        return pa - pb || (C_ORDER[a.category] - C_ORDER[b.category]) || (a.key < b.key ? -1 : 1);
    });
}

module.exports = { RULES: RULES, CATEGORIES: CATEGORIES, PRIORITIES: PRIORITIES, buildRecommendations: buildRecommendations, syncHistory: syncHistory, setStatus: setStatus, addComment: addComment, historyView: historyView };
