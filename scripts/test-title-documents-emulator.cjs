const assert = require('node:assert/strict');
process.env.DATA_CONNECT_EMULATOR_HOST = '127.0.0.1:9399';
process.env.GCLOUD_PROJECT = 'cetprosmp-2026';
const { dataConnect } = require('../functions/lib/modules/core/dataConnectCore.js');
const { readTitleDocuments, saveTitleDocuments, deleteTitleDocumentRecords } = require('../functions/lib/modules/reportes/titleDocuments.js');
const id = 2_000_000_000 + Math.floor(Math.random() * 1000000);
const query = async (source, variables = { id }) => (await dataConnect.executeGraphql(source, { variables })).data;
async function main() {
  let seeded = false;
  try {
    await query(`mutation SeedTitleFixture($id:Int!) @transaction {
      grupo_insert(data:{id:$id,nombreDisplay:"Prueba temporal de títulos"})
      modulo_insert(data:{id:$id,titulo:"Módulo ficticio de prueba"})
      matricula_insert(data:{id:$id,grupoId:$id})
      grupoModulo_insert(data:{id:$id,grupoId:$id,moduloId:$id,instancia:1})
      moduloEstudiante_insert(data:{id:$id,matriculaId:$id,moduloId:$id,grupoId:$id,grupoModuloId:$id})
      certificadoTituloDocumento_insert(data:{tipoDocumento:"certificado",grupoModuloId:$id,moduloEstudianteId:$id})
    }`);
    seeded = true;
    const prepared = ['titulo', 'resolucion-expedito'].map(tipoDocumento => ({ tipoDocumento, grupoModuloId: id, moduloEstudianteId: id,
      pdfPath: `fixture/${tipoDocumento}.pdf`, pdfUrl: 'https://example.invalid/fixture.pdf', excelPath: `fixture/${tipoDocumento}.docx`, excelUrl: 'https://example.invalid/fixture.docx', generadoEn: new Date().toISOString() }));
    assert.equal((await readTitleDocuments(id, id)).length, 0);
    await saveTitleDocuments(prepared, []);
    const first = await readTitleDocuments(id, id);
    assert.equal(first.length, 2);
    await saveTitleDocuments(prepared.map(row => ({ ...row, pdfPath: row.pdfPath.replace('fixture/', 'regenerated/'), excelPath: row.excelPath.replace('fixture/', 'regenerated/') })), first);
    const second = await readTitleDocuments(id, id);
    assert.deepEqual(second.map(row => row.id).sort(), first.map(row => row.id).sort());
    await assert.rejects(saveTitleDocuments(prepared, first), /cambiaron/);
    const newTitle = second.find(row => row.tipoDocumento === 'titulo');
    const oldResolution = first.find(row => row.tipoDocumento === 'resolucion-expedito');
    await assert.rejects(deleteTitleDocumentRecords([newTitle, oldResolution]), /cambiaron/);
    assert.deepEqual(await readTitleDocuments(id, id), second, 'Si la segunda eliminación falla, la primera se revierte.');
    await deleteTitleDocumentRecords(second);
    assert.equal((await readTitleDocuments(id, id)).length, 0);
    await saveTitleDocuments(prepared, []);
    await deleteTitleDocumentRecords(await readTitleDocuments(id, id));
    const remaining = await query(`query VerifyCertificatePreserved($id:Int!){certificadoTituloDocumentos(where:{grupoModuloId:{eq:$id},moduloEstudianteId:{eq:$id}},limit:10){tipoDocumento}}`);
    assert.deepEqual(remaining.certificadoTituloDocumentos.map(row => row.tipoDocumento), ['certificado']);
    console.log('Emulador: generación, regeneración, conflictos concurrentes, eliminación atómica, regeneración posterior y certificado preservado correctos.');
  } finally {
    if (seeded) await query(`mutation RemoveTitleFixture($id:Int!) @transaction {
      certificadoTituloDocumento_deleteMany(where:{grupoModuloId:{eq:$id},moduloEstudianteId:{eq:$id}})
      moduloEstudiante_delete(id:$id) grupoModulo_delete(id:$id) matricula_delete(id:$id) modulo_delete(id:$id) grupo_delete(id:$id)
    }`);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
