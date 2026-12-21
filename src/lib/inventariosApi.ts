'use client';

import { httpsCallable } from 'firebase/functions';
import { functions } from './firebase';
import type { BienesPage, BienTransferencia, CatalogoInventario, FichaBien, FichaInventario, InventoryKey } from './inventarios';

export const listCatalogo = httpsCallable<undefined, CatalogoInventario>(functions, 'listInventarioCatalogo');
export const listPersonal = httpsCallable<undefined, { personal?: Array<{
  id: number; nombreCompleto?: string | null; displayName?: string | null; userUsername?: string | null; avatar?: string | null;
}> }>(functions, 'listPersonal');
export const listBienes = httpsCallable<InventoryKey & { despuesDe: string | null }, BienesPage>(functions, 'listInventarioBienes');
export const listBienesTransferencia = httpsCallable<InventoryKey & { despuesDe: string | null; resumen: true }, BienesPage<BienTransferencia>>(functions, 'listInventarioBienes');
export const saveBien = httpsCallable<InventoryKey & { id: string; bien: FichaBien; editar: boolean }, {
  id: string; inventarioId: string;
}>(functions, 'saveInventarioBien');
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
