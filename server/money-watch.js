'use strict';
// Contrôle de l'argent des prestataires (pur, sans réseau ni écriture) : repère ce qui pourrait faire « disparaître »
// ou bloquer de l'argent — soldes sans compte, soldes négatifs, retraits oubliés, commandes payées dont le prestataire
// n'existe plus. Ne corrige jamais rien : il avertit, l'admin décide.
var DAY = 86400000;
function _num(x) { var n = Number(x); return isFinite(n) ? n : 0; }
function _ts(s) { var t = Date.parse(s || ''); return isFinite(t) ? t : null; }
function _eur(n) { return (Math.round(n * 100) / 100).toFixed(2).replace('.', ',') + ' €'; }

function check(d) {
    d = d || {};
    var now = d.now || Date.now(), partners = d.partners || [], wallets = d.wallets || [], withdrawals = d.withdrawals || [], orders = d.orders || [];
    var ids = {}; partners.forEach(function(p) { if (p && p.id) ids[p.id] = true; });
    var findings = [], owed = 0, owedPending = 0;
    function add(code, severity, title, detail, count) { findings.push({ code: code, severity: severity, title: title, detail: detail, count: count || 1 }); }

    var orphanW = [], negW = [];
    wallets.forEach(function(w) {
        if (!w) return;
        var a = _num(w.balance_available), p = _num(w.balance_pending);
        if (a > 0) owed += a; if (p > 0) owedPending += p;
        if (a < -0.005 || p < -0.005) negW.push(w);
        if ((a > 0.005 || p > 0.005) && !ids[w.partner_id]) orphanW.push(w);
    });
    if (orphanW.length) add('wallet_orphan', 'critical', 'Argent dû à un compte qui n’existe plus',
        orphanW.length + ' portefeuille(s) contiennent ' + _eur(orphanW.reduce(function(s, w) { return s + Math.max(0, _num(w.balance_available)) + Math.max(0, _num(w.balance_pending)); }, 0)) + ' sans compte prestataire associé. Ne rien supprimer : rattachez ces identifiants à un compte (Technique › Réparations).', orphanW.length);
    if (negW.length) add('wallet_negative', 'high', 'Solde négatif', negW.length + ' portefeuille(s) ont un solde négatif : un retrait ou un remboursement a été enregistré deux fois ou sans crédit correspondant.', negW.length);

    var stuck = [], stuckOld = [], wOrphan = [];
    withdrawals.forEach(function(w) {
        if (!w) return;
        if (w.status === 'pending' || w.status === 'processing') {
            var t = _ts(w.created_at);
            if (t != null && now - t > 10 * DAY) stuckOld.push(w); else if (t != null && now - t > 4 * DAY) stuck.push(w);
        }
        if ((w.status === 'pending' || w.status === 'processing') && w.partner_id && !ids[w.partner_id]) wOrphan.push(w);
    });
    if (stuckOld.length) add('withdrawal_stuck', 'high', 'Retraits en attente depuis plus de 10 jours', stuckOld.length + ' demande(s) de retrait (' + _eur(stuckOld.reduce(function(s, w) { return s + _num(w.amount); }, 0)) + ') n’ont pas été traitées. Un prestataire qui n’est pas payé devient un litige.', stuckOld.length);
    if (stuck.length) add('withdrawal_slow', 'warning', 'Retraits en attente depuis plus de 4 jours', stuck.length + ' demande(s) de retrait (' + _eur(stuck.reduce(function(s, w) { return s + _num(w.amount); }, 0)) + ') attendent un traitement.', stuck.length);
    if (wOrphan.length) add('withdrawal_orphan', 'high', 'Retrait demandé par un compte introuvable', wOrphan.length + ' retrait(s) en attente appartiennent à un identifiant absent de la liste des prestataires.', wOrphan.length);

    var paidOrphan = [], heldLong = [];
    orders.forEach(function(o) {
        if (!o || o.status === 'cancelled' || o.status === 'refunded' || o.refunded_at) return;
        var paid = o.deposit_paid === true || o.balance_paid === true;
        if (!paid || !o.partner_id) return;
        if (!ids[o.partner_id]) paidOrphan.push(o);
        var done = o.balance_paid === true || o.client_validated === true;
        var t = _ts(o.deposit_paid_at || o.created_at);
        if (!done && t != null && now - t > 60 * DAY) heldLong.push(o);
    });
    if (paidOrphan.length) add('order_partner_missing', 'critical', 'Commande payée dont le prestataire est introuvable', paidOrphan.length + ' commande(s) payée(s) par des clients pointent vers un prestataire absent : l’argent ne peut pas être versé tant que le compte n’est pas rétabli.', paidOrphan.length);
    if (heldLong.length) add('order_held_long', 'warning', 'Acomptes payés sans prestation terminée depuis plus de 60 jours', heldLong.length + ' commande(s) n’ont ni validation du client ni paiement du solde. À relancer ou à clôturer avant qu’un client ne réclame.', heldLong.length);

    var rank = { critical: 0, high: 1, warning: 2 };
    findings.sort(function(a, b) { return rank[a.severity] - rank[b.severity]; });
    return { findings: findings, owed_available: Math.round(owed * 100) / 100, owed_pending: Math.round(owedPending * 100) / 100,
        ok: !findings.some(function(f) { return f.severity !== 'warning'; }) };
}
module.exports = { check: check };
