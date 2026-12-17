'use strict';
// ============================================================
// PROSPECTION (admin → Prospects, 2026-12-17, demande FA GENESIS)
// Trois publics : Clients entreprises, Clients particuliers (via les structures qui les
// réunissent), Prestataires (freelances ou entreprises). Logique pure, testable sans réseau.
//
// RÈGLES (CNIL, art. L.34-5 du CPCE) :
// - Un e-mail de prospection à une ENTREPRISE (adresse professionnelle) est permis s'il concerne
//   son activité et propose de refuser les messages suivants : lien de désinscription ajouté par
//   le serveur à CHAQUE envoi + « STOP ».
// - Un PARTICULIER ne peut pas être démarché par e-mail sans accord préalable. Google Maps ne
//   liste d'ailleurs pas de particuliers : on contacte les structures qui les réunissent
//   (associations étudiantes, écoles, résidences, associations, wedding planners).
// - Une personne désinscrite n'est plus JAMAIS contactée (même adresse trouvée ailleurs).
// ============================================================

var SEGMENTS = ['client_business', 'client_individual', 'provider'];
var SEGMENT_LABELS = {
    client_business: 'Clients entreprises',
    client_individual: 'Clients particuliers',
    provider: 'Prestataires'
};

// Prestataires : métiers de l'annuaire (clés = PARTNER_TYPES), rangés par domaine.
// q = tous ; q_freelance = indépendants ; q_company = agences / studios / sociétés.
var PROVIDER_CATEGORIES = [
    { key: 'photographer', domain: 'Image et vidéo', label: 'Photographe', q: 'photographe', q_freelance: 'photographe indépendant', q_company: 'studio photo' },
    { key: 'videographer', domain: 'Image et vidéo', label: 'Vidéaste', q: 'vidéaste réalisateur vidéo', q_freelance: 'vidéaste freelance', q_company: 'société de production vidéo' },
    { key: 'pilote_drone', domain: 'Image et vidéo', label: 'Pilote de drone', q: 'pilote drone prise de vue', q_freelance: 'télépilote drone indépendant', q_company: 'société prise de vue aérienne drone' },
    { key: 'marketer', domain: 'Marketing et communication', label: 'Marketeur', q: 'agence marketing digital', q_freelance: 'consultant marketing digital freelance', q_company: 'agence marketing digital' },
    { key: 'media', domain: 'Marketing et communication', label: 'Médias / communication', q: 'agence de communication', q_freelance: 'chargé de communication freelance', q_company: 'agence de communication' },
    { key: 'community_manager', domain: 'Marketing et communication', label: 'Community manager', q: 'community manager', q_freelance: 'community manager freelance', q_company: 'agence social media' },
    { key: 'influencer', domain: 'Marketing et communication', label: 'Créateur de contenu', q: 'agence influenceurs créateurs de contenu', q_freelance: 'créateur de contenu UGC', q_company: 'agence marketing d’influence' },
    { key: 'graphiste', domain: 'Création et digital', label: 'Graphiste', q: 'graphiste', q_freelance: 'graphiste freelance', q_company: 'studio de design graphique' },
    { key: 'developpeur_web', domain: 'Création et digital', label: 'Développeur web', q: 'création site internet développeur web', q_freelance: 'développeur web freelance', q_company: 'agence web' },
    { key: 'consultant', domain: 'Conseil', label: 'Consultant', q: 'consultant en stratégie entreprise', q_freelance: 'consultant indépendant entreprise', q_company: 'cabinet de conseil en stratégie' },
    { key: 'animateur_evenementiel', domain: 'Événementiel', label: 'Animateur / événementiel', q: 'animateur événementiel DJ', q_freelance: 'DJ animateur indépendant', q_company: 'agence événementielle' },
    { key: 'coworking', domain: 'Espaces', label: 'Espace de coworking', q: 'espace coworking', q_freelance: 'espace coworking', q_company: 'espace coworking' }
];

// Clients entreprises : secteurs qui achètent des prestations créatives et digitales.
var BUSINESS_CATEGORIES = [
    { key: 'restauration', domain: 'Commerce et services', label: 'Restaurants et bars', q: 'restaurant' },
    { key: 'commerces', domain: 'Commerce et services', label: 'Commerces et boutiques', q: 'boutique commerce indépendant' },
    { key: 'beaute', domain: 'Commerce et services', label: 'Beauté et coiffure', q: 'institut de beauté salon de coiffure' },
    { key: 'sport', domain: 'Commerce et services', label: 'Salles de sport et coachs', q: 'salle de sport coach sportif' },
    { key: 'hotellerie', domain: 'Tourisme et événements', label: 'Hôtels et hébergements', q: 'hôtel chambre d’hôtes' },
    { key: 'lieux_evenements', domain: 'Tourisme et événements', label: 'Lieux de réception', q: 'salle de réception lieu événementiel' },
    { key: 'immobilier', domain: 'Services aux entreprises', label: 'Agences immobilières', q: 'agence immobilière' },
    { key: 'cabinets', domain: 'Services aux entreprises', label: 'Cabinets (avocats, comptables)', q: 'cabinet expert-comptable avocat' },
    { key: 'startups', domain: 'Services aux entreprises', label: 'Start-up et jeunes entreprises', q: 'start-up pépinière d’entreprises incubateur' },
    { key: 'formation', domain: 'Services aux entreprises', label: 'Organismes de formation', q: 'organisme de formation professionnelle' },
    { key: 'artisans', domain: 'Artisanat et bâtiment', label: 'Artisans et bâtiment', q: 'artisan entreprise du bâtiment' }
];

// Clients particuliers : jamais démarchés directement → structures qui les réunissent.
var INDIVIDUAL_CATEGORIES = [
    { key: 'bde', domain: 'Étudiants', label: 'Associations étudiantes (BDE)', q: 'bureau des étudiants association étudiante' },
    { key: 'ecoles', domain: 'Étudiants', label: 'Écoles et universités', q: 'école supérieure université' },
    { key: 'residences', domain: 'Étudiants', label: 'Résidences étudiantes', q: 'résidence étudiante' },
    { key: 'associations', domain: 'Grand public', label: 'Associations culturelles et sportives', q: 'association culturelle sportive' },
    { key: 'tiers_lieux', domain: 'Grand public', label: 'Tiers-lieux et maisons de quartier', q: 'tiers-lieu maison de quartier' },
    { key: 'mariage', domain: 'Grand public', label: 'Wedding planners', q: 'wedding planner organisatrice de mariage' }
];

var CATEGORIES = { provider: PROVIDER_CATEGORIES, client_business: BUSINESS_CATEGORIES, client_individual: INDIVIDUAL_CATEGORIES };
var PROVIDER_PROFILES = ['all', 'freelance', 'company'];
var SCORE_MAX = 9;

function segmentOf(p) { return (p && SEGMENTS.indexOf(p.segment) !== -1) ? p.segment : 'provider'; }

function findCategory(segment, key) {
    var list = CATEGORIES[segment] || [];
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return null;
}

// Texte de recherche Google Places.
function buildQuery(segment, key, opts) {
    opts = opts || {};
    var c = findCategory(segment, key);
    if (!c) return null;
    var q = c.q;
    if (segment === 'provider') {
        if (opts.profile === 'freelance') q = c.q_freelance || c.q;
        else if (opts.profile === 'company') q = c.q_company || c.q;
    }
    var kw = String(opts.keywords || '').trim().slice(0, 60);
    var zone = String(opts.zone || 'Montpellier').trim().slice(0, 80) || 'Montpellier';
    return q + (kw ? ' ' + kw : '') + ' ' + zone;
}

// Score /9.
// Prestataire : bon candidat = actif, bien noté, réalisations visibles, encore de la place.
// Client (entreprise ou structure) : joignable (site, téléphone), actif (avis), présence visuelle
// faible = besoin probable de photo / vidéo / réseaux sociaux.
function score(segment, pl) {
    pl = pl || {};
    var rating = pl.rating || 0, reviews = pl.userRatingCount || 0, photos = pl.photos ? pl.photos.length : 0;
    var hasPhone = !!(pl.nationalPhoneNumber || pl.internationalPhoneNumber);
    var s = 0;
    if (segment === 'provider') {
        if (!rating) s += 1; else if (rating >= 4.5) s += 3; else if (rating >= 4) s += 2; else if (rating >= 3.5) s += 1;
        if (reviews <= 50) s += 2; else if (reviews <= 150) s += 1;
        if (photos >= 5) s += 2; else if (photos >= 1) s += 1;
        if (pl.websiteUri) s += 1;
        if (hasPhone) s += 1;
    } else if (segment === 'client_business') {
        if (pl.websiteUri) s += 2;
        if (hasPhone) s += 1;
        if (reviews >= 100) s += 3; else if (reviews >= 20) s += 2; else if (reviews >= 5) s += 1;
        if (rating >= 4) s += 1;
        if (photos < 5) s += 2; else if (photos < 10) s += 1;
    } else {
        if (pl.websiteUri) s += 3;
        if (hasPhone) s += 2;
        if (reviews >= 5) s += 2;
        if (rating >= 4) s += 2;
    }
    return Math.min(s, SCORE_MAX);
}

// Un prospect est « dans le suivi » dès qu'on a agi dessus : il n'est jamais effacé par une
// nouvelle recherche (sinon on recontacterait quelqu'un, ou on perdrait une désinscription).
function isTracked(p) {
    return !!(p && (p.optout || (p.status && p.status !== 'new') || (p.notes && String(p.notes).trim()) || p.last_contact_at));
}

// Nouvelle recherche dans un public : les résultats précédents de CE public sont remplacés.
// - prospects non suivis du public → supprimés ;
// - prospects suivis → gardés, retirés des résultats affichés (in_results:false) ;
// - lieux trouvés → mis à jour s'ils existent (même place_id), créés sinon.
// places = résultats Google Places déjà filtrés (ouverts). make(pl) crée un prospect.
// → { prospects, results, added, kept }
function applySearch(prospects, segment, places, search, make) {
    var byPlace = {};
    var out = [];
    (prospects || []).forEach(function(p) {
        if (segmentOf(p) !== segment) { out.push(p); return; }
        if (!isTracked(p)) return;
        p.in_results = false;
        out.push(p);
        if (p.place_id) byPlace[p.place_id] = p;
    });
    var results = [], added = 0, kept = 0, seen = {};
    (places || []).forEach(function(pl) {
        if (!pl || !pl.id || seen[pl.id]) return;
        seen[pl.id] = true;
        var ex = byPlace[pl.id];
        if (ex) {
            ex.in_results = true;
            ex.search = search;
            ex.rating = pl.rating || 0;
            ex.reviews_count = pl.userRatingCount || 0;
            ex.photos_count = pl.photos ? pl.photos.length : 0;
            ex.score = score(segment, pl);
            results.push(ex); kept++;
            return;
        }
        var pr = make(pl);
        pr.segment = segment;
        pr.in_results = true;
        pr.search = search;
        out.push(pr); results.push(pr); added++;
    });
    return { prospects: out, results: results, added: added, kept: kept };
}

function _normEmail(e) { return String(e || '').trim().toLowerCase(); }

// Adresses désinscrites (toutes fiches confondues).
function optoutEmails(prospects) {
    var set = {};
    (prospects || []).forEach(function(p) { if (p.optout && p.email) set[_normEmail(p.email)] = true; });
    return set;
}

// Peut-on écrire à ce prospect ? → null si oui, sinon le motif (texte affiché à l'admin).
function mailBlockReason(p, prospects) {
    if (!p) return 'introuvable';
    if (!p.email) return 'pas d’e-mail';
    if (p.optout) return 'désinscrit';
    var em = _normEmail(p.email);
    if (optoutEmails(prospects)[em]) return 'adresse désinscrite';
    if (p.partner_id) return 'déjà inscrit sur GENESIS';
    if (p.status === 'converted') return 'déjà inscrit sur GENESIS';
    if (p.status === 'dismissed') return 'écarté';
    if (p.last_contact_at || p.status === 'contacted') return 'déjà contacté';
    var dup = (prospects || []).some(function(o) { return o !== p && o.id !== p.id && o.last_contact_at && _normEmail(o.email) === em; });
    if (dup) return 'adresse déjà contactée';
    return null;
}

// {nom} → nom de l'établissement.
function personalize(text, p) {
    return String(text || '').replace(/\{nom\}/gi, (p && p.name) || '');
}

// Nombre d'e-mails de prospection envoyés aujourd'hui (heure de Paris).
function _parisDay(d) {
    try { return new Date(d).toLocaleDateString('fr-CA', { timeZone: 'Europe/Paris' }); } catch (e) { return String(d).slice(0, 10); }
}
function sentToday(prospects, now) {
    var today = _parisDay(now || Date.now());
    var n = 0;
    (prospects || []).forEach(function(p) {
        (p.contacts || []).forEach(function(c) { if (c && c.at && _parisDay(c.at) === today) n++; });
    });
    return n;
}

function dailyMax(env) {
    var v = parseInt((env || process.env).PROSPECT_DAILY_MAX, 10);
    return (v > 0 && v <= 1000) ? v : 150;
}

function relayBase(env) {
    env = env || process.env;
    return String(env.PUBLIC_API_URL || env.RENDER_EXTERNAL_URL || 'https://fa-genesis-website.onrender.com').replace(/\/+$/, '');
}

// Listes envoyées à l'admin (sans les requêtes Google).
function publicCategories() {
    var out = {};
    SEGMENTS.forEach(function(s) {
        out[s] = CATEGORIES[s].map(function(c) { return { key: c.key, label: c.label, domain: c.domain }; });
    });
    return out;
}

module.exports = {
    SEGMENTS: SEGMENTS,
    SEGMENT_LABELS: SEGMENT_LABELS,
    CATEGORIES: CATEGORIES,
    PROVIDER_PROFILES: PROVIDER_PROFILES,
    SCORE_MAX: SCORE_MAX,
    segmentOf: segmentOf,
    findCategory: findCategory,
    buildQuery: buildQuery,
    score: score,
    isTracked: isTracked,
    applySearch: applySearch,
    optoutEmails: optoutEmails,
    mailBlockReason: mailBlockReason,
    personalize: personalize,
    sentToday: sentToday,
    dailyMax: dailyMax,
    relayBase: relayBase,
    publicCategories: publicCategories
};
