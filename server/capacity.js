'use strict';
// Mesures de charge du serveur (2026-12-24) : de quoi dire, chiffres à l'appui, s'il faut une offre d'hébergement plus grosse.
// Tout est en mémoire (repart de zéro à chaque redémarrage) ; aucune donnée personnelle, jamais d'adresse ni de contenu.
var perfHooks = require('perf_hooks');

function create(opts) {
    opts = opts || {};
    var KEEP = 2000, ring = [], started = Date.now(), total = 0, e5xx = 0, slow = 0, rssPeak = 0, loop = null;
    try { loop = perfHooks.monitorEventLoopDelay({ resolution: 20 }); loop.enable(); } catch (e) { loop = null; }
    function rss() { return Math.round(process.memoryUsage().rss / 1048576); }
    function sample() { var r = rss(); if (r > rssPeak) rssPeak = r; }
    var timer = setInterval(sample, 60000); if (timer.unref) timer.unref(); sample();
    function skip(path) { return /^\/api\/(media|health)\b/.test(path) || /dossier\.zip$|export-backup/.test(path); }
    function record(status, ms, path) {
        if (skip(String(path || ''))) return;
        total++; if (status >= 500) e5xx++; if (ms > 3000) slow++;
        ring.push(ms); if (ring.length > KEEP) ring.shift();
    }
    function middleware(req, res, next) {
        var t0 = process.hrtime.bigint();
        res.on('finish', function() { record(res.statusCode, Number(process.hrtime.bigint() - t0) / 1e6, req.path || req.url); });
        next();
    }
    function pct(sorted, p) { return sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]) : null; }
    function snapshot() {
        sample();
        var s = ring.slice().sort(function(a, b) { return a - b; });
        return {
            since: new Date(started).toISOString(), hours: Math.round((Date.now() - started) / 360000) / 10, requests: total, errors_5xx: e5xx, slow_over_3s: slow,
            p50_ms: pct(s, 0.5), p95_ms: pct(s, 0.95), loop_p99_ms: loop ? Math.round(loop.percentile(99) / 1e6) : null, loop_max_ms: loop ? Math.round(loop.max / 1e6) : null,
            rss_mb: rss(), rss_peak_mb: rssPeak
        };
    }
    return { middleware: middleware, record: record, snapshot: snapshot, stop: function() { clearInterval(timer); if (loop) loop.disable(); } };
}

// Verdict en langage clair. m = snapshot ; ctx = { memory_limit_mb, storage: {pct, used_mb, limit_mb} }.
// Retourne { level: ok|warn|critical|unknown, reasons: [...], advice: [...] } ; jamais d'invention : trop peu de données = « unknown ».
function assess(m, ctx) {
    ctx = ctx || {}; var reasons = [], advice = [], level = 'ok';
    function up(l) { var rk = { ok: 0, warn: 1, critical: 2 }; if (rk[l] > rk[level]) level = l; }
    // Sans limite de mémoire renseignée (PLATFORM_MEMORY_MB), 512 Mo n'est qu'une hypothèse : la mémoire ne peut alors qu'alerter doucement.
    var lim = ctx.memory_limit_mb || 512, peakPct = m && m.rss_peak_mb ? Math.round(m.rss_peak_mb / lim * 100) : null;
    if (peakPct != null && peakPct >= 90 && ctx.memory_known === false) { up('warn'); reasons.push('mémoire haute : ' + m.rss_peak_mb + ' Mo (limite de l’offre non renseignée, 512 Mo supposés)'); advice.push('Renseignez la mémoire de votre offre Render (variable PLATFORM_MEMORY_MB) pour un verdict fiable.'); }
    else if (peakPct != null && peakPct >= 90) { up('critical'); reasons.push('mémoire au plus haut : ' + m.rss_peak_mb + ' Mo sur ' + lim + ' Mo (' + peakPct + ' %)'); advice.push('Passer à une offre d’hébergement avec plus de mémoire, avant un plantage.'); }
    else if (peakPct != null && peakPct >= 75) { up('warn'); reasons.push('mémoire élevée : ' + m.rss_peak_mb + ' Mo sur ' + lim + ' Mo (' + peakPct + ' %)'); advice.push('Surveiller ; prévoir une offre supérieure si cela dure ou augmente.'); }
    if (ctx.storage && ctx.storage.pct >= 85) { up('critical'); reasons.push('base de données pleine à ' + ctx.storage.pct + ' %'); advice.push('Passer à un palier de base de données supérieur.'); }
    else if (ctx.storage && ctx.storage.pct >= 70) { up('warn'); reasons.push('base de données remplie à ' + ctx.storage.pct + ' %'); advice.push('Prévoir le palier supérieur de la base de données.'); }
    if (m && m.requests >= 200) {
        if (m.p95_ms != null && m.p95_ms >= 4000) { up('critical'); reasons.push('réponses très lentes (95 % des requêtes sous ' + m.p95_ms + ' ms)'); advice.push('Un serveur plus puissant, ou une optimisation, est justifié.'); }
        else if (m.p95_ms != null && m.p95_ms >= 1500) { up('warn'); reasons.push('réponses lentes (95 % des requêtes sous ' + m.p95_ms + ' ms)'); }
        var rate = m.errors_5xx / m.requests;
        if (rate >= 0.02) { up('critical'); reasons.push('erreurs serveur : ' + m.errors_5xx + ' sur ' + m.requests + ' requêtes'); advice.push('Chercher la cause des erreurs avant d’acheter quoi que ce soit.'); }
        else if (rate >= 0.005) { up('warn'); reasons.push('quelques erreurs serveur : ' + m.errors_5xx + ' sur ' + m.requests + ' requêtes'); }
    }
    if (m && m.loop_p99_ms != null && m.loop_p99_ms >= 500) { up('warn'); reasons.push('le serveur est parfois saturé (pointes de ' + m.loop_p99_ms + ' ms)'); advice.push('Signe de surcharge : offre supérieure ou optimisation.'); }
    if (!m || m.requests < 200) { if (level === 'ok') level = 'unknown'; reasons.push('mesure encore courte (' + (m ? m.requests : 0) + ' requêtes depuis le dernier redémarrage)'); }
    return { level: level, reasons: reasons, advice: advice };
}
module.exports = { create: create, assess: assess };
