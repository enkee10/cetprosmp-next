export type TipoInventario = 'ambiente' | 'docente' | 'comun';

export type AmbienteInventario = {
  id: string;
  codigo: string;
  nombre: string;
  piso: number;
  responsables: string[];
};

export type DocenteInventario = {
  id: string;
  nombre: string;
  ambienteIds: string[];
};

export type PersonalInventario = { personalId: number; nombre: string; nickName: string };
export type ComunInventario = {
  id: string;
  nombre: string;
  personalIds: number[];
  integrantes: PersonalInventario[];
};

export type CatalogoInventario = {
  acceso?: { general: boolean; soloBienes: boolean; inventarios: InventoryKey[] };
  ambientes: AmbienteInventario[];
  docentes: DocenteInventario[];
  comunes: ComunInventario[];
};

export const estadosConservacion = ['Nuevo', 'Bueno', 'Regular', 'Malo', 'Perdido', 'Baja'] as const;
export type EstadoConservacion = typeof estadosConservacion[number];
export type ImagenBien = { id: string; url: string; miniaturaUrl: string; ancho: number; alto: number };
export type CambiosImagenesBien = { version: string; solicitudId: string; fotos: { id: string; contenido?: string }[] };
export type BienKey = InventoryKey & { id: string };
export type ImagenesBienResult = { imagenes: ImagenBien[]; version: string };
export const imagenesBienKey = (bien: BienKey) => `${bien.tipo}:${bien.inventarioId}:${bien.id}`;

export type FichaBien = {
  miniatura: string;
  codigoPatrimonial: string;
  codigoInterno: string;
  codigoSaa?: string;
  cantidad?: string;
  denominacion: string;
  marca: string;
  modelo: string;
  tipo: string;
  color: string;
  serie: string;
  dimensiones: string;
  situacion: string;
  estado: EstadoConservacion | '';
  observacion: string;
  ambienteId: string;
};

export type BienInventario = FichaBien & { id: string; inventarioCampaniaId?: string; trazabilidadId?: string; imagenesCount?: number };
export type BienInstitucional = BienInventario & {
  tipoInventario: TipoInventario; inventarioId: string; ruta: string;
};
export type BienTransferencia = Pick<BienInventario, 'id' | 'denominacion' | 'codigoInterno' | 'codigoSaa'>;
export type InventoryKey = { tipo: TipoInventario; inventarioId: string };
export type BienesPage<T = BienInventario> = { bienes: T[]; siguiente: string | null; total?: number };
export type FichaInventario = {
  nombre: string; codigo?: string; piso?: number; responsables?: string[]; ambienteIds?: string[]; personalIds?: number[];
};

export type InventarioSesion = { id: string; activa: boolean; numero: number; inicio: string | null };
export type InventarioTransferencia = { id: string; motivo: string; fecha: string | null; usuario: string;
  salida: { nombre: string } | null; entrada: { nombre: string } | null };
