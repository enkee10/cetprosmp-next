export type TipoInventario = 'ambiente' | 'docente';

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

export type CatalogoInventario = {
  ambientes: AmbienteInventario[];
  docentes: DocenteInventario[];
};

export const estadosConservacion = ['Bueno', 'Regular', 'Malo'] as const;
export type EstadoConservacion = typeof estadosConservacion[number];

export type FichaBien = {
  miniatura: string;
  codigoPatrimonial: string;
  codigoInterno: string;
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

export type BienInventario = FichaBien & { id: string };
export type BienTransferencia = Pick<BienInventario, 'id' | 'denominacion' | 'codigoInterno'>;
export type InventoryKey = { tipo: TipoInventario; inventarioId: string };
export type BienesPage<T = BienInventario> = { bienes: T[]; siguiente: string | null };
export type FichaInventario = {
  nombre: string; codigo?: string; piso?: number; responsables?: string[]; ambienteIds?: string[];
};
