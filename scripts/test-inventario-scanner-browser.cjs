const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');

(async () => {
  const mocks = {
    '@/lib/inventariosApi': `export const getImagenesBienes=async()=>({data:{imagenes:{}}});export const getBienPorCodigo=async({codigo})=>{window.editsOpened.push(codigo);return{data:{id:'bien-'+codigo,ruta:'inventarioAmbientes/prueba/bienes/bien-'+codigo,tipoInventario:'ambiente',inventarioId:'prueba',codigoInterno:codigo,denominacion:'Bien de prueba '+codigo,miniatura:'',codigoPatrimonial:'',codigoSaa:'',cantidad:'1',estado:'Bueno',marca:'',modelo:'',tipo:'',color:'',serie:'',dimensiones:'',situacion:'',observacion:'',ambienteId:'prueba'}};};export const scanBien=async input=>{window.scans.push(input.codigo);window.scanRequests.push(input);window.inFlight++;window.maxInFlight=Math.max(window.maxInFlight,window.inFlight);try{if(window.holdScan)await new Promise(resolve=>{window.resumeScan=resolve;});if(input.codigo==='207004'&&!window.failedOnce){window.failedOnce=true;throw Error('Respuesta perdida de prueba');}return{data:{encontrado:input.codigo!=='209991'||window.created.some(row=>row.bien.codigoInterno===input.codigo),descripcion:'Bien de prueba',transferido:false}};}finally{window.inFlight--;}};export const saveBien=async input=>{(input.editar?window.edited:window.created).push(input);return{data:{}};};`,
  };
  const bundle = await build({ stdin: {
    contents: `import React from'react';import{createRoot}from'react-dom/client';import{ThemeProvider}from'@mui/material/styles';import theme from'./src/theme/theme';import Scanner from'./src/components/intranet/inventarios/InventarioScanner';import Lecturas from'./src/components/intranet/inventarios/InventarioLecturas';import{useInventarioLecturas}from'./src/hooks/useInventarioLecturas';import{prepararSonidoLectura}from'./src/lib/inventarioLecturas';import{InventarioBarcodeReader}from'./src/lib/inventarioBarcodeReader';import{BrowserMultiFormatOneDReader}from'@zxing/browser';import JsBarcode from'jsbarcode';
      window.reader=new InventarioBarcodeReader();window.previousReader=new BrowserMultiFormatOneDReader();window.drawBarcode=(canvas,code)=>JsBarcode(canvas,code,{format:'CODE128',width:3,height:100,displayValue:false,margin:30});
      function Harness(){const[active,setActive]=React.useState(true),[open,setOpen]=React.useState(false);const sesion={id:'test',activa:active,numero:1,inicio:null};const cola=useInventarioLecturas('scanner-user',sesion,()=>{});window.setScannerActive=setActive;window.queueJobs=cola.jobs;return <><button onClick={()=>{prepararSonidoLectura();setOpen(true);}}>Abrir escaner</button>{open?<Scanner sesion={sesion} cola={cola} destino={{tipo:'ambiente',inventarioId:'prueba',label:'Prueba de camara'}} onClose={()=>setOpen(false)}/>:<Lecturas cola={cola} sesion={sesion} onComplete={()=>setOpen(true)}/>}</>;}
      window.openScanner=()=>{const host=createRoot(document.getElementById('root'));host.render(<ThemeProvider theme={theme}><Harness/></ThemeProvider>);};`,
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
      window.scanRequests = []; window.inFlight = 0; window.maxInFlight = 0; window.beeps = 0;
      const originalStart = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (...args) { window.beeps++; return originalStart.apply(this,args); };
      window.created = [];
      window.editsOpened = []; window.edited = [];
      window.torchSupported = true; window.torchAttempts = [];
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
      const context = canvas.getContext('2d');
      window.setCameraCode = code => {
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
        if (code) {
          const barcode = document.createElement('canvas'); window.drawBarcode(barcode, code);
          context.drawImage(barcode, (canvas.width - barcode.width) / 2, canvas.height > canvas.width ? (canvas.height - barcode.height) / 2 : 560);
        }
      };
      window.setPortraitCamera = () => {
        canvas.width = 720; canvas.height = 1280;
        window.setCameraCode(null);
      };
      window.setCameraCode(null);
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async ({ video }) => {
        const stream = canvas.captureStream(15);
        const track = stream.getVideoTracks()[0], support = window.torchSupported;
        const capabilities = track.getCapabilities.bind(track), settings = track.getSettings.bind(track);
        const initialConstraints = { ...video, advanced: [{ frameRate: { min: 10 } }] };
        let torchOn = false;
        Object.defineProperties(track, {
          getCapabilities: { value: () => ({ ...capabilities(), ...(support ? { torch: [false, true] } : {}) }) },
          getConstraints: { value: () => initialConstraints },
          getSettings: { value: () => ({ ...settings(), ...(support ? { torch: torchOn } : {}) }) },
          applyConstraints: { value: async constraints => {
            if (track.readyState !== 'live') throw new DOMException('Track already stopped', 'InvalidStateError');
            window.torchAttempts.push(constraints);
            if (window.rejectTorch) { window.rejectTorch = false; throw Error('Torch rejected'); }
            torchOn = constraints.advanced.at(-1).torch;
          } },
        });
        window.cameraStream = stream;
        return stream;
      } });
      window.cameraTick = setInterval(() => { context.fillRect(0, 0, 1, 1); }, 60);
      window.openScanner();
    });
    await page.getByRole('button', { name: 'Abrir escaner', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('video')?.videoWidth === 1280);
    const scanner = page.getByRole('dialog');
    const scanLine = page.getByLabel('L\u00ednea de lectura autom\u00e1tica', { exact: true });
    await scanLine.waitFor();
    const torch = scanner.getByRole('button', { name: 'Linterna', exact: true });
    assert.equal(await torch.getAttribute('aria-pressed'), 'false');
    await torch.click();
    assert.equal(await torch.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.evaluate(() => window.torchAttempts.at(-1)), {
      facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 },
      advanced: [{ frameRate: { min: 10 } }, { torch: true }],
    }, 'Using the torch preserves camera constraints');
    await torch.click();
    assert.equal(await torch.getAttribute('aria-pressed'), 'false');
    await page.evaluate(() => { window.rejectTorch = true; });
    await torch.click();
    await scanner.getByText('No se pudo cambiar la linterna. Vuelve a intentarlo.').waitFor();
    assert.equal(await torch.getAttribute('aria-pressed'), 'false');
    await scanLine.waitFor();
    await torch.click();
    assert.equal(await torch.getAttribute('aria-pressed'), 'true');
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
    await page.getByRole('progressbar', { name: 'Registrando lecturas en cola', exact: true }).waitFor();
    assert.equal(await scanLine.count(), 1, 'Capture and animation continue while the server is saving');
    await page.evaluate(() => window.setCameraCode('207499'));
    await page.waitForFunction(() => window.queueJobs.some(job => job.codigo==='207499'&&job.estado==='pendiente'));
    const latest = page.getByLabel('\u00daltima lectura', { exact: true });
    await latest.getByText('\u00daltima lectura: 207499', { exact: true }).waitFor();
    assert(await latest.getByRole('button', { name: 'Editar', exact: true }).isDisabled(), 'Reading another code immediately replaces the edit action while its registration is pending');
    assert.deepEqual(await page.evaluate(() => window.scans), ['207000'], 'The second code is captured without waiting for the first request');
    assert.equal(await page.evaluate(() => window.beeps), 2, 'Each accepted barcode beeps immediately before registration finishes');
    await page.evaluate(() => { window.holdScan = false; window.resumeScan(); });
    await page.waitForFunction(() => window.queueJobs.find(job=>job.codigo==='207000')?.estado==='confirmado');
    await scanLine.waitFor();
    await page.waitForFunction(() => window.scans.includes('207499'));
    await page.waitForFunction(() => window.queueJobs.find(job=>job.codigo==='207499')?.estado==='confirmado');
    await latest.getByRole('button', { name: 'Editar', exact: true }).click();
    const editForm = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Editar bien', exact: true }) });
    await editForm.waitFor();
    assert.deepEqual(await page.evaluate(() => window.editsOpened), ['207499'], 'Only the last scanned good is opened');
    assert.equal(await editForm.getByRole('textbox', { name: 'C\u00f3digo interno', exact: true }).inputValue(), '207499');
    assert.equal(await editForm.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).inputValue(), 'Bien de prueba 207499');
    assert.equal(await scanLine.count(), 0, 'The camera pauses while editing the last good');
    await editForm.getByRole('textbox', { name: 'Descripci\u00f3n', exact: true }).fill('Bien editado desde el lector');
    await editForm.getByRole('button', { name: 'Guardar bien', exact: true }).click();
    await editForm.waitFor({ state: 'hidden' }); await scanLine.waitFor();
    assert.equal(await torch.getAttribute('aria-pressed'), 'false', 'A reopened camera starts with the torch off');
    assert.deepEqual(await page.evaluate(() => window.edited.map(row=>({id:row.id,editar:row.editar,codigo:row.bien.codigoInterno,descripcion:row.bien.denominacion}))),
      [{id:'bien-207499',editar:true,codigo:'207499',descripcion:'Bien editado desde el lector'}]);
    await page.setViewportSize({ width: 390, height: 850 });
    const preview = page.getByLabel('Cámara para escanear códigos de barras', { exact: true });
    const cameraLayout = () => preview.evaluate(video => {
      const rect = video.getBoundingClientRect(), frame = video.parentElement.getBoundingClientRect();
      return {
        width: rect.width, height: rect.height, frameWidth: frame.width, frameHeight: frame.height,
        leftCrop: frame.left - rect.left, rightCrop: rect.right - frame.right,
        topCrop: frame.top - rect.top, bottomCrop: rect.bottom - frame.bottom,
      };
    });
    const landscape = await cameraLayout();
    assert(Math.abs(landscape.width - landscape.frameWidth) < 1 && Math.abs(landscape.height - landscape.frameHeight) < 1);
    assert(Math.abs(landscape.width / landscape.height - 1280 / 720) < 0.01, 'The landscape feed fits by width on mobile');
    await page.evaluate(() => window.setPortraitCamera());
    await page.waitForFunction(() => document.querySelector('video')?.videoHeight === 1280);
    const portrait = await cameraLayout();
    assert(portrait.frameWidth > 320 && Math.abs(portrait.leftCrop) < 1 && Math.abs(portrait.rightCrop) < 1, 'The portrait feed uses the available width and shows both edges');
    assert(Math.abs(portrait.width / portrait.height - 720 / 1280) < 0.01, 'The portrait image keeps its proportions');
    assert(portrait.topCrop > 0 && Math.abs(portrait.topCrop - portrait.bottomCrop) < 1, 'Only the top and bottom of a tall feed are cropped, equally');
    assert(portrait.frameHeight <= 850 * 0.45 + 1, 'The preview height leaves space for controls on mobile');
    const touch = await page.context().newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await page.setViewportSize({ width: 850, height: 390 });
    const rotatedPhone = await cameraLayout();
    assert(Math.abs(rotatedPhone.width / rotatedPhone.height - 720 / 1280) < 0.01 && rotatedPhone.topCrop > 0,
      'The camera still fits by width when a touch device is rotated');
    await page.setViewportSize({ width: 390, height: 850 });
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await touch.detach();
    await page.evaluate(() => window.setCameraCode('207001'));
    await page.waitForFunction(() => window.scans.includes('207001'));
    await latest.getByText('\u00daltima lectura: 207001', { exact: true }).waitFor();
    assert.equal(await latest.getByText(/207499/).count(), 0, 'The previous edit option is replaced on smartphone too');
    assert(await page.getByRole('dialog').evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
    assert.deepEqual(await page.evaluate(() => window.scans), ['207000', '207499', '207001']);
    await page.evaluate(() => window.setScannerActive(false));
    await page.getByText('Lectura en pausa.', { exact: true }).waitFor();
    assert.equal(await scanLine.count(), 0, 'A paused inventory does not show the reading animation');
    await page.waitForFunction(() => window.cameraStream.getTracks().every(track => track.readyState === 'ended'));
    await page.evaluate(() => { window.torchSupported = false; window.setCameraCode('207002'); window.setScannerActive(true); });
    await page.waitForFunction(() => window.scans.includes('207002'));
    await scanLine.waitFor();
    assert.equal(await torch.count(), 0, 'A camera without a torch still scans normally');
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
    await page.evaluate(() => window.setCameraCode('207004'));
    await page.getByText('Respuesta perdida de prueba', { exact: true }).waitFor();
    const failedId = await page.evaluate(() => window.scanRequests.find(job=>job.codigo==='207004').solicitudId);
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await page.waitForFunction(() => window.queueJobs.find(job=>job.codigo==='207004')?.estado==='confirmado');
    assert.deepEqual(await page.evaluate(() => window.scanRequests.filter(job=>job.codigo==='207004').map(job=>job.solicitudId)), [failedId,failedId]);
    await page.evaluate(() => {window.holdScan=true;window.setCameraCode('207005');});
    await page.waitForFunction(() => window.scans.includes('207005'));
    await page.evaluate(() => window.setCameraCode('207006'));
    await page.waitForFunction(() => window.queueJobs.some(job=>job.codigo==='207006'&&job.estado==='pendiente'));
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).click();
    await page.waitForFunction(() => window.cameraStream.getTracks().every(track => track.readyState === 'ended'));
    await page.evaluate(() => {window.holdScan=false;window.resumeScan();});
    await page.waitForFunction(() => window.queueJobs.find(job=>job.codigo==='207006')?.estado==='confirmado');
    assert.equal(await page.evaluate(() => window.maxInFlight), 1, 'Closing the camera leaves the sequential worker running');
    assert.deepEqual(errors, []);
    await page.evaluate(() => clearInterval(window.cameraTick));
    console.log('Escáner en Chrome: linterna compatible, errores recuperables, escaneo continuo, cola de lecturas y edición: correctos.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
