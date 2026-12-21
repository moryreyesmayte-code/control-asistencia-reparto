-- Variante de pruebas_rls.sql para ejecutarse dentro de un bloque DO (por ejemplo, descargada con la extensión http).
-- Termina con un error a propósito que dice TODAS LAS PRUEBAS PASARON: así se deshace todo y no quedan datos de prueba.
-- =====================================================================
--  PRUEBAS DE SEGURIDAD (RLS y reglas de negocio)
--
--  Cómo usar: pega TODO este archivo en Supabase > SQL Editor y ejecútalo
--  en un proyecto de PRUEBA (o en tu proyecto antes de cargar datos reales).
--
--  * Todo corre dentro de una transacción que termina en ROLLBACK:
--    no deja usuarios ni datos creados.
--  * Si alguna prueba falla verás un error "FALLÓ: ...". Si todo va bien,
--    el resultado final es la fila "TODAS LAS PRUEBAS PASARON".
--  * Simula usuarios cambiando de rol (anon / authenticated) y fijando el
--    JWT con request.jwt.claims, igual que hace la API de Supabase.
-- =====================================================================

-- ---------- Usuarios de prueba (se crean sus perfiles por el trigger) ----------
insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-4000-a000-000000000001', 'admin.prueba@ejemplo.test',  '{"rol":"administradora","nombre":"Admin Prueba"}'),
  ('00000000-0000-4000-a000-000000000002', 'reg.prueba@ejemplo.test',    '{"rol":"registradora","nombre":"Reg Prueba"}'),
  ('00000000-0000-4000-a000-000000000003', 'inactiva.prueba@ejemplo.test','{"rol":"registradora"}'),
  -- Intenta auto-asignarse admin vía user_metadata: debe quedar como registradora
  ('00000000-0000-4000-a000-000000000004', 'trampa.prueba@ejemplo.test', '{}');
update auth.users set raw_user_meta_data = '{"rol":"administradora"}'
  where id = '00000000-0000-4000-a000-000000000004';

do $$ begin
  if (select count(*) from public.perfiles where id::text like '00000000-0000-4000-a000-%') <> 4 then
    raise exception 'FALLÓ: el trigger no creó los 4 perfiles';
  end if;
  if (select rol from public.perfiles where id = '00000000-0000-4000-a000-000000000004') <> 'registradora' then
    raise exception 'FALLÓ: user_metadata permitió escalar a administradora';
  end if;
end $$;

-- La cuenta 3 queda desactivada
update public.perfiles set activo = false where id = '00000000-0000-4000-a000-000000000003';

-- =====================================================================
-- 1) ANON (sin sesión): no debe ver ni escribir nada
-- =====================================================================
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare t text;
begin
  foreach t in array array['perfiles','trabajadores','unidades','asistencias','puestos_asignados','v_detalle_asistencia'] loop
    begin
      execute format('select count(*) from public.%I', t);
      raise exception 'FALLÓ: anon pudo leer %', t;
    exception when insufficient_privilege then null;  -- esperado
    end;
  end loop;
  begin
    insert into public.trabajadores (nombre) values ('Intruso');
    raise exception 'FALLÓ: anon pudo insertar trabajadores';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- =====================================================================
-- 2) ADMINISTRADORA: carga datos maestros
-- =====================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-000000000001","role":"authenticated"}', true);

do $$ begin
  insert into public.trabajadores (id, nombre, documento, puesto_habitual) values
    ('10000000-0000-4000-a000-000000000001', 'Chofer Uno',  'P-0001', 'chofer'),
    ('10000000-0000-4000-a000-000000000002', 'Chofer Dos',  'P-0002', 'chofer'),
    ('10000000-0000-4000-a000-000000000003', 'Aux Uno',     'P-0003', 'auxiliar'),
    ('10000000-0000-4000-a000-000000000004', 'Aux Dos',     'P-0004', 'auxiliar'),
    ('10000000-0000-4000-a000-000000000005', 'Aux Tres',    'P-0005', 'auxiliar');
  insert into public.trabajadores (id, nombre, activo) values
    ('10000000-0000-4000-a000-000000000009', 'Inactivo', false);
  insert into public.unidades (id, codigo, tipo) values
    ('20000000-0000-4000-a000-000000000001', 'PRUEBA-CAM-1', 'camion'),
    ('20000000-0000-4000-a000-000000000002', 'PRUEBA-POR-1', 'porter');

  if (select count(*) from public.perfiles) < 4 then
    raise exception 'FALLÓ: la administradora no ve todos los perfiles';
  end if;
end $$;

-- La administradora no puede quitarse el rol si es la única admin activa
-- (en un proyecto con otras admins reales esta prueba se omite sola).
do $$ begin
  if (select count(*) from public.perfiles where rol = 'administradora' and activo) = 1 then
    begin
      update public.perfiles set rol = 'registradora'
        where id = '00000000-0000-4000-a000-000000000001';
      raise exception 'FALLÓ: se pudo degradar a la última administradora';
    exception when raise_exception then
      if sqlerrm like 'FALLÓ%' then raise; end if;
    end;
  end if;
end $$;

-- Puede registrar fechas antiguas (sin límite de ventana)
do $$ begin
  insert into public.asistencias (fecha, unidad_id)
  values (privado.hoy() - 30, '20000000-0000-4000-a000-000000000001');
end $$;
reset role;

-- =====================================================================
-- 3) REGISTRADORA
-- =====================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-000000000002","role":"authenticated"}', true);

do $$
declare n int; v_cam uuid; v_por uuid;
begin
  -- Lectura de catálogos: sí
  select count(*) into n from public.trabajadores where documento like 'P-000%';
  if n <> 5 then raise exception 'FALLÓ: la registradora no ve trabajadores (%).', n; end if;

  -- Solo ve su propio perfil
  select count(*) into n from public.perfiles;
  if n <> 1 then raise exception 'FALLÓ: la registradora ve % perfiles', n; end if;

  -- No puede escalar su rol (UPDATE filtrado por RLS = 0 filas)
  update public.perfiles set rol = 'administradora'
    where id = '00000000-0000-4000-a000-000000000002';
  if (select rol from public.perfiles where id = '00000000-0000-4000-a000-000000000002') <> 'registradora' then
    raise exception 'FALLÓ: la registradora se cambió el rol';
  end if;

  -- No puede crear perfiles
  begin
    insert into public.perfiles (id, rol) values (gen_random_uuid(), 'administradora');
    raise exception 'FALLÓ: la registradora insertó un perfil';
  exception when insufficient_privilege or foreign_key_violation then null;
  end;

  -- No puede crear/modificar/borrar catálogos
  begin
    insert into public.trabajadores (nombre) values ('No permitido');
    raise exception 'FALLÓ: la registradora creó un trabajador';
  exception when insufficient_privilege then null;
  end;
  update public.unidades set codigo = 'HACKEADO' where id = '20000000-0000-4000-a000-000000000001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLÓ: la registradora modificó una unidad'; end if;
  delete from public.trabajadores where id = '10000000-0000-4000-a000-000000000001';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLÓ: la registradora borró un trabajador'; end if;

  -- Registro de HOY: permitido
  insert into public.asistencias (fecha, unidad_id)
    values (privado.hoy(), '20000000-0000-4000-a000-000000000001') returning id into v_cam;
  insert into public.asistencias (fecha, unidad_id)
    values (privado.hoy(), '20000000-0000-4000-a000-000000000002') returning id into v_por;

  insert into public.puestos_asignados (asistencia_id, fecha, puesto, orden, trabajador_id, estado) values
    (v_cam, privado.hoy(), 'chofer',   1, '10000000-0000-4000-a000-000000000001', 'presente'),
    (v_cam, privado.hoy(), 'auxiliar', 1, '10000000-0000-4000-a000-000000000003', 'tardanza'),
    (v_cam, privado.hoy(), 'auxiliar', 2, '10000000-0000-4000-a000-000000000004', 'presente'),
    (v_por, privado.hoy(), 'chofer',   1, '10000000-0000-4000-a000-000000000002', 'presente');

  -- Camión: segundo chofer → rechazado
  begin
    insert into public.puestos_asignados (asistencia_id, fecha, puesto, orden, trabajador_id)
      values (v_cam, privado.hoy(), 'chofer', 1, '10000000-0000-4000-a000-000000000005');
    raise exception 'FALLÓ: se aceptó un segundo chofer';
  exception when unique_violation then null;
  end;

  -- Camión: tercer auxiliar → rechazado
  begin
    insert into public.puestos_asignados (asistencia_id, fecha, puesto, orden, trabajador_id)
      values (v_cam, privado.hoy(), 'auxiliar', 3, '10000000-0000-4000-a000-000000000005');
    raise exception 'FALLÓ: se aceptó un tercer auxiliar';
  exception when check_violation or raise_exception then
    if sqlerrm like 'FALLÓ%' then raise; end if;
  end;

  -- Porter: segundo auxiliar → rechazado
  insert into public.puestos_asignados (asistencia_id, fecha, puesto, orden, trabajador_id)
    values (v_por, privado.hoy(), 'auxiliar', 1, '10000000-0000-4000-a000-000000000005');
  begin
    insert into public.puestos_asignados (asistencia_id, fecha, puesto, orden, trabajador_id)
      values (v_por, privado.hoy(), 'auxiliar', 2, '10000000-0000-4000-a000-000000000009');
    raise exception 'FALLÓ: Porter aceptó dos auxiliares';
  exception when raise_exception then
    if sqlerrm like 'FALLÓ%' then raise; end if;
  end;

  -- Mismo trabajador en dos unidades el mismo día → rechazado
  begin
    update public.puestos_asignados set trabajador_id = '10000000-0000-4000-a000-000000000001'
      where asistencia_id = v_por and puesto = 'chofer';
    raise exception 'FALLÓ: un trabajador quedó en dos unidades el mismo día';
  exception when unique_violation then null;
  end;

  -- Trabajador inactivo → rechazado
  begin
    update public.puestos_asignados set trabajador_id = '10000000-0000-4000-a000-000000000009'
      where asistencia_id = v_por and puesto = 'auxiliar';
    raise exception 'FALLÓ: se asignó un trabajador inactivo';
  exception when raise_exception then
    if sqlerrm like 'FALLÓ%' then raise; end if;
  end;

  -- La fecha del puesto siempre es la del registro (no se puede falsear)
  update public.puestos_asignados set fecha = privado.hoy() - 1
    where asistencia_id = v_cam and puesto = 'chofer';
  if exists (select 1 from public.puestos_asignados where asistencia_id = v_cam and fecha <> privado.hoy()) then
    raise exception 'FALLÓ: fecha incoherente en puestos';
  end if;

  -- Fuera de su ventana (hace 10 días / mañana) → rechazado por RLS
  begin
    insert into public.asistencias (fecha, unidad_id)
      values (privado.hoy() - 10, '20000000-0000-4000-a000-000000000002');
    raise exception 'FALLÓ: registradora creó un registro de hace 10 días';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.asistencias (fecha, unidad_id)
      values (privado.hoy() + 1, '20000000-0000-4000-a000-000000000002');
    raise exception 'FALLÓ: registradora creó un registro futuro';
  exception when insufficient_privilege then null;
  end;

  -- No puede modificar el registro antiguo creado por la admin
  update public.asistencias set observaciones = 'cambio'
    where fecha = privado.hoy() - 30;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLÓ: registradora editó un registro antiguo'; end if;

  -- No puede borrar registros de unidad (solo la admin)
  delete from public.asistencias where id = v_cam;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALLÓ: registradora borró un registro de unidad'; end if;

  -- Sí puede corregir (quitar) un puesto de hoy
  delete from public.puestos_asignados where asistencia_id = v_por and puesto = 'auxiliar';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALLÓ: registradora no pudo corregir un puesto de hoy'; end if;

  -- Guardado atómico vía RPC: intercambiar chofer y auxiliar del camión
  perform public.guardar_registro_unidad(privado.hoy(), '20000000-0000-4000-a000-000000000001', 'ok',
    jsonb_build_array(
      jsonb_build_object('puesto','chofer','orden',1,'trabajador_id','10000000-0000-4000-a000-000000000003','estado','presente'),
      jsonb_build_object('puesto','auxiliar','orden',1,'trabajador_id','10000000-0000-4000-a000-000000000001','estado','tardanza','hora_llegada','08:15'),
      jsonb_build_object('puesto','auxiliar','orden',2,'trabajador_id','10000000-0000-4000-a000-000000000004','estado','falta')));
  if (select trabajador_id from public.puestos_asignados where asistencia_id = v_cam and puesto = 'chofer')
     <> '10000000-0000-4000-a000-000000000003' then
    raise exception 'FALLÓ: el RPC no intercambió los puestos';
  end if;
  -- RPC fuera de ventana → rechazado
  begin
    perform public.guardar_registro_unidad(privado.hoy() - 30, '20000000-0000-4000-a000-000000000001', 'x', '[]'::jsonb);
    raise exception 'FALLÓ: el RPC permitió editar una fecha antigua';
  exception when insufficient_privilege then null;
  end;

  -- La vista de reportes funciona para ella
  select count(*) into n from public.v_detalle_asistencia where fecha = privado.hoy();
  if n < 4 then raise exception 'FALLÓ: la vista de reportes devolvió % filas', n; end if;

  -- No puede llamar funciones internas de otro modo que no sean las de lectura
  begin
    perform privado.crear_perfil_nuevo_usuario();
    raise exception 'FALLÓ: pudo ejecutar la función del trigger';
  exception when feature_not_supported or insufficient_privilege or undefined_function then null;
  end;
end $$;
reset role;

-- =====================================================================
-- 4) USUARIA DESACTIVADA: no ve ni escribe nada
-- =====================================================================
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-a000-000000000003","role":"authenticated"}', true);

do $$
declare n int;
begin
  select count(*) into n from public.trabajadores;
  if n <> 0 then raise exception 'FALLÓ: usuaria inactiva ve trabajadores'; end if;
  select count(*) into n from public.asistencias;
  if n <> 0 then raise exception 'FALLÓ: usuaria inactiva ve asistencias'; end if;
  begin
    insert into public.asistencias (fecha, unidad_id)
      values (privado.hoy(), '20000000-0000-4000-a000-000000000002');
    raise exception 'FALLÓ: usuaria inactiva registró asistencia';
  exception when insufficient_privilege or unique_violation then null;
  end;
end $$;
reset role;

-- =====================================================================
-- 5) Comprobación estructural: todas las tablas de public tienen RLS
-- =====================================================================
do $$
declare r record;
begin
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
  loop
    raise exception 'FALLÓ: la tabla public.% no tiene RLS activado', r.relname;
  end loop;
end $$;

do $$ begin raise exception 'TODAS LAS PRUEBAS PASARON (este mensaje en rojo es el resultado esperado: se deshace todo para no dejar datos de prueba)'; end $$;
