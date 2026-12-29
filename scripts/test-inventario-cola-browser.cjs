const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');

(async () => {
  const bundle = await build({ stdin: { contents: `import React from'react';import{createRoot}from'react-dom/client';import{useInventarioLecturas}from'./src/hooks/useInventarioLecturas';
    function Harness(){const[settings,setSettings]=React.useState({uid:'teacher-a',activa:true,id:'campaign-a'});const cola=useInventarioLecturas(settings.uid,{...settings,numero:1,inicio:null},()=>{});window.jobs=cola.jobs;window.configure=patch=>setSettings(s=>({...s,...patch}));window.enqueue=(code,dest='a')=>cola.enqueue(code,{tipo:'ambiente',inventarioId:dest,label:dest},settings.id);window.retry=cola.retry;return <div>Cola de prueba</div>;};createRoot(document.getElementById('root')).render(<Harness/>);`,
    loader: 'tsx', resolveDir: root }, bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'queue-fixtures', setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/inventariosApi$/ }, () => ({ path: 'api', namespace: 'mock' }));
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: `export const scanBien=async input=>{const response=await fetch('/__scan',{method:'POST',body:JSON.stringify(input)});if(!response.ok)throw Error('Respuesta perdida');return {data:await response.json()};};` }));
      builder.onResolve({ filter: /^@\// }, args => { const base = path.join(root, 'src', args.path.slice(2)); for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix }; });
    } }] });
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext();
  const calls = [], errors = []; let release, active = 0, maxActive = 0;
  try {
    await context.addInitScript(() => { window.network = false; Object.defineProperty(navigator, 'onLine', { get: () => window.network }); window.setNetwork = online => { window.network = online; window.dispatchEvent(new Event(online ? 'online' : 'offline')); }; });
    await context.route('http://127.0.0.1:3001/**', route => route.fulfill({ contentType: 'text/html', body: '<meta charset="utf-8"><div id="root"></div>' }));
    await context.route('http://127.0.0.1:3001/__scan', async route => {
      const input = route.request().postDataJSON(); calls.push(input); active++; maxActive = Math.max(maxActive, active);
      if (input.codigo === '207010') await new Promise(resolve => { release = resolve; });
      active--; await route.fulfill({ json: { encontrado: true, codigo: input.codigo, descripcion: input.codigo, transferido: false } });
    });
    const setup = async page => { page.on('pageerror', e => errors.push(e.message)); await page.goto('http://127.0.0.1:3001/intranet/test-cola'); await page.addScriptTag({ content: bundle.outputFiles[0].text }); await page.waitForFunction(() => Boolean(window.enqueue)); };
    const a = await context.newPage(); await setup(a);
    const acceptedIds = await a.evaluate(() => Promise.all([window.enqueue('207010', 'a'), window.enqueue('207011', 'b')]));
    assert.equal(new Set(acceptedIds).size, 2); acceptedIds.forEach(id => assert.match(id, /^[a-f0-9-]{36}$/));
    assert.equal(await a.evaluate(() => window.enqueue('207010', 'c')), acceptedIds[0], 'A pending code is never silently reassigned by another read');
    await a.waitForFunction(() => window.jobs.length === 2);
    const originalIds = await a.evaluate(() => window.jobs.map(job => job.id));
    await a.reload(); await a.addScriptTag({ content: bundle.outputFiles[0].text });
    await a.waitForFunction(() => window.jobs?.length === 2);
    assert.deepEqual(await a.evaluate(() => window.jobs.map(job => job.id)), originalIds, 'Reload keeps the durable operation IDs');
    assert.deepEqual(await a.evaluate(() => window.jobs.map(job => job.destino.inventarioId)), ['a', 'b']);
    assert.equal(calls.length, 0, 'Offline reads stay queued');
    await a.evaluate(() => window.configure({ uid: 'teacher-b' })); await a.waitForFunction(() => window.jobs.length === 0);
    await a.evaluate(() => window.configure({ uid: 'teacher-a' })); await a.waitForFunction(() => window.jobs.length === 2);
    const b = await context.newPage(); await setup(b); await b.waitForFunction(() => window.jobs.length === 2);
    await a.evaluate(() => window.setNetwork(true)); await b.evaluate(() => window.setNetwork(true));
    while (!release) await a.waitForTimeout(20);
    await b.evaluate(() => window.enqueue('207012', 'c'));
    await a.waitForTimeout(1800); assert.equal(calls.length, 1, 'Only one tab processes the queue while another tab may capture codes');
    release(); release = null;
    await b.waitForFunction(() => window.jobs.length === 3 && window.jobs.every(job => job.estado === 'confirmado'));
    assert.equal(maxActive, 1); assert.deepEqual(calls.map(call => call.codigo), ['207010', '207011', '207012']);
    assert.deepEqual(calls.map(call => call.asignacion.inventarioId), ['a', 'b', 'c']);
    await b.close();
    await a.evaluate(() => { window.setNetwork(false); });
    await a.evaluate(() => window.enqueue('207013', 'a'));
    await a.waitForFunction(() => window.jobs.some(job => job.codigo === '207013'));
    await a.evaluate(() => window.configure({ activa: false })); await a.evaluate(() => window.setNetwork(true));
    await a.waitForTimeout(1800); assert.equal(calls.length, 3, 'Pause freezes outstanding reads');
    await a.evaluate(() => window.configure({ activa: true, id: 'campaign-b' }));
    await a.waitForFunction(() => window.jobs.find(job => job.codigo === '207013')?.estado === 'error');
    assert.equal(calls.length, 3, 'A new campaign cannot silently consume old reads');
    assert.deepEqual(errors, []);
    console.log('Inventario, cola persistente: recarga conserva IDs y destinos, aislamiento por usuario, desconexion, captura en dos pestanas con un solo procesador, pausa y cambio de campania: correctos.');
  } finally { if (release) release(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
