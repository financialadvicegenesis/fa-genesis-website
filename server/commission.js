// Commission GENESIS selon le type de client qui paie la mission.
// Barème : server/commission-rates.json (étudiant vérifié, particulier, entreprise). Aucun taux en dur ailleurs.
//
// Le barème par client ne s'applique à un prestataire que si (1) la date d'entrée en vigueur est passée ET
// (2) il a accepté le contrat de partenariat v8 (signature d'un contrat v8, ou acceptation de l'avenant).
// Sinon sa commission reste legacy_pct (5 %) : les contrats v4 à v7 disent « commission fixe de 5 % ».
var fs = require('fs');
var path = require('path');

var RATES_FILE = path.join(__dirname, 'commission-rates.json');
var TYPES = ['etudiant', 'particulier', 'entreprise'];
var _cache = null;

function _pct(v, label) {
    v = Number(v);
    if (!isFinite(v) || v < 0 || v >= 100) throw new Error('commission-rates.json : taux invalide pour « ' + label + ' »');
    return v;
}
function config() {
    if (_cache) return _cache;
    var raw = JSON.parse(fs.readFileSync(RATES_FILE, 'utf8'));
    var out = { default: TYPES.indexOf(raw.default) !== -1 ? raw.default : 'particulier', legacy: _pct(raw.legacy_pct == null ? 5 : raw.legacy_pct, 'legacy_pct'), effectiveMs: null, noticeMs: null };
    TYPES.forEach(function(t) { out[t] = _pct(raw[t], t); });
    if (raw.effective_from) {
        out.effectiveMs = Date.parse(raw.effective_from);
        if (isNaN(out.effectiveMs)) throw new Error('commission-rates.json : effective_from invalide');
    }
    if (raw.notice_send_at) {
        out.noticeMs = Date.parse(raw.notice_send_at);
        if (isNaN(out.noticeMs)) throw new Error('commission-rates.json : notice_send_at invalide');
    }
    _cache = out;
    return out;
}

// Le barème (indépendant de la date et du prestataire) : { etudiant, particulier, entreprise, default }.
function rates() {
    var c = config();
    return { etudiant: c.etudiant, particulier: c.particulier, entreprise: c.entreprise, default: c.default };
}
function legacyPct() { return config().legacy; }
function effectiveFrom() { var c = config(); return c.effectiveMs ? new Date(c.effectiveMs).toISOString() : null; }

// Type de client qui paie : « étudiant » seulement si la vérification étudiante est valide
// (isStudentVerified, server/client-company.js) ; entreprise ; tout le reste (y compris étudiant non
// vérifié ou expiré, compte sans statut) = particulier.
function clientTypeFor(user, isStudentVerified, nowMs) {
    if (user && user.accountType === 'entreprise') return 'entreprise';
    if (user && user.accountType === 'etudiant' && typeof isStudentVerified === 'function' && isStudentVerified(user, nowMs)) return 'etudiant';
    return config().default;
}

// A-t-il accepté le contrat v8 (nouveau barème) ?
function acceptedNewTerms(partner) { return !!(partner && partner.commission_terms_accepted_at); }
// Le nouveau barème est-il en vigueur pour ce prestataire à cet instant ?
function inForce(partner, nowMs) {
    var c = config();
    return !!c.effectiveMs && (nowMs == null ? Date.now() : nowMs) >= c.effectiveMs && acceptedNewTerms(partner);
}

// Heure d'envoi automatique du préavis (null = aucun envoi).
function noticeSendMs() { return config().noticeMs; }

// Date d'entrée en vigueur passée et barème non accepté : le prestataire n'est plus proposé aux clients
// (aucune nouvelle mission) jusqu'à son acceptation. Les missions déjà créées continuent.
function pausedForTerms(partner, nowMs) {
    var c = config();
    return !!c.effectiveMs && (nowMs == null ? Date.now() : nowMs) >= c.effectiveMs && !acceptedNewTerms(partner);
}

// Taux du barème pour un type de client (sans tenir compte du prestataire ni de la date).
function tablePct(clientType) {
    var c = config();
    return TYPES.indexOf(clientType) !== -1 ? c[clientType] : c[c.default];
}
// Taux APPLIQUÉ : barème par client si en vigueur pour ce prestataire, sinon l'ancien taux.
function pctFor(clientType, partner, nowMs) {
    return inForce(partner, nowMs) ? tablePct(clientType) : config().legacy;
}

// Répartition d'un montant (en euros) au centime : la commission est arrondie au centime le plus proche,
// le net du prestataire est le complément, donc commission + net = montant, toujours.
function split(amount, pct) {
    var cents = Math.round((Number(amount) || 0) * 100);
    var commission = Math.round(cents * Number(pct) / 100);
    return { total: cents / 100, commission: commission / 100, net: (cents - commission) / 100, pct: Number(pct) };
}

// Ligne unique pour les textes : « 5 %, 10 % ou 15 % ».
function rateListText() {
    var r = rates();
    if (r.etudiant === r.particulier && r.particulier === r.entreprise) return r.etudiant + ' %';
    return r.etudiant + ' %, ' + r.particulier + ' % ou ' + r.entreprise + ' %';
}

// Ce que voit un prestataire : annonce (date fixée), acceptation, jours restants.
function termsFor(partner, nowMs) {
    var now = nowMs == null ? Date.now() : nowMs, c = config();
    var accepted = acceptedNewTerms(partner);
    return {
        rates: rates(), legacy_pct: c.legacy, effective_from: effectiveFrom(),
        announced: !!c.effectiveMs, accepted: accepted, accepted_at: accepted ? partner.commission_terms_accepted_at : null,
        in_force: inForce(partner, now), paused: pausedForTerms(partner, now),
        days_left: c.effectiveMs ? Math.max(0, Math.ceil((c.effectiveMs - now) / 86400000)) : null,
        needs_acceptance: !!(partner && partner.contract_signed && !accepted)
    };
}

// Tests seulement : remplace la configuration lue dans le fichier.
function _override(cfg) {
    _cache = null;
    var base = config();
    var next = Object.assign({}, base);
    if (cfg && 'effective_from' in cfg) next.effectiveMs = cfg.effective_from ? Date.parse(cfg.effective_from) : null;
    if (cfg && 'notice_send_at' in cfg) next.noticeMs = cfg.notice_send_at ? Date.parse(cfg.notice_send_at) : null;
    if (cfg && cfg.legacy_pct != null) next.legacy = cfg.legacy_pct;
    _cache = next;
}
function _reset() { _cache = null; }

module.exports = { TYPES: TYPES, rates: rates, legacyPct: legacyPct, effectiveFrom: effectiveFrom, clientTypeFor: clientTypeFor,
    acceptedNewTerms: acceptedNewTerms, pausedForTerms: pausedForTerms, noticeSendMs: noticeSendMs, inForce: inForce, tablePct: tablePct, pctFor: pctFor, split: split, rateListText: rateListText,
    termsFor: termsFor, _override: _override, _reset: _reset };
