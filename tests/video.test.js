// Clea & Nous — courtes vidéos : taille, débit, couleurs, étiquette de plage (js/video.js).
// La compression elle-même se vérifie dans Google Chrome : tests/e2e/videos.e2e.mjs.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { videoSize, videoBitrate, nv12, fixRange } from '../js/video.js';

describe('taille : 720p au plus, sens respecté, multiples de 16, jamais agrandie', () => {
  const cases = [
    ['debout, 1080p', { w: 1080, h: 1920 }, { w: 720, h: 1280 }],
    ['couchée, 1080p', { w: 1920, h: 1080 }, { w: 1280, h: 720 }],
    ['couchée, 4K', { w: 3840, h: 2160 }, { w: 1280, h: 720 }],
    ['déjà petite', { w: 640, h: 360 }, { w: 640, h: 352 }],
    ['carrée', { w: 1080, h: 1080 }, { w: 720, h: 720 }],
    ['4:3', { w: 1440, h: 1080 }, { w: 960, h: 720 }],
    ['tout en longueur', { w: 2400, h: 1080 }, { w: 1280, h: 576 }],
    ['minuscule', { w: 10, h: 10 }, { w: 16, h: 16 }],
  ];
  for (const [nom, from, want] of cases) test(nom, () => assert.deepEqual(videoSize(from), want));
  test('plus petite au deuxième et au troisième essai', () => {
    assert.deepEqual(videoSize({ w: 1080, h: 1920 }, 540), { w: 528, h: 960 });
    assert.deepEqual(videoSize({ w: 1080, h: 1920 }, 360), { w: 352, h: 640 });
  });
});

test('débit : ~3 Mo pour 10 s, son compris ; plafonné pour une vidéo très courte', () => {
  const poids = (s) => ((videoBitrate(s) + 128_000) * s) / 8 / 1024 / 1024;
  assert.ok(poids(10) > 2.7 && poids(10) <= 3, `${poids(10)} Mo`);
  assert.equal(videoBitrate(1), 4_000_000);
});

describe('couleurs : plage limitée (16-235), BT.709', () => {
  const uni = (r, g, b) => {
    const p = new Uint8Array(4 * 2 * 4);
    for (let i = 0; i < 8; i++) p.set([r, g, b, 255], i * 4);
    const o = nv12(p, 4, 2, new Uint8Array(12));
    assert.ok(o.subarray(0, 8).every((y) => y === o[0]) && o[8] === o[10] && o[9] === o[11]);
    return [o[0], o[8], o[9]];
  };
  test('noir, blanc et gris exacts, sans dominante', () => {
    assert.deepEqual(uni(0, 0, 0), [16, 128, 128]);
    assert.deepEqual(uni(255, 255, 255), [235, 128, 128]);
    for (let k = 0; k < 256; k++) assert.deepEqual(uni(k, k, k).slice(1), [128, 128], `gris ${k}`);
  });
  test('couleurs pures : valeurs de la norme', () => {
    assert.deepEqual(uni(255, 0, 0), [63, 102, 240]);
    assert.deepEqual(uni(0, 255, 0), [173, 42, 26]);
    assert.deepEqual(uni(0, 0, 255), [32, 240, 118]);
  });
  test('chaque pixel à sa place ; la couleur est la moyenne de quatre', () => {
    const p = new Uint8Array(4 * 2 * 4).fill(255);
    p.set([0, 0, 0, 255], 5 * 4); // ligne 1, colonne 1
    const o = nv12(p, 4, 2, new Uint8Array(12));
    assert.deepEqual([...o.subarray(0, 8)], [235, 235, 235, 235, 235, 16, 235, 235]);
  });
});

describe('étiquette de plage d\'un MP4', () => {
  // En-têtes écrits par Google Chrome pour la même vidéo : un seul bit d'écart dans chacun.
  const SPS = { complete: '6764001fac16dc0a00b74dc0434041341108dc', limitee: '6764001fac16dc0a00b74d40434041341108dc' };
  const COLR = { complete: '636f6c726e636c780001000d000180', limitee: '636f6c726e636c780001000d000100' };
  const fichier = (sps, colr) => Uint8Array.from(Buffer.from(`${'00'.repeat(20)}617663430164001fffe10013${sps}01000468ebe3cb${colr}${'00'.repeat(64)}`, 'hex'));

  test('« complète » devient « limitée », sans toucher à autre chose', () => {
    const o = fichier(SPS.complete, COLR.complete);
    assert.equal(fixRange(o), true);
    assert.deepEqual(o, fichier(SPS.limitee, COLR.limitee));
  });
  test('une seule des deux est fausse : corrigée aussi', () => {
    for (const o of [fichier(SPS.complete, COLR.limitee), fichier(SPS.limitee, COLR.complete)]) {
      assert.equal(fixRange(o), true);
      assert.deepEqual(o, fichier(SPS.limitee, COLR.limitee));
    }
  });
  test('déjà juste, sans étiquette ou en-tête inattendu : rien ne change', () => {
    for (const o of [fichier(SPS.limitee, COLR.limitee), fichier('6764001f', '00'), new Uint8Array(100), new Uint8Array(3)]) {
      const avant = o.slice();
      assert.equal(fixRange(o), false);
      assert.deepEqual(o, avant);
    }
  });
});
