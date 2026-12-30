// Clea & Nous — V3, bloc E : souvenirs.
// Âge en toutes lettres (fins de mois, changement d'heure) et sa phrase, liste groupée par mois, limites de
// saisie, chemins des photos ; et la preuve que les souvenirs n'entrent dans aucun total, ne
// vont pas sur la page du pédiatre et ne partent pas avec leur photo dans l'export.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  parisWallToMs, summary24h, daySummary, parisDay, mealStats, whoDidWhat, firstEventMs, describeEvent,
  canReply, isMemory, isEntry, dayBounds, dayLines, weekReport, buildExport, calendarMarks, calendarDay,
  ageLong, memoryAge, memoryFeed, memoryDateLabel, memoryDayLabel, souvenirError, souvenirPhotoPath, souvenirMiniPath, fitWithin, formatBytes,
  souvenirPhotos, souvenirCover, withPhotos, mergePhotos, mergeCover, COUVERTURE_ANCIENNE, SOUVENIR_SUGGESTIONS,
  souvenirVideoPath, isVideo, videoLength, mediaCount, videosToForget,
} from '../js/calc.js';

const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const ev = (type, startMs, data = {}, extra = {}) => ({
  id: `e${++seq}`, baby_id: 'b1', type, started_at: iso(startMs), ended_at: null, data, deleted_at: null, created_by: 'maman', ...extra,
});
const at = (d, h, mi = 0, mo = 12, y = 2026) => parisWallToMs(y, mo, d, h, mi);
const sp = (x) => (typeof x === 'string' ? x.replace(/\u00a0/g, ' ') : x);
const NOW = at(12, 15);
const souvenir = (ms, data = { titre: 'Premier sourire' }, extra) => ev('souvenir', ms, data, extra);

describe('âge en toutes lettres (ageLong)', () => {
  const born = at(1, 4, 30, 11); // 1er novembre 2026, 04:30
  const cases = [
    [at(1, 23, 0, 11), 'Jour de sa naissance'],
    [at(2, 0, 30, 11), '1 jour'],
    [at(6, 9, 0, 11), '5 jours'],
    [at(14, 9, 0, 11), '13 jours'],
    [at(15, 9, 0, 11), '2 semaines'],
    [at(22, 9, 0, 11), '3 semaines'],
    [at(31, 9, 0, 12), '8 semaines'],  // pas encore 2 mois de date à date
    [at(1, 9, 0, 1, 2027), '2 mois'],
    [at(1, 9, 0, 11, 2027), '1 an'],
    [at(15, 9, 0, 2, 2028), '1 an et 3 mois'],
    [at(1, 9, 0, 11, 2028), '2 ans'],
  ];
  for (const [ms, want] of cases) test(want, () => assert.equal(sp(ageLong(born, ms)), want));

  test('sans date de naissance, ou avant elle : rien', () => {
    assert.equal(ageLong(null, NOW), null);
    assert.equal(ageLong(born, at(31, 12, 0, 10)), null);
  });

  test('né un 31 : les mois se comptent de date à date', () => {
    const b31 = at(31, 10, 0, 1, 2027);
    assert.equal(sp(ageLong(b31, at(28, 12, 0, 3, 2027))), '8 semaines'); // 28 mars : pas encore 2 mois
    assert.equal(sp(ageLong(b31, at(31, 12, 0, 3, 2027))), '2 mois');
  });

  test("changement d'heure : jours calendaires de Paris", () => {
    const b = at(27, 23, 30, 3, 2027);                         // veille du passage à l'heure d'été
    assert.equal(sp(ageLong(b, at(28, 0, 30, 3, 2027))), '1 jour'); // 1 h plus tard, mais le lendemain
    assert.equal(sp(ageLong(b, at(29, 23, 0, 3, 2027))), '2 jours');
  });
});

describe('« Cléa avait 8 jours » (memoryAge)', () => {
  const born = at(21, 21, 30); // 21 décembre 2026, 21:30
  const jour = at(29, 12);     // midi : un souvenir n'a pas d'heure
  const says = (ms, nowMs, birth = born) => sp(memoryAge('Cléa', birth, ms, nowMs));

  test("aujourd'hui « a », dès le lendemain « avait » (jour de Paris)", () => {
    assert.equal(says(jour, at(29, 12)), 'Cléa a 8 jours');
    assert.equal(says(jour, at(29, 23, 59)), 'Cléa a 8 jours');
    assert.equal(says(jour, at(30, 0, 1)), 'Cléa avait 8 jours'); // encore le 29 en UTC
    assert.equal(says(jour, at(29, 12, 0, 12, 2030)), 'Cléa avait 8 jours');
  });

  test('mêmes paliers : jours, semaines, mois, ans', () => {
    const loin = at(1, 12, 0, 1, 2030);
    assert.equal(says(at(22, 12), loin), 'Cléa avait 1 jour');
    assert.equal(says(at(11, 12, 0, 1, 2027), loin), 'Cléa avait 3 semaines');
    assert.equal(says(at(21, 12, 0, 4, 2027), loin), 'Cléa avait 4 mois');
    assert.equal(says(at(21, 12, 0, 3, 2028), loin), 'Cléa avait 1 an et 3 mois');
    assert.equal(says(at(21, 12, 0, 3, 2028), at(21, 20, 0, 3, 2028)), 'Cléa a 1 an et 3 mois');
  });

  test('jour de la naissance, le jour même comme après', () => {
    assert.equal(says(at(21, 23), at(21, 23, 30)), 'Jour de sa naissance');
    assert.equal(says(at(21, 12), at(29, 12)), 'Jour de sa naissance'); // midi, avant l'heure de naissance
  });

  test('sans date de naissance, ou avant elle : rien', () => {
    assert.equal(says(jour, jour, null), null);
    assert.equal(says(at(20, 12), jour), null);
  });
});

describe('liste des souvenirs (memoryFeed)', () => {
  const a = souvenir(at(3, 12, 0, 11), { titre: 'Premier bain' });
  const b = souvenir(at(28, 12, 0, 11), { titre: 'Premier sourire' });
  const c = souvenir(at(9, 12), { titre: 'Premier rire' });
  const d = souvenir(at(12, 14), { titre: "Aujourd'hui" });
  const del = souvenir(at(10, 12), { titre: 'Supprimé' }, { deleted_at: iso(NOW) });
  const futur = souvenir(at(13, 12), { titre: 'Demain' });
  const groups = memoryFeed([a, c, del, b, futur, d, ev('note', at(11, 9), { texte: 'x' })], NOW);

  test('groupé par mois, du plus récent au plus ancien', () => {
    assert.deepEqual(groups.map((g) => g.key), ['2026-12', '2026-11']);
    assert.deepEqual(groups.map((g) => g.label), ['décembre 2026', 'novembre 2026']);
    assert.deepEqual(groups[0].items.map((e) => e.data.titre), ["Aujourd'hui", 'Premier rire']);
    assert.deepEqual(groups[1].items.map((e) => e.data.titre), ['Premier sourire', 'Premier bain']);
  });

  test('ni supprimés, ni à venir, ni autres types', () => {
    const titres = groups.flatMap((g) => g.items.map((e) => e.data.titre));
    assert.ok(!titres.includes('Supprimé') && !titres.includes('Demain'));
    assert.equal(titres.length, 4);
  });

  test('mois de Paris : le 1er à 00:30 (Paris) est encore le 30 en UTC', () => {
    const s = souvenir(at(1, 0, 30));
    assert.deepEqual(memoryFeed([s], NOW).map((g) => g.key), ['2026-12']);
  });

  test('date lisible : avec l\'année dans le souvenir ouvert, sans elle dans la liste', () => {
    assert.equal(memoryDateLabel(at(9, 12)), '9 décembre 2026');
    assert.equal(memoryDayLabel(at(9, 12)), '9 décembre');
  });
});

describe('saisie et photos', () => {
  test('titre obligatoire, bornes du serveur', () => {
    assert.match(souvenirError({ titre: '  ' }), /titre/);
    assert.equal(souvenirError({ titre: 'Premier sourire' }), null);
    assert.equal(souvenirError({ titre: 'a'.repeat(100) }), null);
    assert.match(souvenirError({ titre: 'a'.repeat(101) }), /trop long/);
    assert.match(souvenirError({ titre: 'x', texte: 'a'.repeat(2001) }), /Texte trop long/);
    assert.equal(souvenirError({ titre: 'x', texte: 'a'.repeat(2000) }), null);
  });

  test('suggestions : des titres courts et sans doublon', () => {
    assert.equal(new Set(SOUVENIR_SUGGESTIONS).size, SOUVENIR_SUGGESTIONS.length);
    assert.ok(SOUVENIR_SUGGESTIONS.every((t) => !souvenirError({ titre: t })));
    for (const t of ['Premier Noël', 'Première rencontre']) assert.ok(SOUVENIR_SUGGESTIONS.includes(t), t);
  });

  test('chemins : photo et vignette', () => {
    const p = souvenirPhotoPath('hh', 'ev');
    assert.equal(p, 'hh/ev.jpg');
    assert.equal(souvenirMiniPath(p), 'hh/ev_mini.jpg');
    const q = souvenirPhotoPath('hh', 'ev', 'ph');
    assert.equal(q, 'hh/ev_ph.jpg');
    assert.equal(souvenirMiniPath(q), 'hh/ev_ph_mini.jpg');
  });

  test('réduction proportionnelle, jamais agrandie', () => {
    assert.deepEqual(fitWithin(4032, 3024, 1600), { w: 1600, h: 1200 });
    assert.deepEqual(fitWithin(3024, 4032, 400), { w: 300, h: 400 });
    assert.deepEqual(fitWithin(800, 600, 1600), { w: 800, h: 600 });
    assert.deepEqual(fitWithin(0, 600, 1600), { w: 0, h: 0 });
  });

  test('tailles lisibles', () => {
    assert.equal(sp(formatBytes(0)), '0 Ko');
    assert.equal(sp(formatBytes(300)), '1 Ko');
    assert.equal(sp(formatBytes(310 * 1024)), '310 Ko');
    assert.equal(sp(formatBytes(4.15 * 1024 * 1024)), '4,2 Mo');
    assert.equal(sp(formatBytes(1.2 * 1024 ** 3)), '1,2 Go');
  });
});

describe('photos : ancien et nouveau format', () => {
  const neuf = souvenir(at(12, 10), {
    titre: 'Premier Noël', photos: [{ id: 'p1', legende: 'Grand-père', v: 'v1' }, { id: 'p2', v: 'v2' }, { id: 'p3', legende: 'Tata', v: 'v3' }],
  }, { id: 'ev', household_id: 'hh' });
  const ancien = souvenir(at(12, 10), { titre: 'Premier bain', photo_path: 'hh/old.jpg', photo_v: 'v0', commentaire: 'x' }, { id: 'old', household_id: 'hh' });

  test('nouveau format : dans l\'ordre', () => {
    assert.deepEqual(souvenirPhotos(neuf), [
      { id: 'p1', legende: 'Grand-père', v: 'v1', path: 'hh/ev_p1.jpg' },
      { id: 'p2', legende: '', v: 'v2', path: 'hh/ev_p2.jpg' },
      { id: 'p3', legende: 'Tata', v: 'v3', path: 'hh/ev_p3.jpg' },
    ]);
  });

  test('ancien format : une photo, au même chemin et avec la même clé de cache', () => {
    assert.deepEqual(souvenirPhotos(ancien), [{ id: null, legende: '', v: 'v0', path: 'hh/old.jpg' }]);
    assert.equal(souvenirPhotos({ ...ancien, data: { titre: 'x', photo_path: 'hh/old.jpg' } })[0].v, 'hh/old.jpg'); // sans photo_v
  });

  test('sans photo, ou données abîmées : liste vide, jamais d\'erreur', () => {
    for (const data of [{}, { photos: null }, { photos: 'x' }, { photos: [null, {}, { id: 'a' }, { v: 'b' }] }, { photo_path: null }]) {
      assert.deepEqual(souvenirPhotos({ id: 'e', household_id: 'h', data }), []);
    }
    assert.deepEqual(souvenirPhotos(null), []);
  });

  test('ancien souvenir modifié sans toucher à sa photo : les données ne changent pas', () => {
    assert.deepEqual(withPhotos(ancien.data, souvenirPhotos(ancien)), ancien.data);
  });

  test('ancien souvenir : légende et photos ajoutées, photo_path et photo_v intacts, toujours en tête', () => {
    const [old] = souvenirPhotos(ancien);
    const data = withPhotos(ancien.data, [{ ...old, legende: ' Au lavabo ' }, { id: 'p9', legende: 'Mamie', v: 'v9', path: 'hh/old_p9.jpg', full: 1, mini: 1, preview: 'blob:x' }]);
    assert.deepEqual(data, {
      titre: 'Premier bain', commentaire: 'x', photo_path: 'hh/old.jpg', photo_v: 'v0', photo_legende: 'Au lavabo', photos: [{ id: 'p9', legende: 'Mamie', v: 'v9' }],
    });
    assert.deepEqual(souvenirPhotos({ ...ancien, data }).map((p) => [p.path, p.legende]), [['hh/old.jpg', 'Au lavabo'], ['hh/old_p9.jpg', 'Mamie']]);
  });

  test('photo retirée : l\'ancienne emporte ses trois clés ; plus aucune photo, plus de clé photos', () => {
    assert.deepEqual(withPhotos({ ...ancien.data, photo_legende: 'y' }, []), { titre: 'Premier bain', commentaire: 'x' });
    assert.deepEqual(withPhotos(neuf.data, souvenirPhotos(neuf).slice(1)).photos, [{ id: 'p2', v: 'v2' }, { id: 'p3', legende: 'Tata', v: 'v3' }]);
    assert.deepEqual(withPhotos(neuf.data, []), { titre: 'Premier Noël' });
  });

  test('aller-retour, légende vidée retirée, légende trop longue coupée à 100', () => {
    assert.deepEqual(withPhotos(neuf.data, souvenirPhotos(neuf)), neuf.data);
    const [p] = souvenirPhotos(neuf);
    assert.deepEqual(withPhotos({}, [{ ...p, legende: '   ' }]), { photos: [{ id: 'p1', v: 'v1' }] });
    assert.equal(withPhotos({}, [{ ...p, legende: 'a'.repeat(120) }]).photos[0].legende.length, 100);
  });

  // ---------- couverture et ordre ----------
  const ids = (list) => list.map((p) => p.id || 'ancienne');
  const mixte = { ...ancien, data: { ...ancien.data, photo_legende: 'Au lavabo', photos: [{ id: 'p1', v: 'v1' }, { id: 'p2', legende: 'Mamie', v: 'v2' }] } };
  const relire = (e, data) => ({ ...e, data });

  test('couverture : la première par défaut ; celle choisie, à sa place dans l\'ordre', () => {
    assert.equal(souvenirCover(neuf).id, 'p1');
    assert.equal(souvenirCover(ancien).path, 'hh/old.jpg');
    const list = souvenirPhotos(neuf);
    const data = withPhotos(neuf.data, list, list[2]);
    assert.deepEqual(data, { ...neuf.data, couverture: 'p3' });
    assert.equal(souvenirCover(relire(neuf, data)).legende, 'Tata');
    assert.deepEqual(ids(souvenirPhotos(relire(neuf, data))), ['p1', 'p2', 'p3']); // l'ordre ne bouge pas
    assert.deepEqual(withPhotos(data, list, list[0]), neuf.data); // de nouveau la première : plus de clé
  });

  test('couverture et ordre sont indépendants : la photo choisie le reste quand on la déplace', () => {
    const [a, b, c] = souvenirPhotos(neuf);
    const data = withPhotos(neuf.data, [c, b, a], a);
    assert.deepEqual(data.photos.map((p) => p.id), ['p3', 'p2', 'p1']);
    assert.equal(data.couverture, 'p1');
    assert.equal(souvenirCover(relire(neuf, data)).id, 'p1');
  });

  test('couverture retirée, inconnue ou abîmée : la première la remplace', () => {
    const [a, b, c] = souvenirPhotos(neuf);
    const data = withPhotos({ ...neuf.data, couverture: 'p3' }, [b, a], c); // p3 n'est plus dans la liste
    assert.equal(data.couverture, undefined);
    assert.equal(souvenirCover(relire(neuf, data)).id, 'p2');
    for (const couverture of ['disparue', COUVERTURE_ANCIENNE, null, 3, {}]) {
      assert.equal(souvenirCover(relire(neuf, { ...neuf.data, couverture })).id, 'p1', String(couverture));
    }
    assert.equal(souvenirCover(souvenir(at(12, 10))), null);
    assert.equal(souvenirCover(null), null);
  });

  test("l'ancienne photo se déplace et devient couverture, sans que photo_path ni photo_v changent", () => {
    const [old, p1, p2] = souvenirPhotos(mixte);
    assert.deepEqual(ids([old, p1, p2]), ['ancienne', 'p1', 'p2']); // en tête par défaut
    const milieu = withPhotos(mixte.data, [p1, old, p2], old);
    assert.deepEqual(milieu, { ...mixte.data, photo_rang: 1, couverture: COUVERTURE_ANCIENNE });
    assert.deepEqual(ids(souvenirPhotos(relire(mixte, milieu))), ['p1', 'ancienne', 'p2']);
    assert.equal(souvenirCover(relire(mixte, milieu)).path, 'hh/old.jpg');
    const fin = withPhotos(milieu, [p2, p1, old], p1);
    assert.deepEqual([fin.photo_rang, fin.couverture, fin.photo_path, fin.photo_v], [2, 'p1', 'hh/old.jpg', 'v0']);
    assert.deepEqual(souvenirPhotos(relire(mixte, fin)).map((p) => p.legende), ['Mamie', '', 'Au lavabo']);
    assert.deepEqual(withPhotos(fin, [old, p1, p2], old), mixte.data); // remise en tête : comme avant
  });

  test("l'ancienne photo retirée emporte sa place ; une place abîmée ne casse rien", () => {
    const [old, p1, p2] = souvenirPhotos(mixte);
    const data = withPhotos({ ...mixte.data, photo_rang: 1 }, [p1, p2], p1);
    assert.deepEqual(data, { titre: 'Premier bain', commentaire: 'x', photos: mixte.data.photos });
    for (const [photo_rang, want] of [[99, ['p1', 'p2', 'ancienne']], [-1, ids([old, p1, p2])], ['1', ids([old, p1, p2])], [null, ids([old, p1, p2])], [1.5, ids([old, p1, p2])]]) {
      assert.deepEqual(ids(souvenirPhotos(relire(mixte, { ...mixte.data, photo_rang }))), want, String(photo_rang));
    }
    assert.deepEqual(ids(souvenirPhotos(relire(neuf, { ...neuf.data, photo_rang: 1 }))), ['p1', 'p2', 'p3']); // sans ancienne photo
  });

  test('souvenirs existants, enregistrés sans rien changer : les mêmes données, dans les deux formats', () => {
    for (const e of [ancien, neuf, mixte, relire(neuf, { ...neuf.data, couverture: 'p2' }), relire(mixte, { ...mixte.data, photo_rang: 2, couverture: COUVERTURE_ANCIENNE })]) {
      assert.deepEqual(withPhotos(e.data, souvenirPhotos(e), souvenirCover(e)), e.data);
    }
  });

  test('ordre : celui choisi ici est gardé ; les photos ajoutées ailleurs vont à la fin', () => {
    const P = (id) => ({ id, legende: '', v: id, path: `hh/ev_${id}.jpg` });
    const [a, b, c, n, z] = ['a', 'b', 'c', 'n', 'z'].map(P);
    const opened = [a, b, c];
    assert.deepEqual(ids(mergePhotos([c, a, b], opened, [a, b, c, z])), ['c', 'a', 'b', 'z']);
    assert.deepEqual(ids(mergePhotos([c, a, b], opened, [z, b, a, c])), ['c', 'a', 'b', 'z']); // réordonné des deux côtés : ici gagne
    assert.deepEqual(ids(mergePhotos([c, n, a, b], opened, [a, b, z])), ['n', 'a', 'b', 'z']);  // c retirée ailleurs
    assert.deepEqual(ids(mergePhotos([n, a, b, c], opened, [b, a, c])), ['n', 'a', 'b', 'c']);  // n placée devant : un ordre choisi ici
  });

  test("ordre pas touché ici : celui choisi entre-temps sur l'autre téléphone reste", () => {
    const P = (id, legende = '') => ({ id, legende, v: id, path: `hh/ev_${id}.jpg` });
    const opened = [P('a'), P('b'), P('c')];
    const list = mergePhotos([P('a', 'Papi'), P('c'), P('n')], opened, [P('c'), P('z'), P('b'), P('a')]);
    assert.deepEqual(ids(list), ['c', 'a', 'n', 'z']);
    assert.equal(list[1].legende, 'Papi'); // la légende écrite ici
  });

  test("couverture : celle choisie ici, sinon celle choisie ailleurs ; retirée : la première", () => {
    const P = (id) => ({ id, legende: '', v: id, path: `hh/ev_${id}.jpg` });
    const [a, b, c] = ['a', 'b', 'c'].map(P);
    const cover = (edited, opened, latest, list = [a, b, c]) => mergeCover(edited, opened, latest, list)?.id ?? null;
    assert.equal(cover(b, a, a), 'b');
    assert.equal(cover(b, a, c), 'b');       // choisie des deux côtés : ici gagne
    assert.equal(cover(a, a, c), 'c');       // pas touchée ici
    assert.equal(cover({ ...a }, a, a), 'a');
    assert.equal(cover(b, a, a, [a, c]), null); // retirée ailleurs entre-temps
    assert.equal(cover(a, null, null, [a]), 'a'); // nouveau souvenir
    assert.equal(cover(null, null, null, []), null);
  });

  test('modifié ailleurs pendant la saisie : photos ajoutées gardées, photos retirées respectées', () => {
    const P = (id, legende = '') => ({ id, legende, v: id, path: `hh/ev_${id}.jpg` });
    const opened = [P('a'), P('b')];
    const edited = [P('a', 'Papi'), P('b'), P('n')];             // ici : légende sur a, ajout de n
    assert.deepEqual(mergePhotos(edited, opened, opened), edited);  // rien n'a bougé ailleurs
    assert.deepEqual(mergePhotos(edited, opened, [P('a'), P('z')]).map((p) => p.id), ['a', 'n', 'z']); // b retirée, z ajoutée ailleurs
    assert.deepEqual(mergePhotos([P('b')], opened, opened).map((p) => p.id), ['b']); // a retirée ici
    assert.equal(mergePhotos(edited, opened, opened)[0].legende, 'Papi');
    assert.deepEqual(mergePhotos([P('n')], [], []), [P('n')]);    // nouveau souvenir
  });
});

describe('vidéos : des photos avec un type et une durée', () => {
  const data = {
    titre: 'Premiers pas',
    photos: [{ id: 'p1', legende: 'Papa', v: 'v1' }, { id: 'f1', type: 'video', duree: 8.4, legende: 'Trois pas !', v: 'v2' }, { id: 'f2', type: 'video', duree: 10, v: 'v3' }],
  };
  const e = souvenir(at(12, 10), data, { id: 'ev', household_id: 'hh' });
  const [p1, f1, f2] = souvenirPhotos(e);

  test('lues dans l\'ordre, avec leur chemin, leur durée et leur vignette', () => {
    assert.deepEqual(f1, { id: 'f1', type: 'video', duree: 8.4, legende: 'Trois pas !', v: 'v2', path: 'hh/ev_f1.mp4' });
    assert.equal(souvenirVideoPath('hh', 'ev', 'f1'), f1.path);
    assert.equal(souvenirMiniPath(f1.path), 'hh/ev_f1_mini.jpg'); // la même forme de nom que pour une photo
    assert.deepEqual([p1, f1, f2, null].map(isVideo), [false, true, true, false]);
  });

  test('enregistré sans rien changer : les mêmes données ; ni la durée ni le type ne se perdent', () => {
    assert.deepEqual(withPhotos(data, souvenirPhotos(e), souvenirCover(e)), data);
    const autre = withPhotos(data, [f2, { ...f1, legende: 'Quatre pas !' }, p1], f1);
    assert.deepEqual(autre, {
      titre: 'Premiers pas', couverture: 'f1',
      photos: [{ id: 'f2', type: 'video', duree: 10, v: 'v3' }, { id: 'f1', type: 'video', duree: 8.4, legende: 'Quatre pas !', v: 'v2' }, { id: 'p1', legende: 'Papa', v: 'v1' }],
    });
    assert.equal(souvenirCover({ ...e, data: autre }).id, 'f1'); // une vidéo peut être la couverture
  });

  test('ajoutée ou retirée depuis un autre téléphone pendant la saisie : comme une photo', () => {
    assert.deepEqual(mergePhotos([p1, f1], [p1, f1], [p1, f1, f2]), [p1, f1, f2]);
    assert.deepEqual(mergePhotos([p1, f1, f2], [p1, f1], [p1]), [p1, f2]);
  });

  test('ne garde rien de ce qui sert seulement à l\'écran ou à l\'envoi', () => {
    assert.deepEqual(withPhotos({}, [{ ...f2, full: 1, mini: 1, preview: 'blob:x' }]).photos, [data.photos[2]]);
  });

  test('durée affichée', () => {
    assert.deepEqual([8.4, 9.96, 10, 0.3, 0, null, 'x', 65].map(videoLength), ['0:08', '0:10', '0:10', '0:01', '0:01', '0:01', '0:01', '1:05']);
  });

  test('compte : photos et vidéos', () => {
    assert.deepEqual([[p1, f1, f2], [f1], [p1, p1], []].map((l) => sp(mediaCount(l))), ['1 photo · 2 vidéos', '1 vidéo', '2 photos', '']);
  });

  test('export : la légende et « video », jamais le fichier', () => {
    const out = buildExport({ household: null, events: [e], nowMs: NOW });
    assert.deepEqual(out.saisies[0].data.photos, [{ legende: 'Papa' }, { type: 'video', legende: 'Trois pas !' }, { type: 'video', legende: null }]);
    assert.doesNotMatch(JSON.stringify(out), /mp4|\bf1\b|duree/);
  });

  test('place sur le téléphone : les moins récemment vues partent, jamais une vidéo à garder', () => {
    const L = [{ key: 'a', bytes: 30, seen: 3 }, { key: 'b', bytes: 20, seen: 1 }, { key: 'c', bytes: 20, seen: 2 }];
    assert.deepEqual(videosToForget(L, 70), []);
    assert.deepEqual(videosToForget(L, 69), ['b']);
    assert.deepEqual(videosToForget(L, 45), ['b', 'c']);
    assert.deepEqual(videosToForget(L, 45, new Set(['b'])), ['c', 'a']);
    assert.deepEqual(videosToForget(L, 10, new Set(['a', 'b', 'c'])), []); // rien d'autre à effacer : on dépasse
    assert.deepEqual(L.map((x) => x.key), ['a', 'b', 'c']); // la liste reçue n'est pas modifiée
  });
});

describe('un souvenir n\'entre dans aucun total', () => {
  const s = souvenir(at(12, 10), { titre: 'Premier sourire', commentaire: 'Trop beau' });
  const couche = ev('couche', at(12, 9), { pipi: true, caca: false });
  const events = [s, couche];

  test('type reconnu, affiché pour lui-même, on peut y répondre', () => {
    assert.ok(isMemory(s) && isEntry(s) && canReply(s));
    assert.deepEqual(describeEvent(s, NOW), { title: 'Souvenir', detail: 'Premier sourire' });
  });

  test('résumé 24 h, journée, stats, « Qui a fait quoi » inchangés', () => {
    assert.deepEqual(summary24h(events, NOW), summary24h([couche], NOW));
    assert.deepEqual(daySummary(events, parisDay(NOW), NOW), daySummary([couche], parisDay(NOW), NOW));
    assert.deepEqual(whoDidWhat(events, NOW), whoDidWhat([couche], NOW));
    assert.deepEqual(mealStats(events, NOW).rows, mealStats([couche], NOW).rows);
  });

  test('ne fait pas démarrer les moyennes (souvent noté après coup)', () => {
    const ancien = souvenir(at(1, 12, 0, 11));
    assert.equal(firstEventMs([ancien, couche], NOW), at(12, 9));
    assert.equal(firstEventMs([ancien], NOW), null);
  });

  test('apparaît dans la journée de son jour', () => {
    assert.ok(dayLines(events, dayBounds(parisDay(NOW)), NOW).some((l) => l.event.id === s.id));
  });

  test('pas sur la page du pédiatre, même commenté', () => {
    const r = weekReport([...events, ev('reponse', at(12, 11), { cible: s.id, texte: 'Magnifique' })], { endMs: NOW });
    assert.equal(r.commentaires.length, 0);
    assert.equal(r.notes.length, 0);
  });

  test('export : le texte et les légendes oui ; ni image, ni id, ni chemin de photo', () => {
    const avant = souvenir(at(12, 11), { titre: 'Premier bain', texte: 'Il adore', photo_path: 'hh/x.jpg', photo_v: '2026-12-12', photo_legende: 'Au lavabo', photo_rang: 1, couverture: 'photo_path' });
    const noel = souvenir(at(12, 12), { titre: 'Premier Noël', photos: [{ id: 'id-secret', legende: 'Grand-père', v: 'cle' }, { id: 'id-2', v: 'cle-2' }], couverture: 'id-2' }, { household_id: 'hh' });
    const sans = souvenir(at(12, 13), { titre: 'Sans photo' });
    const out = buildExport({ household: null, events: [avant, noel, sans], nowMs: NOW });
    assert.deepEqual(out.saisies.map((x) => x.data), [
      { titre: 'Premier bain', texte: 'Il adore', photos: [{ legende: 'Au lavabo' }] },
      { titre: 'Premier Noël', photos: [{ legende: 'Grand-père' }, { legende: null }] },
      { titre: 'Sans photo' },
    ]);
    assert.equal(out.saisies[0].type, 'souvenir');
    assert.doesNotMatch(JSON.stringify(out), /id-secret|id-2|cle|\.jpg|photo_|couverture/);
    assert.equal(noel.data.photos[0].id, 'id-secret'); // la saisie d'origine n'est pas modifiée
  });

  test('calendrier : un repère, et dans le détail du jour', () => {
    const marks = calendarMarks(events, { y: 2026, mo: 12 }, NOW);
    assert.equal(marks.get('2026-12-12').souvenir, true);
    assert.equal(marks.get('2026-12-12').pesee, false);
    const day = calendarDay(events, [], parisDay(NOW), NOW);
    assert.deepEqual(day.items.map((e) => e.type), ['souvenir']);
  });

  test('calendrier : pas de repère pour un souvenir à venir ou supprimé', () => {
    const futur = souvenir(at(20, 12));
    const del = souvenir(at(11, 12), {}, { deleted_at: iso(NOW) });
    const marks = calendarMarks([futur, del], { y: 2026, mo: 12 }, NOW);
    assert.equal(marks.size, 0);
  });
});
