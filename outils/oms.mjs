// Clea & Nous — repères de croissance de l'OMS (filles, par jour, de 0 à 2 ans).
//
//   node outils/oms.mjs          lit les tables officielles, les contrôle, écrit js/oms-filles.js
//   node outils/oms.mjs --pdf    prend aussi les PDF de l'OMS et en extrait le texte (il faut pdftotext,
//                                de Poppler) : tests/calc-oms.test.js compare les deux
//
// Les fichiers d'origine (Excel, PDF, texte des PDF) sont gardés dans outils/oms-sources/, IGNORÉ PAR GIT :
// ils ne sont jamais publiés. Absents, ils sont téléchargés de nouveau.
//
// Outil de développement, jamais chargé par l'app. Aucune valeur n'est tapée à la main. Source :
// Organisation mondiale de la santé, « WHO child growth standards », methods and development :
// - length/height-for-age, weight-for-age…, 2006 : https://www.who.int/publications/i/item/924154693X
// - head circumference-for-age…, 2007 : https://www.who.int/publications/i/item/9789241547185
// Tables « Expanded tables », z-scores, girls : https://www.who.int/tools/child-growth-standards/standards
// L'empreinte de chaque fichier est notée ici : si l'OMS en publie un autre, le script s'arrête et le dit
// (relire le nouveau, changer l'empreinte et la date CONSULTE).

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const BASE = 'https://cdn.who.int/media/docs/default-source/child-growth/child-growth-standards/indicators/';
const CONSULTE = '29 décembre 2026';
const LAST_DAY = 730; // au jour 731, l'OMS passe de la taille couchée à la taille debout (0,7 cm de moins)
const LINES = [['-2', 'SD2neg', -2], ['-1', 'SD1neg', -1], ['M', 'SD0', 0], ['+1', 'SD1', 1], ['+2', 'SD2', 2]];

const TABLES = {
  poids: { file: 'weight-for-age/expanded-tables/wfa-girls-zscore-expanded-tables.xlsx', sheet: 'WFA_girls_z_exp', sha256: 'ee3ae12cb96c6c5541cdf43665c03ce6c984f877859a183a5f6104eb06a49a6e' },
  taille: { file: 'length-height-for-age/expandable-tables/lhfa-girls-zscore-expanded-tables.xlsx', sheet: 'LFA_girls_z_exp', sha256: '6aa2876319449a6b1f4d825848128902114ff53c67b92b86a0c5140846013059' },
  perimetre: { file: 'head-circumference-for-age/expanded-tables/hcfa-girls-zscore-expanded-tables.xlsx', sheet: 'HCFA_girls_z_exp', sha256: '8eec3770d1027ce1b3b96a7b89fd1e77070558a7791b17b4462cda8a813324a3' },
};
const PDFS = {
  'poids-semaines': { file: 'weight-for-age/wfa-girls-0-13-zscores.pdf', sha256: '2f3ee705323f9560d0fffea807b2fedd21f1f3fcf7fe6c3f83da9f10c2dde1a8' },
  'poids-mois': { file: 'weight-for-age/wfa-girls-0-5-zscores.pdf', sha256: '2ecadc34b59b330930cb228cb0ce46f243c400ca702dcf618ac010249cbf1df9' },
  'taille-semaines': { file: 'length-height-for-age/lfa_girls_0_13_zscores.pdf', sha256: '1a47fd0783c2d43b8bd51b3afab0c2bcc033b5be6f59d35a6f2956e72f101378' },
  'taille-mois': { file: 'length-height-for-age/lfa_girls_0_2_zscores.pdf', sha256: 'a5895dcfacfc6de97515860e89456a01680ccd6e626f371dc8c59c23f0a96446' },
  'perimetre-semaines': { file: 'head-circumference-for-age/hcfa_girls_0_13_zscores.pdf', sha256: '7e97efc65d8bee3afb4e3904b22a36268cc54a40c50a65303a7cc2c66698782b' },
  'perimetre-mois': { file: 'head-circumference-for-age/hcfa_girls_0_5_zscores.pdf', sha256: '647c885089c95dbc0d20f827e0ae8e1608dfd219ac9c0e356bddc5b00bb510bb' },
};

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const SOURCES = root('outils/oms-sources/');
const fail = (message) => { throw new Error(message); };

/** Le fichier gardé sur ce PC, sinon celui de l'OMS ; son empreinte est vérifiée dans les deux cas. */
async function source({ file, sha256 }) {
  const path = SOURCES + basename(file);
  const kept = existsSync(path);
  let buf;
  if (kept) buf = readFileSync(path);
  else {
    const res = await fetch(BASE + file);
    if (!res.ok) fail(`${file} : réponse ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  }
  const got = createHash('sha256').update(buf).digest('hex');
  if (got !== sha256) fail(`${kept ? path : BASE + file} n'est pas le fichier attendu (empreinte ${got}) : à relire avant de mettre à jour`);
  if (!kept) writeFileSync(path, buf);
  return buf;
}
mkdirSync(SOURCES, { recursive: true });

// ---------- lecture d'un .xlsx (un zip de fichiers XML), sans dépendance ----------

function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) fail('fichier .xlsx illisible');
  const files = {};
  let at = buf.readUInt32LE(end + 16);
  for (let k = buf.readUInt16LE(end + 10); k > 0; k--) {
    const [method, size, local] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt32LE(at + 42)];
    const [name, extra, comment] = [28, 30, 32].map((o) => buf.readUInt16LE(at + o));
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files[buf.toString('utf8', at + 46, at + 46 + name)] = () => (method === 0 ? raw : inflateRawSync(raw)).toString('utf8');
    at += 46 + name + extra + comment;
  }
  return files;
}

/** Les lignes de la première feuille, en objets : { Day: 0, L: 0.3809, M: 3.2322, … }. */
function readTable(buf, sheet) {
  const files = unzip(buf);
  const names = [...files['xl/workbook.xml']().matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) => m[1]);
  if (names[0] !== sheet) fail(`feuille « ${names[0]} » au lieu de « ${sheet} »`);
  const shared = [...files['xl/sharedStrings.xml']().matchAll(/<si>([\s\S]*?)<\/si>/g)]
    .map((m) => [...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => t[1]).join(''));
  const rows = [...files['xl/worksheets/sheet1.xml']().matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
    const cells = {};
    for (const [, col, attrs, inner] of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = /<v>([^<]*)<\/v>/.exec(inner || '')?.[1];
      if (v != null) cells[col] = / t="s"/.test(attrs) ? shared[Number(v)] : Number(v);
    }
    return cells;
  });
  const [head, ...body] = rows;
  return body.map((cells) => Object.fromEntries(Object.entries(head).map(([col, name]) => [name, cells[col]])));
}

// ---------- contrôles, puis écriture ----------

/** Un jour par ligne, valeurs croissantes d'une ligne à l'autre, et la formule de l'OMS (L, M, S) redonne chaque valeur. */
function check(kind, rows) {
  rows.forEach((r, day) => {
    if (r.Day !== day) fail(`${kind} : jour ${r.Day} à la place du jour ${day}`);
    LINES.forEach(([name, col, z], i) => {
      const lms = r.L === 0 ? r.M * Math.exp(r.S * z) : r.M * (1 + r.L * r.S * z) ** (1 / r.L);
      if (!(Math.abs(lms - r[col]) < 0.0025)) fail(`${kind}, jour ${day}, ligne ${name} : ${r[col]} dans la table, ${lms.toFixed(4)} par la formule`);
      if (i && !(r[col] > r[LINES[i - 1][1]])) fail(`${kind}, jour ${day} : lignes dans le désordre`);
    });
  });
  if (rows.length !== LAST_DAY + 1) fail(`${kind} : ${rows.length} jours`);
}

const out = {};
for (const [kind, t] of Object.entries(TABLES)) {
  const rows = readTable(await source(t), t.sheet).slice(0, LAST_DAY + 1);
  check(kind, rows);
  // 3 décimales dans la table (kg ou cm) : en entiers, sans rien arrondir.
  out[kind] = Object.fromEntries(LINES.map(([name, col]) => [name, rows.map((r) => {
    const v = Math.round(r[col] * 1000);
    if (Math.abs(v - r[col] * 1000) > 1e-6) fail(`${kind}, jour ${r.Day} : plus de 3 décimales`);
    return v;
  })]));
  console.log(`${kind} : ${rows.length} jours, 5 lignes, formule vérifiée`);
}

writeFileSync(root('js/oms-filles.js'), `// Repères de croissance de l'OMS : filles, par jour, de 0 à ${LAST_DAY} jours (2 ans).
// FICHIER PRODUIT PAR outils/oms.mjs, à partir des tables officielles : ne rien y changer à la main.
// Source : Organisation mondiale de la santé (OMS), consultée le ${CONSULTE} :
// - poids et taille : « WHO child growth standards: length/height-for-age, weight-for-age, weight-for-length,
//   weight-for-height and body mass index-for-age: methods and development », 2006,
//   https://www.who.int/publications/i/item/924154693X
// - périmètre crânien : « WHO child growth standards: head circumference-for-age, arm circumference-for-age,
//   triceps skinfold-for-age and subscapular skinfold-for-age: methods and development », 2007,
//   https://www.who.int/publications/i/item/9789241547185
// - tables par jour (« Expanded tables », z-scores, girls) :
//   https://www.who.int/tools/child-growth-standards/standards
// Valeurs reprises telles quelles. Cette app n'est ni faite ni approuvée par l'OMS.
// Une valeur par jour (indice 0 : la naissance). poids en grammes, taille et perimetre en millièmes de cm.
// Lignes : M, la médiane, et −2, −1, +1, +2 écarts-types.
export const OMS_LAST_DAY = ${LAST_DAY};
export const OMS_FILLES = {
${Object.entries(out).map(([kind, lines]) => `  ${kind}: {\n${Object.entries(lines).map(([name, v]) => `    '${name}': [${v.join(',')}],`).join('\n')}\n  },`).join('\n')}
};
`);
console.log('js/oms-filles.js écrit');

if (process.argv.includes('--pdf')) {
  for (const [name, pdf] of Object.entries(PDFS)) {
    await source(pdf);
    execFileSync('pdftotext', ['-raw', '-enc', 'UTF-8', SOURCES + basename(pdf.file), `${SOURCES}${name}.txt`]);
    console.log(`outils/oms-sources/${name}.txt écrit`);
  }
}
