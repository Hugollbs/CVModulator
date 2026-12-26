// Lance les tests en ligne de commande, sans paquet : `node tests/run.mjs`.
// Les scripts de l'application sont des scripts classiques (pas des modules) : on les charge dans un même
// contexte `vm`, ce qui reproduit le fonctionnement du navigateur (variables globales partagées).
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSyncTests } from "./sync.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const silent = { ...console, warn: () => {} }; // les avertissements attendus (données corrompues) ne servent à rien ici
const context = vm.createContext({ console: silent, setTimeout, clearTimeout });

for (const file of ["data.js", "i18n.js", "validate.js", "quality.js", "sync.js", "app.js", "tests/cases.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}

const results = [...vm.runInContext("runTests()", context), ...(await runSyncTests(root))];
// Chaque élément vide de la page qui a un id de libellé doit recevoir son texte dans app.js, et inversement.
// Sauf les zones de message, remplies seulement quand il y a quelque chose à dire.
const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const inPage = [...page.matchAll(/<(?:p|button|summary|h2)[^>]* id="([^"]+)"[^>]*><\/(?:p|button|summary|h2)>/g)].map((m) => m[1]).filter((id) => !["notice", "save-status", "fit-warning"].includes(id));
const inApp = [...app.matchAll(/setText\("([^"]+)"/g)].map((m) => m[1]);
const missing = [...inPage.filter((id) => !app.includes(`"${id}"`) || !inApp.includes(id)), ...inApp.filter((id) => !page.includes(`id="${id}"`))];
results.push({ name: "chaque libellé de la page reçoit un texte", ok: missing.length === 0, error: missing.join(", ") });

for (const r of results) console.log((r.ok ? "ok    " : "ÉCHEC ") + r.name + (r.ok ? "" : "\n    " + r.error));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} tests réussis`);
process.exit(failed === 0 ? 0 : 1);
