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
const api = require('../functions/lib/modules/inventarios/handlers.js');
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
    assert(ref.id.startsWith('test-') || /^[a-f0-9-]{36}$/.test(ref.id));
    await db.recursiveDelete(ref);
  }
  await db.collection('inventarioSecuencias').doc('ambientes-a').delete();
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
    'next/navigation': 'export const useSearchParams=()=>new URLSearchParams(location.search);',
    'next/link': "export default function Link({children,...props}){return <a {...props}>{children}</a>;}",
    'firebase/functions': `export const httpsCallable=(_,name)=>async input=>{
      const response=await fetch('/__call/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input??null)});
      const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:'functions/'+result.code});return{data:result};
    };`,
  };
  const bundle = await build({ stdin: { contents: `import React from'react';import{createRoot}from'react-dom/client';import Inventarios from'./src/components/intranet/inventarios/InventariosClient';createRoot(document.getElementById('root')).render(<Inventarios/>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'fixtures', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
      builder.onResolve({ filter: /^@\// }, args => { const base = path.join(root, 'src', args.path.slice(2)); for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix }; });
    } }] });
  const chrome = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await chrome.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [], calls = [], createdIds = new Set();
  let holdTransfer = false, releaseTransfer, holdDelete = false, releaseDelete, failPersonal = false;
  let loseCreateResponse = false, failCatalogOnce = false;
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
      try {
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
        const result = name === 'listPersonal'
          ? { personal: [{ id: 101, nombreCompleto: legacyName, userUsername: f.name, avatar: personalAvatar }, { id: 102, nombreCompleto: 'Responsable abreviado', userUsername: personalName }] }
          : await run(name, input);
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
    await page.goto('http://127.0.0.1:3001/?tipo=ambiente');
    await row().waitFor();
    const details = { modelo: 'Modelo de prueba', dimensiones: '120 x 60 cm', color: 'Azul', observacion: 'Observación de prueba' };
    await f.origin.collection('bienes').doc(f.goods[0].id).update(details);
    await page.setViewportSize({ width: 1800, height: 950 });
    await page.goto(`http://127.0.0.1:3001/?tipo=ambiente&inventario=${f.origin.id}`);
    const goodRow = page.locator(`[data-id="${f.goods[0].id}"]`);
    await goodRow.getByRole('button', { name: 'Bien 000', exact: true }).waitFor();
    for (const title of ['Descripción', 'Marca', 'Modelo', 'Dimensiones', 'Serie', 'Color', 'Estado', 'Observación']) assert(await page.getByRole('columnheader', { name: title, exact: true }).isVisible(), `Goods column ${title} is visible`);
    for (const [field, text] of Object.entries({ marca: 'Marca', ...details, serie: 'Serie 0', estado: 'Bueno' })) assert.equal((await goodRow.locator(`[data-field="${field}"]`).textContent()).trim(), text);
    await page.screenshot({ path: path.join(root, '.tmp/inventarios-bienes-columnas-local.png'), fullPage: true, animations: 'disabled' });
    await goodRow.getByRole('button', { name: 'Bien 000', exact: true }).click();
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
    assert(Math.abs((await page.locator('.MuiDialog-paper').boundingBox()).width - 720) < 1, 'Editing uses Modal1 medium');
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
    assert.equal(calls.filter(call => call.name === 'updateInventario').length, 0, 'Cancel never submits an update');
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
    console.log('Inventarios, navegador con emulador real: menú Campos, formularios Modal1, selección entre páginas, transferencia, bloqueo durante guardado, eliminación, permisos y móvil: correctos.');
  } finally { if (releaseTransfer) releaseTransfer(); if (releaseDelete) releaseDelete(); await chrome.close(); }
}

(async () => {
  try {
    assert((await db.collection('inventarioAmbientes').limit(1).get()).empty, 'Tests require a separate empty emulator without imported data');
    assert((await db.collection('inventarioDocentes').limit(1).get()).empty, 'Tests require an empty staff catalog');
    if (!process.argv.includes('--browser-only')) {
      await numbering(); await cleanup(); await backend(); await cleanup(); await deleteWithGoods(); await cleanup();
    }
    if (!process.argv.includes('--backend-only')) await browser();
  }
  finally { await cleanup(); await db.terminate(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
