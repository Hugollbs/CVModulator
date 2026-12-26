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
    console: { ...console, warn: () => {} }, AbortSignal, fetch: server.fetch, setTimeout: () => 0, clearTimeout: () => {},
    window: { location: { protocol: "https:" }, localStorage, confirm: () => { tab.questions += 1; return overwrite; } },
  });
  FILES.forEach((file) => vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file }));
  tab.run = (code) => vm.runInContext(code, context);
  tab.run("refreshAll = () => {}; document = { visibilityState: 'visible', activeElement: null, getElementById: () => null }");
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
