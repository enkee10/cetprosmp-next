'use client';

import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import type { BienesPage, BienInstitucional, BienTransferencia, CatalogoInventario, FichaBien, FichaInventario, InventoryKey, PersonalInventario, InventarioSesion, InventarioTransferencia } from './inventarios';
import type { BienKey, CambiosImagenesBien, ImagenesBienResult } from './inventarios';

export const listCatalogo = httpsCallable<undefined, CatalogoInventario>(functions, 'listInventarioCatalogo');
export const listPersonalInventarios = httpsCallable<undefined, { personal: PersonalInventario[] }>(functions, 'listInventarioPersonal');
export const createComun = httpsCallable<{ personalIds?: number[]; nombre?: string }, { id: string }>(functions, 'createInventarioComun');
export const listPersonal = httpsCallable<undefined, { personal?: Array<{
  id: number; nombreCompleto?: string | null; displayName?: string | null; userUsername?: string | null; avatar?: string | null;
}> }>(functions, 'listPersonal');
export const listBienes = httpsCallable<InventoryKey & { despuesDe: string | null; incluirTotal?: boolean; pageSize?: number }, BienesPage>(functions, 'listInventarioBienes');
export const getBienPorCodigo = httpsCallable<{ codigo: string }, BienInstitucional & { inventarioNombre: string }>(functions, 'getInventarioBien');
export const listBienesGeneral = httpsCallable<Partial<InventoryKey> & { general: true; inventarios?: InventoryKey[]; despuesDe: string | null; incluirTotal?: boolean; pageSize?: number }, BienesPage<BienInstitucional>>(functions, 'listInventarioBienes');
export const listBienesTransferencia = httpsCallable<InventoryKey & { despuesDe: string | null; resumen: true }, BienesPage<BienTransferencia>>(functions, 'listInventarioBienes');
export const getImagenesBienes = httpsCallable<{ bienes: BienKey[]; soloPrimera?: boolean }, { imagenes: Record<string, ImagenesBienResult> }>(functions, 'getInventarioImagenes');
export const saveBien = httpsCallable<InventoryKey & { id: string; bien: FichaBien; editar: boolean; asignacion?: InventoryKey; imagenes?: CambiosImagenesBien; escaneo?: { campaniaId: string; solicitudId: string } }, {
  id: string; inventarioId: string; tipoInventario: InventoryKey['tipo'];
}>(functions, 'saveInventarioBien');
export const deleteBien = httpsCallable<InventoryKey & { id: string }, { id: string }>(functions, 'deleteInventarioBien');
export const getInventarioSesion = httpsCallable<undefined, InventarioSesion>(functions, 'getInventarioSesion');
export const setInventarioSesion = httpsCallable<{ accion: 'nuevo' | 'pausar' | 'reanudar'; solicitudId: string; campaniaId: string }, InventarioSesion>(functions, 'setInventarioSesion');
export const scanBien = httpsCallable<{ codigo: string; asignacion: InventoryKey; campaniaId: string; solicitudId: string }, { encontrado: boolean; descripcion?: string; codigo: string; transferido?: boolean }>(functions, 'scanInventarioBien');
export const quitarBien = httpsCallable<InventoryKey & { id: string; solicitudId: string }, { retirado: boolean }>(functions, 'quitarInventarioBien');
export const listTransferencias = httpsCallable<{ clave: string; despuesDe?: string | null }, { transferencias: InventarioTransferencia[]; siguiente: string | null }>(functions, 'listInventarioTransferencias');
export const updateInventario = httpsCallable<InventoryKey & { inventario: FichaInventario }, { id: string }>(functions, 'updateInventario');
type NuevoAmbiente = { inventarioId: string; inventario: FichaInventario };
const createAmbienteRequest = httpsCallable<NuevoAmbiente, { id: string; codigo: string }>(functions, 'createInventarioAmbiente');

export async function createAmbiente(input: NuevoAmbiente) {
  try {
    return await createAmbienteRequest(input);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (!['functions/deadline-exceeded', 'functions/unavailable', 'functions/internal', 'functions/unknown', 'functions/cancelled', 'functions/already-exists'].includes(code ?? '')) throw error;
    // A lost response does not mean the transaction failed. Check the committed
    // catalog before safely retrying the exact same creation ID and payload.
    try {
      const { data } = await listCatalogo();
      const saved = data.ambientes.find(item => item.id === input.inventarioId);
      const suffix = (codigo: string | undefined) => /^A\d+(-[A-Z0-9-]+)$/.exec(codigo?.trim().toUpperCase() ?? '')?.[1];
      const responsables = [...new Set((input.inventario.responsables ?? []).map(value => value.trim()).filter(Boolean))].sort();
      if (saved && (saved.piso ?? 1) === (input.inventario.piso ?? 1) && saved.nombre === input.inventario.nombre.trim() && suffix(saved.codigo) === suffix(input.inventario.codigo) &&
        JSON.stringify([...saved.responsables].sort()) === JSON.stringify(responsables)) {
        return { data: { id: saved.id, codigo: saved.codigo } };
      }
    } catch { /* The idempotent retry also covers a temporary catalog failure. */ }
    return await createAmbienteRequest(input);
  }
}
export const deleteInventario = httpsCallable<InventoryKey, { id: string; transferidos: number }>(functions, 'deleteInventario');
export const transferBienes = httpsCallable<InventoryKey & { ambienteId: string; bienIds: string[] }, {
  transferidos: number; inventarioId: string;
}>(functions, 'transferInventarioBienes');
