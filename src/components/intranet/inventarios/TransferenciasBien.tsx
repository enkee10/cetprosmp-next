'use client';
import { useEffect, useState } from 'react';
import { Alert, Button, Stack } from '@mui/material';
import Modal1 from '@/components/Modal1';
import IntranetDataGrid from '@/components/intranet/IntranetDataGrid';
import { listTransferencias } from '@/lib/inventariosApi';
import type { BienInstitucional, InventarioTransferencia } from '@/lib/inventarios';

export default function TransferenciasBien({ bien, onClose }: { bien: BienInstitucional; onClose: () => void }) {
  const clave = bien.trazabilidadId || `inventario${bien.tipoInventario === 'ambiente' ? 'Ambientes' : bien.tipoInventario === 'docente' ? 'Docentes' : 'Comunes'}/${bien.inventarioId}/bienes/${bien.id}`;
  const [rows, setRows] = useState<InventarioTransferencia[]>([]), [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true), [error, setError] = useState('');
  async function load(cursor: string | null = null) {
    setBusy(true); setError('');
    try { const { data } = await listTransferencias({ clave, despuesDe: cursor }); setRows(old => cursor ? [...old, ...data.transferencias] : data.transferencias); setNext(data.siguiente); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo consultar el historial.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load(); }, [clave]);
  return <Modal1 open maxWidth="lg" title={`Transferencias · ${bien.denominacion}`} onClose={onClose}>
    <Stack gap={1.5}>
      {error && <Alert severity="error" action={<Button onClick={() => void load()}>Reintentar</Button>}>{error}</Alert>}
      <IntranetDataGrid rows={rows} loading={busy} columns={[
        { field: 'fecha', headerName: 'Fecha', width: 160, valueFormatter: value => value ? new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '' },
        { field: 'salida', headerName: 'Salida', minWidth: 160, flex: 1, valueGetter: (_value, row) => row.salida?.nombre ?? 'Registro inicial' },
        { field: 'entrada', headerName: 'Entrada', minWidth: 160, flex: 1, valueGetter: (_value, row) => row.entrada?.nombre ?? 'Retirado del sistema' },
        { field: 'usuario', headerName: 'Encargado', minWidth: 170, flex: 1 },
      ]} localeText={{ noRowsLabel: 'No hay transferencias registradas para este bien.' }} />
      {next && <Button disabled={busy} onClick={() => void load(next)}>Cargar más movimientos</Button>}
    </Stack>
  </Modal1>;
}
