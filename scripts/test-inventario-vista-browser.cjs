const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('../tmp/browser-check/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const origin = 'http://127.0.0.1:3001';

async function main() {
  const mocks = {
    '@/lib/firebase': 'export const functions = {};',
    './firebase': 'export const functions = {};',
    '@/hooks/useIntranetPermissions': 'export const useIntranetPermissions = () => ({ can: () => true, loading: false });',
    '@/context/AuthContext': 'export const useAuth = () => ({ user: { uid: localStorage.getItem("test-user") || "titular" } });',
    'next/navigation': 'export const useSearchParams = () => new URLSearchParams(location.search);',
    'next/link': 'export default function Link({ children, ...props }) { return <a {...props}>{children}</a>; }',
    'firebase/functions': `export const httpsCallable = (_, name) => async input => {
      const response = await fetch('/__call/' + name, { method: 'POST', body: JSON.stringify(input ?? null) });
      if (!response.ok) throw Error('Unexpected callable ' + name);
      return { data: await response.json() };
    };`,
  };
  const bundle = await build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client';
        import { ThemeProvider } from '@mui/material/styles';
        import theme from './src/theme/theme';
        import Inventarios from './src/components/intranet/inventarios/InventariosClient';
        import { editLecturas } from './src/lib/inventarioLecturas';
        window.addReading = job => editLecturas('titular', jobs => jobs.push(job));
        createRoot(document.getElementById('root')).render(<ThemeProvider theme={theme}><Inventarios bienesInstitucion /></ThemeProvider>);
      `,
      resolveDir: root, loader: 'tsx',
    },
    bundle: true, write: false, jsx: 'automatic', format: 'iife', define: { 'process.env.NODE_ENV': '"development"' },
    plugins: [{ name: 'vista-inventario', setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'mock' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mocks[args.path], loader: 'tsx', resolveDir: root }));
      builder.onResolve({ filter: /^@\// }, args => {
        const base = path.join(root, 'src', args.path.slice(2));
        for (const suffix of ['.ts', '.tsx']) if (fs.existsSync(base + suffix)) return { path: base + suffix };
      });
    } }],
  });

  const browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 850 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const scans = [], saves = [], errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let campaign = 'vigente', roomName = 'Taller', canAssign = true;
    const destino = { tipo: 'ambiente', inventarioId: 'taller', label: 'A01 · Taller' };
    const bien = { id: 'mesa', ruta: 'inventarioAmbientes/taller/bienes/mesa', tipoInventario: 'ambiente', inventarioId: 'taller',
      denominacion: 'Mesa existente', codigoInterno: '207000', estado: 'Bueno', inventarioNombre: 'Taller' };
    await page.route(`${origin}/inicio-prueba`, route => route.fulfill({ contentType: 'text/html', body: '<h1>Inicio</h1>' }));
    await page.route(`${origin}/intranet/bienes`, route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div><script src="/test-bienes.js"></script>',
    }));
    await page.route(`${origin}/test-bienes.js`, route => route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text }));
    await page.route(`${origin}/__call/**`, async route => {
      const name = new URL(route.request().url()).pathname.split('/').pop();
      const input = route.request().postDataJSON();
      let result;
      switch (name) {
        case 'listInventarioCatalogo':
          result = { acceso: { general: canAssign, inventarios: [] }, ambientes: [{ id: 'taller', codigo: 'A01-T01', nombre: roomName, responsables: [] }], docentes: [], comunes: [] };
          break;
        case 'getInventarioSesion': result = { id: campaign, activa: true, numero: 1, inicio: null }; break;
        case 'listInventarioBienes': result = { bienes: [], siguiente: null, total: 0 }; break;
        case 'getInventarioImagenes': result = { imagenes: {} }; break;
        case 'scanInventarioBien': scans.push(input); result = { encontrado: input.codigo === '207000', codigo: input.codigo }; break;
        case 'getInventarioBien': assert.equal(input.codigo, '207000'); result = bien; break;
        case 'saveInventarioBien': saves.push(input); result = { id: input.id }; break;
        default: throw Error(`Unexpected callable ${name}`);
      }
      await route.fulfill({ json: result });
    });
    const dialog = name => page.getByRole('dialog').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const scanner = dialog('Escanear bienes');
    const select = page.getByRole('combobox', { name: 'Ambiente/Docente' });
    const scanButton = page.getByRole('button', { name: 'Escanear código de barras' });
    const close = modal => modal.getByRole('button', { name: 'Cerrar', exact: true }).click();
    const description = modal => modal.getByRole('textbox', { name: 'Descripción', exact: true });
    const addReading = (id, codigo) => page.evaluate(job => window.addReading(job), {
      id, bienId: `bien-${id}`, codigo, campaniaId: campaign, destino, fecha: Date.now(), estado: 'pendiente',
    });

    await page.goto(`${origin}/inicio-prueba`);
    await page.goto(`${origin}/intranet/bienes`);
    await select.fill('Taller');
    await page.getByRole('option', { name: 'A01 · Taller' }).click();
    await scanButton.click();
    await scanner.getByText('A01 · Taller', { exact: true }).waitFor();
    await addReading('nueva', '209991');
    const nueva = dialog('Registrar bien');
    await description(nueva).fill('Descripción recuperada');
    await nueva.getByRole('combobox', { name: 'Estado de conservación' }).click();
    await page.getByRole('option', { name: 'Bueno', exact: true }).click();

    roomName = 'Taller actualizado';
    await page.goBack();
    await page.getByRole('heading', { name: 'Inicio' }).waitFor();
    await page.goto(`${origin}/intranet/bienes`);
    await description(nueva).waitFor();
    assert.equal(await description(nueva).inputValue(), 'Descripción recuperada');
    assert.equal(await nueva.getByRole('combobox', { name: 'Estado de conservación' }).textContent(), 'Bueno');
    await nueva.getByRole('button', { name: 'Guardar bien' }).click();
    await nueva.waitFor({ state: 'hidden' });
    assert.equal(scans.length, 1, 'El escaneo confirmado por el servidor se reutiliza al recuperar la ficha');
    assert.deepEqual(saves[0].escaneo, { campaniaId: 'vigente', solicitudId: 'nueva' });
    await scanner.getByText('A01 · Taller actualizado', { exact: true }).waitFor();

    await addReading('existente', '207000');
    await scanner.getByText('Última lectura: 207000', { exact: true }).waitFor();
    await scanner.getByRole('button', { name: 'Editar', exact: true }).click();
    const editar = dialog('Editar bien');
    await description(editar).fill('Edición por guardar');
    await page.reload();
    await description(editar).waitFor();
    assert.equal(await description(editar).inputValue(), 'Edición por guardar');
    await close(editar);
    await close(scanner);
    await page.reload();
    await scanButton.waitFor();
    assert.equal(await select.inputValue(), 'A01 · Taller actualizado');
    assert.equal(await scanner.count(), 0, 'Cerrar con X conserva la selección y termina el escaneo');

    await scanButton.click();
    await addReading('omitida', '209992');
    await nueva.waitFor();
    await close(nueva);
    await page.reload();
    await scanner.getByRole('button', { name: 'Completar ficha' }).waitFor();
    assert.equal(await nueva.count(), 0, 'La ficha cerrada sigue en la cola sin volver a abrirse');
    await scanner.getByRole('button', { name: 'Completar ficha' }).click();
    await description(nueva).fill('Ficha reabierta manualmente');
    await page.reload();
    await description(nueva).waitFor();
    assert.equal(await description(nueva).inputValue(), 'Ficha reabierta manualmente');

    await page.evaluate(() => localStorage.setItem('test-user', 'otra-cuenta'));
    await page.reload();
    await select.waitFor();
    assert.equal(await select.inputValue(), '');
    assert.equal(await scanner.count(), 0);

    await page.evaluate(() => localStorage.removeItem('test-user'));
    canAssign = false;
    await page.reload();
    await select.waitFor();
    assert(await scanButton.isDisabled());
    assert.equal(await scanner.count(), 0, 'Sin permiso sobre el destino no se recupera el escáner');

    canAssign = true;
    campaign = 'otra-campania';
    await page.reload();
    await page.getByText('Esta lectura pertenece a un inventario anterior. No se reasignó.').waitFor();
    assert.equal(await scanner.count(), 0, 'La sesión anterior no se traslada a una campaña nueva');
    assert.equal(scans.length, 3);
    assert.equal(saves.length, 1);
    assert.deepEqual(errors, []);
    console.log('Bienes en Chrome móvil: recuperación del destino, la cola y las fichas, cierre con X y validación de permisos, cuenta y campaña.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
