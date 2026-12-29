import { estadosConservacion, type FichaBien, type InventoryKey } from './inventarios';

const camposBorrador = [
  'codigoPatrimonial', 'codigoInterno', 'codigoSaa', 'cantidad', 'denominacion', 'marca',
  'modelo', 'tipo', 'color', 'serie', 'dimensiones', 'situacion', 'estado', 'observacion',
] as const satisfies readonly (keyof FichaBien)[];

export type CampoBorradorBien = typeof camposBorrador[number];
export type BorradorBien = Partial<Pick<FichaBien, CampoBorradorBien>>;
export type FichaEscaneo = (
  { tipo: 'nueva'; lecturaId: string } | { tipo: 'edicion'; codigo: string; ruta: string }
) & { borrador?: BorradorBien };

export type EscaneoAbierto = {
  destino: InventoryKey;
  campaniaId: string;
  jobId?: string;
};

export type VistaInventario = {
  filtro: InventoryKey | null;
  escaneo: EscaneoAbierto | null;
  ficha?: FichaEscaneo;
  omitidas?: string[];
};

export const vistaInventarioVacia: VistaInventario = { filtro: null, escaneo: null };
const claveVista = (uid: string) => `cetprosmp.bienes.v1:${uid}`;

function inventarioValido(key: InventoryKey | null | undefined): key is InventoryKey {
  return Boolean(key && ['ambiente', 'docente', 'comun'].includes(key.tipo) && typeof key.inventarioId === 'string' && key.inventarioId);
}

export function leerVistaInventario(uid: string): VistaInventario {
  try {
    const raw = window.localStorage.getItem(claveVista(uid));
    if (!raw) return vistaInventarioVacia;
    const { filtro, escaneo, ficha, omitidas } = JSON.parse(raw) as VistaInventario;
    const destino = inventarioValido(filtro) ? filtro : null;
    if (!escaneo || typeof escaneo.campaniaId !== 'string' || !escaneo.campaniaId || !inventarioValido(escaneo.destino)) {
      return { filtro: destino, escaneo: null };
    }
    const fichaValida = ficha?.tipo === 'nueva' ? typeof ficha.lecturaId === 'string' :
      ficha?.tipo === 'edicion' && typeof ficha.codigo === 'string' && /^\d{6}$/.test(ficha.codigo) && typeof ficha.ruta === 'string';
    const borrador = Object.fromEntries(camposBorrador.flatMap(campo => {
      const valor = ficha?.borrador?.[campo];
      if (typeof valor !== 'string') return [];
      if (campo === 'estado' && valor !== '' && !estadosConservacion.some(estado => estado === valor)) return [];
      return [[campo, valor]];
    })) as BorradorBien;
    return {
      filtro: destino,
      escaneo: typeof escaneo.jobId === 'string' ? escaneo : { destino: escaneo.destino, campaniaId: escaneo.campaniaId },
      ficha: fichaValida && ficha ? { ...ficha, borrador } : undefined,
      omitidas: Array.isArray(omitidas) ? omitidas.filter(id => typeof id === 'string') : [],
    };
  } catch {
    return vistaInventarioVacia;
  }
}

export function guardarVistaInventario(uid: string, vista: VistaInventario) {
  try {
    window.localStorage.setItem(claveVista(uid), JSON.stringify(vista));
  } catch {
    // El inventario sigue disponible si el navegador restringe el almacenamiento local.
  }
}
