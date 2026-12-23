'use strict';
// Tâches du dirigeant (pur : validation, normalisation, suggestions). Aucune écriture ici.
var DEPTS = { direction: 'Direction', commercial: 'Commercial', partenariats: 'Partenariats', marketing: 'Marketing', operations: 'Opérations', finance: 'Finance', juridique: 'Juridique et conformité', technologie: 'Technologie' };
var PRIOS = ['haute', 'normale', 'basse'];
var STATUSES = ['todo', 'doing', 'done'];

function _s(v, n) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n); }
function _day(v) { v = String(v || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(v) && isFinite(Date.parse(v + 'T12:00:00Z')) ? v : null; }

// input = champs reçus ; base = tâche existante (mise à jour partielle). Renvoie { task } ou { error }.
function normalize(input, base, now) {
    input = input || {}; var t = Object.assign({}, base || {});
    var iso = new Date(now || Date.now()).toISOString();
    if (input.title !== undefined || !base) { t.title = _s(input.title, 200); if (!t.title) return { error: 'Un titre est nécessaire.' }; }
    if (input.notes !== undefined || !base) t.notes = String(input.notes == null ? '' : input.notes).slice(0, 2000).trim();
    if (input.dept !== undefined || !base) { t.dept = input.dept || 'direction'; if (!DEPTS[t.dept]) return { error: 'Service inconnu.' }; }
    if (input.priority !== undefined || !base) { t.priority = input.priority || 'normale'; if (PRIOS.indexOf(t.priority) === -1) return { error: 'Priorité inconnue.' }; }
    if (input.status !== undefined || !base) { t.status = input.status || 'todo'; if (STATUSES.indexOf(t.status) === -1) return { error: 'Statut inconnu.' }; }
    if (input.due !== undefined || !base) { t.due = input.due ? _day(input.due) : null; if (input.due && !t.due) return { error: 'Date invalide (AAAA-MM-JJ).' }; }
    if (input.source_key !== undefined && !base) t.source_key = _s(input.source_key, 80) || null;
    if (!base) { t.created_at = iso; t.source_key = t.source_key || null; }
    t.updated_at = iso;
    t.done_at = t.status === 'done' ? (t.done_at || iso) : null;
    return { task: t };
}

// Idées de tâches tirées de ce que le serveur voit déjà (risques à anticiper, argent). Une idée n'est proposée
// que si aucune tâche non terminée n'a déjà la même source.
function suggest(foresightRisks, moneyFindings, tasks) {
    var open = {}; (tasks || []).forEach(function(t) { if (t && t.source_key && t.status !== 'done') open[t.source_key] = true; });
    var out = [];
    (foresightRisks || []).forEach(function(r) {
        var key = 'risk:' + r.id; if (open[key]) return;
        out.push({ source_key: key, title: _s((r.action ? r.action + ' : ' : '') + r.title, 200), notes: r.detail || '', dept: r.area === 'clients' ? 'operations' : 'partenariats', priority: r.severity === 'high' ? 'haute' : 'normale' });
    });
    (moneyFindings || []).forEach(function(f) {
        var key = 'money:' + f.code; if (open[key]) return;
        out.push({ source_key: key, title: _s('Vérifier : ' + f.title, 200), notes: f.detail || '', dept: 'finance', priority: f.severity === 'warning' ? 'normale' : 'haute' });
    });
    return out;
}
module.exports = { DEPTS: DEPTS, PRIOS: PRIOS, STATUSES: STATUSES, normalize: normalize, suggest: suggest };
