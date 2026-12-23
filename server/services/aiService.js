/**
 * FA GENESIS - AI Service
 * Jérémie, le conseiller IA conversationnel (Claude API).
 * Utilise var pour compatibilite maximale.
 */

var fetch = require('node-fetch');

// ============================================================
// JEREMIE - CONSEILLER IA CONVERSATIONNEL (Claude API)
// ============================================================

var ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || null;
var ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
var ANTHROPIC_MODEL = 'claude-sonnet-4-6';

/**
 * Verifier si Jeremie est disponible (cle API fournie).
 * @returns {boolean}
 */
function isJeremieAvailable() {
    return ANTHROPIC_API_KEY !== null;
}

/**
 * Demander une reponse a Jeremie via l'API Claude.
 * @param {string} systemPrompt - contexte plateforme + instructions (construit par server.js)
 * @param {Array} history - historique [{role:'user'|'assistant', content:string}, ...]
 * @param {string} userMessage - nouveau message de l'utilisateur
 * @returns {Promise<Object>} { success, reply, error }
 */
function askJeremie(systemPrompt, history, userMessage) {
    if (!ANTHROPIC_API_KEY) {
        return Promise.resolve({ success: false, error: 'Jeremie n\'est pas encore configure (cle API manquante).' });
    }
    var messages = (history || []).map(function(m) {
        return { role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') };
    });
    messages.push({ role: 'user', content: String(userMessage || '') });

    return fetch(ANTHROPIC_API_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': ANTHROPIC_API_KEY,
            'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
            model: ANTHROPIC_MODEL,
            // 1600 : explications pas à pas détaillées (guide de l'espace prestataire) sans réponse coupée.
            max_tokens: 1600,
            system: systemPrompt,
            messages: messages
        })
    }).then(function(res) {
        return res.json().then(function(data) {
            if (!res.ok) {
                return { success: false, error: (data && data.error && data.error.message) || ('Erreur API Claude (' + res.status + ')') };
            }
            var reply = (data && data.content && data.content[0] && data.content[0].text) || '';
            return { success: true, reply: reply };
        });
    }).catch(function(err) {
        return { success: false, error: 'Erreur appel API Claude: ' + (err.message || err) };
    });
}

// ============================================================
// RÉSUMÉ D'UNE DEMANDE DE DEVIS (Jérémie, transfert automatique — voir server.js : DEVIS NON
// PRIS EN CHARGE). SDK officiel Anthropic : délai court, une seule nouvelle tentative, effort
// « low » (un résumé de quelques phrases), repli automatique sur un autre modèle si le modèle
// principal refuse la demande (fallbacks: 'default').
// ============================================================
var Anthropic = (function() {
    try { var sdk = require('@anthropic-ai/sdk'); return sdk.Anthropic || sdk.default || sdk; }
    catch (e) { return null; }
})();
var QUOTE_SUMMARY_MODEL = 'claude-opus-5-5';
var _anthropicClient = null;
function _getAnthropicClient() {
    if (!_anthropicClient && Anthropic && ANTHROPIC_API_KEY) {
        _anthropicClient = new Anthropic({ apiKey: ANTHROPIC_API_KEY, timeout: 30000, maxRetries: 1 });
    }
    return _anthropicClient;
}

/**
 * @param {string} systemPrompt - consignes (langue, longueur, données à ne jamais reprendre)
 * @param {string} requestText - la demande du client, présentée comme une donnée à résumer
 * @returns {Promise<Object>} { success, summary } ou { success:false, unavailable, retryable, error }
 */
function summarizeQuoteRequest(systemPrompt, requestText) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente.' });
    return client.beta.messages.create({
        model: QUOTE_SUMMARY_MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: systemPrompt,
        messages: [{ role: 'user', content: String(requestText || '') }]
    }).then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, retryable: false, error: 'refusal' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; })
            .map(function(b) { return b.text; }).join('\n').trim();
        if (!text) return { success: false, retryable: true, error: 'réponse vide (' + response.stop_reason + ')' };
        return { success: true, summary: text, model: response.model };
    }).catch(function(err) {
        // Requête invalide, clé refusée, accès interdit : inutile de réessayer. Limite de débit,
        // erreur serveur, coupure réseau ou délai dépassé : nouvelle tentative plus tard.
        var permanent = Anthropic && (err instanceof Anthropic.BadRequestError
            || err instanceof Anthropic.AuthenticationError
            || err instanceof Anthropic.PermissionDeniedError
            || err instanceof Anthropic.NotFoundError);
        var label = (Anthropic && err instanceof Anthropic.APIError && err.status) ? 'API ' + err.status + ' : ' : '';
        return { success: false, retryable: !permanent, error: label + ((err && err.message) || String(err)) };
    });
}

// ============================================================
// BROUILLON DE RÉPONSE À UN MESSAGE DU FORMULAIRE DE CONTACT (admin, 2026-11-14)
// Rédige seulement : l'envoi reste une action de l'équipe dans l'admin. Sortie structurée
// (catégorie + brouillon + passages à compléter) ; repli automatique si le modèle refuse.
// ============================================================
var CONTACT_DRAFT_MODEL = 'claude-opus-5-5';
var CONTACT_CATEGORIES = ['client', 'futur_prestataire', 'partenariat', 'presse', 'demarchage', 'support', 'autre'];
var CONTACT_DRAFT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'category_note', 'language', 'draft', 'to_complete', 'recommend_no_reply'],
    properties: {
        category: { type: 'string', enum: CONTACT_CATEGORIES },
        category_note: { type: 'string' },
        language: { type: 'string' },
        draft: { type: 'string' },
        to_complete: { type: 'array', items: { type: 'string' } },
        recommend_no_reply: { type: 'boolean' }
    }
};

/**
 * @param {string} systemPrompt - règles et faits GENESIS (construits par server.js)
 * @param {string} userContent - le message reçu (balisé comme donnée) + consigne éventuelle de l'équipe
 * @returns {Promise<Object>} { success, result:{category,...}, model, usage } ou { success:false, unavailable, error }
 */
function draftContactReply(systemPrompt, userContent) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente.' });
    var params = {
        model: CONTACT_DRAFT_MODEL,
        max_tokens: 8000,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: CONTACT_DRAFT_SCHEMA } },
        system: systemPrompt,
        messages: [{ role: 'user', content: String(userContent || '') }]
    };
    // Avec repli automatique si le modèle refuse ; si l'API rejette la combinaison (400),
    // nouvelle tentative simple, sans repli.
    return client.beta.messages.create(Object.assign({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, params), { timeout: 90000 })
    .catch(function(err) {
        if (Anthropic && err instanceof Anthropic.BadRequestError) {
            console.warn('[CONTACT-IA] 400 avec repli, nouvelle tentative sans :', err.message);
            return client.messages.create(params, { timeout: 90000 });
        }
        throw err;
    }).then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé de rédiger une réponse à ce message.' };
        if (response.stop_reason === 'max_tokens') return { success: false, error: 'Réponse incomplète, réessayez.' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; })
            .map(function(b) { return b.text; }).join('').trim();
        var parsed = null;
        try { parsed = JSON.parse(text); } catch (e) {}
        if (!parsed || typeof parsed.draft !== 'string') return { success: false, error: 'Réponse illisible, réessayez.' };
        if (CONTACT_CATEGORIES.indexOf(parsed.category) === -1) parsed.category = 'autre';
        if (!Array.isArray(parsed.to_complete)) parsed.to_complete = [];
        return { success: true, result: parsed, model: response.model, usage: response.usage };
    }).catch(function(err) {
        var label = (Anthropic && err instanceof Anthropic.APIError && err.status) ? 'API ' + err.status + ' : ' : '';
        return { success: false, error: label + ((err && err.message) || String(err)) };
    });
}

// ============================================================
// ANALYSE DE LA SEMAINE (admin → Croissance, 2026-12-01)
// Lit le rapport de croissance (agrégats, aucune donnée personnelle) et propose 3 actions avec
// leurs brouillons. Rédige seulement. Lancée en tâche de fond (jamais dans la requête HTTP :
// délai Cloudflare de 100 s) ; effort « high » (décision qui demande du jugement), réflexion
// adaptative, sortie structurée, repli automatique si le modèle refuse.
// ============================================================
var GROWTH_ANALYSIS_MODEL = 'claude-opus-5-5';

/**
 * @param {string} systemPrompt - rôle, faits GENESIS et règles (growth.js)
 * @param {string} userContent - chiffres balisés comme données + analyse précédente
 * @param {Object} schema - schéma JSON de la réponse (growth.js : ANALYSIS_SCHEMA)
 * @returns {Promise<Object>} { success, result, model, usage } ou { success:false, unavailable, error }
 */
// effort : 'high' par défaut (actions de la semaine, plan de contenu), 'medium' pour une question.
function analyzeGrowth(systemPrompt, userContent, schema, effort) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente (variable ANTHROPIC_API_KEY sur Render).' });
    // Plan de contenu = longue réponse (5 scripts détaillés) : streaming + finalMessage(), sinon le
    // SDK refuse un max_tokens élevé sans streaming (« Streaming is required… »).
    var params = {
        model: GROWTH_ANALYSIS_MODEL,
        max_tokens: 32000,
        thinking: { type: 'adaptive' },
        output_config: { effort: ['low', 'medium', 'high', 'xhigh'].indexOf(effort) !== -1 ? effort : 'high', format: { type: 'json_schema', schema: schema } },
        system: systemPrompt,
        messages: [{ role: 'user', content: String(userContent || '') }]
    };
    var opts = { timeout: 600000 };
    return client.beta.messages.stream(Object.assign({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, params), opts).finalMessage()
    .catch(function(err) {
        if (Anthropic && err instanceof Anthropic.BadRequestError) {
            console.warn('[CROISSANCE-IA] 400 avec repli, nouvelle tentative sans :', err.message);
            return client.messages.stream(params, opts).finalMessage();
        }
        throw err;
    }).then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé de produire cette analyse.' };
        if (response.stop_reason === 'max_tokens') return { success: false, error: 'Analyse incomplète (trop longue), relancez-la.' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; })
            .map(function(b) { return b.text; }).join('').trim();
        var parsed = null;
        try { parsed = JSON.parse(text); } catch (e) {}
        if (!parsed) return { success: false, error: 'Réponse illisible, relancez l’analyse.' };
        return { success: true, result: parsed, model: response.model, usage: response.usage };
    }).catch(function(err) {
        var label = '';
        if (Anthropic && err instanceof Anthropic.AuthenticationError) label = 'Clé API refusée : ';
        else if (Anthropic && err instanceof Anthropic.RateLimitError) label = 'Limite de débit atteinte, réessayez plus tard : ';
        else if (Anthropic && err instanceof Anthropic.APIError && err.status) label = 'API ' + err.status + ' : ';
        return { success: false, error: label + ((err && err.message) || String(err)) };
    });
}

// ============================================================
// MESSAGE LINKEDIN (admin → Croissance › Outils marketing, 2026-12-01)
// Remplace l'ancien appel HTTP direct (modèle daté, consignes obsolètes). Texte court : effort
// « low », délai court, repli automatique si le modèle refuse.
// ============================================================
var LINKEDIN_MODEL = 'claude-opus-5-5';
function draftLinkedInMessage(systemPrompt, userContent) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente (variable ANTHROPIC_API_KEY sur Render).' });
    var params = {
        model: LINKEDIN_MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low' },
        system: systemPrompt,
        messages: [{ role: 'user', content: String(userContent || '') }]
    };
    var opts = { timeout: 60000 };
    return client.beta.messages.create(Object.assign({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, params), opts)
    .catch(function(err) {
        if (Anthropic && err instanceof Anthropic.BadRequestError) return client.messages.create(params, opts);
        throw err;
    }).then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé de rédiger ce message.' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; })
            .map(function(b) { return b.text; }).join('').trim().replace(/^["«»“”\s]+|["«»“”\s]+$/g, '');
        if (!text) return { success: false, error: 'Réponse vide, réessayez.' };
        return { success: true, text: text, model: response.model };
    }).catch(function(err) {
        var label = (Anthropic && err instanceof Anthropic.APIError && err.status) ? 'API ' + err.status + ' : ' : '';
        return { success: false, error: label + ((err && err.message) || String(err)) };
    });
}

// ============================================================
// ASSISTANTS DU DIRIGEANT (admin › Assistants IA, 2026-12-23) : conversation avec un expert par service.
// Texte libre, plusieurs tours ; le point de situation (totaux seulement) est dans la consigne système.
// ============================================================
var ASSISTANT_MODEL = 'claude-opus-5-5';
// Appel avec l'outil de recherche web d'Anthropic (exécuté côté Anthropic). Reprend les tours « pause_turn »
// jusqu'à la réponse finale. Renvoie { resp, sources }. Nécessite que la recherche web soit activée dans la console Anthropic.
async function _createWeb(client, params, timeoutMs, maxUses) {
    var started = Date.now(), msgs = params.messages.slice(), kinds = ['web_search_20260209', 'web_search_20250305'], k = 0, resp = null, sources = [], seen = {};
    for (var i = 0; i < 6; i++) {
        var left = timeoutMs - (Date.now() - started);
        if (left < 5000) throw new Error('La recherche a pris trop de temps, réessayez avec une question plus précise.');
        var p = Object.assign({}, params, { messages: msgs, tools: [{ type: kinds[k], name: 'web_search', max_uses: maxUses }] });
        try { resp = await client.messages.create(p, { timeout: left }); }
        catch (e) {
            if (k === 0 && Anthropic && e instanceof Anthropic.BadRequestError && !/web.?search/i.test((e && e.message) || '')) { k = 1; i--; continue; }
            throw e;
        }
        (resp.content || []).forEach(function(b) {
            if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) b.content.forEach(function(r) { if (r && r.url && !seen[r.url]) { seen[r.url] = 1; sources.push({ title: String(r.title || r.url).slice(0, 160), url: r.url }); } });
        });
        if (resp.stop_reason !== 'pause_turn') break;
        msgs = msgs.concat([{ role: 'assistant', content: resp.content }]);
    }
    return { resp: resp, sources: sources };
}
function _webErrorLabel(err) {
    var m = (err && err.message) || String(err);
    if (/web.?search/i.test(m) && /(not|disabled|enabled|permission|organization)/i.test(m)) return 'La recherche web n’est pas activée pour votre organisation Anthropic : activez-la dans la console (Paramètres › Confidentialité › recherche web). Détail : ' + m;
    return m;
}
function chatAssistant(systemPrompt, messages, opts) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente (variable ANTHROPIC_API_KEY sur Render).' });
    var deep = !!(opts && opts.deep), web = !!(opts && opts.web);
    var params = { model: ASSISTANT_MODEL, max_tokens: deep ? 6000 : 4000, thinking: { type: 'adaptive' }, output_config: { effort: deep ? 'high' : 'medium' }, system: systemPrompt, messages: messages };
    var reqOpts = { timeout: 85000 }, sources = [];
    var call = web
        ? _createWeb(client, params, 88000, 5).then(function(r) { sources = r.sources; return r.resp; })
        : client.beta.messages.create(Object.assign({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, params), reqOpts)
            .catch(function(err) {
                if (Anthropic && err instanceof Anthropic.BadRequestError) return client.messages.create(params, reqOpts);
                throw err;
            });
    return call.then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé de répondre à cette demande.' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; }).map(function(b) { return b.text; }).join('').trim();
        if (!text) return { success: false, error: 'Réponse vide, réessayez.' };
        return { success: true, text: text, model: response.model, sources: sources };
    }).catch(function(err) {
        var label = '';
        if (Anthropic && err instanceof Anthropic.RateLimitError) label = 'Limite de débit atteinte, réessayez dans un instant : ';
        else if (Anthropic && err instanceof Anthropic.APIError && err.status) label = 'API ' + err.status + ' : ';
        return { success: false, error: label + _webErrorLabel(err) };
    });
}

// Briefing de veille mondiale (technologie, économie, finance), lancé en tâche de fond par le serveur : plusieurs
// recherches web, donc plus long que le délai d'une requête HTTP (100 s). Aucune donnée personnelle dans la requête.
function watchBriefing(systemPrompt, userText) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente (variable ANTHROPIC_API_KEY sur Render).' });
    var params = { model: ASSISTANT_MODEL, max_tokens: 9000, thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, system: systemPrompt, messages: [{ role: 'user', content: userText }] };
    return _createWeb(client, params, 300000, 14).then(function(r) {
        var resp = r.resp;
        if (!resp || resp.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé de répondre à cette demande.' };
        var text = (resp.content || []).filter(function(b) { return b.type === 'text'; }).map(function(b) { return b.text; }).join('').trim();
        if (!text) return { success: false, error: 'Réponse vide, relancez.' };
        var u = resp.usage || {};
        return { success: true, text: text, sources: r.sources, model: resp.model, usage: { input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0 } };
    }).catch(function(err) {
        var label = '';
        if (Anthropic && err instanceof Anthropic.RateLimitError) label = 'Limite de débit atteinte, réessayez dans un instant : ';
        else if (Anthropic && err instanceof Anthropic.APIError && err.status) label = 'API ' + err.status + ' : ';
        return { success: false, error: label + _webErrorLabel(err) };
    });
}

// ============================================================
// VIGIE GENESIS (admin › Technique › Vigie, 2026-12-20) : explique UN incident technique
// (données anonymisées par vigie.js). Diagnostic seulement, jamais d'action. Lancée en tâche de
// fond (délai Cloudflare de 100 s) ; effort « medium », réflexion adaptative, sortie structurée.
// ============================================================
var INCIDENT_MODEL = 'claude-opus-5-5';
function analyzeIncident(systemPrompt, userContent, schema) {
    var client = _getAnthropicClient();
    if (!client) return Promise.resolve({ success: false, unavailable: true, error: 'Clé API Claude absente (variable ANTHROPIC_API_KEY sur Render).' });
    var params = {
        model: INCIDENT_MODEL,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: schema } },
        system: systemPrompt,
        messages: [{ role: 'user', content: String(userContent || '') }]
    };
    var opts = { timeout: 300000 };
    return client.beta.messages.stream(Object.assign({ betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, params), opts).finalMessage()
    .catch(function(err) {
        if (Anthropic && err instanceof Anthropic.BadRequestError) return client.messages.stream(params, opts).finalMessage();
        throw err;
    }).then(function(response) {
        if (response.stop_reason === 'refusal') return { success: false, error: 'Le modèle a refusé cette analyse.' };
        if (response.stop_reason === 'max_tokens') return { success: false, error: 'Analyse incomplète, relancez-la.' };
        var text = (response.content || []).filter(function(b) { return b.type === 'text'; })
            .map(function(b) { return b.text; }).join('').trim();
        var parsed = null;
        try { parsed = JSON.parse(text); } catch (e) {}
        if (!parsed) return { success: false, error: 'Réponse illisible, relancez l’analyse.' };
        return { success: true, result: parsed, model: response.model, usage: response.usage };
    }).catch(function(err) {
        var label = '';
        if (Anthropic && err instanceof Anthropic.AuthenticationError) label = 'Clé API refusée : ';
        else if (Anthropic && err instanceof Anthropic.RateLimitError) label = 'Limite de débit atteinte, réessayez plus tard : ';
        else if (Anthropic && err instanceof Anthropic.APIError && err.status) label = 'API ' + err.status + ' : ';
        return { success: false, error: label + ((err && err.message) || String(err)) };
    });
}

module.exports = {
    askJeremie: askJeremie,
    isJeremieAvailable: isJeremieAvailable,
    summarizeQuoteRequest: summarizeQuoteRequest,
    draftContactReply: draftContactReply,
    analyzeGrowth: analyzeGrowth,
    draftLinkedInMessage: draftLinkedInMessage,
    analyzeIncident: analyzeIncident,
    chatAssistant: chatAssistant,
    watchBriefing: watchBriefing
};
