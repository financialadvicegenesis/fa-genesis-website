/**
 * CONNECTEUR GENESIS POUR CLAUDE (2026-12-20, demande FA GENESIS) — logique pure, testable.
 *
 * Serveur MCP « distant » (protocole Model Context Protocol, transport Streamable HTTP, réponses
 * JSON) que FA GENESIS ajoute dans claude.ai › Paramètres › Connecteurs. Claude peut alors lire les
 * rapports de la plateforme (croissance, demande, conversion, recommandations, incidents, erreurs
 * de l'app) pour bâtir des stratégies de communication / marketing et améliorer l'application.
 *
 * Règles NON négociables :
 * - LECTURE SEULE : aucun outil n'écrit quoi que ce soit dans les données de la plateforme.
 * - DONNÉES AGRÉGÉES : aucune donnée personnelle ne sort (e-mails, téléphones, IP, appareils,
 *   noms). `scrubOutput` repasse sur TOUT ce qui sort, en plus des rapports déjà anonymes.
 * - Accès par clé secrète dans l'adresse (claude.ai ne permet que OAuth ou une adresse secrète) :
 *   seul le HACHAGE de la clé est enregistré ; nouvelle clé = l'ancienne ne marche plus ; retrait
 *   possible à tout moment depuis l'admin ; chaque appel est journalisé (outil, date, durée).
 */
var crypto = require('crypto');

var SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
var DEFAULT_VERSION = '2025-06-18';
var LOG_MAX = 200;
var ARRAY_MAX = 60;
var TEXT_MAX = 2000;

// ── Clé secrète ──
function generateKey() { return 'gx_' + crypto.randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function hashKey(key) { return crypto.createHash('sha256').update(String(key || ''), 'utf8').digest('hex'); }
function keyMatches(storedHash, key) {
    if (!storedHash || !key || typeof key !== 'string' || key.length < 20 || key.length > 200) return false;
    var a = Buffer.from(hashKey(key), 'hex'), b = Buffer.from(String(storedHash), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ── État (collection claude_connector) : une ligne « key » au plus (active ou retirée) + journal ──
function normalizeState(rows) {
    rows = Array.isArray(rows) ? rows : [];
    var key = rows.filter(function(r) { return r && r.type === 'key'; })[0] || null;
    var log = rows.filter(function(r) { return r && r.type === 'log'; }).slice(-LOG_MAX);
    return { key: key, log: log };
}
function stateRows(st) { return (st.key ? [st.key] : []).concat(st.log.slice(-LOG_MAX)); }
function newKeyState(st, now) {
    var key = generateKey();
    st.key = { type: 'key', hash: hashKey(key), created_at: new Date(now).toISOString(), revoked_at: null, last_used_at: null, uses: 0 };
    return key;
}
function revokeState(st, now) {
    if (!st.key || st.key.revoked_at) return false;
    st.key.revoked_at = new Date(now).toISOString();
    return true;
}
function keyActive(st) { return !!(st.key && st.key.hash && !st.key.revoked_at); }
function logCall(st, entry, now) {
    st.log.push({ type: 'log', at: new Date(now).toISOString(), tool: String(entry.tool || '').slice(0, 60), ok: entry.ok !== false, ms: Math.max(0, Math.round(entry.ms || 0)) });
    if (st.log.length > LOG_MAX) st.log = st.log.slice(-LOG_MAX);
    if (st.key) { st.key.last_used_at = new Date(now).toISOString(); st.key.uses = (st.key.uses || 0) + 1; }
}
function adminView(st) {
    return {
        active: keyActive(st),
        created_at: st.key ? st.key.created_at : null,
        revoked_at: st.key ? st.key.revoked_at : null,
        last_used_at: st.key ? st.key.last_used_at : null,
        uses: st.key ? (st.key.uses || 0) : 0,
        log: st.log.slice(-50).reverse().map(function(l) { return { at: l.at, tool: l.tool, ok: l.ok, ms: l.ms }; })
    };
}

// ── Nettoyage de TOUT ce qui sort vers Claude ──
var PERSONAL_KEY_RE = /^(e-?mail|.*_e-?mail|e-?mails|emails?_.*|ip|ips|ip_address|phone|phones|telephone|tel|mobile|user_?agent|ua|device|device_?id|devices|token|tokens|fcm_token|password|prenom|nom|first_?name|last_?name|full_?name|client_name|partner_name|identity.*|who|accounts|siret|siren|iban|address|adresse|stack)$/i;
var EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
var PHONE_RE = /(?:\+\d{2,3}[ .]?|\b0)[1-9](?:[ .-]?\d{2}){4}\b/g;
var IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
var JWT_RE = /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}\b/g;
function scrubText(s) {
    s = String(s);
    if (s.length > TEXT_MAX) s = s.slice(0, TEXT_MAX) + '…';
    return s.replace(JWT_RE, '<jeton>').replace(EMAIL_RE, '<e-mail>').replace(PHONE_RE, '<numéro>').replace(IP_RE, '<ip>');
}
function scrubOutput(node, depth) {
    depth = depth || 0;
    if (node == null || typeof node === 'number' || typeof node === 'boolean') return node;
    if (typeof node === 'string') return scrubText(node);
    if (depth > 12) return null;
    if (Array.isArray(node)) {
        var arr = node.slice(0, ARRAY_MAX).map(function(x) { return scrubOutput(x, depth + 1); });
        if (node.length > ARRAY_MAX) arr.push({ _tronque: (node.length - ARRAY_MAX) + ' élément(s) de plus non affichés' });
        return arr;
    }
    if (typeof node === 'object') {
        var out = {};
        Object.keys(node).forEach(function(k) {
            // Un compteur (« devices: 12 ») reste : seules les valeurs identifiantes sont retirées.
            if (PERSONAL_KEY_RE.test(k) && typeof node[k] !== 'number') return;
            var v = scrubOutput(node[k], depth + 1);
            if (v !== undefined) out[k] = v;
        });
        return out;
    }
    return undefined;
}

// ── Arguments des outils ──
var PERIODS = [0, 7, 30, 90, 365];
function argDays(args, def) {
    var d = parseInt(args && args.jours, 10);
    return PERIODS.indexOf(d) !== -1 ? d : def;
}
function argDate(v) { var s = String(v || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function argText(v, max) { return String(v == null ? '' : v).replace(/[<>`\\]/g, '').trim().slice(0, max || 60); }
function periodQuery(args, def) {
    var from = argDate(args && args.du), to = argDate(args && args.au);
    if (from && to) return { from: from, to: to };
    return { days: argDays(args, def) };
}
var PERIOD_SCHEMA = {
    jours: { type: 'integer', enum: PERIODS, description: 'Période : 7, 30, 90 ou 365 derniers jours, 0 = depuis le début. Ignoré si du/au sont donnés.' },
    du: { type: 'string', description: 'Début de période AAAA-MM-JJ (avec au).' },
    au: { type: 'string', description: 'Fin de période AAAA-MM-JJ (avec du).' }
};

// ── JSON-RPC / MCP ──
function rpcResult(id, result) { return { jsonrpc: '2.0', id: id, result: result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code: code, message: message } }; }

/**
 * opts : { serverInfo, instructions, tools: [{ name, title, description, inputSchema, run(args) → objet }],
 *          onCall({ tool, ok, ms }) }
 * handleMessage(msg) → réponse JSON-RPC, ou null pour une notification (pas de réponse).
 */
function createServer(opts) {
    var tools = opts.tools || [];
    var byName = {};
    tools.forEach(function(t) { byName[t.name] = t; });

    function listTools() {
        return tools.map(function(t) {
            return {
                name: t.name, title: t.title, description: t.description,
                inputSchema: t.inputSchema || { type: 'object', properties: {} },
                annotations: { title: t.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
            };
        });
    }

    async function callTool(params) {
        var name = params && params.name, t = byName[name];
        if (!t) return { error: [-32602, 'Outil inconnu : ' + String(name).slice(0, 60)] };
        var started = Date.now(), ok = true, text;
        try {
            var data = await t.run((params && params.arguments) || {});
            text = JSON.stringify(scrubOutput(data));
        } catch (e) {
            ok = false;
            text = 'Le rapport n’a pas pu être calculé : ' + scrubText((e && e.message) || 'erreur inconnue');
        }
        try { if (opts.onCall) opts.onCall({ tool: name, ok: ok, ms: Date.now() - started }); } catch (e) {}
        return { result: { content: [{ type: 'text', text: text }], isError: !ok } };
    }

    async function handleMessage(msg) {
        if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
            // Une réponse du client (pas de method) n'appelle aucune réponse.
            if (msg && typeof msg === 'object' && msg.jsonrpc === '2.0' && msg.method === undefined && ('result' in msg || 'error' in msg)) return null;
            return rpcError(msg && msg.id, -32600, 'Requête invalide');
        }
        var isNotification = msg.id === undefined || msg.id === null;
        if (isNotification) return null;
        var id = msg.id, p = msg.params || {};
        switch (msg.method) {
            case 'initialize':
                return rpcResult(id, {
                    protocolVersion: SUPPORTED_VERSIONS.indexOf(p.protocolVersion) !== -1 ? p.protocolVersion : DEFAULT_VERSION,
                    capabilities: { tools: { listChanged: false } },
                    serverInfo: opts.serverInfo || { name: 'genesis', version: '1.0.0' },
                    instructions: opts.instructions || ''
                });
            case 'ping':
                return rpcResult(id, {});
            case 'tools/list':
                return rpcResult(id, { tools: listTools() });
            case 'tools/call':
                var r = await callTool(p);
                return r.error ? rpcError(id, r.error[0], r.error[1]) : rpcResult(id, r.result);
            case 'resources/list':
                return rpcResult(id, { resources: [] });
            case 'prompts/list':
                return rpcResult(id, { prompts: [] });
            default:
                return rpcError(id, -32601, 'Méthode non prise en charge : ' + msg.method.slice(0, 60));
        }
    }

    // Corps HTTP → { status, body } (body null = 202 sans contenu).
    async function handleHttpBody(body) {
        if (Array.isArray(body)) {
            if (!body.length) return { status: 400, body: rpcError(null, -32600, 'Lot vide') };
            var outs = [];
            for (var i = 0; i < body.length && i < 20; i++) { var o = await handleMessage(body[i]); if (o) outs.push(o); }
            return outs.length ? { status: 200, body: outs } : { status: 202, body: null };
        }
        var out = await handleMessage(body);
        return out ? { status: 200, body: out } : { status: 202, body: null };
    }

    return { handleMessage: handleMessage, handleHttpBody: handleHttpBody, listTools: listTools };
}

module.exports = {
    SUPPORTED_VERSIONS: SUPPORTED_VERSIONS, PERIOD_SCHEMA: PERIOD_SCHEMA, LOG_MAX: LOG_MAX,
    generateKey: generateKey, hashKey: hashKey, keyMatches: keyMatches,
    normalizeState: normalizeState, stateRows: stateRows, newKeyState: newKeyState, revokeState: revokeState,
    keyActive: keyActive, logCall: logCall, adminView: adminView,
    scrubOutput: scrubOutput, scrubText: scrubText,
    argDays: argDays, argText: argText, periodQuery: periodQuery,
    createServer: createServer, rpcError: rpcError
};
