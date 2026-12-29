const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.tmp');
const pxPerMm = 96 / 25.4;
const closeTo = (actual, expected, message) => assert(Math.abs(actual - expected) < 0.15, `${message}: ${actual} vs ${expected}`);

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const mocks = {
    '@/context/AuthContext': "export const useAuth=()=>({user:location.search.includes('sin-sesion')?null:{uid:'test'},loading:false});",
    '@/hooks/useIntranetPermissions': "export const useIntranetPermissions=()=>({can:()=>!location.search.includes('sin-permiso'),loading:false});",
    'next/link': 'export default function Link({children,...props}){return <a {...props}>{children}</a>;}',
  };
  const bundle = await build({ stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ThemeProvider}from'@mui/material/styles';import theme from'./src/theme/theme';import Etiquetas from'./src/components/intranet/inventarios/EtiquetasPreview';createRoot(document.getElementById('root')).render(<ThemeProvider theme={theme}><Etiquetas year={2026}/></ThemeProvider>);`,
    resolveDir: root, loader: 'tsx',
  }, bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' },
  plugins: [{ name: 'fixtures', setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
    builder.onResolve({ filter: /^@\// }, args => {
      const base = path.join(root, 'src', args.path.slice(2));
      for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix };
    });
  } }] });
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' + fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8')
    + '</style></head><body><div id="root"></div><script>' + bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script></body></html>';
  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.fulfill({ status: 200, contentType: 'text/html', body: html }));
    await page.goto('http://127.0.0.1:3001/intranet/etiquetas');
    const labels = page.locator('.inventario-etiqueta-mitad');
    const physicalLabels = page.locator('.inventario-etiqueta');
    await labels.last().waitFor(); await page.evaluate(() => document.fonts.ready);
    const codes = await labels.evaluateAll(nodes => nodes.map(node => node.dataset.codigo));
    assert.equal(codes.length, 500); assert.equal(new Set(codes).size, 500);
    assert.deepEqual(codes, Array.from({ length: 500 }, (_, i) => String(207000 + i)));
    const pages = page.locator('.inventario-etiquetas-page');
    const verticalGaps = () => pages.evaluateAll(sheets => sheets.flatMap(sheet => {
      const cells = Array.from(sheet.querySelectorAll('.inventario-etiqueta'));
      return cells.slice(2).map((cell, index) => {
        const previous = cells[index].getBoundingClientRect();
        return cell.getBoundingClientRect().top - previous.bottom;
      });
    }));
    assert.equal(await pages.count(), 18);
    assert.equal(await physicalLabels.count(), 250);
    assert.deepEqual(await pages.evaluateAll(nodes => nodes.map(node => node.querySelectorAll('.inventario-etiqueta').length)), [...Array(17).fill(14), 12]);
    assert.deepEqual(await pages.evaluateAll(nodes => nodes.map(node => node.querySelectorAll('.inventario-etiqueta-mitad').length)), [...Array(17).fill(28), 24]);
    const pairs = await physicalLabels.evaluateAll(nodes => nodes.map(node => Array.from(node.querySelectorAll('[data-codigo]'), child => child.dataset.codigo)));
    assert.deepEqual(pairs, Array.from({ length: 250 }, (_, i) => [String(207000 + i * 2), String(207001 + i * 2)]));
    const firstPage = await pages.first().boundingBox(), first = await physicalLabels.nth(0).boundingBox();
    const second = await physicalLabels.nth(1).boundingBox(), third = await physicalLabels.nth(2).boundingBox();
    const lastInPage = await physicalLabels.nth(13).boundingBox();
    const firstHalf = await labels.nth(0).boundingBox(), secondHalf = await labels.nth(1).boundingBox();
    closeTo(firstHalf.width, secondHalf.width, 'The label halves have equal width');
    closeTo(secondHalf.x - firstHalf.x - firstHalf.width, 0, 'There is no gap between halves');
    closeTo(firstHalf.width + secondHalf.width + 2, first.width, 'Both halves stay inside the label border');
    closeTo(firstPage.width, 210 * pxPerMm, 'A4 width'); closeTo(firstPage.height, 297 * pxPerMm, 'A4 height');
    closeTo(first.width, 99 * pxPerMm, 'Label width'); closeTo(first.height, 38.1 * pxPerMm, 'Label height');
    closeTo(first.x - firstPage.x, 5 * pxPerMm, 'Left margin');
    closeTo(first.y - firstPage.y, 15.15 * pxPerMm, 'Top margin');
    closeTo(second.x - first.x - first.width, 2 * pxPerMm, 'Horizontal gutter');
    closeTo(third.y - first.y - first.height, 0, 'No vertical gutter');
    const screenGaps = await verticalGaps();
    assert(screenGaps.every(gap => Math.abs(gap) < 0.001), 'Every adjacent row touches in the preview');
    const bottomMargin = firstPage.y + firstPage.height - lastInPage.y - lastInPage.height;
    closeTo(bottomMargin, 15.15 * pxPerMm, 'Bottom margin');
    closeTo(bottomMargin, first.y - firstPage.y, 'Top and bottom margins are equal');
    const style = await physicalLabels.first().evaluate(node => { const s = getComputedStyle(node); return { radius: s.borderRadius, boxSizing: s.boxSizing, border: s.borderTopColor }; });
    assert.equal(style.radius, '7px'); assert.equal(style.boxSizing, 'border-box'); assert.equal(style.border, 'rgb(221, 221, 221)');
    assert.equal(await physicalLabels.first().evaluate(node => getComputedStyle(node, '::after').borderLeftColor), 'rgb(221, 221, 221)');
    assert.equal(await physicalLabels.first().evaluate(node => getComputedStyle(node, '::after').borderLeftWidth), '1px');
    assert.equal(await labels.first().locator('.inventario-etiqueta-institucion').textContent(), 'CETPRO SMP');
    assert.equal(await labels.first().locator('.inventario-etiqueta-anio').textContent(), 'INVENTARIO: 2026');
    await pages.first().screenshot({ path: path.join(output, 'inventario-etiquetas-hoja1.png'), animations: 'disabled' });
    await labels.first().locator('svg').screenshot({ path: path.join(output, 'inventario-etiqueta-barcode-inicio.png') });
    await labels.last().locator('svg').screenshot({ path: path.join(output, 'inventario-etiqueta-barcode-fin.png') });
    await page.getByRole('button', { name: 'CONFIGURAR..', exact: true }).click();
    const dialog = page.getByRole('dialog');
    assert.equal(await dialog.getByRole('spinbutton', { name: 'Superior', exact: true }).inputValue(), '1.515');
    assert.equal(await dialog.getByRole('spinbutton', { name: 'Inferior', exact: true }).inputValue(), '1.515');
    assert.equal(await dialog.getByRole('spinbutton', { name: 'Izquierdo', exact: true }).inputValue(), '0.5');
    await dialog.getByRole('spinbutton', { name: 'Superior', exact: true }).fill('1.5');
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await pages.first().locator('.inventario-etiqueta').count(), 14, 'Cancel restores the original page layout');
    await page.setViewportSize({ width: 390, height: 850 });
    assert(await page.getByRole('button', { name: 'Imprimir', exact: true }).isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'The A4 sheet scrolls inside the viewer on a phone');
    closeTo((await physicalLabels.first().boundingBox()).width, 99 * pxPerMm, 'Mobile preserves physical dimensions');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.print-toolbar').isVisible(), false);
    assert.equal(await physicalLabels.first().evaluate(node => getComputedStyle(node).borderTopColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await physicalLabels.first().evaluate(node => getComputedStyle(node, '::after').borderLeftColor), 'rgba(0, 0, 0, 0)');
    closeTo((await physicalLabels.first().boundingBox()).height, 38.1 * pxPerMm, 'Printing preserves label height');
    const printGaps = await verticalGaps();
    assert(printGaps.every(gap => Math.abs(gap) < 0.001), 'Every adjacent row touches when printing');
    console.log(JSON.stringify({ separacionVerticalPantallaPx: Math.max(...screenGaps), separacionVerticalImpresionPx: Math.max(...printGaps), unionesRevisadasPorModo: screenGaps.length }));
    await page.pdf({ path: path.join(output, 'inventario-etiquetas-207000-207499.pdf'), preferCSSPageSize: true, printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => { window.__printCalled = false; window.print = () => { window.__printCalled = true; window.dispatchEvent(new Event('afterprint')); }; });
    await page.getByRole('button', { name: 'Imprimir', exact: true }).click();
    await page.waitForFunction(() => window.__printCalled === true);
    for (const query of ['sin-permiso', 'sin-sesion']) {
      await page.goto(`http://127.0.0.1:3001/intranet/etiquetas?${query}`);
      await page.getByText('Necesitas iniciar sesi\u00f3n con permiso de Inventarios para ver las etiquetas.', { exact: true }).waitFor();
      assert.equal(await labels.count(), 0); assert(await page.getByRole('button', { name: 'Imprimir', exact: true }).isDisabled());
    }
    assert.deepEqual(errors, []);
    console.log('Etiquetas: 500 códigos en 250 etiquetas físicas, 18 hojas A4, 99 × 38,1 mm, siete filas sin separación y márgenes verticales iguales de 15,15 mm.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
