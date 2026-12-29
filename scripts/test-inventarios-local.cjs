const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const req = createRequire(path.join(root, 'functions/package.json'));
// Use a separate emulator without imported user data: renumbering spans the whole catalog.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8086';
process.env.DATA_CONNECT_EMULATOR_HOST = '127.0.0.1:9399';
process.env.FUNCTIONS_EMULATOR = 'true';
const projectId = `demo-inv-${Date.now()}`;
process.env.GCLOUD_PROJECT = projectId;
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId });
req('firebase-admin/app').initializeApp({ projectId });
const { getFirestore, Timestamp } = req('firebase-admin/firestore');
const db = getFirestore();
const api = { ...require('../functions/lib/modules/inventarios/handlers.js'), ...require('../functions/lib/modules/inventarios/sesion.js'), ...require('../functions/lib/modules/inventarios/imagenes.js') };
const context = { auth: { uid: 'inventory-test', token: { level: 600, roleId: 600 } } };
const run = (name, input, auth = context) => api[name].run(input, auth);
const refs = [];

async function seed(suffix, count = 25) {
  const prefix = `test-${Date.now()}-${suffix}`;
  const origin = db.collection('inventarioAmbientes').doc(`${prefix}-origen`);
  const destination = db.collection('inventarioAmbientes').doc(`${prefix}-destino`);
  const teacher = db.collection('inventarioDocentes').doc(`${prefix}-docente`);
  refs.push(origin, destination, teacher);
  const name = `Docente ${suffix}`;
  const key = { tipo: 'ambiente', inventarioId: origin.id };
  const created = Timestamp.fromDate(new Date('2020-01-01T00:00:00Z'));
  const batch = db.batch();
  batch.set(origin, { codigo: 'T01', nombre: `Origen ${suffix}`, responsables: [name], orden: 1 });
  batch.set(destination, { codigo: 'T02', nombre: `Destino ${suffix}`, responsables: [], orden: 2 });
  batch.set(teacher, { nombre: name, ambienteIds: [origin.id] });
  const goods = Array.from({ length: count }, (_, index) => ({
    id: `bien-${String(index).padStart(3, '0')}`, denominacion: `Bien ${String(index).padStart(3, '0')}`,
    codigoInterno: String(700000 + index), codigoPatrimonial: '', miniatura: '', marca: 'Marca', modelo: 'Modelo',
    tipo: '', color: '', serie: `Serie ${index}`, dimensiones: '', situacion: '', estado: 'Bueno', observacion: '', ambienteId: origin.id,
  }));
  goods.forEach(({ id, ...bien }) => batch.set(origin.collection('bienes').doc(id), { ...bien, creadoEn: created, actualizadoEn: created }));
  await batch.commit();
  return { origin, destination, teacher, key, goods, created, name };
}

async function cleanup() {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8086');
  assert.equal(db.projectId, projectId);
  for (const ref of refs.splice(0)) {
    assert(ref.id.startsWith('test-') || /^[a-f0-9-]{36}$/.test(ref.id) || (ref.parent.id === 'inventarioComunes' && /^comun-[a-f0-9]{32}$/.test(ref.id)));
    await db.recursiveDelete(ref);
  }
  await db.collection('inventarioSecuencias').doc('ambientes-a').delete();
  await db.collection('inventarioSecuencias').doc('comunes').delete();
}

async function numbering() {
  const prefix = `test-${Date.now()}-serie`;
  const ambientes = db.collection('inventarioAmbientes');
  const teacher = db.collection('inventarioDocentes').doc(`${prefix}-docente`);
  refs.push(teacher);
  await teacher.set({ nombre: 'Responsable serie', ambienteIds: [] });
  const create = async (suffix, codigo) => {
    const ref = ambientes.doc(`${prefix}-${suffix}`); refs.push(ref);
    const request = { inventarioId: ref.id, inventario: { codigo, nombre: suffix, responsables: ['Responsable serie'] } };
    const response = await run('createInventarioAmbiente', request);
    return { ref, request, response };
  };
  const codes = async () => {
    const rows = (await run('listInventarioCatalogo')).ambientes;
    const numbers = rows.map(row => Number(/^A(\d+)-/.exec(row.codigo)[1]));
    assert.deepEqual(numbers, rows.map((_, i) => i + 1), 'The catalog is ordered with no gaps or repeated numbers');
    return rows.map(row => row.codigo);
  };
  const first = await create('primero', 'A01-T01');
  assert.equal((await first.ref.get()).get('piso'), 1, 'New environments default to the first floor');
  const middle = await create('segundo', 'A02-T02');
  const last = await create('tercero', 'A03-T03');
  await last.ref.collection('bienes').doc('test-bien').set({ denominacion: 'Conservar', ambienteId: last.ref.id });
  assert.deepEqual(await codes(), ['A01-T01', 'A02-T02', 'A03-T03']);
  const inserted = await create('insertado', 'A02-T02');
  assert.deepEqual(await codes(), ['A01-T01', 'A02-T02', 'A03-T02', 'A04-T03'], 'An identical code inserts and shifts the occupied position');
  const beforeRetry = await inserted.ref.get();
  assert.equal((await run('createInventarioAmbiente', inserted.request)).codigo, 'A02-T02');
  assert((await inserted.ref.get()).updateTime.isEqual(beforeRetry.updateTime), 'Retrying an acknowledged creation does not write or renumber anything');
  await assert.rejects(run('createInventarioAmbiente', { ...inserted.request, inventario: { ...inserted.request.inventario, nombre: 'Otros datos' } }), error => error.code === 'already-exists');
  await assert.rejects(run('createInventarioAmbiente', { ...inserted.request, inventario: { ...inserted.request.inventario, piso: 2 } }), error => error.code === 'already-exists');
  assert.deepEqual(await codes(), ['A01-T01', 'A02-T02', 'A03-T02', 'A04-T03'], 'A repeated request never inserts twice');
  const key = ref => ({ tipo: 'ambiente', inventarioId: ref.id });
  await assert.rejects(run('deleteInventario', key(last.ref)), error => error.code === 'failed-precondition');
  assert.deepEqual(await codes(), ['A01-T01', 'A02-T02', 'A03-T02', 'A04-T03'], 'A refused deletion does not renumber anything');
  await run('deleteInventario', key(middle.ref));
  assert.deepEqual(await codes(), ['A01-T01', 'A02-T02', 'A03-T03']);
  assert.deepEqual((await last.ref.collection('bienes').doc('test-bien').get()).data(), { denominacion: 'Conservar', ambienteId: last.ref.id });
  assert((await teacher.get()).get('ambienteIds').includes(last.ref.id), 'Renumbering preserves staff links');
  assert(!(await teacher.get()).get('ambienteIds').includes(middle.ref.id), 'Deletion removes only the deleted link');
  await run('updateInventario', { ...key(last.ref), inventario: { nombre: 'Tercero editado', codigo: 'A01-T03', responsables: ['Responsable serie'] } });
  assert.deepEqual(await codes(), ['A01-T03', 'A02-T01', 'A03-T02'], 'Editing a position shifts the other environments');
  await run('deleteInventario', key(first.ref));
  assert.deepEqual(await codes(), ['A01-T03', 'A02-T02']);
  const appended = await create('final', 'A99-FINAL');
  assert.equal(appended.response.codigo, 'A03-FINAL', 'An out-of-range position appends without a gap');
  await run('deleteInventario', key(appended.ref));
  assert.deepEqual(await codes(), ['A01-T03', 'A02-T02']);
  await Promise.all([create('simultaneo-uno', 'A01-NUEVO'), create('simultaneo-dos', 'A01-NUEVO')]);
  const concurrent = await codes();
  assert.deepEqual(concurrent, ['A01-NUEVO', 'A02-NUEVO', 'A03-T03', 'A04-T02'], 'Concurrent insertions serialize without duplicate positions');
  const invalid = ambientes.doc(`${prefix}-invalido`); refs.push(invalid);
  await assert.rejects(run('createInventarioAmbiente', { inventarioId: invalid.id, inventario: { codigo: 'A00-MAL', nombre: 'Inválido', responsables: [] } }), error => error.code === 'invalid-argument');
  assert.deepEqual(await codes(), concurrent);
  assert.equal((await run('createInventarioAmbiente', inserted.request)).codigo, 'A04-T02', 'A delayed retry returns the current code after later renumbering');
  await inserted.ref.update({ solicitudCreacion: req('firebase-admin/firestore').FieldValue.delete() });
  assert.equal((await run('createInventarioAmbiente', inserted.request)).codigo, 'A04-T02', 'Creations made before this fix also recover successfully');
  const simultaneous = ambientes.doc(`${prefix}-misma-solicitud`); refs.push(simultaneous);
  const repeatedRequest = { inventarioId: simultaneous.id, inventario: { codigo: 'A01-UNA', nombre: 'Una sola alta', responsables: [] } };
  const responses = await Promise.all([run('createInventarioAmbiente', repeatedRequest), run('createInventarioAmbiente', repeatedRequest)]);
  assert.deepEqual(responses[0], responses[1]);
  assert.deepEqual(await codes(), ['A01-UNA', 'A02-NUEVO', 'A03-NUEVO', 'A04-T03', 'A05-T02'], 'Concurrent retries insert the same ID exactly once');
  assert((await last.ref.collection('bienes').doc('test-bien').get()).exists);
  console.log('Inventarios, correlativos: inserción ocupada, eliminación intermedia, límites, edición, reintentos y concurrencia sin perder bienes ni vínculos: correctos.');
}

async function backend() {
  const f = await seed('backend');
  for (const name of ['createInventarioAmbiente', 'updateInventario', 'deleteInventario', 'transferInventarioBienes']) {
    await assert.rejects(run(name, {}, {}), error => error.code === 'unauthenticated');
    process.env.FUNCTIONS_EMULATOR = 'false';
    await assert.rejects(run(name, {}), error => error.code === 'failed-precondition');
    process.env.FUNCTIONS_EMULATOR = 'true';
  }
  const first = await run('listInventarioBienes', { ...f.key, resumen: true, despuesDe: null });
  assert.equal(first.bienes.length, 20);
  assert.deepEqual(Object.keys(first.bienes[0]).sort(), ['codigoInterno', 'denominacion', 'id']);
  const last = await run('listInventarioBienes', { ...f.key, resumen: true, despuesDe: first.siguiente });
  assert.equal(last.bienes.length, 5);
  assert.equal(last.siguiente, null);

  await run('updateInventario', { ...f.key, inventario: { codigo: 'T03', nombre: 'Origen editado', piso: 3, responsables: [] } });
  assert.equal((await f.origin.get()).get('piso'), 3);
  assert.deepEqual((await f.teacher.get()).get('ambienteIds'), []);
  await run('updateInventario', { ...f.key, inventario: { codigo: 'T03', nombre: 'Origen editado', responsables: [f.name] } });
  assert.equal((await f.origin.get()).get('piso'), 3, 'Older clients without piso preserve the existing floor');
  for (const piso of [0, -1, 1.5, '2', null]) {
    await assert.rejects(run('updateInventario', { ...f.key, inventario: { codigo: 'T03', nombre: 'Origen editado', piso, responsables: [f.name] } }), error => error.code === 'invalid-argument');
  }
  assert.equal((await f.origin.get()).get('piso'), 3);
  assert.deepEqual((await f.teacher.get()).get('ambienteIds'), [f.origin.id]);
  await assert.rejects(run('updateInventario', { ...f.key, inventario: { codigo: 'T02', nombre: 'Duplicado', responsables: [] } }), error => error.code === 'already-exists');
  assert.equal((await f.origin.get()).get('nombre'), 'Origen editado');
  await run('updateInventario', { tipo: 'docente', inventarioId: f.teacher.id, inventario: { nombre: 'Docente editado', ambienteIds: [f.origin.id, f.destination.id] } });
  for (const ref of [f.origin, f.destination]) assert.deepEqual((await ref.get()).get('responsables'), ['Docente editado']);

  await assert.rejects(run('deleteInventario', f.key), error => error.code === 'failed-precondition');
  const transfer = { ...f.key, ambienteId: f.destination.id, bienIds: [f.goods[0].id, f.goods[24].id] };
  await assert.rejects(run('transferInventarioBienes', { ...transfer, ambienteId: f.origin.id }), error => error.code === 'invalid-argument');
  await assert.rejects(run('transferInventarioBienes', { ...transfer, bienIds: [f.goods[0].id, 'missing'] }), error => error.code === 'failed-precondition');
  assert((await f.origin.collection('bienes').doc(f.goods[0].id).get()).exists);
  assert.equal((await f.destination.collection('bienes').get()).size, 0);
  const collision = f.destination.collection('bienes').doc(f.goods[0].id);
  await collision.set({ denominacion: 'Colisión' });
  await assert.rejects(run('transferInventarioBienes', transfer), error => error.code === 'already-exists');
  assert((await f.origin.collection('bienes').doc(f.goods[24].id).get()).exists);
  assert(!(await f.destination.collection('bienes').doc(f.goods[24].id).get()).exists);
  await collision.delete();
  await f.origin.collection('bienes').doc(f.goods[0].id).update({ observacion: 'Última edición' });
  assert.equal((await run('transferInventarioBienes', transfer)).transferidos, 2);
  const moved = await f.destination.collection('bienes').doc(f.goods[0].id).get();
  assert.equal(moved.get('ambienteId'), f.destination.id);
  assert.equal(moved.get('observacion'), 'Última edición');
  assert.equal(moved.get('serie'), f.goods[0].serie);
  assert(moved.get('creadoEn').isEqual(f.created));
  for (const id of transfer.bienIds) assert(!(await f.origin.collection('bienes').doc(id).get()).exists);
  const { id: ignored, ...teacherGood } = f.goods[0];
  await f.teacher.collection('bienes').doc('bien-docente').set(teacherGood);
  await run('transferInventarioBienes', { tipo: 'docente', inventarioId: f.teacher.id, ambienteId: f.destination.id, bienIds: ['bien-docente'] });
  assert(!(await f.teacher.collection('bienes').doc('bien-docente').get()).exists);
  assert.equal((await f.destination.collection('bienes').doc('bien-docente').get()).get('ambienteId'), f.destination.id);

  const remaining = await f.origin.collection('bienes').get();
  await run('transferInventarioBienes', { ...transfer, bienIds: remaining.docs.map(doc => doc.id) });
  await run('deleteInventario', f.key);
  assert(!(await f.origin.get()).exists);
  assert.deepEqual((await f.teacher.get()).get('ambienteIds'), [f.destination.id]);
  await run('deleteInventario', { tipo: 'docente', inventarioId: f.teacher.id });
  assert.deepEqual((await f.destination.get()).get('responsables'), []);
  assert.equal((await f.destination.collection('bienes').get()).size, 26);
  console.log('Inventarios, emulador: edición, vínculos, permisos, restricción local, paginación, transferencias atómicas y eliminación sin bienes huérfanos: correctos.');
}

async function saaFields() {
  const f = await seed('saa', 0);
  const key = { tipo: 'docente', inventarioId: f.teacher.id };
  const good = { miniatura: '', codigoInterno: '', codigoPatrimonial: '746481192285-1', codigoSaa: 'DOC-SAA-01', cantidad: '3 docenas',
    denominacion: 'Bien sin codigo interno ni ambiente', marca: '', modelo: '', tipo: '', color: '', serie: '', dimensiones: '',
    situacion: '', estado: 'Nuevo', observacion: 'HERRAMIENTAS\nUso frecuente', ambienteId: '' };
  await run('saveInventarioBien', { ...key, id: 'bien-saa', bien: good, editar: false });
  const ref = f.teacher.collection('bienes').doc('bien-saa');
  for (const estado of ['Nuevo', 'Bueno', 'Regular', 'Malo', 'Perdido', 'Baja']) {
    await run('saveInventarioBien', { ...key, id: 'bien-saa', bien: { ...good, estado }, editar: true });
    assert.equal((await ref.get()).get('estado'), estado);
  }
  const saved = await ref.get();
  assert.equal(saved.get('codigoInterno'), ''); assert.equal(saved.get('ambienteId'), '');
  assert.equal(saved.get('codigoSaa'), good.codigoSaa); assert.equal(saved.get('cantidad'), good.cantidad);
  const summary = await run('listInventarioBienes', { ...key, resumen: true });
  assert.equal(summary.bienes[0].codigoSaa, good.codigoSaa);
  const legacy = { ...good }; delete legacy.codigoSaa; delete legacy.cantidad;
  await run('saveInventarioBien', { ...key, id: 'bien-saa', bien: legacy, editar: true });
  assert.equal((await ref.get()).get('codigoSaa'), good.codigoSaa, 'Older forms cannot erase the new fields');
  assert.equal((await ref.get()).get('cantidad'), good.cantidad, 'An edit without quantity preserves the saved value');
  assert.equal((await ref.get()).get('codigoPatrimonial'), '746481192285-1');
  for (const [id, cantidad] of [['cantidad-omitida', undefined], ['cantidad-vacia', '']]) {
    await run('saveInventarioBien', { ...key, id, bien: { ...good, cantidad }, editar: false });
    assert.equal((await f.teacher.collection('bienes').doc(id).get()).get('cantidad'), '1', 'New goods default to one');
  }
  await run('saveInventarioBien', { ...key, id: 'bien-saa', bien: { ...good, codigoPatrimonial: '74080500AL10' }, editar: true });
  assert.equal((await ref.get()).get('codigoPatrimonial'), '74080500AL10');
  for (const patch of [{ codigoSaa: 'a'.repeat(101) }, { cantidad: 'a'.repeat(41) }, { codigoInterno: '12' }, { estado: 'D' },
    { codigoPatrimonial: 'a'.repeat(101) }, { codigoPatrimonial: '746481192285-0' }, { codigoPatrimonial: '7464/8119' }]) {
    await assert.rejects(run('saveInventarioBien', { ...key, id: 'bien-saa', bien: { ...good, ...patch }, editar: true }), error => error.code === 'invalid-argument');
  }
  await run('transferInventarioBienes', { ...key, ambienteId: f.origin.id, bienIds: ['bien-saa'] });
  const moved = f.origin.collection('bienes').doc('bien-saa');
  assert.equal((await moved.get()).get('codigoSaa'), good.codigoSaa);
  assert.equal((await moved.get()).get('cantidad'), good.cantidad);
  await run('saveInventarioBien', { ...f.key, id: 'bien-saa', bien: { ...good, ambienteId: f.origin.id }, editar: true });
  assert.equal((await moved.get()).get('codigoInterno'), '', 'Imported goods remain editable after a transfer to an environment');
  await assert.rejects(run('saveInventarioBien', { ...f.key, id: 'bien-saa', bien: good, editar: true }), error => error.code === 'invalid-argument');
  console.log('Inventarios, Saa y cantidades: campos de texto, seis estados, codigos opcionales, inventarios personales sin ambiente y transferencias sin perder campos: correctos.');
}

async function generalList() {
  const f = await seed('general', 105);
  const { id, ...bien } = f.goods[0];
  await f.destination.collection('bienes').doc(id).set(bien);
  await f.teacher.collection('bienes').doc(id).set(bien);
  const foreign = db.collection('ajeno').doc(`test-${Date.now()}-otro`); refs.push(foreign);
  const batch = db.batch();
  for (let index = 0; index < 25; index++) batch.set(foreign.collection('bienes').doc(`externo-${index}`), { denominacion: 'No es inventario institucional' });
  await batch.commit();
  await assert.rejects(run('listInventarioBienes', { general: true }, {}), error => error.code === 'unauthenticated');
  const first = await run('listInventarioBienes', { general: true, despuesDe: null });
  const last = await run('listInventarioBienes', { general: true, despuesDe: first.siguiente });
  const all = [...first.bienes, ...last.bienes];
  assert.equal(first.bienes.length, 100);
  assert.equal(first.total, 107, 'The total excludes goods from unrelated collections');
  assert.equal(last.total, 107);
  assert.equal(all.length, 107);
  assert.equal(new Set(all.map(row => row.ruta)).size, 107, 'The same good ID in different inventories remains distinct');
  assert(all.every(row => ['ambiente', 'docente'].includes(row.tipoInventario)));
  assert(all.every(row => !('creadoEn' in row) && !('actualizadoEn' in row)));
  assert.equal(last.siguiente, null);
  const selected = await run('listInventarioBienes', { general: true, tipo: 'docente', inventarioId: f.teacher.id });
  assert.equal(selected.bienes.length, 1);
  assert.equal(selected.total, 1);
  assert.equal(selected.bienes[0].tipoInventario, 'docente');
  await assert.rejects(run('listInventarioBienes', { general: true, tipo: 'docente', inventarioId: f.teacher.id, despuesDe: first.siguiente }), error => error.code === 'invalid-argument');
  await assert.rejects(run('listInventarioBienes', { general: true, despuesDe: 'ajeno/test-otro/bienes/externo' }), error => error.code === 'invalid-argument');
  const filtered = await run('listInventarioBienes', { general: true, ...f.key });
  const filteredLast = await run('listInventarioBienes', { general: true, ...f.key, despuesDe: filtered.siguiente });
  assert.equal(filtered.total, 105);
  assert.equal(filtered.bienes.length + filteredLast.bienes.length, 105);
  const individual = await run('listInventarioBienes', { ...f.key });
  assert.equal(individual.bienes.length, 100);
  assert.equal(individual.total, 105);
  const individualLast = await run('listInventarioBienes', { ...f.key, despuesDe: individual.siguiente, incluirTotal: false });
  assert.equal(individualLast.bienes.length, 5);
  assert.equal(individualLast.siguiente, null);
  assert.equal(individualLast.total, undefined, 'Later pages can reuse the exact total');
  const inventarios = [{ tipo: 'docente', inventarioId: f.teacher.id }, f.key, f.key];
  const combined = await run('listInventarioBienes', { general: true, inventarios });
  const combinedLast = await run('listInventarioBienes', { general: true, inventarios: [...inventarios].reverse(), despuesDe: combined.siguiente });
  const combinedRows = [...combined.bienes, ...combinedLast.bienes];
  assert.equal(combined.total, 106);
  assert.equal(combinedRows.length, 106, 'Multiple selection includes both environments and teachers without duplicating repeated selections');
  assert.equal(new Set(combinedRows.map(row => row.ruta)).size, 106);
  assert(!combinedRows.some(row => row.inventarioId === f.destination.id));
  assert.equal(combinedLast.siguiente, null);
  for (const size of [15, 30, 50, 100]) {
    const rows = [];
    let cursor = null;
    do {
      const result = await run('listInventarioBienes', { general: true, pageSize: size, despuesDe: cursor, incluirTotal: cursor === null });
      assert(result.bienes.length <= size);
      if (cursor === null) assert.equal(result.total, 107);
      rows.push(...result.bienes);
      cursor = result.siguiente;
    } while (cursor);
    assert.equal(rows.length, 107);
    assert.equal(new Set(rows.map(row => row.ruta)).size, 107);
    const individualPage = await run('listInventarioBienes', { ...f.key, pageSize: size });
    assert.equal(individualPage.bienes.length, size);
    assert.equal(individualPage.total, 105);
  }
  for (const invalidSize of [0, -1, 20, 101, 1.5, '100', null]) {
    for (const request of [{ general: true }, f.key]) {
      await assert.rejects(run('listInventarioBienes', { ...request, pageSize: invalidSize }), error => error.code === 'invalid-argument');
    }
  }
  for (const invalid of ['docente', [null], [{ tipo: 'invalido', inventarioId: f.teacher.id }]]) {
    await assert.rejects(run('listInventarioBienes', { general: true, inventarios: invalid }), error => error.code === 'invalid-argument');
  }
  console.log('Inventarios, bienes institucionales: paginación, IDs repetidos, filtros, permisos y aislamiento de otras colecciones: correctos.');
}

async function comunes() {
  const f = await seed('comunes', 0);
  const { personal } = await run('listInventarioPersonal');
  const members = [12, 34];
  const result = await run('createInventarioComun', { personalIds: members });
  const ref = db.collection('inventarioComunes').doc(result.id); refs.push(ref);
  const saved = (await ref.get()).data();
  assert.equal(saved.nombre, 'Doris Jimenez - Isaias Grijalba');
  assert.deepEqual(saved.personalIds, members);
  assert.deepEqual(saved.integrantes.map(p => p.personalId), members);
  assert(saved.integrantes.every(p => personal.some(row => row.personalId === p.personalId)));
  const repeated = await run('createInventarioComun', { personalIds: [...members].reverse() });
  assert.equal(repeated.id, result.id, 'Reversing the members does not create another shared inventory');
  const third = personal.find(p => !members.includes(p.personalId) && p.nickName);
  const group3 = await run('createInventarioComun', { personalIds: [...members, third.personalId] });
  const ref3 = db.collection('inventarioComunes').doc(group3.id); refs.push(ref3);
  assert.equal((await ref3.get()).get('integrantes').length, 3, 'Groups accept more than two members');
  for (const personalIds of [[], null, [12, 12], [12, '34'], [12, -1]]) {
    await assert.rejects(run('createInventarioComun', { personalIds }), error => error.code === 'invalid-argument');
  }
  await assert.rejects(run('createInventarioComun', { personalIds: [12, 2147483647] }), error => error.code === 'not-found');
  await assert.rejects(run('createInventarioComun', { personalIds: members }, {}), error => error.code === 'unauthenticated');
  const key = { tipo: 'comun', inventarioId: result.id };
  const good = { ...f.goods[0], miniatura: '', codigoInterno: '990001', codigoPatrimonial: '', denominacion: 'Bien compartido',
    marca: '', modelo: '', tipo: '', color: '', serie: '', dimensiones: '', situacion: '', estado: 'Bueno', observacion: '', ambienteId: f.origin.id };
  await run('saveInventarioBien', { ...key, id: 'bien-compartido', bien: good, editar: false });
  const update = personalIds => run('updateInventario', { ...key, inventario: { personalIds } });
  await assert.rejects(update([...members, third.personalId]), error => error.code === 'already-exists');
  await assert.rejects(update([12, 12]), error => error.code === 'invalid-argument');
  assert.deepEqual((await ref.get()).get('personalIds'), members, 'Rejected edits preserve the members');
  await assert.rejects(run('updateInventario', { tipo: 'comun', inventarioId: 'missing', inventario: { personalIds: members } }), error => error.code === 'not-found');
  await assert.rejects(run('updateInventario', { ...key, inventario: { personalIds: members } }, {}), error => error.code === 'unauthenticated');
  await update([34, 12]);
  assert.equal((await ref.get()).get('nombre'), 'Isaias Grijalba - Doris Jimenez');
  assert.equal((await run('createInventarioComun', { personalIds: members })).id, ref.id);
  await update([12, third.personalId]);
  assert.equal((await ref.get()).get('integrantes')[1].personalId, third.personalId);
  assert((await ref.collection('bienes').doc('bien-compartido').get()).exists, 'Editing members preserves the goods and inventory ID');
  const recreated = await run('createInventarioComun', { personalIds: members });
  assert.notEqual(recreated.id, ref.id, 'Former members can form a separate group after an edit');
  refs.push(db.collection('inventarioComunes').doc(recreated.id));
  assert.equal((await run('listInventarioBienes', { ...key })).bienes.length, 1);
  assert((await f.teacher.collection('bienes').get()).empty, 'Shared goods are never copied to teachers');
  const filtered = await run('listInventarioBienes', { general: true, ...key });
  assert.equal(filtered.bienes.length, 1);
  assert.equal(filtered.bienes[0].tipoInventario, 'comun');
  const all = await run('listInventarioBienes', { general: true });
  assert.equal(all.bienes.length, 1, 'The global list shows a shared good exactly once');
  await run('saveInventarioBien', { ...key, id: 'bien-compartido', bien: { ...good, ambienteId: f.destination.id }, editar: true });
  assert((await ref.collection('bienes').doc('bien-compartido').get()).exists, 'Changing the physical location preserves common ownership');
  assert((await f.destination.collection('bienes').get()).empty);
  await assert.rejects(run('deleteInventario', key), error => error.code === 'failed-precondition');
  await run('transferInventarioBienes', { ...key, ambienteId: f.destination.id, bienIds: ['bien-compartido'] });
  assert((await ref.collection('bienes').get()).empty);
  assert.equal((await f.destination.collection('bienes').get()).size, 1, 'Transferring removes the source instead of duplicating the good');
  await run('deleteInventario', key);
  assert(!(await ref.get()).exists);
  console.log('Inventarios, comunes: nombres desde Personal, grupos de 3, validaciones, permisos, propiedad sin duplicados y traslado: correctos.');
}

async function comunesSinAsignar() {
  const f = await seed('transito', 0);
  const created = await run('createInventarioComun', { nombre: 'Bienes en transito', personalIds: [] });
  const ref = db.collection('inventarioComunes').doc(created.id); refs.push(ref);
  const other = await run('createInventarioComun', { nombre: 'Pendientes de ubicacion' });
  const otherRef = db.collection('inventarioComunes').doc(other.id); refs.push(otherRef);
  assert.notEqual(ref.id, otherRef.id, 'Different unassigned lockers never collapse into one empty member group');
  assert.deepEqual((await ref.get()).get('personalIds'), []);
  assert.deepEqual((await ref.get()).get('integrantes'), []);
  assert.equal((await ref.get()).get('nombre'), 'Bienes en transito');
  assert((await run('listInventarioCatalogo')).comunes.some(row => row.id === ref.id));
  for (const nombre of ['', '   ', 123, 'a'.repeat(161)]) {
    await assert.rejects(run('createInventarioComun', { nombre, personalIds: [] }), error => error.code === 'invalid-argument');
  }
  await assert.rejects(run('createInventarioComun', { nombre: 'Sin asignar', personalIds: null }), error => error.code === 'invalid-argument');
  await assert.rejects(run('createInventarioComun', { nombre: 'Sin asignar' }, {}), error => error.code === 'unauthenticated');
  const key = { tipo: 'comun', inventarioId: ref.id };
  const good = { miniatura: '', codigoInterno: '990010', codigoPatrimonial: '', denominacion: 'Bien en transito', marca: '', modelo: '',
    tipo: '', color: '', serie: 'Temporal 01', dimensiones: '', situacion: '', estado: 'Bueno', observacion: '', ambienteId: f.origin.id };
  await run('saveInventarioBien', { ...key, id: 'bien-en-transito', bien: good, editar: false });
  assert.equal((await run('listInventarioBienes', { general: true, ...key })).bienes.length, 1);
  assert.equal((await run('listInventarioBienes', { general: true })).bienes.length, 1);
  assert((await f.teacher.collection('bienes').get()).empty);
  for (const personalIds of [[12], [12, 34], []]) {
    await run('updateInventario', { ...key, inventario: { nombre: 'Casillero temporal', personalIds } });
    const saved = await ref.get();
    assert.equal(saved.get('nombre'), 'Casillero temporal', 'Custom names survive assigning or clearing teachers');
    assert.deepEqual(saved.get('personalIds'), personalIds);
    assert.equal(saved.get('integrantes').length, personalIds.length);
    assert((await ref.collection('bienes').doc('bien-en-transito').get()).exists);
  }
  await f.destination.update({ nombre: 'Patio Principal' });
  assert.equal((await run('deleteInventario', key)).transferidos, 1);
  assert(!(await ref.get()).exists);
  assert.equal((await f.destination.collection('bienes').doc('bien-en-transito').get()).get('serie'), good.serie);
  console.log('Inventarios, casilleros: nombre libre, docentes opcionales, multiples sin asignar, editar/asignar conservando bienes y traslado a Patio Principal: correctos.');
}

async function deleteComunesWithGoods() {
  const f = await seed('comun-patio', 45);
  const { id } = await run('createInventarioComun', { personalIds: [12, 34] });
  const ref = db.collection('inventarioComunes').doc(id); refs.push(ref);
  const batch = db.batch();
  for (const good of f.goods) {
    const original = f.origin.collection('bienes').doc(good.id);
    const { id: ignored, ...fields } = good;
    batch.set(ref.collection('bienes').doc(good.id), { ...fields, creadoEn: f.created });
    batch.delete(original);
  }
  await batch.commit();
  await assert.rejects(run('deleteInventario', { tipo: 'comun', inventarioId: id }), error => error.code === 'failed-precondition');
  assert((await ref.get()).exists);
  assert.equal((await ref.collection('bienes').get()).size, 45, 'A missing patio leaves the entire group untouched');
  await f.destination.update({ nombre: 'Patio Principal' });
  const collision = f.destination.collection('bienes').doc(f.goods[0].id);
  await collision.set({ denominacion: 'Bien previo del patio' });
  await assert.rejects(run('deleteInventario', { tipo: 'comun', inventarioId: id }, {}), error => error.code === 'unauthenticated');
  const result = await run('deleteInventario', { tipo: 'comun', inventarioId: id });
  assert.equal(result.transferidos, 45);
  assert(!(await ref.get()).exists);
  assert((await ref.collection('bienes').get()).empty);
  const moved = await f.destination.collection('bienes').get();
  assert.equal(moved.size, 46);
  assert.equal((await collision.get()).get('denominacion'), 'Bien previo del patio');
  for (const good of f.goods) {
    const matches = moved.docs.filter(doc => doc.get('codigoInterno') === good.codigoInterno);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].get('ambienteId'), f.destination.id);
    assert.equal(matches[0].get('serie'), good.serie);
    assert(matches[0].get('creadoEn').isEqual(f.created));
  }
  assert.equal((await f.origin.get()).get('codigo'), 'T01', 'Deleting a common inventory leaves environment numbering unchanged');
  assert.deepEqual((await f.teacher.get()).get('ambienteIds'), [f.origin.id]);
  console.log('Inventarios, eliminar comunes: 45 bienes a Patio Principal, colisiones conservadas, permisos y fallo sin patio sin perder bienes: correctos.');
}

async function deleteWithGoods() {
  const f = await seed('eliminacion', 235);
  await f.origin.update({ codigo: 'A01-ORIGEN' });
  await f.destination.update({ nombre: 'Patio Principal', codigo: 'A02-PAT' });
  const occupied = f.destination.collection('bienes').doc(f.goods[0].id);
  await occupied.set({ denominacion: 'Bien previo del patio', ambienteId: f.destination.id });
  const result = await run('deleteInventario', f.key);
  assert.equal(result.transferidos, 235, 'Deletion transfers every good, including more than one transfer page/batch');
  assert(!(await f.origin.get()).exists);
  assert((await f.origin.collection('bienes').get()).empty, 'No goods remain under the deleted parent');
  const remaining = await f.destination.collection('bienes').get();
  assert.equal(remaining.size, 236, 'Both the original patio good and all transferred goods are preserved');
  assert.equal((await occupied.get()).get('denominacion'), 'Bien previo del patio', 'A duplicate ID never overwrites the patio good');
  for (const original of f.goods) {
    const matches = remaining.docs.filter(doc => doc.get('codigoInterno') === original.codigoInterno);
    assert.equal(matches.length, 1);
    const { id, ...fields } = original;
    for (const [key, value] of Object.entries(fields)) assert.deepEqual(matches[0].get(key), key === 'ambienteId' ? f.destination.id : value);
    assert(matches[0].get('creadoEn').isEqual(f.created));
    assert(/^[a-z0-9-]{1,120}$/.test(matches[0].id), 'Transferred goods remain editable through the existing API');
  }
  assert.deepEqual((await f.teacher.get()).get('ambienteIds'), []);
  assert.equal((await f.destination.get()).get('codigo'), 'A01-PAT', 'Renumbering also updates Patio Principal without changing its ID');
  await assert.rejects(run('deleteInventario', { tipo: 'ambiente', inventarioId: f.destination.id }), error => error.code === 'failed-precondition');
  assert.equal((await f.destination.collection('bienes').get()).size, 236, 'Patio Principal cannot be deleted into itself');
  console.log('Inventarios, eliminación: 235 bienes transferidos a Patio Principal, fichas completas, colisiones sin sobrescritura, correlativos y vínculos: correctos.');
}

async function asignacionBienes() {
  const f = await seed('asignacion', 1);
  const common = db.collection('inventarioComunes').doc(`test-${Date.now()}-comun`); refs.push(common);
  await common.set({ nombre: 'Casillero', personalIds: [], integrantes: [] });
  const id = f.goods[0].id;
  const { id: ignored, ...good } = f.goods[0];
  const imported = { archivo: 'inventario.xlsx', fila: 10 };
  await f.origin.collection('bienes').doc(id).update({ importacion: imported, codigoSaa: 'SAA-01', cantidad: '2 docenas' });
  let origin = f.key;
  for (const [tipo, ref] of [['docente', f.teacher], ['comun', common], ['ambiente', f.destination], ['docente', f.teacher]]) {
    const asignacion = { tipo, inventarioId: ref.id };
    const request = { ...origin, id, bien: { ...good, denominacion: 'Bien reasignado' }, editar: true, asignacion };
    const source = db.collection({ ambiente: 'inventarioAmbientes', docente: 'inventarioDocentes', comun: 'inventarioComunes' }[origin.tipo]).doc(origin.inventarioId).collection('bienes').doc(id);
    await assert.rejects(run('saveInventarioBien', request, {}), error => error.code === 'unauthenticated');
    const saved = await run('saveInventarioBien', request);
    assert.equal(saved.tipoInventario, tipo); assert.equal(saved.inventarioId, ref.id);
    assert(!(await source.get()).exists, 'Reassignment removes the source record');
    const actual = await ref.collection('bienes').doc(id).get();
    assert.equal(actual.get('ambienteId'), tipo === 'ambiente' ? ref.id : '');
    assert.deepEqual(actual.get('importacion'), imported, 'Excel provenance survives reassignment');
    assert.equal(actual.get('codigoSaa'), 'SAA-01'); assert.equal(actual.get('cantidad'), '2 docenas');
    assert(actual.get('creadoEn').isEqual(f.created));
    await run('saveInventarioBien', request); // Retry after a lost response.
    origin = asignacion;
  }
  const collision = f.destination.collection('bienes').doc(id);
  await collision.set({ denominacion: 'No sobrescribir' });
  await assert.rejects(run('saveInventarioBien', { ...origin, id, bien: good, editar: true, asignacion: { tipo: 'ambiente', inventarioId: f.destination.id } }), error => error.code === 'already-exists');
  assert((await f.teacher.collection('bienes').doc(id).get()).exists);
  assert.equal((await collision.get()).get('denominacion'), 'No sobrescribir');
  await assert.rejects(run('saveInventarioBien', { ...origin, id, bien: good, editar: true, asignacion: { tipo: 'comun', inventarioId: 'test-inexistente' } }), error => error.code === 'not-found');
  await assert.rejects(run('saveInventarioBien', { ...origin, id, bien: good, editar: true, asignacion: { tipo: 'otro', inventarioId: common.id } }), error => error.code === 'invalid-argument');
  await run('saveInventarioBien', { ...f.key, id: 'bien-nuevo', bien: { ...good, codigoInterno: '990099' }, editar: false, asignacion: { tipo: 'comun', inventarioId: common.id } });
  assert((await common.collection('bienes').doc('bien-nuevo').get()).exists);
  assert(!(await f.origin.collection('bienes').doc('bien-nuevo').get()).exists);
  console.log('Inventarios, asignacion: ambiente, docente, comun, alta, traslado atomico, reintentos, colisiones y metadatos: correctos.');
}

async function deleteGoods() {
  const f = await seed('eliminar-bien', 2);
  const common = db.collection('inventarioComunes').doc(`test-${Date.now()}-comun`); refs.push(common);
  await common.set({ nombre: 'Compartido', personalIds: [], integrantes: [] });
  for (const [tipo, parent] of [['ambiente', f.origin], ['docente', f.teacher], ['comun', common]]) {
    const id = f.goods[0].id;
    if (tipo !== 'ambiente') await parent.collection('bienes').doc(id).set({ denominacion: tipo });
    const input = { tipo, inventarioId: parent.id, id };
    const target = parent.collection('bienes').doc(id);
    await assert.rejects(run('deleteInventarioBien', input, {}), error => error.code === 'unauthenticated');
    assert((await target.get()).exists);
    await assert.rejects(run('deleteInventarioBien', { ...input, id: '../otra-ruta' }), error => error.code === 'invalid-argument');
    await run('deleteInventarioBien', input);
    assert(!(await target.get()).exists);
    assert((await parent.get()).exists, 'Deleting a good preserves its inventory');
    await run('deleteInventarioBien', input);
    assert((await f.origin.collection('bienes').doc(f.goods[1].id).get()).exists, 'Other goods are preserved');
    if (tipo === 'ambiente') {
      await f.destination.collection('bienes').doc(id).set({ denominacion: 'Otro propietario' });
    }
    assert((await f.destination.collection('bienes').doc(id).get()).exists, 'Same ID in another inventory is preserved');
    assert((await parent.get()).get('actualizadoEn') instanceof Timestamp);
  }
  await assert.rejects(run('deleteInventarioBien', { tipo: 'docente', inventarioId: 'test-inexistente', id: 'bien' }), error => error.code === 'not-found');
  console.log('Inventarios, eliminar bienes: ambiente, docente, comun, autenticacion, validacion, aislamiento y reintentos: correctos.');
}

async function browser() {
  const { build } = require('esbuild');
  const { chromium } = require('../tmp/browser-check/node_modules/playwright');
  const f = await seed('interfaz', 21);
  const legacyName = 'Docente abreviado';
  await f.origin.update({ responsables: [legacyName] });
  const mocks = {
    '@/lib/firebase': 'export const functions={};',
    './firebase': 'export const functions={};',
    '@/hooks/useIntranetPermissions': "export const useIntranetPermissions=()=>({can:(_,action)=>!location.search.includes('readonly')||action==='view',loading:false});",
    '@/context/AuthContext': 'export const useAuth=()=>({user:{uid:"inventory-browser-user"}});',
    'next/navigation': 'export const useSearchParams=()=>new URLSearchParams(location.search);',
    'next/link': "export default function Link({children,...props}){return <a {...props}>{children}</a>;}",
    '@zxing/browser': `export class BrowserMultiFormatOneDReader {async decodeFromConstraints(_constraints,_video,callback){window.__cameraStarts=(window.__cameraStarts||0)+1;window.__emitBarcode=code=>callback({getText:()=>code});return{stop(){window.__cameraStops=(window.__cameraStops||0)+1;}};}}`,
    'firebase/functions': `export const httpsCallable=(_,name)=>async input=>{
      const response=await fetch('/__call/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input??null)});
      const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:'functions/'+result.code});return{data:result};
    };`,
  };
  const bundle = await build({ stdin: { contents: `import React from'react';import{createRoot}from'react-dom/client';import{ThemeProvider}from'@mui/material/styles';import theme from'./src/theme/theme';import Inventarios from'./src/components/intranet/inventarios/InventariosClient';import InventorySettings from'./src/components/intranet/inventarios/InventarioSettings';createRoot(document.getElementById('root')).render(<ThemeProvider theme={theme}>{location.pathname==='/intranet/test-settings'?<InventorySettings canEdit/>:<Inventarios bienesInstitucion={location.pathname==='/intranet/bienes'} comunes={location.pathname==='/intranet/comunes'}/>}</ThemeProvider>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'fixtures', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
      builder.onResolve({ filter: /^@\// }, args => { const base = path.join(root, 'src', args.path.slice(2)); for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix }; });
    } }] });
  const chrome = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await chrome.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [], calls = [], createdIds = new Set();
  let holdTransfer = false, releaseTransfer, holdDelete = false, releaseDelete, failPersonal = false;
  let holdGoodDelete = false, releaseGoodDelete, failGoodDelete = false;
  let loseCreateResponse = false, failCatalogOnce = false, failInventoryPersonal = false;
  const personalName = 'Responsable de Personal';
  const personalAvatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==';
  try {
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://127.0.0.1:3001/**', route => route.fulfill({ contentType: route.request().url().endsWith('/bundle.js') ? 'text/javascript' : 'text/html',
      body: route.request().url().endsWith('/bundle.js') ? bundle.outputFiles[0].text : '<meta charset="utf-8"><div id="root"></div><script src="/bundle.js"></script>' }));
    await page.route('http://127.0.0.1:3001/__call/**', async route => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const input = route.request().postDataJSON(); calls.push({ name, input });
      if (holdTransfer && name === 'transferInventarioBienes') await new Promise(resolve => { releaseTransfer = resolve; });
      if (holdDelete && name === 'deleteInventario') await new Promise(resolve => { releaseDelete = resolve; });
      if (holdGoodDelete && name === 'deleteInventarioBien') await new Promise(resolve => { releaseGoodDelete = resolve; });
      try {
        if (failGoodDelete && name === 'deleteInventarioBien') {
          failGoodDelete = false;
          throw Error('Error de prueba al eliminar el bien.');
        }
        if (name === 'listInventarioCatalogo' && failCatalogOnce) {
          failCatalogOnce = false;
          throw Object.assign(Error('Catálogo temporalmente no disponible.'), { code: 'unavailable' });
        }
        if (name === 'createInventarioAmbiente') {
          assert(/^[a-f0-9-]{36}$/.test(input.inventarioId));
          createdIds.add(input.inventarioId);
          refs.push(db.collection('inventarioAmbientes').doc(input.inventarioId));
        }
        if (name === 'listPersonal' && failPersonal) throw Error('No se pudo cargar Personal.');
        if (name === 'listInventarioPersonal' && failInventoryPersonal) throw Error('Personal temporalmente no disponible.');
        const result = name === 'listPersonal'
          ? { personal: [{ id: 101, nombreCompleto: legacyName, userUsername: f.name, avatar: personalAvatar }, { id: 102, nombreCompleto: 'Responsable abreviado', userUsername: personalName }] }
          : await run(name, input);
        if (name === 'createInventarioComun') refs.push(db.collection('inventarioComunes').doc(result.id));
        if (name === 'createInventarioAmbiente' && loseCreateResponse) {
          loseCreateResponse = false;
          throw Object.assign(Error('Tiempo de respuesta superado.'), { code: 'deadline-exceeded' });
        }
        if (name === 'listInventarioCatalogo') {
          result.ambientes = result.ambientes.filter(row => [f.origin.id, f.destination.id].includes(row.id) || createdIds.has(row.id));
          result.docentes = result.docentes.filter(row => row.id === f.teacher.id);
        }
        await route.fulfill({ json: result });
      }
      catch (error) { await route.fulfill({ status: 400, json: { message: error.message, code: error.code } }); }
    });
    const row = () => page.locator(`[data-id="${f.origin.id}"]`);
    const openMenu = async action => {
      await row().getByRole('button', { name: /^Opciones de/ }).click();
      assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Editar', 'Eliminar', 'Transferir']);
      await page.getByRole('menuitem', { name: action, exact: true }).click();
      return page.getByRole('dialog');
    };
    const close = dialog => dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    const openGoodMenu = async name => {
      await page.locator('.MuiDataGrid-virtualScroller').evaluate(scroller => { scroller.scrollLeft = scroller.scrollWidth; });
      await page.getByRole('button', { name: `Opciones de ${name}`, exact: true }).click();
    };
    const confirmDelete = async (targetRow, accept = true) => {
      await targetRow.getByRole('button', { name: /^Opciones de/ }).click();
      const confirmation = page.waitForEvent('dialog');
      const clicking = page.getByRole('menuitem', { name: 'Eliminar', exact: true }).click();
      const native = await confirmation;
      assert.equal(native.type(), 'confirm');
      assert(native.message().includes('Patio Principal'));
      if (accept) await native.accept(); else await native.dismiss();
      await clicking;
      assert.equal(await page.getByRole('dialog').count(), 0, 'Environment deletion uses the native browser confirmation');
    };
    const chooseDestination = async dialog => {
      await dialog.getByRole('combobox', { name: 'Ambiente de destino' }).click();
      assert.equal(await page.getByRole('option', { name: /Origen/ }).count(), 0);
      await page.getByRole('option', { name: 'T02 · Destino interfaz', exact: true }).click();
    };
    await f.origin.update({ codigo: 'A01-T01-EXTRA' });
    await f.destination.update({ codigo: 'A02-T02-EXTRA' });
    const { id: generalId, ...generalGood } = f.goods[0];
    await f.teacher.collection('bienes').doc(generalId).set({ ...generalGood, denominacion: 'Bien exclusivo del docente', codigoInterno: '', codigoPatrimonial: '746481192285-1', codigoSaa: 'DOC-SAA-01', cantidad: '3 docenas', ambienteId: '', estado: 'Nuevo' });
    const common = await run('createInventarioComun', { personalIds: [12, 34] });
    const commonRef = db.collection('inventarioComunes').doc(common.id); refs.push(commonRef);
    const commonName = (await commonRef.get()).get('nombre');
    await commonRef.collection('bienes').doc(generalId).set({ ...generalGood, denominacion: 'Bien de uso compartido' });
    const extraGoods = Array.from({ length: 80 }, (_, index) => f.origin.collection('bienes').doc(`extra-${index}`));
    const extraBatch = db.batch();
    extraGoods.forEach((ref, index) => extraBatch.set(ref, { ...generalGood, denominacion: `Extra ${index}` }));
    await extraBatch.commit();
    await page.goto('http://127.0.0.1:3001/intranet/bienes');
    await page.getByRole('heading', { name: 'Bienes', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 100);
    const paginationText = () => page.locator('.MuiTablePagination-displayedRows').textContent();
    assert.match(await paginationText(), /1\D+100 de 103/);
    const pageSizeSelector = page.locator('.MuiTablePagination-root').getByRole('combobox');
    assert.equal((await pageSizeSelector.textContent()).trim(), '100');
    const chooseSize = async size => {
      await pageSizeSelector.click();
      assert.deepEqual(await page.getByRole('option').allTextContents(), ['15', '30', '50', '100']);
      await page.getByRole('option', { name: String(size), exact: true }).click();
      await page.waitForFunction(expected => document.querySelectorAll('.MuiDataGrid-row').length === expected, size);
      assert.match(await paginationText(), new RegExp(`1\\D+${size} de 103`));
    };
    await chooseSize(15);
    await page.getByRole('button', { name: /siguiente|next page/i }).click();
    await page.waitForFunction(() => document.querySelector('.MuiTablePagination-displayedRows')?.textContent.includes('16'));
    assert.match(await paginationText(), /16\D+30 de 103/);
    for (const size of [30, 50, 100]) await chooseSize(size);

    const inventoryFilter = page.getByRole('combobox', { name: 'Ambiente/Docente', exact: true });
    const scanButton = page.getByRole('button', { name: 'Escanear c\u00f3digo de barras', exact: true });
    assert.equal(await scanButton.count(), 1);
    assert.equal(await scanButton.textContent(), '', 'The barcode button has only an icon');
    const desktopFilterBox = await page.locator('.MuiAutocomplete-root').boundingBox();
    const desktopScannerBox = await scanButton.boundingBox();
    assert(desktopScannerBox.x >= desktopFilterBox.x + desktopFilterBox.width);
    assert(Math.abs(desktopScannerBox.y - desktopFilterBox.y) < 2, 'Desktop places the scan button after the filter');
    assert(await scanButton.isDisabled(), 'Scanning requires a running inventory and a selected destination');
    await inventoryFilter.click();
    await page.getByRole('option').first().waitFor();
    assert.deepEqual(await page.getByRole('option').allTextContents(), ['A01 \u00b7 Origen interfaz', 'A02 \u00b7 Destino interfaz', commonName, f.name]);
    assert.equal(await page.getByRole('listbox').getAttribute('aria-multiselectable'), null);
    await page.getByRole('option', { name: f.name, exact: true }).click();
    await page.getByText('Bien exclusivo del docente', { exact: true }).waitFor();
    assert.equal(await page.locator('.MuiDataGrid-row').count(), 1);
    assert.match(await paginationText(), /1\D+1 de 1$/);
    assert.equal(await page.locator('[data-field="ubicacion"]').count(), 0, 'The owner column was removed');
    await page.getByRole('button', { name: 'Bien exclusivo del docente', exact: true }).click();
    await page.getByRole('dialog').getByText('Editar bien', { exact: true }).waitFor();
    const saaDialog = page.getByRole('dialog');
    assert(Math.abs((await page.locator('.MuiDialog-paper').boundingBox()).width - 1000) < 1, 'The goods form uses the large shared modal');
    assert(await saaDialog.getByRole('button', { name: 'Cerrar', exact: true }).isVisible());
    assert.equal(await saaDialog.getByRole('textbox', { name: 'Cod. Saa', exact: true }).inputValue(), 'DOC-SAA-01');
    const patrimonialInput = saaDialog.getByRole('textbox', { name: 'Cod. Patr.', exact: true });
    assert.equal(await patrimonialInput.inputValue(), '746481192285-1');
    await patrimonialInput.fill('74080500AL10');
    assert.equal(await patrimonialInput.inputValue(), '74080500AL10');
    await patrimonialInput.fill('746481192285-1');
    assert.equal(await saaDialog.getByRole('textbox', { name: 'Cant.', exact: true }).inputValue(), '3 docenas');
    assert.equal(await saaDialog.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), '');
    const teacherAssignment = saaDialog.getByRole('combobox', { name: 'Ambiente/Docente', exact: true });
    assert.equal(await teacherAssignment.inputValue(), f.name);
    await teacherAssignment.click();
    assert.deepEqual(await page.getByRole('option').allTextContents(), ['A01 \u00b7 Origen interfaz', 'A02 \u00b7 Destino interfaz', commonName, f.name]);
    await page.keyboard.press('Escape');
    await saaDialog.getByRole('textbox', { name: 'Observaci\u00f3n', exact: true }).fill('Ficha editada con Saa');
    await saaDialog.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await saaDialog.waitFor({ state: 'hidden' });
    const savedSaa = await f.teacher.collection('bienes').doc(generalId).get();
    assert.equal(savedSaa.get('codigoSaa'), 'DOC-SAA-01'); assert.equal(savedSaa.get('cantidad'), '3 docenas');
    assert.equal(savedSaa.get('codigoPatrimonial'), '746481192285-1');
    assert.equal(savedSaa.get('codigoInterno'), ''); assert.equal(savedSaa.get('ambienteId'), '');
    assert.equal(savedSaa.get('observacion'), 'Ficha editada con Saa');
    assert.equal((await page.locator('.MuiDataGrid-row [data-field="cantidad"]').textContent()).trim(), '3 docenas');

    await inventoryFilter.hover();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await inventoryFilter.click();
    await page.getByRole('option', { name: commonName, exact: true }).click();
    await page.getByText('Bien de uso compartido', { exact: true }).waitFor();
    assert.equal(await page.locator('.MuiDataGrid-row').count(), 1);
    await inventoryFilter.hover();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 100);
    await inventoryFilter.click();
    await page.getByRole('option', { name: 'A01 \u00b7 Origen interfaz', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 100);
    assert.match(await paginationText(), /1\D+100 de 101/);
    await page.getByRole('button', { name: /siguiente|next page/i }).click();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 1);
    assert.match(await paginationText(), /101\D+101 de 101/);
    const pageTwoCall = calls.filter(call => call.name === 'listInventarioBienes' && call.input.despuesDe).at(-1);
    assert.equal(pageTwoCall.input.incluirTotal, false);
    await inventoryFilter.hover();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await inventoryFilter.click();
    await page.getByRole('option', { name: 'A02 \u00b7 Destino interfaz', exact: true }).click();
    await page.getByText('A\u00fan no hay bienes asignados.', { exact: true }).waitFor();
    assert.match(await paginationText(), /0\D+0 de 0$/);
    await inventoryFilter.hover();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 100);
    assert.match(await paginationText(), /1\D+100 de 103/);
    await page.setViewportSize({ width: 390, height: 850 });
    assert(await inventoryFilter.isVisible());
    assert.equal(await scanButton.count(), 1);
    const mobileTitleBox = await page.getByRole('heading', { name: 'Bienes', exact: true }).boundingBox();
    const mobileScannerBox = await scanButton.boundingBox();
    assert(mobileScannerBox.x > mobileTitleBox.x + mobileTitleBox.width);
    assert(Math.abs(mobileScannerBox.y + mobileScannerBox.height / 2 - mobileTitleBox.y - mobileTitleBox.height / 2) < 2,
      'Smartphone places the scan button on the right of the title');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const mobileGrid = page.getByRole('grid', { name: 'Bienes asignados', exact: true });
    const mobileScroller = mobileGrid.locator('.MuiDataGrid-virtualScroller');
    const mobileRow = mobileGrid.locator('.MuiDataGrid-row').first();
    const actionHeader = mobileGrid.locator('.MuiDataGrid-columnHeader[data-field="actions"]');
    const actionCell = mobileRow.locator('[data-field="actions"]');
    const mobileDescription = mobileRow.locator('[data-field="denominacion"]');
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height: 850 });
      await page.waitForFunction(() => !document.querySelector('.MuiDataGrid-columnHeader[data-field="codigoInterno"]'));
      await mobileScroller.evaluate(scroller => { scroller.scrollLeft = 0; });
      await page.waitForFunction(() => {
        const grid = document.querySelector('.MuiDataGrid-root');
        const desc = grid?.querySelector('.MuiDataGrid-row [data-field="denominacion"]');
        return grid && desc && Math.abs(desc.getBoundingClientRect().width + 98 - grid.getBoundingClientRect().width) < 2;
      });
      const gridBox = await mobileGrid.boundingBox();
      const picBox = await mobileRow.locator('[data-field="miniatura"]').boundingBox();
      const descriptionBox = await mobileDescription.boundingBox();
      const actionBox = await actionCell.boundingBox();
      assert.equal(actionBox.width, 46);
      const headerBox = await actionHeader.boundingBox();
      assert(Math.abs(picBox.x - gridBox.x) < 2);
      assert(Math.abs(picBox.x + picBox.width - descriptionBox.x) < 2);
      assert(Math.abs(descriptionBox.x + descriptionBox.width - actionBox.x) < 2, 'Pic., description and actions fill the visible width');
      assert(Math.abs(actionBox.x + actionBox.width - gridBox.x - gridBox.width) < 2, 'Row actions stay at the visible right edge');
      assert(Math.abs(headerBox.x - actionBox.x) < 2, 'The floating header aligns with the row options');
      assert.equal((await mobileDescription.textContent()).trim(), `${generalGood.codigoInterno} - ${generalGood.denominacion}`);
      assert.equal(await mobileDescription.locator('strong').textContent(), generalGood.codigoInterno);
      assert(Number(await mobileDescription.locator('strong').evaluate(node => getComputedStyle(node).fontWeight)) >= 700);
      await mobileScroller.evaluate((scroller, distance) => { scroller.scrollLeft = distance; }, descriptionBox.width + 160);
      const scrolledActions = await actionCell.boundingBox();
      const scrolledHeader = await actionHeader.boundingBox();
      assert(Math.abs(scrolledActions.x - actionBox.x) < 2);
      assert(Math.abs(scrolledHeader.x - headerBox.x) < 2);
      const quantityBox = await mobileRow.locator('[data-field="cantidad"]').boundingBox();
      assert(quantityBox.x >= gridBox.x && quantityBox.x + quantityBox.width <= scrolledActions.x);
    }
    await page.setViewportSize({ width: 390, height: 850 });
    await mobileScroller.evaluate(scroller => { scroller.scrollLeft = 0; });
    await mobileDescription.getByRole('button').click();
    assert.equal(await page.getByRole('dialog').getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), generalGood.codigoInterno);
    await close(page.getByRole('dialog'));
    await actionCell.getByRole('button', { name: /^Opciones de/ }).click();
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    assert.equal(await page.getByRole('dialog').getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), generalGood.codigoInterno);
    await close(page.getByRole('dialog'));
    const fieldsButton = actionHeader.getByRole('button', { name: 'Campos', exact: true });
    await fieldsButton.click();
    const internalCodeOption = page.getByRole('menuitem').filter({ hasText: 'Cod. Int.' });
    assert.equal(await internalCodeOption.getAttribute('aria-disabled'), 'true');
    await page.getByRole('menuitem').filter({ hasText: 'Cod. Saa' }).click();
    await page.keyboard.press('Escape');
    await mobileScroller.evaluate(scroller => { scroller.scrollLeft = 0; });
    const shownColumns = await mobileGrid.locator('.MuiDataGrid-columnHeader[data-field]').evaluateAll(headers => headers.map(header => header.getAttribute('data-field')));
    assert.deepEqual(shownColumns.slice(0, 4), ['miniatura', 'denominacion', 'codigoPatrimonial', 'codigoSaa'], 'Patrimonial and optional fields follow description on a phone');
    await page.setViewportSize({ width: 750, height: 950 });
    await mobileGrid.locator('.MuiDataGrid-columnHeader[data-field="codigoInterno"]').waitFor();
    assert.equal(await mobileDescription.locator('strong').count(), 0, 'Tablet and desktop keep the separate code column');
    await mobileScroller.evaluate(scroller => { scroller.scrollLeft = scroller.scrollWidth; });
    await fieldsButton.click();
    await page.getByRole('menuitem').filter({ hasText: 'Cod. Saa' }).click();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 850 });
    await mobileScroller.evaluate(scroller => { scroller.scrollLeft = 0; });
    await actionHeader.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-bienes-smartphone-local.png'), animations: 'disabled' });
    await inventoryFilter.click();
    await page.getByRole('option', { name: f.name, exact: true }).click();
    await page.getByText('Bien exclusivo del docente', { exact: true }).waitFor();
    assert.equal(await mobileDescription.locator('strong').count(), 0, 'Goods with no internal code have no prefix');
    assert.equal((await mobileDescription.textContent()).trim(), 'Bien exclusivo del docente');
    await inventoryFilter.hover();
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 100);
    console.log('Inventarios, smartphone: codigo en negrita dentro de descripcion, tres columnas ocupan el ancho, Campos flotante al desplazar, opciones accesibles y restauracion en tableta: correctos.');
    const removeExtras = db.batch();
    extraGoods.forEach(ref => removeExtras.delete(ref));
    await removeExtras.commit();
    await page.goto('http://127.0.0.1:3001/intranet/comunes');
    await page.getByRole('heading', { name: 'Comunes', exact: true }).waitFor();
    assert(await page.getByRole('columnheader', { name: 'N\u00b0', exact: true }).isVisible());
    assert.equal((await page.locator(`[data-id="${common.id}"] [data-field="numero"]`).textContent()).trim(), '1');
    const commonLink = page.getByRole('link', { name: commonName, exact: true });
    assert.equal(await commonLink.getAttribute('target'), null);
    await commonLink.click();
    await page.getByRole('heading', { name: `Bienes \u00b7 ${commonName}`, exact: true }).waitFor();
    await openGoodMenu('Bien de uso compartido');
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    await page.getByRole('dialog').getByText('Editar bien', { exact: true }).waitFor();
    assert((await page.locator('.MuiDialog-paper').boundingBox()).width <= 374.1, 'The goods modal fits the mobile viewport');
    assert(await page.getByRole('dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), 'The goods form has no horizontal overflow');
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).click();
    assert(await page.getByRole('button', { name: 'Nuevo bien', exact: true }).isVisible());
    await page.goto('http://127.0.0.1:3001/intranet/comunes?readonly=1');
    await page.getByRole('heading', { name: 'Comunes', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Registrar com\u00fan', exact: true }).count(), 0);
    await page.getByRole('button', { name: `Opciones de ${commonName}`, exact: true }).click();
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Editar', 'Eliminar']);
    for (const option of await page.getByRole('menuitem').all()) assert.equal(await option.getAttribute('aria-disabled'), 'true');
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.goto('http://127.0.0.1:3001/intranet/comunes');
    await page.getByRole('button', { name: 'Registrar com\u00fan', exact: true }).click();
    const commonDialog = page.getByRole('dialog');
    const personalList = (await run('listInventarioPersonal')).personal.filter(p => p.nickName).slice(0, 3);
    for (const person of personalList) {
      await commonDialog.getByRole('combobox', { name: 'Docentes' }).fill(person.nombre);
      await page.getByRole('option', { name: person.nombre, exact: true }).click();
    }
    const preview = personalList.map(p => p.nickName).join(' - ');
    assert.equal(await commonDialog.getByRole('textbox', { name: 'Nombre del com\u00fan', exact: true }).inputValue(), preview);
    await commonDialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await commonDialog.waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: preview, exact: true }).waitFor();
    const createCommonCall = calls.find(call => call.name === 'createInventarioComun');
    assert.deepEqual(createCommonCall.input.personalIds, personalList.map(p => p.personalId));
    const editCommon = async () => {
      await page.getByRole('button', { name: `Opciones de ${commonName}`, exact: true }).click();
      assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Editar', 'Eliminar']);
      await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
      await page.getByRole('dialog').getByRole('heading', { name: 'Editar com\u00fan', exact: true }).waitFor();
      return page.getByRole('dialog');
    };
    const thirdMember = personalList.find(person => ![12, 34].includes(person.personalId));
    let editDialog = await editCommon();
    assert.deepEqual(await editDialog.locator('.MuiChip-label').allTextContents(), ['Doris Epifania Jimenez Palomino', 'Isaias John Grijalba Villanueva']);
    await editDialog.getByRole('combobox', { name: 'Docentes' }).fill(thirdMember.nombre);
    await page.getByRole('option', { name: thirdMember.nombre, exact: true }).click();
    await close(editDialog);
    assert.deepEqual((await commonRef.get()).get('personalIds'), [12, 34], 'Cancel does not change group members');
    editDialog = await editCommon();
    await editDialog.getByRole('combobox', { name: 'Docentes' }).fill(thirdMember.nombre);
    await page.getByRole('option', { name: thirdMember.nombre, exact: true }).click();
    await editDialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await editDialog.waitFor({ state: 'hidden' });
    const editedName = `${commonName} - ${thirdMember.nickName}`;
    await page.getByRole('link', { name: editedName, exact: true }).waitFor();
    assert.deepEqual((await commonRef.get()).get('personalIds'), [12, 34, thirdMember.personalId]);
    assert((await commonRef.collection('bienes').doc(generalId).get()).exists);
    assert.deepEqual(await page.locator('.MuiDataGrid-row [data-field="numero"]').allTextContents(), ['1', '2']);
    const commonRow = page.locator(`[data-id="${common.id}"]`);
    await confirmDelete(commonRow, false);
    assert((await commonRef.get()).exists);
    await f.destination.update({ nombre: 'Patio Principal' });
    holdDelete = true;
    await confirmDelete(commonRow);
    await page.getByRole('progressbar', { name: 'Eliminando com\u00fan', exact: true }).waitFor();
    assert(await page.getByRole('button', { name: 'Registrar com\u00fan', exact: true }).isDisabled());
    for (const option of await page.getByRole('button', { name: /^Opciones de/ }).all()) assert(await option.isDisabled());
    while (!releaseDelete) await new Promise(resolve => setTimeout(resolve, 20));
    holdDelete = false; releaseDelete(); releaseDelete = undefined;
    await commonRow.waitFor({ state: 'detached' });
    assert(!(await commonRef.get()).exists);
    assert((await commonRef.collection('bienes').get()).empty);
    const movedCommonGood = f.destination.collection('bienes').doc(generalId);
    assert.equal((await movedCommonGood.get()).get('denominacion'), 'Bien de uso compartido');
    assert.equal((await movedCommonGood.get()).get('ambienteId'), f.destination.id);
    assert.deepEqual(await page.locator('.MuiDataGrid-row [data-field="numero"]').allTextContents(), ['1']);
    await movedCommonGood.delete();
    await f.destination.update({ nombre: 'Destino interfaz' });
    console.log('Inventarios, comunes en navegador: campos, numeraci\u00f3n, permisos, editar/cancelar y eliminar con traslado a Patio Principal: correctos.');
    failInventoryPersonal = true;
    await page.getByRole('button', { name: 'Registrar com\u00fan', exact: true }).click();
    const lockerDialog = page.getByRole('dialog');
    await lockerDialog.getByText('Personal temporalmente no disponible.', { exact: true }).waitFor();
    const lockerName = 'Casillero en transito';
    await lockerDialog.getByRole('textbox', { name: 'Nombre del com\u00fan', exact: true }).fill(lockerName);
    assert(await lockerDialog.getByRole('button', { name: 'Guardar', exact: true }).isEnabled(), 'Unassigned lockers can be saved even when Personal is unavailable');
    await lockerDialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await lockerDialog.waitFor({ state: 'hidden' });
    failInventoryPersonal = false;
    const lockerLink = page.getByRole('link', { name: lockerName, exact: true });
    await lockerLink.waitFor();
    const lockerRow = page.locator('.MuiDataGrid-row').filter({ has: lockerLink });
    assert.equal((await lockerRow.locator('[data-field="integrantes"]').textContent()).trim(), 'Sin asignar');
    const lockerId = await lockerRow.getAttribute('data-id');
    const lockerRef = db.collection('inventarioComunes').doc(lockerId);
    assert.deepEqual((await lockerRef.get()).get('personalIds'), []);
    await lockerLink.click();
    await page.getByRole('button', { name: 'Nuevo bien', exact: true }).click();
    const lockerGoodDialog = page.getByRole('dialog');
    assert.equal(await lockerGoodDialog.getByRole('textbox', { name: 'Cant.', exact: true }).inputValue(), '1');
    await lockerGoodDialog.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).fill('Bien en transito de prueba');
    await lockerGoodDialog.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).fill('990011');
    await lockerGoodDialog.getByRole('combobox', { name: /Estado de conservaci/ }).click();
    await page.getByRole('option', { name: 'Bueno', exact: true }).click();
    assert.equal(await lockerGoodDialog.getByRole('combobox', { name: 'Ambiente/Docente', exact: true }).inputValue(), lockerName);
    await lockerGoodDialog.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await lockerGoodDialog.waitFor({ state: 'hidden' });
    const lockerGoods = await lockerRef.collection('bienes').get();
    assert.equal(lockerGoods.size, 1);
    assert.equal(lockerGoods.docs[0].get('cantidad'), '1');
    await page.goto('http://127.0.0.1:3001/intranet/bienes');
    await inventoryFilter.click();
    await page.getByRole('option', { name: lockerName, exact: true }).click();
    await page.getByText('Bien en transito de prueba', { exact: true }).waitFor();
    assert.equal(await page.locator('.MuiDataGrid-row').count(), 1);
    await page.goto('http://127.0.0.1:3001/intranet/comunes');
    await page.getByRole('button', { name: `Opciones de ${lockerName}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    const renameDialog = page.getByRole('dialog');
    const renamedLocker = 'Pendientes de asignar';
    assert.equal(await renameDialog.getByRole('textbox', { name: 'Nombre del com\u00fan', exact: true }).inputValue(), lockerName);
    await renameDialog.getByRole('textbox', { name: 'Nombre del com\u00fan', exact: true }).fill(renamedLocker);
    await renameDialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await renameDialog.waitFor({ state: 'hidden' });
    await page.getByRole('link', { name: renamedLocker, exact: true }).waitFor();
    assert((await lockerGoods.docs[0].ref.get()).exists);
    await f.destination.update({ nombre: 'Patio Principal' });
    await confirmDelete(page.locator(`[data-id="${lockerId}"]`));
    await page.locator(`[data-id="${lockerId}"]`).waitFor({ state: 'detached' });
    const movedLockerGood = f.destination.collection('bienes').doc(lockerGoods.docs[0].id);
    assert.equal((await movedLockerGood.get()).get('denominacion'), 'Bien en transito de prueba');
    await movedLockerGood.delete();
    await f.destination.update({ nombre: 'Destino interfaz' });
    console.log('Inventarios, casilleros en navegador: crear sin docentes, nombre libre, disponibilidad sin Personal, bienes, filtro, editar y eliminar: correctos.');
    await commonRef.collection('bienes').doc(generalId).delete();
    await f.teacher.collection('bienes').doc(generalId).delete();
    await f.origin.update({ codigo: 'T01' });
    await f.destination.update({ codigo: 'T02' });
    await page.setViewportSize({ width: 1400, height: 950 });
    console.log('Inventarios, vista Bienes: filtro simple con ambientes, comunes y docentes, códigos abreviados, ficha, filtro vacío y móvil: correctos.');
    await page.goto('http://127.0.0.1:3001/?tipo=ambiente');
    await row().waitFor();
    const details = { modelo: 'Modelo de prueba', dimensiones: '120 x 60 cm', color: 'Azul', observacion: 'Observación de prueba' };
    await f.origin.collection('bienes').doc(f.goods[0].id).update(details);
    await page.setViewportSize({ width: 1800, height: 950 });
    await page.goto(`http://127.0.0.1:3001/?tipo=ambiente&inventario=${f.origin.id}`);
    const goodRow = page.locator(`[data-id="${f.goods[0].id}"]`);
    await goodRow.getByText('Bien 000', { exact: true }).waitFor();
    for (const title of ['Descripción', 'Marca', 'Modelo', 'Dimensiones', 'Serie', 'Color', 'Estado', 'Observación']) assert(await page.getByRole('columnheader', { name: title, exact: true }).isVisible(), `Goods column ${title} is visible`);
    for (const [field, text] of Object.entries({ marca: 'Marca', ...details, serie: 'Serie 0', estado: 'Bueno' })) assert.equal((await goodRow.locator(`[data-field="${field}"]`).textContent()).trim(), text);
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-bienes-columnas-local.png'), fullPage: true, animations: 'disabled' });
    await goodRow.getByRole('button', { name: 'Opciones de Bien 000', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    await page.getByRole('dialog').getByRole('textbox', { name: 'Descripción', exact: true }).waitFor();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.goto('http://127.0.0.1:3001/?tipo=ambiente');
    await page.setViewportSize({ width: 1400, height: 950 });
    await row().waitFor();
    assert(await page.getByRole('columnheader', { name: 'Piso', exact: true }).isVisible());
    assert.equal(await page.locator('.MuiDataGrid-columnHeader[data-field="actions"]').getByRole('button', { name: 'Campos', exact: true }).count(), 1);
    failPersonal = true;
    let dialog = await openMenu('Editar');
    await dialog.getByText('No se pudo cargar Personal.', { exact: true }).waitFor();
    assert(await dialog.getByRole('button', { name: 'Guardar', exact: true }).isDisabled());
    failPersonal = false;
    await dialog.getByRole('button', { name: 'Reintentar', exact: true }).click();
    const responsibleInput = dialog.getByRole('combobox', { name: 'Responsables' });
    await responsibleInput.click();
    const originalOption = page.getByRole('option', { name: f.name, exact: true });
    const addedOption = page.getByRole('option', { name: personalName, exact: true });
    await originalOption.waitFor();
    assert(await originalOption.locator('input[type="checkbox"]').isChecked(), 'The saved responsible is checked in the list');
    assert(!(await addedOption.locator('input[type="checkbox"]').isChecked()));
    await addedOption.click();
    assert(await addedOption.locator('input[type="checkbox"]').isChecked(), 'Selecting keeps the checked option visible');
    await addedOption.click();
    assert(!(await addedOption.locator('input[type="checkbox"]').isChecked()), 'Clicking again unchecks only that responsible');
    await addedOption.click();
    await page.keyboard.press('Escape');
    assert.equal(await dialog.locator('.MuiAutocomplete-clearIndicator').count(), 0, 'There is no general clear-all button');
    await dialog.locator('.MuiChip-root').filter({ hasText: personalName }).locator('.MuiChip-deleteIcon').click();
    assert.deepEqual(await dialog.locator('.MuiChip-label').allTextContents(), [f.name], 'The individual chip cross still removes only its responsible');
    await responsibleInput.fill('Responsable');
    await addedOption.click();
    await page.keyboard.press('Escape');
    assert(Math.abs((await page.locator('.MuiDialog-paper').boundingBox()).width - 560) < 1, 'Environment editing uses the small shared modal');
    assert(await dialog.getByRole('heading', { name: 'Editar Ambiente', level: 6, exact: true }).isVisible());
    const labelGeometry = await dialog.getByRole('textbox', { name: 'Código', exact: true }).evaluate(input => {
      const field = input.closest('.MuiFormControl-root');
      const label = field.querySelector('label');
      const content = input.closest('.MuiDialogContent-root');
      return { labelTop: label.getBoundingClientRect().top, contentTop: content.getBoundingClientRect().top, fieldHeight: field.getBoundingClientRect().height };
    });
    assert(labelGeometry.labelTop >= labelGeometry.contentTop + 2, 'The Código label has clear space above it and stays inside the modal content');
    assert(labelGeometry.fieldHeight >= 55, 'The code input retains its normal height');
    await dialog.getByRole('textbox', { name: 'Código', exact: true }).fill('T99');
    await dialog.getByRole('textbox', { name: 'Nombre del ambiente' }).fill('Sin guardar');
    await dialog.getByRole('spinbutton', { name: 'Piso', exact: true }).fill('5');
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(calls.filter(call => call.name === 'updateInventario' && call.input.tipo === 'ambiente').length, 0, 'Cancel never submits an environment update');
    const unchanged = await f.origin.get();
    assert.equal(unchanged.get('codigo'), 'T01');
    assert.equal(unchanged.get('nombre'), 'Origen interfaz');
    assert.equal(unchanged.get('piso'), undefined, 'Cancelling does not persist the draft floor');
    assert.deepEqual(unchanged.get('responsables'), [legacyName], 'Cancel preserves the stored name even when the form displays its canonical Personal name');
    dialog = await openMenu('Editar');
    assert.equal(await dialog.getByRole('textbox', { name: 'Código', exact: true }).inputValue(), 'T01');
    await dialog.getByRole('combobox', { name: 'Responsables' }).click();
    assert.equal(await page.getByRole('option', { name: legacyName, exact: true }).count(), 0, 'Only the name shown by Personal is offered');
    await page.keyboard.press('Escape');
    assert.deepEqual(await dialog.locator('.MuiChip-label').allTextContents(), [f.name], 'Reopening restores the saved responsible assignments');
    await dialog.getByRole('combobox', { name: 'Responsables' }).fill('Responsable');
    await page.getByRole('option', { name: personalName, exact: true }).click();
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-editar-ambiente-local.png'), fullPage: true, animations: 'disabled' });
    await dialog.getByRole('textbox', { name: 'Nombre del ambiente' }).fill('Origen actualizado');
    await dialog.getByRole('spinbutton', { name: 'Piso', exact: true }).fill('2');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await row().getByText('Origen actualizado', { exact: true }).waitFor();
    assert.equal((await f.origin.get()).get('piso'), 2);
    assert.equal((await row().locator('[data-field="piso"]').textContent()).trim(), '2');
    assert.deepEqual((await f.origin.get()).get('responsables'), [f.name, personalName], 'Guardar persists the selection from Personal');
    await page.getByRole('button', { name: 'Registrar ambiente', exact: true }).click();
    dialog = page.getByRole('dialog');
    assert(await dialog.getByRole('heading', { name: 'Registrar Ambiente', exact: true }).isVisible());
    assert(Math.abs((await page.locator('.MuiDialog-paper').boundingBox()).width - 560) < 1, 'Environment creation uses the small shared modal');
    assert.equal(await dialog.getByRole('textbox', { name: 'Código', exact: true }).inputValue(), 'A01-');
    assert.equal(await dialog.getByRole('spinbutton', { name: 'Piso', exact: true }).inputValue(), '1');
    await dialog.getByRole('textbox', { name: 'Código', exact: true }).fill('A01-NUEVO');
    await dialog.getByRole('textbox', { name: 'Nombre del ambiente' }).fill('Ambiente nuevo');
    await dialog.getByRole('combobox', { name: 'Responsables' }).fill('Responsable');
    await page.getByRole('option', { name: personalName, exact: true }).click();
    await page.keyboard.press('Escape');
    loseCreateResponse = true;
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const createdId = [...createdIds][0];
    const createdRow = page.locator(`[data-id="${createdId}"]`);
    await createdRow.getByText('A01-NUEVO', { exact: true }).waitFor();
    assert.equal((await db.collection('inventarioAmbientes').doc(createdId).get()).get('piso'), 1);
    assert.equal(calls.filter(call => call.name === 'createInventarioAmbiente' && call.input.inventarioId === createdId).length, 1, 'A timed-out response is recovered from the committed catalog without repeating the write');
    assert.equal(await page.getByText('Tiempo de respuesta superado.', { exact: true }).count(), 0);
    assert.deepEqual((await db.collection('inventarioAmbientes').doc(createdId).get()).get('responsables'), [personalName]);
    await page.getByRole('button', { name: 'Registrar ambiente', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Código', exact: true }).fill('A01-RECUPERADO');
    await dialog.getByRole('textbox', { name: 'Nombre del ambiente' }).fill('Ambiente recuperado');
    await dialog.getByRole('combobox', { name: 'Responsables' }).click();
    await page.getByRole('option', { name: personalName, exact: true }).click();
    await page.keyboard.press('Escape');
    loseCreateResponse = true; failCatalogOnce = true;
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const recoveredId = [...createdIds][1];
    const recoveredRow = page.locator(`[data-id="${recoveredId}"]`);
    await recoveredRow.getByText('A01-RECUPERADO', { exact: true }).waitFor();
    await createdRow.getByText('A02-NUEVO', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.name === 'createInventarioAmbiente' && call.input.inventarioId === recoveredId).length, 2, 'If the catalog recovery fails, the same ID retries automatically');
    assert.equal(await page.getByText('Tiempo de respuesta superado.', { exact: true }).count(), 0);
    await confirmDelete(recoveredRow);
    await recoveredRow.waitFor({ state: 'detached' });
    const beforeCancel = calls.filter(call => call.name === 'deleteInventario').length;
    await confirmDelete(createdRow, false);
    assert.equal(calls.filter(call => call.name === 'deleteInventario').length, beforeCancel, 'Cancel never calls the deletion API');
    assert((await db.collection('inventarioAmbientes').doc(createdId).get()).exists);
    await confirmDelete(createdRow);
    await createdRow.waitFor({ state: 'detached' });
    dialog = await openMenu('Transferir');
    await dialog.getByRole('checkbox', { name: '700020 · Bien 020', exact: true }).waitFor();
    assert.equal(await dialog.getByRole('checkbox').count(), 22, 'All goods from both pages are selectable');
    const allGoods = dialog.getByRole('checkbox', { name: 'Todo', exact: true });
    assert(await allGoods.evaluate(input => input === input.closest('[role="dialog"]').querySelector('input[type="checkbox"]')), 'Todo is the first option inside the goods list');
    await allGoods.check();
    assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 22, 'Todo selects all goods from every page');
    await allGoods.uncheck();
    assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 0, 'Todo deselects all goods');
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-transferir-desktop-local.png'), fullPage: true, animations: 'disabled' });
    assert.equal(calls.filter(call => call.name === 'listInventarioBienes' && call.input.resumen).length, 2);
    for (const label of ['700000 · Bien 000', '700020 · Bien 020']) await dialog.getByRole('checkbox', { name: label, exact: true }).check();
    await chooseDestination(dialog);
    await close(dialog);
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(calls.filter(call => call.name === 'transferInventarioBienes').length, 0, 'Cancelar closes without starting a transfer, even with goods and a destination selected');
    assert.equal((await f.origin.collection('bienes').get()).size, 21);
    assert.equal((await f.destination.collection('bienes').get()).size, 0);
    dialog = await openMenu('Transferir');
    await dialog.getByRole('checkbox', { name: '700020 · Bien 020', exact: true }).waitFor();
    for (const label of ['700000 · Bien 000', '700020 · Bien 020']) await dialog.getByRole('checkbox', { name: label, exact: true }).check();
    await chooseDestination(dialog);
    holdTransfer = true;
    await dialog.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await page.getByRole('button', { name: 'Transfiriendo…', exact: true }).waitFor();
    assert(await dialog.getByRole('button', { name: 'Cancelar', exact: true }).isDisabled());
    await page.keyboard.press('Escape');
    assert(await dialog.isVisible(), 'A pending transfer cannot be closed accidentally');
    while (!releaseTransfer) await new Promise(resolve => setTimeout(resolve, 10));
    holdTransfer = false; releaseTransfer();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText('2 bienes transferidos a Destino interfaz.', { exact: true }).waitFor();
    assert.equal((await f.origin.collection('bienes').get()).size, 19);
    assert.equal((await f.destination.collection('bienes').get()).size, 2);
    await confirmDelete(row(), false);
    assert.equal((await f.origin.collection('bienes').get()).size, 19, 'Cancel keeps all source goods');
    await confirmDelete(row());
    await page.getByText('No se pudo identificar Patio Principal. No se eliminó el ambiente ni se movieron sus bienes.', { exact: true }).waitFor();
    assert((await f.origin.get()).exists);
    assert.equal((await f.origin.collection('bienes').get()).size, 19);
    const patio = db.collection('inventarioAmbientes').doc(`test-${Date.now()}-patio`);
    refs.push(patio); createdIds.add(patio.id);
    await patio.set({ codigo: 'P01', nombre: 'Patio Principal', responsables: [], orden: 3 });
    holdDelete = true;
    await confirmDelete(row());
    await page.getByRole('progressbar', { name: 'Eliminando ambiente' }).waitFor();
    assert(await row().getByRole('button', { name: /^Opciones de/ }).isDisabled());
    while (!releaseDelete) await new Promise(resolve => setTimeout(resolve, 10));
    holdDelete = false; releaseDelete();
    await row().waitFor({ state: 'detached' });
    await page.getByText('Ambiente eliminado. 19 bienes transferidos a Patio Principal.', { exact: true }).waitFor();
    assert.equal((await patio.collection('bienes').get()).size, 19);
    assert((await f.origin.collection('bienes').get()).empty);
    assert.equal((await f.destination.collection('bienes').get()).size, 2);
    await db.recursiveDelete(patio); createdIds.delete(patio.id);
    await page.goto('http://127.0.0.1:3001/?tipo=docente');
    const teacherRow = page.locator(`[data-id="${f.teacher.id}"]`);
    const teacherImage = teacherRow.getByRole('img', { name: f.name, exact: true });
    await teacherImage.waitFor();
    assert.equal(await teacherImage.getAttribute('src'), personalAvatar, 'Docentes uses the same photo supplied by Personal');
    assert.equal(await page.locator('.MuiDataGrid-columnHeader[data-field]').first().getAttribute('data-field'), 'avatar');
    const avatarStyle = await teacherImage.evaluate(img => ({ width: img.parentElement.getBoundingClientRect().width, height: img.parentElement.getBoundingClientRect().height, fit: img.style.objectFit, policy: img.referrerPolicy }));
    assert.deepEqual(avatarStyle, { width: 48, height: 48, fit: 'contain', policy: 'no-referrer' });
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-docentes-avatar-local.png'), fullPage: true, animations: 'disabled' });
    await teacherRow.getByRole('button', { name: /^Opciones de/ }).click();
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Nombre del docente' }).fill('Docente actualizado');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await teacherRow.getByText('Docente actualizado', { exact: true }).waitFor();
    assert.equal(await teacherRow.locator('.MuiAvatar-root img').count(), 0, 'An unmatched or missing photo falls back to the initial');
    assert.equal(await teacherRow.locator('.MuiAvatar-root').textContent(), 'D');
    await page.goto('http://127.0.0.1:3001/?tipo=ambiente&readonly=1');
    assert.equal(await page.getByRole('button', { name: 'Registrar ambiente', exact: true }).count(), 0);
    await page.getByRole('button', { name: /^Opciones de/ }).click();
    for (const option of await page.getByRole('menuitem').all()) assert.equal(await option.getAttribute('aria-disabled'), 'true');
    await page.goto('http://127.0.0.1:3001/?tipo=ambiente');
    await page.setViewportSize({ width: 390, height: 850 });
    await page.getByRole('button', { name: /^Opciones de/ }).click();
    await page.getByRole('menuitem', { name: 'Transferir', exact: true }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByText('No hay otro ambiente disponible para recibir los bienes.', { exact: true }).waitFor();
    assert((await page.locator('.MuiDialog-paper').boundingBox()).width <= 374.1, 'The existing modal fits a mobile viewport');
    assert(await dialog.getByRole('button', { name: 'Aceptar', exact: true }).isDisabled());
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-transferir-local.png'), fullPage: true, animations: 'disabled' });
    const goodToDelete = f.teacher.collection('bienes').doc('bien-menu');
    const otherOwnerGood = f.destination.collection('bienes').doc('bien-menu');
    await goodToDelete.set({ ...generalGood, denominacion: 'Bien para eliminar' });
    await otherOwnerGood.set({ ...generalGood, denominacion: 'Otro bien con el mismo ID' });
    await page.goto(`http://127.0.0.1:3001/?tipo=docente&inventario=${f.teacher.id}&readonly=1`);
    await openGoodMenu('Bien para eliminar');
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Editar', 'Quitar del ambiente', 'Transferencias de salida y entrada', 'Eliminar']);
    for (const name of ['Editar', 'Quitar del ambiente', 'Eliminar']) assert.equal(await page.getByRole('menuitem', { name, exact: true }).getAttribute('aria-disabled'), 'true');
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.goto('http://127.0.0.1:3001/intranet/bienes');
    await inventoryFilter.click();
    await page.getByRole('option', { name: 'Docente actualizado', exact: true }).click();
    const goodMenu = page.getByRole('button', { name: 'Opciones de Bien para eliminar', exact: true });
    const deleteFromMenu = async accept => {
      await goodMenu.click();
      const confirmation = page.waitForEvent('dialog');
      const clicking = page.getByRole('menuitem', { name: 'Eliminar', exact: true }).click();
      const native = await confirmation;
      assert.equal(native.type(), 'confirm');
      assert(native.message().includes('Bien para eliminar'));
      if (accept) await native.accept(); else await native.dismiss();
      await clicking;
    };
    const deletesBeforeCancel = calls.filter(call => call.name === 'deleteInventarioBien').length;
    await deleteFromMenu(false);
    assert.equal(calls.filter(call => call.name === 'deleteInventarioBien').length, deletesBeforeCancel);
    assert((await goodToDelete.get()).exists);
    failGoodDelete = true;
    await deleteFromMenu(true);
    await page.getByText('Error de prueba al eliminar el bien.', { exact: true }).waitFor();
    assert((await goodToDelete.get()).exists, 'A failed deletion preserves the row');
    holdGoodDelete = true;
    await deleteFromMenu(true);
    await page.getByRole('progressbar', { name: 'Eliminando bien', exact: true }).waitFor();
    assert(await goodMenu.isDisabled());
    assert(await inventoryFilter.isDisabled());
    assert(releaseGoodDelete);
    holdGoodDelete = false; releaseGoodDelete();
    await goodMenu.waitFor({ state: 'detached' });
    await page.getByText('Bien eliminado.', { exact: true }).waitFor();
    assert(!(await goodToDelete.get()).exists);
    assert((await otherOwnerGood.get()).exists, 'Global deletion uses ownership, not just the leaf ID');
    const reassignedSource = f.teacher.collection('bienes').doc('bien-reasignar');
    const reassignedTarget = f.destination.collection('bienes').doc('bien-reasignar');
    await reassignedSource.set({ ...generalGood, codigoInterno: '990098', denominacion: 'Bien para reasignar', ambienteId: '', importacion: { fila: 11 } });
    await page.goto(`http://127.0.0.1:3001/?tipo=docente&inventario=${f.teacher.id}`);
    await openGoodMenu('Bien para reasignar');
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    const assignmentDialog = page.getByRole('dialog');
    const assignmentInput = assignmentDialog.getByRole('combobox', { name: 'Ambiente/Docente', exact: true });
    assert.equal(await assignmentInput.inputValue(), 'Docente actualizado');
    await assignmentInput.fill('Destino interfaz');
    await page.getByRole('option', { name: /Destino interfaz/ }).click();
    await assignmentDialog.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await assignmentDialog.waitFor({ state: 'hidden' });
    await page.getByText('A\u00fan no hay bienes asignados.', { exact: true }).waitFor();
    assert(!(await reassignedSource.get()).exists);
    assert.equal((await reassignedTarget.get()).get('ambienteId'), f.destination.id);
    assert.deepEqual((await reassignedTarget.get()).get('importacion'), { fila: 11 });
    await page.goto(`http://127.0.0.1:3001/?tipo=ambiente&inventario=${f.destination.id}`);
    await openGoodMenu('Bien para reasignar');
    await page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    assert.equal(await page.getByRole('dialog').getByRole('combobox', { name: 'Ambiente/Docente', exact: true }).inputValue(), 'T02 \u00b7 Destino interfaz');
    await close(page.getByRole('dialog'));
    assert.deepEqual(errors, []);
    console.log('Inventarios, asignacion en navegador: titular real, mismo catalogo del filtro, docente, comun, casillero y cambio de propietario sin duplicar: correctos.');
    const scanOrigin = db.collection('inventarioAmbientes').doc(`test-${Date.now()}-scan-origen`);
    const scanDest = db.collection('inventarioAmbientes').doc(`test-${Date.now()}-scan-destino`);
    refs.push(scanOrigin, scanDest);
    createdIds.add(scanOrigin.id); createdIds.add(scanDest.id);
    await scanOrigin.set({ nombre: 'Origen escaneo', codigo: 'S01', orden: 100, responsables: [] });
    await scanDest.set({ nombre: 'Destino escaneo', codigo: 'S02', orden: 101, responsables: [] });
    await scanOrigin.collection('bienes').doc('bien-scan').set({ ...generalGood, codigoInterno: '209990', denominacion: 'Bien para escaneo', ambienteId: scanOrigin.id });
    await page.goto('http://127.0.0.1:3001/intranet/test-settings');
    await page.getByRole('button', { name: 'Comenzar nuevo inventario', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar nuevo inventario', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Pausar inventario', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Pausar inventario', exact: true }).click();
    await page.getByRole('button', { name: 'Reanudar inventario', exact: true }).click();
    await page.getByRole('button', { name: 'Pausar inventario', exact: true }).waitFor();
    await page.goto('http://127.0.0.1:3001/intranet/bienes');
    await inventoryFilter.click(); await page.getByRole('option', { name: /Destino escaneo/ }).click();
    await page.setViewportSize({ width: 390, height: 850 });
    await scanButton.click();
    const scannerDialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Escanear bienes', exact: true }) });
    await scannerDialog.waitFor();
    assert(await scannerDialog.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth), 'The scanner fits a smartphone');
    await page.waitForFunction(() => typeof window.__emitBarcode === 'function');
    const scanCalls = calls.filter(c => c.name === 'scanInventarioBien').length;
    await page.evaluate(() => { for (let i = 0; i < 10; i++) window.__emitBarcode('209990'); });
    await scannerDialog.getByText(/209990.*Ingres/).waitFor();
    assert.equal(calls.filter(c => c.name === 'scanInventarioBien').length, scanCalls + 1, 'A barcode held in view is processed once');
    assert(await scannerDialog.isVisible(), 'The scanner stays open after a known code');
    await page.evaluate(() => window.__emitBarcode('209991'));
    const scanForm = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Registrar bien', exact: true }) });
    await scanForm.waitFor();
    assert.equal(await scanForm.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), '209991');
    assert(await scanForm.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).isDisabled());
    assert.equal(await scanForm.getByRole('textbox', { name: 'Cant.', exact: true }).inputValue(), '1');
    await scanForm.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).fill('Bien nuevo del escaner');
    await scanForm.getByRole('combobox', { name: /Estado de conservaci/ }).click();
    await page.getByRole('option', { name: 'Bueno', exact: true }).click();
    await scanForm.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await scanForm.waitFor({ state: 'hidden' });
    await scannerDialog.waitFor();
    await page.waitForFunction(() => window.__cameraStarts >= 2);
    assert(await scannerDialog.isVisible(), 'The scanner resumes after saving a new code');
    await page.keyboard.press('Escape'); assert(await scannerDialog.isVisible(), 'The scanner is closed using its X');
    await scannerDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await scannerDialog.waitFor({ state: 'hidden' });
    assert(await page.evaluate(() => window.__cameraStops >= 2), 'Camera resources are released on form entry and closing');
    const scannedGoods = await scanDest.collection('bienes').get(); assert.equal(scannedGoods.size, 2);
    const activeCampaign = (await run('getInventarioSesion')).id;
    assert(scannedGoods.docs.every(doc => doc.get('inventarioCampaniaId') === activeCampaign));
    await page.waitForFunction(() => document.querySelectorAll('.MuiDataGrid-row').length === 2);
    assert.equal(await page.locator('.inventario-pendiente').count(), 0);
    await page.goto('http://127.0.0.1:3001/intranet/test-settings');
    await page.getByRole('button', { name: 'Comenzar nuevo inventario', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmar nuevo inventario', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await page.goto('http://127.0.0.1:3001/intranet/bienes');
    await inventoryFilter.click(); await page.getByRole('option', { name: /Destino escaneo/ }).click();
    await page.waitForFunction(() => document.querySelectorAll('.inventario-pendiente').length === 2);
    assert.equal((await scanDest.collection('bienes').get()).size, 2);
    await openGoodMenu('Bien nuevo del escaner');
    await page.getByRole('menuitem', { name: 'Transferencias de salida y entrada', exact: true }).click();
    const historyDialog = page.getByRole('dialog');
    await historyDialog.getByRole('grid').getByText('Registro inicial', { exact: true }).waitFor();
    await historyDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    assert.deepEqual(errors, []);
    console.log('Inventarios, escaner continuo: Settings, nuevo/pausa/reanudacion, transferencia automatica, lectura duplicada, alta con codigo fijo, camara liberada, X, historial y verificacion gris por campania: correctos.');
    console.log('Inventarios, menu de bienes: enlace de descripcion para editar en escritorio y movil, editar, eliminar, cancelar, error, bloqueo y permisos: correctos.');
    console.log('Inventarios, navegador con emulador real: menú Campos, formularios Modal1, selección entre páginas, transferencia, bloqueo durante guardado, eliminación, permisos y móvil: correctos.');
  } finally { if (releaseTransfer) releaseTransfer(); if (releaseDelete) releaseDelete(); if (releaseGoodDelete) releaseGoodDelete(); await chrome.close(); }
}

(async () => {
  try {
    assert((await db.collection('inventarioAmbientes').limit(1).get()).empty, 'Tests require a separate empty emulator without imported data');
    assert((await db.collection('inventarioDocentes').limit(1).get()).empty, 'Tests require an empty staff catalog');
    if (!process.argv.includes('--browser-only')) {
      await numbering(); await cleanup(); await backend(); await cleanup(); await saaFields(); await cleanup(); await generalList(); await cleanup(); await comunes(); await cleanup(); await comunesSinAsignar(); await cleanup(); await deleteComunesWithGoods(); await cleanup(); await deleteWithGoods(); await cleanup(); await deleteGoods(); await cleanup(); await asignacionBienes(); await cleanup();
    }
    if (!process.argv.includes('--backend-only')) await browser();
  }
  finally { await cleanup(); await db.terminate(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
