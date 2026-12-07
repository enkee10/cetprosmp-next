const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const requireFunctions = require('node:module').createRequire(path.resolve(__dirname, '../functions/package.json'));
const { initializeApp, deleteApp } = requireFunctions('firebase-admin/app');
const { getStorage } = requireFunctions('firebase-admin/storage');

async function main() {
  const local = process.argv.includes('--local');
  assert(local || process.argv.includes('--remote'), 'Indica --local o --remote.');
  const source = process.argv.find(arg => arg.startsWith('--source='))?.slice('--source='.length)
    ?? 'G:/Mi unidad/_Desarrollo2/Files cetprosmp-strapi/formatos';
  if (local) process.env.STORAGE_EMULATOR_HOST = 'http://127.0.0.1:9199';
  else { delete process.env.STORAGE_EMULATOR_HOST; delete process.env.FIREBASE_STORAGE_EMULATOR_HOST; }
  const app = initializeApp({ projectId: 'cetprosmp-2026', storageBucket: 'cetprosmp-2026.firebasestorage.app' }, 'title-templates');
  const bucket = getStorage(app).bucket();
  const backup = path.resolve(__dirname, '../backups/title-templates', `${local ? 'local' : 'remote'}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const hash = buffer => createHash('sha256').update(buffer).digest('hex');
  try {
    for (const name of ['resolucion-expedito.docx', 'titulo-programa-estudio.docx']) {
      const buffer = await fs.readFile(path.join(source, name));
      const file = bucket.file(`documentos/${name}`);
      const [exists] = await file.exists();
      let generation = 0;
      if (exists) {
        const [metadata] = await file.getMetadata();
        generation = metadata.generation;
        const [previous] = await file.download();
        if (hash(previous) === hash(buffer)) { console.log(JSON.stringify({ target: local ? 'local' : 'remote', path: file.name, unchanged: true, sha256: hash(buffer) })); continue; }
        await fs.mkdir(backup, { recursive: true });
        await fs.writeFile(path.join(backup, name), previous, { flag: 'wx' });
        await fs.writeFile(path.join(backup, `${name}.metadata.json`), JSON.stringify(metadata, null, 2), { flag: 'wx' });
      }
      await file.save(buffer, {
        resumable: false,
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        preconditionOpts: { ifGenerationMatch: generation },
      });
      const [uploaded] = await file.download();
      assert.equal(hash(uploaded), hash(buffer));
      console.log(JSON.stringify({ target: local ? 'local' : 'remote', path: file.name, size: buffer.length, sha256: hash(uploaded) }));
    }
  } finally { await deleteApp(app); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
