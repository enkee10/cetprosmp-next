const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');

(async () => {
  const mocks = {
    '@/lib/inventariosApi': `export const getImagenesBienes=async()=>({data:{imagenes:{}}});export const scanBien=async input=>{window.scans.push(input.codigo);if(window.holdScan)await new Promise(resolve=>{window.resumeScan=resolve;});return{data:{encontrado:input.codigo!=='209991'||window.created.some(row=>row.bien.codigoInterno===input.codigo),descripcion:'Bien de prueba',transferido:false}};};export const saveBien=async input=>{window.created.push(input);return{data:{}};};`,
  };
  const bundle = await build({ stdin: {
    contents: `import React from'react';import{createRoot}from'react-dom/client';import{ThemeProvider}from'@mui/material/styles';import theme from'./src/theme/theme';import Scanner from'./src/components/intranet/inventarios/InventarioScanner';import{InventarioBarcodeReader}from'./src/lib/inventarioBarcodeReader';import{BrowserMultiFormatOneDReader}from'@zxing/browser';import JsBarcode from'jsbarcode';
      window.reader=new InventarioBarcodeReader();window.previousReader=new BrowserMultiFormatOneDReader();window.drawBarcode=(canvas,code)=>JsBarcode(canvas,code,{format:'CODE128',width:3,height:100,displayValue:false,margin:30});
      window.openScanner=()=>{const host=createRoot(document.getElementById('root'));window.setScannerActive=active=>host.render(<ThemeProvider theme={theme}><Scanner sesion={{id:'test',activa:active,numero:1,inicio:null}} destino={{tipo:'ambiente',inventarioId:'prueba',label:'Prueba de camara'}} onClose={()=>host.unmount()} onChanged={()=>{}}/></ThemeProvider>);window.setScannerActive(true);};`,
    resolveDir: root, loader: 'tsx',
  }, bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [{ name: 'scanner-fixtures', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
    builder.onResolve({ filter: /^@\// }, args => {
      const base = path.join(root, 'src', args.path.slice(2));
      for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix };
    });
  } }] });
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('http://127.0.0.1:3001/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><div id="root"></div>' }));
    await page.goto('http://127.0.0.1:3001/intranet/test-scanner');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
      const context = canvas.getContext('2d');
      const barcode = document.createElement('canvas'); window.drawBarcode(barcode, '207000');
      const draw = (vertical = false) => {
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        context.save();
        if (vertical) { context.translate(900, 100); context.rotate(Math.PI / 2); }
        else context.translate(400, 560);
        context.drawImage(barcode, 0, 0); context.restore();
      };
      draw();
      let previousFailed = false;
      try { window.previousReader.decodeFromCanvas(canvas); } catch { previousFailed = true; }
      const offCenter = window.reader.decodeFromCanvas(canvas).getText();
      draw(true); const vertical = window.reader.decodeFromCanvas(canvas).getText();
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      let blankFailed = false; try { window.reader.decodeFromCanvas(canvas); } catch (error) { blankFailed = error.constructor.name.includes('NotFound'); }
      draw(); const afterBlank = window.reader.decodeFromCanvas(canvas).getText();
      return { previousFailed, offCenter, vertical, blankFailed, afterBlank };
    });
    assert(result.previousFailed, 'The old reader misses a valid barcode outside the middle scan region');
    assert.equal(result.offCenter, '207000'); assert.equal(result.vertical, '207000'); assert(result.blankFailed); assert.equal(result.afterBlank, '207000');
    await page.evaluate(() => {
      window.scans = [];
      window.created = [];
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
      const context = canvas.getContext('2d');
      window.setCameraCode = code => {
        context.fillStyle = '#fff'; context.fillRect(0, 0, 1280, 720);
        if (code) { const barcode = document.createElement('canvas'); window.drawBarcode(barcode, code); context.drawImage(barcode, 400, 560); }
      };
      window.setCameraCode(null);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
        const stream = canvas.captureStream(15); window.cameraStream = stream; return stream;
      } });
      window.cameraTick = setInterval(() => { context.fillRect(0, 0, 1, 1); }, 60);
      window.openScanner();
    });
    await page.waitForFunction(() => document.querySelector('video')?.videoWidth === 1280);
    const scanner = page.getByRole('dialog');
    const scanLine = page.getByLabel('L\u00ednea de lectura autom\u00e1tica', { exact: true });
    await scanLine.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Registrar lectura', exact: true }).count(), 0);
    assert.equal(await scanner.getByRole('textbox').count(), 0);
    const initialBounds = await scanner.boundingBox(); assert(Math.abs(initialBounds.width - 560) < 1, 'The small shared modal is used');
    const titleBounds = await page.getByRole('heading', { name: 'Escanear bienes', exact: true }).boundingBox();
    await page.mouse.move(titleBounds.x + 20, titleBounds.y + 10); await page.mouse.down();
    await page.mouse.move(titleBounds.x + 90, titleBounds.y + 50); await page.mouse.up();
    const movedBounds = await scanner.boundingBox();
    assert(Math.abs(movedBounds.x - initialBounds.x - 70) < 1 && Math.abs(movedBounds.y - initialBounds.y - 40) < 1, 'The scanner moves by dragging the shared modal title');
    await page.mouse.move(titleBounds.x + 90, titleBounds.y + 50); await page.mouse.down();
    await page.mouse.move(titleBounds.x + 20, titleBounds.y + 10); await page.mouse.up();
    const linePositions = await scanLine.evaluate(line => {
      const animation = line.getAnimations()[0]; animation.pause();
      const duration = Number(animation.effect.getTiming().duration);
      const positions = [0, duration / 2, duration].map(time => { animation.currentTime = time; return line.getBoundingClientRect().top; });
      animation.play(); return positions;
    });
    assert(linePositions[1] > linePositions[0] && Math.abs(linePositions[2] - linePositions[0]) < 1, 'The scan line moves down and back up');
    await page.evaluate(() => { window.holdScan = true; window.setCameraCode('207000'); });
    await page.waitForFunction(() => window.scans.includes('207000'));
    await page.getByRole('progressbar', { name: 'Registrando lectura', exact: true }).waitFor();
    assert.equal(await scanLine.count(), 0, 'The reading animation stops while saving a verification');
    await page.evaluate(() => { window.holdScan = false; window.resumeScan(); });
    await page.getByText(/207000.*Verificado/).waitFor();
    await scanLine.waitFor();
    await page.evaluate(() => window.setCameraCode('207499'));
    await page.waitForFunction(() => window.scans.includes('207499'));
    await page.setViewportSize({ width: 390, height: 850 });
    await page.evaluate(() => window.setCameraCode('207001'));
    await page.waitForFunction(() => window.scans.includes('207001'));
    assert(await page.getByRole('dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
    assert.deepEqual(await page.evaluate(() => window.scans), ['207000', '207499', '207001']);
    await page.evaluate(() => window.setScannerActive(false));
    await page.getByText('Lectura en pausa.', { exact: true }).waitFor();
    assert.equal(await scanLine.count(), 0, 'A paused inventory does not show the reading animation');
    await page.waitForFunction(() => window.cameraStream.getTracks().every(track => track.readyState === 'ended'));
    await page.evaluate(() => { window.setCameraCode('207002'); window.setScannerActive(true); });
    await page.waitForFunction(() => window.scans.includes('207002'));
    await scanLine.waitFor();
    await page.evaluate(() => window.setCameraCode('209991'));
    const form = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Registrar bien', exact: true }) });
    await form.waitFor();
    assert.equal(await scanLine.count(), 0, 'Reading pauses while completing the unknown good');
    await page.waitForFunction(() => window.cameraStream.getTracks().every(track => track.readyState === 'ended'));
    assert.equal(await form.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), '209991');
    await form.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).fill('Bien nuevo por lectura automatica');
    await form.getByRole('combobox', { name: /Estado de conservaci/ }).click();
    await page.getByRole('option', { name: 'Bueno', exact: true }).click();
    await form.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await form.waitFor({ state: 'hidden' });
    await scanLine.waitFor();
    assert.deepEqual(await page.evaluate(() => window.created.map(row => ({ codigo: row.bien.codigoInterno, campania: row.escaneo.campaniaId }))), [{ codigo: '209991', campania: 'test' }]);
    await page.evaluate(() => window.setCameraCode('207003'));
    await page.waitForFunction(() => window.scans.includes('207003'));
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.waitForFunction(() => window.cameraStream.getTracks().every(track => track.readyState === 'ended'));
    assert.deepEqual(errors, []);
    await page.evaluate(() => clearInterval(window.cameraTick));
    console.log('Inventario, lector real en Chrome: Code 128, video automatico sin botones, modal pequeno movible, linea animada, pausa durante guardado, reanudacion y cierre que libera la camara: correctos.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
