const { createRequire } = require('node:module');
const { resolve } = require('node:path');

const fromFunctions = createRequire(resolve(__dirname, '../functions/package.json'));
const ExcelJS = fromFunctions('exceljs');
const { initializeApp } = fromFunctions('firebase-admin/app');
const { getFirestore } = fromFunctions('firebase-admin/firestore');

function slug(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function importCatalog(file) {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  const db = getFirestore(initializeApp({ projectId: 'cetprosmp-2026' }));
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const sheet = book.worksheets[0];
  if (!sheet || slug(sheet.getCell('A1').text) !== 'codigo-ambiente' ||
      slug(sheet.getCell('B1').text) !== 'nombre-ambiente' ||
      slug(sheet.getCell('C1').text) !== 'responsable') {
    throw new Error('La primera hoja debe contener Código ambiente, Nombre Ambiente y Responsable.');
  }

  const ambientes = new Map();
  const docentes = new Map();
  const workshopCodes = new Map();
  let lastWorkshopNumber = 0;

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const originalCode = row.getCell(1).text.trim().toUpperCase();
    const nombre = row.getCell(2).text.trim().replace(/\s+/g, ' ');
    const responsables = row.getCell(3).text.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    if (!originalCode || !nombre) throw new Error(`Falta un código o nombre en la fila ${rowNumber}.`);

    const workshop = originalCode.match(/^(T0*(\d+))(-ALM)?$/);
    let codigo = originalCode;
    if (workshop) {
      const [, baseCode, number, annex] = workshop;
      if (annex) {
        if (!workshopCodes.has(baseCode)) throw new Error(`Falta el taller del almacén en la fila ${rowNumber}.`);
        codigo = workshopCodes.get(baseCode) + annex;
      } else {
        lastWorkshopNumber = Math.max(Number(number), lastWorkshopNumber + 1);
        codigo = 'T' + String(lastWorkshopNumber).padStart(2, '0');
        workshopCodes.set(baseCode, codigo);
      }
    }

    const ambienteId = slug(codigo);
    if (ambientes.has(ambienteId)) throw new Error(`Código de ambiente duplicado en la fila ${rowNumber}.`);
    ambientes.set(ambienteId, { codigo, nombre, responsables, orden: rowNumber });

    // The workbook lists workshop and classroom staff among the environment managers.
    if (workshop && !workshop[3]) {
      for (const responsable of responsables) {
        const id = slug(responsable);
        if (!id) throw new Error(`Nombre de responsable inválido en la fila ${rowNumber}.`);
        const docente = docentes.get(id) ?? { nombre: responsable, ambienteIds: [] };
        docente.ambienteIds.push(ambienteId);
        docentes.set(id, docente);
      }
    }
  });

  if (!ambientes.size) throw new Error('No hay ambientes para importar.');
  const batch = db.batch();
  for (const [id, ambiente] of ambientes) batch.set(db.collection('inventarioAmbientes').doc(id), ambiente);
  for (const [id, docente] of docentes) batch.set(db.collection('inventarioDocentes').doc(id), docente);
  await batch.commit();
  await db.terminate();
  console.log(`Catálogo local cargado. ${ambientes.size} ambientes y ${docentes.size} docentes.`);
}

const file = process.argv[2];
if (file) {
  importCatalog(file).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else {
  console.error('Uso: node scripts/import-inventarios-local.cjs <ruta-del-excel>');
  process.exitCode = 1;
}
