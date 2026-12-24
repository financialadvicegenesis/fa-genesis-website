'use strict';
// Anticipation (pur, sans réseau ni écriture) : repère côté clients et côté prestataires ce qui va mal tourner
// si on ne fait rien. Le côté serveur et l'argent sont déjà couverts par platform-health.js et money-watch.js.
// Chaque risque : { id, area: 'clients'|'prestataires', severity: 'high'|'warning', title, detail, count, action }.
var H = 3600000, DAY = 86400000;
function _ts(s) { var t = Date.parse(s || ''); return isFinite(t) ? t : null; }
function _isReal(p) { return p && !p.is_test && !p.deleted && p.accountStatus !== 'deactivated'; }

function scan(d) {
    d = d || {};
    var now = d.now || Date.now(), out = [];
    function add(id, area, severity, title, detail, count, action) { out.push({ id: id, area: area, severity: severity, title: title, detail: detail, count: count, action: action || null }); }

    // ── Clients ──
    var quotes = (d.requests || []).filter(function(r) { return r && r.status === 'pending' && _ts(r.created_at) != null && now - _ts(r.created_at) > 3 * DAY; });
    if (quotes.length) {
        var old = quotes.filter(function(r) { return now - _ts(r.created_at) > 7 * DAY; }).length;
        add('quotes_unanswered', 'clients', old ? 'high' : 'warning', 'Demandes de devis sans réponse', quotes.length + ' demande(s) attendent depuis plus de 3 jours' + (old ? ' (dont ' + old + ' depuis plus de 7 jours)' : '') + '. Un client sans réponse ne revient pas.', quotes.length, 'Relancer les prestataires concernés');
    }
    var disp = d.dispatches || [];
    var waiting = disp.filter(function(x) { return x && x.status === 'pending_acceptance' && _ts(x.created_at) != null && now - _ts(x.created_at) > 12 * H; });
    if (waiting.length) add('missions_waiting', 'clients', 'high', 'Missions payées en attente d’acceptation', waiting.length + ' mission(s) payée(s) attendent l’accord du prestataire depuis plus de 12 h ; elles seront refusées automatiquement à 24 h et le client remboursé.', waiting.length, 'Prévenir les prestataires');
    var expired = disp.filter(function(x) { return x && x.declined_reason === 'auto_expired_24h' && _ts(x.declined_at) != null && now - _ts(x.declined_at) < 7 * DAY; });
    if (expired.length >= 2) add('missions_expired', 'clients', 'warning', 'Missions refusées faute de réponse', expired.length + ' mission(s) ont été annulées cette semaine parce que le prestataire n’a pas répondu en 24 h.', expired.length, 'Identifier les prestataires injoignables');

    // ── Prestataires ──
    var partners = (d.partners || []).filter(_isReal);
    var active = partners.filter(function(p) { return p.accountStatus === 'active'; });
    var empty = active.filter(function(p) { return !p.photo || !Array.isArray(p.services) || !p.services.length; });
    if (empty.length) add('profiles_incomplete', 'prestataires', empty.length >= Math.max(3, active.length / 2) ? 'high' : 'warning', 'Profils actifs incomplets',
        empty.length + ' prestataire(s) actif(s) sur ' + active.length + ' n’ont pas de photo ou pas de prestation : un client ne peut pas les choisir.', empty.length, 'Leur envoyer le message de rappel de profil');
    // Sans prénom ni nom (comptes reconstruits après l'incident du 22/12) : le client voit une fiche sans nom ni initiales.
    var nameless = active.filter(function(p) { return !String(p.prenom || '').trim() && !String(p.nom || '').trim(); });
    if (nameless.length) add('partners_nameless', 'prestataires', 'high', 'Prestataires actifs sans nom',
        nameless.length + ' prestataire(s) actif(s) n’ont ni prénom ni nom : leur fiche s’affiche sans nom côté client.', nameless.length, 'Renseigner leur nom dans leur fiche (Prestataires › fiche › Nom affiché aux clients)');
    // Sans métier (reconstruits en « Autre » sans précision) : classés dans « Autres profils », introuvables par catégorie.
    var noTrade = active.filter(function(p) { return !p.partner_type || (p.partner_type === 'other' && String(p.partner_type_other || '').trim().length < 2); });
    if (noTrade.length) add('partners_no_trade', 'prestataires', 'high', 'Prestataires actifs sans métier',
        noTrade.length + ' prestataire(s) actif(s) n’ont pas indiqué leur métier (« Autre » sans précision) : les clients ne les trouvent pas dans la bonne catégorie.', noTrade.length, 'Leur envoyer le rappel métier (Technique › Réparations)');
    var soon = partners.filter(function(p) { var t = _ts(p.verification_deadline); return t != null && !p.verification_grandfathered && p.accountStatus !== 'active' && t > now && t - now < 7 * DAY; });
    if (soon.length) add('verification_deadline', 'prestataires', 'warning', 'Délai de vérification qui expire', soon.length + ' prestataire(s) seront masqués aux clients dans moins de 7 jours s’ils ne finalisent pas leur dossier.', soon.length, 'Relancer ou prolonger');
    var late = partners.filter(function(p) { var t = _ts(p.verification_deadline); return t != null && t <= now && !p.verification_grandfathered && p.accountStatus !== 'active'; });
    if (late.length) add('verification_expired', 'prestataires', 'warning', 'Prestataires masqués faute de vérification', late.length + ' compte(s) ont dépassé le délai de vérification et ne sont plus visibles des clients.', late.length, 'Examiner leur dossier');
    var failed = (d.payouts || []).concat(d.withdrawals || []).filter(function(x) { return x && x.status === 'failed' && _ts(x.created_at) != null && now - _ts(x.created_at) < 14 * DAY; });
    if (failed.length) add('payouts_failed', 'prestataires', 'high', 'Versements échoués', failed.length + ' versement(s) ont échoué ces 14 derniers jours : le prestataire n’a pas été payé.', failed.length, 'Refaire le versement ou le contacter');
    var contractless = active.filter(function(p) { return !p.contract_signed; });
    if (contractless.length) add('contract_missing', 'prestataires', 'warning', 'Prestataires actifs sans contrat signé', contractless.length + ' prestataire(s) actif(s) travaillent sans contrat de partenariat signé : risque juridique en cas de litige.', contractless.length, 'Leur faire signer le contrat');

    var rank = { high: 0, warning: 1 };
    out.sort(function(a, b) { return rank[a.severity] - rank[b.severity]; });
    return { risks: out, ok: !out.some(function(r) { return r.severity === 'high'; }) };
}
module.exports = { scan: scan };
