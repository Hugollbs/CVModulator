// Contrôle qualité du CV : fonctions pures (pas de DOM), pour pouvoir les tester en ligne de commande.
// La partie qui mesure l'écran (lignes restantes, puces trop longues) est dans app.js.

const MAX_BULLET_LINES = 2; // au-delà, une puce est trop longue
const DUPLICATE_THRESHOLD = 0.6; // part de mots significatifs en commun à partir de laquelle on signale un doublon
const MIN_WORDS_FOR_DUPLICATE = 4; // en dessous, deux textes courts se ressemblent par hasard
const MIN_WORD_LENGTH = 4; // les mots plus courts (de, le, and...) ne disent rien du sens

// Mots creux : ils ne prouvent rien. Écrits avec leurs accents, car ils sont affichés tels quels dans l'alerte.
const HOLLOW_WORDS = {
  fr: ["passionné", "passionnée", "passionnés", "passionnées", "motivé", "motivée", "motivés", "motivées", "dynamique", "sérieux", "sérieuse", "esprit d'équipe", "force de proposition", "bon relationnel", "capacité d'adaptation"],
  en: ["passionate", "motivated", "dynamic", "hard-working", "hardworking", "team player", "self-starter", "results-oriented"],
};

// Minuscules et sans accents, pour comparer sans se soucier de la casse ni de l'orthographe des accents.
function normalizeText(text) {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[’']/g, "'");
}

// Mots creux trouvés dans un texte (liste sans doublon). `lang` : "fr" ou "en".
function findHollowWords(text, lang) {
  const normalized = normalizeText(text);
  return (HOLLOW_WORDS[lang] || []).filter((word) => new RegExp("(^|[^a-z])" + normalizeText(word).replace(/[-']/g, "\\$&") + "($|[^a-z])").test(normalized));
}

// Mots significatifs d'un texte : au moins MIN_WORD_LENGTH lettres, sans doublon.
function significantWords(text) {
  const words = normalizeText(text).split(/[^a-z0-9+#]+/).filter((w) => w.length >= MIN_WORD_LENGTH);
  return new Set(words);
}

// Ressemblance de deux textes (indice de Jaccard : mots communs / mots au total), de 0 à 1.
function similarity(a, b) {
  const wordsA = significantWords(a);
  const wordsB = significantWords(b);
  if (wordsA.size < MIN_WORDS_FOR_DUPLICATE || wordsB.size < MIN_WORDS_FOR_DUPLICATE) return 0;
  const common = [...wordsA].filter((w) => wordsB.has(w)).length;
  return common / (wordsA.size + wordsB.size - common);
}

// Paires de blocs qui se ressemblent, sans comparer deux blocs d'une même section.
// `blocks` : [{ section, text }].
function findDuplicates(blocks) {
  const pairs = [];
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      if (blocks[i].section === blocks[j].section) continue;
      const score = similarity(blocks[i].text, blocks[j].text);
      if (score >= DUPLICATE_THRESHOLD) pairs.push({ a: blocks[i], b: blocks[j], score });
    }
  }
  return pairs;
}

// Vérifie le format d'un numéro de téléphone. Renvoie null si tout va bien, sinon un code d'avertissement :
// "empty", "invalid", "zeroAfterPrefix" (+33 0 6...) ou "needInternational" (version anglaise sans +33).
function checkPhone(phone, lang) {
  const compact = (phone || "").replace(/[\s.\-()]/g, "");
  if (compact === "") return "empty";
  if (/^\+330\d{9}$/.test(compact)) return "zeroAfterPrefix";
  if (/^\+\d{8,15}$/.test(compact)) return null; // numéro international (+33 ou étranger) : accepté
  if (/^0\d{9}$/.test(compact)) return lang === "en" ? "needInternational" : null;
  return "invalid";
}
