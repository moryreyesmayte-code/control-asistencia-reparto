import { supabase, mensajeError } from '../supabase.js';
import { h, limpiar, aviso, dialogo, campo, ROL, insignia } from '../ui.js';

async function llamarFuncion(cuerpo) {
  const { data, error } = await supabase.functions.invoke('gestionar-usuarios', { body: cuerpo });
  if (error) {
    // El cuerpo del error trae el mensaje de la función
    let msg = error.message;
    try {
      const j = await error.context?.json?.();
      if (j?.error) msg = j.error;
    } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function vistaUsuarios(cont, estadoApp) {
  const cuerpo = h('div', { class: 'tabla-contenedor' });
  limpiar(cont, h('section', { class: 'tarjeta' },
    h('div', { class: 'titulo-seccion' },
      h('h2', {}, 'Usuarios del sistema'),
      h('button', { class: 'btn btn-primario', onclick: crear }, '+ Nuevo usuario')),
    h('p', { class: 'sutil' },
      'El registro público está desactivado: solo la administradora crea cuentas. Desactivar una cuenta le quita todo acceso a los datos de inmediato.'),
    cuerpo));

  async function cargar() {
    const { data, error } = await supabase.from('perfiles').select('id, nombre, email, rol, activo, creado_en').order('nombre');
    if (error) throw error;
    limpiar(cuerpo, h('table', { class: 'tabla' },
      h('thead', {}, h('tr', {}, ['Nombre', 'Correo', 'Rol', 'Estado', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.map((p) => {
        const yo = p.id === estadoApp.perfil.id;
        const rol = h('select', { 'aria-label': 'Rol' }, Object.entries(ROL).map(([v, t]) => h('option', { value: v, selected: v === p.rol }, t)));
        rol.addEventListener('change', () => actualizar(p, { rol: rol.value }));
        return h('tr', {},
          h('td', { 'data-etiqueta': 'Nombre' }, h('strong', {}, p.nombre || '—'), yo && h('span', { class: 'sutil' }, ' (tú)')),
          h('td', { 'data-etiqueta': 'Correo' }, p.email ?? '—'),
          h('td', { 'data-etiqueta': 'Rol' }, rol),
          h('td', { 'data-etiqueta': 'Estado' }, p.activo ? insignia('Activa', 'verde') : insignia('Desactivada', 'gris')),
          h('td', { class: 'celda-acciones' },
            h('button', { class: 'btn btn-chico', onclick: () => renombrar(p) }, 'Nombre'),
            h('button', { class: 'btn btn-chico', onclick: () => contrasena(p) }, 'Contraseña'),
            h('button', { class: 'btn btn-chico', onclick: () => actualizar(p, { activo: !p.activo }) }, p.activo ? 'Desactivar' : 'Activar')));
      }))));
  }

  async function actualizar(p, cambios) {
    const { error } = await supabase.from('perfiles').update(cambios).eq('id', p.id);
    if (error) aviso(mensajeError(error), 'error');
    else aviso('Usuario actualizado');
    await cargar();
  }

  async function renombrar(p) {
    const nombre = h('input', { required: true, maxlength: 120, value: p.nombre });
    const ok = await dialogo({
      titulo: 'Cambiar nombre', contenido: campo('Nombre', nombre),
      onAceptar: async () => {
        const { error } = await supabase.from('perfiles').update({ nombre: nombre.value.trim() }).eq('id', p.id);
        if (error) throw new Error(mensajeError(error));
      },
    });
    if (ok) await cargar();
  }

  async function crear() {
    const nombre = h('input', { required: true, maxlength: 120 });
    const email = h('input', { type: 'email', required: true, autocomplete: 'off' });
    const pass = h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' });
    const rol = h('select', {}, Object.entries(ROL).map(([v, t]) => h('option', { value: v, selected: v === 'registradora' }, t)));
    const ok = await dialogo({
      titulo: 'Nuevo usuario',
      textoAceptar: 'Crear cuenta',
      contenido: h('div', { class: 'form-grid' }, campo('Nombre *', nombre), campo('Correo *', email),
        campo('Contraseña inicial *', pass, 'Mínimo 10 caracteres. Entrégala en persona.'), campo('Rol', rol)),
      onAceptar: () => llamarFuncion({ accion: 'crear', nombre: nombre.value, email: email.value, password: pass.value, rol: rol.value }),
    });
    if (ok) {
      aviso('Cuenta creada');
      await cargar();
    }
  }

  async function contrasena(p) {
    const pass = h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' });
    const ok = await dialogo({
      titulo: `Nueva contraseña para ${p.nombre || p.email}`,
      contenido: campo('Contraseña', pass, 'Mínimo 10 caracteres.'),
      onAceptar: () => llamarFuncion({ accion: 'restablecer_password', id: p.id, password: pass.value }),
    });
    if (ok) aviso('Contraseña actualizada');
  }

  await cargar();
}
