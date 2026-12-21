import { supabase, mensajeError } from '../supabase.js';
import {
  h, limpiar, aviso, hoyISO, sumarDias, fechaLarga, ESTADOS, TIPO_UNIDAD, MAX_AUX, insignia, estadoColor,
} from '../ui.js';

// Debe coincidir con privado.dias_edicion_registradora() en la base de datos.
// (La base de datos es quien realmente lo impone; esto solo mejora la interfaz.)
const DIAS_EDICION_REGISTRADORA = 2;

const claveSlot = (puesto, orden) => `${puesto}-${orden}`;

function slotsDeUnidad(u) {
  const s = [{ puesto: 'chofer', orden: 1, etiqueta: 'Chofer' }];
  for (let i = 1; i <= MAX_AUX[u.tipo]; i++)
    s.push({ puesto: 'auxiliar', orden: i, etiqueta: MAX_AUX[u.tipo] > 1 ? `Auxiliar ${i}` : 'Auxiliar' });
  return s;
}

export async function vistaRegistro(cont, estadoApp) {
  const params = new URLSearchParams(location.hash.split('?')[1] ?? '');
  let fecha = params.get('fecha') || sessionStorage.getItem('registro.fecha') || hoyISO();

  let unidades = [];
  let trabajadores = [];
  const trabajadorPorId = new Map();
  /** unidad_id -> borrador {asistenciaId, obs, slots:{clave:{trabajador_id, estado, hora_llegada, observacion}}, sucio, actualizado} */
  let borradores = new Map();

  const puedeEditar = () => {
    if (estadoApp.esAdmin) return true;
    const hoy = hoyISO();
    return fecha <= hoy && fecha >= sumarDias(hoy, -DIAS_EDICION_REGISTRADORA);
  };

  // ---------------- Barra de herramientas ----------------
  const inputFecha = h('input', { type: 'date', value: fecha, 'aria-label': 'Fecha del registro' });
  const etiquetaFecha = h('div', { class: 'fecha-larga' });
  const resumen = h('div', { class: 'resumen-chips' });
  const avisoLectura = h('div', { class: 'banner banner-info', hidden: true });
  const grilla = h('div', { class: 'grilla-unidades' });
  const btnGuardarTodo = h('button', { class: 'btn btn-primario', onclick: guardarTodo, disabled: true }, 'Guardar todo');
  const btnCopiar = h('button', { class: 'btn', onclick: copiarDiaAnterior }, 'Copiar asignación del día anterior');

  inputFecha.addEventListener('change', () => cambiarFecha(inputFecha.value));

  limpiar(
    cont,
    h(
      'section',
      { class: 'tarjeta barra-herramientas' },
      h(
        'div',
        { class: 'selector-fecha' },
        h('button', { class: 'btn btn-icono', 'aria-label': 'Día anterior', onclick: () => cambiarFecha(sumarDias(fecha, -1)) }, '◀'),
        inputFecha,
        h('button', { class: 'btn btn-icono', 'aria-label': 'Día siguiente', onclick: () => cambiarFecha(sumarDias(fecha, 1)) }, '▶'),
        h('button', { class: 'btn', onclick: () => cambiarFecha(hoyISO()) }, 'Hoy'),
      ),
      etiquetaFecha,
      h('div', { class: 'acciones-barra' }, btnCopiar, btnGuardarTodo),
    ),
    avisoLectura,
    resumen,
    grilla,
  );

  async function cambiarFecha(nueva) {
    if (!nueva || nueva === fecha) return;
    if (hayCambios() && !window.confirm('Hay cambios sin guardar. ¿Cambiar de fecha y descartarlos?')) {
      inputFecha.value = fecha;
      return;
    }
    fecha = nueva;
    inputFecha.value = fecha;
    sessionStorage.setItem('registro.fecha', fecha); // solo preferencia de vista, no datos
    await cargar();
  }

  const hayCambios = () => [...borradores.values()].some((b) => b.sucio);
  function marcarCambios() {
    estadoApp.hayCambiosSinGuardar = hayCambios();
    btnGuardarTodo.disabled = !estadoApp.hayCambiosSinGuardar;
    const n = [...borradores.values()].filter((b) => b.sucio).length;
    btnGuardarTodo.textContent = n ? `Guardar todo (${n})` : 'Guardar todo';
  }

  // ---------------- Carga de datos ----------------
  async function cargar() {
    limpiar(grilla, h('p', { class: 'cargando' }, 'Cargando registro…'));
    etiquetaFecha.textContent = fechaLarga(fecha);

    const [rU, rT, rA] = await Promise.all([
      supabase.from('unidades').select('id, codigo, placa, tipo, descripcion, activo').order('codigo'),
      supabase.from('trabajadores').select('id, nombre, documento, puesto_habitual, activo').order('nombre'),
      supabase
        .from('asistencias')
        .select('id, unidad_id, observaciones, actualizado_en, puestos_asignados(id, puesto, orden, trabajador_id, estado, hora_llegada, observacion)')
        .eq('fecha', fecha),
    ]);
    const err = rU.error || rT.error || rA.error;
    if (err) {
      limpiar(grilla, h('p', { class: 'error-form' }, mensajeError(err)));
      return;
    }
    trabajadores = rT.data;
    trabajadorPorId.clear();
    trabajadores.forEach((t) => trabajadorPorId.set(t.id, t));

    const registros = new Map(rA.data.map((a) => [a.unidad_id, a]));
    // Unidades activas + inactivas que tengan registro ese día
    unidades = rU.data.filter((u) => u.activo || registros.has(u.id));

    borradores = new Map();
    for (const u of unidades) borradores.set(u.id, borradorDesdeRegistro(u, registros.get(u.id)));

    const editable = puedeEditar();
    avisoLectura.hidden = editable;
    avisoLectura.textContent = editable
      ? ''
      : `Solo lectura: como registradora puedes registrar o corregir hoy y hasta ${DIAS_EDICION_REGISTRADORA} día(s) atrás. Para otras fechas, pide la corrección a la administradora.`;
    btnCopiar.disabled = !editable;

    dibujar();
  }

  function borradorDesdeRegistro(u, reg) {
    const slots = {};
    for (const s of slotsDeUnidad(u)) slots[claveSlot(s.puesto, s.orden)] = vacio();
    for (const p of reg?.puestos_asignados ?? []) {
      slots[claveSlot(p.puesto, p.orden)] = {
        trabajador_id: p.trabajador_id,
        estado: p.estado,
        hora_llegada: p.hora_llegada ? p.hora_llegada.slice(0, 5) : '',
        observacion: p.observacion ?? '',
      };
    }
    return {
      asistenciaId: reg?.id ?? null,
      obs: reg?.observaciones ?? '',
      slots,
      sucio: false,
      actualizado: reg?.actualizado_en ?? null,
    };
  }
  const vacio = () => ({ trabajador_id: '', estado: 'presente', hora_llegada: '', observacion: '' });

  // ---------------- Dibujo ----------------
  function dibujar() {
    if (!unidades.length) {
      limpiar(grilla, h('div', { class: 'tarjeta' }, h('p', {}, 'No hay unidades activas. ',
        estadoApp.esAdmin ? h('a', { href: '#/unidades' }, 'Registra las unidades') : 'Pide a la administradora que registre las unidades.')));
      dibujarResumen();
      marcarCambios();
      return;
    }
    limpiar(grilla, unidades.map(tarjetaUnidad));
    actualizarOpciones();
    dibujarResumen();
    marcarCambios();
  }

  function tarjetaUnidad(u) {
    const b = borradores.get(u.id);
    const editable = puedeEditar();
    const estadoTarjeta = h('span', { class: 'estado-tarjeta' });
    const btnGuardar = h('button', { class: 'btn btn-primario', disabled: true }, 'Guardar');
    const tarjeta = h('article', { class: 'tarjeta tarjeta-unidad', 'data-unidad': u.id });

    function refrescarEstado() {
      tarjeta.classList.toggle('sucia', b.sucio);
      btnGuardar.disabled = !b.sucio || !editable;
      if (b.sucio) limpiar(estadoTarjeta, insignia('Cambios sin guardar', 'amarillo'));
      else if (b.asistenciaId)
        limpiar(estadoTarjeta, insignia('Guardado', 'verde'),
          b.actualizado && h('small', { class: 'sutil' }, ` ${new Date(b.actualizado).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`));
      else limpiar(estadoTarjeta, insignia('Sin registrar', 'gris'));
    }
    function cambio() {
      b.sucio = true;
      refrescarEstado();
      marcarCambios();
      dibujarResumen();
    }

    btnGuardar.addEventListener('click', async () => {
      btnGuardar.disabled = true;
      btnGuardar.textContent = 'Guardando…';
      const ok = await guardarUnidad(u);
      btnGuardar.textContent = 'Guardar';
      if (ok) aviso(`${u.codigo}: guardado`);
      refrescarEstado();
    });

    const filas = slotsDeUnidad(u).map((s) => filaSlot(u, s, b.slots[claveSlot(s.puesto, s.orden)], editable, cambio));

    const obs = h('textarea', { rows: 2, maxlength: 500, disabled: !editable, placeholder: 'Ruta, incidencias, etc.' });
    obs.value = b.obs;
    obs.addEventListener('input', () => {
      b.obs = obs.value;
      cambio();
    });

    limpiar(
      tarjeta,
      h(
        'header',
        { class: 'cabecera-unidad' },
        h('div', {},
          h('h3', {}, u.codigo),
          h('div', { class: 'sutil chico' }, TIPO_UNIDAD[u.tipo], u.placa ? ` · ${u.placa}` : '', !u.activo ? ' · (inactiva)' : ''),
        ),
        estadoTarjeta,
      ),
      filas,
      h('label', { class: 'campo' }, h('span', {}, 'Observaciones de la unidad'), obs),
      editable && h('div', { class: 'acciones' },
        h('button', {
          class: 'btn btn-chico',
          onclick: () => {
            for (const k of Object.keys(b.slots)) b.slots[k] = vacio();
            b.obs = '';
            tarjeta.replaceWith(tarjetaUnidadMarcada(u));
          },
        }, 'Vaciar'),
        btnGuardar),
    );
    refrescarEstado();
    return tarjeta;
  }

  function tarjetaUnidadMarcada(u) {
    borradores.get(u.id).sucio = true;
    const t = tarjetaUnidad(u);
    queueMicrotask(() => {
      actualizarOpciones();
      marcarCambios();
      dibujarResumen();
    });
    return t;
  }

  function filaSlot(u, s, dato, editable, cambio) {
    const sel = h('select', {
      class: 'sel-trabajador',
      'data-unidad': u.id,
      'data-slot': claveSlot(s.puesto, s.orden),
      'data-puesto': s.puesto,
      disabled: !editable,
      'aria-label': `${s.etiqueta} de ${u.codigo}`,
    });
    const selEstado = h('select', { disabled: !editable || !dato.trabajador_id, 'aria-label': 'Estado' },
      ESTADOS.map((e) => h('option', { value: e.v, selected: e.v === dato.estado }, e.t)));
    const hora = h('input', { type: 'time', value: dato.hora_llegada, disabled: !editable || !dato.trabajador_id || !['presente', 'tardanza'].includes(dato.estado), 'aria-label': 'Hora de llegada' });
    const obs = h('input', { type: 'text', value: dato.observacion, maxlength: 300, placeholder: 'Observación', disabled: !editable || !dato.trabajador_id });
    const fila = h('div', { class: `fila-puesto estado-${estadoColor(dato.estado)}` });

    function pintarEstado() {
      fila.className = `fila-puesto ${dato.trabajador_id ? `estado-${estadoColor(dato.estado)}` : 'vacia'}`;
    }

    sel.addEventListener('change', () => {
      dato.trabajador_id = sel.value;
      if (!sel.value) Object.assign(dato, vacio());
      selEstado.value = dato.estado;
      selEstado.disabled = obs.disabled = !editable || !dato.trabajador_id;
      hora.disabled = !editable || !dato.trabajador_id || !['presente', 'tardanza'].includes(dato.estado);
      pintarEstado();
      actualizarOpciones();
      cambio();
    });
    selEstado.addEventListener('change', () => {
      dato.estado = selEstado.value;
      const conHora = ['presente', 'tardanza'].includes(dato.estado);
      hora.disabled = !editable || !conHora;
      if (!conHora) hora.value = dato.hora_llegada = '';
      pintarEstado();
      cambio();
    });
    hora.addEventListener('change', () => {
      dato.hora_llegada = hora.value;
      cambio();
    });
    obs.addEventListener('input', () => {
      dato.observacion = obs.value;
      cambio();
    });
    pintarEstado();

    limpiar(
      fila,
      h('div', { class: 'puesto-etiqueta' }, s.etiqueta),
      h('div', { class: 'puesto-controles' },
        h('div', { class: 'puesto-principal' }, sel, selEstado),
        h('div', { class: 'puesto-secundario' }, hora, obs)),
    );
    return fila;
  }

  /** Reconstruye las opciones de todos los selectores de trabajador evitando duplicados del día. */
  function actualizarOpciones() {
    const ocupados = new Map(); // trabajador_id -> "CODIGO · Puesto"
    for (const u of unidades) {
      const b = borradores.get(u.id);
      for (const [k, d] of Object.entries(b.slots))
        if (d.trabajador_id) ocupados.set(d.trabajador_id, { unidad: u.id, slot: k, codigo: u.codigo });
    }
    for (const sel of grilla.querySelectorAll('select.sel-trabajador')) {
      const unidadId = sel.dataset.unidad;
      const slot = sel.dataset.slot;
      const puesto = sel.dataset.puesto;
      const actual = borradores.get(unidadId).slots[slot].trabajador_id;

      const opcion = (t) => {
        const oc = ocupados.get(t.id);
        const esteMismo = oc && oc.unidad === unidadId && oc.slot === slot;
        const ocupadoEnOtro = oc && !esteMismo;
        let texto = t.nombre;
        if (!t.activo) texto += ' (inactivo)';
        if (ocupadoEnOtro) texto += ` — en ${oc.codigo}`;
        return h('option', { value: t.id, selected: t.id === actual, disabled: ocupadoEnOtro || (!t.activo && t.id !== actual) }, texto);
      };
      const visibles = trabajadores.filter((t) => t.activo || t.id === actual);
      const afines = visibles.filter((t) => t.puesto_habitual === puesto || t.puesto_habitual === 'ambos');
      const otros = visibles.filter((t) => !afines.includes(t));
      limpiar(
        sel,
        h('option', { value: '' }, '— Sin asignar —'),
        h('optgroup', { label: puesto === 'chofer' ? 'Choferes' : 'Auxiliares' }, afines.map(opcion)),
        otros.length && h('optgroup', { label: 'Otros' }, otros.map(opcion)),
      );
      sel.value = actual || '';
    }
  }

  function dibujarResumen() {
    const conteo = {};
    let asignados = 0;
    let unidadesRegistradas = 0;
    for (const b of borradores.values()) {
      if (b.asistenciaId) unidadesRegistradas++;
      for (const d of Object.values(b.slots)) {
        if (!d.trabajador_id) continue;
        asignados++;
        conteo[d.estado] = (conteo[d.estado] ?? 0) + 1;
      }
    }
    limpiar(
      resumen,
      h('span', { class: 'chip' }, `Unidades registradas: ${unidadesRegistradas}/${unidades.length}`),
      h('span', { class: 'chip' }, `Personas asignadas: ${asignados}`),
      ESTADOS.filter((e) => conteo[e.v]).map((e) => insignia(`${e.t}: ${conteo[e.v]}`, e.c)),
    );
  }

  // ---------------- Guardado ----------------
  async function guardarUnidad(u) {
    const b = borradores.get(u.id);
    const puestos = Object.entries(b.slots)
      .filter(([, d]) => d.trabajador_id)
      .map(([k, d]) => {
        const [puesto, orden] = k.split('-');
        return {
          puesto,
          orden: Number(orden),
          trabajador_id: d.trabajador_id,
          estado: d.estado,
          hora_llegada: d.hora_llegada || null,
          observacion: d.observacion || null,
        };
      });
    if (puestos.length && !puestos.some((p) => p.puesto === 'chofer')) {
      if (!window.confirm(`${u.codigo} no tiene chofer asignado. ¿Guardar de todos modos?`)) return false;
    }
    const { data, error } = await supabase.rpc('guardar_registro_unidad', {
      p_fecha: fecha,
      p_unidad_id: u.id,
      p_observaciones: b.obs,
      p_puestos: puestos,
    });
    if (error) {
      aviso(`${u.codigo}: ${mensajeError(error)}`, 'error');
      return false;
    }
    b.asistenciaId = data;
    b.sucio = false;
    b.actualizado = new Date().toISOString();
    marcarCambios();
    dibujarResumen();
    return true;
  }

  async function guardarTodo() {
    btnGuardarTodo.disabled = true;
    let ok = 0;
    let fallas = 0;
    for (const u of unidades) {
      if (!borradores.get(u.id).sucio) continue;
      (await guardarUnidad(u)) ? ok++ : fallas++;
    }
    dibujar();
    if (fallas) aviso(`Guardadas ${ok} unidad(es). ${fallas} con errores: revísalas.`, 'error');
    else if (ok) aviso(`Guardadas ${ok} unidad(es).`);
  }

  async function copiarDiaAnterior() {
    // Busca el último día con registros en los 14 días previos
    const { data, error } = await supabase
      .from('asistencias')
      .select('fecha, unidad_id, puestos_asignados(puesto, orden, trabajador_id)')
      .lt('fecha', fecha)
      .gte('fecha', sumarDias(fecha, -14))
      .order('fecha', { ascending: false });
    if (error) return aviso(mensajeError(error), 'error');
    if (!data.length) return aviso('No hay registros en los 14 días anteriores.', 'error');
    const ultimaFecha = data[0].fecha;
    const previos = data.filter((a) => a.fecha === ultimaFecha);

    let copiadas = 0;
    const usados = new Set();
    for (const b of borradores.values())
      for (const d of Object.values(b.slots)) if (d.trabajador_id) usados.add(d.trabajador_id);

    for (const a of previos) {
      const b = borradores.get(a.unidad_id);
      if (!b || b.asistenciaId || b.sucio) continue; // no pisar lo ya registrado
      let algo = false;
      for (const p of a.puestos_asignados) {
        const k = claveSlot(p.puesto, p.orden);
        const t = trabajadorPorId.get(p.trabajador_id);
        if (!b.slots[k] || !t?.activo || usados.has(p.trabajador_id)) continue;
        b.slots[k] = { ...vacio(), trabajador_id: p.trabajador_id };
        usados.add(p.trabajador_id);
        algo = true;
      }
      if (algo) {
        b.sucio = true;
        copiadas++;
      }
    }
    dibujar();
    aviso(copiadas
      ? `Se copiaron ${copiadas} unidad(es) del ${fechaLarga(ultimaFecha)}. Revisa los estados y pulsa Guardar.`
      : 'No había unidades vacías para copiar.');
  }

  await cargar();
}
