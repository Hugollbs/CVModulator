// Interface : cases à cocher (panneau de gauche) + rendu du CV (aperçu A4 à droite).

// Les données du CV viennent de data.js : si elles manquent, on le dit au lieu d'afficher une page blanche.
if (typeof CV === "undefined" || typeof PROFILES === "undefined") {
  showFatal("Erreur : data.js est absent ou incomplet (CV et PROFILES sont attendus). / data.js is missing or incomplete (CV and PROFILES are expected).");
  throw new Error("data.js : CV ou PROFILES manquant");
}

// Le stockage est dans une variable pour que les tests puissent le remplacer (sans toucher aux vraies données).
let storageBackend = null;
try {
  storageBackend = window.localStorage;
} catch (err) {
  console.warn("Stockage local indisponible :", err);
}

const STORAGE_KEY = "cv-modulaire-v2";
const PHOTO_KEY = "cv-modulaire-photo-v1"; // la photo a sa propre clé : inutile de la réécrire à chaque case cochée

const PHOTO_MAX_SIDE = 800; // px : réduit la photo importée pour tenir dans le stockage local
const PHOTO_QUALITY = 0.85;
// Formats proposés au recadrage (largeur / hauteur). « round » : disque découpé dans un carré, coins blancs.
const PHOTO_FORMATS = [
  { id: "landscape", ratio: 56 / 49, label: "formatLandscape" },
  { id: "square", ratio: 1, label: "formatSquare" },
  { id: "portrait", ratio: 3 / 4, label: "formatPortrait" },
  { id: "round", ratio: 1, label: "formatRound", round: true },
];
const PHOTO_BACKGROUND = "#fff"; // couleur de la page : visible sous une image transparente et autour d'une photo ronde
const PHOTO_HEAD_BIAS = 0.15; // part de la hauteur en trop retirée en haut (le reste en bas) : le visage est rarement au centre
// Taille de la photo dans le CV : même surface pour tous les formats (celle d'une photo d'identité de 36 × 48 mm).
const PHOTO_AREA_MM2 = 36 * 48;
const PHOTO_RATIO_MIN = 0.6; // formats extrêmes : au-delà, l'image est rognée par object-fit (style.css)
const PHOTO_RATIO_MAX = 1.6;
const PHOTO_MAX_ZOOM = 4;
const CROP_PREVIEW_HEIGHT = 300; // px : hauteur de l'aperçu dans la fenêtre de recadrage
const CROP_KEY_STEP = 0.03; // part de la zone déplacée à chaque flèche du clavier
const CONFIGS_KEY = "cv-modulaire-configs-v1";
// edits[langue][clé] = texte modifié ; la clé identifie un texte du CV (ex. "exp-dsin:title").
const DEFAULT_LEVEL = "B2";
const PDF_NO_PROFILE = "Perso";
// « Études en frise » : un réglage d'affichage rangé avec les cases cochées, pour que chaque profil le retienne sans
// ajouter de champ au serveur (il refuse les champs inconnus). Ce n'est pas un élément du CV.
const EDU_TIMELINE_ID = "edu-timeline";
// Ordre choisi par l'utilisateur : edits.fr["order:<groupe>"] = ids séparés par des virgules. Rangé avec les textes modifiés
// pour la même raison que la frise : le serveur refuse les champs inconnus. Il vaut pour les deux langues.
const ORDER_KEY = "order";
const orderKey = (group) => ORDER_KEY + ":" + group;
const TIMELINE_MAX_COLUMNS = 4; // au-delà, la frise passe à la ligne
const UNDO_DELAY_MS = 5000;
// Profil « Vide » ajouté aux profils des données, sans modifier l'objet PROFILES.
const ALL_PROFILES = { ...PROFILES, empty: { label: { fr: "Vide", en: "Empty" }, ids: [] } };
// « Tout » et « Vide » servent à tout cocher ou décocher (et « Tout » au premier lancement) : on ne les supprime pas.
const PERMANENT_PROFILES = ["all", "empty"];

// Données d'origine : les ajouts de l'utilisateur sont fusionnés par-dessus à chaque changement (applyCustom).
// Ce que les fonctions de validate.js ont besoin de savoir sur les données du CV (calculé à chaque appel : CV change avec les ajouts).
function dataContext() {
  return {
    levelItemIds: CV.languages.items.filter((l) => l.level).map((l) => l.id),
    levelOptions: LANGUAGE_SCALE,
    listIds: BASE.lists.map((l) => l.id),
    parentIds: [...BASE.experience, ...BASE.lists.flatMap((l) => l.items)].map((parent) => parent.id),
    editBases: new Set([...collectIds(true), ORDER_KEY, "subtitle", ...CV.summary.variants.map((v) => v.key)]),
  };
}

const BASE = { summary: CV.summary, experience: CV.experience, education: CV.education, lists: CV.lists, languages: CV.languages };

const state = { custom: [], identity: { name: "", address: "", phone: "", email: "" }, contact: { address: true, phone: true, email: true, github: true }, github: "", configs: [], blocked: new Set(), saveFailed: false, lang: "fr", checked: new Set(), hidden: new Set(), deleted: new Set(), serverPhotos: [], levels: {}, showPhoto: true, onePage: false, showSubtitle: true, titleColor: DEFAULT_TITLE_COLOR, photo: null, photoChoice: CV.photos.length > 0 ? CV.photos[0].id : "", summaryChoice: CV.summary.variants[0].id, edits: { fr: {}, en: {} }, activeProfile: "" };

// --- Sauvegarde locale (facultative : le CV marche sans) ---
// Tout ce qui constitue la progression (sélection + textes + photo importée).
// `profileEdits` (anciens textes par profil) reste vide : le serveur exige encore ce champ.
function fullState() {
  return { lang: state.lang, checked: [...state.checked], hidden: [...state.hidden], levels: state.levels, showPhoto: state.showPhoto, onePage: state.onePage, showSubtitle: state.showSubtitle, titleColor: state.titleColor, photo: state.photo, photoChoice: state.photoChoice, summaryChoice: state.summaryChoice, contact: state.contact, github: state.github, edits: state.edits, activeProfile: state.activeProfile, profileEdits: {}, custom: state.custom, identity: state.identity, deleted: [...state.deleted] };
}

// Ce que garde une configuration : la sélection, plus le contenu des éléments ajoutés cochés
// (pour pouvoir les retrouver s'ils ont été supprimés depuis). Textes modifiés, identité, photo et suppressions restent globaux.
function snapshot() {
  const { photo, edits, activeProfile, profileEdits, custom, identity, deleted, ...selection } = fullState();
  return { ...selection, levels: { ...selection.levels }, contact: { ...selection.contact }, customItems: custom.map((c) => ({ ...c })), customPhoto: Boolean(photo) };
}

function setSaveStatus(ok) {
  state.saveFailed = !ok;
  const status = typeof document === "undefined" ? null : document.getElementById("save-status");
  if (status) {
    const failure = state.blocked.size > 0 ? UI_TEXT.saveBlocked : UI_TEXT.saveError;
    const saved = sync.mode === "off" ? UI_TEXT.saveOk[state.lang] : syncStatusText();
    const text = ok ? saved : failure[state.lang];
    if (status.textContent !== text) status.textContent = text; // réécrire le même texte le ferait relire par un lecteur d'écran
    status.classList.toggle("error", !ok || syncFailed());
  }
}

// Sauvegarde différée pour la frappe : évite d'écrire à chaque touche, mais garantit l'écriture avant la fermeture.
const SAVE_DELAY_MS = 500;
let saveTimer = null;
function saveStateSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveState, SAVE_DELAY_MS);
}

// Message à l'utilisateur dans une zone annoncée par les lecteurs d'écran (à la place de window.alert).
function notify(text, isError) {
  const zone = typeof document === "undefined" ? null : document.getElementById("notice");
  if (!zone) return;
  zone.textContent = text;
  zone.classList.toggle("error", Boolean(isError));
}

function saveState() {
  clearTimeout(saveTimer);
  saveTimer = null;
  syncShared();
  if (state.blocked.has(STORAGE_KEY)) return setSaveStatus(false);
  try {
    const { photo, ...progress } = fullState();
    storageBackend.setItem(STORAGE_KEY, JSON.stringify(progress));
    setSaveStatus(true);
  } catch (err) {
    console.warn("Sauvegarde locale impossible :", err);
    setSaveStatus(false);
  }
}

function savePhoto() {
  try {
    if (state.photo) storageBackend.setItem(PHOTO_KEY, state.photo);
    else storageBackend.removeItem(PHOTO_KEY);
  } catch (err) {
    console.warn("Sauvegarde de la photo impossible :", err);
    setSaveStatus(false);
  }
}

function saveConfigs() {
  syncShared();
  if (state.blocked.has(CONFIGS_KEY)) return setSaveStatus(false);
  try {
    storageBackend.setItem(CONFIGS_KEY, JSON.stringify(state.configs));
    setSaveStatus(true);
  } catch (err) {
    console.warn("Sauvegarde des configurations impossible :", err);
    setSaveStatus(false);
  }
}

// Copie brute d'une clé illisible : on ne l'écrase jamais sans en avoir gardé une trace.
const CORRUPT_SUFFIX = "-corrompu";
function backupRaw(key, raw) {
  try {
    storageBackend.setItem(key + CORRUPT_SUFFIX, raw);
    return true;
  } catch (err) {
    console.warn("Copie de la clé illisible impossible :", key, err);
    return false;
  }
}

// Lit une clé JSON. Si elle est illisible et qu'on ne peut pas en garder une copie,
// on bloque son écriture pour ne pas détruire ce qu'elle contient.
function readKey(key) {
  let raw = null;
  try {
    raw = storageBackend.getItem(key);
  } catch (err) {
    console.warn("Stockage local inaccessible :", err);
    return null;
  }
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn("Clé illisible :", key, err);
    if (!backupRaw(key, raw)) state.blocked.add(key);
    return null;
  }
}

// Niveau par défaut de chaque langue qui en a un, puis niveaux sauvegardés (filtrés).
function defaultLevels() {
  const levels = {};
  CV.languages.items.filter((l) => l.level).forEach((l) => { levels[l.id] = l.level; });
  return levels;
}

// Libellé de secours d'une variante sans nom : début du texte, coupé entre deux mots.
function shortLabel(text, max = 30) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : cut) + "…";
}

// Trie les éléments d'un groupe selon l'ordre choisi ; ceux qui n'y sont pas (ajoutés depuis) restent à la fin.
function inOrder(group, items) {
  const ids = (state.edits.fr[orderKey(group)] || "").split(",");
  const rank = (item) => (ids.includes(item.id) ? ids.indexOf(item.id) : ids.length);
  return [...items].sort((a, b) => rank(a) - rank(b));
}

// Échange un élément avec son voisin (step : -1 = monter, 1 = descendre). Renvoie false si c'est impossible.
function moveItem(group, items, id, step) {
  const ids = items.map((item) => item.id);
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return false;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  const order = ids.join(",");
  if (order.length > LIMITS.text) return false; // validEdits refuserait ce texte au prochain chargement
  state.edits.fr[orderKey(group)] = order;
  applyCustom();
  return true;
}

// Reconstruit CV.* = données d'origine - suppressions + ajouts, dans l'ordre choisi.
function applyCustom() {
  const same = (value) => ({ fr: value, en: value });
  const pair = (c, field) => ({ fr: c[field], en: c[field + "En"] || c[field] });
  const optional = (c, field) => (c[field] || c[field + "En"] ? pair(c, field) : undefined);
  const of = (kind) => state.custom.filter((c) => c.kind === kind);

  const kept = (items) => items.filter((item) => !state.deleted.has(item.id));

  const addedBullet = (c) => ({ id: c.id, custom: true, text: pair(c, "text") });

  const jobs = kept(BASE.experience).map((j) => ({ ...j, bullets: kept(j.bullets) }));
  of("exp").forEach((c) => jobs.push({ id: c.id, custom: true, title: pair(c, "title"), org: optional(c, "org"), dates: optional(c, "dates"), flag: optional(c, "flag"), bullets: [] }));
  of("bullet").forEach((c) => {
    const job = jobs.find((j) => j.id === c.parent);
    if (job) job.bullets.push(addedBullet(c));
  });
  CV.experience = inOrder("experience", jobs.map((job) => ({ ...job, bullets: inOrder(job.id, job.bullets) })));

  CV.education = inOrder("education", [
    ...kept(BASE.education),
    ...of("edu").map((c) => ({ id: c.id, custom: true, title: pair(c, "title"), org: optional(c, "org"), dates: pair(c, "dates"), detail: pair(c, "detail") })),
  ]);

  CV.lists = BASE.lists.map((list) => ({
    ...list,
    items: inOrder(list.id, [
      ...kept(list.items),
      ...of("item").filter((c) => c.list === list.id).map((c) => ({ id: c.id, custom: true, bullets: c.bullets, label: pair(c, "label"), org: optional(c, "org"), text: pair(c, "text"), dates: optional(c, "dates"), flag: optional(c, "flag") })),
    ]).map((item) => ({ ...item, added: inOrder(item.id, of("bullet").filter((c) => c.parent === item.id).map(addedBullet)) })), // puces ajoutées, après les lignes de `text`
  }));

  CV.languages = {
    ...BASE.languages,
    items: inOrder("languages", [...kept(BASE.languages.items), ...of("lang").map((c) => ({ id: c.id, custom: true, text: pair(c, "text"), level: c.level ? DEFAULT_LEVEL : undefined }))]),
  };

  const variants = [
    ...kept(BASE.summary.variants),
    ...of("summary").map((c) => ({ id: c.id, custom: true, key: "summary-" + c.id, label: optional(c, "label") || same(shortLabel(c.text)), text: pair(c, "text") })),
  ];
  // Le reste du code suppose qu'il existe toujours un texte de présentation.
  CV.summary = { ...BASE.summary, variants: variants.length > 0 ? variants : BASE.summary.variants.slice(0, 1) };
}

// Applique une sauvegarde (progression complète ou configuration) après validation.
// Les champs absents (ex. `edits` dans une configuration) laissent l'état actuel intact.
function applySaved(saved) {
  if (!saved || typeof saved !== "object") return false;
  if ((saved.lang !== "fr" && saved.lang !== "en") || !Array.isArray(saved.checked)) return false;
  state.lang = saved.lang;
  if (saved.deleted !== undefined) state.deleted = new Set(validIds(saved.deleted));
  if (saved.custom !== undefined) state.custom = validCustom(saved.custom, dataContext());
  if (saved.deleted !== undefined || saved.custom !== undefined) applyCustom();
  const known = new Set(knownIds());
  state.checked = new Set(validIds(saved.checked).filter((id) => known.has(id)));
  // Comme `checked`, remplacé à chaque chargement : une sauvegarde sans `hidden` (ancienne) laisse tout visible.
  const knownLines = new Set(collectLineIds());
  state.hidden = new Set(validIds(saved.hidden).filter((id) => knownLines.has(id)));
  if (saved.identity !== undefined) state.identity = validIdentity(saved.identity);
  state.levels = { ...defaultLevels(), ...validLevels(saved.levels, dataContext()) };
  if (saved.edits !== undefined) {
    state.edits = mergedEdits(saved, dataContext());
    applyCustom(); // l'ordre des éléments est rangé avec les textes
  }
  if (saved.activeProfile !== undefined) state.activeProfile = validProfileId(saved.activeProfile);
  if (typeof saved.showPhoto === "boolean") state.showPhoto = saved.showPhoto;
  if (typeof saved.onePage === "boolean") state.onePage = saved.onePage;
  if (typeof saved.showSubtitle === "boolean") state.showSubtitle = saved.showSubtitle;
  state.titleColor = validColor(saved.titleColor, state.titleColor);
  Object.assign(state.contact, validContact(saved.contact));
  if (saved.github !== undefined) state.github = validGithub(saved.github);
  if (visiblePhotos().some((p) => p.id === saved.photoChoice)) state.photoChoice = saved.photoChoice;
  if (CV.summary.variants.some((v) => v.id === saved.summaryChoice)) state.summaryChoice = saved.summaryChoice;
  const photo = validPhoto(saved.photo);
  if (photo) state.photo = photo;
  return true;
}

// Photo : clé dédiée. Une ancienne sauvegarde la gardait dans la progression : on la déplace.
function loadPhoto() {
  let stored = null;
  try {
    stored = validPhoto(storageBackend.getItem(PHOTO_KEY));
  } catch (err) {
    console.warn("Lecture de la photo impossible :", err);
  }
  if (stored) state.photo = stored;
  else if (state.photo) savePhoto();
}

// Chaque clé est lue séparément : une progression corrompue ne doit pas faire perdre les configurations.
function loadState() {
  state.levels = defaultLevels();
  state.edits = validEdits(null);
  const saved = readKey(STORAGE_KEY);
  // Ancien format (textes par profil) : on en garde une copie, car une seule version de chaque texte sera conservée.
  if (saved && hasValue(saved.profileEdits)) backupRaw(STORAGE_KEY, JSON.stringify(saved));
  const restored = applySaved(saved);
  if (saved !== null && !restored && !backupRaw(STORAGE_KEY, JSON.stringify(saved))) state.blocked.add(STORAGE_KEY);
  loadPhoto();
  state.configs = validConfigs(readKey(CONFIGS_KEY), dataContext());
  if (!restored) applyProfile("all");
  if (!visiblePhotos().some((p) => p.id === state.photoChoice)) chooseFirstPhoto();
}

// Puces ajoutées sous un élément de liste ; `added` n'existe pas encore tant qu'applyCustom() n'est pas passé.
const addedBullets = (item) => item.added || [];

// --- Liste de tous les ids, pour le profil « Tout » ---
// Les éléments avec `flag` (à confirmer / profil particulier) ne sont jamais cochés d'office.
function collectIds(withFlagged) {
  const keep = (item) => withFlagged || !item.flag;
  const ids = [CV.summary.id, CV.languages.id];
  CV.experience.filter(keep).forEach((e) => ids.push(e.id, ...e.bullets.map((b) => b.id)));
  CV.education.forEach((e) => ids.push(e.id));
  CV.languages.items.forEach((l) => ids.push(l.id));
  CV.lists.forEach((list) => list.items.filter(keep).forEach((i) => ids.push(i.id, ...addedBullets(i).map((b) => b.id))));
  return ids;
}
const allIds = () => collectIds(false);
const knownIds = () => [...collectIds(true), EDU_TIMELINE_ID]; // tout ce qui a le droit d'être dans `checked`

// Lignes d'un élément de liste (séparées par « \n » dans `text`). Quand il y en a plusieurs, chacune a un id dérivé
// (« assoc-ae-2 ») et peut être masquée à part, comme une puce d'expérience. Le nombre est celui de la langue la plus
// longue, pour que les ids ne dépendent pas de la langue affichée.
function itemLineIds(item) {
  if (!item.text) return [];
  const count = Math.max(...["fr", "en"].map((lang) => (item.text[lang] || "").split("\n").length));
  return count > 1 ? Array.from({ length: count }, (_, i) => item.id + "-" + (i + 1)) : [];
}
const collectLineIds = () => CV.lists.flatMap((list) => list.items.flatMap(itemLineIds));

function applyProfile(key) {
  const profile = ALL_PROFILES[key];
  const timeline = isOn(EDU_TIMELINE_ID); // « Tout » et « Vide » changent le contenu, pas la mise en page
  state.checked = new Set(profile.ids === "all" ? allIds() : profile.ids);
  if (timeline) state.checked.add(EDU_TIMELINE_ID);
  state.hidden = new Set();
  state.activeProfile = presetProfileId(key);
}

// Photos proposées : celles de data.js qui n'ont pas été supprimées, puis celles importées sur le serveur.
// Préfixe : une photo et un élément du CV pourraient porter le même id.
const deletedPhotoId = (id) => "photo:" + id;
const visiblePhotos = () => [...CV.photos.filter((p) => !state.deleted.has(deletedPhotoId(p.id))), ...state.serverPhotos.map(serverPhoto)];

function chooseFirstPhoto() {
  const first = visiblePhotos()[0];
  state.photoChoice = first ? first.id : "";
}

// Supprime une photo proposée. Le fichier d'une photo de data.js reste sur le serveur, mais elle n'est plus proposée.
async function deletePhoto(photo) {
  if (photo.server) await deleteServerPhoto(photo.id);
  else state.deleted.add(deletedPhotoId(photo.id));
  if (state.photoChoice === photo.id) chooseFirstPhoto();
}

const isOn = (id) => state.checked.has(id);
// Texte dans la langue active ; repli sur le français, puis chaîne vide, pour qu'une donnée incomplète
// n'empêche pas d'afficher le reste du CV.
const warnedTexts = new Set();
function t(obj) {
  const value = obj && obj[state.lang];
  if (typeof value === "string") return value;
  const warning = "Texte manquant (" + state.lang + ") : " + JSON.stringify(obj);
  if (!warnedTexts.has(warning)) {
    warnedTexts.add(warning);
    console.warn(warning);
  }
  return obj && typeof obj.fr === "string" ? obj.fr : "";
}

// --- Petites fonctions de création de HTML (textContent : pas d'injection) ---
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function textWithBreaks(parent, text) {
  text.split("\n").forEach((line, i) => {
    if (i > 0) parent.appendChild(document.createElement("br"));
    parent.appendChild(document.createTextNode(line));
  });
}

// --- Textes modifiables (contenteditable) ---
const presetProfileId = (key) => "p:" + key;
const deletedProfileId = (key) => "profile:" + key; // préfixe : un élément du CV pourrait porter le même id
const visiblePresets = () => Object.keys(ALL_PROFILES).filter((key) => PERMANENT_PROFILES.includes(key) || !state.deleted.has(deletedProfileId(key)));
const configProfileId = (name) => "c:" + name;

// Texte à afficher : la version modifiée, commune à tous les profils, sinon celle des données (data.js ou ajout).
const shownText = (key, original) => (Object.hasOwn(state.edits[state.lang], key) ? state.edits[state.lang][key] : original);
function setEdit(key, original, text) {
  if (text === original) delete state.edits[state.lang][key];
  else state.edits[state.lang][key] = text;
}

// Crée un élément dont le texte peut être modifié directement dans le CV.
// `name` : clé de UI_TEXT.editNames, pour le nom accessible (lecteurs d'écran).
// `emptyText` (clé de UI_TEXT.emptyText) rend le texte facultatif : on peut le vider, et ce rappel s'affiche à sa place.
function editable(tag, className, key, original, name, emptyText) {
  const node = el(tag, (className ? className + " " : "") + "edit");
  textWithBreaks(node, shownText(key, original));
  node.contentEditable = "true";
  node.tabIndex = 0; // accessible au clavier (Tab), puis on tape directement
  node.setAttribute("role", "textbox");
  node.setAttribute("aria-label", UI_TEXT.editNames[name][state.lang]);
  node.dataset.key = key;
  node.dataset.original = original;
  node.dataset.before = shownText(key, original); // texte avant la saisie en cours, mis à jour quand on quitte le champ
  if (emptyText) {
    node.dataset.empty = UI_TEXT.emptyText[emptyText][state.lang];
    node.setAttribute("aria-placeholder", node.dataset.empty);
    markEmpty(node, shownText(key, original));
  }
  return node;
}

const markEmpty = (node, text) => node.classList.toggle("edit-empty", text === "");

// Champ facultatif resté vide à la création d'un élément ajouté : on complète l'élément lui-même, pour que le texte
// vaille dans les deux langues, comme s'il avait été saisi à la création. Renvoie false si ce n'est pas ce cas.
function fillCustomField(key, text) {
  const [id, field] = key.split(":");
  const entry = state.custom.find((c) => c.id === id);
  if (!entry || !field || text === "" || entry[field] !== "" || entry[field + "En"] !== "") return false;
  entry[field] = cleanField(text, CUSTOM_FIELDS[entry.kind][field]);
  delete state.edits[state.lang][key];
  applyCustom();
  return true;
}

function readText(node) {
  const clone = node.cloneNode(true);
  clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  return clone.textContent.trim();
}

// Cases du panneau qui correspondent à un texte du CV, de la plus précise à la plus générale :
// « assoc-ae:text1 » -> la case de sa 2e ligne (« assoc-ae-2 »), sinon celle de l'élément (« assoc-ae »).
function controlIds(key) {
  if (CV.summary.variants.some((v) => v.key === key)) return [CV.summary.id];
  const [id, field = ""] = key.split(":");
  const line = field.match(/^text(\d+)$/);
  return line ? [id + "-" + (Number(line[1]) + 1), id] : [id];
}

// Fait défiler le panneau pour mettre la case du texte cliqué à la même hauteur que lui, et la surligne.
// Seul le panneau défile : sur petit écran, où il n'a pas son propre défilement, la page ne bouge pas.
function showControl(node) {
  const panel = document.getElementById("controls");
  const boxes = [...panel.querySelectorAll("[data-control]")];
  const box = controlIds(node.dataset.key).map((id) => boxes.find((b) => b.dataset.control === id)).find(Boolean);
  boxes.forEach((b) => b.classList.toggle("located", b === box));
  if (!box) return;
  // Sans animation : le panneau est très long, un défilement progressif ferait attendre.
  panel.closest(".sidebar").scrollBy(0, box.getBoundingClientRect().top - node.getBoundingClientRect().top);
}

function setupEditing() {
  const cv = document.getElementById("cv");
  let layoutChanged = false;
  const target = (event) => (event.target instanceof Element ? event.target.closest("[data-key]") : null);

  cv.addEventListener("input", (event) => {
    const node = target(event);
    if (!node) return;
    const typed = cleanEdit(readText(node)).trim();
    const key = node.dataset.key;
    const optional = node.dataset.empty !== undefined;
    if (optional) markEmpty(node, typed);
    // Trop long, ou vide alors que le texte est obligatoire : on garde le texte d'avant la saisie.
    const text = (typed === "" && !optional) || typed.length > LIMITS.text ? node.dataset.before : typed;
    setEdit(key, node.dataset.original, text);
    saveStateSoon();
    updateQualitySoon();
  });

  cv.addEventListener("click", (event) => {
    const node = target(event);
    if (!node) return;
    // Sur un champ vide, le navigateur laisse le curseur dans le texte modifiable le plus proche : on le place nous-mêmes.
    if (node.classList.contains("edit-empty")) {
      node.focus({ preventScroll: true });
      window.getSelection().collapse(node, 0);
    }
    showControl(node);
  });

  // Fermeture de l'onglet en pleine édition : on écrit ce qui est en attente.
  window.addEventListener("pagehide", () => {
    if (saveTimer !== null) saveState();
  });

  // Un texte vidé revient à ce qu'il était avant la saisie ; on sauvegarde quand on quitte le champ.
  cv.addEventListener("focusout", (event) => {
    const node = target(event);
    if (!node) return;
    const { key, original, before } = node.dataset;
    const shown = shownText(key, original);
    if (readText(node) !== shown) {
      node.replaceChildren();
      textWithBreaks(node, shown);
    }
    node.dataset.before = shown;
    // Un champ facultatif rempli ou vidé change de place dans la page (séparateur, ligne à part) : on la reconstruit,
    // mais pas pendant que l'utilisateur passe d'un texte à l'autre, car la saisie suivante serait perdue.
    if ((before === "") !== (shown === "")) {
      fillCustomField(key, shown);
      layoutChanged = true;
    }
    setTimeout(() => {
      if (!layoutChanged || cv.contains(document.activeElement)) return;
      layoutChanged = false;
      renderCV();
    });
    saveState();
    syncControls(); // les noms du panneau suivent le nouveau texte
    refitPage(); // le texte a pu s'allonger : on attend la fin de la saisie pour que la page ne bouge pas à chaque touche
  });

  cv.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && target(event)) {
      event.preventDefault();
      event.target.blur();
    }
  });

  // Collage en texte brut : pas de mise en forme venue d'ailleurs.
  cv.addEventListener("paste", (event) => {
    if (!target(event)) return;
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " ");
    const selection = window.getSelection();
    if (!selection.rangeCount) return;
    selection.deleteFromDocument();
    selection.getRangeAt(0).insertNode(document.createTextNode(text));
    selection.collapseToEnd();
    event.target.dispatchEvent(new Event("input", { bubbles: true }));
  });

}

// --- Configurations nommées et sauvegarde de secours ---
// Bouton accolé d'un « × » qui supprime l'élément ; le nom accessible du × dit ce qu'il supprime.
function withDelete(button, name, onDelete) {
  const wrap = el("span", "chip-group");
  const del = el("button", "chip-del", "×");
  del.type = "button";
  del.setAttribute("aria-label", UI_TEXT.configDelete[state.lang] + " : " + name);
  del.addEventListener("click", onDelete);
  wrap.append(button, del);
  return wrap;
}

// Rangée « Profils » : profils d'origine (data.js) qui n'ont pas été supprimés, puis profils créés (les configurations enregistrées).
// Un profil est une action (il coche un lot d'éléments), pas un état : pas d'aria-pressed.
function renderProfiles() {
  const box = document.getElementById("profiles");
  box.replaceChildren();
  visiblePresets().forEach((key) => {
    const name = t(ALL_PROFILES[key].label);
    const apply = chip(name, () => {
      applyProfile(key);
      saveState();
      renderCV();
      syncControls();
      renderProfiles();
    });
    markActive(apply, presetProfileId(key));
    box.appendChild(PERMANENT_PROFILES.includes(key) ? apply : withDelete(apply, name, () => confirmDeleteProfile(name, () => deletePreset(key))));
  });
  state.configs.forEach((config, index) => {
    const load = chip(config.name, () => loadConfig(index));
    markActive(load, configProfileId(config.name));
    box.appendChild(withDelete(load, config.name, () => confirmDeleteProfile(config.name, () => deleteConfig(index))));
  });
}

// Le profil actif est le dernier choisi (il donne son nom au PDF) ; aria-current le dit aux lecteurs d'écran.
function markActive(button, profileId) {
  if (state.activeProfile === profileId) button.setAttribute("aria-current", "true");
}

// Message avec un bouton « Annuler » qui disparaît après UNDO_DELAY_MS. Un seul à la fois : un nouveau remplace l'ancien.
let toastTimer = null;
function hideToast() {
  clearTimeout(toastTimer);
  toastTimer = null;
  const toast = document.getElementById("toast");
  if (toast) toast.hidden = true;
}
function showUndoToast(text, onUndo) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  const undo = chip(UI_TEXT.undo[state.lang], () => {
    hideToast();
    onUndo();
  });
  toast.replaceChildren(el("span", "", text), undo);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, UNDO_DELAY_MS);
}

function refreshAll() {
  renderToolbar();
  renderControls();
  renderCV();
}

function saveConfig() {
  const input = document.getElementById("config-name");
  const name = input.value.trim().slice(0, LIMITS.configName);
  if (!name) return;
  const existing = state.configs.findIndex((c) => c.name === name);
  if (existing >= 0) {
    if (!window.confirm(UI_TEXT.configOverwrite[state.lang])) return;
    state.configs[existing].data = snapshot();
  } else {
    if (state.configs.length >= MAX_CONFIGS) {
      notify(UI_TEXT.configFull[state.lang], true);
      return;
    }
    state.configs.push({ name, data: snapshot() });
  }
  state.activeProfile = configProfileId(name); // la sélection affichée est celle qu'on vient d'enregistrer
  saveState();
  saveConfigs();
  input.value = "";
  renderProfiles();
}

// Remet les éléments ajoutés cochés dans la configuration (et les expériences parentes de leurs puces) qui manquent,
// par exemple si le profil vient d'un autre appareil. Un élément supprimé volontairement ne revient pas.
function restoreCustom(data) {
  const items = data.customItems || [];
  const wanted = new Set(data.checked);
  items.forEach((c) => { if (c.kind === "bullet" && wanted.has(c.id)) wanted.add(c.parent); });
  const have = new Set(state.custom.map((c) => c.id));
  const missing = items.filter((c) => wanted.has(c.id) && !have.has(c.id) && !state.deleted.has(c.id));
  if (missing.length === 0) return;
  state.custom = validCustom([...state.custom, ...missing], dataContext());
  applyCustom();
}

// Partie « données » du chargement d'une configuration (sans toucher à l'écran) ; renvoie null si elle est invalide,
// sinon le nombre d'éléments cochés qui n'existent plus.
function applyConfig(index) {
  const config = state.configs[index];
  if (!config) return null;
  restoreCustom(config.data);
  const known = new Set(knownIds());
  const unknown = config.data.checked.filter((id) => !known.has(id)).length;
  return applySaved(config.data) ? unknown : null;
}

function loadConfig(index) {
  const unknown = applyConfig(index);
  if (unknown === null) return;
  state.activeProfile = configProfileId(state.configs[index].name);
  saveState();
  refreshAll();
  if (unknown > 0) notify(UI_TEXT.configMissing[state.lang].replace("{n}", String(unknown)), true);
}

// Oublie un profil supprimé ; renvoie de quoi annuler.
function forgetProfile(id) {
  const wasActive = state.activeProfile === id;
  if (wasActive) state.activeProfile = "";
  return () => {
    if (wasActive && state.activeProfile === "") state.activeProfile = id; // sauf si un autre profil a été choisi entre-temps
  };
}

// Partie commune aux deux sortes de profils : confirmation, enregistrement, affichage et annulation.
// `remove` supprime le profil et renvoie la fonction qui le rétablit.
function confirmDeleteProfile(name, remove) {
  if (!window.confirm(UI_TEXT.configDeleteConfirm[state.lang].replace("{name}", () => name))) return;
  const refresh = () => {
    saveConfigs();
    saveState();
    renderProfiles();
  };
  const undo = remove();
  refresh();
  showUndoToast(UI_TEXT.profileDeleted[state.lang].replace("{name}", () => name), () => {
    undo();
    refresh();
  });
}

// Profil créé : il quitte la liste.
function deleteConfig(index) {
  const [removed] = state.configs.splice(index, 1);
  const restore = forgetProfile(configProfileId(removed.name));
  return () => {
    if (state.configs.some((c) => c.name === removed.name)) return;
    state.configs.splice(Math.min(index, state.configs.length), 0, removed);
    restore();
  };
}

// Profil d'origine : data.js n'est pas réécrit, on retient seulement qu'il est supprimé.
function deletePreset(key) {
  state.deleted.add(deletedProfileId(key));
  const restore = forgetProfile(presetProfileId(key));
  return () => {
    state.deleted.delete(deletedProfileId(key));
    restore();
  };
}

function setupConfigs() {
  document.getElementById("config-save").addEventListener("click", saveConfig);
  document.getElementById("config-name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") saveConfig();
  });
}

// --- Panneau de contrôle ---
// Les contrôles sont construits par renderControls (quand la structure change : langue, ajout, suppression,
// chargement d'une configuration). Quand seul l'état change (case cochée, profil, photo...), syncControls
// met simplement à jour les cases, les boutons grisés et les états « pressé » : rien n'est reconstruit,
// donc les blocs ouverts et les textes en cours de saisie restent en place.
const syncers = [];
const onSync = (fn) => { fn(); syncers.push(fn); };
const syncControls = () => syncers.forEach((sync) => sync());

// Bouton arrondi. `opts.pressed` / `opts.disabled` : fonctions relues à chaque syncControls ; `opts.label` : nom accessible.
function chip(text, onClick, opts = {}) {
  const btn = el("button", "chip", text);
  btn.type = "button";
  if (opts.label) btn.setAttribute("aria-label", opts.label);
  btn.addEventListener("click", onClick);
  if (opts.pressed || opts.disabled) {
    onSync(() => {
      if (opts.pressed) btn.setAttribute("aria-pressed", String(opts.pressed()));
      if (opts.disabled) btn.disabled = opts.disabled();
    });
  }
  return btn;
}

// Case à cocher : `get` lit l'état, `set` l'écrit. `opts` : className, flag (mention « à confirmer »), enabled (fonction).
// Nom d'un élément dans le panneau : une chaîne, ou une fonction quand il suit un texte modifiable du CV.
const readName = (name) => (typeof name === "function" ? name() : name);
const editedName = (key, obj) => () => shownText(key, t(obj));

function checkbox(label, get, set, opts = {}) {
  const wrapper = el("label", opts.className ? "check " + opts.className : "check");
  if (opts.id) wrapper.dataset.control = opts.id; // pour retrouver la case depuis le CV (showControl)
  const input = document.createElement("input");
  input.type = "checkbox";
  input.addEventListener("change", () => set(input.checked));
  const text = el("span");
  wrapper.append(input, text);
  if (opts.flag) wrapper.appendChild(el("em", "badge", UI_TEXT.flagged[state.lang] + " : " + t(opts.flag)));
  onSync(() => {
    text.textContent = readName(label);
    input.checked = get();
    input.disabled = opts.enabled ? !opts.enabled() : false;
  });
  return wrapper;
}

// Case liée à un élément du CV (son id est dans state.checked).
function itemCheckbox(id, label, opts) {
  return checkbox(label, () => isOn(id), (on) => {
    if (on) state.checked.add(id);
    else state.checked.delete(id);
    saveState();
    renderCV();
    syncControls();
  }, { ...opts, id });
}

// Case liée à un booléen de l'état (target[key]).
function stateCheckbox(label, target, key, opts) {
  return checkbox(label, () => target[key], (on) => {
    target[key] = on;
    saveState();
    renderCV();
    syncControls();
  }, opts);
}

function textInput({ value, max, label, placeholder, onInput }) {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "text-input";
  input.maxLength = max;
  input.value = value;
  if (placeholder) input.placeholder = placeholder;
  input.setAttribute("aria-label", label);
  input.addEventListener("input", () => onInput(input.value));
  return input;
}

// Champ avec son nom écrit au-dessus.
function labelled(name, input) {
  const label = el("label", "field");
  label.append(el("span", "", name), input);
  return label;
}

function group(title) {
  const section = el("section", "group");
  section.appendChild(el("h3", "", title));
  return section;
}

// --- Ajout et suppression d'éléments par l'utilisateur ---
// Morceau de nom de fichier : sans accents ni caractères spéciaux, mots séparés par « _ ».
function fileSlug(text) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^A-Za-z0-9]+/).filter(Boolean).join("_");
}
const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();

// Nom du profil actif (prédéfini ou créé), ou « Perso » si aucun n'est actif.
function activeProfileName() {
  const id = state.activeProfile;
  if (id.startsWith("p:") && Object.hasOwn(ALL_PROFILES, id.slice(2))) return t(ALL_PROFILES[id.slice(2)].label);
  if (id.startsWith("c:")) return id.slice(2);
  return PDF_NO_PROFILE;
}

// Les navigateurs proposent le titre de la page comme nom du PDF : on le règle juste avant l'impression.
function pdfFileName() {
  const person = fileSlug(state.identity.name || CV.name).split("_").map(capitalize).join("_");
  return ["CV", person, fileSlug(activeProfileName()) || PDF_NO_PROFILE, state.lang.toUpperCase()].join("_");
}

function pageTitle() {
  const lang = state.lang;
  return SEPARATORS.pageTitle[lang] + (state.identity.name || CV.name) + SEPARATORS.pageTitleLang[lang] + lang.toUpperCase();
}

function newCustomId() {
  let id;
  do { id = "c" + Math.random().toString(36).slice(2, 10); } while (state.custom.some((c) => c.id === id));
  return id;
}

// Formulaire qui vient d'être validé : on ne lui rend pas ses anciennes valeurs après la reconstruction.
let submittedForm = null;

// Ajoute un élément (coché d'office). La validation est celle du chargement : un ajout invalide est refusé.
function addCustom(entry) {
  const id = newCustomId();
  const next = validCustom([...state.custom, { id, ...entry }], dataContext());
  if (next.length !== state.custom.length + 1) return false;
  state.custom = next;
  applyCustom();
  state.checked.add(id);
  // Une présentation qu'on vient d'écrire doit se voir : on la choisit et on coche sa section.
  if (entry.kind === "summary") {
    state.summaryChoice = id;
    state.checked.add(CV.summary.id);
  }
  // Même chose pour une langue : sans sa section cochée, elle resterait invisible.
  if (entry.kind === "lang") state.checked.add(CV.languages.id);
  if (entry.kind === "lang" && entry.level) state.levels[id] = DEFAULT_LEVEL;
  saveState();
  renderControls();
  renderCV();
  return true;
}

// Retire les textes modifiés d'un élément ; renvoie de quoi les remettre.
function takeEdits(id) {
  const taken = [];
  const mine = (key) => key === id || key.startsWith(id + ":");
  ["fr", "en"].forEach((lang) => {
    Object.keys(state.edits[lang]).filter(mine).forEach((key) => {
      taken.push({ lang, key, text: state.edits[lang][key] });
      delete state.edits[lang][key];
    });
  });
  return taken;
}

function putEdits(taken) {
  taken.forEach(({ lang, key, text }) => { state.edits[lang][key] = text; });
}

// Supprime un élément, d'origine ou ajouté, avec les puces ajoutées dessous. Renvoie une fonction qui annule.
// Les données d'origine sont dans data.js, que le site ne peut pas réécrire : on retient l'id dans state.deleted.
// L'id d'un élément ajouté y va aussi, pour qu'un ancien profil ne le fasse pas revenir (restoreCustom).
function removeItem(id) {
  const entries = state.custom.filter((c) => c.id === id || c.parent === id);
  const removed = [...new Set([id, ...entries.map((c) => c.id)])];
  const wasChecked = removed.filter(isOn);
  const lines = [...state.hidden].filter((lineId) => removed.some((gone) => lineId.startsWith(gone + "-")));
  const levels = Object.fromEntries(removed.filter((gone) => gone in state.levels).map((gone) => [gone, state.levels[gone]]));
  // Le texte d'une présentation est enregistré sous sa clé (`key`), pas sous son id.
  const variant = CV.summary.variants.find((v) => v.id === id);
  const edits = [...removed, ...(variant ? [variant.key] : [])].flatMap(takeEdits);
  const summaryChoice = state.summaryChoice;

  state.custom = state.custom.filter((c) => !removed.includes(c.id));
  removed.forEach((gone) => {
    state.deleted.add(gone);
    state.checked.delete(gone);
    delete state.levels[gone];
  });
  lines.forEach((lineId) => state.hidden.delete(lineId));
  applyCustom();
  if (!CV.summary.variants.some((v) => v.id === state.summaryChoice)) state.summaryChoice = CV.summary.variants[0].id;

  return () => {
    removed.forEach((gone) => state.deleted.delete(gone));
    state.custom = [...state.custom, ...entries];
    applyCustom();
    wasChecked.forEach((gone) => state.checked.add(gone));
    lines.forEach((lineId) => state.hidden.add(lineId));
    Object.assign(state.levels, levels);
    putEdits(edits);
    if (removed.includes(summaryChoice)) state.summaryChoice = summaryChoice;
  };
}

function confirmRemove(id, name) {
  if (!window.confirm(UI_TEXT.removeConfirm[state.lang].replace("{name}", () => shortLabel(name, 60)))) return;
  const undo = removeItem(id);
  const refresh = () => {
    saveState();
    renderControls();
    renderCV();
  };
  refresh();
  showUndoToast(UI_TEXT.removed[state.lang].replace("{name}", () => shortLabel(name, 30)), () => {
    undo();
    refresh();
  });
}

// Bouton « × » de chaque élément. Le nom de l'élément est dans le nom accessible : sinon tous les boutons s'appellent « Supprimer ».
function removeButton(id, name) {
  const button = el("button", "remove", "×");
  button.type = "button";
  onSync(() => button.setAttribute("aria-label", UI_TEXT.remove[state.lang] + " : " + readName(name)));
  button.addEventListener("click", (event) => {
    event.preventDefault(); // le bouton est dans le <label> : sans cela, le clic changerait aussi la case
    confirmRemove(id, readName(name));
  });
  return button;
}

// Boutons « ↑ » et « ↓ » d'un élément, à côté de son « × ». `items` : son groupe, dans l'ordre affiché.
function moveButtons(group, items, id, name) {
  const wrap = el("span", "moves");
  if (items.length < 2) return wrap;
  const position = items.findIndex((item) => item.id === id);
  [[-1, "↑", "moveUp"], [1, "↓", "moveDown"]].forEach(([step, sign, label]) => {
    const button = el("button", "move", sign);
    button.type = "button";
    button.dataset.move = id + ":" + step;
    // aria-disabled plutôt que disabled : un clic sur un bouton inactif ne doit pas cocher la case du <label>.
    const inactive = !items[position + step];
    if (inactive) button.setAttribute("aria-disabled", "true");
    onSync(() => button.setAttribute("aria-label", UI_TEXT[label][state.lang] + " : " + readName(name)));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      if (inactive || !moveItem(group, items, id, step)) return;
      saveState();
      renderControls();
      renderCV();
      const moved = [...document.querySelectorAll("[data-move]")].find((b) => b.dataset.move === id + ":" + step);
      if (moved) moved.focus(); // pour appuyer plusieurs fois de suite au clavier
    });
    wrap.appendChild(button);
  });
  return wrap;
}

// Formulaire repliable. `key` identifie le formulaire quand le panneau est reconstruit.
// `fields` : { name, label, type, required?, textarea?, checkbox? } ; `onAdd` reçoit { name: valeur } et renvoie false si l'ajout est refusé.
function addForm(key, summaryLabel, fields, onAdd, hint) {
  const box = el("details", "add");
  box.dataset.form = key;
  box.appendChild(el("summary", "chip", summaryLabel));
  const form = document.createElement("form");
  const inputs = {};
  fields.forEach((field) => {
    const label = el("label", field.checkbox ? "check" : "field");
    const input = document.createElement(field.textarea ? "textarea" : "input");
    if (field.checkbox) input.type = "checkbox";
    else {
      input.className = "text-input";
      if (field.textarea) input.rows = 3;
      else input.type = "text";
      input.maxLength = FIELD_TYPES[field.type].max;
      input.required = Boolean(field.required);
    }
    label.append(...(field.checkbox ? [input, el("span", "", field.label[state.lang])] : [el("span", "", field.label[state.lang]), input]));
    form.appendChild(label);
    inputs[field.name] = input;
  });
  if (hint) form.appendChild(el("p", "hint", hint));
  const error = el("p", "error");
  error.setAttribute("role", "alert");
  const submit = el("button", "chip", UI_TEXT.addSubmit[state.lang]);
  submit.type = "submit";
  form.append(error, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = {};
    fields.forEach((field) => { values[field.name] = field.checkbox ? inputs[field.name].checked : inputs[field.name].value; });
    submittedForm = key;
    const ok = onAdd(values);
    submittedForm = null;
    error.textContent = ok ? "" : UI_TEXT.addError[state.lang];
  });
  box.appendChild(form);
  return box;
}

// Avant de reconstruire le panneau : état ouvert/fermé et valeurs saisies de chaque formulaire d'ajout.
function captureForms(panel) {
  const saved = new Map();
  panel.querySelectorAll("details.add[data-form]").forEach((box) => {
    const fields = [...box.querySelectorAll("input, textarea")];
    saved.set(box.dataset.form, { open: box.open, values: fields.map((f) => (f.type === "checkbox" ? f.checked : f.value)) });
  });
  return saved;
}

function restoreForms(panel, saved, skipKey) {
  panel.querySelectorAll("details.add[data-form]").forEach((box) => {
    const previous = saved.get(box.dataset.form);
    if (!previous || box.dataset.form === skipKey) return;
    box.open = previous.open;
    [...box.querySelectorAll("input, textarea")].forEach((f, i) => {
      if (f.type === "checkbox") f.checked = previous.values[i];
      else f.value = previous.values[i];
    });
  });
}

const FIELD = (name, required, type = "line", textarea = false) => ({ name, label: UI_TEXT.fields[name], required, type, textarea });

// Curseur de niveau : ne reconstruit que le CV, pour ne pas perdre le focus pendant le glissement.
function levelSlider(item, enabled) {
  const wrapper = el("div", "level");
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = String(LANGUAGE_SCALE.length - 1);
  slider.step = "1";
  slider.setAttribute("aria-label", t(item.text));
  const value = el("span", "level-value");
  const show = () => {
    const level = state.levels[item.id];
    slider.value = String(LANGUAGE_SCALE.indexOf(level));
    slider.setAttribute("aria-valuetext", level); // « B2 » plutôt que « 3 »
    value.textContent = level;
  };
  slider.addEventListener("input", () => {
    state.levels[item.id] = LANGUAGE_SCALE[Number(slider.value)];
    show();
    saveStateSoon();
    renderCV();
  });
  wrapper.append(el("span", "level-end", LANGUAGE_SCALE[0]), slider, el("span", "level-end", LANGUAGE_SCALE[LANGUAGE_SCALE.length - 1]), value);
  onSync(() => {
    slider.disabled = !enabled();
    show();
  });
  return wrapper;
}

// Erreur de photo avec un code, pour afficher un message précis à l'utilisateur.
function photoError(code) {
  const err = new Error("photo : " + code);
  err.code = code;
  return err;
}

function photoErrorText(err) {
  if (err.code === "type") return UI_TEXT.photoType[state.lang];
  if (err.code === "size") return UI_TEXT.photoSize[state.lang].replace("{mb}", String(MAX_PHOTO_FILE_BYTES / (1024 * 1024)));
  if (err.status || err.name === "TypeError" || err.name === "TimeoutError") return UI_TEXT.photoServer[state.lang];
  return UI_TEXT.photoError[state.lang];
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

// Zone de l'image d'origine à garder, en pixels de l'image : { x, y, w, h }.
// À zoom 1, c'est le plus grand rectangle au format `ratio` qui tient dans l'image ; zoomer le réduit.
// (centerX, centerY) est le centre souhaité : il est ramené dans l'image si la zone en sortait.
function cropRect(imgW, imgH, ratio, zoom, centerX, centerY) {
  const z = clamp(zoom, 1, PHOTO_MAX_ZOOM);
  const fullW = imgW / imgH > ratio ? imgH * ratio : imgW;
  const w = fullW / z;
  const h = w / ratio;
  const x = clamp(centerX - w / 2, 0, imgW - w);
  const y = clamp(centerY - h / 2, 0, imgH - h);
  return { x, y, w, h };
}

// Format proposé le plus proche de celui de l'image. On compare les logarithmes : 2:1 et 1:2 sont aussi loin du carré.
function nearestFormat(ratio) {
  const distance = (format) => Math.abs(Math.log(format.ratio / ratio));
  return PHOTO_FORMATS.filter((f) => !f.round).reduce((best, f) => (distance(f) < distance(best) ? f : best));
}

// Largeur et hauteur de la photo dans le CV, en mm, pour un format donné (largeur / hauteur), à surface constante :
// w × h = surface et w / h = ratio, donc w = √(surface × ratio) et h = √(surface / ratio).
function photoSize(ratio) {
  const r = clamp(ratio, PHOTO_RATIO_MIN, PHOTO_RATIO_MAX);
  return { w: Math.sqrt(PHOTO_AREA_MM2 * r), h: Math.sqrt(PHOTO_AREA_MM2 / r) };
}

// Recadrage par l'utilisateur, puis ré-encodage.
// Renvoie la data URL JPEG, ou null si l'utilisateur a annulé le recadrage.
async function cropPhoto(img) {
  const crop = await openCropper(img);
  return crop ? exportCrop(img, crop.rect, crop.round) : null;
}

function decodeImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(photoError("unreadable"));
    img.src = src;
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    // Contrôles avant tout décodage : on ne charge pas un fichier inutilement lourd ou d'un type non prévu.
    if (!PHOTO_TYPES.includes(file.type)) return reject(photoError("type"));
    if (file.size > MAX_PHOTO_FILE_BYTES) return reject(photoError("size"));
    // URL data: plutôt que blob: (URL.createObjectURL) : un serveur peut interdire les images blob: dans sa propre
    // CSP (c'est le cas de nginx sur « plante » : img-src 'self' data:), alors que data: y est toujours permis,
    // puisque c'est déjà la forme de la photo enregistrée.
    const reader = new FileReader();
    reader.onerror = () => reject(photoError("unreadable"));
    reader.onload = () => resolve(decodeImage(reader.result));
    reader.readAsDataURL(file);
  });
}

// Découpe la zone choisie, la réduit et la renvoie en data URL JPEG. Le passage par un canvas ré-encode
// l'image : ce qu'on stocke est toujours un JPEG que l'on a produit nous-mêmes. Le JPEG n'a pas de transparence :
// sans fond peint d'abord, une photo détourée (PNG) ressortirait sur du noir.
function exportCrop(img, rect, round) {
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(rect.w, rect.h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(rect.w * scale);
  canvas.height = Math.round(rect.h * scale);
  const context = canvas.getContext("2d");
  context.fillStyle = PHOTO_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (round) {
    context.beginPath();
    context.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2, 0, 2 * Math.PI);
    context.clip();
  }
  context.imageSmoothingQuality = "high"; // grande photo très réduite : évite les contours en escalier
  context.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
  const result = validPhoto(canvas.toDataURL("image/jpeg", PHOTO_QUALITY));
  if (!result) throw photoError("size");
  return result;
}

// Fenêtre modale de recadrage : format, zoom, déplacement à la souris / au doigt / aux flèches.
// Renvoie (promesse) { rect, round } (zone choisie, photo ronde ou non), ou null si l'utilisateur annule (bouton ou Échap).
function openCropper(img) {
  return new Promise((resolve) => {
    const lang = state.lang;
    const imgW = img.naturalWidth;
    const imgH = img.naturalHeight;
    let format = nearestFormat(imgW / imgH);
    let zoom = 1;
    let centerX = 0;
    let centerY = 0;
    let moved = false; // tant que l'utilisateur n'a rien déplacé, chaque format repart du cadrage conseillé
    let result = null;

    const dialog = el("dialog", "crop-dialog");
    dialog.setAttribute("aria-labelledby", "crop-title");
    const title = el("h2", "", UI_TEXT.cropTitle[lang]);
    title.id = "crop-title";

    const canvas = el("canvas", "crop-canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", UI_TEXT.cropFrame[lang]);
    const current = () => cropRect(imgW, imgH, format.ratio, zoom, centerX, centerY);

    // Cadrage conseillé : centré en largeur, et plutôt vers le haut en hauteur pour ne pas couper la tête.
    function resetCenter() {
      const { h } = cropRect(imgW, imgH, format.ratio, 1, 0, 0);
      centerX = imgW / 2;
      centerY = h / 2 + (imgH - h) * PHOTO_HEAD_BIAS;
    }

    function draw() {
      const rect = current();
      // On garde le centre réellement utilisé : sinon, en tirant au-delà du bord, l'écart s'accumulerait
      // et il faudrait revenir d'autant avant que l'image ne bouge à nouveau.
      centerX = rect.x + rect.w / 2;
      centerY = rect.y + rect.h / 2;
      const cssW = Math.round(CROP_PREVIEW_HEIGHT * format.ratio);
      const dpr = window.devicePixelRatio || 1; // aperçu net sur les écrans haute densité
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(CROP_PREVIEW_HEIGHT * dpr);
      canvas.style.width = cssW + "px"; // la hauteur suit (height: auto) : pas de déformation si l'écran est étroit
      canvas.classList.toggle("round", Boolean(format.round));
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
    }

    // Déplacer l'aperçu d'un pixel écran revient à déplacer la zone de (largeur de la zone / largeur affichée)
    // pixels de l'image, dans le sens inverse : on tire l'image, pas le cadre.
    function moveBy(dx, dy) {
      moved = true;
      const scale = current().w / canvas.clientWidth;
      centerX -= dx * scale;
      centerY -= dy * scale;
      draw();
    }

    let lastPointer = null;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      lastPointer = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!lastPointer) return;
      moveBy(e.clientX - lastPointer.x, e.clientY - lastPointer.y);
      lastPointer = { x: e.clientX, y: e.clientY };
    });
    const stopDrag = () => { lastPointer = null; };
    canvas.addEventListener("pointerup", stopDrag);
    canvas.addEventListener("pointercancel", stopDrag);

    const KEY_MOVES = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    canvas.addEventListener("keydown", (e) => {
      const move = KEY_MOVES[e.key];
      if (!move) return;
      e.preventDefault();
      const step = canvas.clientWidth * CROP_KEY_STEP;
      moveBy(move[0] * step, move[1] * step);
    });

    const formats = el("div", "options");
    const formatButtons = PHOTO_FORMATS.map((f) => {
      const btn = el("button", "chip", UI_TEXT[f.label][lang]);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(f === format));
      btn.addEventListener("click", () => {
        format = f;
        if (!moved) resetCenter();
        formatButtons.forEach((b, i) => b.setAttribute("aria-pressed", String(PHOTO_FORMATS[i] === format)));
        draw();
      });
      formats.appendChild(btn);
      return btn;
    });

    const zoomLabel = el("label", "level crop-zoom");
    const zoomInput = el("input");
    zoomInput.type = "range";
    zoomInput.min = "1";
    zoomInput.max = String(PHOTO_MAX_ZOOM);
    zoomInput.step = "0.01";
    zoomInput.value = "1";
    zoomInput.addEventListener("input", () => {
      zoom = Number(zoomInput.value);
      draw();
    });
    zoomLabel.append(el("span", "", UI_TEXT.cropZoom[lang]), zoomInput);

    const buttons = el("div", "crop-buttons");
    const cancel = el("button", "chip", UI_TEXT.cropCancel[lang]);
    cancel.type = "button";
    cancel.addEventListener("click", () => dialog.close());
    const confirm = el("button", "primary", UI_TEXT.cropConfirm[lang]);
    confirm.type = "button";
    confirm.addEventListener("click", () => {
      result = { rect: current(), round: Boolean(format.round) };
      dialog.close();
    });
    buttons.append(cancel, confirm);

    // « close » est déclenché dans tous les cas (Valider, Annuler, Échap) : un seul endroit pour conclure.
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(result);
    });

    const stage = el("div", "crop-stage");
    stage.appendChild(canvas);
    dialog.append(title, el("p", "hint", UI_TEXT.cropHint[lang]), formats, stage, zoomLabel, buttons);
    document.body.appendChild(dialog);
    dialog.showModal();
    resetCenter();
    draw();
    canvas.focus();
  });
}

function layoutControls() {
  const box = group(UI_TEXT.layout[state.lang]);
  box.appendChild(stateCheckbox(UI_TEXT.onePage[state.lang], state, "onePage"));
  box.appendChild(stateCheckbox(UI_TEXT.subtitle[state.lang], state, "showSubtitle", { id: "subtitle" }));
  box.appendChild(itemCheckbox(EDU_TIMELINE_ID, UI_TEXT.eduTimeline[state.lang]));

  const color = el("label", "check");
  const picker = document.createElement("input");
  picker.type = "color";
  picker.addEventListener("input", () => {
    state.titleColor = picker.value;
    saveStateSoon();
    renderCV();
  });
  const reset = chip(UI_TEXT.resetColor[state.lang], () => {
    state.titleColor = DEFAULT_TITLE_COLOR;
    saveState();
    renderCV();
    syncControls();
  });
  color.append(picker, el("span", "", UI_TEXT.titleColor[state.lang]), reset);
  onSync(() => { picker.value = state.titleColor; });
  box.appendChild(color);
  return box;
}

function photoControls() {
  const box = group(UI_TEXT.photo[state.lang]);
  box.appendChild(stateCheckbox(UI_TEXT.showPhoto[state.lang], state, "showPhoto"));

  const message = el("p", "error");
  message.setAttribute("role", "alert");
  const file = document.createElement("input");
  file.type = "file";
  file.accept = PHOTO_TYPES.join(",");
  file.hidden = true;
  // Recadre l'image fournie par `load` (promesse), puis l'enregistre comme nouvelle photo.
  let adding = false; // un double clic pendant le chargement ouvrirait deux fenêtres
  const addPhoto = async (load) => {
    if (adding) return;
    adding = true;
    message.textContent = "";
    try {
      const photo = await cropPhoto(await load());
      if (!photo) return;
      if (sync.mode === "off") state.photo = photo;
      else await uploadPhoto(photo);
      savePhoto();
      saveState();
      renderControls(); // une photo du serveur s'ajoute à la liste
      renderCV();
    } catch (err) {
      console.warn("Import ou recadrage de photo impossible :", err);
      message.textContent = photoErrorText(err);
    } finally {
      adding = false;
    }
  };
  file.addEventListener("change", async () => {
    if (file.files[0]) await addPhoto(() => loadImage(file.files[0]));
    file.value = "";
  });
  const noPhoto = () => !state.showPhoto;
  const actions = el("div", "photo-actions");
  actions.append(
    chip(UI_TEXT.importPhoto[state.lang], () => file.click(), { disabled: noPhoto }),
    chip(UI_TEXT.recropPhoto[state.lang], () => addPhoto(() => decodeImage(currentPhotoSrc())), { disabled: () => noPhoto() || !currentPhotoSrc() }),
    file,
  );

  // Photo importée : toujours celle affichée quand elle existe (choisir une photo fournie l'efface).
  // Ce n'est pas une action, d'où un simple libellé ; le × l'efface définitivement de ce navigateur.
  const choices = el("div", "photo-actions");
  const importedName = UI_TEXT.importedPhoto[state.lang];
  const imported = withDelete(el("span", "chip current", importedName), importedName, () => {
    if (!window.confirm(UI_TEXT.importedPhotoDeleteConfirm[state.lang])) return;
    state.photo = null;
    savePhoto();
    saveState();
    renderCV();
    syncControls();
  });
  onSync(() => { imported.hidden = !state.photo; });
  choices.appendChild(imported);

  // Photos fournies : en choisir une remplace la photo importée dans ce navigateur.
  visiblePhotos().forEach((photo) => {
    const name = t(photo.label);
    const select = chip(name, () => {
      state.photoChoice = photo.id;
      state.photo = null;
      savePhoto();
      saveState();
      renderCV();
      syncControls();
    }, { disabled: noPhoto, pressed: () => !state.photo && state.photoChoice === photo.id });
    choices.appendChild(withDelete(select, name, async () => {
      if (!window.confirm(UI_TEXT.removeConfirm[state.lang].replace("{name}", () => name))) return;
      try {
        await deletePhoto(photo);
      } catch (err) {
        console.warn("Suppression de la photo impossible :", err);
        message.textContent = UI_TEXT.photoServer[state.lang];
        return;
      }
      saveState();
      renderControls();
      renderCV();
    }));
  });
  box.append(el("p", "label", UI_TEXT.photoChoices[state.lang]), choices, actions, message);
  return box;
}

// Erreur de téléphone, sous le champ : visible même sans les indications. Affichée quand on quitte le champ
// (pas pendant la frappe), retirée dès que le numéro est bon.
const PHONE_ERRORS = ["invalid", "zeroAfterPrefix"];
function phoneWarning(input) {
  const message = el("p", "error");
  message.setAttribute("role", "status");
  const problem = () => (state.contact.phone ? checkPhone(state.identity.phone || CV.contact.phone, state.lang) : null);
  const show = () => {
    const code = problem();
    message.textContent = PHONE_ERRORS.includes(code) ? UI_TEXT.qPhone[code][state.lang] : "";
  };
  input.addEventListener("change", show);
  input.addEventListener("input", () => { if (!PHONE_ERRORS.includes(problem())) message.textContent = ""; });
  onSync(show);
  return message;
}

function contactControls() {
  const box = group(UI_TEXT.contactLabel[state.lang]);
  CONTACT_FIELDS.forEach((field) => {
    box.appendChild(stateCheckbox(UI_TEXT.contactFields[field][state.lang], state.contact, field));
  });

  IDENTITY_FIELDS.forEach((field) => {
    const input = textInput({
      value: state.identity[field],
      max: LIMITS.identity,
      label: UI_TEXT.contactFields[field][state.lang],
      placeholder: field === "name" ? CV.name : field === "address" ? t(CV.contact.address) : CV.contact[field],
      onInput: (value) => {
        state.identity[field] = cleanLine(value, LIMITS.identity);
        document.title = pageTitle();
        saveStateSoon();
        renderCV();
      },
    });
    box.appendChild(labelled(UI_TEXT.contactFields[field][state.lang], input));
    if (field === "phone") box.appendChild(phoneWarning(input));
  });
  box.appendChild(labelled(UI_TEXT.contactFields.github[state.lang], textInput({
    value: state.github,
    max: LIMITS.github,
    label: UI_TEXT.contactFields.github[state.lang],
    placeholder: UI_TEXT.githubPlaceholder[state.lang],
    onInput: (value) => {
      state.github = validGithub(value);
      saveStateSoon();
      renderCV();
    },
  })));

  const anyShown = () => CONTACT_FIELDS.some((field) => state.contact[field]);
  const toggle = chip("", () => {
    const show = !anyShown();
    CONTACT_FIELDS.forEach((field) => { state.contact[field] = show; });
    saveState();
    renderCV();
    syncControls();
  });
  onSync(() => { toggle.textContent = (anyShown() ? UI_TEXT.hideContact : UI_TEXT.showContact)[state.lang]; });
  box.appendChild(el("div", "options")).appendChild(toggle);
  return box;
}

function summaryControls() {
  const summary = group(UI_TEXT.sections.summary[state.lang]);
  summary.appendChild(itemCheckbox(CV.summary.id, UI_TEXT.sections.summary[state.lang]));
  const variants = el("div", "options");
  CV.summary.variants.forEach((variant) => {
    const choose = chip(t(variant.label), () => {
      state.summaryChoice = variant.id;
      saveState();
      renderCV();
      syncControls();
    }, { disabled: () => !isOn(CV.summary.id), pressed: () => state.summaryChoice === variant.id });
    // Il doit toujours rester un texte de présentation : le dernier n'a pas de ×.
    const removable = CV.summary.variants.length > 1;
    variants.appendChild(removable ? withDelete(choose, t(variant.label), () => confirmRemove(variant.id, t(variant.label))) : choose);
  });
  summary.append(el("p", "label", UI_TEXT.summaryText[state.lang]), variants);
  const fields = [{ ...FIELD("variantLabel", true), name: "label" }, { ...FIELD("summaryText", true, "long", true), name: "text" }];
  const hint = UI_TEXT.addHint[state.lang] + " " + UI_TEXT.singleLineHint[state.lang];
  summary.appendChild(addForm("summary", UI_TEXT.add[state.lang], fields, (v) => addCustom({ kind: "summary", label: v.label, text: v.text }), hint));
  return summary;
}

// Puces d'une expérience ou d'un élément de liste : une case et une croix par puce, puis le formulaire « + Puce ».
function bulletControls(panel, parentId, bullets) {
  bullets.forEach((b) => {
    const name = editedName(b.id, b.text);
    const box = itemCheckbox(b.id, name, { className: "child", enabled: () => isOn(parentId) });
    box.append(moveButtons(parentId, bullets, b.id, name), removeButton(b.id, name));
    panel.appendChild(box);
  });
  panel.appendChild(addForm("bullet-" + parentId, UI_TEXT.addBullet[state.lang], [{ ...FIELD("bulletText", true, "long"), name: "text" }], (v) => addCustom({ kind: "bullet", parent: parentId, text: v.text }), UI_TEXT.singleLineHint[state.lang]));
}

function experienceControls() {
  const exp = group(UI_TEXT.sections.experience[state.lang]);
  CV.experience.forEach((job) => {
    const name = editedName(job.id + ":title", job.title);
    const jobBox = itemCheckbox(job.id, name, { className: "parent", flag: job.flag });
    jobBox.append(moveButtons("experience", CV.experience, job.id, name), removeButton(job.id, name));
    exp.appendChild(jobBox);
    bulletControls(exp, job.id, job.bullets);
  });
  exp.appendChild(addForm("exp", UI_TEXT.add[state.lang], [FIELD("title", true), FIELD("org"), FIELD("dates")], (v) => addCustom({ kind: "exp", ...v }), UI_TEXT.addHint[state.lang]));
  return exp;
}

function educationControls() {
  const edu = group(UI_TEXT.sections.education[state.lang]);
  CV.education.forEach((e) => {
    const name = editedName(e.id + ":title", e.title);
    const box = itemCheckbox(e.id, name);
    box.append(moveButtons("education", CV.education, e.id, name), removeButton(e.id, name));
    edu.appendChild(box);
  });
  edu.appendChild(addForm("edu", UI_TEXT.add[state.lang], [FIELD("title", true), FIELD("org"), FIELD("dates"), FIELD("detail", false, "long")], (v) => addCustom({ kind: "edu", ...v }), UI_TEXT.addHint[state.lang]));
  return edu;
}

function listControls(list) {
  const box = group(t(list.title));
  list.items.forEach((item) => {
    const name = editedName(item.id + ":label", item.label);
    const itemBox = itemCheckbox(item.id, name, { flag: item.flag });
    itemBox.append(moveButtons(list.id, list.items, item.id, name), removeButton(item.id, name));
    box.appendChild(itemBox);
    // Une case par ligne (cochée = visible) : on masque une ligne sans toucher aux autres.
    const lines = t(item.text).split("\n");
    itemLineIds(item).forEach((lineId, i) => {
      if (!lines[i]) return;
      box.appendChild(checkbox(() => shownText(item.id + ":text" + i, lines[i]), () => !state.hidden.has(lineId), (on) => {
        if (on) state.hidden.delete(lineId);
        else state.hidden.add(lineId);
        saveState();
        renderCV();
        syncControls();
      }, { id: lineId, className: "child", enabled: () => isOn(item.id) }));
    });
    bulletControls(box, item.id, addedBullets(item));
  });
  const hint = UI_TEXT.addHint[state.lang] + " " + UI_TEXT.multilineHint[state.lang];
  const environment = { ...FIELD("org"), label: UI_TEXT.fields.environment }; // même champ que « Structure », autre sens ici
  box.appendChild(addForm("list-" + list.id, UI_TEXT.add[state.lang], [FIELD("label", true), environment, FIELD("dates"), FIELD("text", false, "multiline", true)], (v) => addCustom({ kind: "item", list: list.id, ...v }), hint));
  return box;
}

function languageControls() {
  const langs = group(UI_TEXT.sections.languages[state.lang]);
  const enabled = () => isOn(CV.languages.id);
  langs.appendChild(itemCheckbox(CV.languages.id, t(CV.labels.languages), { className: "parent" }));
  CV.languages.items.forEach((l) => {
    const name = editedName(l.id, l.text);
    const box = itemCheckbox(l.id, name, { className: "child", enabled });
    box.append(moveButtons("languages", CV.languages.items, l.id, name), removeButton(l.id, name));
    langs.appendChild(box);
    if (l.level) langs.appendChild(levelSlider(l, () => enabled() && isOn(l.id)));
  });
  const fields = [{ ...FIELD("language", true), name: "text" }, { name: "level", label: UI_TEXT.fields.level, checkbox: true }];
  langs.appendChild(addForm("lang", UI_TEXT.add[state.lang], fields, (v) => addCustom({ kind: "lang", ...v }), UI_TEXT.addHint[state.lang]));
  return langs;
}

function renderControls() {
  const panel = document.getElementById("controls");
  const scroller = panel.closest(".sidebar");
  const scrollTop = scroller.scrollTop;
  const forms = captureForms(panel);
  syncers.length = 0;
  panel.replaceChildren();

  panel.appendChild(el("h2", "", UI_TEXT.content[state.lang]));
  // Même ordre que dans le CV (renderCV).
  panel.append(layoutControls(), photoControls(), contactControls(), summaryControls(), educationControls(), experienceControls());
  const listPanel = (list) => panel.appendChild(listControls(list));
  CV.lists.filter((l) => l.id === "projects").forEach(listPanel);
  CV.lists.filter((l) => l.id === "tech").forEach(listPanel);
  panel.appendChild(languageControls());
  CV.lists.filter((l) => l.id !== "tech" && l.id !== "projects").forEach(listPanel);

  restoreForms(panel, forms, submittedForm);
  scroller.scrollTop = scrollTop;
}

function renderToolbar() {
  const lang = state.lang;
  const setText = (id, text) => { document.getElementById(id).textContent = text; };
  setText("label-language", UI_TEXT.language[lang]);
  setText("label-profiles", UI_TEXT.profiles[lang]);
  setText("config-save", UI_TEXT.configSave[lang]);
  setText("profiles-hint", UI_TEXT.profilesHint[lang]);
  setText("label-quality", UI_TEXT.qualityLabel[lang]);
  setText("edit-hint", UI_TEXT.editHint[lang]);
  setText("export-btn", UI_TEXT.export[lang]);
  setText("export-hint", UI_TEXT.hint[lang]);
  const configName = document.getElementById("config-name");
  configName.placeholder = UI_TEXT.configName[lang];
  configName.setAttribute("aria-label", UI_TEXT.configName[lang]);
  configName.maxLength = LIMITS.configName;
  setSaveStatus(!state.saveFailed);
  renderProfiles();
  document.documentElement.lang = lang;
  document.title = pageTitle();

  document.querySelectorAll("[data-lang]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.lang === lang));
  });
}

// --- Rendu du CV ---
function row(titleNode, datesNode, orgNode, missing) {
  const r = el("div", "row");
  const heading = el("h4");
  heading.appendChild(titleNode);
  if (orgNode) heading.appendChild(orgNode);
  heading.append(...missing);
  r.append(heading, datesNode);
  return r;
}

// Champs facultatifs d'un élément. `fieldText` : texte affiché ; `optionalText` : le même, modifiable et effaçable.
const originalText = (item, field) => (item[field] ? t(item[field]) : "");
const fieldText = (item, field) => shownText(item.id + ":" + field, originalText(item, field));
const optionalText = (tag, className, item, field, emptyText = field) => editable(tag, className, item.id + ":" + field, originalText(item, field), field, emptyText);

// Champs facultatifs vides, proposés après l'intitulé au survol ou quand on modifie l'élément (style.css).
function missingFields(item, fields) {
  const missing = fields.filter(([field]) => fieldText(item, field) === "");
  if (missing.length === 0) return [];
  const wrap = el("span", "missing");
  missing.forEach(([field, emptyText]) => wrap.appendChild(optionalText("span", "", item, field, emptyText)));
  return [wrap];
}
const EDUCATION_FIELDS = [["org"], ["dates"], ["detail"]];
const EXPERIENCE_FIELDS = [["org"], ["dates"]];

// Dates modifiables, ou cellule vide si l'élément n'a pas de dates.
function datesNode(item) {
  return fieldText(item, "dates") ? optionalText("span", "dates", item, "dates") : el("span", "dates");
}

// Structure et lieu sur la même ligne que l'intitulé (même modèle pour expériences et études).
function orgInline(item) {
  if (!fieldText(item, "org")) return null;
  const wrap = el("span", "org");
  wrap.append(document.createTextNode(SEPARATORS.org[state.lang]), optionalText("span", "", item, "org"));
  return wrap;
}

// Ligne commune aux expériences et aux études : intitulé, structure, dates.
function entryRow(item, fields) {
  return row(editable("span", "", item.id + ":title", t(item.title), "title"), datesNode(item), orgInline(item), missingFields(item, fields));
}

// Adresse de la photo choisie : celle importée dans ce navigateur, sinon la photo proposée sélectionnée.
function currentPhotoSrc() {
  const provided = visiblePhotos().find((p) => p.id === state.photoChoice);
  return state.photo || (provided ? provided.src : "");
}

// Le format d'une image n'est connu qu'une fois chargée. Le CV étant reconstruit à chaque changement, on retient
// celui de la dernière photo : sinon elle changerait brièvement de taille à chaque case cochée.
let lastPhoto = { src: "", ratio: 0 };
function sizePhoto(photo, ratio) {
  const { w, h } = photoSize(ratio);
  photo.style.setProperty("--photo-w", w.toFixed(1) + "mm");
  photo.style.setProperty("--photo-h", h.toFixed(1) + "mm");
}

function renderHeader(cv) {
  const photoSrc = currentPhotoSrc();
  const showPhoto = state.showPhoto && Boolean(photoSrc);
  const header = el("header", "cv-header");
  const identity = el("div", "identity");
  const name = state.identity.name || CV.name;
  identity.appendChild(el("h1", "", name));
  if (state.showSubtitle) identity.appendChild(editable("p", "subtitle", "subtitle", t(CV.subtitle), "subtitle", "subtitle"));
  const contactParts = [
    state.contact.address && (state.identity.address || t(CV.contact.address)),
    state.contact.phone && (state.identity.phone || CV.contact.phone),
    state.contact.email && (state.identity.email || CV.contact.email),
    state.contact.github && state.github && state.github.replace(/^https?:\/\//, ""),
  ].filter(Boolean);
  if (contactParts.length > 0) identity.appendChild(el("p", "contact", contactParts.join(SEPARATORS.contact[state.lang])));
  // La photo est flottante à droite (style.css) : elle doit venir avant le texte, sinon identité et présentation
  // ne s'écouleraient pas à sa gauche.
  if (showPhoto) {
    const photo = el("img", "photo");
    photo.src = photoSrc;
    photo.alt = name;
    if (lastPhoto.src === photoSrc) sizePhoto(photo, lastPhoto.ratio);
    photo.addEventListener("load", () => {
      lastPhoto = { src: photoSrc, ratio: photo.naturalWidth / photo.naturalHeight };
      sizePhoto(photo, lastPhoto.ratio);
      refitPage(); // la taille de la photo change les retours à la ligne
    });
    header.appendChild(photo);
  }
  header.appendChild(identity);
  if (isOn(CV.summary.id)) {
    const variant = CV.summary.variants.find((v) => v.id === state.summaryChoice);
    header.appendChild(editable("p", "summary", variant.key, t(variant.text), "summary", "summary"));
  }
  cv.appendChild(header);
}

// Groupe le titre d'une section avec son premier élément (.keep, voir style.css) : ils restent sur la même page du PDF.
// Safari ignore « break-after: avoid » sur le titre. Une liste est donc coupée en deux : la première ligne, puis le reste.
function keepTitleWithFirst(section) {
  const [title, first] = section.children;
  const keep = el("div", "keep");
  section.prepend(keep);
  keep.append(title);
  if (first.tagName === "UL") {
    const start = el("ul", first.className);
    start.appendChild(first.firstElementChild);
    keep.appendChild(start);
    if (first.children.length === 0) first.remove();
  } else {
    keep.appendChild(first);
  }
}

function renderExperience(cv) {
  const jobs = CV.experience.filter((j) => isOn(j.id));
  if (jobs.length === 0) return;
  const section = el("section", "cv-section");
  section.appendChild(el("h2", "", t(CV.labels.experience)));
  jobs.forEach((job) => {
    const block = el("div", "entry");
    block.appendChild(entryRow(job, EXPERIENCE_FIELDS));
    const bullets = job.bullets.filter((b) => isOn(b.id));
    if (bullets.length > 0) {
      const ul = el("ul");
      bullets.forEach((b) => {
        const li = el("li");
        li.appendChild(editable("span", "", b.id, t(b.text), "bullet"));
        ul.appendChild(li);
      });
      block.appendChild(ul);
    }
    section.appendChild(block);
  });
  cv.appendChild(section);
}

// Date de début d'un texte comme « 09/2025 - 06/2028 » ou « 2026 - 2027 », en mois. Sans année : après tout le reste.
function startMonth(dates) {
  const match = dates.match(/(?:(\d{1,2})\/)?((?:19|20)\d\d)/);
  return match ? Number(match[2]) * 12 + Number(match[1] || 1) : Number.MAX_SAFE_INTEGER;
}

// Du plus ancien au plus récent, d'après la date affichée (donc modifiée, le cas échéant).
function chronological(items) {
  const start = (item) => startMonth(fieldText(item, "dates"));
  return [...items].sort((a, b) => start(a) - start(b));
}

// Frise horizontale : une colonne par formation, avec les mêmes textes modifiables que la liste.
function timelineNode(items) {
  const timeline = el("div", "timeline");
  timeline.style.setProperty("--columns", String(Math.min(items.length, TIMELINE_MAX_COLUMNS)));
  chronological(items).forEach((e) => {
    const step = el("div", "step");
    step.appendChild(datesNode(e));
    step.appendChild(el("h4")).append(editable("span", "", e.id + ":title", t(e.title), "title"), ...missingFields(e, EDUCATION_FIELDS));
    ["org", "detail"].filter((field) => fieldText(e, field)).forEach((field) => step.appendChild(optionalText("p", field, e, field)));
    timeline.appendChild(step);
  });
  return timeline;
}

function renderEducation(cv) {
  const items = CV.education.filter((e) => isOn(e.id));
  if (items.length === 0) return;
  const section = el("section", "cv-section");
  section.appendChild(el("h2", "", t(CV.labels.education)));
  if (isOn(EDU_TIMELINE_ID)) {
    section.appendChild(timelineNode(items));
    cv.appendChild(section);
    return;
  }
  items.forEach((e) => {
    const block = el("div", "entry");
    block.appendChild(entryRow(e, EDUCATION_FIELDS));
    if (fieldText(e, "detail")) block.appendChild(optionalText("p", "detail", e, "detail"));
    section.appendChild(block);
  });
  cv.appendChild(section);
}

function renderLists(cv, onlyIds) {
  CV.lists.filter((list) => !onlyIds || onlyIds.includes(list.id)).forEach((list) => {
    const items = list.items.filter((i) => isOn(i.id));
    if (items.length === 0) return;
    const section = el("section", "cv-section");
    section.appendChild(el("h2", "", t(list.title)));
    const ul = el("ul", "extra");
    items.forEach((item) => {
      const li = el("li");
      const text = originalText(item, "text");
      const severalLines = text.includes("\n") || item.bullets;
      const inRow = Boolean(fieldText(item, "dates") || fieldText(item, "org"));
      const label = editable("strong", "", item.id + ":label", t(item.label), "label");
      // Avec des dates ou une structure (org, ex. l'environnement technique d'un projet), la ligne suit le modèle
      // des expériences : intitulé et structure à gauche, dates à droite.
      const missing = missingFields(item, [["org", "environment"], ["dates"], ...(severalLines ? [] : [["text"]])]);
      li.appendChild(inRow ? row(label, datesNode(item), orgInline(item), missing) : label);
      const sub = el("ul", "sub");
      if (severalLines) {
        const lineIds = itemLineIds(item);
        text.split("\n").forEach((part, i) => {
          if (state.hidden.has(lineIds[i])) return;
          const subItem = el("li");
          subItem.appendChild(editable("span", "", item.id + ":text" + i, part, "text"));
          sub.appendChild(subItem);
        });
      } else if (fieldText(item, "text")) {
        const phrase = optionalText("span", "", item, "text");
        if (inRow) {
          // Le titre occupe toute sa ligne (dates à droite) : « : texte » commencerait la suivante par deux-points.
          const subItem = el("li");
          subItem.appendChild(phrase);
          sub.appendChild(subItem);
        } else li.append(document.createTextNode(SEPARATORS.label[state.lang]), phrase);
      }
      if (!inRow) li.append(...missing);
      addedBullets(item).filter((b) => isOn(b.id)).forEach((b) => {
        const subItem = el("li");
        subItem.appendChild(editable("span", "", b.id, t(b.text), "bullet"));
        sub.appendChild(subItem);
      });
      if (sub.childNodes.length > 0) li.appendChild(sub);
      ul.appendChild(li);
    });
    section.appendChild(ul);
    cv.appendChild(section);
  });
}

// Compétences techniques et langues dans une même section, pour que les langues ne finissent pas tout en bas du CV.
function renderSkills(cv) {
  const before = cv.children.length;
  renderLists(cv, ["tech"]);
  const langs = isOn(CV.languages.id) ? CV.languages.items.filter((l) => isOn(l.id)) : [];
  if (langs.length === 0) return;

  let section = cv.children.length > before ? cv.lastElementChild : null;
  if (section) {
    section.firstElementChild.textContent += UI_TEXT.andLanguages[state.lang];
  } else {
    section = el("section", "cv-section");
    section.appendChild(el("h2", "", t(CV.labels.languages)));
    section.appendChild(el("ul", "extra"));
    cv.appendChild(section);
  }
  const li = el("li");
  li.appendChild(el("strong", "", t(CV.labels.languages) + SEPARATORS.label[state.lang]));
  langs.forEach((value, i) => {
    if (i > 0) li.appendChild(document.createTextNode(", "));
    li.appendChild(editable("span", "", value.id, t(value.text), "language"));
    // Le niveau (langues) se règle avec le curseur, pas au clavier.
    if (value.level) li.appendChild(document.createTextNode(" (" + state.levels[value.id] + ")"));
  });
  section.lastElementChild.appendChild(li);
}

// Vider puis remplir la page (ou mesurer son contenu) la raccourcit un instant : le navigateur remonterait en haut.
function keepScroll(change) {
  const { scrollX, scrollY } = window;
  change();
  if (window.scrollX !== scrollX || window.scrollY !== scrollY) window.scrollTo(scrollX, scrollY);
}

const renderCV = () => keepScroll(buildCV);
function buildCV() {
  const cv = document.getElementById("cv");
  cv.replaceChildren();
  renderHeader(cv);
  renderEducation(cv);
  renderExperience(cv);
  renderLists(cv, ["projects"]);
  renderSkills(cv);
  renderLists(cv, CV.lists.map((l) => l.id).filter((id) => id !== "tech" && id !== "projects"));
  cv.querySelectorAll(".cv-section").forEach(keepTitleWithFirst);
  fitOnePage(cv);
  updateQuality();
}

// --- Contrôle qualité en direct (les règles pures sont dans quality.js ; ici on mesure et on affiche) ---
const FALLBACK_LINE_HEIGHT_PX = 14;
const QUALITY_DELAY_MS = 400;
let qualityTimer = null;
function updateQualitySoon() {
  clearTimeout(qualityTimer);
  qualityTimer = setTimeout(updateQuality, QUALITY_DELAY_MS);
}

// Hauteur d'une ligne de texte du CV, en px (non zoomée, comme scrollHeight).
function lineHeightPx(cv) {
  const sample = cv.querySelector("li") || cv;
  const value = parseFloat(getComputedStyle(sample).lineHeight);
  return Number.isFinite(value) ? value : FALLBACK_LINE_HEIGHT_PX;
}

// Nombre de lignes libres sur la page (négatif si le contenu dépasse). Même mesure que fitOnePage, au zoom actuel.
function linesLeft(cv) {
  const fit = state.onePage ? Number(cv.style.getPropertyValue("--fit")) || 1 : 1;
  const limit = document.getElementById("a4-probe").getBoundingClientRect().height - FIT_MARGIN_PX;
  const previousMin = cv.style.minHeight;
  cv.style.minHeight = "0";
  cv.classList.add("measuring"); // sans les rappels des champs vides, qui ne s'impriment pas
  const free = limit / fit - cv.scrollHeight;
  cv.classList.remove("measuring");
  cv.style.minHeight = previousMin;
  return Math.floor(free / lineHeightPx(cv));
}

// Puces et lignes de liste qui font plus de MAX_BULLET_LINES lignes (une boîte en ligne a un rectangle par ligne).
function tooLongBullets(cv) {
  cv.querySelectorAll(".too-long").forEach((node) => node.classList.remove("too-long"));
  const found = [...cv.querySelectorAll(".entry li .edit, .sub li .edit")].filter((node) => node.getClientRects().length > MAX_BULLET_LINES);
  found.forEach((node) => node.classList.add("too-long"));
  return found.map((node) => ({ text: node.textContent, lines: node.getClientRects().length }));
}

// Textes comparés pour les doublons : lignes « feuilles » (sans sous-liste), détails de formation et présentation.
function duplicateBlocks(cv) {
  const blocks = [];
  const summary = cv.querySelector(".summary");
  if (summary) blocks.push({ section: "summary", text: summary.textContent });
  cv.querySelectorAll(".cv-section").forEach((section) => {
    const name = section.querySelector("h2").textContent;
    section.querySelectorAll("li, .detail").forEach((node) => {
      if (!node.querySelector("li")) blocks.push({ section: name, text: node.textContent });
    });
  });
  return blocks;
}

function computeQuality() {
  const cv = document.getElementById("cv");
  const lang = state.lang;
  const alerts = [];
  const lines = linesLeft(cv);
  const bullets = tooLongBullets(cv);
  bullets.forEach((b) => alerts.push(UI_TEXT.qBullet[lang].replace("{n}", String(b.lines)).replace("{text}", shortLabel(b.text, 60))));
  const hollow = new Set();
  cv.querySelectorAll(".edit").forEach((node) => findHollowWords(node.textContent, lang).forEach((w) => hollow.add(w)));
  if (hollow.size > 0) alerts.push(UI_TEXT.qHollow[lang].replace("{words}", [...hollow].join(", ")));
  findDuplicates(duplicateBlocks(cv)).forEach(({ a, b }) => {
    alerts.push(UI_TEXT.qDuplicate[lang].replace("{a}", shortLabel(a.text, 45)).replace("{b}", shortLabel(b.text, 45)));
  });
  if (state.contact.phone) {
    const problem = checkPhone(state.identity.phone || CV.contact.phone, lang);
    if (problem) alerts.push(UI_TEXT.qPhone[problem][lang]);
  }
  return { lines, alerts };
}

const updateQuality = () => keepScroll(measureQuality);
function measureQuality() {
  clearTimeout(qualityTimer);
  qualityTimer = null;
  if (typeof document === "undefined") return;
  const box = document.getElementById("quality");
  if (!box) return;
  const { lines, alerts } = computeQuality();
  // Sous le bouton d'export, donc visible même sans les indications. Avec « Tenir sur une page », fitOnePage s'en charge.
  const overflow = !state.onePage && lines < 0 ? UI_TEXT.qLinesOver[state.lang].replace("{n}", String(-lines)) : "";
  const warning = document.getElementById("fit-warning");
  if (!state.onePage && warning.textContent !== overflow) warning.textContent = overflow;
  const counter = lines >= 0 ? UI_TEXT.qLinesLeft[state.lang].replace("{n}", String(lines)) : UI_TEXT.qLinesOver[state.lang].replace("{n}", String(-lines));
  box.replaceChildren(el("p", lines >= 0 ? "quality-ok" : "error", counter));
  if (alerts.length === 0) {
    box.appendChild(el("p", "hint", UI_TEXT.qNone[state.lang]));
    return;
  }
  const list = el("ul", "quality-list");
  alerts.forEach((text) => list.appendChild(el("li", "", text)));
  box.appendChild(list);
}

// Fait tenir le CV sur un A4, en deux temps : on resserre d'abord les espaces et la photo (--tight, de 0 à 1,
// voir style.css), ce qui garde la taille du texte ; on ne réduit tout (zoom --fit) que si cela ne suffit pas.
// La largeur est agrandie d'autant pour que la page garde 210 mm à l'écran et à l'impression.
// Recherche dichotomique : environ 6 mesures au lieu d'une vingtaine de reflows.
// Marges du PDF. Sur une page, elles viennent de .page. Sur plusieurs, elles doivent se répéter en haut de chaque page :
// c'est le rôle de @page, qui ne peut pas dépendre d'une classe (Safari ignore les pages nommées).
const MULTI_PAGE_RULE = "@page { margin: 13mm 0; }";
let pageRules = null;
function setPageMargins(onePage) {
  if (!pageRules) {
    pageRules = new CSSStyleSheet(); // et non une balise <style>, que la CSP du site peut interdire
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageRules];
  }
  pageRules.replaceSync(onePage ? "" : MULTI_PAGE_RULE);
}

const TIGHT_STEPS = [0, 0.25, 0.5, 0.75, 1];
const FIT_MIN = 0.5;
const FIT_PRECISION = 0.01;
const FIT_MARGIN_PX = 2; // marge de sécurité : une page imprimée arrondit autrement qu'à l'écran
function fitOnePage(cv) {
  cv.classList.add("measuring");
  fitPage(cv);
  cv.classList.remove("measuring");
}
function fitPage(cv) {
  cv.style.setProperty("--cv-title", state.titleColor);
  cv.classList.toggle("one-page", state.onePage);
  setPageMargins(state.onePage);
  cv.style.setProperty("--fit", "1");
  cv.style.setProperty("--tight", "0");
  if (!state.onePage) return; // l'avertissement est alors posé par measureQuality
  const warning = document.getElementById("fit-warning");
  warning.textContent = "";
  const limit = document.getElementById("a4-probe").getBoundingClientRect().height - FIT_MARGIN_PX;
  // On mesure le contenu seul (comme à l'impression, où min-height est supprimée), pas la page A4 minimale.
  cv.style.minHeight = "0";
  const fits = (fit) => {
    cv.style.setProperty("--fit", String(fit));
    return cv.scrollHeight * fit <= limit;
  };
  // Le plus petit resserrement qui suffit ; s'il n'y en a pas, on reste au dernier (1) et on réduit.
  const fitsTightened = TIGHT_STEPS.some((tight) => {
    cv.style.setProperty("--tight", String(tight));
    return fits(1);
  });
  if (fitsTightened) {
    cv.style.removeProperty("min-height");
    return;
  }
  if (!fits(FIT_MIN)) {
    warning.textContent = UI_TEXT.fitTooLong[state.lang];
    cv.style.removeProperty("min-height");
    return;
  }
  // Invariant : `low` tient sur une page, `high` non.
  let low = FIT_MIN;
  let high = 1;
  while (high - low > FIT_PRECISION) {
    const middle = (low + high) / 2;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  cv.style.setProperty("--fit", String(Math.floor(low * 100) / 100));
  cv.style.removeProperty("min-height");
}

// Remesure la page sans la reconstruire (texte modifié, police ou photo arrivée après le rendu, impression).
function refitPage() {
  keepScroll(() => {
    fitOnePage(document.getElementById("cv"));
    updateQuality();
  });
}

// --- Démarrage ---
// Message d'erreur lisible à la place d'une page blanche.
function showFatal(message) {
  if (typeof document === "undefined") return;
  const box = document.createElement("div");
  box.className = "fatal";
  box.setAttribute("role", "alert");
  box.textContent = message;
  document.body.prepend(box);
}

async function init() {
  try {
    startSync(await connectServer());
    document.querySelectorAll("[data-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.lang = btn.dataset.lang;
        saveState();
        renderToolbar();
        renderControls();
        renderCV();
      });
    });
    setupEditing();
    setupConfigs();
    document.addEventListener("visibilitychange", refreshFromServer);
    window.addEventListener("focus", refreshFromServer);
    setInterval(refreshFromServer, REFRESH_DELAY_MS);
    // Demande au navigateur de ne pas effacer la progression quand il manque de place.
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    document.getElementById("export-btn").addEventListener("click", () => window.print());
    renderToolbar();
    renderControls();
    renderCV();
    setSaveStatus(!state.saveFailed);
    if (state.photo && sync.mode === "on") sendLocalPhoto();
    // Les polices web arrivent après le premier rendu et changent la hauteur du CV : on remesure.
    if (document.fonts) document.fonts.ready.then(refitPage);
    window.addEventListener("beforeprint", () => {
      refitPage();
      document.title = pdfFileName();
    });
    window.addEventListener("afterprint", () => { document.title = pageTitle(); });
  } catch (err) {
    console.error("Démarrage impossible :", err);
    showFatal("Erreur : l'application n'a pas pu s'afficher (" + err.message + "). / The app could not be displayed.");
  }
}

// Sans page (tests en ligne de commande ou tests.html), on ne démarre pas l'interface.
if (typeof document !== "undefined" && document.getElementById("cv")) init();
