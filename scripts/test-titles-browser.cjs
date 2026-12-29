const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const fixture = {
  semestres: [{ id: 4, titulo: '2026-2' }],
  grupoModulos: [{ id: 207, nombre: 'Grupo ficticio', semestreId: 4 }],
  estudiantes: [{ id: '207:1910', grupoModuloId: 207, moduloEstudianteId: 1910, matriculaId: 100, semestreId: 4, semestreCodigo: '26-2', estudianteNombre: 'PRUEBA LOCAL, Ana', dni: '01234567', grupoModuloNombre: 'Grupo ficticio', moduloNombre: 'Módulo ficticio', programaNombre: 'Peluquería', promedioFinal: 18, codigoInstitucional: 'CERTIFICADO-PRUEBA' }],
  documentos: ['certificado', 'titulo', 'resolucion-expedito'].map((tipoDocumento, index) => ({ id: index + 1, tipoDocumento, grupoModuloId: 207, moduloEstudianteId: 1910, semestreCodigo: '26-2', codigoInstitucional: tipoDocumento === 'titulo' ? '0027-AT-01234567-2026' : null, pdfUrl: `http://127.0.0.1:3001/${tipoDocumento}.pdf`, pdfPath: `${tipoDocumento}.pdf`, excelUrl: `http://127.0.0.1:3001/${tipoDocumento}.docx`, excelPath: `${tipoDocumento}.docx`, generadoEn: '2026-12-06T22:00:00Z' })),
};
const batchFixture = {
  ...fixture,
  estudiantes: [...fixture.estudiantes, { ...fixture.estudiantes[0], id: '207:1911', moduloEstudianteId: 1911, matriculaId: 101, estudianteNombre: 'PRUEBA LOCAL, Luis', dni: '08765432', codigoInstitucional: null }],
  documentos: [
    ...fixture.documentos,
    { ...fixture.documentos[0], id: 4, moduloEstudianteId: 1911, codigoInstitucional: 'CERTIFICADO-HISTORICO' },
    { ...fixture.documentos[1], id: 5, moduloEstudianteId: 1911, codigoInstitucional: null },
    { ...fixture.documentos[2], id: 6, moduloEstudianteId: 1911 },
  ],
};
const mocks = {
  '@/lib/firebase': 'export const functions={};',
  '@/hooks/useAppSettings': 'const settings={general:{semestreActualId:4,mostrarCertificadosSinEfsrt:true}};export const useAppSettings=()=>({settings});',
  '@/hooks/useIntranetPermissions': "export const useIntranetPermissions=()=>({can:()=>true,loading:false});",
  'firebase/functions': `export const httpsCallable=(_,name)=>async input=>{
    window.calls.push({name,input});
    if(name==='listCertificadosTitulosOptions'){
      const data=structuredClone(window.fixture);
      if(input.tipoDocumento==='titulo')data.nextRegistrationNumber=67;
      if(new URLSearchParams(location.search).has('filtro')&&input.tipoDocumento==='titulo')data.estudiantes=data.estudiantes.slice(0,1);
      if(new URLSearchParams(location.search).has('semestres')&&input.tipoDocumento==='titulo'){
        data.semestres.push({ id: 1, titulo: '2025-1' }, { id: 3, titulo: '2026-1' });
        data.estudiantes.push(
          {...data.estudiantes[0], id:'205:1908', grupoModuloId:205, moduloEstudianteId:1908, matriculaId:98,
            semestreId:1, semestreIds:[1], semestreCodigo:'25-1', estudianteNombre:'PRUEBA HISTÓRICA, Eva'},
          {...data.estudiantes[0], id:'206:1909', grupoModuloId:206, moduloEstudianteId:1909, matriculaId:99,
            semestreId:3, semestreIds:[3], semestreCodigo:'26-1', estudianteNombre:'PRUEBA HISTÓRICA, Joel'},
          {...data.estudiantes[0], id:'204:1907', grupoModuloId:204, moduloEstudianteId:1907, matriculaId:97,
            semestreId:1, semestreIds:[1], semestreCodigo:'25-1', estudianteNombre:'BORRADOR HISTÓRICO, Zoe'},
          {...data.estudiantes[0], id:'208:1912', grupoModuloId:208, moduloEstudianteId:1912, matriculaId:102,
            semestreId:4, semestreIds:[1,4], semestreCodigo:'26-2', estudianteNombre:'MATRÍCULA ACTUAL CON TÍTULO ANTERIOR, Luis'},
        );
        data.documentos.push(
          ...data.documentos.filter(row=>row.tipoDocumento!=='certificado').map(row=>({...row,id:row.id+10,grupoModuloId:206,moduloEstudianteId:1909,semestreCodigo:'26-1'})),
          {id:20,tipoDocumento:'titulo',grupoModuloId:204,moduloEstudianteId:1907,semestreCodigo:'25-1',registroTituloAsignado:'0008-AT-01234567-2026'},
          ...data.documentos.filter(row=>row.grupoModuloId===207&&row.tipoDocumento!=='certificado').map(row=>({...row,id:row.id+20,grupoModuloId:208,moduloEstudianteId:1912,semestreCodigo:'25-1'})),
        );
      }
      if(new URLSearchParams(location.search).has('plan')&&input.tipoDocumento==='titulo'){
        data.estudiantes=[{...data.estudiantes[0], id:'titulo:100:25', grupoModuloId:208, moduloEstudianteId:1911,
          programaPlanNombre:'Peluquería - Plan 2025-1', documentoKey:'207:1910', semestreIds:[4]},
          {...data.estudiantes[0], id:'titulo:101:25', estudianteNombre:'PRUEBA LOCAL, Luis', programaPlanNombre:'Peluquería - Plan 2025-1'},
          {...data.estudiantes[0], id:'titulo:100:26', programaPlanNombre:'Peluquería - Plan 2026-1'},
          {...data.estudiantes[0], id:'titulo:102:27', programaNombre:'Panadería', programaPlanNombre:'Panadería - Plan 2025-1'}];
      }
      if(window.deferLists)await new Promise(resolve=>window.pendingLists.push({input,resolve}));
      if(window.failTitleList&&input.tipoDocumento==='titulo')throw Error('Fallo de listado simulado');
      return{data};
    }
    if(name==='generateCertificadosTitulos'){
      const documents=window.fixture.documentos.length>1?window.fixture.documentos:window.originalDocuments;
      window.fixture.documentos=documents.map(row=>({...row,codigoInstitucional:row.registroTituloAsignado??row.codigoInstitucional,generadoEn:'2026-12-06T23:00:00Z'}));return{data:{total:1}};
    }
    if(name==='saveTitleRegistration'){
      if(input.number===31)throw Error('El correlativo 31 ya está asignado a un título del año 2026.');
      if(input.number===null){
        window.fixture.documentos=window.fixture.documentos.filter(row=>row.id!==input.documentoId);
        return{data:{id:input.documentoId,removed:true,nextRegistrationNumber:44}};
      }
      let row=window.fixture.documentos.find(row=>row.id===input.documentoId);
      if(!row){
        row={id:99,tipoDocumento:'titulo',grupoModuloId:input.grupoModuloId,moduloEstudianteId:input.moduloEstudianteId};
        window.fixture.documentos.push(row);
      }
      row.registroTituloAsignado=String(input.number).padStart(4,'0')+'-AT-01234567-2026';
      return{data:structuredClone(row)};
    }
    if(name==='deleteTitulo'){
      window.fixture.documentos=window.fixture.documentos.filter(row=>row.tipoDocumento==='certificado');return{data:{filesRemoved:true}};
    }
    if(name==='descargarCertificadosTitulosSeleccionados'){
      await new Promise(resolve=>{window.completeBatch=resolve});
      const url=input.formato==='pdf'?'http://localhost:3001/'+input.tipoDocumento+'-unido.pdf':'http://localhost:3001/lote.docx';
      return{data:{formato:input.formato,file:{url}}};
    }
    return{data:{}};
  };`,
};
(async () => {
  const bundle = await build({ stdin: { contents: `import React from'react';import{createRoot}from'react-dom/client';import View from'./src/app/(aplicacion)/intranet/reportes/certificados-titulos/page';window.fixture=new URLSearchParams(location.search).has('lote')||new URLSearchParams(location.search).has('filtro')?${JSON.stringify(batchFixture)}:${JSON.stringify(fixture)};window.originalDocuments=structuredClone(window.fixture.documentos);window.calls=[];window.opened=[];window.open=url=>url==='about:blank'?{closed:false,location:{replace:next=>window.opened.push(next)},close(){this.closed=true;}}:window.opened.push(url);createRoot(document.getElementById('root')).render(<View/>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' }, plugins: [{ name: 'fixtures', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
      builder.onResolve({ filter: /^@\// }, args => { const base = path.join(root, 'src', args.path.slice(2)); for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix }; });
    } }] });
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://127.0.0.1:3001/**', route => route.fulfill({ contentType: route.request().url().endsWith('/bundle.js') ? 'text/javascript' : 'text/html', body: route.request().url().endsWith('/bundle.js') ? bundle.outputFiles[0].text : '<div id="root"></div><script src="/bundle.js"></script>' }));
    await page.goto('http://127.0.0.1:3001/');
    await page.getByRole('combobox', { name: 'Documento' }).click();
    await page.getByRole('option', { name: 'Titulo', exact: true }).click();
    const registrationCell = (id) => page.locator(`[data-id="${id}"] [data-field="codigoInstitucional"]`);
    assert.equal(await registrationCell('207:1910').innerText(), '0027-AT-01234567-2026');
    const openMenu = async () => { await page.locator('.MuiDataGrid-row [data-field="actions"] button').click(); await page.getByRole('menu').waitFor(); };
    const titleRegistration = registrationCell('207:1910');
    const numberInput = page.getByRole('textbox', { name: 'Correlativo del título' });
    await titleRegistration.click();
    assert.equal(await numberInput.count(), 0);
    await titleRegistration.dblclick();
    assert.equal(await numberInput.inputValue(), '0027');
    await numberInput.fill('31');
    await page.getByRole('heading', { name: 'Certificados y Titulos' }).click();
    await page.getByText('El correlativo 31 ya está asignado a un título del año 2026.').waitFor();
    assert.equal(await titleRegistration.innerText(), '0027-AT-01234567-2026');
    await titleRegistration.dblclick();
    await numberInput.fill('41');
    await numberInput.press('Escape');
    assert.equal(await titleRegistration.innerText(), '0027-AT-01234567-2026');
    await titleRegistration.dblclick();
    await numberInput.fill('42');
    await page.getByRole('button', { name: 'Cancelar edición' }).click();
    assert.equal(await titleRegistration.innerText(), '0027-AT-01234567-2026');
    await titleRegistration.dblclick();
    await numberInput.fill('32');
    await page.getByRole('heading', { name: 'Certificados y Titulos' }).click();
    await titleRegistration.getByText('0032-AT-01234567-2026').waitFor();
    const pending = titleRegistration.locator('[title^="Pendiente de regenerar"]');
    await pending.waitFor();
    assert.equal(await pending.evaluate((element) => getComputedStyle(element).color), 'rgb(211, 47, 47)');
    await openMenu();
    await page.getByRole('menuitem', { name: 'Generar', exact: true }).click();
    await titleRegistration.getByText('0032-AT-01234567-2026').waitFor();
    await pending.waitFor({ state: 'detached' });
    // Existing generation assertions below expect the call after deletion.
    await page.evaluate(() => { window.calls = []; });
    await openMenu();
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Generar', 'Ver título', 'Ver resolución', 'Descargar título', 'Descargar resolución', 'Eliminar']);
    const output = path.join(root, 'tmp/title-documents-preview'); fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'menu-titulos.png') });
    for (const [label, url] of [['Ver título','titulo.pdf'], ['Ver resolución','resolucion-expedito.pdf'], ['Descargar título','titulo.docx'], ['Descargar resolución','resolucion-expedito.docx']]) {
      await page.getByRole('menuitem', { name: label, exact: true }).click();
      assert.equal(await page.evaluate(() => window.opened.at(-1)), `http://127.0.0.1:3001/${url}`);
      await openMenu();
    }
    await page.getByRole('menuitem', { name: 'Eliminar', exact: true }).click();
    const dialog = page.getByRole('dialog');
    assert((await dialog.textContent()).includes('título y la resolución'));
    await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await titleRegistration.dblclick();
    assert.equal(await numberInput.inputValue(), '67');
    await numberInput.fill('44');
    await page.getByRole('heading', { name: 'Certificados y Titulos' }).click();
    await titleRegistration.locator('[title^="Pendiente de generar"]').waitFor();
    const draft = await page.evaluate(() => window.calls.filter(call => call.name === 'saveTitleRegistration').at(-1));
    assert.equal(draft.input.documentoId, null);
    await titleRegistration.getByRole('button', { name: 'Retirar correlativo guardado' }).click();
    await titleRegistration.getByText('—', { exact: true }).waitFor();
    await titleRegistration.dblclick();
    assert.equal(await numberInput.inputValue(), '44');
    await numberInput.press('Escape');
    await page.reload();
    await page.getByRole('combobox', { name: 'Documento' }).click();
    await page.getByRole('option', { name: 'Titulo', exact: true }).click();
    await openMenu();
    await page.getByRole('menuitem', { name: 'Eliminar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await openMenu();
    for (const label of ['Ver título','Ver resolución','Descargar título','Descargar resolución','Eliminar']) assert.equal(await page.getByRole('menuitem', { name: label, exact: true }).getAttribute('aria-disabled'), 'true');
    assert.equal((await page.evaluate(() => window.fixture.documentos)).length, 1, 'El certificado se conserva.');
    await page.getByRole('menuitem', { name: 'Generar', exact: true }).click();
    await page.getByText('Título y resolución generados.', { exact: true }).waitFor();
    const generation = await page.evaluate(() => window.calls.find(call => call.name === 'generateCertificadosTitulos'));
    assert.deepEqual(generation.input, { tipoDocumento: 'titulo', items: [{ grupoModuloId: 207, moduloEstudianteId: 1910 }] });
    await openMenu();
    assert.notEqual(await page.getByRole('menuitem', { name: 'Ver resolución', exact: true }).getAttribute('aria-disabled'), 'true');
    await page.keyboard.press('Escape');
    await page.getByRole('combobox', { name: 'Documento' }).click();
    await page.getByRole('option', { name: 'Certificado', exact: true }).click();
    assert.equal(await registrationCell('207:1910').innerText(), 'CERTIFICADO-PRUEBA');
    await openMenu();
    assert((await page.getByRole('menuitem').allTextContents()).includes('Visualizar'));
    assert(!(await page.getByRole('menuitem').allTextContents()).includes('Ver resolución'));

    await page.route('http://localhost:3001/lote.docx', route => route.fulfill({
      path: path.join(root, 'functions/assets/reportes/certificados-plan-estudio.docx'),
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      headers: { 'Content-Disposition': 'attachment; filename="lote.docx"' },
    }));
    await page.goto('http://127.0.0.1:3001/?lote=1');
    assert.equal(await registrationCell('207:1911').innerText(), 'CERTIFICADO-HISTORICO');
    for (const id of ['207:1910', '207:1911']) {
      await page.locator(`[data-id="${id}"]`).getByRole('checkbox').check();
    }
    await page.getByRole('button', { name: 'Descargar', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Word unido', exact: true }).click();
    const preparing = page.getByRole('button', { name: 'Preparando descarga…', exact: true });
    await preparing.getByRole('progressbar').waitFor();
    assert(await preparing.isDisabled());
    const result = page.waitForEvent('download');
    await page.evaluate(() => window.completeBatch());
    assert.equal((await result).suggestedFilename(), 'lote.docx');
    await page.getByRole('button', { name: 'Descargar', exact: true }).waitFor();
    const downloadCall = await page.evaluate(() => window.calls.find(call => call.name === 'descargarCertificadosTitulosSeleccionados'));
    assert.deepEqual(downloadCall.input, { tipoDocumento: 'certificado', formato: 'word', items: [
      { grupoModuloId: 207, moduloEstudianteId: 1910 }, { grupoModuloId: 207, moduloEstudianteId: 1911 },
    ] });
    assert.match(page.url(), /\?lote=1$/);
    assert.deepEqual(await page.evaluate(() => window.opened), []);

    const selectDocument = async name => {
      await page.getByRole('combobox', { name: 'Documento' }).click();
      await page.getByRole('option', { name, exact: true }).click();
    };
    const waitForRows = count => page.waitForFunction(expected => document.querySelectorAll('.MuiDataGrid-row[data-id]').length === expected, count);
    await page.goto('http://127.0.0.1:3001/?lote=1');
    await selectDocument('Titulo');
    await waitForRows(2);
    for (const id of ['207:1911', '207:1910']) {
      await page.locator(`[data-id="${id}"]`).getByRole('checkbox').check();
    }
    const titleDownloads = [
      ['Ver PDF unido Títulos', 'titulo', 'pdf'],
      ['Ver PDF unido resoluciones', 'resolucion-expedito', 'pdf'],
      ['Descargar Word unido Títulos', 'titulo', 'word'],
      ['Descargar Word unido Resoluciones', 'resolucion-expedito', 'word'],
    ];
    for (const [label, tipoDocumento, formato] of titleDownloads) {
      await page.evaluate(() => { window.completeBatch = null; });
      await page.getByRole('button', { name: 'Descargar', exact: true }).click();
      assert.deepEqual(await page.getByRole('menuitem').allTextContents(), titleDownloads.map(([name]) => name));
      await page.getByRole('menuitem', { name: label, exact: true }).click();
      await page.waitForFunction(() => typeof window.completeBatch === 'function');
      const request = await page.evaluate(() => window.calls.filter(call => call.name === 'descargarCertificadosTitulosSeleccionados').at(-1));
      assert.deepEqual(request.input, { tipoDocumento, formato, items: [
        { grupoModuloId: 207, moduloEstudianteId: 1911 }, { grupoModuloId: 207, moduloEstudianteId: 1910 },
      ] });
      const downloaded = formato === 'word' ? page.waitForEvent('download') : null;
      await page.evaluate(() => window.completeBatch());
      if (downloaded) assert.equal((await downloaded).suggestedFilename(), 'lote.docx');
      else await page.waitForFunction(type => window.opened.at(-1) === `http://localhost:3001/${type}-unido.pdf`, tipoDocumento);
      await page.getByRole('button', { name: 'Descargar', exact: true }).waitFor();
    }

    await page.goto('http://127.0.0.1:3001/?semestres=1');
    await waitForRows(1);
    await selectDocument('Titulo');
    await waitForRows(3);
    const semesters = page.getByRole('combobox', { name: /^Semestres/ });
    const previousTitles = page.getByRole('checkbox', { name: 'Anteriores', exact: true });
    assert.equal(await semesters.count(), 0);
    assert.equal(await previousTitles.isChecked(), false);
    await page.getByRole('columnheader', { name: 'Programa - Semestre', exact: true }).waitFor();
    await page.locator('[data-id="207:1910"] [data-field="programaSemestreNombre"]').getByText('Peluquería - 2026-2', { exact: true }).waitFor();
    await page.locator('[data-id="205:1908"] [data-field="programaSemestreNombre"]').getByText('Peluquería - 2025-1', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-id="204:1907"]').count(), 1, 'A registration draft is still pending, even in an older semester');
    assert.equal(await page.locator('[data-id="206:1909"]').count(), 0);
    assert.equal(await page.locator('[data-id="208:1912"]').count(), 0, 'The generated title semester takes priority over a newer enrollment');
    await previousTitles.check();
    await waitForRows(5);
    for (const id of ['206:1909', '208:1912']) {
      const previousRow = page.locator(`[data-id="${id}"]`);
      assert.equal(await previousRow.evaluate(row => getComputedStyle(row).color), 'rgb(25, 118, 210)');
    }
    await page.locator('[data-id="208:1912"] [data-field="programaSemestreNombre"]').getByText('Peluquería - 2025-1', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-id="205:1908"]').evaluate(row => row.classList.contains('titulo-semestre-anterior')), false, 'Older pending titles do not get the generated-history color');
    await page.locator('[data-id="206:1909"]').getByRole('checkbox').check();
    await previousTitles.uncheck();
    await waitForRows(3);
    assert.equal(await page.getByRole('button', { name: 'Generar', exact: true }).isDisabled(), true, 'Changing history visibility clears the selection');
    await selectDocument('Certificado');
    await waitForRows(1);
    await registrationCell('207:1910').waitFor();
    assert.equal(await semesters.count(), 1);
    assert.equal(await previousTitles.count(), 0);
    await selectDocument('Titulo');
    await waitForRows(3);
    assert.equal(await previousTitles.isChecked(), false);

    await page.goto('http://127.0.0.1:3001/?filtro=1');
    await waitForRows(2);
    await selectDocument('Titulo');
    await waitForRows(1);
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.name === 'listCertificadosTitulosOptions').at(-1).input.tipoDocumento), 'titulo');
    await selectDocument('Certificado');
    await waitForRows(2);
    await page.evaluate(() => { window.deferLists = true; window.pendingLists = []; });
    await selectDocument('Titulo');
    await page.waitForFunction(() => window.pendingLists.length === 1);
    await selectDocument('Certificado');
    await page.waitForFunction(() => window.pendingLists.length === 2);
    await page.evaluate(() => window.pendingLists[1].resolve());
    await waitForRows(2);
    await page.evaluate(() => { window.deferLists = false; window.pendingLists[0].resolve(); });
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.MuiDataGrid-row[data-id]').count(), 2, 'A late title response cannot overwrite the certificate list');
    await page.evaluate(() => { window.failTitleList = true; });
    await selectDocument('Titulo');
    await page.getByText('No se pudieron cargar los certificados y titulos.', { exact: true }).waitFor();
    await waitForRows(0);
    await selectDocument('Certificado');
    await waitForRows(2);

    const filterStudent = async (field, column, value, hiddenRowId) => {
      const header = page.locator(`[role="columnheader"][data-field="${field}"]`);
      await header.hover();
      await header.getByRole('button', { name: `Menú de la columna ${column}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Filtro', exact: true }).click();
      await page.getByRole('textbox', { name: 'Valor', exact: true }).fill(value);
      await page.locator(`[data-id="${hiddenRowId}"]`).waitFor({ state: 'hidden' });
      await page.getByRole('heading', { name: 'Certificados y Titulos' }).click();
    };
    const studentCheckbox = (id) => page.locator(`[data-id="${id}"]`).getByRole('checkbox');
    for (const [option, tipoDocumento] of [['Titulo', 'titulo'], ['Certificado', 'certificado']]) {
      await page.goto('http://127.0.0.1:3001/?lote=1');
      await selectDocument(option);
      await filterStudent('estudianteNombre', 'Estudiante', 'Ana', '207:1911');
      await studentCheckbox('207:1910').check();
      await filterStudent('dni', 'DNI', '08765432', '207:1910');
      assert.equal(await page.locator('[data-id="207:1911"] [data-field="dni"]').innerText(), '08765432');
      if (tipoDocumento === 'titulo') assert.equal(await registrationCell('207:1911').innerText(), 'Sin código registrado');
      await studentCheckbox('207:1911').check();
      await page.getByText(/2 seleccionados/).waitFor();
      await page.getByRole('button', { name: 'Generar', exact: true }).click();
      const generated = await page.evaluate(() => window.calls.find(call => call.name === 'generateCertificadosTitulos'));
      assert.deepEqual(generated.input, { tipoDocumento, items: [
        { grupoModuloId: 207, moduloEstudianteId: 1910 },
        { grupoModuloId: 207, moduloEstudianteId: 1911 },
      ] });
    }
    await page.goto('http://127.0.0.1:3001/?plan=1');
    await selectDocument('Titulo');
    await waitForRows(4);
    await page.getByRole('columnheader', { name: 'Programa - Semestre' }).waitFor();
    assert.equal(await page.getByRole('columnheader', { name: 'Grupo-modulo' }).count(), 0);
    assert.equal(await page.getByRole('combobox', { name: /Grupo-modulo/ }).count(), 0);
    const programs = page.getByRole('combobox', { name: /^Programa/ });
    await programs.click();
    const firstPlan = page.getByRole('option', { name: 'Peluquería - Plan 2025-1', exact: true });
    await firstPlan.waitFor();
    assert.equal(await firstPlan.count(), 1);
    await firstPlan.click();
    await page.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await waitForRows(2);
    await programs.click();
    await page.getByRole('option', { name: 'Peluquería - Plan 2026-1', exact: true }).click();
    await page.getByRole('button', { name: 'Aceptar', exact: true }).click();
    await waitForRows(3);
    assert.equal(await page.locator('[data-id="titulo:102:27"]').count(), 0);
    const planRow = page.locator('[data-id="titulo:100:25"]');
    await planRow.getByText('Peluquería - 2026-2').waitFor();
    assert.equal(await registrationCell('titulo:100:25').innerText(), '0027-AT-01234567-2026');
    await studentCheckbox('titulo:100:25').check();
    await page.getByRole('button', { name: 'Descargar', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Descargar Word unido Títulos', exact: true }).click();
    const download = await page.evaluate(() => window.calls.find(call => call.name === 'descargarCertificadosTitulosSeleccionados'));
    assert.deepEqual(download.input.items, [{ grupoModuloId: 207, moduloEstudianteId: 1910 }]);
    await page.evaluate(() => window.completeBatch());
    assert.deepEqual(errors, []);
    console.log('Navegador: registro institucional, pendientes de todos los semestres, anteriores generados en azul, programa-semestre, filtros, selección acumulada y descargas: correctos.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
