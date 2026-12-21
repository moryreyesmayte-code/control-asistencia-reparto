// Utilidades de interfaz. Todo el texto se inserta con textContent para
// evitar inyección de HTML (XSS) con datos que vienen de la base.

export function h(tag, attrs = {}, ...hijos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'required')
      el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const hijo of hijos.flat(Infinity)) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return el;
}

export function limpiar(el, ...hijos) {
  el.replaceChildren(...hijos.flat(Infinity).filter(Boolean));
  return el;
}

export function aviso(texto, tipo = 'ok', ms = 4000) {
  const cont = document.getElementById('avisos');
  const a = h('div', { class: `aviso aviso-${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, texto);
  cont.append(a);
  setTimeout(() => a.remove(), tipo === 'error' ? Math.max(ms, 7000) : ms);
}

/** Diálogo modal sencillo. Devuelve una promesa con el valor de onAceptar o null. */
export function dialogo({ titulo, contenido, textoAceptar = 'Guardar', onAceptar }) {
  return new Promise((resolve) => {
    const error = h('p', { class: 'error-form', role: 'alert' });
    const btnAceptar = h('button', { type: 'submit', class: 'btn btn-primario' }, textoAceptar);
    const form = h(
      'form',
      { class: 'dialogo-form' },
      h('h2', {}, titulo),
      contenido,
      error,
      h(
        'div',
        { class: 'acciones' },
        h('button', { type: 'button', class: 'btn', onclick: () => cerrar(null) }, 'Cancelar'),
        btnAceptar,
      ),
    );
    const dlg = h('dialog', { class: 'dialogo' }, form);
    function cerrar(valor) {
      dlg.close();
      dlg.remove();
      resolve(valor);
    }
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      cerrar(null);
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.textContent = '';
      btnAceptar.disabled = true;
      try {
        const r = await onAceptar(form);
        cerrar(r ?? true);
      } catch (err) {
        error.textContent = err.message || String(err);
        btnAceptar.disabled = false;
      }
    });
    document.body.append(dlg);
    dlg.showModal();
    form.querySelector('input, select, textarea')?.focus();
  });
}

export function confirmar(texto) {
  return dialogo({
    titulo: 'Confirmar',
    contenido: h('p', {}, texto),
    textoAceptar: 'Sí, continuar',
    onAceptar: () => true,
  });
}

export function campo(etiqueta, control, ayuda) {
  return h('label', { class: 'campo' }, h('span', {}, etiqueta), control, ayuda && h('small', {}, ayuda));
}

// ---------- Fechas (siempre en hora local del dispositivo) ----------
export function hoyISO() {
  const d = new Date();
  return fechaISO(d);
}
export function fechaISO(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function sumarDias(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return fechaISO(new Date(y, m - 1, d + n));
}
export function fechaLarga(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}
export function ultimoDiaMes(anioMes) {
  const [y, m] = anioMes.split('-').map(Number);
  return fechaISO(new Date(y, m, 0));
}

// ---------- Catálogos de texto ----------
export const ESTADOS = [
  { v: 'presente', t: 'Presente', c: 'verde' },
  { v: 'tardanza', t: 'Tardanza', c: 'amarillo' },
  { v: 'falta', t: 'Falta', c: 'rojo' },
  { v: 'falta_justificada', t: 'Falta justificada', c: 'naranja' },
  { v: 'permiso', t: 'Permiso', c: 'azul' },
  { v: 'descanso', t: 'Descanso', c: 'gris' },
  { v: 'vacaciones', t: 'Vacaciones', c: 'morado' },
  { v: 'descanso_medico', t: 'Descanso médico', c: 'celeste' },
];
export const estadoTexto = (v) => ESTADOS.find((e) => e.v === v)?.t ?? v;
export const estadoColor = (v) => ESTADOS.find((e) => e.v === v)?.c ?? 'gris';
export const TIPO_UNIDAD = { camion: 'Camión', porter: 'Porter' };
export const PUESTO_HABITUAL = { chofer: 'Chofer', auxiliar: 'Auxiliar', ambos: 'Chofer / Auxiliar' };
export const ROL = { administradora: 'Administradora', registradora: 'Registradora' };
export const MAX_AUX = { camion: 2, porter: 1 };

export function insignia(texto, color) {
  return h('span', { class: `insignia insignia-${color}` }, texto);
}
