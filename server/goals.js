'use strict';
// Objectifs du dirigeant (pur) : mesure l'état actuel, évalue l'avancement et le rythme nécessaire.
// Les chiffres viennent des données réelles (hors comptes de test) ; rien n'est inventé.
var WB = require('./weekly-brief');
var DAY = 86400000;
var METRICS = {
    partners: { label: 'Prestataires actifs', unit: '' },
    clients: { label: 'Clients inscrits', unit: '' },
    orders: { label: 'Commandes payées', unit: '' },
    revenue: { label: 'Chiffre d’affaires (montants payés par les clients)', unit: '€' }
};
function _r2(n) { return Math.round((+n || 0) * 100) / 100; }
function _day(v) { v = String(v || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(v) && isFinite(Date.parse(v + 'T23:59:59Z')) ? v : null; }

// src = { users, partners, orders } déjà débarrassés des comptes de test.
function measure(src) {
    src = src || {};
    var paid = (src.orders || []).filter(function(o) { return WB.paid(o) && !WB.cancelled(o); });
    return {
        partners: (src.partners || []).filter(function(p) { return p && p.accountStatus === 'active' && !p.deleted; }).length,
        clients: (src.users || []).length,
        orders: paid.length,
        revenue: _r2(paid.reduce(function(s, o) { return s + WB.amount(o); }, 0))
    };
}

function normalize(input, current, now) {
    input = input || {}; var t = now || Date.now();
    if (!METRICS[input.metric]) return { error: 'Indicateur inconnu.' };
    var target = Number(input.target);
    if (!isFinite(target) || target <= 0 || target > 1e9) return { error: 'L’objectif doit être un nombre positif.' };
    var due = _day(input.deadline);
    if (!due) return { error: 'Date limite invalide (AAAA-MM-JJ).' };
    if (Date.parse(due + 'T23:59:59Z') <= t) return { error: 'La date limite doit être dans le futur.' };
    var base = current && isFinite(current[input.metric]) ? current[input.metric] : 0;
    if (target <= base) return { error: 'L’objectif doit dépasser la valeur actuelle (' + base + ').' };
    return { goal: { metric: input.metric, target: _r2(target), deadline: due, baseline: base, created_at: new Date(t).toISOString() } };
}

// → { current, percent, remaining, weeks_left, needed_per_week, pace_per_week, status, label }
// status : done | on_track | behind | overdue | early (moins de 7 jours de recul : pas de verdict)
function evaluate(goal, current, now) {
    now = now || Date.now();
    var cur = isFinite(current) ? current : 0, span = goal.target - goal.baseline;
    var percent = span > 0 ? Math.max(0, Math.min(100, Math.round((cur - goal.baseline) / span * 100))) : 100;
    var end = Date.parse(goal.deadline + 'T23:59:59Z'), start = Date.parse(goal.created_at);
    var weeksLeft = Math.max(0, (end - now) / (7 * DAY)), elapsedWeeks = Math.max(0, (now - start) / (7 * DAY));
    var remaining = Math.max(0, _r2(goal.target - cur));
    var needed = weeksLeft > 0 ? _r2(remaining / weeksLeft) : null;
    var pace = elapsedWeeks >= 1 ? _r2((cur - goal.baseline) / elapsedWeeks) : null;
    var status;
    if (cur >= goal.target) status = 'done';
    else if (now > end) status = 'overdue';
    else if (pace == null) status = 'early';
    else status = pace >= needed ? 'on_track' : 'behind';
    var labels = { done: 'Atteint', on_track: 'Dans les temps', behind: 'En retard sur le rythme', overdue: 'Date dépassée', early: 'Trop tôt pour juger' };
    return { current: cur, percent: percent, remaining: remaining, weeks_left: _r2(weeksLeft), needed_per_week: needed, pace_per_week: pace, status: status, label: labels[status] };
}
module.exports = { METRICS: METRICS, measure: measure, normalize: normalize, evaluate: evaluate };
