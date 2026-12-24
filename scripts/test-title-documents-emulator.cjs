const assert = require('node:assert/strict');
process.env.DATA_CONNECT_EMULATOR_HOST ??= '127.0.0.1:9399';
process.env.GCLOUD_PROJECT ??= 'cetprosmp-2026';
assert.match(process.env.DATA_CONNECT_EMULATOR_HOST, /^127\.0\.0\.1:\d+$/);
const { dataConnect } = require('../functions/lib/modules/core/dataConnectCore.js');
const { editTitleRegistration, readTitleDocuments, saveTitleDocuments, deleteTitleDocumentRecords } = require('../functions/lib/modules/reportes/titleDocuments.js');
const { isTitleSequenceConflict, occupiedTitleNumbers, readTitleSequence, titleNumberSettings, titleSequenceAdvance, titleYear, updateTitleNumberSettings } = require('../functions/lib/modules/reportes/titleSequence.js');
const id = 2_000_000_000 + Math.floor(Math.random() * 1000000);
const query = async (source, variables = { id }) => (await dataConnect.executeGraphql(source, { variables })).data;
async function main() {
  let seeded = false;
  try {
    await query(`mutation SeedTitleFixture($id:Int!, $second:Int!, $third:Int!) @transaction {
      grupo_insert(data:{id:$id,nombreDisplay:"Prueba temporal de títulos"})
      modulo_insert(data:{id:$id,titulo:"Módulo ficticio de prueba"})
      matricula_insert(data:{id:$id,grupoId:$id})
      secondEnrollment: matricula_insert(data:{id:$second,grupoId:$id})
      thirdEnrollment: matricula_insert(data:{id:$third,grupoId:$id})
      grupoModulo_insert(data:{id:$id,grupoId:$id,moduloId:$id,instancia:1})
      moduloEstudiante_insert(data:{id:$id,matriculaId:$id,moduloId:$id,grupoId:$id,grupoModuloId:$id})
      secondStudent: moduloEstudiante_insert(data:{id:$second,matriculaId:$second,moduloId:$id,grupoId:$id,grupoModuloId:$id})
      thirdStudent: moduloEstudiante_insert(data:{id:$third,matriculaId:$third,moduloId:$id,grupoId:$id,grupoModuloId:$id})
      certificadoTituloDocumento_insert(data:{tipoDocumento:"certificado",grupoModuloId:$id,moduloEstudianteId:$id})
    }`, { id, second: id + 1, third: id + 2 });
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
    if (process.env.GCLOUD_PROJECT.startsWith('demo-')) {
      const planPair = student => prepared.map(row => ({ ...row, moduloEstudianteId: student,
        ...(row.tipoDocumento === 'titulo' ? { claveTituloPlan: `${id}:${id}` } : {}) }));
      await saveTitleDocuments(planPair(id), []);
      await assert.rejects(saveTitleDocuments(planPair(id + 1), []), isTitleSequenceConflict);
      assert.equal((await readTitleDocuments(id, id + 1)).length, 0, 'Otro módulo no puede registrar otro título del mismo estudiante y plan.');
      await deleteTitleDocumentRecords(await readTitleDocuments(id, id));
      assert.deepEqual(titleNumberSettings(await readTitleSequence()), { enabled: false, nextNumber: 1 });
      assert.equal(titleSequenceAdvance(await readTitleSequence(), null), null);
      await updateTitleNumberSettings(true, 27);
      const numbered = (student, number, year = titleYear()) => prepared.map(row => ({ ...row, moduloEstudianteId: student,
        ...(row.tipoDocumento === 'titulo' ? { numeroTitulo: number, anioRegistroTitulo: year,
          codigoInstitucional: `${String(number ?? 0).padStart(4, '0')}-AT-01234567-${year}` } : {}) }));
      const issueNumber = async (student, expectedNumber) => {
        const counter = await readTitleSequence();
        assert.deepEqual(titleNumberSettings(counter), { enabled: true, nextNumber: expectedNumber });
        await saveTitleDocuments(numbered(student, expectedNumber), [], titleSequenceAdvance(counter, null));
        return readTitleDocuments(id, student);
      };
      const title27 = await issueNumber(id, 27);
      assert.deepEqual(titleNumberSettings(await readTitleSequence()), { enabled: true, nextNumber: 28 });
      assert.equal(titleSequenceAdvance(await readTitleSequence(), 27), null);
      const title28 = await issueNumber(id + 1, 28);
      const staleResolution = title27.map(row => row.tipoDocumento === 'resolucion-expedito' ? { ...row, pdfPath: 'anterior.pdf' } : row);
      await assert.rejects(deleteTitleDocumentRecords(staleResolution), /cambiaron/);
      assert.equal(titleNumberSettings(await readTitleSequence()).nextNumber, 29, 'Un borrado fallido no libera el número.');
      await deleteTitleDocumentRecords(title27);
      await assert.rejects(deleteTitleDocumentRecords(title27), /cambiaron/);
      await assert.rejects(updateTitleNumberSettings(undefined, 28), /no está disponible/);
      const staleAdvance = titleSequenceAdvance(await readTitleSequence(), null);
      const reused27 = await issueNumber(id, 27);
      assert.equal(reused27.find(row => row.tipoDocumento === 'titulo').numeroTitulo, 27);
      assert.deepEqual(await readTitleDocuments(id, id + 1), title28, 'El título 28 sigue vigente.');
      await assert.rejects(saveTitleDocuments(numbered(id + 2, 27), [], staleAdvance), isTitleSequenceConflict);
      assert.equal((await readTitleDocuments(id, id + 2)).length, 0, 'Una asignación simultánea revierte los dos documentos.');
      assert.deepEqual(titleNumberSettings(await readTitleSequence()), { enabled: true, nextNumber: 29 });
      await updateTitleNumberSettings(false);
      await Promise.all([deleteTitleDocumentRecords(reused27), deleteTitleDocumentRecords(title28)]);
      assert.deepEqual(titleNumberSettings(await readTitleSequence()), { enabled: false, nextNumber: 27 });
      assert.equal(titleSequenceAdvance(await readTitleSequence(), null), null);
      await saveTitleDocuments(prepared, []);
      await deleteTitleDocumentRecords(await readTitleDocuments(id, id));
      assert.deepEqual(await updateTitleNumberSettings(true), { enabled: true, nextNumber: 27 });
      await assert.rejects(updateTitleNumberSettings(undefined, 26), /27 o mayor/);
      await updateTitleNumberSettings(undefined, 30);
      await issueNumber(id + 2, 30);
      await issueNumber(id, 27);
      await issueNumber(id + 1, 28);
      assert.deepEqual(titleNumberSettings(await readTitleSequence()), { enabled: true, nextNumber: 31 });
      await deleteTitleDocumentRecords(await readTitleDocuments(id, id));
      const year = titleYear();
      const buildEdit = (rows, number, previousCode) => {
        const title = rows.find(row => row.tipoDocumento === 'titulo');
        return { grupoModuloId: id, moduloEstudianteId: title.moduloEstudianteId, documentoId: title.id,
          number, previousCode: previousCode ?? title.codigoInstitucional };
      };
      const firstYear = await readTitleDocuments(id, id + 1);
      const secondStudent = await readTitleDocuments(id, id + 2);
      await saveTitleDocuments(numbered(id, null, year - 1), []);
      const otherYear = await readTitleDocuments(id, id);
      await assert.rejects(editTitleRegistration(buildEdit(firstYear, 30)), error => error.code === 'already-exists');
      const assigned = await editTitleRegistration(buildEdit(firstYear, 27));
      assert.equal(assigned.registroTituloAsignado, `0027-AT-01234567-${year}`);
      assert.equal(assigned.codigoInstitucional, `0028-AT-01234567-${year}`);
      assert.equal(titleNumberSettings(await readTitleSequence()).nextNumber, 28);
      await assert.rejects(editTitleRegistration(buildEdit(secondStudent, 27)), error => error.code === 'already-exists');
      const assignedOtherYear = await editTitleRegistration(buildEdit(otherYear, 27));
      assert.equal(assignedOtherYear.registroTituloAsignado, `0027-AT-01234567-${year - 1}`);
      assert.deepEqual([...await occupiedTitleNumbers(year)].sort((a, b) => a - b), [27, 30]);
      assert.deepEqual([...await occupiedTitleNumbers(year - 1)], [27]);
      await assert.rejects(saveTitleDocuments(numbered(id + 1, 28), firstYear), /cambiaron/);
      await deleteTitleDocumentRecords(await readTitleDocuments(id, id));
      assert.equal(titleNumberSettings(await readTitleSequence(), year - 1).nextNumber, 27);
      assert.equal(titleNumberSettings(await readTitleSequence(), year).nextNumber, 28);
      console.log('Títulos: reutilización del menor número, eliminación concurrente, reversión, configuración y pausa verificadas.');
    }
    const remaining = await query(`query VerifyCertificatePreserved($id:Int!){certificadoTituloDocumentos(where:{grupoModuloId:{eq:$id},moduloEstudianteId:{eq:$id}},limit:10){tipoDocumento}}`);
    assert.deepEqual(remaining.certificadoTituloDocumentos.map(row => row.tipoDocumento), ['certificado']);
    console.log('Emulador: generación, regeneración, conflictos concurrentes, eliminación atómica, regeneración posterior y certificado preservado correctos.');
  } finally {
    if (seeded) await query(`mutation RemoveTitleFixture($id:Int!) @transaction {
      certificadoTituloDocumento_deleteMany(where:{grupoModuloId:{eq:$id}})
      moduloEstudiante_deleteMany(where:{grupoModuloId:{eq:$id}}) grupoModulo_delete(id:$id)
      matricula_deleteMany(where:{grupoId:{eq:$id}}) modulo_delete(id:$id) grupo_delete(id:$id)
    }`);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
