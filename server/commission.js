// Commission GENESIS selon le type de client qui paie la mission.
// Barème : server/commission-rates.json (étudiant vérifié, particulier, entreprise). Aucun taux en dur ailleurs.
var fs = require('fs');
var path = require('path');

var RATES_FILE = path.join(__dirname, 'commission-rates.json');
var TYPES = ['etudiant', 'particulier', 'entreprise'];
var _cache = null;

function rates() {
    if (_cache) return _cache;
    var raw = JSON.parse(fs.readFileSync(RATES_FILE, 'utf8'));
    var out = { default: TYPES.indexOf(raw.default) !== -1 ? raw.default : 'particulier' };
    TYPES.forEach(function(t) {
        var v = Number(raw[t]);
        if (!isFinite(v) || v < 0 || v >= 100) throw new Error('commission-rates.json : taux invalide pour « ' + t + ' »');
        out[t] = v;
    });
    _cache = out;
    return out;
}

// Type de client qui paie : « étudiant » seulement si la vérification étudiante est valide
// (isStudentVerified, server/client-company.js) ; entreprise ; tout le reste (y compris étudiant non
// vérifié ou expiré, compte sans statut) = particulier.
function clientTypeFor(user, isStudentVerified, nowMs) {
    if (user && user.accountType === 'entreprise') return 'entreprise';
    if (user && user.accountType === 'etudiant' && typeof isStudentVerified === 'function' && isStudentVerified(user, nowMs)) return 'etudiant';
    return rates().default;
}

function pctFor(clientType) {
    var r = rates();
    return TYPES.indexOf(clientType) !== -1 ? r[clientType] : r[r.default];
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
    return r.etudiant + ' %, ' + r.particulier + ' % ou ' + r.entreprise + ' %';
}
function _reset() { _cache = null; }

module.exports = { TYPES: TYPES, rates: rates, clientTypeFor: clientTypeFor, pctFor: pctFor, split: split, rateListText: rateListText, _reset: _reset };
