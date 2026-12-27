// Tests sans dépendance. Ce fichier est chargé après data.js, i18n.js, validate.js et app.js, par :
//   - tests.html (dans un navigateur) ;
//   - tests/run.mjs (en ligne de commande : `node tests/run.mjs`).
// Ils remplacent le stockage par un faux (storageBackend) : les vraies données du navigateur ne sont jamais touchées.

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function assert(condition, message) {
  if (!condition) throw new Error(message || "assertion fausse");
}

function same(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error((message || "valeurs différentes") + "\n    obtenu  : " + a + "\n    attendu : " + e);
}

// Faux localStorage ; `refuse(clé)` permet de simuler un stockage plein sur certaines clés.
function fakeStorage(initial = {}, refuse = () => false) {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (Object.hasOwn(data, key) ? data[key] : null),
    setItem: (key, value) => {
      if (refuse(key)) throw new Error("stockage plein");
      data[key] = String(value);
    },
    removeItem: (key) => { delete data[key]; },
  };
}

// Remet l'application dans son état de départ, avec le stockage donné.
function resetApp(storage) {
  storageBackend = storage;
  state.custom = [];
  state.deleted = new Set();
  state.serverPhotos = [];
  applyCustom();
  state.configs = [];
  state.blocked = new Set();
  state.photo = null;
  state.lang = "fr";
  state.identity = { name: "", address: "", phone: "", email: "" };
  state.github = "";
  state.edits = validEdits(null);
  state.levels = defaultLevels();
  state.hidden = new Set();
  applyProfile("all");
}

// Remplace temporairement les photos proposées (les données d'exemple n'en ont aucune).
function withPhotos(photos, fn) {
  const previous = CV.photos;
  CV.photos = photos;
  try { fn(); } finally { CV.photos = previous; }
}
const TWO_PHOTOS = [{ id: "a", src: "a.jpg", label: { fr: "A" } }, { id: "b", src: "b.jpg", label: { fr: "B" } }];

const PIXEL = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=";

// --- Nettoyage des chaînes ---
test("cleanLine retire les caractères de contrôle et tronque", () => {
  same(cleanLine("  a\tb\nc\u0000d  ", 50), "a b c d");
  same(cleanLine("abcdef", 3), "abc");
});

test("cleanLine retire les surcharges bidi et les caractères de largeur nulle", () => {
  same(cleanLine("fdp.exe‮txt", 50), "fdp.exetxt");
  same(cleanLine("a​b‏c⁦d﻿e", 50), "abcde");
});

test("cleanLines garde les sauts de ligne et supprime les lignes vides", () => {
  same(cleanLines("un\n\n  deux ‮\ntrois", 100), "un\ndeux\ntrois");
});

// --- Validation ---
const ctx = () => dataContext();

test("validCustom refuse type inconnu, id invalide, doublon, champ obligatoire absent, parent inconnu", () => {
  const valid = { id: "cabcd1234", kind: "exp", title: "Stage" };
  const result = validCustom([
    valid,
    { ...valid },
    { id: "cabcd5678", kind: "inconnu", title: "x" },
    { id: "PAS-UN-ID", kind: "exp", title: "x" },
    { id: "cabcd0001", kind: "exp", title: "" },
    { id: "cabcd0002", kind: "bullet", text: "puce", parent: "n-existe-pas" },
    { id: "cabcd0003", kind: "bullet", text: "puce", parent: "cabcd1234" },
  ], ctx());
  same(result.map((c) => c.id), ["cabcd1234", "cabcd0003"]);
});

test("validCustom : le texte d'une présentation tient sur une ligne, celui d'un item garde ses lignes", () => {
  const [summary, item] = validCustom([
    { id: "cabcd0001", kind: "summary", text: "ligne 1\nligne 2" },
    { id: "cabcd0002", kind: "item", label: "x", text: "a\nb", list: "tech" },
  ], ctx());
  same(summary.text, "ligne 1 ligne 2");
  same(item.text, "a\nb");
});

test("validCustom applique une seule limite par type de champ", () => {
  const [entry] = validCustom([{ id: "cabcd0001", kind: "edu", title: "t".repeat(500), detail: "d".repeat(5000) }], ctx());
  same(entry.title.length, LIMITS.line);
  same(entry.detail.length, LIMITS.text);
});

test("validEdits ignore __proto__, les textes trop longs et les ids qui n'existent plus", () => {
  const saved = JSON.parse('{"fr":{"__proto__":"x","subtitle":"ok","exp-dev:title":"Titre\\u202E","disparu:title":"orphelin","subtitle2":"x"},"en":{"subtitle":"' + "a".repeat(LIMITS.text + 1) + '"}}');
  const result = validEdits(saved, ctx());
  same(Object.keys(result.fr), ["subtitle", "exp-dev:title"]);
  same(result.fr["exp-dev:title"], "Titre");
  same(Object.keys(result.en), []);
});

test("validPhoto n'accepte que des images raster en base64", () => {
  assert(validPhoto(PIXEL) === PIXEL, "un JPEG valide doit passer");
  assert(validPhoto("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=") === null, "le SVG doit être refusé");
  assert(validPhoto("data:image/jpeg;base64,<script>") === null, "du texte non base64 doit être refusé");
  assert(validPhoto("data:image/png;base64," + "A".repeat(MAX_PHOTO_CHARS)) === null, "une photo trop grosse doit être refusée");
  assert(validPhoto(42) === null);
});

test("validIds et validColor", () => {
  same(validIds(["a", 3, "x".repeat(LIMITS.id + 1), "b"]), ["a", "b"]);
  same(validIds("pas un tableau"), []);
  same(validColor("#AABBCC", "#000000"), "#AABBCC");
  same(validColor("rouge", "#000000"), "#000000");
});

// --- Chargement d'un état corrompu ---
test("une progression corrompue ne fait pas perdre les configurations", () => {
  const config = { name: "Stage", data: { lang: "fr", checked: ["exp-dev"] } };
  const storage = fakeStorage({ [STORAGE_KEY]: "{pas du json", [CONFIGS_KEY]: JSON.stringify([config]) });
  resetApp(storage);
  loadState();
  same(state.configs.map((c) => c.name), ["Stage"]);
  assert(storage.data[STORAGE_KEY + CORRUPT_SUFFIX] === "{pas du json", "la clé illisible doit être copiée");
});

test("des configurations corrompues ne sont jamais écrasées sans copie", () => {
  const storage = fakeStorage({ [CONFIGS_KEY]: "[{cassé" });
  resetApp(storage);
  loadState();
  same(state.configs, []);
  assert(storage.data[CONFIGS_KEY + CORRUPT_SUFFIX] === "[{cassé", "copie brute attendue");
  saveConfigs();
  assert(storage.data[CONFIGS_KEY] === "[]", "l'écriture est permise une fois la copie faite");
});

test("si la copie de secours est impossible, l'écriture est bloquée", () => {
  const storage = fakeStorage({ [CONFIGS_KEY]: "[{cassé" }, (key) => key.endsWith(CORRUPT_SUFFIX));
  resetApp(storage);
  loadState();
  assert(state.blocked.has(CONFIGS_KEY), "la clé doit être bloquée");
  saveConfigs();
  assert(storage.data[CONFIGS_KEY] === "[{cassé", "la clé illisible ne doit pas être réécrite");
});

test("une ancienne sauvegarde avec photo est migrée vers la clé de la photo", () => {
  const old = { lang: "fr", checked: ["summary"], photo: PIXEL };
  const storage = fakeStorage({ [STORAGE_KEY]: JSON.stringify(old) });
  resetApp(storage);
  loadState();
  assert(state.photo === PIXEL, "la photo doit être lue");
  assert(storage.data[PHOTO_KEY] === PIXEL, "la photo doit avoir sa propre clé");
  saveState();
  assert(!storage.data[STORAGE_KEY].includes("data:image"), "la progression ne contient plus la photo");
});

// --- Sauvegarde, export / import ---
function fillState() {
  state.lang = "en";
  state.identity.name = "Test Nom";
  state.github = "github.com/test";
  state.checked.delete("exp-soutien");
  state.levels["lang-en"] = "C2";
  state.edits.fr["exp-dev:title"] = "Titre modifié";
  state.photo = PIXEL;
  state.custom = validCustom([
    { id: "cabcd0001", kind: "exp", title: "Mon stage", titleEn: "My internship", dates: "2026" },
    { id: "cabcd0002", kind: "bullet", text: "Une puce", parent: "cabcd0001" },
    { id: "cabcd0003", kind: "item", list: CV.lists[0].id, label: "Engagement", text: "a\nb\nc" },
  ], ctx());
  applyCustom();
  state.checked.add("cabcd0001");
  state.checked.add("cabcd0002");
  state.checked.add("cabcd0003");
  state.hidden.add("cabcd0003-2");
}

test("charger une configuration restaure un élément ajouté supprimé depuis", () => {
  resetApp(fakeStorage());
  fillState();
  const config = { name: "c", data: snapshot() };
  state.custom = [];
  applyCustom();
  state.configs = validConfigs([config], ctx());
  applyConfig(0);
  assert(state.custom.some((c) => c.id === "cabcd0001"), "l'expérience doit revenir");
  assert(state.custom.some((c) => c.id === "cabcd0002"), "sa puce aussi");
  assert(state.checked.has("cabcd0002"));
});

test("charger une configuration ne touche pas à la photo importée", () => {
  resetApp(fakeStorage());
  state.photo = PIXEL;
  state.configs = validConfigs([{ name: "c", data: { lang: "fr", checked: ["summary"], customPhoto: false } }], ctx());
  applyConfig(0);
  assert(state.photo === PIXEL, "la photo doit rester");
});

// --- Textes et libellés ---
test("t() renvoie le français puis une chaîne vide quand une traduction manque", () => {
  resetApp(fakeStorage());
  state.lang = "en";
  same(t({ fr: "seulement fr" }), "seulement fr");
  same(t(undefined), "");
  same(t({ en: "ok", fr: "x" }), "ok");
});

test("shortLabel coupe entre deux mots", () => {
  same(shortLabel("Étudiante en informatique à la recherche d'un stage"), "Étudiante en informatique à…");
  same(shortLabel("court"), "court");
});

test("le profil « Vide » n'est pas ajouté à l'objet PROFILES des données", () => {
  assert(!Object.hasOwn(PROFILES, "empty"));
  assert(Object.hasOwn(ALL_PROFILES, "empty"));
});

// --- Affichage des listes (projets, etc.) ---
// Sous Node il n'y a pas de document : on en fournit un minimal (juste ce que el(), editable() et row() utilisent).
// Dans tests.html, c'est le vrai document du navigateur qui sert.
function fakeDocument() {
  const makeText = (text) => ({ textContent: text, childNodes: [] });
  const makeElement = () => {
    const node = { className: "", dataset: {}, childNodes: [], classList: { toggle: () => {} } };
    node.appendChild = (child) => { node.childNodes.push(child); return child; };
    node.append = (...children) => children.forEach((child) => node.appendChild(child));
    node.setAttribute = () => {};
    Object.defineProperty(node, "textContent", {
      get: () => node.childNodes.map((child) => child.textContent).join(""),
      set: (text) => { node.childNodes = [makeText(String(text))]; },
    });
    return node;
  };
  return { createElement: makeElement, createTextNode: makeText };
}

// Rend une liste contenant `item` (avec ces lignes masquées), puis remet CV et state dans leur état d'origine.
function renderOneListItem(item, hiddenLines = []) {
  const fake = typeof document === "undefined";
  if (fake) globalThis.document = fakeDocument();
  const list = CV.lists[0];
  const oldLang = state.lang;
  const oldHidden = state.hidden;
  state.lang = "fr";
  state.hidden = new Set(hiddenLines);
  list.items.push(item);
  state.checked.add(item.id);
  try {
    const container = document.createElement("div");
    renderLists(container, [list.id]);
    return container;
  } finally {
    list.items.pop();
    state.checked.delete(item.id);
    state.lang = oldLang;
    state.hidden = oldHidden;
    if (fake) delete globalThis.document;
  }
}

// Premier nœud (en profondeur) dont la classe CSS contient `name`.
function findByClass(node, name) {
  if (String(node.className || "").split(" ").includes(name)) return node;
  for (const child of Array.from(node.childNodes)) {
    const found = findByClass(child, name);
    if (found) return found;
  }
  return null;
}

test("renderLists : l'environnement d'un projet (org) s'affiche sur la ligne de son nom", () => {
  const container = renderOneListItem({ id: "zz-proj", label: { fr: "Nom" }, org: { fr: "Env" }, text: { fr: "Phrase" }, bullets: true });
  const row = findByClass(container, "row");
  assert(row, "la ligne de titre (row) est absente");
  same(row.textContent, "Nom – Env");
  same(findByClass(container, "sub").textContent, "Phrase");
});

test("renderLists : avec des dates, une phrase seule passe en sous-puce, sans deux-points", () => {
  const container = renderOneListItem({ id: "zz-dates", label: { fr: "Nom" }, dates: { fr: "2026" }, text: { fr: "Phrase" } });
  same(findByClass(container, "sub").textContent, "Phrase");
  assert(!container.textContent.includes(SEPARATORS.label.fr + "Phrase"), "aucun deux-points attendu : " + JSON.stringify(container.textContent));
});

test("renderLists : sans org ni dates, le format « nom : texte » reste inchangé", () => {
  const container = renderOneListItem({ id: "zz-simple", label: { fr: "Nom" }, text: { fr: "Texte" } });
  assert(!findByClass(container, "row"), "pas de ligne de titre attendue");
  assert(container.textContent.includes("Nom" + SEPARATORS.label.fr + "Texte"), "format nom : texte attendu");
});

// --- Lignes masquables d'un élément de liste ---
test("itemLineIds : un id par ligne seulement quand il y en a plusieurs, dans la langue la plus longue", () => {
  same(itemLineIds({ id: "x", text: { fr: "une seule", en: "one" } }), []);
  same(itemLineIds({ id: "x" }), []);
  same(itemLineIds({ id: "x", text: { fr: "a\nb", en: "a\nb" } }), ["x-1", "x-2"]);
  same(itemLineIds({ id: "x", text: { fr: "a\nb\nc", en: "a\nb" } }), ["x-1", "x-2", "x-3"]);
});

test("renderLists : une ligne masquée disparaît, les autres gardent leur place", () => {
  const item = { id: "zz-lignes", label: { fr: "Nom" }, text: { fr: "L1\nL2\nL3" } };
  same(findByClass(renderOneListItem(item), "sub").textContent, "L1L2L3");
  same(findByClass(renderOneListItem(item, ["zz-lignes-2"]), "sub").textContent, "L1L3");
});

test("renderLists : toutes les lignes masquées, le titre reste sans sous-liste", () => {
  const item = { id: "zz-titre", label: { fr: "Nom" }, text: { fr: "L1\nL2" } };
  const container = renderOneListItem(item, ["zz-titre-1", "zz-titre-2"]);
  assert(!findByClass(container, "sub"), "aucune sous-liste attendue");
  assert(container.textContent.includes("Nom"), "le titre doit rester");
});

test("renderLists : un élément à une seule ligne n'est pas concerné par les lignes masquées", () => {
  const item = { id: "zz-une", label: { fr: "Nom" }, text: { fr: "Texte" }, bullets: true };
  same(findByClass(renderOneListItem(item, ["zz-une-1"]), "sub").textContent, "Texte");
});

test("une ancienne sauvegarde sans `hidden` laisse toutes les lignes visibles", () => {
  resetApp(fakeStorage());
  state.hidden.add("cabcd0003-2");
  assert(applySaved({ lang: "fr", checked: ["summary"] }));
  same([...state.hidden], []);
});

test("au chargement, les lignes masquées inconnues sont ignorées", () => {
  resetApp(fakeStorage());
  fillState();
  assert(applySaved({ ...fullState(), hidden: ["cabcd0003-2", "n-existe-pas-1", 42] }));
  same([...state.hidden], ["cabcd0003-2"]);
});

test("une configuration enregistre les lignes masquées", () => {
  resetApp(fakeStorage());
  fillState();
  state.configs = validConfigs([{ name: "c", data: snapshot() }], ctx());
  state.hidden = new Set();
  applyConfig(0);
  same([...state.hidden], ["cabcd0003-2"]);
});

test("un texte modifié sur l'org d'un élément de liste (id:org) est conservé au chargement", () => {
  const id = CV.lists[0].items[0].id;
  const edits = validEdits({ fr: { [id + ":org"]: "Env modifié" }, en: {} }, dataContext());
  same(edits.fr[id + ":org"], "Env modifié");
});

// --- Recadrage de la photo ---
test("cropRect : image paysage, format carré, zoom 1, centrée", () => {
  same(cropRect(400, 200, 1, 1, 200, 100), { x: 100, y: 0, w: 200, h: 200 });
});

test("cropRect : image verticale, format portrait 3:4, zoom 2", () => {
  // Plus grand 3:4 dans 300 × 600 : 300 × 400 ; zoom 2 → 150 × 200, centré sur (150, 300).
  same(cropRect(300, 600, 3 / 4, 2, 150, 300), { x: 75, y: 200, w: 150, h: 200 });
});

test("cropRect : un centre hors de l'image est ramené au bord", () => {
  same(cropRect(400, 200, 1, 2, -500, 9999), { x: 0, y: 100, w: 100, h: 100 });
  same(cropRect(400, 200, 1, 2, 9999, -500), { x: 300, y: 0, w: 100, h: 100 });
});

test("cropRect : le zoom est borné entre 1 et le maximum", () => {
  same(cropRect(400, 200, 1, 0.1, 200, 100), cropRect(400, 200, 1, 1, 200, 100));
  same(cropRect(400, 400, 1, 99, 200, 200).w, 400 / PHOTO_MAX_ZOOM);
});

test("nearestFormat : format de départ proche de l'image, jamais rond", () => {
  same([600 / 800, 1200 / 1600, 1, 1600 / 1200, 9 / 16, 3].map((ratio) => nearestFormat(ratio).id), ["portrait", "portrait", "square", "landscape", "portrait", "landscape"]);
});

test("photoSize : même surface pour tous les formats, proportions gardées", () => {
  same(photoSize(3 / 4), { w: 36, h: 48 });
  PHOTO_FORMATS.forEach(({ ratio }) => {
    const { w, h } = photoSize(ratio);
    assert(Math.abs(w * h - PHOTO_AREA_MM2) < 1e-6, "surface constante");
    assert(Math.abs(w / h - ratio) < 1e-6, "pas de déformation");
  });
});

test("photoSize : un format extrême est borné", () => {
  same(photoSize(10), photoSize(PHOTO_RATIO_MAX));
  same(photoSize(0.1), photoSize(PHOTO_RATIO_MIN));
});

test("startMonth : mois/année, année seule, sans date", () => {
  same([startMonth("09/2025 - 06/2028"), startMonth("2026 - 2027")], [2025 * 12 + 9, 2026 * 12 + 1]);
  same(startMonth(""), Number.MAX_SAFE_INTEGER);
});

test("chronological : du plus ancien au plus récent, sans date à la fin", () => {
  const dates = (d) => ({ fr: d, en: d });
  const items = [{ id: "z" }, { id: "b", dates: dates("09/2025") }, { id: "a", dates: dates("09/2020") }];
  same(chronological(items).map((i) => i.id), ["a", "b", "z"]);
});

test("la frise des études reste cochée avec « Tout » et « Vide », sans en faire partie", () => {
  assert(!allIds().includes(EDU_TIMELINE_ID), "« Tout » ne l'active pas");
  assert(knownIds().includes(EDU_TIMELINE_ID), "elle survit au rechargement");
  state.checked = new Set([EDU_TIMELINE_ID]);
  applyProfile("all");
  assert(state.checked.has(EDU_TIMELINE_ID));
  applyProfile("empty");
  same([...state.checked], [EDU_TIMELINE_ID]);
});

// --- Photos masquées ---
test("une ancienne sauvegarde avec des profils masqués se charge, et le masquage est oublié", () => {
  const storage = fakeStorage();
  resetApp(storage);
  assert(applySaved({ lang: "fr", checked: ["summary"], hiddenProfiles: ["all", "nexistepas"] }));
  same([...state.checked], ["summary"], "le reste de la sauvegarde doit être repris");
  assert(!("hiddenProfiles" in fullState()), "le champ ne doit plus être enregistré");
});

// --- Suppression d'éléments et de photos ---
test("supprimer un élément d'origine le retire du CV, et il ne revient pas au rechargement", () => {
  const storage = fakeStorage();
  resetApp(storage);
  const job = BASE.experience[0];
  removeItem(job.id);
  assert(!CV.experience.some((j) => j.id === job.id), "l'expérience doit disparaître");
  saveState();
  resetApp(storage);
  loadState();
  assert(!CV.experience.some((j) => j.id === job.id), "la suppression doit survivre au rechargement");
  applyProfile("all");
  assert(!isOn(job.id), "« Tout » ne doit pas le recocher");
});

test("annuler une suppression rend l'élément, sa case et ses textes modifiés", () => {
  resetApp(fakeStorage());
  const id = BASE.education[0].id;
  state.edits.fr[id + ":title"] = "Global";
  const undo = removeItem(id);
  same(Object.keys(state.edits.fr), []);
  undo();
  assert(CV.education.some((e) => e.id === id) && isOn(id));
  same(shownText(id + ":title", "origine"), "Global");
  same([...state.deleted], []);
});

test("supprimer une expérience supprime aussi les puces ajoutées dessous, et annuler les rend", () => {
  resetApp(fakeStorage());
  const id = BASE.experience[0].id;
  state.custom = validCustom([{ id: "cabcd0009", kind: "bullet", parent: id, text: "Puce" }], dataContext());
  applyCustom();
  const undo = removeItem(id);
  same(state.custom, []);
  undo();
  assert(CV.experience.find((j) => j.id === id).bullets.some((b) => b.id === "cabcd0009"));
});

test("un ancien profil ne fait pas revenir un élément ajouté puis supprimé", () => {
  resetApp(fakeStorage());
  state.custom = validCustom([{ id: "cabcd0009", kind: "edu", title: "Ajout" }], dataContext());
  applyCustom();
  state.checked.add("cabcd0009");
  state.configs = [{ name: "P", data: snapshot() }];
  removeItem("cabcd0009");
  applyConfig(0);
  assert(!CV.education.some((e) => e.id === "cabcd0009"));
});

test("il reste toujours un texte de présentation, même si tous sont supprimés", () => {
  resetApp(fakeStorage());
  BASE.summary.variants.forEach((v) => removeItem(v.id));
  same(CV.summary.variants.length, 1);
  assert(CV.summary.variants.some((v) => v.id === state.summaryChoice));
});

test("une configuration (profil créé) ne garde pas les suppressions", () => {
  resetApp(fakeStorage());
  assert(!("deleted" in snapshot()), "suppressions globales, pas par profil");
});

test("supprimer la photo affichée bascule sur la première restante, y compris une photo du serveur", () => {
  withPhotos(TWO_PHOTOS, () => {
    resetApp(fakeStorage());
    state.serverPhotos = ["0123456789abcdef"];
    state.photoChoice = "a";
    deletePhoto(CV.photos[0]);
    same(state.photoChoice, "b");
    deletePhoto(CV.photos[1]);
    same(state.photoChoice, "0123456789abcdef");
    same(visiblePhotos().map((p) => p.src), ["api/photos/0123456789abcdef.jpg"]);
  });
});

test("l'environnement d'un élément ajouté est gardé et affiché, en français et en anglais", () => {
  resetApp(fakeStorage());
  const list = BASE.lists[0].id;
  const items = [{ id: "cabcd0007", kind: "item", list, label: "Outil", org: "Java 17 ", orgEn: "" }, { id: "cabcd0008", kind: "item", list, label: "Sans" }];
  state.custom = validCustom(items, dataContext());
  applyCustom();
  const find = (id) => CV.lists[0].items.find((i) => i.id === id);
  same(find("cabcd0007").org, { fr: "Java 17", en: "Java 17" });
  same(find("cabcd0008").org, undefined, "sans environnement, pas de tiret");
});

test("une puce s'ajoute sous un élément de liste, d'origine ou ajouté, et part avec lui", () => {
  resetApp(fakeStorage());
  const list = BASE.lists[0];
  const origin = list.items[0].id;
  const bullet = (id, parent) => ({ id, kind: "bullet", parent, text: "Puce " + id });
  state.custom = validCustom([
    { id: "cabcd0010", kind: "item", list: list.id, label: "Nouveau" },
    bullet("cabcd0011", "cabcd0010"), bullet("cabcd0012", origin), bullet("cabcd0013", "inconnu"),
  ], dataContext());
  same(state.custom.map((c) => c.id), ["cabcd0010", "cabcd0011", "cabcd0012"], "parent inconnu refusé");
  applyCustom();
  const added = (id) => CV.lists[0].items.find((i) => i.id === id).added.map((b) => b.id);
  same(added("cabcd0010"), ["cabcd0011"]);
  same(added(origin), ["cabcd0012"]);
  assert(collectIds(true).includes("cabcd0012"), "la puce fait partie des ids connus");
  const undo = removeItem(origin);
  same(state.custom.map((c) => c.id), ["cabcd0010", "cabcd0011"], "la puce part avec son élément");
  undo();
  same(added(origin), ["cabcd0012"], "et revient avec lui");
});

test("un texte du CV mène à la case de sa ligne, sinon à celle de son élément", () => {
  same(controlIds("assoc-ae:text1"), ["assoc-ae-2", "assoc-ae"]);
  same(controlIds("assoc-ae:label"), ["assoc-ae"]);
  same(controlIds("cabcd0001"), ["cabcd0001"], "puce");
  same(controlIds(CV.summary.variants[0].key), [CV.summary.id], "présentation");
});

// --- Suppression de profils ---
// Le CV d'exemple n'a que « Tout » et « Vide » : on ajoute un profil d'origine le temps du test.
function withPreset(run) {
  ALL_PROFILES.stage = { label: { fr: "Stage", en: "Internship" }, ids: ["summary"] };
  try { run(); } finally { delete ALL_PROFILES.stage; }
}

test("un profil d'origine supprimé ne revient pas au rechargement, et annuler le rend", () => {
  withPreset(() => {
    const storage = fakeStorage();
    resetApp(storage);
    applyProfile("stage");
    const undo = deletePreset("stage");
    same(state.activeProfile, "");
    saveState();
    resetApp(storage);
    loadState();
    same(visiblePresets(), ["all", "empty"]);
    undo();
    same(visiblePresets(), ["all", "stage", "empty"].sort((a, b) => Object.keys(ALL_PROFILES).indexOf(a) - Object.keys(ALL_PROFILES).indexOf(b)));
  });
});

test("« Tout » et « Vide » restent affichés même si une sauvegarde les dit supprimés", () => {
  resetApp(fakeStorage());
  state.deleted = new Set(["profile:all", "profile:empty"]);
  same(visiblePresets().filter((key) => PERMANENT_PROFILES.includes(key)).sort(), ["all", "empty"]);
});

test("un profil créé se supprime et se rétablit à sa place", () => {
  resetApp(fakeStorage());
  state.configs = ["A", "B", "C"].map((name) => ({ name, data: snapshot() }));
  const undo = deleteConfig(1);
  same(state.configs.map((c) => c.name), ["A", "C"]);
  undo();
  same(state.configs.map((c) => c.name), ["A", "B", "C"]);
});

// --- Textes communs à tous les profils ---
test("un texte modifié vaut pour tous les profils, créés ou d'origine, et survit au rechargement", () => {
  const storage = fakeStorage();
  resetApp(storage);
  setEdit("summary", "origine", "Nouveau");
  state.configs = [{ name: "Italie", data: snapshot() }];
  setEdit("summary", "origine", "Plus récent");
  applyProfile("empty");
  same(shownText("summary", "origine"), "Plus récent");
  applyConfig(0);
  same(shownText("summary", "origine"), "Plus récent", "un profil ne ramène pas un ancien texte");
  saveState();
  resetApp(storage);
  loadState();
  same(shownText("summary", "origine"), "Plus récent");
  setEdit("summary", "origine", "origine");
  same(Object.keys(state.edits.fr), [], "identique aux données : rien à retenir");
});

test("les anciens textes par profil deviennent communs, ceux du profil actif l'emportent", () => {
  resetApp(fakeStorage());
  const set = (text) => ({ fr: { summary: text }, en: {} });
  const id = CV.education[0].id + ":title";
  const old = { ...fullState(), edits: { fr: { summary: "Commun", [id]: "Titre" }, en: {} }, profileEdits: { "c:Italie": set("Italie"), "p:all": { fr: { summary: "Tout" }, en: { summary: "All" } } }, activeProfile: "c:Italie" };
  assert(applySaved(old));
  same([state.edits.fr.summary, state.edits.fr[id], state.edits.en.summary], ["Italie", "Titre", "All"]);
  same(fullState().profileEdits, {}, "l'ancien format n'est plus écrit");
  applySaved({ ...old, activeProfile: "" });
  same([state.edits.fr.summary, state.edits.en.summary], ["Commun", "All"], "un profil non actif ne remplace pas le texte commun affiché");
});

test("l'ancienne sauvegarde du navigateur est copiée avant la reprise des textes par profil", () => {
  const storage = fakeStorage();
  resetApp(storage);
  const old = JSON.stringify({ ...fullState(), profileEdits: { "p:all": { fr: { summary: "Tout" }, en: {} } } });
  storage.data[STORAGE_KEY] = old;
  loadState();
  same(state.edits.fr.summary, "Tout");
  const copies = () => Object.entries(storage.data).filter(([key, value]) => key !== STORAGE_KEY && value.includes("profileEdits")).length;
  same(copies(), 1);
  saveState();
  loadState();
  same(copies(), 1, "une seule fois");
});

test("le nom d'un élément dans le panneau suit son texte modifié", () => {
  resetApp(fakeStorage());
  const e = CV.education[0];
  const name = editedName(e.id + ":title", e.title);
  same(readName(name), e.title.fr);
  setEdit(e.id + ":title", e.title.fr, "Diplôme");
  same(readName(name), "Diplôme");
});

test("validProfileEdits ignore les identifiants invalides et __proto__", () => {
  const raw = JSON.parse('{"__proto__":{"fr":{"summary":"x"}},"zzz":{"fr":{"summary":"x"}},"p:all":{"fr":{"summary":"ok","inconnu:x":"non"},"en":{}}}');
  const valid = validProfileEdits(raw, ctx());
  same(Object.keys(valid), ["p:all"]);
  same(Object.keys(valid["p:all"].fr), ["summary"]);
});

// --- Export PDF ---
test("le nom du PDF suit CV_<Prénom_Nom>_<profil>_<LANGUE>, sans accents ni espaces", () => {
  resetApp(fakeStorage());
  state.identity.name = "CAMILLE MARTÍN";
  state.activeProfile = configProfileId("Stage IA été");
  state.lang = "en";
  same(pdfFileName(), "CV_Camille_Martín".normalize("NFD").replace(/[\u0300-\u036f]/g, "") + "_Stage_IA_ete_EN");
});

test("sans profil actif, le nom du PDF porte « Perso »", () => {
  resetApp(fakeStorage());
  state.activeProfile = "";
  state.identity.name = "Camille Martin";
  same(pdfFileName(), "CV_Camille_Martin_Perso_FR");
});

// --- Contrôle qualité ---
test("findHollowWords repère les mots creux sans tenir compte des accents ni de la casse", () => {
  same(findHollowWords("Étudiant PASSIONNÉ et motivée", "fr"), ["passionné", "motivée"]);
  same(findHollowWords("etudiant passionne", "fr"), ["passionné"], "l'alerte affiche le mot avec ses accents");
  same(findHollowWords("Passionate and motivated", "en"), ["passionate", "motivated"]);
  same(findHollowWords("Projet de motivation et de passion", "fr"), [], "les mots proches ne comptent pas");
  same(findHollowWords("", "fr"), []);
});

test("findDuplicates signale deux blocs proches de sections différentes seulement", () => {
  const text = "Développement du logiciel de pointage de la mairie avec Python et SQLite";
  const near = "Logiciel de pointage pour la mairie développé avec Python et SQLite";
  same(findDuplicates([{ section: "Expérience", text }, { section: "Projets", text: near }]).length, 1);
  same(findDuplicates([{ section: "Expérience", text }, { section: "Expérience", text: near }]).length, 0, "même section : ignoré");
  same(findDuplicates([{ section: "A", text }, { section: "B", text: "Tutorat de mathématiques pour des lycéens en difficulté" }]).length, 0);
  same(findDuplicates([{ section: "A", text: "Python SQL" }, { section: "B", text: "Python SQL" }]).length, 0, "texte trop court");
});

test("checkPhone : formats français, +33 en anglais, erreurs courantes", () => {
  same(checkPhone("06 12 34 56 78", "fr"), null);
  same(checkPhone("+33 6 12 34 56 78", "fr"), null);
  same(checkPhone("+33 6 12 34 56 78", "en"), null);
  same(checkPhone("06 12 34 56 78", "en"), "needInternational");
  same(checkPhone("+33 06 12 34 56 78", "en"), "zeroAfterPrefix");
  same(checkPhone("12345", "fr"), "invalid");
  same(checkPhone("", "fr"), "empty");
  same(checkPhone("+44 20 7946 0958", "en"), null);
});

// --- Création d'un CV depuis une page vide ---
// Ajoute un élément sans page : l'affichage, fait en dernier par addCustom, échoue ici et ne compte pas.
function addWithoutPage(entry) {
  const before = state.custom.length;
  try { addCustom(entry); } catch { /* pas de panneau ni de page dans les tests */ }
  same(state.custom.length, before + 1, "l'élément est ajouté");
  return state.custom.at(-1).id;
}

test("ajouter une langue coche la section Langues", () => {
  resetApp(fakeStorage());
  applyProfile("empty");
  const id = addWithoutPage({ kind: "lang", text: "Anglais", level: true });
  assert(isOn(CV.languages.id) && isOn(id), "la langue ajoutée doit être visible");
});

test("un champ facultatif oublié se complète après coup, dans les deux langues", () => {
  resetApp(fakeStorage());
  const id = addWithoutPage({ kind: "exp", title: "Stagiaire", org: "", dates: "" });
  setEdit(id + ":dates", "", "2025");
  assert(fillCustomField(id + ":dates", "2025"));
  const job = CV.experience.find((j) => j.id === id);
  same(job.dates, { fr: "2025", en: "2025" });
  assert(!Object.hasOwn(state.edits.fr, id + ":dates"), "le texte est dans l'élément, pas en double");
  assert(!fillCustomField(id + ":title", "Autre"), "un champ déjà rempli reste une modification par langue");
});

test("un champ facultatif vidé reste vide après rechargement", () => {
  const storage = fakeStorage();
  resetApp(storage);
  const job = CV.experience[0];
  setEdit(job.id + ":dates", t(job.dates), "");
  saveState();
  state.edits = validEdits(null);
  loadState();
  same(fieldText(CV.experience[0], "dates"), "");
});

test("moveItem change l'ordre, qui survit au rechargement et à une suppression annulée", () => {
  const storage = fakeStorage();
  resetApp(storage);
  const ids = () => CV.education.map((e) => e.id);
  const [first, second, ...rest] = ids();
  assert(!moveItem("education", CV.education, first, -1), "le premier ne peut pas monter");
  assert(moveItem("education", CV.education, second, -1));
  same(ids(), [second, first, ...rest]);
  saveState();
  state.edits = validEdits(null);
  applyCustom();
  same(ids(), [first, second, ...rest], "sans ordre enregistré : ordre d'origine");
  loadState();
  same(ids(), [second, first, ...rest]);
  const undo = removeItem(second);
  undo();
  same(ids(), [second, first, ...rest]);
  const added = addWithoutPage({ kind: "edu", title: "Master" });
  same(ids(), [second, first, ...rest, added], "un nouvel élément arrive à la fin");
});

test("les niveaux de langue vont de A1 à C2", () => {
  resetApp(fakeStorage());
  const id = addWithoutPage({ kind: "lang", text: "Italien", level: true });
  same(validLevels({ [id]: "A1" }, dataContext()), { [id]: "A1" });
});

// --- Exécution ---
function runTests() {
  return tests.map(({ name, fn }) => {
    try {
      fn();
      return { name, ok: true };
    } catch (err) {
      return { name, ok: false, error: err.message };
    }
  });
}
