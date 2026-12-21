import { supabase, mensajeError } from '../supabase.js';
import { h, limpiar, aviso, dialogo, confirmar, campo, PUESTO_HABITUAL, insignia } from '../ui.js';
import { descargarCSV } from '../csv.js';

export async function vistaTrabajadores(cont, estadoApp) {
  const admin = estadoApp.esAdmin;
  let lista = [];
  const buscar = h('input', { type: 'search', placeholder: 'Buscar por nombre o documento…', 'aria-label': 'Buscar' });
  const filtro = h('select', { 'aria-label': 'Filtro' },
    h('option', { value: 'activos' }, 'Activos'),
    h('option', { value: 'inactivos' }, 'Inactivos'),
    h('option', { value: 'todos' }, 'Todos'));
  const cuerpo = h('div', { class: 'tabla-contenedor' });
  const contador = h('span', { class: 'sutil' });

  buscar.addEventListener('input', dibujar);
  filtro.addEventListener('change', dibujar);

  limpiar(
    cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'titulo-seccion' },
        h('h2', {}, 'Lista maestra de trabajadores'),
        h('div', { class: 'acciones-barra' },
          h('button', { class: 'btn', onclick: exportar }, 'Exportar CSV'),
          admin && h('button', { class: 'btn btn-primario', onclick: () => editar(null) }, '+ Nuevo trabajador'))),
      !admin && h('p', { class: 'sutil' }, 'Solo la administradora puede agregar o modificar trabajadores.'),
      h('div', { class: 'filtros' }, buscar, filtro, contador),
      cuerpo),
  );

  async function cargar() {
    const { data, error } = await supabase
      .from('trabajadores')
      .select('id, nombre, documento, telefono, puesto_habitual, activo, notas')
      .order('nombre');
    if (error) throw error;
    lista = data;
    dibujar();
  }

  function filtrados() {
    const q = buscar.value.trim().toLowerCase();
    return lista.filter((t) =>
      (filtro.value === 'todos' || (filtro.value === 'activos') === t.activo) &&
      (!q || t.nombre.toLowerCase().includes(q) || (t.documento ?? '').toLowerCase().includes(q)));
  }

  function dibujar() {
    const filas = filtrados();
    contador.textContent = `${filas.length} trabajador(es)`;
    if (!filas.length) return limpiar(cuerpo, h('p', { class: 'sutil' }, 'No hay trabajadores para mostrar.'));
    limpiar(cuerpo, h('table', { class: 'tabla' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Nombre'), h('th', {}, 'Documento'), h('th', {}, 'Teléfono'),
        h('th', {}, 'Puesto habitual'), h('th', {}, 'Estado'), admin && h('th', {}, ''))),
      h('tbody', {}, filas.map((t) => h('tr', {},
        h('td', { 'data-etiqueta': 'Nombre' }, h('strong', {}, t.nombre), t.notas && h('div', { class: 'sutil chico' }, t.notas)),
        h('td', { 'data-etiqueta': 'Documento' }, t.documento ?? '—'),
        h('td', { 'data-etiqueta': 'Teléfono' }, t.telefono ?? '—'),
        h('td', { 'data-etiqueta': 'Puesto' }, PUESTO_HABITUAL[t.puesto_habitual]),
        h('td', { 'data-etiqueta': 'Estado' }, t.activo ? insignia('Activo', 'verde') : insignia('Inactivo', 'gris')),
        admin && h('td', { class: 'celda-acciones' },
          h('button', { class: 'btn btn-chico', onclick: () => editar(t) }, 'Editar'),
          h('button', { class: 'btn btn-chico', onclick: () => alternar(t) }, t.activo ? 'Desactivar' : 'Activar'),
          h('button', { class: 'btn btn-chico btn-peligro', onclick: () => eliminar(t) }, 'Eliminar'))))),
    ));
  }

  async function editar(t) {
    const nombre = h('input', { name: 'nombre', required: true, minlength: 2, maxlength: 120, value: t?.nombre ?? '' });
    const documento = h('input', { name: 'documento', maxlength: 20, value: t?.documento ?? '', inputmode: 'numeric' });
    const telefono = h('input', { name: 'telefono', type: 'tel', maxlength: 20, value: t?.telefono ?? '' });
    const puesto = h('select', { name: 'puesto' }, Object.entries(PUESTO_HABITUAL).map(([v, txt]) =>
      h('option', { value: v, selected: (t?.puesto_habitual ?? 'ambos') === v }, txt)));
    const notas = h('textarea', { name: 'notas', maxlength: 500, rows: 2 });
    notas.value = t?.notas ?? '';
    const ok = await dialogo({
      titulo: t ? 'Editar trabajador' : 'Nuevo trabajador',
      contenido: h('div', { class: 'form-grid' },
        campo('Nombre completo *', nombre), campo('Documento (DNI u otro)', documento),
        campo('Teléfono', telefono), campo('Puesto habitual', puesto), campo('Notas', notas)),
      onAceptar: async () => {
        const fila = {
          nombre: nombre.value.trim(),
          documento: documento.value.trim() || null,
          telefono: telefono.value.trim() || null,
          puesto_habitual: puesto.value,
          notas: notas.value.trim() || null,
        };
        const { error } = t
          ? await supabase.from('trabajadores').update(fila).eq('id', t.id)
          : await supabase.from('trabajadores').insert(fila);
        if (error) throw new Error(mensajeError(error));
      },
    });
    if (ok) {
      aviso('Trabajador guardado');
      await cargar();
    }
  }

  async function alternar(t) {
    const { error } = await supabase.from('trabajadores').update({ activo: !t.activo }).eq('id', t.id);
    if (error) return aviso(mensajeError(error), 'error');
    aviso(t.activo ? 'Trabajador desactivado' : 'Trabajador activado');
    await cargar();
  }

  async function eliminar(t) {
    if (!(await confirmar(`¿Eliminar a ${t.nombre}? Solo es posible si no tiene asistencias registradas. Si ya tiene historial, desactívalo.`))) return;
    const { error } = await supabase.from('trabajadores').delete().eq('id', t.id);
    if (error) return aviso(mensajeError(error), 'error');
    aviso('Trabajador eliminado');
    await cargar();
  }

  function exportar() {
    descargarCSV('trabajadores.csv', [
      { titulo: 'Nombre', valor: (t) => t.nombre },
      { titulo: 'Documento', valor: (t) => t.documento },
      { titulo: 'Teléfono', valor: (t) => t.telefono },
      { titulo: 'Puesto habitual', valor: (t) => PUESTO_HABITUAL[t.puesto_habitual] },
      { titulo: 'Activo', valor: (t) => (t.activo ? 'Sí' : 'No') },
      { titulo: 'Notas', valor: (t) => t.notas },
    ], filtrados());
  }

  await cargar();
}
