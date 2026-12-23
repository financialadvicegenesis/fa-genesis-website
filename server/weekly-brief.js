'use strict';
/**
 * Bilan de la semaine pour la direction (admin › À traiter, 2026-12-23).
 *  - metrics() : chiffres calculés par le serveur (7 derniers jours / 7 jours d'avant) — fonction PURE.
 *  - l'analyse IA (optionnelle) ne reçoit QUE ces totaux : jamais de nom, d'e-mail ni d'identifiant.
 */
var DAY = 86400000;
function _t(v) { var t = v ? Date.parse(v) : NaN; return isNaN(t) ? null : t; }
function _at(r) { return _t(r && (r.created_at || r.createdAt)); }
function _r2(n) { return Math.round((+n || 0) * 100) / 100; }
function _inWin(t, from, to) { return t != null && t > from && t <= to; }
function _cancelled(o) { return !!o && (o.status === 'cancelled' || o.status === 'refunded' || !!o.refunded_at); }
function _paidAt(o) { return _t(o.deposit_paid_at) || _t(o.paid_at) || _t(o.balance_paid_at) || _t(o.client_validated_at); }
function _paid(o) { return !!o && (o.deposit_paid === true || o.balance_paid === true || o.client_validated === true || Number(o.amount_paid) > 0); }
function _amount(o) {
    var a = 0;
    if (o.deposit_paid) a += Number(o.deposit_amount) || 0;
    if (o.balance_paid) a += Number(o.balance_amount) || 0;
    if (!a && Number(o.amount_paid) > 0) a = Number(o.amount_paid);
    if (!a && (o.deposit_paid || o.client_validated)) a = Number(o.total_amount) || 0;
    return a;
}

function windowStats(src, from, to) {
    var users = src.users || [], partners = src.partners || [], orders = src.orders || [], disputes = src.disputes || [], reviews = src.reviews || [], requests = src.requests || [], incidents = src.incidents || [];
    var paid = orders.filter(function(o) { return _paid(o) && !_cancelled(o) && _inWin(_paidAt(o), from, to); });
    var ratings = reviews.filter(function(r) { return _inWin(_at(r), from, to) && Number(r.rating) > 0; }).map(function(r) { return Number(r.rating); });
    return {
        new_clients: users.filter(function(u) { return _inWin(_at(u), from, to); }).length,
        new_partners: partners.filter(function(p) { return _inWin(_at(p), from, to); }).length,
        orders_created: orders.filter(function(o) { return _inWin(_at(o), from, to); }).length,
        orders_paid: paid.length,
        revenue_eur: _r2(paid.reduce(function(s, o) { return s + _amount(o); }, 0)),
        refunds: orders.filter(function(o) { return _cancelled(o) && _inWin(_t(o.refunded_at) || _t(o.cancelled_at), from, to); }).length,
        disputes_opened: disputes.filter(function(d) { return _inWin(_at(d), from, to); }).length,
        quotes_requested: requests.filter(function(r) { return _inWin(_at(r), from, to); }).length,
        reviews: ratings.length,
        rating_avg: ratings.length ? _r2(ratings.reduce(function(a, b) { return a + b; }, 0) / ratings.length) : null,
        incidents_critical: incidents.filter(function(i) { return i.severity === 'critical' && _inWin(_t(i.first_at), from, to); }).length,
        incidents_total: incidents.filter(function(i) { return i.severity !== 'warning' && _inWin(_t(i.first_at), from, to); }).length
    };
}

function metrics(src, nowMs) {
    var to = nowMs, mid = nowMs - 7 * DAY, from = nowMs - 14 * DAY;
    var cur = windowStats(src, mid, to), prev = windowStats(src, from, mid);
    var partners = src.partners || [], withdrawals = src.withdrawals || [], disputes = src.disputes || [], users = src.users || [];
    var now = {
        partners_total: partners.length,
        partners_pending: partners.filter(function(p) { return p.accountStatus === 'pending'; }).length,
        clients_total: users.length,
        disputes_open: disputes.filter(function(d) { return d.status === 'open'; }).length,
        withdrawals_pending: withdrawals.filter(function(w) { return w.status === 'pending'; }).length,
        withdrawals_pending_eur: _r2(withdrawals.filter(function(w) { return w.status === 'pending'; }).reduce(function(s, w) { return s + (Number(w.amount) || 0); }, 0)),
        withdrawals_oldest_days: (function() { var ts = withdrawals.filter(function(w) { return w.status === 'pending'; }).map(function(w) { return _at(w); }).filter(Boolean); return ts.length ? Math.floor((nowMs - Math.min.apply(null, ts)) / DAY) : 0; })(),
        health: src.health || null,
        health_problems: src.health_problems || []
    };
    var delta = {};
    Object.keys(cur).forEach(function(k) { if (typeof cur[k] === 'number' && typeof prev[k] === 'number') delta[k] = _r2(cur[k] - prev[k]); });
    return { period: { from: new Date(mid).toISOString(), to: new Date(to).toISOString() }, current: cur, previous: prev, delta: delta, now: now, small_sample: (cur.orders_paid + prev.orders_paid) < 10 };
}

// Points à voir, sans IA : règles simples, toujours affichés.
function highlights(m) {
    var out = [], c = m.current, n = m.now;
    function add(level, text) { out.push({ level: level, text: text }); }
    if (n.health === 'critical') add('critical', 'La plateforme signale un problème critique : ' + (n.health_problems.join(' ; ') || 'voir Technique › Santé') + '.');
    else if (n.health === 'warn') add('warn', 'À surveiller côté plateforme : ' + (n.health_problems.join(' ; ') || 'voir Technique › Santé') + '.');
    if (c.incidents_critical > 0) add('critical', c.incidents_critical + ' incident(s) critique(s) cette semaine.');
    if (n.withdrawals_pending > 0) add(n.withdrawals_oldest_days > 5 ? 'warn' : 'info', n.withdrawals_pending + ' retrait(s) de prestataires en attente (' + String(n.withdrawals_pending_eur).replace('.', ',') + ' €), le plus ancien depuis ' + n.withdrawals_oldest_days + ' j.');
    if (n.disputes_open > 0) add('warn', n.disputes_open + ' litige(s) ouvert(s).');
    if (n.partners_pending > 0) add('info', n.partners_pending + ' prestataire(s) en attente d’activation.');
    if (c.refunds > 0) add('info', c.refunds + ' remboursement(s) / annulation(s) cette semaine.');
    if (c.orders_paid === 0 && c.new_clients === 0 && c.new_partners === 0) add('info', 'Semaine calme : aucune inscription ni commande payée.');
    return out;
}

// ── Analyse IA (optionnelle) ──
var BRIEF_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['summary', 'going_well', 'concerns', 'decisions', 'data_limits'],
    properties: {
        summary: { type: 'string' },
        going_well: { type: 'array', items: { type: 'string' } },
        concerns: { type: 'array', items: { type: 'string' } },
        decisions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'why', 'next_step'], properties: { title: { type: 'string' }, why: { type: 'string' }, next_step: { type: 'string' } } } },
        data_limits: { type: 'string' }
    }
};
function _s(v, n) { return String(typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, n); }
function cleanBrief(r) {
    if (!r || typeof r !== 'object') return null;
    var arr = function(a, n, m) { return (Array.isArray(a) ? a : []).map(function(x) { return _s(x, m); }).filter(Boolean).slice(0, n); };
    var decisions = (Array.isArray(r.decisions) ? r.decisions : []).map(function(d) { return d && { title: _s(d.title, 120), why: _s(d.why, 400), next_step: _s(d.next_step, 300) }; }).filter(function(d) { return d && d.title; }).slice(0, 3);
    var out = { summary: _s(r.summary, 700), going_well: arr(r.going_well, 4, 260), concerns: arr(r.concerns, 5, 260), decisions: decisions, data_limits: _s(r.data_limits, 400) };
    return out.summary ? out : null;
}
function systemPrompt() {
    return 'Tu es le conseiller de direction de GENESIS, une place de marché de services (prestataires indépendants et entreprises, clients particuliers, étudiants et entreprises), basée en France. ' +
        'Le dirigeant te donne les chiffres mesurés de la semaine écoulée comparés à la semaine précédente. Écris en français, simplement, sans jargon.\n' +
        'RÈGLES STRICTES :\n' +
        '1. Utilise UNIQUEMENT les chiffres fournis. N’invente aucun chiffre, aucune cause, aucun fait. Si une information manque, dis-le dans data_limits.\n' +
        '2. Les volumes sont petits : une variation de quelques unités est du bruit, pas une tendance. Quand small_sample est vrai, dis-le clairement et reste prudent.\n' +
        '3. Donne au plus 3 décisions, classées par importance, chacune avec une raison tirée des chiffres et une première étape concrète faisable cette semaine.\n' +
        '4. Priorité absolue : ce qui est cassé, bloqué ou en retard (santé de la plateforme, retraits en attente, litiges, incidents) avant la croissance.\n' +
        '5. Les conseils sont des suggestions : le dirigeant décide. Ne recommande jamais de remise ni de promesse non validée.';
}
function userContent(m) {
    return 'Chiffres de la semaine (période du ' + m.period.from.slice(0, 10) + ' au ' + m.period.to.slice(0, 10) + ') :\n' + JSON.stringify({ semaine: m.current, semaine_precedente: m.previous, ecart: m.delta, etat_actuel: m.now, petit_echantillon: m.small_sample }, null, 1) +
        '\n\nFais le bilan de la semaine pour le dirigeant.';
}

module.exports = { paid: _paid, amount: _amount, cancelled: _cancelled, metrics: metrics, highlights: highlights, windowStats: windowStats, BRIEF_SCHEMA: BRIEF_SCHEMA, cleanBrief: cleanBrief, systemPrompt: systemPrompt, userContent: userContent };
