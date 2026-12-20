'use strict';
/**
 * GENESIS DEMAND INTELLIGENCE (admin › Croissance › « Demande », 2026-12-20, prompt 3 de FA GENESIS).
 * Logique pure : compare la demande exprimée (recherches, consultations, devis) à l'offre réelle
 * (prestataires actifs, profils complets, prestataires opérationnels, prestations publiées), métier par
 * métier, et propose une action de recrutement. Aucune donnée personnelle en sortie (agrégats seulement).
 *
 * Sources (toutes anonymes ou agrégées) :
 *  - interest_signals { day, kind: search|view|service, type, count } : recherches QUI TROUVENT,
 *    fiches et prestations consultées (une fois par visiteur et par jour) ;
 *  - demand_signals { day, source: search|jeremie, term, category, city, count } : recherches SANS
 *    résultat (texte réduit, métier filtré, ville filtrée) et métiers demandés à Jérémie sans prestataire ;
 *  - partner_requests : demandes de devis (hors demandes transmises par Jérémie : pas de double compte) ;
 *  - partners : offre (comptes de test déjà retirés par _growthSource).
 *
 * Normalisation des métiers (point F) : un texte recherché est rattaché à un métier SEULEMENT par
 *  (1) le filtre de métier choisi dans l'annuaire, ou (2) une équivalence VALIDÉE par l'admin
 *  (collection trade_aliases). Le dictionnaire de mots-clés (Growth.typeFromText) ne sert qu'à
 *  PROPOSER une équivalence, jamais à l'appliquer. Majuscules / accents / espaces sont déjà réduits
 *  à l'enregistrement (normDemandText) : « Community Manager » = « community manager », mais « CM »
 *  attend une validation.
 */
var GP = require('./growth-performance');

var DAY = 86400000;
// Règles de classement (affichées dans l'admin, à ne changer qu'avec l'accord de FA GENESIS).
var RULES = {
    min_total: 20,          // demande totale minimale sur la période pour classer les métiers entre eux
    small: 5,               // en dessous : faible / à surveiller
    strong_min: 10,         // forte demande : au moins 10 expressions de besoin…
    strong_factor: 1.5,     // …et 1,5 × la moyenne des métiers demandés
    min_operational: 3,     // offre insuffisante : moins de 3 prestataires opérationnels…
    max_per_provider_30d: 10, // …ou plus de 10 demandes par prestataire opérationnel sur 30 jours
    fiche_min_views: 10,    // fiches à améliorer : au moins 10 consultations…
    fiche_quote_rate: 0.05, // …et moins de 5 % de devis rapportés aux consultations
    services_per_provider: 2, // prestations à développer : moins de 2 prestations par prestataire opérationnel
    city_min_signals: 20    // carte par ville : au moins 20 signaux localisés
};
var CLASSES = {
    strong_short: 'FORTE DEMANDE — OFFRE INSUFFISANTE',
    strong_ok: 'FORTE DEMANDE — OFFRE DISPONIBLE',
    moderate: 'DEMANDE MODÉRÉE',
    weak: 'FAIBLE DEMANDE',
    no_offer: 'AUCUNE OFFRE DISPONIBLE',
    insufficient: 'DONNÉES INSUFFISANTES'
};
var ACTIONS = {
    find: 'Trouver des prestataires',
    contact: 'Contacter les prestataires existants',
    fiches: 'Améliorer les fiches',
    services: 'Développer les prestations',
    watch: 'Surveiller la demande'
};
var OTHER_DOMAIN = 'Autres métiers';
var CUSTOM_DOMAIN = 'Métiers hors catalogue';

function _fold(s) {
    s = String(s == null ? '' : s).toLowerCase();
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s;
}
// Ville : comparaison EXACTE après réduction (minuscules, accents, code postal, tirets) — jamais
// « ressemblante ». « Montpellier 34000 » = « montpellier » ; « Montpelier » reste une autre ville.
function cityKey(c) {
    var s = _fold(c).replace(/\b\d{4,5}\b/g, ' ').replace(/\bcedex\b/g, ' ').replace(/[-_'’.,()]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length >= 2 && s.length <= 40 ? s : '';
}
function _titleCity(k) { return k.replace(/(^|\s)([a-z])/g, function(m, a, b) { return a + b.toUpperCase(); }); }
function slugify(label) {
    return _fold(label).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
}
function _round1(n) { return Math.round(n * 10) / 10; }
var _MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
function frDay(k) { var d = new Date(k + 'T12:00:00Z'); return d.getUTCDate() + ' ' + _MOIS[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }

// Équivalences validées : { term → { target, label } } (target = valeur PARTNER_TYPES, 'custom:<slug>' ou 'ignore').
function aliasMap(aliases) {
    var m = {};
    (aliases || []).forEach(function(a) { if (a && a.term && a.target) m[a.term] = a; });
    return m;
}

/**
 * data : { partners, requests, interest, demand, aliases, now }
 * deps : { types: [{value,label}], domains: {type: domain}, partnerIsListed, partnerListedInType,
 *          serviceCategoryOf, partnerProfileGaps, serviceBookable(s), verificationDone(p), cityOf(p),
 *          typeFromText(term) }
 * q    : { days | from,to, city, type, domain }
 */
function buildDemand(data, deps, q) {
    q = q || {};
    var now = data.now || Date.now();
    var interest = data.interest || [], demand = data.demand || [];
    // 1re donnée mesurée (début de la période « Depuis le début »)
    var firstDay = null;
    interest.concat(demand).forEach(function(s) { if (s && s.day && (!firstDay || s.day < firstDay)) firstDay = s.day; });
    var range = GP.parseRange(q, now, firstDay ? Date.parse(firstDay + 'T00:00:00Z') : now);
    if (range.error) return { ok: false, error: range.error };
    var fromDay = GP.dayKey(range.from), toDay = GP.dayKey(range.to);
    function inDays(day) { return !!day && day >= fromDay && day <= toDay; }
    function inR(t) { return t !== null && !isNaN(t) && t >= range.from && t <= range.to; }
    var periodDays = Math.max(1, Math.round((range.to - range.from) / DAY));

    var types = (deps.types || []).filter(function(t) { return t && t.value; });
    var labelOf = {}; types.forEach(function(t) { labelOf[t.value] = t.label; });
    var domains = deps.domains || {};
    var aliases = aliasMap(data.aliases);
    var cityQ = cityKey(q.city || ''), typeQ = String(q.type || ''), domainQ = String(q.domain || '');

    // ── Lignes par métier (catalogue + métiers hors catalogue validés) ──
    var rows = {};
    function row(key, label, domain, custom) {
        return rows[key] || (rows[key] = {
            type: key, label: label, domain: domain, custom: !!custom,
            searches: 0, searches_found: 0, searches_missed: 0, jeremie: 0, views: 0, service_views: 0, quotes: 0,
            active: 0, complete: 0, operational: 0, services: 0, bookable: 0
        });
    }
    types.forEach(function(t) { row(t.value, t.label, t.value === 'other' ? OTHER_DOMAIN : (domains[t.value] || OTHER_DOMAIN)); });
    Object.keys(aliases).forEach(function(term) {
        var a = aliases[term];
        if (String(a.target).indexOf('custom:') === 0) row(a.target, a.label || a.target.slice(7), CUSTOM_DOMAIN, true);
    });

    // ── Offre ──
    var cityCounts = {}, cityLabels = {};
    (data.partners || []).forEach(function(p) {
        if (!p || p.is_test || !deps.partnerIsListed(p)) return;
        var ck = cityKey(deps.cityOf ? deps.cityOf(p) : p.city);
        if (ck) {
            cityCounts[ck] = (cityCounts[ck] || 0) + 1;
            var raw = String((deps.cityOf ? deps.cityOf(p) : p.city) || '').trim();
            if (!cityLabels[ck]) cityLabels[ck] = {};
            cityLabels[ck][raw] = (cityLabels[ck][raw] || 0) + 1;
        }
        if (cityQ && ck !== cityQ) return;
        var complete = (deps.partnerProfileGaps(p) || []).length === 0;
        var verified = !!deps.verificationDone(p);
        types.forEach(function(t) {
            if (!deps.partnerListedInType(p, t.value)) return;
            var r = rows[t.value];
            r.active++;
            if (complete) r.complete++;
            var svc = (p.services || []).filter(function(s) { return s && s.active !== false && deps.serviceCategoryOf(s, p) === t.value; });
            r.services += svc.length;
            // Réservable = publiée avec un prix, « Devis » ou coworking, chez un prestataire vérifié (opérationnel).
            var bk = verified ? svc.filter(function(s) { return deps.serviceBookable(s); }).length : 0;
            r.bookable += bk;
            if (bk) r.operational++;
        });
    });
    function cityLabel(k) {
        var m = cityLabels[k]; if (!m) return _titleCity(k);
        // Libellé le plus fréquent, sans code postal (« Montpellier 34000 » → « Montpellier »)
        var best = Object.keys(m).sort(function(a, b) { return m[b] - m[a]; }).map(function(x) { return x.replace(/\b\d{4,5}\b/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(function(x) { return x.length >= 2; })[0];
        return best || _titleCity(k);
    }

    // ── Demande ──
    var since = { interest: null, demand: null };
    interest.forEach(function(s) {
        if (!s || !s.day) return;
        if (!since.interest || s.day < since.interest) since.interest = s.day;
        if (cityQ || !inDays(s.day) || !rows[s.type]) return;   // non localisé : rien quand une ville est choisie
        var n = s.count || 1;
        if (s.kind === 'search') { rows[s.type].searches_found += n; }
        else if (s.kind === 'view') rows[s.type].views += n;
        else if (s.kind === 'service') rows[s.type].service_views += n;
    });
    var misses = {}, located = 0, cityMiss = {};
    demand.forEach(function(s) {
        if (!s || !s.day) return;
        if (!since.demand || s.day < since.demand) since.demand = s.day;
        if (!inDays(s.day)) return;
        var n = s.count || 1, sck = cityKey(s.city || '');
        if (sck) { located += n; cityMiss[sck] = (cityMiss[sck] || 0) + n; }
        if (cityQ && sck !== cityQ) return;
        var target = s.category || '', how = s.category ? 'category' : '';
        if (!target && s.term && aliases[s.term]) { target = aliases[s.term].target; how = 'alias'; }
        if (target && target !== 'ignore' && rows[target]) {
            if (s.source === 'jeremie') rows[target].jeremie += n; else rows[target].searches_missed += n;
        }
        if (s.source === 'search' && s.term) {
            var m = misses[s.term] || (misses[s.term] = { term: s.term, count: 0, last_day: '', categories: {} });
            m.count += n;
            if (s.day > m.last_day) m.last_day = s.day;
            if (s.category) m.categories[s.category] = (m.categories[s.category] || 0) + n;
        }
    });
    var partnerById = {}; (data.partners || []).forEach(function(p) { if (p) partnerById[p.id] = p; });
    (data.requests || []).forEach(function(r) {
        if (!r || r.transferred_from) return;
        var t = Date.parse(r.created_at || ''); if (!inR(t)) return;
        var p = partnerById[r.partner_id];
        if (!p) return;                                         // prestataire de test retiré ou supprimé
        if (cityQ && cityKey(deps.cityOf ? deps.cityOf(p) : p.city) !== cityQ) return;
        var sv = (p.services || []).find(function(s) { return s && s.id === r.service_id; });
        var c = sv ? deps.serviceCategoryOf(sv, p) : ((r.transfer && r.transfer.category) || p.partner_type || '');
        if (rows[c]) rows[c].quotes++;
    });

    // ── Calculs et classement ──
    var list = Object.keys(rows).map(function(k) {
        var r = rows[k];
        r.searches = r.searches_found + r.searches_missed + r.jeremie;
        r.consultations = r.views + r.service_views;
        r.demand = r.searches + r.quotes;
        r.ratio = r.operational ? _round1(r.demand / r.operational) : null;
        r.per_provider_30d = r.operational ? _round1(r.demand * 30 / periodDays / r.operational) : null;
        return r;
    }).filter(function(r) {
        if (typeQ && r.type !== typeQ) return false;
        if (domainQ && r.domain !== domainQ) return false;
        // « Autre » et métiers hors catalogue : seulement s'il s'y passe quelque chose
        if ((r.type === 'other' || r.custom) && !r.active && !r.demand && !r.consultations) return false;
        return true;
    });
    var total = list.reduce(function(s, r) { return s + r.demand; }, 0);
    var demanded = list.filter(function(r) { return r.demand > 0; });
    var avg = demanded.length ? total / demanded.length : 0;
    var enough = total >= RULES.min_total;
    list.forEach(function(r) {
        var cls, why;
        if (!r.operational) { cls = 'no_offer'; why = r.active ? r.active + ' prestataire' + (r.active > 1 ? 's' : '') + ' actif' + (r.active > 1 ? 's' : '') + ', aucun opérationnel.' : 'Aucun prestataire dans ce métier.'; }
        else if (r.demand === 0) { cls = 'weak'; why = 'Aucune recherche ni demande de devis sur la période.'; }
        else if (!enough) { cls = 'insufficient'; why = 'Demande totale de la période trop faible (' + total + ' < ' + RULES.min_total + ') pour comparer les métiers.'; }
        else if (r.demand >= RULES.strong_min && r.demand >= RULES.strong_factor * avg) {
            var short = r.operational < RULES.min_operational || r.per_provider_30d > RULES.max_per_provider_30d;
            cls = short ? 'strong_short' : 'strong_ok';
            why = r.demand + ' demandes (moyenne des métiers demandés : ' + _round1(avg) + ') pour ' + r.operational + ' prestataire' + (r.operational > 1 ? 's' : '') + ' opérationnel' + (r.operational > 1 ? 's' : '') + '.';
        }
        else if (r.demand >= RULES.small) { cls = 'moderate'; why = r.demand + ' demandes sur la période.'; }
        else { cls = 'weak'; why = 'Moins de ' + RULES.small + ' demandes sur la période.'; }
        r.class = cls; r.class_label = CLASSES[cls]; r.class_why = why;
        var act = 'watch', detail = '';
        if (cls === 'no_offer') {
            if (r.active) { act = 'contact'; detail = (r.active > 1 ? 'Relancer les ' + r.active + ' prestataires de ce métier pour qu’ils publient' : 'Relancer le prestataire de ce métier pour qu’il publie') + ' une prestation (prix ou devis) et termine' + (r.active > 1 ? 'nt' : '') + ' sa vérification.'; }
            else if (r.demand >= RULES.small) { act = 'find'; detail = r.demand + ' demandes et aucun prestataire : recruter dans ce métier.'; }
            else if (r.demand > 0) detail = r.demand + ' demande' + (r.demand > 1 ? 's' : '') + ' seulement : à confirmer avant de recruter.';
        } else if (cls === 'strong_short') {
            act = r.active > r.operational ? 'contact' : 'find';
            detail = r.active > r.operational
                ? (r.active - r.operational) + ' prestataire' + (r.active - r.operational > 1 ? 's' : '') + ' actif' + (r.active - r.operational > 1 ? 's' : '') + ' mais pas opérationnel' + (r.active - r.operational > 1 ? 's' : '') + ' : les relancer, puis recruter.'
                : 'Recruter de nouveaux prestataires dans ce métier.';
        } else if (cls === 'strong_ok') {
            if (r.consultations >= RULES.fiche_min_views && r.quotes / r.consultations < RULES.fiche_quote_rate) { act = 'fiches'; detail = r.consultations + ' consultations pour ' + r.quotes + ' devis : fiches et prestations à rendre plus convaincantes.'; }
            else if (r.services / r.operational < RULES.services_per_provider) { act = 'services'; detail = r.services + ' prestation' + (r.services > 1 ? 's' : '') + ' publiée' + (r.services > 1 ? 's' : '') + ' pour ' + r.operational + ' prestataire' + (r.operational > 1 ? 's' : '') + ' : encourager de nouvelles offres.'; }
            else detail = 'Offre suffisante aujourd’hui ; les disponibilités des prestataires ne sont pas mesurées.';
        } else if (cls === 'moderate') {
            if (r.complete < r.operational) { act = 'fiches'; detail = (r.operational - r.complete) + ' prestataire' + (r.operational - r.complete > 1 ? 's' : '') + ' opérationnel' + (r.operational - r.complete > 1 ? 's' : '') + ' sans profil complet (photo, photos des prestations, portfolio).'; }
        }
        r.action = act; r.action_label = ACTIONS[act]; r.action_detail = detail;
    });
    var ORDER = { strong_short: 0, no_offer: 1, strong_ok: 2, moderate: 3, insufficient: 4, weak: 5 };
    list.sort(function(a, b) { return b.demand - a.demand || ORDER[a.class] - ORDER[b.class] || a.label.localeCompare(b.label, 'fr'); });

    var recruit = list.filter(function(r) { return r.action === 'find' || r.action === 'contact'; })
        .sort(function(a, b) { return ORDER[a.class] - ORDER[b.class] || b.demand - a.demand; });
    var underrep = list.filter(function(r) { return r.demand >= RULES.small; })
        .sort(function(a, b) {
            var ra = a.operational ? a.demand / a.operational : Infinity, rb = b.operational ? b.demand / b.operational : Infinity;
            return rb - ra || b.demand - a.demand;
        }).slice(0, 10);

    // ── Recherches sans résultat (avec équivalence validée ou proposée) ──
    var missList = Object.keys(misses).map(function(term) {
        var m = misses[term], a = aliases[term];
        var cats = Object.keys(m.categories);
        var out = { term: term, count: m.count, last_day: m.last_day, status: 'pending', target: '', target_label: '', suggestion: '', suggestion_label: '' };
        if (a) {
            out.status = a.target === 'ignore' ? 'ignored' : 'mapped';
            out.target = a.target;
            out.target_label = a.target === 'ignore' ? 'Pas un métier' : (rows[a.target] ? rows[a.target].label : (labelOf[a.target] || a.label || a.target));
        } else if (cats.length === 1 && m.categories[cats[0]] === m.count) {
            out.status = 'category'; out.target = cats[0]; out.target_label = labelOf[cats[0]] || cats[0];
        } else {
            var sg = deps.typeFromText ? deps.typeFromText(term) : '';
            if (sg && labelOf[sg]) { out.suggestion = sg; out.suggestion_label = labelOf[sg]; }
        }
        return out;
    }).sort(function(a, b) { return b.count - a.count || (b.last_day > a.last_day ? 1 : -1); }).slice(0, 80);

    // ── Opportunités par ville ──
    var cityRows = {};
    function crow(k) { return cityRows[k] || (cityRows[k] = { city: k, label: cityLabel(k), providers: 0, operational: 0, missed: 0 }); }
    Object.keys(cityCounts).forEach(function(k) { crow(k).providers = cityCounts[k]; });
    Object.keys(cityMiss).forEach(function(k) { crow(k).missed = cityMiss[k]; });
    (data.partners || []).forEach(function(p) {
        if (!p || p.is_test || !deps.partnerIsListed(p) || !deps.verificationDone(p)) return;
        var ck = cityKey(deps.cityOf ? deps.cityOf(p) : p.city); if (!ck) return;
        if ((p.services || []).some(function(s) { return s && s.active !== false && deps.serviceBookable(s); })) crow(ck).operational++;
    });
    var cities = Object.keys(cityRows).map(function(k) { return cityRows[k]; })
        .sort(function(a, b) { return b.missed - a.missed || b.providers - a.providers; });

    var measured = since.interest && since.demand ? (since.interest > since.demand ? since.interest : since.demand) : (since.interest || since.demand);
    var limits = [
        'Visiteurs uniques par métier : non disponibles — les recherches et consultations sont comptées sans identifiant (mesure anonyme), une fois par visiteur et par jour pour les consultations.',
        'Disponibilités des prestataires : non mesurées (pas d’agenda dans GENESIS, sauf les espaces de coworking).'
    ];
    if (cityQ) limits.unshift('Ville choisie : seules l’offre, les devis adressés aux prestataires de cette ville et les recherches sans résultat filtrées sur cette ville sont comptés ; les autres recherches et les consultations ne sont pas localisées.');
    if (since.interest && fromDay < since.interest && range.kind !== 'all') limits.unshift('Recherches qui trouvent et consultations mesurées depuis le ' + frDay(since.interest) + ' seulement : la période est incomplète.');
    if (!enough) limits.unshift('Demande totale de la période : ' + total + ' (moins de ' + RULES.min_total + ') — classement indicatif, à confirmer.');

    var allCities = Object.keys(cityCounts).sort(function(a, b) { return cityCounts[b] - cityCounts[a]; })
        .map(function(k) { return { key: k, label: cityLabel(k), providers: cityCounts[k] }; });
    var domainList = [];
    Object.keys(rows).forEach(function(k) { if (domainList.indexOf(rows[k].domain) === -1) domainList.push(rows[k].domain); });

    return {
        ok: true,
        generated_at: new Date(now).toISOString(),
        range: { kind: range.kind, label: range.label, days: range.days, from: fromDay, to: toDay },
        filters: {
            city: cityQ, type: typeQ, domain: domainQ,
            cities: allCities,
            types: Object.keys(rows).map(function(k) { return { value: k, label: rows[k].label, domain: rows[k].domain }; }),
            domains: domainList
        },
        measured_since: { interest: since.interest, demand: since.demand, both: measured || null },
        totals: {
            demand: total,
            searches: list.reduce(function(s, r) { return s + r.searches; }, 0),
            quotes: list.reduce(function(s, r) { return s + r.quotes; }, 0),
            consultations: list.reduce(function(s, r) { return s + r.consultations; }, 0),
            enough: enough,
            average: _round1(avg)
        },
        rows: list,
        recruit: recruit,
        underrepresented: underrep,
        misses: missList,
        misses_pending: missList.filter(function(m) { return m.status === 'pending'; }).length,
        cities: { reliable: located >= RULES.city_min_signals, located_signals: located, rows: cities.slice(0, 30) },
        rules: RULES,
        classes: CLASSES,
        actions: ACTIONS,
        limits: limits
    };
}

// Validation d'une équivalence envoyée par l'admin. Renvoie { ok, alias } ou { ok:false, error }.
function cleanAlias(body, typeValues, normTerm) {
    body = body || {};
    // sanitizeBody remplace ' par ’ à l'entrée : on revient à ' (forme enregistrée par normDemandText).
    var term = normTerm(String(body.term || '').replace(/[\u2018\u2019]/g, "'"));
    if (!term) return { ok: false, error: 'Texte de recherche vide.' };
    var target = String(body.target || '');
    if (target === 'ignore') return { ok: true, alias: { term: term, target: 'ignore', label: '' } };
    if (target === 'custom') {
        var label = String(body.label || '').replace(/[<>"`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
        if (label.length < 2) return { ok: false, error: 'Nom du métier : 2 caractères minimum.' };
        if (/@|https?:|www\.|\d{4,}/i.test(label)) return { ok: false, error: 'Le nom du métier ne doit contenir ni lien, ni adresse, ni numéro.' };
        var slug = slugify(label);
        if (!slug) return { ok: false, error: 'Nom du métier invalide.' };
        return { ok: true, alias: { term: term, target: 'custom:' + slug, label: label } };
    }
    if (typeValues.indexOf(target) === -1 || target === 'other') return { ok: false, error: 'Métier inconnu.' };
    return { ok: true, alias: { term: term, target: target, label: '' } };
}

module.exports = {
    RULES: RULES,
    CLASSES: CLASSES,
    ACTIONS: ACTIONS,
    cityKey: cityKey,
    slugify: slugify,
    aliasMap: aliasMap,
    buildDemand: buildDemand,
    cleanAlias: cleanAlias
};
