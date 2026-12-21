import './estilos.css';
import { supabase, configuracionFaltante, claveSecretaDetectada, mensajeError } from './supabase.js';
import { h, limpiar, aviso, ROL } from './ui.js';
import { vistaRegistro } from './vistas/registro.js';
import { vistaTrabajadores } from './vistas/trabajadores.js';
import { vistaUnidades } from './vistas/unidades.js';
import { vistaReportes } from './vistas/reportes.js';
import { vistaUsuarios } from './vistas/usuarios.js';

const app = document.getElementById('app');

export const estado = {
  sesion: null,
  perfil: null,
  hayCambiosSinGuardar: false,
  get esAdmin() {
    return this.perfil?.rol === 'administradora';
  },
};

const RUTAS = {
  registro: { titulo: 'Registro diario', vista: vistaRegistro },
  reportes: { titulo: 'Reportes', vista: vistaReportes },
  trabajadores: { titulo: 'Trabajadores', vista: vistaTrabajadores },
  unidades: { titulo: 'Unidades', vista: vistaUnidades },
  usuarios: { titulo: 'Usuarios', vista: vistaUsuarios, soloAdmin: true },
};

// ---------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------
if (configuracionFaltante || claveSecretaDetectada) {
  limpiar(
    app,
    h(
      'div',
      { class: 'pantalla-centro' },
      h(
        'div',
        { class: 'tarjeta tarjeta-login' },
        h('h1', {}, 'Configuración necesaria'),
        claveSecretaDetectada
          ? h('p', { class: 'error-form' },
              'Se detectó la clave SECRETA (service_role) en el frontend. Reemplázala por la clave pública (anon/publishable) y rota la clave secreta en Supabase.')
          : h('p', {}, 'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY en el archivo .env.local. Consulta el README.'),
      ),
    ),
  );
} else {
  iniciar();
}

async function iniciar() {
  const { data } = await supabase.auth.getSession();
  estado.sesion = data.session;
  supabase.auth.onAuthStateChange((evento, sesion) => {
    const antes = estado.sesion?.user?.id;
    estado.sesion = sesion;
    if (evento === 'SIGNED_OUT' || (sesion?.user?.id ?? null) !== (antes ?? null)) {
      // diferir para no bloquear el callback de auth
      setTimeout(renderizar, 0);
    }
  });
  window.addEventListener('hashchange', renderizar);
  window.addEventListener('beforeunload', (e) => {
    if (estado.hayCambiosSinGuardar) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  renderizar();
}

async function cargarPerfil() {
  const { data, error } = await supabase
    .from('perfiles')
    .select('id, nombre, email, rol, activo')
    .eq('id', estado.sesion.user.id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

let rutaActual = null;
async function renderizar() {
  if (!estado.sesion) {
    estado.perfil = null;
    return pantallaLogin();
  }
  if (!estado.perfil || estado.perfil.id !== estado.sesion.user.id) {
    try {
      estado.perfil = await cargarPerfil();
    } catch (e) {
      return pantallaMensaje('No se pudo cargar tu perfil', mensajeError(e), true);
    }
  }
  if (!estado.perfil || !estado.perfil.activo) {
    return pantallaMensaje(
      'Cuenta desactivada',
      'Tu cuenta no está activa. Pide a la administradora que la active.',
      true,
    );
  }

  let ruta = location.hash.replace(/^#\/?/, '') || 'registro';
  if (!RUTAS[ruta] || (RUTAS[ruta].soloAdmin && !estado.esAdmin)) ruta = 'registro';

  if (rutaActual && rutaActual !== ruta && estado.hayCambiosSinGuardar) {
    if (!window.confirm('Hay cambios sin guardar en el registro. ¿Salir sin guardar?')) {
      history.replaceState(null, '', `#/${rutaActual}`);
      return;
    }
  }
  estado.hayCambiosSinGuardar = false;
  rutaActual = ruta;

  const contenido = h('main', { class: 'contenido', id: 'contenido' });
  limpiar(app, encabezado(ruta), contenido);
  document.title = `${RUTAS[ruta].titulo} · Control de Asistencia de Reparto`;
  try {
    await RUTAS[ruta].vista(contenido, estado);
  } catch (e) {
    console.error(e);
    limpiar(contenido, h('div', { class: 'tarjeta' }, h('p', { class: 'error-form' }, mensajeError(e))));
  }
}

function encabezado(rutaActiva) {
  const enlaces = Object.entries(RUTAS)
    .filter(([, r]) => !r.soloAdmin || estado.esAdmin)
    .map(([clave, r]) =>
      h('a', { href: `#/${clave}`, class: clave === rutaActiva ? 'activo' : '', 'aria-current': clave === rutaActiva ? 'page' : null }, r.titulo),
    );
  return h(
    'header',
    { class: 'barra' },
    h(
      'div',
      { class: 'barra-superior' },
      h('div', { class: 'marca' }, h('img', { src: '/icono.svg', alt: '', width: 32, height: 32 }), h('span', {}, 'Control de Asistencia de Reparto')),
      h(
        'div',
        { class: 'usuario' },
        h('span', { class: 'usuario-nombre' }, estado.perfil.nombre || estado.perfil.email),
        h('span', { class: 'usuario-rol' }, ROL[estado.perfil.rol]),
        h('button', { class: 'btn btn-chico', onclick: cerrarSesion }, 'Salir'),
      ),
    ),
    h('nav', { class: 'navegacion', 'aria-label': 'Secciones' }, enlaces),
  );
}

async function cerrarSesion() {
  if (estado.hayCambiosSinGuardar && !window.confirm('Hay cambios sin guardar. ¿Cerrar sesión igualmente?')) return;
  estado.hayCambiosSinGuardar = false;
  await supabase.auth.signOut();
  estado.sesion = null;
  estado.perfil = null;
  rutaActual = null;
  renderizar();
}

function pantallaMensaje(titulo, texto, conSalir) {
  limpiar(
    app,
    h(
      'div',
      { class: 'pantalla-centro' },
      h('div', { class: 'tarjeta tarjeta-login' }, h('h1', {}, titulo), h('p', {}, texto),
        conSalir && h('button', { class: 'btn btn-primario', onclick: cerrarSesion }, 'Cerrar sesión')),
    ),
  );
}

function pantallaLogin() {
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true, inputmode: 'email' });
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { class: 'error-form', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'btn btn-primario btn-ancho' }, 'Ingresar');

  const form = h(
    'form',
    {
      class: 'tarjeta tarjeta-login',
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = '';
        btn.disabled = true;
        btn.textContent = 'Ingresando…';
        const { error: err } = await supabase.auth.signInWithPassword({
          email: email.value.trim(),
          password: pass.value,
        });
        btn.disabled = false;
        btn.textContent = 'Ingresar';
        if (err) {
          error.textContent = mensajeError(err);
          return;
        }
        pass.value = '';
        aviso('Sesión iniciada');
      },
    },
    h('img', { src: '/icono.svg', alt: '', width: 64, height: 64, class: 'logo-login' }),
    h('h1', {}, 'Control de Asistencia de Reparto'),
    h('p', { class: 'sutil' }, 'Ingresa con la cuenta que te asignó la administradora.'),
    h('label', { class: 'campo' }, h('span', {}, 'Correo electrónico'), email),
    h('label', { class: 'campo' }, h('span', {}, 'Contraseña'), pass),
    error,
    btn,
    h('p', { class: 'sutil chico' }, 'No hay registro público. Si no tienes cuenta, solicítala a la administradora.'),
  );
  limpiar(app, h('div', { class: 'pantalla-centro' }, form));
  email.focus();
}
