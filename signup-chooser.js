/**
 * FA GENESIS — Fenêtre « Créer votre compte » (2026-12-03, textes validés par FA GENESIS).
 *
 * Remplace l'ancien parcours « Inscription » : une page complète (inscription.html) ouverte en
 * plein écran dans un iframe, avec un questionnaire en 3 étapes dont seule l'étape « objectif »
 * servait (profil redemandé par le formulaire, domaines de l'ancienne activité jamais enregistrés),
 * et une croix de fermeture superposée au bouton « Se connecter » de la page affichée.
 *
 * Ici : une fenêtre légère au-dessus de la page (le site reste visible, flouté), une seule question,
 * un clic vers le bon formulaire (register.html / partner-register.html). Fermeture : croix, Échap,
 * clic à côté. Ouverture automatique avec ?signup=1 (inscription.html y renvoie).
 * Fonctions globales gardées pour les pages : openInscriptionOverlay() / closeInscriptionOverlay().
 */
(function () {
  'use strict';
  var modal = null, lastFocus = null;

  function css() {
    var st = document.createElement('style');
    st.textContent = [
      '#sg-modal{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;visibility:hidden;opacity:0;transition:opacity .25s ease,visibility .25s ease;}',
      '#sg-modal.open{visibility:visible;opacity:1;}',
      '#sg-modal .sg-back{position:absolute;inset:0;background:rgba(0,0,0,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);}',
      '#sg-modal .sg-card{position:relative;width:100%;max-width:520px;background:#111;border:1.5px solid rgba(255,215,0,.2);border-radius:20px;padding:34px 28px 26px;box-shadow:0 40px 90px rgba(0,0,0,.7);transform:translateY(14px) scale(.98);transition:transform .3s cubic-bezier(.2,.7,.2,1);font-family:"Space Grotesk",Arial,sans-serif;color:#fff;}',
      '#sg-modal.open .sg-card{transform:none;}',
      '#sg-modal .sg-x{position:absolute;top:14px;right:14px;width:36px;height:36px;border-radius:50%;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#ddd;font-size:18px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;}',
      '#sg-modal .sg-x:hover,#sg-modal .sg-x:focus-visible{border-color:#FFD700;color:#FFD700;outline:none;}',
      '#sg-modal h2{font-family:"Unbounded",Arial,sans-serif;font-size:24px;font-weight:900;line-height:1.15;margin:0 40px 8px 0;}',
      '#sg-modal .sg-sub{font-size:14px;color:rgba(255,255,255,.7);margin:0 0 20px;}',
      '#sg-modal .sg-opt{display:flex;align-items:center;gap:14px;text-decoration:none;color:#fff;background:#161616;border:1.5px solid rgba(255,215,0,.16);border-radius:14px;padding:16px 16px;margin-bottom:12px;transition:border-color .2s,background .2s,transform .2s;}',
      '#sg-modal .sg-opt:hover,#sg-modal .sg-opt:focus-visible{border-color:#FFD700;background:#1b1a14;transform:translateY(-2px);outline:none;}',
      '#sg-modal .sg-opt.sg-p:hover,#sg-modal .sg-opt.sg-p:focus-visible{border-color:#FF4800;background:#1d1611;}',
      '#sg-modal .sg-ic{width:46px;height:46px;border-radius:12px;flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:18px;}',
      '#sg-modal .sg-c .sg-ic{background:linear-gradient(135deg,#FFD700,#e6c200);color:#0a0800;}',
      '#sg-modal .sg-p .sg-ic{background:linear-gradient(135deg,#FF4800,#ff6a00);color:#fff;}',
      '#sg-modal .sg-t{font-family:"Unbounded",Arial,sans-serif;font-size:14px;font-weight:900;margin-bottom:4px;}',
      '#sg-modal .sg-d{font-size:13px;color:rgba(255,255,255,.7);line-height:1.5;}',
      '#sg-modal .sg-go{margin-left:auto;color:rgba(255,255,255,.5);font-size:14px;flex-shrink:0;}',
      '#sg-modal .sg-foot{text-align:center;font-size:13px;color:rgba(255,255,255,.7);margin-top:14px;}',
      '#sg-modal .sg-foot a{color:#FFD700;font-weight:700;text-decoration:none;margin-left:4px;}',
      '#sg-modal .sg-foot a:hover{text-decoration:underline;}',
      '@media(max-width:600px){#sg-modal{align-items:flex-end;padding:0;}#sg-modal .sg-card{max-width:none;border-radius:20px 20px 0 0;padding:30px 18px calc(22px + env(safe-area-inset-bottom));}#sg-modal h2{font-size:21px;}}',
      '@media (prefers-reduced-motion:reduce){#sg-modal,#sg-modal .sg-card,#sg-modal .sg-opt{transition:none;}}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function build() {
    if (modal) return modal;
    css();
    modal = document.createElement('div');
    modal.id = 'sg-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'sg-title');
    modal.innerHTML =
      '<div class="sg-back" data-sg-close></div>' +
      '<div class="sg-card">' +
        '<button type="button" class="sg-x" data-sg-close aria-label="Fermer">&times;</button>' +
        '<h2 id="sg-title">Créer votre compte</h2>' +
        '<p class="sg-sub">Inscription gratuite. Choisissez votre espace :</p>' +
        '<a class="sg-opt sg-c" href="register.html">' +
          '<span class="sg-ic" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></span>' +
          '<span><span class="sg-t" style="display:block;">Je cherche un prestataire</span><span class="sg-d">Trouvez, réservez et payez en toute sécurité.</span></span>' +
          '<span class="sg-go" aria-hidden="true">&rarr;</span>' +
        '</a>' +
        '<a class="sg-opt sg-p" href="partner-register.html">' +
          '<span class="sg-ic" aria-hidden="true"><i class="fa-solid fa-briefcase"></i></span>' +
          '<span><span class="sg-t" style="display:block;">Je propose mes services</span><span class="sg-d">Développez votre activité : commission de 5 à 15 % selon le client, sans abonnement.</span></span>' +
          '<span class="sg-go" aria-hidden="true">&rarr;</span>' +
        '</a>' +
        '<p class="sg-foot">Déjà inscrit ?<a href="index.html?login=1" data-sg-login>Se connecter</a></p>' +
      '</div>';
    document.body.appendChild(modal);
    // Paramètres de suivi et de parrainage transmis aux formulaires (?src=, ?ref=, utm…)
    var qs = window.location.search.replace(/([?&])signup=1(&|$)/, '$1').replace(/[?&]$/, '');
    if (qs) [].forEach.call(modal.querySelectorAll('.sg-opt'), function (a) { a.href += qs; });
    modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-sg-close]')) { close(); return; }
      var lg = e.target.closest('[data-sg-login]');
      if (lg && typeof window.openLogin === 'function') { e.preventDefault(); close(); window.openLogin('client'); }
    });
    document.addEventListener('keydown', function (e) {
      if (!modal.classList.contains('open')) return;
      if (e.key === 'Escape') { close(); return; }
      if (e.key === 'Tab') {   // le clavier reste dans la fenêtre
        var f = modal.querySelectorAll('button, a[href]'), first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });
    return modal;
  }

  function open() {
    build();
    lastFocus = document.activeElement;
    var mm = document.getElementById('mobile-menu'); if (mm) mm.classList.remove('open');
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(function () { var a = modal.querySelector('.sg-opt'); if (a) a.focus(); }, 60);
  }
  function close() {
    if (!modal) return;
    modal.classList.remove('open');
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) try { lastFocus.focus(); } catch (e) {}
  }

  window.openInscriptionOverlay = open;
  window.closeInscriptionOverlay = close;

  function auto() { if (/[?&]signup=1(&|$)/.test(window.location.search)) open(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
