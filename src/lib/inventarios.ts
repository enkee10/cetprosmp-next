export type TipoInventario = 'ambiente' | 'docente';

export type AmbienteInventario = {
  id: string;
  codigo: string;
  nombre: string;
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

export function inventariosLocalesHabilitados() {
  return process.env.NODE_ENV === 'development' &&
    ['true', '1', 'yes', 'si'].includes(process.env.NEXT_PUBLIC_USE_FUNCTIONS_EMULATOR ?? '');
}
