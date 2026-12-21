import { supabase, mensajeError, leerTodo } from '../supabase.js';
import {
  h, limpiar, aviso, hoyISO, fechaLarga, ultimoDiaMes, ESTADOS, estadoTexto, estadoColor, insignia, TIPO_UNIDAD,
} from '../ui.js';
import { descargarCSV } from '../csv.js';

const PUESTO = (p) => (p.puesto === 'chofer' ? 'Chofer' : `Auxiliar ${p.orden}`);
const TRABAJADOS = new Set(['presente', 'tardanza']);

const COLUMNAS_DETALLE = [
  { titulo: 'Fecha', valor: (r) => r.fecha },
  { titulo: 'Unidad', valor: (r) => r.unidad_codigo },
  { titulo: 'Tipo', valor: (r) => TIPO_UNIDAD[r.unidad_tipo] },
  { titulo: 'Placa', valor: (r) => r.unidad_placa },
  { titulo: 'Puesto', valor: PUESTO },
  { titulo: 'Trabajador', valor: (r) => r.trabajador_nombre },
  { titulo: 'Documento', valor: (r) => r.trabajador_documento },
  { titulo: 'Estado', valor: (r) => estadoTexto(r.estado) },
  { titulo: 'Hora llegada', valor: (r) => r.hora_llegada?.slice(0, 5) },
  { titulo: 'Observación', valor: (r) => r.observacion },
  { titulo: 'Observaciones unidad', valor: (r) => r.observaciones_unidad },
];

function consultaDetalle(desde, hasta) {
  return () =>
    supabase
      .from('v_detalle_asistencia')
      .select('*')
      .gte('fecha', desde)
      .lte('fecha', hasta)
      .order('fecha')
      .order('unidad_codigo')
      .order('puesto')
      .order('orden');
}

export async function vistaReportes(cont) {
  const pestañas = h('div', { class: 'pestanas', role: 'tablist' });
  const panel = h('div');
  const opciones = { diario: 'Reporte diario', mensual: 'Reporte mensual' };
  let activa = sessionStorage.getItem('reportes.pestana') || 'diario';

  function dibujarPestanas() {
    limpiar(pestañas, Object.entries(opciones).map(([k, t]) =>
      h('button', {
        class: `pestana ${k === activa ? 'activa' : ''}`, role: 'tab', 'aria-selected': k === activa ? 'true' : 'false',
        onclick: () => { activa = k; sessionStorage.setItem('reportes.pestana', k); dibujarPestanas(); },
      }, t)));
    (activa === 'diario' ? reporteDiario : reporteMensual)(panel).catch((e) =>
      limpiar(panel, h('p', { class: 'error-form' }, mensajeError(e))));
  }
  limpiar(cont, pestañas, panel);
  dibujarPestanas();
}

// ---------------------------------------------------------------------
async function reporteDiario(panel) {
  const fecha = h('input', { type: 'date', value: sessionStorage.getItem('reportes.fecha') || hoyISO() });
  const res = h('div');
  const btnCSV = h('button', { class: 'btn', disabled: true }, 'Exportar CSV');
  let filas = [];

  limpiar(panel, h('section', { class: 'tarjeta' },
    h('div', { class: 'titulo-seccion' },
      h('h2', {}, 'Reporte diario'),
      h('div', { class: 'acciones-barra' }, fecha, btnCSV, h('button', { class: 'btn', onclick: () => window.print() }, 'Imprimir'))),
    res));

  btnCSV.addEventListener('click', () => descargarCSV(`asistencia_${fecha.value}.csv`, COLUMNAS_DETALLE, filas));
  fecha.addEventListener('change', cargar);

  async function cargar() {
    if (!fecha.value) return;
    sessionStorage.setItem('reportes.fecha', fecha.value);
    limpiar(res, h('p', { class: 'cargando' }, 'Cargando…'));
    try {
      const [detalle, rU, rA] = await Promise.all([
        leerTodo(consultaDetalle(fecha.value, fecha.value)),
        supabase.from('unidades').select('id, codigo').eq('activo', true).order('codigo'),
        supabase.from('asistencias').select('unidad_id').eq('fecha', fecha.value),
      ]);
      if (rU.error || rA.error) throw rU.error || rA.error;
      filas = detalle;
      btnCSV.disabled = !filas.length;
      const conRegistro = new Set(rA.data.map((a) => a.unidad_id));
      const sinRegistro = rU.data.filter((u) => !conRegistro.has(u.id));
      const conteo = {};
      for (const f of filas) conteo[f.estado] = (conteo[f.estado] ?? 0) + 1;

      limpiar(res,
        h('p', { class: 'fecha-larga' }, fechaLarga(fecha.value)),
        h('div', { class: 'resumen-chips' },
          h('span', { class: 'chip' }, `Personas: ${filas.length}`),
          ESTADOS.filter((e) => conteo[e.v]).map((e) => insignia(`${e.t}: ${conteo[e.v]}`, e.c))),
        sinRegistro.length > 0 && h('div', { class: 'banner banner-alerta' },
          `Unidades activas sin registro: ${sinRegistro.map((u) => u.codigo).join(', ')}`),
        filas.length
          ? h('div', { class: 'tabla-contenedor' }, h('table', { class: 'tabla' },
              h('thead', {}, h('tr', {}, ['Unidad', 'Puesto', 'Trabajador', 'Estado', 'Hora', 'Observación'].map((t) => h('th', {}, t)))),
              h('tbody', {}, filas.map((r) => h('tr', {},
                h('td', { 'data-etiqueta': 'Unidad' }, h('strong', {}, r.unidad_codigo), h('div', { class: 'sutil chico' }, TIPO_UNIDAD[r.unidad_tipo])),
                h('td', { 'data-etiqueta': 'Puesto' }, PUESTO(r)),
                h('td', { 'data-etiqueta': 'Trabajador' }, r.trabajador_nombre),
                h('td', { 'data-etiqueta': 'Estado' }, insignia(estadoTexto(r.estado), estadoColor(r.estado))),
                h('td', { 'data-etiqueta': 'Hora' }, r.hora_llegada?.slice(0, 5) ?? '—'),
                h('td', { 'data-etiqueta': 'Observación' }, [r.observacion, r.observaciones_unidad].filter(Boolean).join(' · ') || '—'))))))
          : h('p', { class: 'sutil' }, 'No hay asistencia registrada en esta fecha.'));
    } catch (e) {
      limpiar(res, h('p', { class: 'error-form' }, mensajeError(e)));
    }
  }
  await cargar();
}

// ---------------------------------------------------------------------
async function reporteMensual(panel) {
  const hoy = hoyISO();
  const mes = h('input', { type: 'month', value: sessionStorage.getItem('reportes.mes') || hoy.slice(0, 7) });
  const res = h('div');
  const btnResumen = h('button', { class: 'btn', disabled: true }, 'CSV resumen');
  const btnDetalle = h('button', { class: 'btn', disabled: true }, 'CSV detalle');
  let detalle = [];
  let resumen = [];

  limpiar(panel, h('section', { class: 'tarjeta' },
    h('div', { class: 'titulo-seccion' },
      h('h2', {}, 'Reporte mensual por trabajador'),
      h('div', { class: 'acciones-barra' }, mes, btnResumen, btnDetalle)),
    h('p', { class: 'sutil' }, 'Días trabajados = Presente + Tardanza. Solo se cuentan los días con registro.'),
    res));

  mes.addEventListener('change', cargar);
  btnDetalle.addEventListener('click', () => descargarCSV(`asistencia_detalle_${mes.value}.csv`, COLUMNAS_DETALLE, detalle));
  btnResumen.addEventListener('click', () => descargarCSV(`asistencia_resumen_${mes.value}.csv`, [
    { titulo: 'Trabajador', valor: (r) => r.nombre },
    { titulo: 'Documento', valor: (r) => r.documento },
    { titulo: 'Días registrados', valor: (r) => r.total },
    { titulo: 'Días trabajados', valor: (r) => r.trabajados },
    ...ESTADOS.map((e) => ({ titulo: e.t, valor: (r) => r[e.v] ?? 0 })),
    { titulo: 'Como chofer', valor: (r) => r.chofer },
    { titulo: 'Como auxiliar', valor: (r) => r.auxiliar },
  ], resumen));

  async function cargar() {
    if (!mes.value) return;
    sessionStorage.setItem('reportes.mes', mes.value);
    limpiar(res, h('p', { class: 'cargando' }, 'Cargando…'));
    try {
      detalle = await leerTodo(consultaDetalle(`${mes.value}-01`, ultimoDiaMes(mes.value)));
      const porTrab = new Map();
      for (const r of detalle) {
        let x = porTrab.get(r.trabajador_id);
        if (!x) {
          x = { nombre: r.trabajador_nombre, documento: r.trabajador_documento, total: 0, trabajados: 0, chofer: 0, auxiliar: 0 };
          porTrab.set(r.trabajador_id, x);
        }
        x.total++;
        x[r.estado] = (x[r.estado] ?? 0) + 1;
        if (TRABAJADOS.has(r.estado)) x.trabajados++;
        x[r.puesto]++;
      }
      resumen = [...porTrab.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      btnResumen.disabled = btnDetalle.disabled = !detalle.length;

      if (!resumen.length) return limpiar(res, h('p', { class: 'sutil' }, 'No hay registros en este mes.'));
      const visibles = ESTADOS.filter((e) => resumen.some((r) => r[e.v]));
      limpiar(res,
        h('div', { class: 'resumen-chips' },
          h('span', { class: 'chip' }, `Registros: ${detalle.length}`),
          h('span', { class: 'chip' }, `Días con registro: ${new Set(detalle.map((d) => d.fecha)).size}`),
          h('span', { class: 'chip' }, `Trabajadores: ${resumen.length}`)),
        h('div', { class: 'tabla-contenedor' }, h('table', { class: 'tabla tabla-compacta' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Trabajador'), h('th', {}, 'Registrados'), h('th', {}, 'Trabajados'),
            visibles.map((e) => h('th', {}, e.t)), h('th', {}, 'Chofer'), h('th', {}, 'Auxiliar'))),
          h('tbody', {}, resumen.map((r) => h('tr', {},
            h('td', { 'data-etiqueta': 'Trabajador' }, h('strong', {}, r.nombre), r.documento && h('div', { class: 'sutil chico' }, r.documento)),
            h('td', { 'data-etiqueta': 'Registrados', class: 'num' }, r.total),
            h('td', { 'data-etiqueta': 'Trabajados', class: 'num' }, h('strong', {}, r.trabajados)),
            visibles.map((e) => h('td', { 'data-etiqueta': e.t, class: 'num' }, r[e.v] ?? 0)),
            h('td', { 'data-etiqueta': 'Chofer', class: 'num' }, r.chofer),
            h('td', { 'data-etiqueta': 'Auxiliar', class: 'num' }, r.auxiliar)))))));
    } catch (e) {
      limpiar(res, h('p', { class: 'error-form' }, mensajeError(e)));
      aviso(mensajeError(e), 'error');
    }
  }
  await cargar();
}
