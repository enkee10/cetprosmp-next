const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
process.loadEnvFile(path.resolve(__dirname, '../functions/.env'));
process.env.DATA_CONNECT_EMULATOR_HOST = '127.0.0.1:9399';
process.env.STORAGE_EMULATOR_HOST = 'http://127.0.0.1:9199';
process.env.GCLOUD_PROJECT = 'cetprosmp-2026';
process.env.FUNCTIONS_EMULATOR = 'true';
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: 'cetprosmp-2026', storageBucket: 'cetprosmp-2026.firebasestorage.app' });
const req = require('node:module').createRequire(path.resolve(__dirname, '../functions/package.json'));
const { dataConnect } = require('../functions/lib/modules/core/dataConnectCore.js');
const { generateCertificadosTitulos, deleteTitulo } = require('../functions/lib/modules/reportes/handlers.js');
const { readTitleDocuments } = require('../functions/lib/modules/reportes/titleDocuments.js');
const { approvedTitleCandidates } = require('../functions/lib/modules/reportes/titleEligibility.js');
const { getTitleIssueDate, saveTitleIssueDate } = require('../functions/lib/modules/settings/handlers.js');
const { getStorage } = req('firebase-admin/storage');
const { PDFDocument } = req('pdf-lib');
const JSZip = req('jszip');
const id = 2_001_000_000 + Math.floor(Math.random() * 1000000);
const context = { auth: { uid: 'synthetic-title-local-test', token: { level: 600, roleId: 600 } } };
const input = { tipoDocumento: 'titulo', items: [{ grupoModuloId: id, moduloEstudianteId: id }] };
const eligibilityOnly = process.argv.includes('--eligibility-only');
const query = async source => (await dataConnect.executeGraphql(source, {
  variables: Object.fromEntries(Object.entries({ id, next: id + 1 }).filter(([name]) => new RegExp(`\\$${name}\\b`).test(source))),
})).data;
async function main() {
  await assert.rejects(generateCertificadosTitulos.run(input, {}), error => error.code === 'unauthenticated');
  await assert.rejects(deleteTitulo.run({ grupoModuloId: id, moduloEstudianteId: id, documentoId: 1 }, {}), error => error.code === 'unauthenticated');
  await assert.rejects(saveTitleIssueDate.run({ fecha: '2027-02-29' }, context), error => error.code === 'invalid-argument');
  let seeded = false;
  const bucket = getStorage().bucket();
  const { fecha: previousIssueDate } = await getTitleIssueDate.run(undefined, context);
  try {
    await query(`mutation SeedTitleGenerationFixture($id:Int!,$next:Int!) @transaction {
      tipoCarrera_insert(data:{id:$id,nombre:"Programa de Estudios"})
      carrera_insert(data:{id:$id,nombre:"PROGRAMA FICTICIO DE PRUEBA",tipoCarreraId:$id})
      semestre_insert(data:{id:$id,titulo:"2026-2",inicio:"2026-08-01T05:00:00Z",fin:"2026-12-31T05:00:00Z"})
      plan_insert(data:{id:$id,carreraId:$id})
      modulo_insert(data:{id:$id,titulo:"MÓDULO PRIMERO FICTICIO",horas:500,planId:$id,orden:1})
      secondModule:modulo_insert(data:{id:$next,titulo:"MÓDULO SEGUNDO FICTICIO",horas:600,planId:$id,orden:2})
      planModulo_insert(data:{id:$id,planId:$id,moduloId:$id,orden:1})
      secondLink:planModulo_insert(data:{id:$next,planId:$id,moduloId:$next,orden:2})
      competencia_insert(data:{id:$id,moduloId:$id,nombre:"Competencia de prueba",tipo:TECNICA})
      unidadDidactica_insert(data:{id:$id,nombre:"Unidad ficticia",duracion:500,creditos:25})
      competenciaUnidadDidactica_insert(data:{id:$id,competenciaId:$id,unidadDidacticaId:$id})
      capacidadTerminal_insert(data:{id:$id,unidadDidacticaId:$id,descripcion:"Capacidad ficticia"})
      indicadorCapacidad_insert(data:{id:$id,capacidadTerminalId:$id,descripcion:"Indicador ficticio"})
      secondCompetence:competencia_insert(data:{id:$next,moduloId:$next,nombre:"Segunda competencia de prueba",tipo:TECNICA})
      secondUnit:unidadDidactica_insert(data:{id:$next,nombre:"Segunda unidad ficticia",duracion:600,creditos:30})
      secondUnitLink:competenciaUnidadDidactica_insert(data:{id:$next,competenciaId:$next,unidadDidacticaId:$next})
      secondCapacity:capacidadTerminal_insert(data:{id:$next,unidadDidacticaId:$next,descripcion:"Segunda capacidad ficticia"})
      secondIndicator:indicadorCapacidad_insert(data:{id:$next,capacidadTerminalId:$next,descripcion:"Segundo indicador ficticio"})
      user_insert(data:{id:$id,documentId:"synthetic-title-local-test",dni:"01234567",nombre:"ANA",apellidoPaterno:"PRUEBA",apellidoMaterno:"LOCAL",username:"ANA PRUEBA LOCAL"})
      grupo_insert(data:{id:$id,nombreDisplay:"Grupo ficticio",semestreId:$id})
      matricula_insert(data:{id:$id,grupoId:$id,semestreId:$id,userId:$id})
      grupoModulo_insert(data:{id:$id,grupoId:$id,moduloId:$id,instancia:1})
      moduloEstudiante_insert(data:{id:$id,matriculaId:$id,moduloId:$id,grupoId:$id,grupoModuloId:$id,promedio:18})
      indicadorCapacidadEstudiante_insert(data:{id:$id,matriculaId:$id,indicadorCapacidadId:$id,promedio:18})
      efsrtPppEstudiante_insert(data:{id:$id,grupoModuloId:$id,moduloEstudianteId:$id,promedioFinal:18})
      secondGroupModule:grupoModulo_insert(data:{id:$next,grupoId:$id,moduloId:$next,instancia:1})
      secondStudentModule:moduloEstudiante_insert(data:{id:$next,matriculaId:$id,moduloId:$next,grupoId:$id,grupoModuloId:$next,promedio:18})
      secondGrade:indicadorCapacidadEstudiante_insert(data:{id:$next,matriculaId:$id,indicadorCapacidadId:$next,promedio:18})
    }`);
    seeded = true;
    const candidates = [{ grupoModuloId: id, moduloId: id, matriculaId: id, planId: id, userId: id }];
    assert.equal((await approvedTitleCandidates(candidates)).size, 0, 'The second module still lacks EFSRT.');
    if (!eligibilityOnly) await assert.rejects(generateCertificadosTitulos.run(input, context), error => error.code === 'failed-precondition' && /todos los módulos/.test(error.message), 'A title is blocked while another module lacks EFSRT.');
    await query(`mutation CompleteTitleGenerationFixture($next:Int!) {
      efsrtPppEstudiante_insert(data:{id:$next,grupoModuloId:$next,moduloEstudianteId:$next,promedioFinal:18})
    }`);
    assert.deepEqual([...(await approvedTitleCandidates(candidates))], [`${id}:${id}`]);
    if (eligibilityOnly) {
      await query(`mutation FailTitleUnit($next:Int!) {indicadorCapacidadEstudiante_update(id:$next,data:{promedio:12})}`);
      assert.equal((await approvedTitleCandidates(candidates)).size, 0, 'A failed unit in the other module blocks the title.');
      await query(`mutation MissingTitleUnit($next:Int!) {indicadorCapacidadEstudiante_update(id:$next,data:{promedio:null})}`);
      assert.equal((await approvedTitleCandidates(candidates)).size, 0, 'An incomplete unit in the other module blocks the title.');
      console.log('Emulador local: consultas reales de programa completo, EFSRT faltante, unidades aprobadas, desaprobadas e incompletas: correctos.');
      return;
    }
    await saveTitleIssueDate.run({ fecha: '2028-02-29' }, context);
    assert.deepEqual(await getTitleIssueDate.run(undefined, context), { fecha: '2028-02-29' });
    const generated = await generateCertificadosTitulos.run(input, context);
    assert.equal(generated.total, 1);
    assert.equal(generated.documentos.length, 2);
    const documents = await readTitleDocuments(id, id);
    assert.equal(documents.length, 2);
    const output = path.resolve(__dirname, '../tmp/title-documents-preview');
    await fs.mkdir(output, { recursive: true });
    for (const row of documents) {
      const [word] = await bucket.file(row.excelPath).download();
      const [pdf] = await bucket.file(row.pdfPath).download();
      const parsed = await PDFDocument.load(pdf);
      assert(parsed.getPageCount() > 0);
      const zip = await JSZip.loadAsync(word);
      const xml = await zip.file('word/document.xml').async('string');
      assert(xml.includes('PRUEBA'));
      if (row.tipoDocumento === 'titulo') {
        assert(xml.includes('29 días del mes de febrero del 2028'));
        assert.match(row.codigoInstitucional, /^\d{4,10}-AT-01234567-\d{4}$/);
        const { DOMParser } = req('@xmldom/xmldom');
        const wordDocument = new DOMParser().parseFromString(xml, 'application/xml');
        const text = Array.from(wordDocument.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 't'), node => node.textContent).join('');
        assert(text.includes(row.codigoInstitucional));
      }
      else {
        assert(xml.includes('MÓDULO PRIMERO FICTICIO') && xml.includes('MÓDULO SEGUNDO FICTICIO'));
        assert(xml.includes('600'), 'Las horas del segundo módulo corresponden al segundo módulo.');
      }
      await fs.writeFile(path.join(output, `backend-${row.tipoDocumento}.pdf`), pdf);
      console.log(JSON.stringify({ document: row.tipoDocumento, pdfBytes: pdf.length, pages: parsed.getPageCount() }));
    }
    const title = documents.find(row => row.tipoDocumento === 'titulo');
    const result = await deleteTitulo.run({ grupoModuloId: id, moduloEstudianteId: id, documentoId: title.id, generadoEn: title.generadoEn }, context);
    assert.equal(result.filesRemoved, true);
    assert.equal((await readTitleDocuments(id, id)).length, 0);
    for (const row of documents) {
      assert.equal((await bucket.file(row.pdfPath).exists())[0], false);
      assert.equal((await bucket.file(row.excelPath).exists())[0], false);
    }
    console.log('Backend local completo: permisos, plantillas de Storage, campos, fecha, dos Word y dos PDF, persistencia y eliminación conjunta correctos.');
  } finally {
    await saveTitleIssueDate.run({ fecha: previousIssueDate }, context);
    if (seeded) {
      const current = await readTitleDocuments(id, id);
      if (current.length) await deleteTitulo.run({ grupoModuloId: id, moduloEstudianteId: id, documentoId: current[0].id, generadoEn: current[0].generadoEn }, context);
      await query(`mutation RemoveTitleGenerationFixture($id:Int!,$next:Int!) @transaction {
        efsrtPppEstudiante_delete(id:$id) indicadorCapacidadEstudiante_delete(id:$id)
        secondPractice:efsrtPppEstudiante_delete(id:$next) secondGrade:indicadorCapacidadEstudiante_delete(id:$next)
        secondStudentModule:moduloEstudiante_delete(id:$next) secondGroupModule:grupoModulo_delete(id:$next)
        moduloEstudiante_delete(id:$id) grupoModulo_delete(id:$id) matricula_delete(id:$id) grupo_delete(id:$id) user_delete(id:$id)
        secondIndicator:indicadorCapacidad_delete(id:$next) secondCapacity:capacidadTerminal_delete(id:$next)
        secondUnitLink:competenciaUnidadDidactica_delete(id:$next) secondUnit:unidadDidactica_delete(id:$next) secondCompetence:competencia_delete(id:$next)
        indicadorCapacidad_delete(id:$id) capacidadTerminal_delete(id:$id) competenciaUnidadDidactica_delete(id:$id) unidadDidactica_delete(id:$id) competencia_delete(id:$id)
        planModulo_delete(id:$id) secondLink:planModulo_delete(id:$next) modulo_delete(id:$id) secondModule:modulo_delete(id:$next)
        planSemestre_deleteMany(where:{planId:{eq:$id}})
        plan_delete(id:$id) carrera_delete(id:$id) tipoCarrera_delete(id:$id) semestre_delete(id:$id)
      }`);
    }
  }
}
main().catch(error => { console.error({ name: error.name, code: error.code, message: error.message }); process.exitCode = 1; });
