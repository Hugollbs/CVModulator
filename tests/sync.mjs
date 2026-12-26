// Tests de sync.js : plusieurs « appareils » (un contexte et un stockage chacun) face à un faux serveur en mémoire.
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";

const FILES = ["data.js", "i18n.js", "validate.js", "quality.js", "sync.js", "app.js"];
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };

function fakeServer() {
  const server = { version: 0, contenu: null, status: 200, loseReply: false, wait: null, replaced: 0 };
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
  server.fetch = async (url, options = {}) => {
    if (server.status === 0) throw new TypeError("réseau coupé");
    if (server.status !== 200) return reply({}, server.status);
    if (options.method === "PUT") {
      if (server.refusePut) return reply({}, 400);
      const { version, contenu, remplace } = JSON.parse(options.body);
      if (version !== server.version) return reply({}, 409);
      server.version += 1;
      server.contenu = contenu;
      if (remplace) server.replaced += 1;
      if (server.loseReply) throw new TypeError("réponse perdue");
      return reply({ version: server.version });
    }
    const copy = JSON.parse(JSON.stringify({ version: server.version, contenu: server.contenu, photos: [] }));
    if (server.wait) await server.wait;
    return reply(copy);
  };
  return server;
}

async function openTab(root, server, store, { overwrite = false } = {}) {
  const tab = { questions: 0 };
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  const context = vm.createContext({
    console: { ...console, warn: () => {} }, AbortSignal, Blob, fetch: server.fetch, setTimeout: () => 0, clearTimeout: () => {},
    window: { location: { protocol: "https:" }, localStorage, confirm: () => { tab.questions += 1; return overwrite; } },
  });
  FILES.forEach((file) => vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file }));
  tab.run = (code) => vm.runInContext(code, context);
  tab.run("refreshAll = () => {}; document = { visibilityState: 'visible', activeElement: null, getElementById: () => null, querySelector: () => null }");
  tab.github = () => tab.run("state.github");
  tab.edit = async (text) => { tab.run(`state.github = ${JSON.stringify(text)}; saveState()`); await settle(); };
  await tab.run("connectServer().then(startSync)");
  await settle();
  return tab;
}

function same(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${message} : ${JSON.stringify(actual)} au lieu de ${JSON.stringify(expected)}`);
}

const CASES = {
  "synchro : après une panne, un appareil ne renvoie pas une vieille copie": async (open, server) => {
    const [a, b] = [new Map(), new Map()];
    await (await open(b)).edit("ancien");
    await (await open(a)).edit("nouveau");
    await open(b); // B lit « nouveau » sans rien modifier
    server.status = 502;
    const tab = await open(b);
    same(tab.github(), "nouveau", "affiché pendant la panne");
  },
  "synchro : pendant une panne, la modification attend puis part": async (open, server) => {
    const store = new Map();
    const tab = await open(store);
    server.status = 0;
    await tab.edit("hors ligne");
    same(tab.run("[sync.mode, sync.pending]"), ["down", true], "état");
    server.status = 200;
    same((await open(store)).questions, 0, "questions");
    same(server.contenu.github, "hors ligne", "serveur");
  },
  "synchro : une réponse perdue n'est pas un conflit": async (open, server) => {
    const store = new Map();
    let tab = await open(store);
    server.loseReply = true;
    await tab.edit("un");
    server.loseReply = false;
    await tab.edit("deux"); // même onglet, version locale en retard
    same([tab.questions, server.contenu.github], [0, "deux"], "même onglet");
    server.loseReply = true;
    await tab.edit("trois");
    server.loseReply = false;
    tab = await open(store); // onglet fermé puis rouvert
    same([tab.questions, tab.github(), tab.run("sync.pending")], [0, "trois", false], "réouverture");
  },
  "synchro : vrai conflit, garder le serveur ou le remplacer": async (open, server) => {
    for (const overwrite of [false, true]) {
      const store = new Map();
      const [a, b] = [await open(store, { overwrite }), await open(new Map())];
      await b.edit("de B" + overwrite);
      await a.edit("de A" + overwrite);
      same([a.questions, server.contenu.github, a.github()], [1, ...Array(2).fill((overwrite ? "de A" : "de B") + overwrite)], "résultat");
      same(a.run("[sync.mode, sync.pending]"), ["on", false], "état");
      if (!overwrite) same(JSON.parse(store.get("cv-modulaire-conflit")).github !== undefined, true, "copie gardée");
    }
    same(server.replaced, 1, "écrasements archivés");
  },
  "synchro : une lecture en retard n'annule pas une modification": async (open, server) => {
    const tab = await open(new Map());
    await tab.edit("v1");
    let release;
    server.wait = new Promise((resolve) => { release = resolve; });
    const reading = tab.run("refreshFromServer()");
    await settle();
    server.wait = null;
    await tab.edit("v2");
    release();
    await reading;
    same([tab.github(), server.contenu.github], ["v2", "v2"], "local et serveur");
  },
  "synchro : des données locales jamais envoyées ne sont pas remplacées sans question": async (open, server) => {
    const store = new Map();
    server.status = 404;
    const local = await open(store);
    await local.edit("local");
    same([local.run("sync.mode"), store.has("cv-modulaire-sync-v1")], ["off", false], "sans serveur");
    server.status = 200;
    await (await open(new Map())).edit("autre");
    same((await open(store)).questions, 1, "questions");
  },
  "synchro : coupure au premier passage, puis hébergement sans service": async (open, server) => {
    server.status = 0;
    const tab = await open(new Map());
    same(tab.run("sync.mode"), "down", "coupure");
    server.status = 404;
    await tab.edit("x");
    same(tab.run("sync.mode"), "off", "404");
  },
  "synchro : tout l'état passe d'un appareil à l'autre, profils compris": async (open, server) => {
    const [mac, phone] = [await open(new Map()), await open(new Map())];
    mac.run("state.lang = 'en'; state.checked = new Set(['summary']); state.onePage = true; state.configs.push({ name: 'Stage', data: snapshot() }); saveConfigs(); saveState()");
    await settle();
    await phone.run("refreshFromServer()");
    const seen = "[state.lang, [...state.checked], state.onePage, state.configs.map((c) => c.name)]";
    same(phone.run(seen), ["en", ["summary"], true, ["Stage"]], "téléphone");
    phone.run("state.configs = []; saveConfigs()");
    await settle();
    await mac.run("refreshFromServer()");
    same([mac.run("state.configs.length"), mac.questions, phone.questions], [0, 0, 0], "profil supprimé partout");
  },
  "synchro : les profils créés avec l'ancienne version sont repris de chaque navigateur, une seule fois": async (open, server) => {
    // Ce que laissait l'ancienne version : 6 champs sur le serveur, profils et sélection dans chaque navigateur.
    const old = { custom: [], deleted: [], edits: { fr: {}, en: {} }, profileEdits: {}, identity: {}, github: "github.com/serveur" };
    Object.assign(server, { version: 4, contenu: old });
    const profile = (name, checked) => ({ name, data: { lang: "fr", checked } });
    const browser = (...profiles) => new Map([
      ["cv-modulaire-v2", JSON.stringify({ ...old, github: "", lang: "fr", checked: ["summary"] })],
      ["cv-modulaire-configs-v1", JSON.stringify(profiles)],
      ["cv-modulaire-sync-v1", JSON.stringify({ version: 4, pending: false, photos: [] })],
    ]);
    const names = (tab) => tab.run("state.configs.map((c) => c.name)");
    const macStore = browser(profile("Stage", ["summary"]), profile("Job", []));
    const mac = await open(macStore);
    same([mac.github(), mac.run("[...state.checked]")], ["github.com/serveur", ["summary"]], "Mac");
    same(server.contenu.configs.map((c) => c.name), ["Stage", "Job"], "serveur après le Mac");
    const phone = await open(browser(profile("Stage", []), profile("Job", []), profile("Tel", [])));
    same(names(phone), ["Stage", "Job", "Stage (2)", "Tel"], "téléphone");
    same(server.contenu.configs.length, 4, "serveur après le téléphone");
    phone.run("state.configs = state.configs.filter((c) => c.name !== 'Job'); saveConfigs()");
    await settle();
    const again = await open(macStore);
    same(names(again), ["Stage", "Stage (2)", "Tel"], "un profil supprimé ne revient pas");
    same([mac.questions, phone.questions, again.questions], [0, 0, 0], "questions");
  },
  "synchro : deux navigateurs migrent en même temps, aucun profil perdu quelle que soit la réponse": async (open, server) => {
    for (const overwrite of [false, true]) {
      Object.assign(server, { version: 4, contenu: { custom: [], deleted: [], edits: {}, profileEdits: {}, identity: {}, github: "" }, status: 200 });
      const browser = (name) => new Map([
        ["cv-modulaire-configs-v1", JSON.stringify([{ name, data: { lang: "fr", checked: [] } }])],
        ["cv-modulaire-sync-v1", JSON.stringify({ version: 4, pending: false, photos: [] })],
      ]);
      let release;
      server.wait = new Promise((resolve) => { release = resolve; });
      const opening = [open(browser("A"), { overwrite }), open(browser("B"), { overwrite })];
      await settle();
      server.wait = null;
      release();
      await Promise.all(opening);
      await settle();
      same(server.contenu.configs.map((c) => c.name).sort(), ["A", "B"], "profils, écraser = " + overwrite);
    }
  },
  "synchro : un envoi de migration raté est repris, même si un autre navigateur a migré entre-temps": async (open, server) => {
    Object.assign(server, { version: 4, contenu: { custom: [], deleted: [], edits: {}, profileEdits: {}, identity: {}, github: "" } });
    const browser = (name) => new Map([["cv-modulaire-configs-v1", JSON.stringify([{ name, data: { lang: "fr", checked: [] } }])], ["cv-modulaire-sync-v1", JSON.stringify({ version: 4, pending: false, photos: [] })]]);
    const store = browser("A");
    server.refusePut = true;
    await open(store);
    server.refusePut = false;
    await open(browser("B"));
    await open(store);
    same(server.contenu.configs.map((c) => c.name).sort(), ["A", "B"], "profils");
  },
  "synchro : trois variantes d'un même nom, et une liste pleine, ne perdent rien": async (open) => {
    const store = new Map();
    const tab = await open(store);
    const add = (checked) => tab.run(`addMissingProfiles([{ name: "Stage", data: { checked: ${JSON.stringify(checked)} } }])`);
    [["a"], ["b"], ["c"], ["b"]].forEach(add);
    same(tab.run("state.configs.map((c) => c.name)"), ["Stage", "Stage (2)", "Stage (3)"], "noms");
    tab.run("while (state.configs.length < MAX_CONFIGS) state.configs.push({ name: 'P' + state.configs.length, data: {} })");
    add(["d"]);
    same(JSON.parse(store.get("cv-modulaire-profils-en-trop")).map((c) => c.data.checked), [["d"]], "mis de côté");
  },
  "synchro : première ouverture pendant une panne, les profils du navigateur ne sont pas perdus": async (open, server) => {
    await (await open(new Map())).edit("serveur");
    const store = new Map([["cv-modulaire-configs-v1", JSON.stringify([{ name: "Local", data: { lang: "fr", checked: [] } }])]]);
    server.status = 502;
    const tab = await open(store);
    server.status = 200;
    await tab.run("refreshFromServer()");
    await settle();
    same([tab.github(), tab.run("state.configs.length"), server.contenu.configs.length], ["serveur", 1, 1], "après la panne");
  },
  "synchro : un refus du serveur est signalé et n'efface rien": async (open, server) => {
    const tab = await open(new Map());
    server.status = 413;
    await tab.edit("trop gros");
    same([tab.run("sync.mode"), tab.run("sync.pending"), tab.github()], ["refused", true, "trop gros"], "état");
  },
};

export async function runSyncTests(root) {
  const results = [];
  for (const [name, check] of Object.entries(CASES)) {
    try {
      const server = fakeServer();
      await check((store, options) => openTab(root, server, store, options), server);
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
    }
  }
  return results;
}
