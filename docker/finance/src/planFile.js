// Keeps the mortgage plan typed into the page in a small JSON file, so every
// device sees the same one. It's the only thing the app saves.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { cleanPlan } from './mortgage.js';

export function planFile(path) {
  return {
    /** The saved plan, or null if nothing has been saved yet. */
    async load() {
      let text;
      try {
        text = await readFile(path, 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
      try {
        return cleanPlan(JSON.parse(text));
      } catch (err) {
        throw new Error(`The saved mortgage plan (${path}) can't be read: ${err.message}`);
      }
    },
    async save(plan) {
      await mkdir(dirname(path), { recursive: true });
      // Renaming is all or nothing, so a crash can't leave half a file.
      await writeFile(`${path}.tmp`, `${JSON.stringify(plan, null, 2)}\n`);
      await rename(`${path}.tmp`, path);
    },
  };
}
