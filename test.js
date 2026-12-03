// Compile chaque snippet avec Typst pour vérifier qu'il est valide.
// Usage : node test.js [dossier-de-paquets-locaux]   (ex. le dossier packages de Typst Mate)
const Module = require('module');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const charger = Module._load;
Module._load = (nom, ...reste) =>
  (nom === 'obsidian' || nom.startsWith('@codemirror/') ? { Plugin: class {} } : charger(nom, ...reste));
const { SNIPPETS, indenter, entree, aligner, guillemets, dollars, formuleOuverte } = require('./main.js');
const assert = require('assert');

let fenetres = []; // faux document : fenêtres de suggestions présentes
global.document = { querySelectorAll: () => fenetres };

// Touches dans un bloc de code : faux éditeur minimal, curseur à la colonne donnée de la ligne donnée
function taper(touche, lignes, numero, colonne = 0) {
  const debuts = lignes.map((_, i) => lignes.slice(0, i).join('\n').length + (i ? 1 : 0));
  const line = (n) => ({ number: n, from: debuts[n - 1], text: lignes[n - 1] });
  const pos = debuts[numero - 1] + colonne;
  let transaction = null;
  const traite = touche({
    state: { doc: { line, lineAt: () => line(numero) }, selection: { main: { from: pos, to: pos, empty: true } } },
    dispatch: (t) => { transaction = t; },
  });
  return { traite, changes: transaction && transaction.changes };
}
//            1        2           3        4           5     6      7
const note = ['texte', '```arbre', '- $A$', '  + 0,4', '', '- B', '```', 'suite'];
assert.deepStrictEqual(taper(indenter(1), note, 3), { traite: true, changes: [{ from: 15, insert: '  ' }] });
assert.deepStrictEqual(taper(indenter(-1), note, 4), { traite: true, changes: [{ from: 21, to: 23 }] });
assert.deepStrictEqual(taper(entree, note, 4, 7), { traite: true, changes: { from: 28, to: 28, insert: '\n  ' } });
assert.deepStrictEqual(taper(aligner, note, 5), { traite: true, changes: { from: 29, insert: '  ' } }); // ligne vide
assert.deepStrictEqual(taper(aligner, note, 6), { traite: true, changes: { from: 30, insert: '  ' } }); // ligne non indentée
assert.strictEqual(taper(aligner, note, 6).traite, false); // second appui au même endroit : fusion normale
assert.strictEqual(taper(aligner, note, 6).traite, true); // puis de nouveau alignement
assert.strictEqual(taper(aligner, note, 3).traite, false); // rien d'indenté au-dessus
assert.strictEqual(taper(aligner, note, 4).traite, false); // déjà indentée
assert.strictEqual(taper(aligner, note, 6, 1).traite, false); // curseur pas en début de ligne
for (const touche of [indenter(1), entree, aligner]) {
  for (const hors of [1, 7, 8]) assert.strictEqual(taper(touche, note, hors).traite, false); // avant, clôture, après
}
fenetres = [{ style: { display: 'none' } }, { style: { display: 'block' } }]; // suggestions Typst Mate ouvertes
for (const touche of [indenter(1), entree]) assert.strictEqual(taper(touche, note, 4).traite, false);
fenetres = [{ style: { display: 'none' } }]; // fermées
assert.strictEqual(taper(entree, note, 4).traite, true);
console.log('ok     Tab, Maj+Tab, Entrée et Retour arrière dans un bloc de code');

assert.strictEqual(guillemets('', ''), '« '); // début de note
assert.strictEqual(guillemets('Il dit ', ''), '« '); // après une espace : ouvrant
assert.strictEqual(guillemets('Il dit « oui', ''), ' »'); // après un mot : fermant
assert.strictEqual(guillemets('Il dit ', 'oui'), '« oui »'); // sélection entourée
assert.strictEqual(guillemets('Soit $x = 1$ et ', ''), '« '); // après des maths fermées
assert.strictEqual(guillemets('Soit $f(x) = cases(x ', ''), null); // dans des maths en ligne
assert.strictEqual(guillemets('$$\nf(x) ', ''), null); // dans des maths en bloc
assert.strictEqual(guillemets('```typst\n#import ', ''), null); // dans un bloc de code
assert.strictEqual(guillemets('```typst\n#f()\n```\nPuis ', ''), '« '); // après un bloc de code
assert.strictEqual(guillemets('le code `print(', ''), null); // dans du code en ligne
console.log('ok     Guillemets français');

assert.deepStrictEqual(dollars('Soit ', '', ''), { insert: '$$', curseur: 1 }); // $ -> $|$
assert.deepStrictEqual(dollars('Soit $', '', '$ et'), { insert: '$$', curseur: 1 }); // $|$ -> $$|$$
assert.deepStrictEqual(dollars('Soit $x', '', '$ et'), { insert: '', curseur: 1 }); // $x|$ -> $x$|
assert.deepStrictEqual(dollars('$$x', '', '$$'), { insert: '', curseur: 1 }); // $$x|$$ -> $$x$|$
assert.deepStrictEqual(dollars('$$x$', '', '$'), { insert: '', curseur: 1 }); // $$x$|$ -> $$x$$|
assert.deepStrictEqual(dollars('vaut $12.3%', '', ''), { insert: '$', curseur: 1 }); // ferme une formule ouverte
assert.deepStrictEqual(dollars('vaut $12.3%', '', ' du total'), { insert: '$', curseur: 1 });
assert.deepStrictEqual(dollars('vaut ', '', '12.3% du total'), { insert: '$', curseur: 1 }); // ouvre devant du texte existant
assert.deepStrictEqual(dollars('$a$ puis\nvaut ', '', ''), { insert: '$$', curseur: 1 }); // formules fermées avant : paire
assert.deepStrictEqual(dollars('Soit ', 'x^2', ''), { insert: '$x^2$', curseur: 5 }); // sélection entourée
assert.strictEqual(formuleOuverte('vaut $11.25'), true); // % devient \% ici
assert.strictEqual(formuleOuverte('vaut $x$ soit 5 '), false); // % normal dans le texte
assert.strictEqual(formuleOuverte('$a\nligne suivante '), false);
console.log('ok     Paire de $ et % dans une formule');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'typst-math-snippet-'));
const paquets = process.argv[2] ? ['--package-path', process.argv[2]] : [];
let echecs = 0;

for (const { nom, type, code } of SNIPPETS) {
  if (type === 'texte') continue;
  const corps = code.replace('<|>', 'x');
  const source = '#set page(width: auto, height: auto, margin: 5pt)\n'
    + (type === 'inline' ? `$${corps}$` : type === 'bloc' ? `$ ${corps} $` : corps);
  const fichier = path.join(tmp, 'snippet.typ');
  fs.writeFileSync(fichier, source);
  try {
    execFileSync('typst', ['compile', ...paquets, fichier, path.join(tmp, 'snippet.pdf')], { stdio: 'pipe' });
    console.log('ok    ', nom);
  } catch (erreur) {
    echecs++;
    console.log('ÉCHEC ', nom, '\n' + erreur.stderr);
  }
}
process.exit(echecs ? 1 : 0);
