const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createRequire } = require('node:module');
const req = createRequire(path.resolve(__dirname, '../functions/package.json'));
const ExcelJS = req('exceljs');
const { normalizeState } = require('./import-inventario-docentes-local.cjs');

const archivo = 'INVENTARIO CETPRO SAN MARTIN DE PORRES (2).xlsx';
const comparable = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
// Match the workshop name, never the obsolete classroom number in the spreadsheet.
const nombreTaller = text => comparable(text).replace(/^aula\s*\d+\s*-?\s*/, '');
const equivalencias = new Map(Object.entries({
  carpinteria: 'Taller de Carpinteria', estetica1: 'Peluqueria', cocina: 'Taller de Cocina',
  'panaderia y pasteleria': 'Taller de Panaderia', 'cuero y calzado': 'Cuero y Calzado',
  bordados: 'Bordados', textil1: 'Confeccion 1', 'peluqueria y barberia2': 'Peluqueria 2',
  'tejido a maquina y tejido a mano': 'Tejido', electricidad: 'Taller de Electricidad',
  'pintura decorativa y pirograbado': 'Manualidades', 'confecciones 2': 'Confeccion 2',
  soporte: 'Soporte', 'computo 1': 'Computo 1', 'computo 2': 'Aula TICS',
  auditorio: 'Auditorio', direccion: 'Direccion', coe: 'COE',
  'almacen 02': 'Almacen de Suministros', 'coordinacion academica': 'Coordinación',
  'coordinacion de talleres': 'Coordinacion - Almacen', patio: 'Patio Principal',
  'garita de control': 'Patio Caseta Guardiania', 'pasadizo segundo piso': 'Corredor 2do Piso',
}));

function cellText(cell) {
  const value = cell.value;
  if (value == null) return '';
  if (typeof value === 'object') {
    if ('result' in value) return String(value.result ?? '').trim();
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text ?? '').join('').trim();
    if (typeof value.text === 'string') return value.text.trim();
  }
  return cell.text.trim();
}

async function readInventory(file) {
  const original = fs.readFileSync(file);
  const sha256 = createHash('sha256').update(original).digest('hex');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(original);
  const sheet = book.getWorksheet('Actualizada');
  assert(sheet, 'Falta la hoja Actualizada; no se combinan hojas ni se duplica Original.');
  const headers = ['CODIGO PATRIMONIAL', 'CODIGOS ANTERIORES', 'CODIGO 2024', 'DESCRIPCION', 'MARCA', 'MODELO',
    'DIMENSIONES 0.00X0.00X0.00', 'SERIE', 'COLOR', 'EST. CONS', 'OBSERVACION', 'AMBIENTE', 'PISO', 'INSTITUCION EDUCATIVA'];
  headers.forEach((name, index) => assert.equal(cellText(sheet.getRow(1).getCell(index + 1)).replace(/\s+/g, ' '), name));
  const rows = [];
  const codes = new Set();
  sheet.eachRow((row, fila) => {
    if (fila === 1) return;
    const text = column => cellText(row.getCell(column));
    const codigoInterno = text(3), denominacion = text(4), ambienteExcel = text(12);
    assert(denominacion && ambienteExcel && /^\d{6}$/.test(codigoInterno), `Fila ${fila}: descripción, ambiente o Código 2024 inválido.`);
    assert(!codes.has(codigoInterno), `Código 2024 repetido: ${codigoInterno}.`);
    codes.add(codigoInterno);
    const originalPat = text(1);
    const codigoPatrimonial = comparable(originalPat) === 's/p' ? '' : originalPat;
    assert(!codigoPatrimonial || /^[A-Za-z0-9]+$/.test(codigoPatrimonial), `Código patrimonial no reconocido en fila ${fila}.`);
    assert(equivalencias.has(nombreTaller(ambienteExcel)), `Ambiente sin equivalencia: ${ambienteExcel}.`);
    rows.push({ id: `excel-institucional-${codigoInterno}`, ambienteExcel, bien: {
      miniatura: '', codigoPatrimonial, codigoInterno, codigoSaa: '', cantidad: '1',
      denominacion, marca: text(5), modelo: text(6), dimensiones: text(7), serie: text(8), color: text(9),
      estado: normalizeState(text(10)), observacion: text(11), tipo: '', situacion: '', ambienteId: '',
      importacion: { archivo, hoja: sheet.name, fila, sha256, ambienteExcel,
        codigoPatrimonialOriginal: originalPat, estadoOriginal: text(10) },
    } });
  });
  return { original, sha256, rows };
}

function assignUniquePatrimonial(rows, existentes = []) {
  const key = code => code.trim().toUpperCase();
  const frequency = new Map();
  for (const { bien } of rows) if (bien.codigoPatrimonial) {
    const code = key(bien.codigoPatrimonial);
    frequency.set(code, (frequency.get(code) ?? 0) + 1);
  }
  const external = new Set(existentes.filter(Boolean).map(key));
  const reserved = new Set([...frequency.keys(), ...external]);
  const used = new Set(external), siguiente = new Map();
  let ajustados = 0;
  for (const { bien } of rows) {
    const base = bien.codigoPatrimonial;
    if (!base) continue;
    const code = key(base);
    if (frequency.get(code) > 1 || external.has(code)) {
      let numero = siguiente.get(code) ?? 1;
      do { bien.codigoPatrimonial = `${base}-${numero++}`; }
      while (reserved.has(key(bien.codigoPatrimonial)) || used.has(key(bien.codigoPatrimonial)));
      siguiente.set(code, numero); ajustados++;
    }
    assert(bien.codigoPatrimonial.length <= 100);
    assert(!used.has(key(bien.codigoPatrimonial)));
    used.add(key(bien.codigoPatrimonial));
  }
  return ajustados;
}

function createPlan(rows, ambientes) {
  const plan = new Map();
  for (const row of rows) {
    const nombre = equivalencias.get(nombreTaller(row.ambienteExcel));
    assert(nombre, `Ambiente sin equivalencia: ${row.ambienteExcel}.`);
    const matches = ambientes.filter(item => comparable(item.nombre) === comparable(nombre));
    assert.equal(matches.length, 1, `Debe existir un único ambiente llamado ${nombre}.`);
    const destino = matches[0];
    row.bien.ambienteId = destino.id;
    const item = plan.get(destino.id) ?? { destino, rows: [], nombresExcel: new Set() };
    item.rows.push(row); item.nombresExcel.add(row.ambienteExcel); plan.set(destino.id, item);
    for (const [field, max] of Object.entries({ denominacion: 160, codigoInterno: 6, codigoPatrimonial: 100,
      cantidad: 40, marca: 100, modelo: 100, dimensiones: 100, serie: 100, color: 100, observacion: 1200 })) {
      assert(typeof row.bien[field] === 'string' && row.bien[field].length <= max, `Fila ${row.bien.importacion.fila}: excede ${field}; no se recorta.`);
    }
  }
  return [...plan.values()];
}

async function main(file, aplicar) {
  if (!file) throw Error('Uso: node scripts/import-inventario-talleres-local.cjs <archivo.xlsx> [--apply]');
  const parsed = await readInventory(file);
  // This script has no remote mode and never writes teachers, shared goods or SQL Connect.
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  const { initializeApp } = req('firebase-admin/app');
  const { getFirestore, FieldValue } = req('firebase-admin/firestore');
  const app = initializeApp({ projectId: 'cetprosmp-2026' }, 'import-talleres-local');
  const db = getFirestore(app);
  assert.equal(db.projectId, 'cetprosmp-2026');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  try {
    const [catalogo, existentes] = await Promise.all([db.collection('inventarioAmbientes').get(), db.collectionGroup('bienes').get()]);
    const outside = existentes.docs.filter(doc => doc.get('importacion.archivo') !== archivo);
    const internal = new Set(outside.map(doc => doc.get('codigoInterno')).filter(Boolean));
    for (const row of parsed.rows) assert(!internal.has(row.bien.codigoInterno), `Ya existe otro bien con Cod. Int. ${row.bien.codigoInterno}; no se duplicará.`);
    const ajustes = assignUniquePatrimonial(parsed.rows, outside.map(doc => doc.get('codigoPatrimonial')));
    const plan = createPlan(parsed.rows, catalogo.docs.map(doc => ({ ...doc.data(), id: doc.id })));
    const expected = new Map(plan.flatMap(item => item.rows.map(row => [`inventarioAmbientes/${item.destino.id}/bienes/${row.id}`, row.bien])));
    const same = (doc, bien) => doc.exists && Object.entries(bien).every(([key, value]) => isDeepStrictEqual(doc.get(key), value));
    for (const doc of existentes.docs) {
      if (doc.get('importacion.archivo') === archivo) assert(expected.has(doc.ref.path), `Un bien importado cambió de ubicación o archivo: ${doc.ref.path}. No se duplicará.`);
      if (expected.has(doc.ref.path)) assert(same(doc, expected.get(doc.ref.path)), `El bien ${doc.ref.path} fue modificado; no se sobrescribirá.`);
    }
    const existingPaths = new Set(existentes.docs.map(doc => doc.ref.path));
    const nuevos = [...expected.keys()].filter(key => !existingPaths.has(key)).length;
    const resumen = { archivo, hoja: 'Actualizada', sha256: parsed.sha256, bienes: expected.size, nuevos,
      existentes: expected.size - nuevos, codigosPatrimonialesAjustados: ajustes,
      sinCodigoPatrimonial: parsed.rows.filter(row => !row.bien.codigoPatrimonial).length,
      estados: parsed.rows.reduce((counts, { bien }) => (counts[bien.estado] = (counts[bien.estado] ?? 0) + 1, counts), {}),
      destinos: plan.map(({ destino, rows, nombresExcel }) => ({ ambiente: destino.nombre, id: destino.id, nombresExcel: [...nombresExcel], bienes: rows.length })) };
    console.log(JSON.stringify(resumen, null, 2));
    if (!aplicar) return;
    const backup = path.resolve('backups', `inventario-talleres-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, 'original.xlsx'), parsed.original);
    fs.writeFileSync(path.join(backup, 'antes.json'), JSON.stringify({ resumen,
      ambientes: catalogo.docs.map(doc => ({ path: doc.ref.path, data: doc.data() })),
      bienes: existentes.docs.map(doc => ({ path: doc.ref.path, data: doc.data() })),
    }, null, 2));
    fs.writeFileSync(path.join(backup, 'plan.json'), JSON.stringify([...expected].map(([path, data]) => ({ path, data })), null, 2));
    const escritos = [];
    fs.writeFileSync(path.join(backup, 'progreso.json'), JSON.stringify(escritos));
    for (const item of plan) {
      const parent = db.collection('inventarioAmbientes').doc(item.destino.id);
      const added = await db.runTransaction(async transaction => {
        const [parentDoc, ...docs] = await transaction.getAll(parent, ...item.rows.map(row => parent.collection('bienes').doc(row.id)));
        assert(parentDoc.exists && parentDoc.get('nombre') === item.destino.nombre, `El ambiente ${item.destino.nombre} cambió durante la importación.`);
        item.rows.forEach((row, i) => { if (docs[i].exists) assert(same(docs[i], row.bien), `El bien ${row.id} cambió; no se sobrescribirá.`); });
        const fecha = FieldValue.serverTimestamp();
        let added = 0;
        item.rows.forEach((row, i) => {
          if (docs[i].exists) return;
          transaction.create(parent.collection('bienes').doc(row.id), { ...row.bien, creadoEn: fecha, actualizadoEn: fecha }); added++;
        });
        if (added) transaction.update(parent, { actualizadoEn: fecha });
        return added;
      });
      escritos.push({ ambiente: item.destino.nombre, id: item.destino.id, agregados: added });
      fs.writeFileSync(path.join(backup, 'progreso.json'), JSON.stringify(escritos, null, 2));
    }
    const after = await db.collectionGroup('bienes').get();
    const afterMap = new Map(after.docs.map(doc => [doc.ref.path, doc]));
    for (const [path, bien] of expected) assert(same(afterMap.get(path), bien), `Verificación fallida: ${path}.`);
    for (const doc of outside) assert(isDeepStrictEqual(afterMap.get(doc.ref.path)?.data(), doc.data()), `Cambió un bien ajeno a esta importación: ${doc.ref.path}.`);
    assert.equal(after.size, existentes.size + nuevos);
    const resultado = { ...resumen, escritos, verificados: expected.size, anterioresConservados: outside.length, totalBienes: after.size, respaldo: backup };
    fs.writeFileSync(path.join(backup, 'resultado.json'), JSON.stringify(resultado, null, 2));
    console.log(JSON.stringify({ completado: true, agregados: nuevos, verificados: expected.size, anterioresConservados: outside.length, totalBienes: after.size, respaldo: backup }));
  } finally { await db.terminate(); }
}

module.exports = { readInventory, assignUniquePatrimonial, createPlan, nombreTaller };
if (require.main === module) main(process.argv[2], process.argv.includes('--apply')).catch(error => { console.error(error.stack); process.exitCode = 1; });
