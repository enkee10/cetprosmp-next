const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const req = require('node:module').createRequire(path.resolve(__dirname, '../functions/package.json'));
const JSZip = req('jszip');
const { DOMParser } = req('@xmldom/xmldom');
const { fillWordTemplate } = require('../functions/lib/modules/reportes/wordTemplate.js');
const { buildTitleTokens } = require('../functions/lib/modules/reportes/titleTokens.js');
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const textOf = xml => Array.from(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(WORD, 't')).map(t => t.textContent).join('');
async function main() {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>[nombres y </w:t></w:r><w:hyperlink><w:r><w:t>apellidos]</w:t></w:r></w:hyperlink><w:r><w:t> [sin dato] [directora] [cero]</w:t></w:r></w:p><w:p><w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>[PROGRAMA DE ESTUDIOS]</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r></w:p></w:body></w:document>`);
  zip.file('word/header1.xml', `<w:hdr xmlns:w="${WORD}"><w:p><w:r><w:t>[año]</w:t></w:r></w:p></w:hdr>`);
  zip.file('word/media/image1.png', Buffer.from([0, 1, 2, 3]));
  const input = await zip.generateAsync({ type: 'nodebuffer' });
  const filled = await JSZip.loadAsync(await fillWordTemplate(input, { '[nombres y apellidos]': 'Ana & Luz <Prueba>', '[programa de estudios]': 'Panadería', '[directora]': null, '[cero]': 0, '[año]': 2026 }));
  const xml = await filled.file('word/document.xml').async('string');
  assert(textOf(xml).includes('Ana & Luz <Prueba> [sin dato] [directora] 0'));
  assert(textOf(xml).includes('Panadería'));
  assert(xml.includes('<w:b/>'));
  assert.equal(textOf(await filled.file('word/header1.xml').async('string')), '2026');
  assert.deepEqual(await filled.file('word/media/image1.png').async('nodebuffer'), Buffer.from([0, 1, 2, 3]));
  const tituloAnio = '“Año de Prueba & Verificación”';
  const programa = 'Diseño y Producción Textil';
  const { titulo, 'resolucion-expedito': tokens } = buildTitleTokens({ nombres: 'ÁNGELA MARÍA', apellidoPaterno: 'DE LA PEÑA', apellidoMaterno: 'PÉREZ-LÓPEZ', programa, directora: 'DIRECTORA DE PRUEBA', tituloAnio, dni: '01234567', numeroTitulo: 27,
    modulos: [{ titulo: 'MÓDULO PRIMERO', horas: 500 }, { titulo: 'MÓDULO SEGUNDO', horas: 600 }], generatedAt: new Date('2027-01-01T02:00:00Z') });
  assert.equal(tokens['[año]'], 2026, 'Año y fecha usan America/Lima, incluso cerca de medianoche UTC.');
  assert.equal(tokens['[nombre del año]'], 'Año de Prueba & Verificación');
  assert.equal(tokens['22 días del mes de diciembre del 2025'], '31 días del mes de diciembre del 2026');
  assert.equal(tokens['[nombres y apellidos]'], 'Ángela María De La Peña Pérez-López');
  assert.equal(tokens['[Apellidos y Nombres]'], 'DE LA PEÑA PÉREZ-LÓPEZ, ÁNGELA MARÍA');
  assert.equal(titulo['[programa de estudios]'], 'DISEÑO Y PRODUCCIÓN TEXTIL');
  assert.equal(titulo['[codigo registro institucional]'], '0027-AT-01234567-2026');
  assert.equal(titulo['[fecha larga de emisión de título]'], '31 días del mes de diciembre del 2026');
  assert.equal(tokens['[codigo registro institucional]'], undefined);
  assert.equal(tokens['[programa de estudios]'], programa);
  const fallback = buildTitleTokens({ nombreCompleto: 'aNa LUcÍA', modulos: [], generatedAt: new Date() });
  assert.equal(fallback['resolucion-expedito']['[nombres y apellidos]'], 'Ana Lucía');
  assert.equal(tokens['[horas_modulo1]'], 600, 'El marcador de horas que sigue al segundo módulo corresponde al segundo módulo.');
  const source = process.argv.find(arg => arg.startsWith('--templates='))?.slice('--templates='.length);
  if (source) {
    const output = path.resolve(__dirname, '../tmp/title-documents-preview');
    await fs.mkdir(output, { recursive: true });
    const previewInput = { nombres: 'ANA', apellidoPaterno: 'PRUEBA', apellidoMaterno: 'LOCAL', programa, directora: 'DIRECTORA DE PRUEBA', tituloAnio, dni: '01234567', numeroTitulo: 27,
      modulos: [{ titulo: 'MÓDULO PRIMERO', horas: 500 }, { titulo: 'MÓDULO SEGUNDO', horas: 600 }], generatedAt: new Date('2027-01-01T02:00:00Z') };
    const previewTokens = buildTitleTokens({
      ...previewInput, titleIssueDate: '2028-02-29', resolutionNumber: 24, expedienteNumber: 670, reportNumber: 9,
    });
    assert.equal(previewTokens['resolucion-expedito']['[informe]'], '09');
    assert.equal(previewTokens['resolucion-expedito']['[num_inf]'], '09');
    assert.equal(buildTitleTokens({ ...previewInput, reportNumber: 109 })['resolucion-expedito']['[informe]'], '109');
    for (const name of ['titulo-programa-estudio', 'resolucion-expedito']) {
      const template = await fs.readFile(path.join(source, `${name}.docx`));
      const tipoDocumento = name === 'titulo-programa-estudio' ? 'titulo' : 'resolucion-expedito';
      const result = await fillWordTemplate(template, previewTokens[tipoDocumento]);
      const originalZip = await JSZip.loadAsync(template);
      const resultZip = await JSZip.loadAsync(result);
      for (const file of Object.values(originalZip.files).filter(file => !file.dir && file.name !== 'word/document.xml')) {
        assert.deepEqual(await resultZip.file(file.name).async('nodebuffer'), await file.async('nodebuffer'), `${name}: se conservan estilos, imágenes y demás archivos.`);
      }
      const text = textOf(await resultZip.file('word/document.xml').async('string'));
      assert(!text.includes('[directora]'));
      if (tipoDocumento === 'titulo') {
        assert(text.includes('PRUEBA LOCAL, ANA'));
        assert(text.includes('DISEÑO Y PRODUCCIÓN TEXTIL'));
        assert(!text.includes('diciembre del 2025'));
        assert(text.includes('a los 29 días del mes de febrero del 2028'));
        assert(!text.includes('[fecha larga de emisión de título]'));
        assert(text.includes('0027-AT-01234567-2026'));
        assert(text.includes('Código Registro de la UGEL'));
        assert(!text.includes('[dni-estudiante]') && !text.includes('[año]'));
        const disabled = buildTitleTokens({ ...previewInput, numeroTitulo: null }).titulo;
        const disabledWord = await JSZip.loadAsync(await fillWordTemplate(template, disabled));
        assert(textOf(await disabledWord.file('word/document.xml').async('string')).includes('0000-AT-01234567-2026'));
      } else {
        assert(text.includes('Ana Prueba Local'));
        assert(!/\b(?:don|doña)\s+Ana Prueba Local/.test(text));
        assert(text.includes('29 de febrero del 2028'));
        assert(text.includes(programa));
        assert(text.includes(tituloAnio) && !text.includes('““') && !text.includes('””'));
        assert(!text.includes('[nombre del año]'));
        for (const key of ['[res]', '[expediente]', '[informe]', '[fecha res}', 'programa de estudios]']) assert(!text.includes(key));
        assert(text.includes('24-') && text.includes('670-2028') && text.includes('09-2028'));
      }
      await fs.writeFile(path.join(output, `${name}.docx`), result);
    }
    console.log(`Plantillas reales verificadas; ejemplos ficticios en ${output}`);
  }
  console.log('Word: campos divididos, cuadros de texto, encabezados, valores desconocidos, estilos, imágenes y fecha de Lima correctos.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
