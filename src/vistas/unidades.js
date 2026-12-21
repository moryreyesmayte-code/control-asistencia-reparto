import { supabase, mensajeError } from '../supabase.js';
import { h, limpiar, aviso, dialogo, confirmar, campo, TIPO_UNIDAD, MAX_AUX, insignia } from '../ui.js';

export async function vistaUnidades(cont, estadoApp) {
  const admin = estadoApp.esAdmin;
  const cuerpo = h('div', { class: 'tabla-contenedor' });

  limpiar(
    cont,
    h('section', { class: 'tarjeta' },
      h('div', { class: 'titulo-seccion' },
        h('h2', {}, 'Unidades'),
        admin && h('button', { class: 'btn btn-primario', onclick: () => editar(null) }, '+ Nueva unidad')),
      h('p', { class: 'sutil' }, 'Camión: 1 chofer y hasta 2 auxiliares. Porter: 1 chofer y 1 auxiliar.'),
      cuerpo),
  );

  async function cargar() {
    const { data, error } = await supabase
      .from('unidades').select('id, codigo, placa, tipo, descripcion, activo').order('codigo');
    if (error) throw error;
    if (!data.length) return limpiar(cuerpo, h('p', { class: 'sutil' }, 'Aún no hay unidades registradas.'));
    limpiar(cuerpo, h('table', { class: 'tabla' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Código'), h('th', {}, 'Tipo'), h('th', {}, 'Placa'),
        h('th', {}, 'Capacidad'), h('th', {}, 'Descripción'), h('th', {}, 'Estado'), admin && h('th', {}, ''))),
      h('tbody', {}, data.map((u) => h('tr', {},
        h('td', { 'data-etiqueta': 'Código' }, h('strong', {}, u.codigo)),
        h('td', { 'data-etiqueta': 'Tipo' }, TIPO_UNIDAD[u.tipo]),
        h('td', { 'data-etiqueta': 'Placa' }, u.placa ?? '—'),
        h('td', { 'data-etiqueta': 'Capacidad' }, `1 chofer + ${MAX_AUX[u.tipo]} aux.`),
        h('td', { 'data-etiqueta': 'Descripción' }, u.descripcion ?? '—'),
        h('td', { 'data-etiqueta': 'Estado' }, u.activo ? insignia('Activa', 'verde') : insignia('Inactiva', 'gris')),
        admin && h('td', { class: 'celda-acciones' },
          h('button', { class: 'btn btn-chico', onclick: () => editar(u) }, 'Editar'),
          h('button', { class: 'btn btn-chico', onclick: () => alternar(u) }, u.activo ? 'Desactivar' : 'Activar'),
          h('button', { class: 'btn btn-chico btn-peligro', onclick: () => eliminar(u) }, 'Eliminar'))))),
    ));
  }

  async function editar(u) {
    const codigo = h('input', { required: true, maxlength: 30, value: u?.codigo ?? '', placeholder: 'Ej.: CAM-01' });
    const placa = h('input', { maxlength: 15, value: u?.placa ?? '' });
    const tipo = h('select', {}, Object.entries(TIPO_UNIDAD).map(([v, t]) =>
      h('option', { value: v, selected: (u?.tipo ?? 'camion') === v }, t)));
    const descripcion = h('input', { maxlength: 200, value: u?.descripcion ?? '' });
    const ok = await dialogo({
      titulo: u ? 'Editar unidad' : 'Nueva unidad',
      contenido: h('div', { class: 'form-grid' },
        campo('Código *', codigo), campo('Tipo *', tipo,
          u ? 'Si cambias de Camión a Porter, los registros pasados con 2 auxiliares se conservan.' : null),
        campo('Placa', placa), campo('Descripción', descripcion)),
      onAceptar: async () => {
        const fila = {
          codigo: codigo.value.trim().toUpperCase(),
          placa: placa.value.trim().toUpperCase() || null,
          tipo: tipo.value,
          descripcion: descripcion.value.trim() || null,
        };
        const { error } = u
          ? await supabase.from('unidades').update(fila).eq('id', u.id)
          : await supabase.from('unidades').insert(fila);
        if (error) throw new Error(mensajeError(error));
      },
    });
    if (ok) {
      aviso('Unidad guardada');
      await cargar();
    }
  }

  async function alternar(u) {
    const { error } = await supabase.from('unidades').update({ activo: !u.activo }).eq('id', u.id);
    if (error) return aviso(mensajeError(error), 'error');
    await cargar();
  }

  async function eliminar(u) {
    if (!(await confirmar(`¿Eliminar la unidad ${u.codigo}? Solo es posible si no tiene registros. Si ya tiene historial, desactívala.`))) return;
    const { error } = await supabase.from('unidades').delete().eq('id', u.id);
    if (error) return aviso(mensajeError(error), 'error');
    aviso('Unidad eliminada');
    await cargar();
  }

  await cargar();
}
