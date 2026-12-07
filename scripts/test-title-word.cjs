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
  const tokens = buildTitleTokens({ nombres: 'ANA', apellidoPaterno: 'PRUEBA', apellidoMaterno: 'LOCAL', programa: 'PROGRAMA DE PRUEBA', directora: 'DIRECTORA DE PRUEBA',
    modulos: [{ titulo: 'MÓDULO PRIMERO', horas: 500 }, { titulo: 'MÓDULO SEGUNDO', horas: 600 }], generatedAt: new Date('2027-01-01T02:00:00Z') });
  assert.equal(tokens['[año]'], 2026, 'Año y fecha usan America/Lima, incluso cerca de medianoche UTC.');
  assert.equal(tokens['22 días del mes de diciembre del 2025'], '31 días del mes de diciembre del 2026');
  assert.equal(tokens['[nombres y apellidos]'], 'ANA PRUEBA LOCAL');
  assert.equal(tokens['[Apellidos y Nombres]'], 'PRUEBA LOCAL, ANA');
  assert.equal(tokens['[horas_modulo1]'], 600, 'El marcador de horas que sigue al segundo módulo corresponde al segundo módulo.');
  const source = process.argv.find(arg => arg.startsWith('--templates='))?.slice('--templates='.length);
  if (source) {
    const output = path.resolve(__dirname, '../tmp/title-documents-preview');
    await fs.mkdir(output, { recursive: true });
    const previewTokens = buildTitleTokens({ nombres: 'ANA', apellidoPaterno: 'PRUEBA', apellidoMaterno: 'LOCAL', programa: 'PROGRAMA DE PRUEBA', directora: 'DIRECTORA DE PRUEBA',
      modulos: [{ titulo: 'MÓDULO PRIMERO', horas: 500 }, { titulo: 'MÓDULO SEGUNDO', horas: 600 }], generatedAt: new Date() });
    for (const name of ['titulo-programa-estudio', 'resolucion-expedito']) {
      const template = await fs.readFile(path.join(source, `${name}.docx`));
      const result = await fillWordTemplate(template, previewTokens);
      const originalZip = await JSZip.loadAsync(template);
      const resultZip = await JSZip.loadAsync(result);
      for (const file of Object.values(originalZip.files).filter(file => !file.dir && file.name !== 'word/document.xml')) {
        assert.deepEqual(await resultZip.file(file.name).async('nodebuffer'), await file.async('nodebuffer'), `${name}: se conservan estilos, imágenes y demás archivos.`);
      }
      const text = textOf(await resultZip.file('word/document.xml').async('string'));
      assert(text.includes(name.startsWith('titulo') ? 'PRUEBA LOCAL, ANA' : 'ANA PRUEBA LOCAL'));
      assert(text.includes('PROGRAMA DE PRUEBA'));
      assert(!text.includes('[directora]'));
      if (name.startsWith('titulo')) {
        assert(!text.includes('diciembre del 2025'));
        assert(text.includes('[codigo registro institucional]') && text.includes('[codigo registro ugel]'));
      } else {
        for (const key of ['[nombre del año]', '[res]', '[expediente]', '[informe]']) assert(text.includes(key));
        assert(text.includes('MÓDULO PRIMERO') && text.includes('MÓDULO SEGUNDO'));
      }
      await fs.writeFile(path.join(output, `${name}.docx`), result);
    }
    console.log(`Plantillas reales verificadas; ejemplos ficticios en ${output}`);
  }
  console.log('Word: campos divididos, cuadros de texto, encabezados, valores desconocidos, estilos, imágenes y fecha de Lima correctos.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
