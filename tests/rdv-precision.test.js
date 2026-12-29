// Clea & Nous — v38 : le nom d'un RDV « autre » (data.precision). La même règle à trois endroits : l'app
// (calc.js), l'abonnement (functions/calendrier) et la base (private.rdv_titre, notifications). Et un texte
// libre dans un fichier de calendrier : échappé, replié, il n'ajoute jamais de RDV.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { feed } from '../supabase/functions/calendrier/traitement.js';
import {
  rdvTitle, rdvName, rdvHeading, cleanPrecision, describeEvent, agendaTitle, buildIcs, icsText, icsFold, icsFileName,
  googleCalendarUrl, androidCalendarIntent, buildExport, RDV_PRECISION_MAX,
} from '../js/calc.js';

const ID = '0b7e1c9a-1111-4222-8333-444455556666';
const DEBUT = '2026-12-30T16:15:00Z';
const event = (data) => ({ id: ID, type: 'rdv', started_at: DEBUT, data });
const served = (data) => feed([{ id: ID, debut: DEBUT, modifie: DEBUT, ...data }]);
/** Lecture d'un fichier de calendrier comme le ferait un agenda : déplier, couper, enlever l'échappement. */
const unfolded = (ics) => ics.replace(/\r\n /g, '').split('\r\n').slice(0, -1);
const unescaped = (s) => s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
const summary = (ics) => { const l = unfolded(ics).filter((x) => x.startsWith('SUMMARY:')); assert.equal(l.length, 1); return unescaped(l[0].slice(8)); };

// [ce qui est écrit, le titre affiché] : repris tels quels dans l'essai à blanc et verif_rls (private.rdv_titre).
const CASES = [
  [undefined, 'Rendez-vous'], ['', 'Rendez-vous'], ['   ', 'Rendez-vous'],
  ['ostéopathe', 'RDV ostéopathe'], ['  ostéopathe ', 'RDV ostéopathe'], ['ORL', 'RDV ORL'], ['Dr Martin', 'RDV Dr Martin'],
  ['RDV ostéopathe', 'RDV ostéopathe'], ['rdv ostéopathe', 'RDV ostéopathe'], ['RDV : ostéopathe', 'RDV ostéopathe'], ['Rdv - ostéopathe', 'RDV ostéopathe'],
  ['rendez-vous ostéopathe', 'RDV ostéopathe'], ['Rendez vous ostéopathe', 'RDV ostéopathe'], ['RDV', 'Rendez-vous'], ['rendez-vous', 'Rendez-vous'],
  ['rdvostéo', 'RDV rdvostéo'], ['chez RDV Santé', 'RDV chez RDV Santé'], ['écho 👶🏽 hanches', 'RDV écho 👶🏽 hanches'],
];

describe('titre d\'un RDV', () => {
  test('« RDV ostéopathe », sans doubler « RDV » ; vide : « Rendez-vous » ; app et abonnement d\'accord', () => {
    for (const [precision, want] of CASES) {
      assert.equal(rdvTitle({ categorie: 'autre', precision }), want, JSON.stringify(precision));
      assert.equal(summary(served({ categorie: 'autre', precision })), want, `abonnement ${JSON.stringify(precision)}`);
    }
  });

  test('la base a la même règle : les mêmes expressions dans les trois', () => {
    const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    const rule = '^(rdv|rendez[- ]vous)([ :-]+|$)';
    const sql = read('supabase/migrations/_proposition/20261230_rdv_precision.sql').match(/function private\.rdv_titre[\s\S]*?\$\$;/)[0];
    assert.ok(sql.includes(`'${rule}', '', 'i'`));
    for (const f of ['js/calc.js', 'supabase/functions/calendrier/traitement.js']) assert.equal(read(f).split(`/${rule}/i`).length, 2, f);
  });

  test('les autres catégories ne changent pas, même avec une précision restée là (téléphone pas à jour)', () => {
    for (const [categorie, want] of [['pediatre', 'RDV pédiatre'], ['pmi', 'RDV PMI'], ['vaccin', 'RDV vaccin'], ['inconnue', 'Rendez-vous'], [null, 'Rendez-vous']]) {
      const data = { categorie, precision: 'ostéopathe' };
      assert.equal(rdvTitle(data), want);
      assert.equal(summary(served(data)), want);
    }
  });

  test('dans l\'app : journée, listes, un seul RDV vers l\'agenda, export', () => {
    const osteo = event({ categorie: 'autre', precision: 'ostéopathe', notes: 'Étage 2' });
    assert.deepEqual(describeEvent(osteo, Date.parse(DEBUT)), { title: 'RDV ostéopathe', detail: 'Étage 2' });
    assert.equal(describeEvent(event({ categorie: 'autre' }), 0).title, 'Rendez-vous');
    assert.deepEqual([rdvName(osteo.data), rdvHeading(osteo.data), rdvHeading({ categorie: 'autre' }), rdvHeading({ categorie: 'pmi' })],
      ['ostéopathe', 'Ostéopathe', 'Rendez-vous', 'PMI']);
    assert.equal(agendaTitle(osteo, 'Cléa'), 'Cléa · RDV ostéopathe');
    assert.equal(agendaTitle(event({ categorie: 'autre' }), 'Cléa'), 'Cléa · rendez-vous');
    assert.equal(new URL(googleCalendarUrl(osteo, 'Cléa')).searchParams.get('text'), 'Cléa · RDV ostéopathe');
    assert.ok(androidCalendarIntent(osteo, 'Cléa').includes(`S.title=${encodeURIComponent('Cléa · RDV ostéopathe')};`));
    assert.equal(icsFileName(osteo), 'rdv-osteopathe-2026-12-30.ics');
    assert.equal(icsFileName(event({ categorie: 'autre', precision: '👶' })), 'rdv-autre-2026-12-30.ics');
    assert.deepEqual(buildExport({ events: [osteo], nowMs: 0 }).saisies[0].data, osteo.data);
  });

  test('enregistré sur une seule ligne, 60 caractères au plus, sans couper un émoji', () => {
    assert.equal(cleanPrecision(' ostéo\r\npathe\u2028\t du\u00a0 port\u0007 '), 'ostéo pathe du port');
    const long = cleanPrecision('👶'.repeat(70));
    assert.equal(long, '👶'.repeat(RDV_PRECISION_MAX));
    assert.equal(cleanPrecision(null), '');
  });

  test('tout ce que la base refuse, et toute espace insécable, devient une espace simple ; rien aux deux bouts', () => {
    // Les caractères refusés par events_sante_check, un par un (U+0000 compris : interdit en JSON pour Postgres).
    const refused = [[0x00, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029]].flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
    const spaces = [0x20, 0xa0, 0x2007, 0x202f, 0x3000, 0xfeff]; // insécable, chiffre, fine, idéographique, BOM
    for (const code of [...refused, ...spaces]) {
      const c = String.fromCodePoint(code);
      assert.equal(cleanPrecision(`${c}ostéo${c}${c}pathe${c}`), 'ostéo pathe', `U+${code.toString(16)}`);
    }
    // Rien d'autre qu'une espace, ou un texte coupé juste après une espace.
    assert.equal(cleanPrecision('\t\u00a0\r\n'), '');
    assert.equal(cleanPrecision(`${'a'.repeat(59)}\u00a0b`), 'a'.repeat(59));
  });
});

describe('texte libre dans le fichier du calendrier', () => {
  const TEXTS = [
    'ostéo, kiné; salle A\\B', 'Clinique « Les Œillets », 2ᵉ étage : écho ; hanches',
    'ligne 1\nligne 2\r\nligne 3\rligne 4', '👶🏽👩‍👩‍👧 écho 🩺', 'é'.repeat(60), '👨‍👩‍👧‍👦'.repeat(8), '\\n', '\\', ';;;,,,\\\\\\', 'a\\,b', `${'x'.repeat(59)}\\`,
  ];
  const plain = (s) => s.replace(/\r\n?/g, '\n');

  test('virgule, point-virgule, barre oblique inverse, retour à la ligne, accents, émojis : relu à l\'identique', () => {
    for (const precision of TEXTS) assert.equal(summary(served({ categorie: 'autre', precision })), plain(`RDV ${precision}`), JSON.stringify(precision));
    assert.ok(served({ categorie: 'autre', precision: TEXTS[0] }).includes('SUMMARY:RDV ostéo\\, kiné\\; salle A\\\\B\r\n'));
    assert.ok(served({ categorie: 'autre', precision: 'a\nb' }).includes('SUMMARY:RDV a\\nb\r\n'));
  });

  test('75 octets au plus par ligne, aucun caractère coupé', () => {
    for (const precision of TEXTS) {
      const ics = served({ categorie: 'autre', precision });
      for (const l of ics.split('\r\n')) {
        assert.ok(new TextEncoder().encode(l).length <= 75, `${l.length} : ${l}`);
        assert.ok(l.isWellFormed(), l);
      }
      assert.ok(!/[^\r]\n|\r[^\n]/.test(ics), 'CRLF seulement');
    }
    assert.ok(/\r\n é/.test(served({ categorie: 'autre', precision: TEXTS[4] })), 'le titre est bien replié');
  });

  test('impossible d\'ajouter un faux RDV, une alerte ou une propriété, quel que soit le retour à la ligne', () => {
    const honest = unfolded(served({ categorie: 'autre', precision: 'ostéo' })).map((l) => l.split(/[:;]/)[0]);
    const fake = ['END:VEVENT', 'BEGIN:VEVENT', 'UID:faux', 'DTSTART:20270101T100000Z', 'SUMMARY:Faux RDV', 'END:VEVENT', 'BEGIN:VEVENT'];
    for (const eol of ['\r\n', '\n', '\r', '\u2028', '\u2029', '\u0085', '\v', '\f', '\r\n ', '\\n', '\0\n', '\r\r\n']) {
      const precision = `ostéo${eol}${fake.join(eol)}`;
      for (const ics of [served({ categorie: 'autre', precision }), buildIcs(event({ categorie: 'autre', precision }))]) {
        assert.equal(ics.split(/[\r\n\v\f\u0085\u2028\u2029]+/).filter((l) => l === 'BEGIN:VEVENT').length, 1, JSON.stringify(eol));
        assert.ok(!/^(UID:faux|DTSTART:2027|SUMMARY:Faux)/m.test(ics), JSON.stringify(eol));
      }
      assert.deepEqual(unfolded(served({ categorie: 'autre', precision })).map((l) => l.split(/[:;]/)[0]), honest, 'la même structure de fichier');
    }
    // Dans les notes aussi (fichier d'un seul RDV).
    const notes = buildIcs(event({ categorie: 'pmi', notes: `Apporter\r${fake.join('\r')}` }));
    assert.equal(notes.split(/[\r\n]+/).filter((l) => l === 'BEGIN:VEVENT').length, 1);
  });

  test('même échappement et même repli que le fichier d\'un seul RDV (calc.js)', () => {
    for (const precision of TEXTS.map((t) => t.replace(/[\r\n]+/g, ' '))) {
      const line = icsFold(`SUMMARY:${icsText(`RDV ${precision}`)}`);
      assert.ok(served({ categorie: 'autre', precision }).includes(`\r\n${line}\r\n`), precision);
      assert.ok(buildIcs(event({ categorie: 'autre', precision })).includes(`\r\n${line}\r\n`), precision);
    }
  });

  test('ni notes, ni prénom, ni auteur, même avec une précision', () => {
    assert.doesNotMatch(served({ categorie: 'autre', precision: 'ostéo', notes: 'SECRET', first_name: 'SECRET', created_by: 'SECRET' }), /SECRET/);
  });
});
