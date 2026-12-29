const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { createRequire } = require('node:module');
const req = createRequire(path.resolve(__dirname, '../functions/package.json'));
const ExcelJS = req('exceljs');

const archivo = 'INVENTARIO PERSONAL DE DOCENTES.xlsx';
const inventarioRosalina = 'Inventario dela profesora Rosalina';
const rosa = 'FFF1CEEE';
const turquesa = 'FFB6DDE8';
const personalPorNombre = new Map(Object.entries({
  'romelio figueroa': 33, 'maribel evans': 5, 'sara elvira ostos aguilar': 28,
  'miriam ferrenan': 20, 'richard ramos': 24, 'isabel moscol': 32,
  'marcelina torres': 25, 'dora gonzalo': 11, 'maria teresa blas vega': 18,
  'mary lazo': 21, 'margarita martinez': 23, 'liliana millan': 17,
  'nieves solgorre': 22, 'lila jesus': 16, 'celedonia postillon': 10,
  'sandra lourdes meza ramirez': 29, 'fanny acuna flores': 14,
  'sonia cordero': 26, 'victor hugo zamalloa barrera': 27,
  'walter miraval': 31, 'jose flores': 15, 'walter guevara': 30,
  'ana ramirez': 9, 'enrique palomino': 13,
}));

const comparable = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/^prof\.\s*/, '').replace(/\s+/g, ' ');
const codigoComparable = text => text.trim().toUpperCase();

function cellText(cell) {
  const value = cell.value;
  if (value == null) return '';
  if (typeof value !== 'object') return String(value).trim();
  if ('result' in value) return String(value.result ?? '').trim();
  if (Array.isArray(value.richText)) return value.richText.map(part => part.text ?? '').join('').trim();
  return typeof value.text === 'string' ? value.text.trim() : '';
}

function normalizeState(text) {
  const key = comparable(text);
  if (['', 'r', 'regular'].includes(key)) return 'Regular';
  if (['n', 'nuevo', 'nueva'].includes(key)) return 'Nuevo';
  if (['p', 'perdido'].includes(key)) return 'Perdido';
  if (['b', 'bueno'].includes(key)) return 'Bueno';
  if (['m', 'd', 'malo', 'malogrado', 'roto', 'rotos'].includes(key)) return 'Malo';
  if (['baja', 'chatarra'].includes(key)) return 'Baja';
  throw Error(`Estado sin equivalencia: ${JSON.stringify(text)}.`);
}

async function readInventory(file) {
  const original = fs.readFileSync(file);
  const sha256 = createHash('sha256').update(original).digest('hex');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(original);
  const bloques = [], secciones = [];
  for (const [sheetIndex, sheet] of book.worksheets.entries()) {
    let bloque = null, seccion = '', columnas = null;
    sheet.eachRow((row, fila) => {
      const descriptionCell = row.getCell(3);
      const description = cellText(descriptionCell).replace(/\s+/g, ' ');
      if (!description) return; // The first quantity column is never an item.
      const color = descriptionCell.fill?.fgColor?.argb;
      if (color === rosa) {
        bloque = { docente: description, hoja: sheet.name, fila, bienes: [] };
        bloques.push(bloque); seccion = ''; columnas = null; return;
      }
      if (comparable(description).startsWith('descripcion del bien')) {
        columnas = {};
        row.eachCell((cell, column) => {
          const header = comparable(cellText(cell));
          if (column > 3 && ['cantidad', 'estado', 'ubicacion', 'observaciones'].includes(header)) columnas[header] = column;
        });
        assert(columnas.cantidad && columnas.estado && columnas.ubicacion && columnas.observaciones,
          `Fila ${fila}: falta un encabezado de inventario.`);
        return;
      }
      if (!bloque) throw Error(`Fila ${fila}: no tiene un encabezado de docente rosado.`);
      if (color === turquesa) {
        seccion = description;
        secciones.push({ hoja: sheet.name, fila, docente: bloque.docente, descripcion: seccion });
        return; // Colored sections never become goods, even if they contain a quantity.
      }
      assert(columnas, `Fila ${fila}: faltan los encabezados del bloque de ${bloque.docente}.`);
      const codigoSaa = cellText(row.getCell(1));
      const cantidad = cellText(row.getCell(columnas.cantidad));
      const ubicacion = cellText(row.getCell(columnas.ubicacion));
      const observacion = [seccion, cellText(row.getCell(columnas.observaciones)), ubicacion && `Ubicación: ${ubicacion}`]
        .filter(Boolean).join('\n');
      const estadoOriginal = cellText(row.getCell(columnas.estado));
      const bien = {
        miniatura: '', codigoPatrimonial: '', codigoInterno: '', codigoSaa, cantidad,
        denominacion: description, marca: '', modelo: '', tipo: '', color: '', serie: '',
        dimensiones: '', situacion: '', estado: normalizeState(estadoOriginal), observacion, ambienteId: '',
        importacion: { archivo, hoja: sheet.name, fila, sha256, codigoOriginal: codigoSaa, estadoOriginal, seccion },
      };
      assert(description.length <= 160 && codigoSaa.length <= 100 && cantidad.length <= 40 && observacion.length <= 1200,
        `La fila ${fila} excede el tamaño de un campo; no se recorta información.`);
      bloque.bienes.push({ id: `excel-personal-docentes-${sheetIndex + 1}-${String(fila).padStart(6, '0')}`, bien });
    });
  }
  return { original, sha256, bloques, secciones };
}

function assignUniqueSaa(bloques, existentes = []) {
  const rows = bloques.flatMap(bloque => bloque.bienes);
  const frequency = new Map();
  for (const { bien } of rows) {
    const key = codigoComparable(bien.importacion.codigoOriginal);
    if (key) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  }
  const external = new Set(existentes.filter(Boolean).map(codigoComparable));
  const reserved = new Set([...frequency.keys(), ...external]);
  const used = new Set(external), siguiente = new Map();
  let ajustados = 0;
  for (const { bien } of rows) {
    const base = bien.importacion.codigoOriginal;
    if (!base) continue; // Missing Saa codes stay blank.
    const key = codigoComparable(base);
    let codigo = base;
    if (frequency.get(key) > 1 || external.has(key)) {
      let numero = siguiente.get(key) ?? 1;
      do { codigo = `${base.replace(/-+$/, '')}-${numero++}`; } while (reserved.has(codigoComparable(codigo)) || used.has(codigoComparable(codigo)));
      siguiente.set(key, numero); ajustados++;
    }
    assert(!used.has(codigoComparable(codigo)), 'El código Saa debe ser único.');
    assert(codigo.length <= 100);
    used.add(codigoComparable(codigo)); bien.codigoSaa = codigo;
  }
  return ajustados;
}

async function main(file, aplicar) {
  if (!file) throw Error('Uso: node scripts/import-inventario-docentes-local.cjs <archivo.xlsx> [--apply]');
  // This importer has no remote mode and never changes SQL Connect or Personal.
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  process.env.DATA_CONNECT_EMULATOR_HOST = '127.0.0.1:9399';
  process.env.FUNCTIONS_EMULATOR = 'true';
  process.env.GCLOUD_PROJECT = 'cetprosmp-2026';
  const parsed = await readInventory(file);
  const api = require('../functions/lib/modules/inventarios/handlers.js');
  const { dataConnect } = require('../functions/lib/modules/core/dataConnectCore.js');
  const { getFirestore, FieldPath, FieldValue } = req('firebase-admin/firestore');
  const db = getFirestore();
  assert.equal(db.projectId, 'cetprosmp-2026');
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8080');
  const context = { auth: { uid: 'import-inventario-docentes-local', token: { level: 600, roleId: 600 } } };
  try {
    const [catalogo, { personal }, existentes] = await Promise.all([
      api.listInventarioCatalogo.run(null, context), api.listInventarioPersonal.run(null, context),
      db.collectionGroup('bienes').orderBy(FieldPath.documentId()).get(),
    ]);
    const imported = existentes.docs.filter(doc => doc.get('importacion.archivo') === archivo);
    const ajustes = assignUniqueSaa(parsed.bloques, existentes.docs.filter(doc => doc.get('importacion.archivo') !== archivo).map(doc => doc.get('codigoSaa')));
    const shared = catalogo.comunes.filter(item => item.personalIds.length === 2 && item.personalIds.includes(12) && item.personalIds.includes(34));
    const rosalina = catalogo.comunes.filter(item => [comparable(inventarioRosalina), 'bienes - profesora rosalina cadillo'].includes(comparable(item.nombre)));
    assert.equal(shared.length, 1, 'Debe existir un único común de Doris e Isaias.');
    assert.equal(rosalina.length, 1, 'Debe existir el común de tránsito de Rosalina.');
    const plan = [];
    for (const bloque of parsed.bloques) {
      const nombre = comparable(bloque.docente);
      let ref, parent, destino;
      if (nombre === 'doris jimenez - john grijalba' || nombre === 'rosalina cadillo') {
        destino = nombre === 'rosalina cadillo' ? rosalina[0] : shared[0];
        ref = db.collection('inventarioComunes').doc(destino.id);
      } else {
        const personalId = personalPorNombre.get(nombre);
        assert(personalId, `Falta vincular a Personal: ${bloque.docente}`);
        const person = personal.find(item => item.personalId === personalId);
        assert(person, `Personal ${personalId} ya no existe.`);
        const inventario = catalogo.docentes.find(item => item.personalId === personalId);
        ref = db.collection('inventarioDocentes').doc(inventario?.id ?? `personal-${personalId}`);
        if (!inventario) {
          const detail = await dataConnect.executeGraphql(`query PersonalNuevoInventario($id: Int!) {
            personal(id: $id) { id userId user { documentId } }
          }`, { variables: { id: personalId } });
          assert(detail.data.personal);
          parent = { personalId, nombre: person.nombre, ambienteIds: catalogo.ambientes.filter(item =>
            item.responsables.some(name => comparable(name) === comparable(person.nombre) || comparable(name) === nombre)).map(item => item.id),
            userId: detail.data.personal.userId ?? null, documentId: detail.data.personal.user?.documentId ?? null };
        }
      }
      plan.push({ ...bloque, ref, parent, destino: destino?.nombre ?? catalogo.docentes.find(item => item.id === ref.id)?.nombre ?? parent.nombre });
    }
    assert.equal(new Set(plan.map(item => item.ref.path)).size, plan.length, 'Dos bloques no deben fusionarse en un inventario.');
    const expected = new Map(plan.flatMap(item => item.bienes.map(row => [`${item.ref.path}/bienes/${row.id}`, row.bien])));
    for (const doc of imported) assert(expected.has(doc.ref.path), `Un bien previamente importado cambió de inventario o de fila: ${doc.ref.path}. No se duplicará.`);
    for (const doc of existentes.docs) if (expected.has(doc.ref.path)) {
      assert(Object.entries(expected.get(doc.ref.path)).every(([key, value]) => isDeepStrictEqual(doc.get(key), value)),
        `La ficha ${doc.ref.path} tiene cambios. No se sobrescribirá.`);
    }
    const parentSnapshots = await db.getAll(...plan.map(item => item.ref));
    parentSnapshots.forEach((doc, index) => assert(doc.exists || plan[index].parent, `El destino ${doc.ref.path} ya no existe.`));
    const existingPaths = new Set(existentes.docs.map(doc => doc.ref.path));
    const total = expected.size, nuevos = [...expected.keys()].filter(key => !existingPaths.has(key)).length;
    const resumen = { archivo, sha256: parsed.sha256, inventarios: plan.length, secciones: parsed.secciones.length,
      bienes: total, nuevos, existentes: total - nuevos, codigosAjustados: ajustes,
      estados: [...expected.values()].reduce((counts, bien) => (counts[bien.estado] = (counts[bien.estado] ?? 0) + 1, counts), {}),
      destinos: plan.map(item => ({ docenteExcel: item.docente, inventario: item.ref.path, nombre: item.destino, bienes: item.bienes.length, nuevoInventario: Boolean(item.parent) })) };
    console.log(JSON.stringify(resumen, null, 2));
    if (!aplicar) return;
    const backup = path.resolve('backups', `inventario-docentes-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, 'original.xlsx'), parsed.original);
    const targets = new Set(plan.map(item => item.ref.path));
    fs.writeFileSync(path.join(backup, 'antes.json'), JSON.stringify({ resumen,
      inventarios: parentSnapshots.map(doc => ({ path: doc.ref.path, exists: doc.exists, data: doc.data() ?? null })),
      bienes: existentes.docs.filter(doc => targets.has(doc.ref.parent.parent?.path)).map(doc => ({ path: doc.ref.path, data: doc.data() })),
    }, null, 2));
    const escritos = [];
    fs.writeFileSync(path.join(backup, 'progreso.json'), JSON.stringify(escritos));
    for (const item of plan) {
      const added = await db.runTransaction(async transaction => {
        const docs = await transaction.getAll(item.ref, ...item.bienes.map(row => item.ref.collection('bienes').doc(row.id)));
        const parentDoc = docs[0];
        assert(parentDoc.exists || item.parent, `El inventario ${item.ref.path} ya no existe.`);
        let added = 0;
        // Validate the entire block before writing any of its goods.
        item.bienes.forEach((row, index) => {
          const actual = docs[index + 1];
          if (actual.exists) assert(Object.entries(row.bien).every(([key, value]) => isDeepStrictEqual(actual.get(key), value)),
            `La fila ${row.bien.importacion.fila} cambió; no se sobrescribirá.`);
        });
        const fecha = FieldValue.serverTimestamp();
        item.bienes.forEach((row, index) => {
          if (docs[index + 1].exists) return;
          transaction.create(item.ref.collection('bienes').doc(row.id), { ...row.bien, creadoEn: fecha, actualizadoEn: fecha }); added++;
        });
        if (!parentDoc.exists) transaction.create(item.ref, { ...item.parent, creadoEn: fecha, actualizadoEn: fecha });
        else if (added) transaction.update(item.ref, { actualizadoEn: fecha });
        return added;
      });
      escritos.push({ inventario: item.ref.path, agregados: added });
      fs.writeFileSync(path.join(backup, 'progreso.json'), JSON.stringify(escritos, null, 2));
    }
    // Read back every imported field; sections and headers must not exist as goods.
    let verificados = 0;
    for (const item of plan) {
      const saved = await item.ref.collection('bienes').get();
      for (const row of item.bienes) {
        const actual = saved.docs.find(doc => doc.id === row.id);
        assert(actual && Object.entries(row.bien).every(([key, value]) => isDeepStrictEqual(actual.get(key), value)), `Verificación fallida: ${row.id}`);
        verificados++;
      }
    }
    assert.equal(verificados, total);
    fs.writeFileSync(path.join(backup, 'resultado.json'), JSON.stringify({ ...resumen, escritos, verificados }, null, 2));
    console.log(JSON.stringify({ completado: true, agregados: escritos.reduce((sum, row) => sum + row.agregados, 0), verificados, respaldo: backup }));
  } finally { await db.terminate(); }
}

module.exports = { readInventory, normalizeState, assignUniqueSaa, inventarioRosalina };
if (require.main === module) main(process.argv[2], process.argv.includes('--apply')).catch(error => { console.error(error.stack); process.exitCode = 1; });
