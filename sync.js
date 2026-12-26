// Enregistrement sur le serveur (facultatif). Ce qui est partagé entre les appareils : éléments ajoutés ou supprimés,
// textes modifiés, coordonnées et photos. Le reste (cases cochées, langue, profils créés…) reste dans le navigateur.
//
// Principe : à chaque enregistrement, si la partie partagée a changé, on l'envoie en entier avec le numéro de version
// qu'on avait lu. Le serveur refuse (409) si un autre appareil a écrit entre-temps : c'est le verrouillage optimiste.
// Sans service d'enregistrement (démo en ligne, fichier ouvert directement), tout reste dans le navigateur comme avant.

const API_CV = "api/cv";
const API_PHOTOS = "api/photos";
const API_HEADERS = { "X-CV-Modulaire": "1" }; // prouve que l'appel vient du site : un autre site ne peut pas l'envoyer
const SYNC_KEY = "cv-modulaire-sync-v1"; // { version, pending, photos, attempts } : pour reprendre un envoi interrompu
const CONFLICT_KEY = "cv-modulaire-conflit"; // version locale abandonnée lors d'un conflit
const SERVER_TIMEOUT_MS = 5000;
const RETRY_DELAY_MS = 10000;

// mode : "off" = pas de serveur, "on" = joignable, "down" = il existe mais ne répond pas, "refused" = il refuse l'envoi.
// known : on lui a déjà parlé (sinon, un 404 veut dire que cet hébergement n'a pas de service).
// attempts : envois dont on ignore encore s'ils sont arrivés, pour ne pas prendre son propre envoi pour celui d'un autre.
// replace : l'utilisateur a choisi d'écraser la version d'un autre appareil (le serveur archive alors l'ancienne).
const MAX_ATTEMPTS = 3;
const sync = { mode: "off", known: false, version: 0, sent: "", attempts: [], pending: false, replace: false, busy: false, retry: null };

const syncFailed = () => sync.mode === "down" || sync.mode === "refused";
const isNetworkError = (err) => ["TypeError", "TimeoutError", "AbortError"].includes(err.name);

// Compare deux contenus sans tenir compte de l'ordre des clés.
function sameContent(a, b) {
  const sorted = (key, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1))) : value);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

// Vrai s'il y a au moins une valeur non vide, à n'importe quelle profondeur.
const hasValue = (value) => (value && typeof value === "object" ? Object.values(value).some(hasValue) : Boolean(value));

function sharedState() {
  return { custom: state.custom, deleted: [...state.deleted], edits: state.edits, profileEdits: state.profileEdits, identity: state.identity, github: state.github };
}

function readSyncRecord() {
  try {
    const record = JSON.parse(storageBackend.getItem(SYNC_KEY));
    if (record && Number.isInteger(record.version)) return { version: record.version, pending: record.pending === true, photos: validIds(record.photos), attempts: Array.isArray(record.attempts) ? record.attempts : [] };
  } catch (err) {
    console.warn("Suivi de l'enregistrement illisible :", err);
  }
  return null;
}

function writeSyncRecord() {
  if (!sync.known) return;
  try {
    storageBackend.setItem(SYNC_KEY, JSON.stringify({ version: sync.version, pending: sync.pending, photos: state.serverPhotos, attempts: sync.attempts }));
  } catch (err) {
    console.warn("Suivi de l'enregistrement impossible :", err);
  }
}

async function callServer(url, options = {}) {
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(SERVER_TIMEOUT_MS), ...options, headers: { ...API_HEADERS, ...options.headers } });
  if (response.ok) return response.json();
  const err = new Error("serveur : " + response.status);
  err.status = response.status;
  throw err;
}

async function fetchServer() {
  const doc = await callServer(API_CV);
  if (!doc || !Number.isInteger(doc.version) || !Array.isArray(doc.photos)) throw new Error("serveur : réponse inattendue");
  return doc;
}

// Au démarrage : y a-t-il un serveur ? Renvoie son contenu, ou null (absent ou injoignable, voir sync.mode).
async function connectServer() {
  if (window.location.protocol === "file:") return null;
  const record = readSyncRecord();
  try {
    const doc = await fetchServer();
    sync.mode = "on";
    return doc;
  } catch (err) {
    // Jamais vu ici et 404 (ou réponse inexploitable) : hébergement sans service. Dans les autres cas, c'est une panne.
    const down = Boolean(record) || isNetworkError(err) || (Boolean(err.status) && err.status !== 404);
    sync.mode = down ? "down" : "off";
    if (down) console.warn("Serveur injoignable :", err);
    return null;
  }
}

// Charge l'état local puis, par-dessus, ce que dit le serveur. Un envoi interrompu la dernière fois est repris.
function startSync(doc) {
  const record = readSyncRecord();
  state.serverPhotos = validIds(doc ? doc.photos : record ? record.photos : []);
  loadState();
  if (sync.mode === "off") return;
  const local = sharedState();
  sync.known = Boolean(record || doc);
  sync.version = doc ? doc.version : record ? record.version : 0;
  sync.attempts = record ? record.attempts : [];
  // Sans suivi, des données présentes ici n'ont jamais été envoyées : on ne les remplace pas sans demander.
  sync.pending = record ? record.pending : hasValue(local);
  sync.sent = "";
  if (doc && doc.contenu) {
    const same = sameContent(doc.contenu, local);
    const upToDate = (record && record.version === doc.version) || isOwnAttempt(doc.contenu);
    if (sync.pending && !same && !upToDate) {
      sync.replace = window.confirm(UI_TEXT.syncConflict[state.lang]);
      if (!sync.replace) keepAbandoned();
    }
    if (same || !sync.pending || !(upToDate || sync.replace)) {
      loadState(doc.contenu);
      sync.sent = JSON.stringify(sharedState());
      sync.pending = false;
      sync.attempts = [];
      saveState(); // la copie locale doit suivre : c'est elle qu'on affiche, et qu'on renverrait, après une panne
    }
  } else if (!doc && !sync.pending) sync.sent = JSON.stringify(local);
  writeSyncRecord();
  pushShared(); // sans effet si le serveur a déjà la même chose
}

// Ce contenu est-il un de nos envois, dont la réponse s'est perdue (onglet fermé, délai dépassé) ?
const isOwnAttempt = (contenu) => sync.attempts.some((json) => sameContent(contenu, JSON.parse(json)));

// La version locale écartée lors d'un conflit n'est pas perdue : elle reste dans le navigateur, sous une clé à part.
function keepAbandoned() {
  try {
    storageBackend.setItem(CONFLICT_KEY, storageBackend.getItem(STORAGE_KEY) || "");
  } catch (err) {
    console.warn("Copie de la version locale impossible :", err);
  }
}

// Appelé à chaque enregistrement local.
function syncShared() {
  if (sync.mode === "off" || JSON.stringify(sharedState()) === sync.sent) return;
  if (!sync.pending) {
    sync.pending = true;
    writeSyncRecord();
  }
  pushShared();
}

// Un seul envoi à la fois ; ce qui change pendant un envoi part dans le suivant.
async function pushShared() {
  if (sync.mode === "off" || sync.busy) return;
  const json = JSON.stringify(sharedState());
  clearTimeout(sync.retry);
  if (json === sync.sent) return finishPush();
  sync.busy = true;
  sync.attempts = [...sync.attempts.filter((sent) => sent !== json), json].slice(-MAX_ATTEMPTS);
  writeSyncRecord();
  let again = false;
  try {
    const body = JSON.stringify({ version: sync.version, contenu: JSON.parse(json), remplace: sync.replace });
    const { version } = await callServer(API_CV, { method: "PUT", body, headers: { "Content-Type": "application/json" } });
    Object.assign(sync, { version, sent: json, mode: "on", known: true, attempts: [], replace: false });
    again = true;
  } catch (err) {
    if (err.status === 409) again = await resolveConflict(json);
    else setFailure(err);
  } finally {
    sync.busy = false;
  }
  if (again) return pushShared();
  scheduleRetry();
  showSyncStatus();
}

function setFailure(err) {
  console.warn("Échange avec le serveur impossible :", err);
  if (err.status === 404 && !sync.known) sync.mode = "off";
  else sync.mode = err.status >= 400 && err.status < 500 ? "refused" : "down";
}

// Après une panne, on réessaie. Un refus (4xx) ne changera pas tout seul : on attend la modification suivante.
function scheduleRetry() {
  clearTimeout(sync.retry);
  if (sync.mode === "down") sync.retry = setTimeout(() => (sync.pending ? pushShared() : refreshFromServer()), RETRY_DELAY_MS);
}

function finishPush() {
  if (sync.pending) {
    sync.pending = false;
    writeSyncRecord();
  }
  scheduleRetry();
  showSyncStatus();
}

// La version du serveur n'est pas celle qu'on croyait. Renvoie true s'il faut continuer l'envoi.
async function resolveConflict(json) {
  let doc;
  try {
    doc = await fetchServer();
  } catch (err) {
    setFailure(err);
    return false;
  }
  sync.mode = "on";
  sync.known = true;
  if (isOwnAttempt(doc.contenu)) { // notre propre envoi était arrivé : pas de conflit
    if (sameContent(doc.contenu, JSON.parse(json))) sync.sent = json;
    sync.version = doc.version;
    return true;
  }
  sync.replace = window.confirm(UI_TEXT.syncConflict[state.lang]);
  sync.version = doc.version;
  if (sync.replace) return true;
  keepAbandoned();
  applyServer(doc);
  return false;
}

// Remplace la partie partagée par celle du serveur, sans toucher à ce qui est propre au navigateur.
function applyServer(doc) {
  sync.version = doc.version;
  state.serverPhotos = validIds(doc.photos);
  applySaved({ ...fullState(), ...doc.contenu });
  if (!visiblePhotos().some((p) => p.id === state.photoChoice)) chooseFirstPhoto();
  sync.sent = JSON.stringify(sharedState());
  sync.pending = false;
  sync.attempts = [];
  writeSyncRecord();
  saveState();
  refreshAll();
}

// Retour sur l'onglet : on reprend ce qu'un autre appareil a pu changer, sauf pendant une saisie.
async function refreshFromServer() {
  const typing = () => Boolean(document.activeElement && document.activeElement.closest("[data-key], input[type=text], textarea"));
  if (document.visibilityState !== "visible" || sync.mode === "off" || sync.busy) return;
  if (sync.pending) return pushShared();
  if (typing()) return;
  const { version } = sync;
  const photos = state.serverPhotos;
  try {
    const doc = await fetchServer();
    sync.mode = "on";
    sync.known = true;
    // Si quelque chose est parti pendant l'attente, cette réponse est peut-être déjà périmée.
    const changed = sync.version !== version || state.serverPhotos !== photos;
    if (changed || sync.pending || sync.busy || typing()) return showSyncStatus();
    if (doc.contenu && (doc.version !== version || doc.photos.join() !== photos.join())) applyServer(doc);
  } catch (err) {
    setFailure(err);
    scheduleRetry();
  }
  showSyncStatus();
}

// L'état est écrit dans le bloc « Sauvegarde » ; une panne est aussi annoncée en haut du panneau, toujours visible.
let outageShown = false;
function showSyncStatus() {
  setSaveStatus(!state.saveFailed);
  if (syncFailed()) notify(syncStatusText(), true);
  else if (outageShown) notify("", false);
  outageShown = syncFailed();
}

function syncStatusText() {
  if (sync.mode === "down") return UI_TEXT.syncDown[state.lang];
  if (sync.mode === "refused") return UI_TEXT.syncRefused[state.lang];
  return (sync.pending ? UI_TEXT.syncSending : UI_TEXT.syncOk)[state.lang];
}

// --- Photos du serveur ---
const serverPhoto = (id, index) => ({
  id,
  server: true,
  src: API_PHOTOS + "/" + id + ".jpg",
  label: { fr: UI_TEXT.serverPhoto.fr.replace("{n}", String(index + 1)), en: UI_TEXT.serverPhoto.en.replace("{n}", String(index + 1)) },
});

// Envoie une photo recadrée (data URL JPEG) et la choisit. Décodée à la main : la CSP interdit fetch("data:…").
async function uploadPhoto(dataUrl) {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
  const { id, photos } = await callServer(API_PHOTOS, { method: "POST", body: bytes, headers: { "Content-Type": "image/jpeg" } });
  state.serverPhotos = validIds(photos);
  state.photoChoice = id;
  state.photo = null;
  writeSyncRecord();
}

async function deleteServerPhoto(id) {
  try {
    const { photos } = await callServer(API_PHOTOS + "/" + id + ".jpg", { method: "DELETE" });
    state.serverPhotos = validIds(photos);
  } catch (err) {
    if (err.status !== 404) throw err;
    state.serverPhotos = state.serverPhotos.filter((p) => p !== id); // déjà supprimée depuis un autre appareil
  }
  writeSyncRecord();
}
