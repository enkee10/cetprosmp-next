const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module');
process.env.GOOGLE_CLOUD_PROJECT = 'cetprosmp-2026';
const filename = path.resolve(process.argv[2] || 'functions', 'lib/modules/reportes/handlers.js');
const loaded = new Module(filename, module);
loaded.filename = filename; loaded.paths = Module._nodeModulePaths(path.dirname(filename));
const saves = [], records = [], certificates = [];
const storedFiles = new Map();
const originalRequire = loaded.require.bind(loaded);
loaded.require = name => {
  if (name === 'firebase-admin/storage') return {getStorage: () => ({bucket: () => ({name:'test-bucket',file: objectPath => ({
    save: async (buffer,options) => saves.push({objectPath,buffer,options}),
    download: async () => { assert(storedFiles.has(objectPath)); return [storedFiles.get(objectPath)]; },
  })})})};
  if (name === '../core/dataConnectCore.js') return {dataConnect:{executeGraphqlRead:async (query, {variables})=>{
    assert.match(query, /ListCertificadoTituloDocumentosManual/);
    return {data:{certificadoTituloDocumentos:certificates.filter(row=>row.tipoDocumento===variables.tipoDocumento)}};
  }}};
  if (name === '../core/permissions.js') return {requirePermission:async()=>{}};
  if (name === '../datos-generales/service.js') return {getDatosGeneralesGlobales:async()=>({})};
  return originalRequire(name);
};
loaded._compile(fs.readFileSync(filename,'utf8') + `
exports.testHelpers = {registroAcademicoFileName, uploadBuffer, generateReporteDocumentoInternal,
 setup(fixture, documents) {
   buildReporteData = async()=>fixture;
   ensureTemplateInStorage = async()=>({buffer:Buffer.from('template')});
   fillReporte = ()=>{};
   applyExcelUpdates = async (...args) => {
     exports.testTemplateValues = args[10];
     return Buffer.from('excel');
   };
   convertOfficeToPdf = async()=>Buffer.from('pdf');
   upsertRegistroAcademicoDocumento = async data=>data;
   listRegistrosAcademicosDocumentos = async()=>documents;
   docenteNameByGrupoModuloId = async()=>new Map();
 }};`, filename);
const {registroAcademicoFileName,uploadBuffer,generateReporteDocumentoInternal,setup} = loaded.exports.testHelpers;
const nombre = 'técnicas_de_tizado_tendido_y_corte_de_prendas_de_vestir_[Noche extendida] Lun-Vie_(Liliana Millán)';
const fixture = {
  semestre: { titulo: '2026-1' },
  grupoModulo: {
    id: 12, nombre, grupo: { semestre: { titulo: '2026-2' } }, transitabilidad: true, numeroTransitabilidad: 2,
    modulo: { titulo: 'Corte (Trans. 2)', plan: { carrera: { nombre: '(Trans.) Confección (PFC)' } } },
  },
  estudiantes: [], unidades: [], opcionOcupacional: false,
};
const plain = nombre.replaceAll('_',' ').replace('[Noche extendida]', '[Noche]');
function downloadedName(save) {
  const disposition=save.options.metadata.contentDisposition;
  assert(!/[\r\n]/.test(disposition));
  return decodeURIComponent(disposition.split("filename*=UTF-8''")[1]);
}
(async()=>{
  assert.equal(registroAcademicoFileName('acta',fixture),`Acta-26-1 ${plain}`);
  assert.equal(registroAcademicoFileName('nomina',{...fixture,semestre:null}),`Nomina-26-2 ${plain}`);
  assert.equal(registroAcademicoFileName('acta',{grupoModulo:{id:3,modulo:{titulo:'Sin grupo'}}}),'Acta-Sin grupo');
  assert.equal(registroAcademicoFileName('nomina',{semestre:{titulo:'2026-2'},grupoModulo:{id:3,nombre:'  Corte_/ "Barba"\r\n. '}}),'Nomina-26-2 Corte Barba');
  setup(fixture,records);
  for (const tipoDocumento of ['acta','nomina']) {
    const result = await generateReporteDocumentoInternal({tipoDocumento,grupoModuloId:12});
    const valores = loaded.exports.testTemplateValues;
    assert.equal(valores['[Nombre Carrera]'], 'Confección (PFC)');
    assert.equal(valores['[Nombre Modulo]'], 'Corte');
    assert.equal(valores['[programa de estudios]'], tipoDocumento === 'nomina' ? 'CONFECCIÓN (PFC)' : 'Confección (PFC)');
    assert.equal(valores['[modulo]'], tipoDocumento === 'nomina' ? 'CORTE' : 'Corte');
    const prefix=tipoDocumento==='acta'?'Acta':'Nomina';
    for (const extension of ['pdf','xlsx']) {
      const save=saves.findLast(row=>row.objectPath.endsWith(`${tipoDocumento}-12.${extension}`));
      assert.equal(downloadedName(save),`${prefix}-26-1 ${plain}.${extension}`);
      assert(save.options.metadata.metadata.firebaseStorageDownloadTokens);
      assert(save.buffer.equals(Buffer.from(extension==='pdf'?'pdf':'excel')));
    }
    records.push({...result.documento,id:records.length+1,pdfPath:result.pdf.path,pdfUrl:result.pdf.url,excelPath:result.excel.path,excelUrl:result.excel.url});
    for (const formato of ['pdf','excel']) {
      const saveCount=saves.length;
      const download=await loaded.exports.descargarRegistrosAcademicosSeleccionados.run({tipoDocumento,grupoModuloIds:[12],formato},{});
      assert.equal(download.file.url,result[formato].url);
      assert.equal(saves.length,saveCount,'Single download reuses the named document');
    }
  }
  await uploadBuffer('certificado.pdf',Buffer.from('other'),'application/pdf');
  assert.equal(saves.at(-1).options.metadata.contentDisposition,undefined,'Other reports retain their download behavior');
  const template = fs.readFileSync(path.resolve('functions/assets/reportes/certificados-plan-estudio.docx'));
  const items = [1,2].map(moduloEstudianteId => ({grupoModuloId: 12, moduloEstudianteId}));
  for (const item of items) {
    const excelPath = `certificado-${item.moduloEstudianteId}.docx`;
    certificates.push({...item, tipoDocumento:'certificado', excelPath});
    storedFiles.set(excelPath, template);
  }
  const batch = await loaded.exports.descargarCertificadosTitulosSeleccionados.run({tipoDocumento:'certificado',formato:'word',items},{});
  const savedWord = saves.at(-1);
  assert.equal(batch.file.path, savedWord.objectPath);
  assert.match(batch.file.path, /\/lotes\/certificado-.*\.docx$/);
  assert.match(savedWord.options.metadata.contentDisposition, /^attachment; filename="certificado-.*\.docx"/);
  assert.equal(savedWord.options.contentType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

  const {PDFDocument}=loaded.require('pdf-lib');
  const JSZip=loaded.require('jszip');
  for(const tipoDocumento of ['titulo','resolucion-expedito']){
    const sizes=tipoDocumento==='titulo'?[501,502]:[601,602];
    for(const [index,item] of items.entries()){
      const pdfPath=`${tipoDocumento}-${item.moduloEstudianteId}.pdf`;
      const excelPath=`${tipoDocumento}-${item.moduloEstudianteId}.docx`;
      const pdf=await PDFDocument.create();
      pdf.addPage([sizes[index],700]);
      const zip=await JSZip.loadAsync(template);
      const original=await zip.file('word/document.xml').async('string');
      zip.file('word/document.xml',original.replace(/<w:body>/,`<w:body><w:p><w:r><w:t>Lote ${tipoDocumento} ${item.moduloEstudianteId}</w:t></w:r></w:p>`));
      storedFiles.set(pdfPath,Buffer.from(await pdf.save()));
      storedFiles.set(excelPath,await zip.generateAsync({type:'nodebuffer'}));
      certificates.push({...item,tipoDocumento,pdfPath,excelPath});
    }
    const reverse=items.slice().reverse();
    const pdf=await loaded.exports.descargarCertificadosTitulosSeleccionados.run({tipoDocumento,formato:'pdf',items:reverse},{});
    assert.equal(pdf.file.path,saves.at(-1).objectPath);
    assert.match(saves.at(-1).options.metadata.contentDisposition,/^inline;/);
    assert.deepEqual((await PDFDocument.load(saves.at(-1).buffer)).getPages().map(page=>page.getWidth()),sizes.slice().reverse());
    const word=await loaded.exports.descargarCertificadosTitulosSeleccionados.run({tipoDocumento,formato:'word',items:reverse},{});
    assert.equal(word.file.path,saves.at(-1).objectPath);
    assert.match(saves.at(-1).options.metadata.contentDisposition,/^attachment;/);
    const combined=await JSZip.loadAsync(saves.at(-1).buffer);
    const xml=await combined.file('word/document.xml').async('string');
    assert(xml.includes(`Lote ${tipoDocumento} 2`)&&xml.includes(`Lote ${tipoDocumento} 1`));
    assert(xml.indexOf(`Lote ${tipoDocumento} 2`)<xml.indexOf(`Lote ${tipoDocumento} 1`));
  }
  console.log('Correcto: nombres de Acta/Nomina, semestre, PDF/Excel, tildes, descarga individual, fallback y otros reportes. Sin acceso a datos ni almacenamiento reales.');
})().catch(error=>{console.error(error);process.exitCode=1;});
