'use client';
import { useEffect, useRef, useState } from 'react';
import { scanBien } from '@/lib/inventariosApi';
import { editLecturas, lecturasChanged, readLecturas, sonarLectura, type DestinoLectura, type LecturaInventario } from '@/lib/inventarioLecturas';
import type { InventarioSesion } from '@/lib/inventarios';

export function useInventarioLecturas(uid: string | undefined, sesion: InventarioSesion | null, onChanged: () => void) {
  const [jobs, setJobs] = useState<LecturaInventario[]>([]), [error, setError] = useState('');
  const [owner, setOwner] = useState(uid);
  const changed = useRef(onChanged); changed.current = onChanged;
  const current = useRef({ uid, sesion }); current.current = { uid, sesion };
  const changedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function refreshBienes() {
    if (changedTimer.current) clearTimeout(changedTimer.current);
    changedTimer.current = setTimeout(() => changed.current(), 700);
  }
  useEffect(() => () => { if (changedTimer.current) clearTimeout(changedTimer.current); }, []);

  useEffect(() => {
    setJobs([]); setError(''); setOwner(uid);
    if (!uid) return;
    let alive = true, running = false;
    const refresh = async () => {
      try { const saved = await readLecturas(uid); if (alive) setJobs(saved); }
      catch (e) { if (alive) setError(e instanceof Error ? e.message : 'No se pudo cargar la cola.'); }
    };
    const drain = async (exclusive: boolean) => {
      let recoverOrphan = exclusive;
      while (alive && current.current.uid === uid && current.current.sesion?.activa && navigator.onLine) {
        const campaign = current.current.sesion.id;
        const { result: job } = await editLecturas(uid, saved => {
          const sending = saved.find(row => row.estado === 'enviando');
          if (sending) {
            if (!recoverOrphan && (sending.lease ?? 0) > Date.now()) return null;
            sending.estado = 'pendiente';
          }
          for (const row of saved) {
            if (row.campaniaId !== campaign && (row.estado === 'pendiente' || row.estado === 'nuevo')) {
              row.estado = 'error'; row.mensaje = 'Esta lectura pertenece a un inventario anterior. No se reasignó.';
            }
          }
          const next = saved.find(row => row.estado === 'pendiente' && row.campaniaId === campaign);
          if (!next) return null;
          next.estado = 'enviando'; next.lease = Date.now() + 120000;
          return { ...next };
        });
        recoverOrphan = false;
        if (!job || !alive || current.current.uid !== uid) return;
        try {
          const { data } = await scanBien({ codigo: job.codigo, asignacion: job.destino, campaniaId: job.campaniaId, solicitudId: job.id });
          await editLecturas(uid, saved => {
            const row = saved.find(row => row.id === job.id);
            if (!row || row.estado !== 'enviando') return;
            row.estado = data.encontrado ? 'confirmado' : 'nuevo';
            row.mensaje = data.encontrado ? `${data.descripcion ?? 'Bien'} · ${data.transferido ? 'Ingresó a' : 'Verificado en'} ${job.destino.label}` : 'Completa la ficha del bien nuevo.';
            delete row.lease;
          });
          if (data.encontrado && alive && current.current.uid === uid) refreshBienes();
        } catch (e) {
          await editLecturas(uid, saved => {
            const row = saved.find(row => row.id === job.id);
            if (row?.estado === 'enviando') { row.estado = 'error'; delete row.lease; row.mensaje = e instanceof Error ? e.message : 'No se pudo registrar. Reintenta la lectura.'; }
          });
        }
      }
    };
    const tick = async () => {
      if (running || !alive || !current.current.sesion?.activa || !navigator.onLine) return;
      running = true;
      try {
        // A tab closing releases its lock. The next tab safely resumes using the
        // same request IDs; the backend never repeats a committed transfer.
        if (navigator.locks) await navigator.locks.request(`inventario-lecturas:${uid}`, { ifAvailable: true }, lock => lock ? drain(true) : undefined);
        else await drain(false);
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : 'No se pudo procesar la cola.'); }
      finally { running = false; }
    };
    const update = () => { void refresh(); void tick(); };
    window.addEventListener(lecturasChanged, update); window.addEventListener('online', update);
    const interval = window.setInterval(update, 1500);
    update();
    return () => { alive = false; window.clearInterval(interval); window.removeEventListener(lecturasChanged, update); window.removeEventListener('online', update); };
  }, [uid]);

  async function enqueue(codigo: string, destino: DestinoLectura, campaniaId: string) {
    if (!uid || !/^\d{6}$/.test(codigo) || !sesion?.activa || sesion.id !== campaniaId) throw Error('El inventario está pausado o cambió.');
    const { result } = await editLecturas(uid, saved => {
      const existing = saved.find(job => job.codigo === codigo && job.campaniaId === campaniaId && job.estado !== 'confirmado');
      if (existing) return { aceptada: false, id: existing.id };
      if (saved.filter(job => job.estado !== 'confirmado').length >= 1000) throw Error('La cola está llena. Revisa las lecturas pendientes antes de continuar.');
      const id = crypto.randomUUID();
      saved.push({ id, bienId: crypto.randomUUID(), codigo, destino: { ...destino }, campaniaId, fecha: Date.now(), estado: 'pendiente' });
      return { aceptada: true, id };
    });
    if (result.aceptada) { sonarLectura(); navigator.vibrate?.(60); }
    return result.id;
  }
  async function retry(id: string) {
    if (!uid) return;
    await editLecturas(uid, saved => {
      const row = saved.find(job => job.id === id);
      if (row?.estado !== 'error') return;
      if (!sesion?.activa || row.campaniaId !== sesion.id) throw Error('Reanuda el mismo inventario para reintentar esta lectura.');
      row.estado = 'pendiente'; delete row.mensaje;
    });
  }
  async function confirmNew(job: LecturaInventario, descripcion: string) {
    if (!uid) return;
    await editLecturas(uid, saved => {
      const row = saved.find(item => item.id === job.id);
      if (row) { row.estado = 'confirmado'; row.mensaje = `${descripcion} · Registrado en ${job.destino.label}`; }
    });
    refreshBienes();
  }
  return { jobs: owner === uid ? jobs : [], error: owner === uid ? error : '', enqueue, retry, confirmNew, recargarBienes: refreshBienes };
}

export type ColaInventario = ReturnType<typeof useInventarioLecturas>;
