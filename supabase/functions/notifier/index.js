// Clea & Nous — Edge Function « notifier » (Deno). Tout est dans traitement.js, testé dans Node.
import { createHandler } from './traitement.js';

Deno.serve(createHandler({ env: (name) => Deno.env.get(name), fetch }));
