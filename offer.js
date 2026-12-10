// Mode « offre » : extrait les mots-clés d'une annonce et note chaque bloc du CV. Fonctions pures, sans réseau.
// Le scoring est volontairement simple (comptage de mots-clés) : c'est une aide à la sélection, pas un verdict.

const MAX_OFFER_CHARS = 20000; // taille maximale d'une annonce collée
const MAX_KEYWORDS = 25;
const MIN_KEYWORD_LENGTH = 3;
// Mots de moins de 3 lettres quand même gardés : ce sont les formes ramenées par SYNONYMES.
const SHORT_KEYWORDS = new Set(["ai", "ml", "dl"]);
const MAX_WEIGHT = 3; // un mot répété 10 fois dans l'annonce ne pèse pas plus que 3 fois : évite qu'un seul terme domine

// Mots vides (français et anglais), sans accents : ils n'indiquent aucune compétence.
const STOP_WORDS = new Set((
  "le la les un une des du de d l et ou en au aux a à est sont pour par sur dans avec sans que qui quoi dont ce cet cette ces se sa son ses leur leurs " +
  "nous vous ils elles on il elle je tu ne pas plus vos votre notre nos mais donc car ainsi aussi tres bien etre avoir faire fait sera seront peut pouvez " +
  "the a an and or of to in on at for by with without that this these those is are was were be been being as it its from your our their you we they " +
  "will can has have had not but if so such into over about more most than then also within across stage stagiaire poste mission offre entreprise equipe " +
  "intern internship job role team company candidate profil recherche cherchons rejoindre"
).split(/\s+/));

// Formulations équivalentes ramenées à un seul mot (le CV et l'annonce ne disent pas toujours la même chose).
// L'ordre compte : les expressions longues d'abord.
const SYNONYMS = [
  [/intelligence artificielle|artificial intelligence|\bia\b|\bai\b/g, "ai"],
  [/apprentissage automatique|machine learning|\bml\b/g, "ml"],
  [/apprentissage profond|deep learning/g, "dl"],
  [/reseaux? de neurones?|neural networks?|\bmlp\b|\bcnn\b|\brnn\b|\blstm\b/g, "neural"],
  [/vision par ordinateur|computer vision/g, "vision"],
  [/traitement (du|de la) langage naturel|natural language processing|\bnlp\b/g, "nlp"],
  [/detection d'anomalies?|anomaly detection|isolation forest|one-class svm|\blof\b/g, "anomaly"],
  [/regression logistique|logistic regression/g, "regression"],
  [/base de donnees|databases?/g, "database"],
  [/donnees|data/g, "data"],
];

function normalizeOfferText(text) {
  let result = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’]/g, "'");
  SYNONYMS.forEach(([pattern, canonical]) => { result = result.replace(pattern, " " + canonical + " "); });
  return result;
}

function tokenize(text) {
  return normalizeOfferText(text).split(/[^a-z0-9+#]+/).filter((w) => (w.length >= MIN_KEYWORD_LENGTH || SHORT_KEYWORDS.has(w)) && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

// Mots-clés d'une annonce, du plus fréquent au moins fréquent : [{ word, count }].
function extractKeywords(offer) {
  const counts = new Map();
  tokenize(offer.slice(0, MAX_OFFER_CHARS)).forEach((w) => counts.set(w, (counts.get(w) || 0) + 1));
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, MAX_KEYWORDS);
}

// Score d'un texte de 0 à 100 : part du poids des mots-clés qui apparaissent dans le texte.
function scoreText(text, keywords) {
  const total = keywords.reduce((sum, k) => sum + Math.min(k.count, MAX_WEIGHT), 0);
  if (total === 0) return 0;
  const words = new Set(tokenize(text));
  const found = keywords.filter((k) => words.has(k.word)).reduce((sum, k) => sum + Math.min(k.count, MAX_WEIGHT), 0);
  return Math.round((found / total) * 100);
}

// Nombre de blocs proposés par type : on propose peu pour que la page reste lisible.
const SUGGEST_LIMITS = { exp: 3, project: 4, skill: Infinity, other: 2 };

// Note chaque bloc ({ id, kind, label, text, ids }) et propose lesquels cocher : au plus SUGGEST_LIMITS par type,
// seulement ceux qui ont un score > 0. Renvoie les blocs triés par score décroissant, avec `suggested`.
function scoreBlocks(blocks, keywords) {
  const scored = blocks.map((b) => ({ ...b, score: scoreText(b.text, keywords) })).sort((a, b) => b.score - a.score);
  const taken = {};
  return scored.map((b) => {
    taken[b.kind] = (taken[b.kind] || 0) + 1;
    return { ...b, suggested: b.score > 0 && taken[b.kind] <= (SUGGEST_LIMITS[b.kind] ?? 2) };
  });
}

// Prompt à coller dans Claude : l'annonce, les blocs du CV avec leur identifiant, et des consignes contre l'invention.
function buildPrompt(offer, blocks, lang) {
  const list = blocks.map((b) => "- [" + b.id + "] (" + b.kind + ") " + b.text).join("\n");
  if (lang === "en") {
    return "You are my CV coach. Here is a job posting and the blocks of my CV.\n\nJOB POSTING:\n" + offer.slice(0, MAX_OFFER_CHARS) +
      "\n\nCV BLOCKS (id, type, text):\n" + list +
      "\n\nTasks:\n1. Rank the blocks by relevance to this posting and tell me which ids to keep (max 1 page).\n2. For each kept block, suggest a rewrite of at most 2 lines that uses the posting's vocabulary.\n3. List the posting's requirements that my CV does not cover.\nRules: do not invent any fact, figure or date; if information is missing, ask me.";
  }
  return "Tu es mon coach CV. Voici une offre et les blocs de mon CV.\n\nOFFRE :\n" + offer.slice(0, MAX_OFFER_CHARS) +
    "\n\nBLOCS DU CV (id, type, texte) :\n" + list +
    "\n\nConsignes :\n1. Classe les blocs par pertinence pour cette offre et dis-moi quels id garder (1 page maximum).\n2. Pour chaque bloc gardé, propose une reformulation de 2 lignes maximum qui reprend le vocabulaire de l'offre.\n3. Liste les exigences de l'offre que mon CV ne couvre pas.\nRègles : n'invente aucun fait, chiffre ou date ; s'il manque une information, pose-moi la question.";
}
