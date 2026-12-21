import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const clave = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const configuracionFaltante = !url || !clave;

// Salvaguarda: si alguien pone por error la clave secreta en el frontend,
// la app se niega a arrancar (esa clave salta todas las políticas RLS).
function rolDeClave(k) {
  try {
    const payload = k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role ?? null;
  } catch {
    return null;
  }
}
export const claveSecretaDetectada =
  !!clave && (clave.startsWith('sb_secret_') || rolDeClave(clave) === 'service_role');

export const supabase =
  configuracionFaltante || claveSecretaDetectada
    ? null
    : createClient(url, clave, {
        auth: {
          persistSession: true, // solo guarda el token de sesión, no los datos
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      });

/** Traduce errores de Postgres/Supabase a mensajes comprensibles. */
export function mensajeError(error) {
  if (!error) return '';
  const m = `${error.message ?? ''} ${error.details ?? ''}`;
  const code = error.code ?? '';
  if (m.includes('trabajador_unico_por_fecha'))
    return 'Uno de los trabajadores ya está asignado a otra unidad en esta fecha.';
  if (m.includes('asistencias_fecha_unidad_unica'))
    return 'Esa unidad ya tiene un registro para esta fecha.';
  if (m.includes('trabajadores_documento_unico'))
    return 'Ya existe un trabajador con ese documento.';
  if (m.includes('unidades_codigo_key')) return 'Ya existe una unidad con ese código.';
  if (code === '42501' || m.includes('row-level security'))
    return 'No tienes permiso para esta acción o la fecha está fuera de tu ventana de edición.';
  if (code === '23503')
    return 'No se puede eliminar: tiene registros de asistencia asociados. Desactívalo en su lugar.';
  if (m.includes('Invalid login credentials')) return 'Correo o contraseña incorrectos.';
  if (m.includes('Failed to fetch') || m.includes('NetworkError'))
    return 'Sin conexión con el servidor. Revisa internet e inténtalo de nuevo; los cambios NO se guardaron.';
  return error.message || 'Error inesperado.';
}

/** Lee todas las filas de una consulta, paginando de 1000 en 1000. */
export async function leerTodo(construirConsulta) {
  const tam = 1000;
  let desde = 0;
  const filas = [];
  for (;;) {
    const { data, error } = await construirConsulta().range(desde, desde + tam - 1);
    if (error) throw error;
    filas.push(...data);
    if (data.length < tam) break;
    desde += tam;
  }
  return filas;
}
