const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const sharp = createRequire(path.resolve('functions/package.json'))('sharp');
const root = path.resolve(__dirname, '..');

(async () => {
  const mocks = {
    '@/lib/firebase': 'export const functions={};', './firebase': 'export const functions={};',
    '@/hooks/useIntranetPermissions': 'export const useIntranetPermissions=()=>({can:()=>true,loading:false});',
    '@/context/AuthContext': 'export const useAuth=()=>({user:{uid:"image-browser-user"}});',
    'next/navigation': 'export const useSearchParams=()=>new URLSearchParams(location.search);',
    'next/link': 'export default function Link({children,...props}){return <a {...props}>{children}</a>;}',
    'firebase/functions': `export const httpsCallable=(_,name)=>async input=>{const response=await fetch('/__call/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input??null)});const data=await response.json();if(!response.ok)throw Error(data.message);return{data};};`,
  };
  const bundle = await build({ stdin: { contents: `import React from'react';import{createRoot}from'react-dom/client';import{ThemeProvider}from'@mui/material/styles';import theme from'./src/theme/theme';import Inventarios from'./src/components/intranet/inventarios/InventariosClient';createRoot(document.getElementById('root')).render(<ThemeProvider theme={theme}><Inventarios bienesInstitucion/></ThemeProvider>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'image-fixtures', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
      builder.onResolve({ filter: /^@\// }, args => { const base = path.join(root, 'src', args.path.slice(2)); for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix }; });
    } }] });
  const files = new Map();
  let fotos = await Promise.all([1, 2, 3].map(async i => {
    const full = await sharp({ create: { width: 700, height: 400, channels: 3, background: ['red', 'blue', 'green'][i - 1] } }).jpeg().toBuffer();
    const thumbnail = await sharp(full).resize({ width: 160 }).jpeg().toBuffer();
    files.set(`/images/full-${i}.jpg`, full); files.set(`/images/thumb-${i}.jpg`, thumbnail);
    return { id: `00000000-0000-0000-0000-00000000000${i}`, url: `http://127.0.0.1:3001/images/full-${i}.jpg`, miniaturaUrl: `http://127.0.0.1:3001/images/thumb-${i}.jpg`, ancho: 700, alto: 400 };
  }));
  let version = 'inicial', holdImages = true, releaseImages;
  let bien = { id: 'mesa', ruta: 'inventarioAmbientes/taller/bienes/mesa', tipoInventario: 'ambiente', inventarioId: 'taller', miniatura: '', imagenesCount: 3, denominacion: 'Mesa con fotos', codigoInterno: '207000', codigoPatrimonial: '', cantidad: '1', estado: 'Bueno', ambienteId: 'taller', marca: '', modelo: '', tipo: '', color: '', serie: '', dimensiones: '', situacion: '', observacion: '' };
  const calls = [], requests = [], saves = [], errors = [];
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await page.route('http://127.0.0.1:3001/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
    await page.route('http://127.0.0.1:3001/images/**', route => route.fulfill({ contentType: 'image/jpeg', body: files.get(new URL(route.request().url()).pathname) }));
    await page.route('http://127.0.0.1:3001/__call/**', async route => {
      const name = new URL(route.request().url()).pathname.split('/').pop(), input = route.request().postDataJSON(); calls.push(name);
      let result;
      if (name === 'listInventarioCatalogo') result = { ambientes: [{ id: 'taller', codigo: 'A01-T01', nombre: 'Taller', piso: 1, responsables: [] }], docentes: [], comunes: [] };
      else if (name === 'getInventarioSesion') result = { id: '', activa: false, numero: 0, inicio: null };
      else if (name === 'listInventarioBienes') result = { bienes: [bien], siguiente: null, total: 1 };
      else if (name === 'getInventarioImagenes') {
        if (holdImages) await new Promise(resolve => { releaseImages = resolve; });
        result = { imagenes: { 'ambiente:taller:mesa': { version, imagenes: input.soloPrimera ? fotos.slice(0, 1) : fotos } } };
      } else if (name === 'saveInventarioBien') {
        saves.push(input); assert.equal(input.imagenes.fotos.length, 3);
        fotos = await Promise.all(input.imagenes.fotos.map(async foto => {
          if (!foto.contenido) return fotos.find(f => f.id === foto.id);
          const full = Buffer.from(foto.contenido.split(',')[1], 'base64'), meta = await sharp(full).metadata();
          assert.equal(meta.width, 700); assert.equal(meta.height, 400);
          files.set(`/images/full-${foto.id}.jpg`, full); files.set(`/images/thumb-${foto.id}.jpg`, await sharp(full).resize({ width: 160 }).jpeg().toBuffer());
          return { id: foto.id, url: `http://127.0.0.1:3001/images/full-${foto.id}.jpg`, miniaturaUrl: `http://127.0.0.1:3001/images/thumb-${foto.id}.jpg`, ancho: 700, alto: 400 };
        }));
        version = input.imagenes.solicitudId; bien = { ...bien, ...input.bien }; result = { id: 'mesa', inventarioId: 'taller', tipoInventario: 'ambiente' };
      } else throw Error(`Unexpected callable ${name}`);
      await route.fulfill({ json: result });
    });
    await page.goto('http://127.0.0.1:3001/intranet/bienes'); await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const row = page.locator('.MuiDataGrid-row').filter({ hasText: 'Mesa con fotos' }); await row.waitFor();
    await page.waitForFunction(() => true); // Allow the deferred request to be dispatched after rows render.
    while (!releaseImages) await page.waitForTimeout(20);
    assert.equal(await row.locator('[data-field="miniatura"] img').count(), 0, 'Rows display before image data resolves');
    assert.equal(requests.filter(p => p.startsWith('/images/')).length, 0);
    holdImages = false; releaseImages();
    const listImage = row.getByRole('img', { name: 'Mesa con fotos', exact: true }); await listImage.waitFor();
    assert.deepEqual(requests.filter(p => p.startsWith('/images/')), ['/images/thumb-1.jpg'], 'The list downloads only the main thumbnail');
    await row.getByRole('button', { name: 'Ver imagen de Mesa con fotos', exact: true }).click();
    let viewer = page.getByRole('dialog'); await viewer.getByRole('img').waitFor();
    await page.waitForFunction(() => document.querySelector('[role="dialog"] img')?.naturalWidth === 700);
    assert(requests.includes('/images/full-1.jpg')); assert(!requests.includes('/images/full-2.jpg'));
    await viewer.getByRole('button', { name: 'Cerrar', exact: true }).click();
    holdImages = true; releaseImages = null;
    await row.getByRole('button', { name: 'Mesa con fotos', exact: true }).click();
    const form = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Editar bien', exact: true }) });
    assert.equal(await form.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).inputValue(), 'Mesa con fotos');
    await form.getByRole('progressbar', { name: 'Cargando miniaturas del bien', exact: true }).waitFor();
    while (!releaseImages) await page.waitForTimeout(20);
    holdImages = false; releaseImages();
    await form.getByRole('button', { name: 'Ver imagen 3 del bien', exact: true }).waitFor();
    await form.getByRole('button', { name: 'Ver imagen 2 del bien', exact: true }).click();
    viewer = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Imagen · Mesa con fotos', exact: true }) });
    await viewer.getByRole('img').waitFor(); await viewer.getByRole('button', { name: 'Cerrar', exact: true }).click();
    assert(requests.includes('/images/full-2.jpg')); assert(!requests.includes('/images/full-3.jpg'));
    await form.getByRole('button', { name: 'Quitar imagen 3', exact: true }).click();
    const upload = await sharp({ create: { width: 1400, height: 800, channels: 3, background: 'orange' } }).png().toBuffer();
    const input = form.getByLabel('Im\u00e1genes del bien', { exact: true });
    const addImage = form.getByText('Agregar imagen', { exact: true });
    const desktopPicker = page.waitForEvent('filechooser');
    await addImage.click();
    assert.equal(await input.getAttribute('accept'), 'image/*');
    await (await desktopPicker).setFiles({ name: 'foto.png', mimeType: 'image/png', buffer: upload });
    await form.getByRole('button', { name: 'Ver imagen 3 del bien', exact: true }).waitFor();
    assert(await form.getByLabel('Im\u00e1genes del bien', { exact: true }).isDisabled());
    await form.getByRole('button', { name: 'Usar como principal', exact: true }).nth(1).click();
    await form.getByRole('button', { name: 'Guardar bien', exact: true }).click(); await form.waitFor({ state: 'hidden' });
    assert.equal(saves.length, 1); assert(saves[0].imagenes.fotos[0].contenido, 'The newly selected main photo is first');
    await page.waitForFunction(id => document.querySelector('.MuiDataGrid-row [data-field="miniatura"] img')?.src.includes(id), fotos[0].id);
    await page.setViewportSize({ width: 390, height: 850 });
    await page.evaluate(() => Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Linux; Android 15) Mobile Chrome/140.0.0.0' }));
    const add = page.getByRole('button', { name: 'Nuevo bien', exact: true });
    const scan = page.getByRole('button', { name: 'Escanear c\u00f3digo de barras', exact: true });
    await add.waitFor();
    assert.equal(await add.count(), 1); assert.equal(await add.textContent(), '');
    const addBox = await add.boundingBox(), scanBox = await scan.boundingBox(), titleBox = await page.getByRole('heading', { name: 'Bienes', exact: true }).boundingBox();
    assert(addBox.x < scanBox.x && Math.abs(addBox.y - scanBox.y) < 1 && Math.abs(addBox.y - titleBox.y) < 10);
    assert(await add.isDisabled(), 'Creating a good requires selecting its destination');
    await page.getByRole('combobox', { name: 'Ambiente/Docente', exact: true }).click();
    await page.getByRole('option', { name: /Taller/ }).click();
    await row.waitFor();
    await add.click();
    const create = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Registrar bien', exact: true }) });
    await create.waitFor();
    assert.match(await create.getByRole('combobox', { name: 'Ambiente/Docente', exact: true }).inputValue(), /Taller/);
    await create.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await row.locator('[data-field="denominacion"]').getByRole('button').click();
    await form.getByRole('button', { name: 'Ver imagen 3 del bien', exact: true }).waitFor();
    assert(await form.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
    assert(await input.isDisabled(), 'The picker respects the three-image limit');
    await form.getByRole('button', { name: 'Quitar imagen 3', exact: true }).click();
    const openAndroidPicker = async () => {
      assert.equal(await addImage.count(), 1);
      assert.equal(await form.locator('input[type=file]').count(), 1);
      const event = page.waitForEvent('filechooser');
      await addImage.click();
      const picker = await event;
      assert.equal(await input.getAttribute('accept'), null, 'Android opens the general system chooser');
      assert.equal(await input.getAttribute('capture'), null);
      assert.equal(await page.getByRole('dialog').count(), 1);
      return picker;
    };
    await (await openAndroidPicker()).setFiles({ name: 'video.mp4', mimeType: 'video/mp4', buffer: Buffer.from('video') });
    await form.getByText('Selecciona una imagen de hasta 20 MB.', { exact: true }).waitFor();
    assert.equal(await form.getByRole('button', { name: 'Ver imagen 3 del bien', exact: true }).count(), 0);
    await (await openAndroidPicker()).setFiles({ name: 'foto-de-android.png', mimeType: 'image/png', buffer: upload });
    await form.getByRole('button', { name: 'Ver imagen 3 del bien', exact: true }).waitFor();
    assert(await input.isDisabled());
    await form.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await form.waitFor({ state: 'hidden' });
    assert.equal(saves.length, 2);
    assert(saves[1].imagenes.fotos[2].contenido.startsWith('data:image/jpeg;base64,'));
    assert.deepEqual(errors, []); assert(calls.indexOf('getInventarioImagenes') > calls.indexOf('listInventarioBienes'));
    console.log('Imágenes de inventario en Chrome: botón único, activación del selector nativo, configuración de Android, validación y guardado: correctos.');
  } finally { if (releaseImages) releaseImages(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
