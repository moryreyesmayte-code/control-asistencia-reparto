-- =====================================================================
--  Control de Asistencia de Reparto — esquema inicial
--  Ejecutar completo en: Supabase Dashboard > SQL Editor  (o `supabase db push`)
--
--  Tablas expuestas (schema public), todas con RLS:
--    perfiles, trabajadores, unidades, asistencias, puestos_asignados
--  Funciones auxiliares de seguridad en schema "privado" (NO expuesto por la API).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Tipos
-- ---------------------------------------------------------------------
create type public.rol_usuario     as enum ('administradora', 'registradora');
create type public.tipo_unidad     as enum ('camion', 'porter');
create type public.tipo_puesto     as enum ('chofer', 'auxiliar');
create type public.puesto_habitual as enum ('chofer', 'auxiliar', 'ambos');
create type public.estado_asistencia as enum (
  'presente',
  'tardanza',
  'falta',
  'falta_justificada',
  'permiso',
  'descanso',
  'vacaciones',
  'descanso_medico'
);

-- ---------------------------------------------------------------------
-- 1. Schema privado (no se agrega a "Exposed schemas" de la API)
-- ---------------------------------------------------------------------
create schema if not exists privado;
revoke all on schema privado from public, anon;
grant usage on schema privado to authenticated;

-- Zona horaria de la operación. Cámbiala si no estás en Perú
-- (ej.: 'America/Mexico_City', 'America/Bogota', 'America/Santiago').
create or replace function privado.hoy()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Lima')::date;
$$;

-- Días hacia atrás que una registradora puede crear/corregir.
-- 0 = solo hoy; 2 = hoy, ayer y anteayer. La administradora no tiene límite.
create or replace function privado.dias_edicion_registradora()
returns integer
language sql
immutable
set search_path = ''
as $$ select 2 $$;

-- ---------------------------------------------------------------------
-- 2. Perfiles (1 a 1 con auth.users)
-- ---------------------------------------------------------------------
create table public.perfiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  nombre      text not null default '' check (char_length(nombre) <= 120),
  email       text,
  rol         public.rol_usuario not null default 'registradora',
  activo      boolean not null default true,
  creado_en   timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
comment on table public.perfiles is 'Perfil y rol de cada usuaria del sistema.';

-- Funciones de autorización. SECURITY DEFINER para poder leer perfiles sin
-- recursión de RLS; search_path vacío para evitar secuestro de objetos.
create or replace function privado.rol_actual()
returns public.rol_usuario
language sql
stable
security definer
set search_path = ''
as $$
  select p.rol
  from public.perfiles p
  where p.id = auth.uid() and p.activo
$$;

create or replace function privado.es_activo()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.perfiles p where p.id = auth.uid() and p.activo)
$$;

create or replace function privado.es_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(privado.rol_actual() = 'administradora', false)
$$;

create or replace function privado.fecha_editable(p_fecha date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when privado.es_admin() then true
    when privado.rol_actual() = 'registradora' then
      p_fecha between privado.hoy() - privado.dias_edicion_registradora() and privado.hoy()
    else false
  end
$$;

revoke all on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;

-- Crear el perfil automáticamente al crear un usuario en Auth.
-- El rol se toma de raw_APP_meta_data (solo la service_role/Dashboard puede
-- escribirlo); nunca de user_metadata, que el propio usuario puede modificar.
create or replace function privado.crear_perfil_nuevo_usuario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rol public.rol_usuario := 'registradora';
begin
  if new.raw_app_meta_data ? 'rol'
     and new.raw_app_meta_data ->> 'rol' in ('administradora', 'registradora') then
    v_rol := (new.raw_app_meta_data ->> 'rol')::public.rol_usuario;
  end if;

  insert into public.perfiles (id, nombre, email, rol)
  values (
    new.id,
    coalesce(new.raw_app_meta_data ->> 'nombre', split_part(new.email, '@', 1), ''),
    new.email,
    v_rol
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger al_crear_usuario
  after insert on auth.users
  for each row execute function privado.crear_perfil_nuevo_usuario();

-- Evitar que la última administradora activa se quite el rol o se desactive.
create or replace function privado.proteger_ultima_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.rol = 'administradora' and old.activo
     and (new.rol <> 'administradora' or not new.activo) then
    if not exists (
      select 1 from public.perfiles
      where id <> old.id and rol = 'administradora' and activo
    ) then
      raise exception 'No se puede quitar el rol o desactivar a la última administradora activa.';
    end if;
  end if;
  new.actualizado_en := now();
  return new;
end;
$$;

create trigger perfiles_proteger_admin
  before update on public.perfiles
  for each row execute function privado.proteger_ultima_admin();

-- ---------------------------------------------------------------------
-- 3. Lista maestra de trabajadores
-- ---------------------------------------------------------------------
create table public.trabajadores (
  id          uuid primary key default gen_random_uuid(),
  nombre      text not null check (char_length(trim(nombre)) between 2 and 120),
  documento   text check (documento is null or char_length(documento) <= 20),
  telefono    text check (telefono is null or char_length(telefono) <= 20),
  puesto_habitual public.puesto_habitual not null default 'ambos',
  activo      boolean not null default true,
  notas       text check (notas is null or char_length(notas) <= 500),
  creado_en   timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create unique index trabajadores_documento_unico
  on public.trabajadores (documento) where documento is not null and documento <> '';

-- ---------------------------------------------------------------------
-- 4. Unidades (camiones y Porter)
-- ---------------------------------------------------------------------
create table public.unidades (
  id          uuid primary key default gen_random_uuid(),
  codigo      text not null unique check (char_length(trim(codigo)) between 1 and 30),
  placa       text check (placa is null or char_length(placa) <= 15),
  tipo        public.tipo_unidad not null,
  descripcion text check (descripcion is null or char_length(descripcion) <= 200),
  activo      boolean not null default true,
  creado_en   timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- Capacidad de auxiliares por tipo de unidad: camión 2, Porter 1.
create or replace function public.max_auxiliares(p_tipo public.tipo_unidad)
returns integer
language sql
immutable
set search_path = ''
as $$ select case p_tipo when 'camion' then 2 when 'porter' then 1 end $$;

-- ---------------------------------------------------------------------
-- 5. Asistencias: un registro por fecha y unidad
-- ---------------------------------------------------------------------
create table public.asistencias (
  id            uuid primary key default gen_random_uuid(),
  fecha         date not null,
  unidad_id     uuid not null references public.unidades (id) on delete restrict,
  observaciones text check (observaciones is null or char_length(observaciones) <= 500),
  registrado_por  uuid references public.perfiles (id) on delete set null default auth.uid(),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en       timestamptz not null default now(),
  actualizado_en  timestamptz not null default now(),
  constraint asistencias_fecha_unidad_unica unique (fecha, unidad_id)
);
create index asistencias_fecha_idx on public.asistencias (fecha);

-- ---------------------------------------------------------------------
-- 6. Puestos asignados: quién ocupó cada puesto de la unidad ese día
-- ---------------------------------------------------------------------
create table public.puestos_asignados (
  id             uuid primary key default gen_random_uuid(),
  asistencia_id  uuid not null references public.asistencias (id) on delete cascade,
  fecha          date not null,          -- copiada de asistencias por trigger
  puesto         public.tipo_puesto not null,
  orden          smallint not null default 1,
  trabajador_id  uuid not null references public.trabajadores (id) on delete restrict,
  estado         public.estado_asistencia not null default 'presente',
  hora_llegada   time,
  observacion    text check (observacion is null or char_length(observacion) <= 300),
  actualizado_por uuid references public.perfiles (id) on delete set null default auth.uid(),
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint puestos_orden_valido check (
    (puesto = 'chofer' and orden = 1) or (puesto = 'auxiliar' and orden between 1 and 2)
  ),
  -- Un solo chofer y hasta dos auxiliares por registro
  constraint puestos_unico_por_registro unique (asistencia_id, puesto, orden),
  -- Un trabajador no puede estar en dos unidades el mismo día
  constraint trabajador_unico_por_fecha unique (fecha, trabajador_id)
);
create index puestos_trabajador_fecha_idx on public.puestos_asignados (trabajador_id, fecha);

-- Validaciones de negocio (capacidad Porter, fecha coherente, trabajador activo)
create or replace function privado.validar_puesto()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fecha date;
  v_tipo  public.tipo_unidad;
  v_activo boolean;
begin
  select a.fecha, u.tipo into v_fecha, v_tipo
  from public.asistencias a
  join public.unidades u on u.id = a.unidad_id
  where a.id = new.asistencia_id;

  if v_fecha is null then
    raise exception 'El registro de asistencia no existe.';
  end if;

  new.fecha := v_fecha;  -- siempre la del registro padre

  if new.puesto = 'auxiliar' and new.orden > public.max_auxiliares(v_tipo) then
    raise exception 'Una unidad tipo % admite como máximo % auxiliar(es).',
      v_tipo, public.max_auxiliares(v_tipo);
  end if;

  if tg_op = 'INSERT' or new.trabajador_id is distinct from old.trabajador_id then
    select t.activo into v_activo from public.trabajadores t where t.id = new.trabajador_id;
    if not coalesce(v_activo, false) then
      raise exception 'El trabajador está inactivo o no existe.';
    end if;
  end if;

  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  return new;
end;
$$;

create trigger puestos_validar
  before insert or update on public.puestos_asignados
  for each row execute function privado.validar_puesto();

-- Registro: no permitir cambiar la fecha/unidad de un registro con puestos,
-- y mantener auditoría.
create or replace function privado.antes_de_guardar_asistencia()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.fecha <> old.fecha or new.unidad_id <> old.unidad_id then
      raise exception 'No se puede cambiar la fecha o la unidad de un registro. Elimínalo y créalo de nuevo.';
    end if;
    new.registrado_por := old.registrado_por;
    new.creado_en := old.creado_en;
  else
    new.registrado_por := coalesce(auth.uid(), new.registrado_por);
  end if;
  new.actualizado_por := coalesce(auth.uid(), new.actualizado_por);
  new.actualizado_en := now();
  return new;
end;
$$;

create trigger asistencias_auditoria
  before insert or update on public.asistencias
  for each row execute function privado.antes_de_guardar_asistencia();

-- actualizado_en genérico
create or replace function privado.tocar_actualizado_en()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.actualizado_en := now();
  return new;
end;
$$;

create trigger trabajadores_actualizado before update on public.trabajadores
  for each row execute function privado.tocar_actualizado_en();
create trigger unidades_actualizado before update on public.unidades
  for each row execute function privado.tocar_actualizado_en();

-- ---------------------------------------------------------------------
-- 7. Vista para reportes (respeta RLS del usuario que consulta)
-- ---------------------------------------------------------------------
create view public.v_detalle_asistencia
with (security_invoker = true)
as
select
  p.id            as puesto_id,
  p.fecha,
  u.codigo        as unidad_codigo,
  u.placa         as unidad_placa,
  u.tipo          as unidad_tipo,
  p.puesto,
  p.orden,
  t.id            as trabajador_id,
  t.nombre        as trabajador_nombre,
  t.documento     as trabajador_documento,
  p.estado,
  p.hora_llegada,
  p.observacion,
  a.observaciones as observaciones_unidad,
  p.actualizado_en
from public.puestos_asignados p
join public.asistencias a  on a.id = p.asistencia_id
join public.unidades u     on u.id = a.unidad_id
join public.trabajadores t on t.id = p.trabajador_id;

-- ---------------------------------------------------------------------
-- 8. Privilegios: anon NO tiene acceso a nada
-- ---------------------------------------------------------------------
revoke all on public.perfiles, public.trabajadores, public.unidades,
              public.asistencias, public.puestos_asignados,
              public.v_detalle_asistencia
  from anon, public;

grant select, update            on public.perfiles          to authenticated;
grant select, insert, update, delete on public.trabajadores  to authenticated;
grant select, insert, update, delete on public.unidades      to authenticated;
grant select, insert, update, delete on public.asistencias   to authenticated;
grant select, insert, update, delete on public.puestos_asignados to authenticated;
grant select                    on public.v_detalle_asistencia to authenticated;

-- Las columnas sensibles del perfil solo se cambian vía políticas de admin;
-- además restringimos qué columnas acepta UPDATE.
revoke update on public.perfiles from authenticated;
grant update (nombre, rol, activo) on public.perfiles to authenticated;

revoke execute on function public.max_auxiliares(public.tipo_unidad) from anon, public;
grant execute on function public.max_auxiliares(public.tipo_unidad) to authenticated;

-- ---------------------------------------------------------------------
-- 9. Row Level Security
-- ---------------------------------------------------------------------
alter table public.perfiles          enable row level security;
alter table public.trabajadores      enable row level security;
alter table public.unidades          enable row level security;
alter table public.asistencias       enable row level security;
alter table public.puestos_asignados enable row level security;

-- PERFILES ---------------------------------------------------------------
-- Cada usuaria ve su propio perfil; la administradora ve todos.
create policy perfiles_select on public.perfiles
  for select to authenticated
  using (id = (select auth.uid()) or (select privado.es_admin()));

-- Solo la administradora modifica perfiles (rol, activo, nombre).
create policy perfiles_update_admin on public.perfiles
  for update to authenticated
  using ((select privado.es_admin()))
  with check ((select privado.es_admin()));
-- Sin políticas de INSERT/DELETE: los perfiles los crea el trigger de Auth
-- y se borran en cascada al eliminar el usuario desde Auth.

-- TRABAJADORES -----------------------------------------------------------
create policy trabajadores_select on public.trabajadores
  for select to authenticated
  using ((select privado.es_activo()));

create policy trabajadores_insert_admin on public.trabajadores
  for insert to authenticated
  with check ((select privado.es_admin()));

create policy trabajadores_update_admin on public.trabajadores
  for update to authenticated
  using ((select privado.es_admin()))
  with check ((select privado.es_admin()));

create policy trabajadores_delete_admin on public.trabajadores
  for delete to authenticated
  using ((select privado.es_admin()));

-- UNIDADES ---------------------------------------------------------------
create policy unidades_select on public.unidades
  for select to authenticated
  using ((select privado.es_activo()));

create policy unidades_insert_admin on public.unidades
  for insert to authenticated
  with check ((select privado.es_admin()));

create policy unidades_update_admin on public.unidades
  for update to authenticated
  using ((select privado.es_admin()))
  with check ((select privado.es_admin()));

create policy unidades_delete_admin on public.unidades
  for delete to authenticated
  using ((select privado.es_admin()));

-- ASISTENCIAS ------------------------------------------------------------
-- Lectura: cualquier usuaria activa. Escritura: dentro de la ventana permitida.
create policy asistencias_select on public.asistencias
  for select to authenticated
  using ((select privado.es_activo()));

create policy asistencias_insert on public.asistencias
  for insert to authenticated
  with check (privado.fecha_editable(fecha));

create policy asistencias_update on public.asistencias
  for update to authenticated
  using (privado.fecha_editable(fecha))
  with check (privado.fecha_editable(fecha));

create policy asistencias_delete_admin on public.asistencias
  for delete to authenticated
  using ((select privado.es_admin()));

-- PUESTOS ASIGNADOS ------------------------------------------------------
create policy puestos_select on public.puestos_asignados
  for select to authenticated
  using ((select privado.es_activo()));

create policy puestos_insert on public.puestos_asignados
  for insert to authenticated
  with check (
    privado.fecha_editable(fecha)
    and exists (
      select 1 from public.asistencias a
      where a.id = asistencia_id and privado.fecha_editable(a.fecha)
    )
  );

create policy puestos_update on public.puestos_asignados
  for update to authenticated
  using (privado.fecha_editable(fecha))
  with check (privado.fecha_editable(fecha));

-- La registradora puede quitar a alguien de un puesto (corrección) dentro de
-- su ventana de edición; la administradora siempre.
create policy puestos_delete on public.puestos_asignados
  for delete to authenticated
  using (privado.fecha_editable(fecha));

-- ---------------------------------------------------------------------
-- 10. Guardado atómico de una unidad en una fecha (usado por la app)
--     SECURITY INVOKER: se ejecuta con los permisos de quien llama, así que
--     todas las políticas RLS de arriba se aplican igual.
-- ---------------------------------------------------------------------
create or replace function public.guardar_registro_unidad(
  p_fecha date,
  p_unidad_id uuid,
  p_observaciones text,
  p_puestos jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_p  jsonb;
begin
  if p_puestos is null or jsonb_typeof(p_puestos) <> 'array' then
    raise exception 'Formato de puestos inválido.';
  end if;
  if jsonb_array_length(p_puestos) > 3 then
    raise exception 'Una unidad tiene como máximo 3 puestos.';
  end if;

  insert into public.asistencias (fecha, unidad_id, observaciones)
  values (p_fecha, p_unidad_id, nullif(trim(p_observaciones), ''))
  on conflict (fecha, unidad_id)
    do update set observaciones = excluded.observaciones
  returning id into v_id;

  -- Quitar puestos que quedaron vacíos o cambiaron de trabajador
  delete from public.puestos_asignados pa
  where pa.asistencia_id = v_id
    and not exists (
      select 1 from jsonb_array_elements(p_puestos) e
      where e ->> 'puesto' = pa.puesto::text
        and (e ->> 'orden')::smallint = pa.orden
        and (e ->> 'trabajador_id')::uuid = pa.trabajador_id
    );

  for v_p in select value from jsonb_array_elements(p_puestos) loop
    insert into public.puestos_asignados
      (asistencia_id, fecha, puesto, orden, trabajador_id, estado, hora_llegada, observacion)
    values (
      v_id,
      p_fecha,
      (v_p ->> 'puesto')::public.tipo_puesto,
      (v_p ->> 'orden')::smallint,
      (v_p ->> 'trabajador_id')::uuid,
      coalesce(nullif(v_p ->> 'estado', ''), 'presente')::public.estado_asistencia,
      nullif(v_p ->> 'hora_llegada', '')::time,
      nullif(trim(v_p ->> 'observacion'), '')
    )
    on conflict (asistencia_id, puesto, orden) do update
      set estado       = excluded.estado,
          hora_llegada = excluded.hora_llegada,
          observacion  = excluded.observacion;
  end loop;

  return v_id;
end;
$$;

revoke all on function public.guardar_registro_unidad(date, uuid, text, jsonb) from public, anon;
grant execute on function public.guardar_registro_unidad(date, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- 11. Permisos finales de las funciones internas (ninguna para anon)
-- ---------------------------------------------------------------------
revoke all on all functions in schema privado from public, anon;
grant execute on all functions in schema privado to authenticated;
