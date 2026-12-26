'use strict';
// Plan d'étude de « Me former » (pur, sans réseau ni écriture) : un thème par semaine du calendrier grégorien
// (lundi → dimanche), du travail du lundi au vendredi, repos le samedi et le dimanche.
// Sans état : la semaine se déduit de la date, l'avancement vient du suivi des cours.
var START = '2026-12-21';   // premier lundi du programme (semaine 1) : la semaine en cours le 24/12/2026
var DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
var MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

function _d(s) { return new Date(s + 'T12:00:00Z'); }
function _s(d) { return d.toISOString().slice(0, 10); }
function _valid(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && isFinite(Date.parse(s + 'T12:00:00Z')) && _s(_d(s)) === s; }
function _add(s, n) { var d = _d(s); d.setUTCDate(d.getUTCDate() + n); return _s(d); }
// Jour calendaire à Paris (le serveur tourne en UTC).
function today(now) {
    try { var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now || Date.now())); if (_valid(p)) return p; } catch (e) {}
    return _s(new Date(now || Date.now()));
}
function mondayOf(s) { var wd = (_d(s).getUTCDay() + 6) % 7; return _add(s, -wd); }
function isoWeek(s) {
    var d = _d(s), wd = (d.getUTCDay() + 6) % 7;
    d.setUTCDate(d.getUTCDate() - wd + 3);   // le jeudi de la semaine donne l'année ISO
    var y = d.getUTCFullYear(), jan4 = new Date(Date.UTC(y, 0, 4, 12)), w1 = new Date(jan4.getTime()); w1.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() + 6) % 7));
    return { year: y, number: 1 + Math.round((d.getTime() - w1.getTime()) / (7 * 86400000)) };
}
function label(s) { var d = _d(s); return d.getUTCDate() + (d.getUTCDate() === 1 ? 'er ' : ' ') + MONTHS[d.getUTCMonth()]; }

// tracks : [{ id, title, icon, blurb, lessons: [[id, title, goal]] ou [{ id, title }] }]
// view(lessonId) → { done, status, has_content } (état du suivi)
function plan(o) {
    o = o || {}; var tracks = o.tracks || [], view = o.view || function() { return {}; };
    var now = today(o.now), day = _valid(o.date) ? o.date : now, monday = mondayOf(day);
    var idx = Math.round((_d(monday).getTime() - _d(START).getTime()) / (7 * 86400000));
    var started = idx >= 0, pos = started ? idx : 0, tr = tracks.length ? tracks[pos % tracks.length] : null;
    var lessons = tr ? tr.lessons.map(function(l) { return Array.isArray(l) ? { id: l[0], title: l[1] } : l; }) : [];
    var n = lessons.length, days = [], total = 0, done = 0;
    for (var i = 0; i < 7; i++) {
        var date = _add(monday, i), work = i < 5, items = [];
        if (work && n) {
            lessons.slice(Math.round(i * n / 5), Math.round((i + 1) * n / 5)).forEach(function(l) { var v = view(l.id) || {}; items.push({ id: l.id, title: l.title, done: !!v.done, status: v.status || 'none', has_content: !!v.has_content }); });
            if (i === 4 && o.actu) { var va = view(o.actu.id) || {}; items.push({ id: o.actu.id, title: o.actu.title, done: !!va.done, status: va.status || 'none', has_content: !!va.has_content, actu: true }); }
        }
        items.forEach(function(x) { total++; if (x.done) done++; });
        days.push({ date: date, weekday: DAYS[i], label: label(date), kind: work ? 'work' : 'rest', today: date === now, past: date < now, lessons: items, finished: !!items.length && items.every(function(x) { return x.done; }) });
    }
    var w = isoWeek(monday), sunday = _add(monday, 6);
    return { started: started, starts_on: START, today: now,
        week: { iso_year: w.year, iso_number: w.number, monday: monday, sunday: sunday, range: label(monday) + ' – ' + label(sunday), program_week: started ? idx + 1 : null, cycle: started && tracks.length ? Math.floor(idx / tracks.length) + 1 : null, current: monday === mondayOf(now) },
        track: tr ? { id: tr.id, title: tr.title, icon: tr.icon, blurb: tr.blurb } : null,
        days: days, progress: { done: done, total: total }, prev: _add(monday, -7), next: _add(monday, 7), this_week: mondayOf(now) };
}

// Tâches à créer pour une semaine : un jour de travail à venir (ou aujourd'hui) = une tâche, jamais le week-end.
// existing = clés source déjà utilisées (par les tâches existantes).
function tasksFor(p, existing, slotFor) {
    var have = {}; (existing || []).forEach(function(k) { have[k] = true; });
    var out = [];
    if (!p || !p.started) return out;
    p.days.forEach(function(d) {
        if (d.kind !== 'work' || d.date < p.today || !d.lessons.length) return;
        var key = 'plan:' + d.date; if (have[key]) return;
        var titles = d.lessons.map(function(x) { return x.title; }).join(' + ');
        var slot = typeof slotFor === 'function' ? slotFor(d.weekday) : '';
        out.push({ source_key: key, due: d.date, dept: 'direction', priority: 'normale',
            title: ('Me former — ' + d.weekday + ' : ' + titles).slice(0, 200),
            notes: (slot ? 'Créneau fixe : ' + slot + '. ' : '') + 'Semaine ' + p.week.iso_number + ' (' + p.week.range + ') — thème « ' + (p.track && p.track.title) + ' ». Lisez le cours, faites l’exercice, puis marquez le cours comme terminé.' });
    });
    return out;
}
module.exports = { START: START, DAYS: DAYS, today: today, mondayOf: mondayOf, isoWeek: isoWeek, plan: plan, tasksFor: tasksFor };
