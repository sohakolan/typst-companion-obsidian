const { Plugin } = require('obsidian');
const { keymap, EditorView } = require('@codemirror/view');
const { Prec } = require('@codemirror/state');

// Pour ajouter un snippet : une ligne { nom, type, code } dans la liste.
//   type 'inline' -> $…$     type 'bloc' -> $$…$$     type 'texte' -> inséré tel quel
//   tout autre type -> bloc de code de ce langage (rendu par Typst Mate)
//   <|> marque la position du curseur après insertion
const SNIPPETS = [
  // --- Équations ---
  { nom: 'Équation (bloc)', type: 'bloc', code: String.raw`<|>` },
  { nom: "Résolution d'équation (alignée)", type: 'bloc', code: String.raw`2x + 3 &= 7 \
2x &= 4 \
x &= 2` },
  { nom: "Système d'équations", type: 'bloc', code: String.raw`cases(x + y = 5, x - y = 1)` },
  { nom: 'Fonction définie par morceaux', type: 'bloc', code: String.raw`f(x) = cases(x^2 & "si" x >= 0, -x & "si" x < 0)` },

  // --- Analyse ---
  { nom: 'Limite', type: 'inline', code: String.raw`lim_(x -> +oo) f(x) = <|>` },
  { nom: 'Intégrale', type: 'bloc', code: String.raw`integral_a^b f(x) dif x = [F(x)]_a^b = F(b) - F(a)` },
  { nom: 'Somme', type: 'bloc', code: String.raw`sum_(k=0)^n k = (n(n+1))/2` },
  { nom: 'Suite définie par récurrence', type: 'bloc', code: String.raw`cases(u_0 = 1, u_(n+1) = 2u_n + 3)` },
  { nom: 'Raisonnement par récurrence (rédaction)', type: 'texte', code: String.raw`**Initialisation.** Pour $n = 0$ : <|>

**Hérédité.** Soit $n in NN$. Supposons $P(n)$ vraie ; montrons $P(n+1)$.

**Conclusion.** $P(0)$ est vraie et $P$ est héréditaire, donc $P(n)$ est vraie pour tout $n in NN$.` },

  // --- Géométrie ---
  { nom: 'Vecteur (coordonnées)', type: 'inline', code: String.raw`arrow(u) vec(1, 2, 3)` },
  { nom: 'Produit scalaire', type: 'bloc', code: String.raw`arrow(u) dot arrow(v) = x x' + y y' + z z'` },
  { nom: 'Représentation paramétrique de droite', type: 'bloc', code: String.raw`cases(x = 1 + 2t, y = 3 - t, z = 4t) quad t in RR` },
  { nom: 'Matrice', type: 'bloc', code: String.raw`mat(1, 2; 3, 4)` },

  // --- Probabilités ---
  { nom: 'Probabilité conditionnelle', type: 'bloc', code: String.raw`P_A (B) = (P(A inter B))/(P(A))` },
  { nom: 'Probabilités totales', type: 'bloc', code: String.raw`P(B) = P(A inter B) + P(overline(A) inter B)` },
  { nom: 'Loi binomiale', type: 'bloc', code: String.raw`P(X = k) = binom(n, k) p^k (1 - p)^(n - k)` },
  { nom: 'Arbre de probabilité', type: 'typst', code: String.raw`#import "@preview/probabilitree:0.1.3": proba-tree-short
#proba-tree-short(h: 2.5, v: 0.8, proba-position: "hybrid")[
  - $Omega$
    + 0,4
    - $A$
      + 0,3
      - $B$
      + 0,7
      - $overline(B)$
    + 0,6
    - $overline(A)$
      + 0,8
      - $B$
      + 0,2
      - $overline(B)$
]` },
  { nom: 'Loi de probabilité (tableau)', type: 'typst', code: String.raw`#table(
  columns: 4, align: center,
  $x_i$, [0], [1], [2],
  $P(X = x_i)$, [0,25], [0,5], [0,25],
)` },

  // --- Tableaux ---
  { nom: 'Tableau de signes', type: 'typst', code: String.raw`#import "@preview/functable:0.2.1": sign-table
#sign-table(
  factors: (
    (expr: $x - 1$, zeros: (1,), signs: ("-", "+")),
    (expr: $x + 2$, zeros: (-2,), signs: ("-", "+")),
  ),
  summary-label: $f(x)$,
)` },
  { nom: 'Tableau de variations', type: 'typst', code: String.raw`#import "@preview/functable:0.2.1": sign-table
#sign-table(
  signs: ("-", "+"),
  zeros: (2,),
  summary-label: $f'(x)$,
  variation: true,
  variation-label: $f(x)$,
  start-value: $+oo$,
  end-value: $+oo$,
  variation-values: ((at: 2, label: $-3$),),
)` },
  { nom: 'Tableau de valeurs', type: 'typst', code: String.raw`#import "@preview/functable:0.2.1": fun-table
#fun-table(
  x-values: (-2, -1, 0, 1, 2),
  rows: ((label: $f(x)$, fn: x => x * x - 1),),
)` },

  // --- Graphiques ---
  { nom: 'Courbe de fonction', type: 'typst', code: String.raw`#import "@preview/lilaq:0.5.0" as lq
#let f(x) = x * x - 2
#let xs = lq.linspace(-3, 3)
#lq.diagram(
  width: 8cm, height: 6cm,
  xaxis: (position: 0), yaxis: (position: 0),
  lq.plot(xs, xs.map(f), mark: none),
)` },
];

const CLOTURE = '```';

function rendre({ type, code }) {
  if (type === 'inline') return '$' + code + '$';
  if (type === 'bloc') return '$$\n' + code + '\n$$';
  if (type === 'texte') return code;
  return CLOTURE + type + '\n' + code + '\n' + CLOTURE;
}

function estCloture(doc, numero) {
  return doc.line(numero).text.trimStart().startsWith(CLOTURE);
}

// Vrai si la ligne est à l'intérieur d'un bloc de code (clôtures exclues).
function dansBloc(doc, numero) {
  let clotures = 0;
  for (let n = 1; n < numero; n++) if (estCloture(doc, n)) clotures++;
  return clotures % 2 === 1 && !estCloture(doc, numero);
}

// Fenêtre de suggestions ouverte (snippets et symboles de Typst Mate, ou Obsidian) : Tab et Entrée lui reviennent.
function suggestionOuverte() {
  return [...document.querySelectorAll('.typstmate-snippets, .typstmate-symbols, .suggestion-container')]
    .some((el) => el.style.display !== 'none');
}

// Les trois touches ci-dessous n'agissent que dans un bloc de code ; ailleurs elles renvoient false (comportement normal).

// Tab / Maj+Tab : indente ou désindente de 2 espaces les lignes sélectionnées.
function indenter(sens) {
  return (view) => {
    const { doc, selection } = view.state;
    const debut = doc.lineAt(selection.main.from).number;
    const fin = doc.lineAt(selection.main.to).number;
    if (suggestionOuverte() || !dansBloc(doc, debut)) return false;
    const changes = [];
    for (let n = debut; n <= fin; n++) {
      const ligne = doc.line(n);
      const retrait = ligne.text.match(/^ {0,2}/)[0].length;
      if (sens > 0) changes.push({ from: ligne.from, insert: '  ' });
      else if (retrait) changes.push({ from: ligne.from, to: ligne.from + retrait });
    }
    view.dispatch({ changes });
    return true;
  };
}

// Entrée : la nouvelle ligne reprend l'indentation de la ligne courante.
function entree(view) {
  const { doc, selection } = view.state;
  const { from, to } = selection.main;
  const ligne = doc.lineAt(from);
  if (suggestionOuverte() || !dansBloc(doc, ligne.number)) return false;
  const insert = '\n' + ligne.text.match(/^ */)[0];
  view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
  return true;
}

// Retour arrière au début d'une ligne non indentée : l'aligne sur la dernière ligne indentée au-dessus.
// Un second appui au même endroit laisse faire le retour arrière normal (fusion avec la ligne du dessus).
let dejaAlignee = -1;
function aligner(view) {
  const { doc, selection } = view.state;
  const ligne = doc.lineAt(selection.main.from);
  if (!selection.main.empty || selection.main.from !== ligne.from || ligne.text.startsWith(' ')) return false;
  if (!dansBloc(doc, ligne.number)) return false;
  if (dejaAlignee === ligne.from) {
    dejaAlignee = -1;
    return false;
  }
  for (let n = ligne.number - 1; n >= 1 && !estCloture(doc, n); n--) {
    const retrait = doc.line(n).text.match(/^ */)[0];
    if (!retrait) continue;
    dejaAlignee = ligne.from;
    view.dispatch({ changes: { from: ligne.from, insert: retrait }, selection: { anchor: ligne.from + retrait.length } });
    return true;
  }
  return false;
}

// Touche " dans le texte : guillemets français avec espaces insécables. Renvoie null dans le code et les maths,
// où le guillemet droit doit rester (chaînes Typst). `avant` est tout le texte de la note avant le curseur.
// shortcut: compte les $ et les clôtures pour savoir si on est dans des maths ou du code ; un $ isolé dans le texte
// (un prix) inverse la détection jusqu'au $ suivant, à remplacer par l'arbre syntaxique de l'éditeur si ça gêne.
function guillemets(avant, selection) {
  const ligne = avant.slice(avant.lastIndexOf('\n') + 1);
  const impair = (texte, motif) => (texte.match(motif) || []).length % 2 === 1;
  if (impair(avant, /^\s*```/gm) || impair(avant, /\$\$|\$/g) || impair(ligne, /`/g)) return null;
  if (selection) return '« ' + selection + ' »';
  return /(^|[\s(\[{'’-])$/.test(avant) ? '« ' : ' »';
}

// Vrai si une formule est ouverte et pas encore fermée sur la ligne, à gauche du curseur.
function formuleOuverte(avant) {
  return (avant.slice(avant.lastIndexOf('\n') + 1).match(/\$\$|\$/g) || []).length % 2 === 1;
}

// Touche $ : écrit la paire $$ avec le curseur au milieu. Renvoie le texte à insérer et où placer le curseur.
function dollars(avant, selection, apres) {
  if (selection) return { insert: '$' + selection + '$', curseur: selection.length + 2 };
  const ouverte = formuleOuverte(avant);
  // $|$ (le $ de gauche vient d'ouvrir la formule) : un second $ donne $$|$$
  const paireVide = ouverte && /(^|[^$])\$$/.test(avant) && /^\$([^$]|$)/.test(apres);
  if (paireVide) return { insert: '$$', curseur: 1 };
  if (apres.startsWith('$')) return { insert: '', curseur: 1 }; // passe par-dessus le $ fermant
  // $ seul : il ferme une formule ouverte (12.3%| -> 12.3%$), ou il s'ouvre devant du texte déjà écrit.
  if (ouverte || /^[\p{L}\p{N}]/u.test(apres)) return { insert: '$', curseur: 1 };
  return { insert: '$$', curseur: 1 };
}

module.exports = class TypstMathSnippet extends Plugin {
  onload() {
    // Prec.highest : passe avant Typst Mate, qui capture Tab dans les blocs Typst
    this.registerEditorExtension(Prec.highest(keymap.of([
      { key: 'Tab', run: indenter(1) },
      { key: 'Shift-Tab', run: indenter(-1) },
      { key: 'Enter', run: entree },
      { key: 'Backspace', run: aligner },
    ])));
    this.registerEditorExtension(Prec.highest(EditorView.inputHandler.of((view, from, to, text) => {
      const { doc } = view.state;
      const avant = doc.sliceString(0, from);
      const selection = doc.sliceString(from, to);
      let saisie = null;
      if (text === '$') saisie = dollars(avant, selection, doc.sliceString(to, to + 2));
      // L'éditeur d'Obsidian colore les formules comme du LaTeX, où % commente la fin de la ligne et avale le $ fermant.
      if (text === '%' && formuleOuverte(avant) && !avant.endsWith('\\')) saisie = { insert: '\\%', curseur: 2 };
      if (text === '"') {
        const insert = guillemets(avant, selection);
        if (insert !== null) saisie = { insert, curseur: insert.length };
      }
      if (!saisie) return false;
      view.dispatch({
        changes: { from, to, insert: saisie.insert },
        selection: { anchor: from + saisie.curseur },
        userEvent: 'input.type',
      });
      return true;
    })));
    for (const snippet of SNIPPETS) {
      this.addCommand({
        id: snippet.nom.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-'),
        name: snippet.nom,
        editorCallback: (editor) => {
          const texte = rendre(snippet);
          const debut = editor.posToOffset(editor.getCursor('from'));
          const curseur = texte.indexOf('<|>');
          editor.replaceSelection(texte.replace('<|>', ''));
          if (curseur >= 0) editor.setCursor(editor.offsetToPos(debut + curseur));
        },
      });
    }
  }
};
module.exports.SNIPPETS = SNIPPETS;
Object.assign(module.exports, { indenter, entree, aligner, guillemets, dollars, formuleOuverte });
