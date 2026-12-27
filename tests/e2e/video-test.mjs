// Clea & Nous — vidéos de test, fabriquées par Google Chrome (H.264 + AAC) avec vendor/mediabunny.js.
// Aucune vraie vidéo dans le dépôt. L'image : quatre quarts de couleur (rouge, vert / bleu, jaune),
// une barre blanche qui avance avec le temps (pleine à 20 s) ; le son : une note qui monte de 40 Hz
// par seconde. On peut donc vérifier le sens, l'extrait choisi et le son du résultat.

/**
 * @param {import('playwright').Page} page une page servie par le serveur de test, dans Google Chrome
 * @param {object} o { W, H, rotation, duree, ips, son: { hz, ch, codec } | null, gps, bruit, mov, bitrate }
 * @returns {Promise<{ name: string, mimeType: string, buffer: Buffer }>} pour setInputFiles
 */
export async function testVideo(page, o) {
  const b64 = await page.evaluate(async ({ W, H, rotation = 0, duree, ips = 30, bitrate = 4e6, son = { hz: 48000, ch: 2 }, gps, bruit, mov }) => {
    const M = await import(new URL('vendor/mediabunny.js', document.baseURI).href);
    const target = new M.BufferTarget();
    const out = new M.Output({ format: mov ? new M.MovOutputFormat() : new M.Mp4OutputFormat(), target });
    const c = new OffscreenCanvas(W, H);
    const g = c.getContext('2d', { alpha: false });
    const [L, T] = rotation % 180 ? [H, W] : [W, H]; // taille vue à l'écran
    const v = new M.VideoSampleSource({ codec: 'avc', quality: new M.Quality({ bitrate }), keyFrameInterval: 2 });
    out.addVideoTrack(v, { rotation, frameRate: ips });
    let a = null;
    if (son) { a = new M.AudioBufferSource({ codec: son.codec || 'aac', quality: new M.Quality({ bitrate: 128000 }) }); out.addAudioTrack(a); }
    if (gps) out.setMetadataTags({ title: 'secret', raw: { '©xyz': '+48.8566+002.3522/', '©mak': 'Apple', '©mod': 'iPhone 13' } });
    await out.start();
    if (son) {
      const b = new AudioBuffer({ length: Math.round(duree * son.hz), numberOfChannels: son.ch, sampleRate: son.hz });
      for (let k = 0; k < son.ch; k++) {
        const d = b.getChannelData(k);
        for (let i = 0; i < d.length; i++) d[i] = 0.3 * Math.sin((2 * Math.PI * (440 + 40 * Math.floor(i / son.hz)) * i) / son.hz);
      }
      await a.add(b);
      a.close();
    }
    for (let i = 0; i < Math.round(duree * ips); i++) {
      const t = i / ips;
      if (rotation === 90) g.setTransform(0, -1, 1, 0, 0, H); else g.setTransform(1, 0, 0, 1, 0, 0);
      ['#d02020', '#20a020', '#2020d0', '#d0d020'].forEach((col, k) => { g.fillStyle = col; g.fillRect((k % 2) * (L / 2), Math.floor(k / 2) * (T / 2), L / 2, T / 2); });
      g.fillStyle = '#000'; g.fillRect(0, T * 0.45, L, T * 0.1);
      g.fillStyle = '#fff'; g.fillRect(0, T * 0.45, (L * t) / 20, T * 0.1);
      if (bruit) {
        const im = g.getImageData(0, 0, W, H);
        const d = new Uint32Array(im.data.buffer);
        for (let k = 0; k < d.length; k++) d[k] = (Math.random() * 0xffffff) | 0xff000000;
        g.putImageData(im, 0, 0);
      }
      const s = new M.VideoSample(c, { timestamp: t, duration: 1 / ips });
      await v.add(s);
      s.close();
    }
    v.close();
    await out.finalize();
    const u8 = new Uint8Array(target.buffer);
    let s = '';
    for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode(...u8.subarray(i, i + 32768));
    return btoa(s);
  }, o);
  return { name: o.mov ? 'video.mov' : 'video.mp4', mimeType: o.mov ? 'video/quicktime' : 'video/mp4', buffer: Buffer.from(b64, 'base64') };
}

/** Couleur d'un point (x, y de 0 à 1) de la vidéo affichée en plein écran : 'rouge', 'vert', 'bleu', 'jaune' ou autre. */
export const couleur = (page, x, y) => page.evaluate(([px, py]) => {
  const v = document.querySelector('[data-testid=video-grande]');
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  const g = c.getContext('2d');
  g.drawImage(v, 0, 0);
  const [r, b, l] = g.getImageData(Math.floor(px * c.width), Math.floor(py * c.height), 1, 1).data;
  const nom = { '100': 'rouge', '010': 'vert', '001': 'bleu', '110': 'jaune', '000': 'noir', '111': 'blanc' }[[r, b, l].map((k) => (k > 120 ? 1 : 0)).join('')];
  return nom || `${r},${b},${l}`;
}, [x, y]);

/**
 * Ce que contient un MP4 envoyé par l'app, relu par Google Chrome.
 * @returns {Promise<{ codec, w, h, rotation, duree, plage: 'limitée'|'complète', son: null | { codec, canaux, hz, note } }>}
 *   note : fréquence entendue pendant la première demi-seconde (Hz)
 */
export const examiner = (page, buffer) => page.evaluate(async (b64) => {
  const M = await import(new URL('vendor/mediabunny.js', document.baseURI).href);
  const { fixRange } = await import(new URL('js/video.js', document.baseURI).href);
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const input = new M.Input({ formats: M.ALL_FORMATS, source: new M.BlobSource(new Blob([bytes])) });
  const v = await input.getPrimaryVideoTrack();
  const a = await input.getPrimaryAudioTrack();
  let note = null;
  if (a) {
    const sink = new M.AudioBufferSink(a);
    let n = 0; let croisements = 0; let avant = 0;
    for await (const { buffer: b, timestamp } of sink.buffers(0.1, 0.6)) {
      if (timestamp < 0.1) continue;
      for (const x of b.getChannelData(0)) { if (avant < 0 && x >= 0) croisements++; avant = x; n++; }
    }
    note = Math.round((croisements * await a.getSampleRate()) / n);
  }
  const out = {
    codec: await v.getCodec(), w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), rotation: await v.getRotation(),
    duree: await input.computeDuration(), plage: fixRange(bytes) ? 'complète' : 'limitée',
    son: a && { codec: await a.getCodec(), canaux: await a.getNumberOfChannels(), hz: await a.getSampleRate(), note },
  };
  input.dispose();
  return out;
}, buffer.toString('base64'));
