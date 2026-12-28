'use strict';
// Cours de « Me former » (pur : programme, consigne de rédaction, schéma et nettoyage d'un cours).
// Un cours est rédigé à la demande par l'IA (mentor), enregistré, puis suivi (terminé, score du quiz) par le serveur.

var TRACKS = [
    { id: 'strategie', title: 'Stratégie et vision', icon: 'fa-chess', blurb: 'Choisir où jouer, construire un avantage durable, décider vite.', lessons: [
        ['strategie-vraie', 'Qu’est-ce qu’une vraie stratégie ?', 'Diagnostic, politique directrice, actions cohérentes (Rumelt) ; la différence entre stratégie et liste de souhaits ; appliquer à FA GENESIS.'],
        ['strategie-plateformes', 'La dynamique des plateformes et les effets de réseau', 'Effets de réseau directs et indirects, multi-homing, liquidité, démarrage de l’offre ; pourquoi certaines marketplaces gagnent tout et d’autres non.'],
        ['strategie-avantage', 'Construire un avantage que les autres ne peuvent pas copier', 'Les sept pouvoirs d’Helmer, coûts de changement, économies d’échelle, marque, ressources uniques ; lequel est accessible à FA GENESIS.'],
        ['strategie-objectifs', 'Fixer et piloter des objectifs', 'OKR, indicateur principal d’une marketplace, rythme hebdomadaire, ne pas confondre activité et résultat.'],
        ['strategie-decider', 'Décider vite et bien', 'Décisions réversibles ou non, pré-mortem, journal de décisions, biais classiques, information minimale suffisante.'],
        ['strategie-plan', 'Le plan à trois ans de FA GENESIS', 'Séquence de conquête, paris, renoncements, jalons mesurables, ce qu’il ne faut pas faire.']
    ] },
    { id: 'patrimoine', title: 'Patrimoine et éducation financière', icon: 'fa-vault', blurb: 'Ce que les familles qui durent apprennent à leurs enfants : actifs, long terme, risque, transmission.', lessons: [
        ['patrimoine-mentalite', 'Ce que les familles fortunées transmettent à leurs enfants', 'Distinction entre revenus, actifs et dépenses ; propriété plutôt que salaire ; horizon long ; discipline et psychologie de l’argent (Morgan Housel, Kahneman) ; gouvernance familiale et family offices ; ce qui relève de l’éducation et ce qui relève de la légende ; biais du survivant : on ne voit que ceux qui ont gagné.'],
        ['patrimoine-compose', 'Intérêts composés, levier et risque de ruine', 'Le calcul des intérêts composés avec des ordres de grandeur, l’effet du temps et des frais, le levier (dette) et ses dangers, l’inflation, la règle « ne jamais risquer la ruine » (Buffett, Taleb), la diversification ; aucune promesse de rendement.'],
        ['patrimoine-actifs', 'Les grandes familles d’actifs', 'Liquidités, obligations, actions, immobilier, capital-investissement, or et autres : rôle, risque, liquidité, frais, fonctionnement ; pourquoi un dirigeant ne doit pas mettre tout son patrimoine dans sa propre entreprise ; indices et gestion passive contre active, avec les limites des études.'],
        ['patrimoine-enveloppes', 'Enveloppes et fiscalité du patrimoine en France', 'Assurance-vie, PEA, plan d’épargne retraite, compte-titres, SCI, démembrement : principes, avantages, limites, durées ; fiscalité des plus-values et des dividendes ; indiquer clairement ce qui est à vérifier car les taux et seuils changent ; l’avis d’un conseiller en gestion de patrimoine ou d’un expert-comptable est indispensable.'],
        ['patrimoine-separer', 'Séparer l’entreprise et le patrimoine personnel', 'Rémunération contre dividendes, réserve de sécurité personnelle, garanties personnelles et cautions à éviter, protection du conjoint et de l’entrepreneur individuel, assurances (homme clé, prévoyance), ne pas puiser dans la trésorerie de la société ; quand et comment sortir de l’argent.'],
        ['patrimoine-transmission', 'Transmettre : donation, pacte Dutreil, gouvernance de famille', 'Donations et abattements, démembrement, pacte Dutreil pour transmettre une entreprise, pactes familiaux, préparer ses enfants ; principes généraux seulement, chiffres et seuils à faire vérifier par un notaire ou un avocat fiscaliste.']
    ] },
    { id: 'holding', title: 'Holding, structuration et groupe', icon: 'fa-sitemap', blurb: 'De FA GENESIS à un groupe : holding, filiales, remontée des dividendes, acquisitions, contrôle du capital.', lessons: [
        ['holding-pourquoi', 'Qu’est-ce qu’une holding et pourquoi en créer une', 'Holding animatrice et holding patrimoniale, société mère et filiales, avantages (détention du capital, remontée de dividendes, protection, cession), coûts et contraintes (comptabilité, formalisme, abus de droit), quand c’est prématuré ; ce qu’il faut vérifier avec un avocat fiscaliste et un expert-comptable.'],
        ['holding-structurer', 'Structurer le groupe : mère, filiales, cloisonnement des risques', 'Une filiale par activité (plateforme, paiements, technologie, propriété intellectuelle, immobilier), cloisonner les risques, conventions entre sociétés, prestations de la mère aux filiales, propriété de la marque, intégration fiscale ; exemples d’organisation de groupes.'],
        ['holding-remonter', 'Faire remonter l’argent et le réinvestir', 'Dividendes vers la holding et régime mère-fille (principe général, détails à vérifier), comptes courants, rémunération de la holding, réinvestissement dans de nouvelles activités, apport-cession (principe seulement, conditions à vérifier) ; erreurs fréquentes.'],
        ['holding-modeles', 'Modèles de grands groupes : Berkshire Hathaway, LVMH, Alphabet', 'Comment ces groupes allouent le capital, rôle de la holding, acquisitions et patience, culture décentralisée, assurance et trésorerie chez Berkshire, famille Arnault et LVMH, réorganisation d’Alphabet ; ce qui est transposable à un fondateur de petite plateforme et ce qui ne l’est pas.'],
        ['holding-acquisitions', 'Acquérir et fusionner des entreprises', 'Logique d’acquisition, valorisation (multiples, flux), due diligence, garanties, complément de prix, intégration des équipes et de la technologie, erreurs de débutants, acquisitions de petites sociétés de services ou de plateformes ; pas avant d’avoir une base rentable.'],
        ['holding-capital', 'Capital, contrôle et feuille de route vers un groupe', 'Table de capitalisation, dilution, droits de vote et actions de préférence, pacte d’associés, instruments d’intéressement ; garder le contrôle en levant des fonds ; les conditions à réunir pour que FA GENESIS devienne une holding (revenus réels, équipe, conseils juridiques et comptables), dans quel ordre, et ce qu’il ne faut pas faire trop tôt.']
    ] },
    { id: 'vente', title: 'Vendre et négocier', icon: 'fa-handshake', blurb: 'Recruter l’offre, trouver les clients, négocier et contractualiser.', lessons: [
        ['vente-prestataires', 'Recruter les premiers prestataires de qualité', 'Approche manuelle, proposition de valeur pour le prestataire, preuve sociale, qualification, démarrage par métier et par ville (Airbnb, Uber comme cas).'],
        ['vente-entreprises', 'Trouver ses premiers clients entreprises', 'Cycle de vente B2B, décideurs et acheteurs, prospection, premier rendez-vous, preuve par un projet pilote.'],
        ['vente-consultative', 'La vente consultative', 'Questions de découverte (SPIN), besoins, objections, conclusion, suivi ; scripts et erreurs fréquentes.'],
        ['vente-negociation', 'Négocier : préparation, ancrage, alternatives', 'Chris Voss, Fisher et Ury, meilleure alternative, intérêts contre positions, concessions, loyauté.'],
        ['vente-prix', 'Fixer le prix et construire une offre', 'Commission de 5 %, abonnements, mise en avant, psychologie du prix, tests de prix, valeur perçue.'],
        ['vente-contrats', 'Contrats et conditions de vente', 'Droit commercial appliqué : CGV, devis, bon de commande, délais de paiement, pénalités, clauses abusives, B2B contre B2C.']
    ] },
    { id: 'marketing', title: 'Marketing et croissance', icon: 'fa-bullhorn', blurb: 'Se positionner, acquérir, retenir, bâtir une marque.', lessons: [
        ['marketing-positionnement', 'Positionnement : dire pourquoi GENESIS', 'April Dunford, alternatives, valeur unique, segment cible, une phrase qui se retient.'],
        ['marketing-aarrr', 'L’entonnoir d’une marketplace (AARRR)', 'Acquisition, activation, rétention, recommandation, revenu pour les deux côtés ; où mesurer d’abord.'],
        ['marketing-acquisition', 'Acquérir sans gros budget', 'Pages par métier et par ville, contenu, communautés, partenariats, parrainage ; ordre de test.'],
        ['marketing-pub', 'La publicité payante sans gaspiller', 'Coût d’acquisition, retour par canal, expériences, petits échantillons, pièges de l’attribution.'],
        ['marketing-marque', 'Construire une marque mémorable', 'Mission, cohérence, preuve sociale, avis, confiance ; exemples de marques de plateformes.'],
        ['marketing-afrique', 'Le marketing en Afrique', 'Mobile d’abord, WhatsApp, leaders d’opinion, paiements mobiles, langues, confiance.']
    ] },
    { id: 'communication', title: 'Communiquer et convaincre', icon: 'fa-microphone-lines', blurb: 'Rhétorique, pitch, histoire, presse, crise.', lessons: [
        ['communication-rhetorique', 'Rhétorique : ethos, logos, pathos', 'Aristote, structure d’un discours, rythme, silences, exercices d’entraînement.'],
        ['communication-pitch', 'Le pitch de trois minutes', 'Accroche, problème, solution, preuve, demande ; versions investisseur, prestataire, client.'],
        ['communication-histoire', 'Raconter l’histoire de GENESIS', 'Narration de fondateur, mission, preuves, éviter l’exagération.'],
        ['communication-presse', 'Presse et réseaux sociaux du dirigeant', 'Angles, relations avec les journalistes, LinkedIn, contenus qui construisent la confiance.'],
        ['communication-crise', 'Communiquer en situation de crise', 'Panne, litige, erreur : ordre des messages, transparence, excuses utiles, exemples d’entreprises.']
    ] },
    { id: 'finance', title: 'Finance et levée de fonds', icon: 'fa-sack-dollar', blurb: 'Comprendre ses chiffres, financer la croissance, lever des fonds.', lessons: [
        ['finance-lire', 'Lire les chiffres d’une entreprise', 'Compte de résultat, bilan, tableau de trésorerie ; ce qu’un dirigeant doit regarder chaque semaine.'],
        ['finance-unitaire', 'L’économie unitaire d’une marketplace', 'Volume d’affaires et chiffre d’affaires net, marge par commande, coût d’acquisition, valeur d’un client, point mort avec 5 % de commission.'],
        ['finance-tresorerie', 'Trésorerie et autonomie', 'Prévisions, scénarios, alertes, besoin en fonds de roulement, erreurs fatales.'],
        ['finance-paiements', 'Flux de paiement d’une marketplace', 'Autorisation puis capture, acomptes, séquestre, rétrofacturation, statut réglementaire, fiscalité des plateformes.'],
        ['finance-financement', 'Financer l’entreprise', 'Prêts, aides, prêts d’honneur, capital-risque, dilution, valorisation, quand lever et quand ne pas lever.'],
        ['finance-levee', 'Préparer une levée de fonds d’amorçage', 'Dossier, traction, narration, clauses clés, négociation, erreurs de débutants.']
    ] },
    { id: 'droit', title: 'Droit des affaires et conformité', icon: 'fa-scale-balanced', blurb: 'Sociétés, contrats, plateformes, consommateurs, données, travail.', lessons: [
        ['droit-societe', 'Organiser sa société', 'SAS, statuts, pacte d’associés, responsabilité du dirigeant, rémunération, propriété de la marque.'],
        ['droit-contrats', 'Les contrats : formation, exécution, rupture', 'Code civil et réforme de 2016, bonne foi, clauses clés, force majeure, responsabilité contractuelle.'],
        ['droit-plateformes', 'Le droit des plateformes numériques', 'Intermédiaire ou hébergeur, loyauté et transparence, règlements européens sur les plateformes et les services numériques, paiements.'],
        ['droit-consommation', 'Le droit de la consommation', 'Information précontractuelle, rétractation et exceptions pour les services, clauses abusives, médiation.'],
        ['droit-donnees', 'Les données personnelles en pratique', 'RGPD et CNIL : base légale, registre, durées, sous-traitants, droits, violation de données et notification sous 72 heures.'],
        ['droit-independants', 'Travailler avec des indépendants', 'Risque de requalification, dépendance économique, contrats avec les prestataires, bonnes pratiques.'],
        ['droit-pi', 'Propriété intellectuelle', 'Marque et INPI, droit d’auteur et cession de droits, logiciels, noms de domaine, contenus des prestataires.']
    ] },
    { id: 'produit', title: 'Produit et technologie', icon: 'fa-layer-group', blurb: 'Concevoir, mesurer, sécuriser et faire grandir la plateforme.', lessons: [
        ['produit-gestion', 'Gérer un produit', 'Découverte client, priorisation (RICE), feuille de route, dire non.'],
        ['produit-indicateurs', 'Les indicateurs d’une marketplace', 'Liquidité, taux de mise en relation, délai de réponse, répétition ; tableau de bord minimal.'],
        ['produit-confiance', 'Confiance et sécurité', 'Vérification, avis, litiges, paiement protégé, lutte contre le contournement.'],
        ['produit-prestataires', 'Concevoir pour les prestataires', 'Les outils qui les font rester : portfolio, devis, facturation, suivi, réputation portable.'],
        ['produit-fiabilite', 'Sécurité et fiabilité', 'Sauvegardes testées, accès, double authentification, reprise après incident, leçons du 22 décembre.'],
        ['produit-echelle', 'Passer à l’échelle', 'Architecture, coûts, dette technique, quand embaucher un directeur technique.']
    ] },
    { id: 'ia', title: 'L’intelligence artificielle pour dirigeant', icon: 'fa-microchip', blurb: 'Comprendre l’IA, améliorer Jérémie, saisir les usages utiles.', lessons: [
        ['ia-comprendre', 'Comprendre les modèles de langage', 'Ce qu’ils font bien, mal, hallucinations, limites, coût, confidentialité.'],
        ['ia-assistants', 'Construire un assistant utile', 'Instructions, outils, mémoire, garde-fous, orchestration, évaluation ; les guides publics d’OpenAI et d’Anthropic.'],
        ['ia-jeremie', 'Améliorer Jérémie', 'Mesurer la qualité, collecter les retours, jeux d’évaluation, coûts, voix, confiance des utilisateurs.'],
        ['ia-entreprise', 'L’IA en entreprise : usages rentables et risques', 'Cas d’usage à fort retour, automatisation raisonnée, données, dépendance à un fournisseur.'],
        ['ia-regulation', 'La régulation de l’IA', 'Règlement européen sur l’IA, obligations d’une plateforme qui utilise un assistant, transparence, données.'],
        ['ia-avenir', 'Où va l’IA ?', 'Lois d’échelle, agents, débat sur l’intelligence artificielle générale, scénarios et ce que cela change pour une plateforme de services ; positions honnêtes, sans promesse.']
    ] },
    { id: 'leadership', title: 'Leadership et recrutement', icon: 'fa-people-group', blurb: 'Mener, recruter, déléguer, tenir dans la durée.', lessons: [
        ['leadership-exigence', 'Leadership : exigence, clarté, exemple', 'Grove, Horowitz, Dalio ; fixer le cap, dire la vérité, décider en incertitude.'],
        ['leadership-recruter', 'Recruter les bonnes personnes', 'Fiches de poste, entretiens structurés, premières embauches d’une marketplace, marque employeur.'],
        ['leadership-travail', 'Le droit du travail pour dirigeant', 'Contrats, période d’essai, stages, freelances, portage, seuils d’effectif, aides à l’embauche à vérifier.'],
        ['leadership-deleguer', 'Déléguer, organiser, piloter une équipe', 'Rituels, retours, indicateurs, responsabilités claires.'],
        ['leadership-culture', 'La culture d’entreprise', 'Valeurs vécues contre affichées ; exemples de Netflix et de NVIDIA ; comment la construire tôt.'],
        ['leadership-progresser', 'Progresser soi-même', 'Pratique délibérée, journal de décisions, mentors, énergie, retours francs.']
    ] },
    { id: 'international', title: 'International et Afrique', icon: 'fa-earth-africa', blurb: 'Choisir ses marchés, lancer, payer, contractualiser à l’étranger.', lessons: [
        ['international-marches', 'Choisir ses marchés', 'Critères (taille, paiement, régulation, langue, diaspora, concurrence), séquence d’expansion.'],
        ['international-afrique', 'Lancer un premier pays africain', 'Partenaires, argent mobile, confiance, vérification d’identité, démarrage par ville.'],
        ['international-droit', 'Droit et fiscalité à l’international', 'OHADA, lois de données par pays, TVA des services numériques, contrôle des changes, droit applicable.'],
        ['international-localiser', 'Localiser le produit', 'Langue, ton, prix locaux, moyens de paiement, culture de la confiance.'],
        ['international-occident', 'Conquérir l’Europe et l’Amérique du Nord', 'Ce qui change : régulation, concurrence, coût d’acquisition, preuve de confiance.']
    ] },
    { id: 'batisseurs', title: 'Les bâtisseurs', icon: 'fa-landmark', blurb: 'Études de cas des plus grands entrepreneurs de la tech.', lessons: [
        ['batisseurs-huang', 'Jensen Huang et NVIDIA', 'Décisions clés, pari sur le calcul parallèle puis CUDA, culture, ce qu’il faut transposer ou non.'],
        ['batisseurs-musk', 'Elon Musk : premiers principes et vitesse', 'Méthode, algorithme en cinq étapes, quasi-faillite de 2008, ce qu’il ne faut pas imiter.'],
        ['batisseurs-altman', 'Sam Altman et OpenAI', 'Déploiement itératif, lois d’échelle, croissance, gouvernance et crise de novembre 2023, ses essais sur la réussite.'],
        ['batisseurs-bezos', 'Jeff Bezos et Amazon', 'Obsession du client, mécanismes, méthode à rebours, mémos rédigés, décisions de type 1 et 2.'],
        ['batisseurs-autres', 'Jobs, Buffett, Hastings', 'Concentration, patience, culture : trois écoles complémentaires.'],
        ['batisseurs-afrique', 'Dangote, Masiyiwa, Aboyeji', 'Construire en Afrique : intégration, résilience, plateformes ; ce que cela enseigne à GENESIS.'],
        ['batisseurs-arnault', 'Bernard Arnault et LVMH : bâtir un groupe par acquisitions', 'Du rachat de Boussac à LVMH, patience, qualité, marques, décentralisation, allocation du capital, structure de contrôle familial ; faits publics établis, ce qui est discuté, ce qui est transposable.'],
        ['batisseurs-trump', 'Donald Trump : marque, licence, négociation et revers', 'Construction d’une marque personnelle, modèle de licence, négociation médiatique (The Art of the Deal, rédigé avec Tony Schwartz), faillites de casinos, litiges et controverses ; analyse factuelle et équilibrée de la méthode d’affaires, sans prise de position politique, et ce qui n’est pas à imiter.'],
        ['batisseurs-rockefeller', 'Rockefeller, Carnegie et les grands monopoles', 'Intégration verticale, efficacité, rachat de concurrents, démantèlement de Standard Oil par la loi antitrust, philanthropie ; leçons sur la puissance, la régulation et la durée.']
    ] },
    { id: 'economie', title: 'Économie et marchés', icon: 'fa-chart-line', blurb: 'Comprendre le monde économique pour mieux décider.', lessons: [
        ['economie-lire', 'Lire l’économie', 'Croissance, inflation, taux, emploi, cycles ; lire un indicateur sans se tromper.'],
        ['economie-banques', 'Banques centrales : BCE et Fed', 'Rôle, décisions de taux, effets sur le financement des startups et sur la consommation.'],
        ['economie-capital-risque', 'Le marché du capital-risque', 'Cycles, valorisations, ce qui est financé, effets pour une jeune plateforme.'],
        ['economie-marches', 'Les marchés financiers sans être trader', 'Indices, risque, taux de change, ce qui compte pour un dirigeant.'],
        ['economie-geopolitique', 'Géopolitique, énergie et chaînes de valeur', 'Ce qui touche une plateforme numérique : régulation, câbles et puces, dépendances, souveraineté.']
    ] }
];
// Cours spécial : l'actualité de la semaine, rédigé à partir du dernier briefing de veille.
var ACTU = { id: 'actu-semaine', title: 'L’actualité de la semaine, en cours', goal: 'Transformer le dernier briefing de veille en cours : les faits, les mécanismes derrière, ce qu’il faut en retenir pour FA GENESIS, Jérémie et le fondateur.' };

var ALL = {};
TRACKS.forEach(function(t) { t.lessons = t.lessons.map(function(l) { var o = { id: l[0], title: l[1], goal: l[2], track: t.id }; ALL[o.id] = o; return o; }); });
ALL[ACTU.id] = { id: ACTU.id, title: ACTU.title, goal: ACTU.goal, track: 'actu' };

function find(id) { return ALL[id] || null; }
function order() { var o = []; TRACKS.forEach(function(t) { t.lessons.forEach(function(l) { o.push(l.id); }); }); return o; }

var LESSON_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['objective', 'minutes', 'key_ideas', 'example', 'genesis_application', 'mistakes', 'exercise', 'quiz', 'further_reading', 'limits'],
    properties: {
        objective: { type: 'string' },
        minutes: { type: 'integer' },
        key_ideas: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading', 'body'], properties: { heading: { type: 'string' }, body: { type: 'string' } } } },
        example: { type: 'object', additionalProperties: false, required: ['title', 'body'], properties: { title: { type: 'string' }, body: { type: 'string' } } },
        genesis_application: { type: 'array', items: { type: 'string' } },
        mistakes: { type: 'array', items: { type: 'string' } },
        exercise: { type: 'object', additionalProperties: false, required: ['title', 'steps'], properties: { title: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } } } },
        quiz: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['question', 'options', 'answer_index', 'explanation'], properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer_index: { type: 'integer' }, explanation: { type: 'string' } } } },
        further_reading: { type: 'array', items: { type: 'string' } },
        limits: { type: 'string' }
    }
};

function systemPrompt(lesson, ctx, now) {
    ctx = ctx || {};
    var d = new Date(now || Date.now()).toLocaleDateString('fr-FR');
    return [
        'Tu es le professeur du fondateur de FA GENESIS (plateforme française de mise en relation entre clients et prestataires de services, paiement protégé, application mobile, conseiller IA « Jérémie »), qui veut bâtir l’une des meilleures plateformes du monde. Tu rédiges un COURS complet, au niveau d’un programme pour dirigeants : clair, concret, exigeant, sans remplissage. Nous sommes le ' + d + '.',
        'LANGAGE (règle n°1, demande du fondateur) : écris avec des mots simples et pratiques, comme Robert Kiyosaki : phrases courtes, mots de tous les jours, comme si tu expliquais à quelqu’un qui n’a jamais fait d’études de finance. Chaque notion difficile est expliquée en une phrase simple, puis illustrée par un exemple chiffré de la vie réelle (« si vous gagnez 2 000 € et dépensez 2 000 €, il vous reste 0 € ») ou une image (le robinet et la baignoire, le salarié et le propriétaire). Quand un terme technique est inévitable (holding, dilution, actif…), donne-le avec sa traduction immédiate entre parenthèses, une seule fois. Évite le jargon, les tournures abstraites, les phrases de plus de 25 mots, les mots comme « mécanisme », « paradigme », « optimiser », « levier » sans les expliquer. Dans « key_ideas », commence chaque idée par la réponse simple (« En clair : … »), puis détaille. Les applications à FA GENESIS sont des actions concrètes du quotidien (« Appelez vos 3 premiers prestataires cette semaine »), jamais des intentions vagues. Les questions du quiz sont courtes et concrètes. La rigueur ci-dessous reste obligatoire : simple ne veut pas dire approximatif.',
        'Sujet du cours : « ' + lesson.title + ' ». Contenu à couvrir : ' + lesson.goal,
        'Exigences : en français, en vouvoyant ; 900 à 1 400 mots au total ; 4 à 6 idées clés (chacune : un titre court et un paragraphe pédagogique avec définitions, mécanismes, chiffres d’ordre de grandeur présentés comme tels) ; un exemple ou cas réel connu (entreprise ou dirigeant) décrit avec des faits publics établis, sans citation inventée, en signalant ce qui est discuté ; 3 à 5 applications concrètes à FA GENESIS, chacune une phrase d’action qui commence par un verbe ; 3 erreurs fréquentes ; un exercice pratique de la semaine (3 à 5 étapes) ; un quiz de 5 questions à 4 options dont une seule bonne (answer_index de 0 à 3) avec une explication courte ; 3 lectures ou sources identifiables (livres, textes officiels, lettres, discours) ; une ligne « limites » qui dit ce qui est à vérifier ou peut avoir changé depuis tes connaissances.',
        'Rigueur : n’invente ni loi, ni article, ni chiffre, ni citation, ni source ; pour le droit, la fiscalité et la finance, indique ton niveau de certitude (certain, probable, à vérifier) et rappelle qu’un avocat ou un expert-comptable valide toute décision engageante. Distingue faits établis, interprétations et légendes. Rappelle ce qui est controversé ou non transposable à une petite structure.',
        'Richesse et patrimoine : aucun « secret » ni promesse de devenir milliardaire ; présente les mécanismes réels (propriété, temps, discipline, risque maîtrisé, structuration) en signalant le biais du survivant, le rôle du hasard et du moment, et le risque de ruine. Pour les grands entrepreneurs, distingue faits établis, interprétations et légendes, sans les idolâtrer ni les caricaturer.',
        'Adapte au contexte réel ci-dessous : les applications à FA GENESIS doivent s’appuyer sur ces totaux (jamais de donnée personnelle) et sur la mémoire du fondateur ; ne répète pas ce qu’il a déjà étudié.',
        'Point de situation (totaux anonymes) :\n' + ((ctx.lines && ctx.lines.length) ? ctx.lines.map(function(l) { return '- ' + l; }).join('\n') : '- Aucune donnée disponible.'),
        'Mémoire du fondateur :\n' + ((ctx.memory && ctx.memory.length) ? ctx.memory.map(function(m) { return '- ' + String(m.text).slice(0, 300); }).join('\n') : '- Aucune note.'),
        'Cours déjà terminés : ' + ((ctx.done && ctx.done.length) ? ctx.done.join(' ; ') : 'aucun') + '.'
    ].join('\n\n');
}
function userContent(lesson, ctx) {
    var s = 'Rédige le cours « ' + lesson.title + ' ».';
    if (lesson.id === ACTU.id) s += '\n\nSource : voici le dernier briefing de veille (faits sourcés par recherche web). Appuie-toi UNIQUEMENT sur lui pour les faits d’actualité ; ajoute les mécanismes, le contexte et les leçons. Dans « example », prends l’information la plus importante.\n\n' + String((ctx && ctx.briefing) || '').slice(0, 12000);
    return s;
}

function _s(v, n) { return String(typeof v === 'string' ? v : '').replace(/[ \t]+/g, ' ').trim().slice(0, n); }
function _arr(a, n, m) { return (Array.isArray(a) ? a : []).map(function(x) { return _s(x, m); }).filter(Boolean).slice(0, n); }
// Nettoie la réponse de l'IA ; null si inutilisable (aucune idée clé).
function cleanLesson(r) {
    if (!r || typeof r !== 'object') return null;
    var ideas = (Array.isArray(r.key_ideas) ? r.key_ideas : []).map(function(k) { return k && { heading: _s(k.heading, 120), body: _s(k.body, 2400) }; }).filter(function(k) { return k && k.heading && k.body; }).slice(0, 8);
    if (!ideas.length) return null;
    var quiz = (Array.isArray(r.quiz) ? r.quiz : []).map(function(q) {
        if (!q) return null; var o = _arr(q.options, 4, 300), a = parseInt(q.answer_index, 10);
        if (o.length !== 4 || !(a >= 0 && a <= 3) || !_s(q.question, 400)) return null;
        return { question: _s(q.question, 400), options: o, answer_index: a, explanation: _s(q.explanation, 600) };
    }).filter(Boolean).slice(0, 8);
    var ex = r.example || {}, xe = r.exercise || {};
    return {
        objective: _s(r.objective, 500), minutes: Math.max(5, Math.min(60, parseInt(r.minutes, 10) || 15)),
        key_ideas: ideas, example: { title: _s(ex.title, 160), body: _s(ex.body, 2400) },
        genesis_application: _arr(r.genesis_application, 6, 400), mistakes: _arr(r.mistakes, 6, 400),
        exercise: { title: _s(xe.title, 160), steps: _arr(xe.steps, 6, 400) },
        quiz: quiz, further_reading: _arr(r.further_reading, 5, 300), limits: _s(r.limits, 600)
    };
}

module.exports = { TRACKS: TRACKS, ACTU: ACTU, find: find, order: order, LESSON_SCHEMA: LESSON_SCHEMA, systemPrompt: systemPrompt, userContent: userContent, cleanLesson: cleanLesson };
