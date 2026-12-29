import type { InventoryKey } from './inventarios';

export type DestinoLectura = InventoryKey & { label: string };
export type LecturaInventario = {
  id: string; bienId: string; codigo: string; campaniaId: string; destino: DestinoLectura; fecha: number;
  estado: 'pendiente' | 'enviando' | 'confirmado' | 'error' | 'nuevo'; mensaje?: string; lease?: number;
};
const databaseName = 'cetprosmp.inventario.lecturas.v1';
export const lecturasChanged = 'inventario-lecturas-changed';
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('colas', { keyPath: 'uid' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = undefined; reject(Error('No se pudo abrir la cola de lecturas en este dispositivo.')); };
  });
  return database;
}

export async function readLecturas(uid: string): Promise<LecturaInventario[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('colas', 'readonly'), request = tx.objectStore('colas').get(uid);
    request.onsuccess = () => resolve(request.result?.jobs ?? []);
    request.onerror = () => reject(Error('No se pudo consultar la cola de lecturas.'));
  });
}

// A read/write transaction serializes changes across tabs without holding up
// camera capture while any network request is running.
export async function editLecturas<T>(uid: string, edit: (jobs: LecturaInventario[]) => T): Promise<{ jobs: LecturaInventario[]; result: T }> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('colas', 'readwrite'), store = tx.objectStore('colas'), request = store.get(uid);
    let jobs: LecturaInventario[], result: T, failure: unknown;
    request.onsuccess = () => {
      try {
        jobs = request.result?.jobs ?? [];
        result = edit(jobs);
        const confirmed = jobs.filter(job => job.estado === 'confirmado');
        const discard = new Set(confirmed.slice(0, Math.max(0, confirmed.length - 100)).map(job => job.id));
        jobs = jobs.filter(job => !discard.has(job.id));
        store.put({ uid, jobs });
      } catch (error) { failure = error; tx.abort(); }
    };
    tx.oncomplete = () => {
      window.dispatchEvent(new CustomEvent(lecturasChanged, { detail: uid }));
      resolve({ jobs, result });
    };
    tx.onabort = tx.onerror = () => reject(failure ?? Error('No se pudo guardar la lectura en este dispositivo. Vuelve a escanearla.'));
  });
}

let audioContext: AudioContext | undefined;
export function prepararSonidoLectura() {
  try {
    audioContext ??= new AudioContext();
    void audioContext.resume().catch(() => {});
  } catch { /* Camera capture remains available when audio is unavailable. */ }
}

export function sonarLectura() {
  try {
    if (!audioContext || audioContext.state !== 'running') return;
    const tone = audioContext.createOscillator(), gain = audioContext.createGain(), now = audioContext.currentTime;
    tone.frequency.value = 1400;
    gain.gain.setValueAtTime(0, now); gain.gain.linearRampToValueAtTime(0.15, now + 0.008);
    gain.gain.setValueAtTime(0.15, now + 0.07); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    tone.connect(gain); gain.connect(audioContext.destination); tone.start(now); tone.stop(now + 0.12);
    tone.onended = () => { tone.disconnect(); gain.disconnect(); };
  } catch { /* Sound feedback must not interrupt a queued scan. */ }
}
