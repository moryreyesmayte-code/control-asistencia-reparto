# Control de Asistencia de Reparto

Aplicación web en español para registrar la asistencia diaria del personal de reparto por **fecha y unidad**.
Está pensada para usarse en una tablet Android (HONOR Pad X9a, en horizontal o vertical) y en una laptop.

- **Autenticación real** con Supabase Auth (correo y contraseña). **No hay registro público**.
- **Roles**: `administradora` y `registradora`.
- **Camión**: 1 chofer y hasta 2 auxiliares. **Porter**: 1 chofer y 1 auxiliar. La base de datos lo impone, no solo la pantalla.
- **Estados**: Presente, Tardanza (con hora), Falta, Falta justificada, Permiso, Descanso, Vacaciones y Descanso médico.
- **Reportes** diario y mensual (por trabajador), con **exportación CSV** que se abre bien en Excel en español.
- Los datos se guardan **solo en Supabase (PostgreSQL)**. El navegador guarda únicamente el token de sesión y algunas preferencias de vista (por ejemplo, la última fecha elegida). Nunca guarda asistencias.

## Qué puede hacer cada rol

| Acción | Administradora | Registradora |
|---|---|---|
| Ver trabajadores, unidades, registros y reportes | ✅ | ✅ |
| Registrar o corregir asistencia | ✅ cualquier fecha | ✅ solo hoy y hasta 2 días atrás |
| Quitar a una persona de un puesto | ✅ | ✅ dentro de su ventana de 3 días |
| Borrar el registro completo de una unidad | ✅ | ❌ |
| Crear, editar o desactivar trabajadores y unidades | ✅ | ❌ |
| Crear usuarios, cambiar roles y desactivar cuentas | ✅ | ❌ |
| Ver los perfiles de otras usuarias | ✅ | ❌ (solo el suyo) |

Una cuenta **desactivada** no puede ver ni escribir nada, aunque todavía tenga una sesión abierta.

## Estructura

```
supabase/
  migrations/20261221000000_esquema_inicial.sql  ← tablas, RLS, triggers, vista y RPC
  tests/pruebas_rls.sql                          ← pruebas de permisos (terminan en ROLLBACK)
  functions/gestionar-usuarios/index.ts          ← Edge Function: crea usuarios con la clave secreta
  config.toml                                    ← para desarrollo local con Supabase CLI
src/                                             ← interfaz (JavaScript con Vite, sin framework)
docs/capturas/                                   ← capturas en tablet y laptop
```

### Modelo de datos

- `perfiles`: una fila por usuaria (rol y si está activa). La crea un trigger al crear el usuario en Auth.
- `trabajadores`: la lista maestra (nombre, documento, teléfono, puesto habitual y si está activo).
- `unidades`: código, placa y tipo (`camion` o `porter`).
- `asistencias`: un registro por **fecha y unidad** (no puede haber dos para la misma unidad el mismo día).
- `puestos_asignados`: quién ocupó cada puesto (chofer o auxiliar 1 y 2), con su estado, hora de llegada y observación. **Un trabajador no puede estar en dos unidades el mismo día.**
- `v_detalle_asistencia`: vista para los reportes, con `security_invoker`, así que respeta el RLS de quien consulta.
- `guardar_registro_unidad(...)`: función que guarda una unidad completa en una sola transacción. Usa `SECURITY INVOKER`, así que aplica el RLS de quien la llama.

---

## 1. Configurar Supabase (paso a paso)

> Recomendación: crea primero un proyecto de **prueba** en Supabase, haz todas las verificaciones de la sección 2 y, cuando todo pase, repite los pasos en el proyecto definitivo.

### 1.1 Crear el proyecto
1. En <https://supabase.com>, crea un proyecto nuevo. Elige la región más cercana (por ejemplo, São Paulo) y guarda la contraseña de la base de datos en un gestor de contraseñas.

### 1.2 Desactivar el registro público
2. Ve a **Authentication → Sign In / Providers** (en algunas versiones, *Authentication → Settings*).
   - Desactiva **Allow new users to sign up**.
   - En **Email**, puedes desactivar *Confirm email*, porque las cuentas las crea la administradora.
   - Desactiva los proveedores que no uses (Google, magic link, teléfono, etc.).
3. En **Authentication → Policies / Passwords** (si está disponible), sube la longitud mínima de contraseña a 10 caracteres.

### 1.3 Crear las tablas y las políticas
4. Abre **SQL Editor → New query**, pega todo el archivo `supabase/migrations/20261221000000_esquema_inicial.sql` y pulsa **Run**.
   - **Zona horaria**: la regla de «hoy y 2 días atrás» usa `America/Lima`. Si trabajas en otro país, cambia la función `privado.hoy()` antes de ejecutar el script.
   - **Días de edición de la registradora**: están en `privado.dias_edicion_registradora()` (valor 2). Si lo cambias, cambia también `DIAS_EDICION_REGISTRADORA` en `src/vistas/registro.js`, que solo sirve para la interfaz.
   - Con Supabase CLI, el equivalente es `supabase link` y luego `supabase db push`.
5. Comprueba que el esquema `privado` **no** esté en **Project Settings → Data API → Exposed schemas**. Solo debe estar `public`.

### 1.4 Crear la primera administradora
6. Ve a **Authentication → Users → Add user → Create new user**, escribe el correo y una contraseña segura, y marca *Auto Confirm User*.
7. En el **SQL Editor**, ejecuta lo siguiente con tu correo:
   ```sql
   update public.perfiles
   set rol = 'administradora', nombre = 'Tu Nombre'
   where email = 'tu-correo@empresa.com';
   ```
   Desde ese momento, las demás cuentas se crean desde la pantalla **Usuarios** de la app.

### 1.5 Publicar la Edge Function (para crear usuarios desde la app)
La creación de cuentas necesita la clave **secreta** (`service_role`). Esa clave vive solo en el servidor de Supabase, dentro de la Edge Function, y **nunca** llega al navegador.

```bash
npm i -g supabase          # o: npx supabase ...
supabase login
supabase link --project-ref TU_REF_DE_PROYECTO
supabase functions deploy gestionar-usuarios
# Opcional, para que solo tu dominio pueda llamarla:
supabase secrets set ORIGENES_PERMITIDOS="https://tu-app.netlify.app,http://localhost:5173"
```
`SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` ya están disponibles dentro de las funciones. **No** hace falta ponerlos en ningún archivo.

Si no quieres publicar la función, puedes crear las cuentas en **Authentication → Users → Add user**. Se crean como registradoras, y luego cambias el nombre o el rol desde la pantalla **Usuarios**.

### 1.6 Configurar y arrancar la app
```bash
cp .env.example .env.local
# Edita .env.local con:
#   VITE_SUPABASE_URL      = Project Settings → API → Project URL
#   VITE_SUPABASE_ANON_KEY = la clave "anon" o "publishable" (NUNCA la service_role/secret)
npm install
npm run dev          # abre http://localhost:5173
```
- La clave `anon`/`publishable` **puede** estar en el navegador: sin sesión no da acceso a nada, porque el acceso de `anon` está revocado en todas las tablas y además está el RLS.
- Si por error pones la clave secreta, la app **se niega a arrancar** y muestra un aviso. Si eso pasa, rota esa clave en Supabase (**Project Settings → API Keys**).
- `.env.local` está en `.gitignore`.

### 1.7 Publicar para usar en la tablet
```bash
npm run build        # genera la carpeta dist/
```
Sube `dist/` a cualquier hosting estático con **HTTPS** (Netlify, Vercel, Cloudflare Pages, etc.) y define allí las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`. Luego, en **Authentication → URL Configuration**, pon tu dominio como *Site URL*.

En la **HONOR Pad X9a**, abre la URL en Chrome y elige **⋮ → Agregar a pantalla principal**. La app se abre a pantalla completa como si fuera una aplicación instalada.

---

## 2. Probar la base de datos y los permisos ANTES de usar datos reales

### 2.1 Pruebas automáticas de RLS (5 minutos)
1. En el **SQL Editor**, pega todo `supabase/tests/pruebas_rls.sql` y pulsa **Run**.
2. Resultado esperado: una fila con **`TODAS LAS PRUEBAS PASARON`**.
   - El script crea usuarios y datos ficticios, simula ser `anon`, administradora, registradora y una cuenta desactivada (igual que hace la API con el JWT), y al final hace **ROLLBACK**. No deja nada guardado.
   - Si algo falla, verás un error `FALLÓ: ...` que dice exactamente qué permiso quedó mal.

Qué verifica:
- `anon` no puede leer ni escribir ninguna tabla ni la vista.
- Nadie puede volverse administradora usando `user_metadata`.
- La registradora no puede cambiar su propio rol, crear perfiles ni modificar trabajadores o unidades.
- La registradora no puede registrar fechas futuras ni de hace más de 2 días, ni editar o borrar registros antiguos.
- No se acepta un segundo chofer, un tercer auxiliar en un camión, un segundo auxiliar en un Porter, el mismo trabajador en dos unidades el mismo día ni un trabajador inactivo.
- La fecha de un puesto no puede falsearse.
- El guardado atómico (`guardar_registro_unidad`) también respeta la ventana de edición.
- Una cuenta desactivada no ve nada.
- No se puede degradar a la última administradora activa.
- Todas las tablas de `public` tienen RLS activado.

### 2.2 Revisión en el panel de Supabase
- **Advisors → Security Advisor**: no debe aparecer ninguna alerta de «RLS disabled» ni de «Security definer view».
- **Table Editor**: cada tabla debe mostrar la etiqueta *RLS enabled*.
- **Authentication → Sign In / Providers**: *Allow new users to sign up* debe estar **desactivado**.

### 2.3 Comprobar que la API no da acceso sin sesión
Con la URL y la clave pública (no la secreta):
```bash
curl "https://TU-PROYECTO.supabase.co/rest/v1/trabajadores?select=*" \
  -H "apikey: TU_CLAVE_ANON" -H "Authorization: Bearer TU_CLAVE_ANON"
# Esperado: {"code":"42501", ... "permission denied for table trabajadores"}

curl -X POST "https://TU-PROYECTO.supabase.co/auth/v1/signup" \
  -H "apikey: TU_CLAVE_ANON" -H "Content-Type: application/json" \
  -d '{"email":"intruso@ejemplo.com","password":"Intruso12345"}'
# Esperado: error "Signups not allowed for this instance"
```

### 2.4 Prueba manual con la app (con datos ficticios)
1. Como administradora, crea 2 o 3 unidades (al menos un Camión y un Porter) y unos 6 trabajadores ficticios.
2. Desde **Usuarios**, crea una cuenta de registradora de prueba.
3. En otra ventana de incógnito (o en la tablet), entra como registradora y comprueba lo siguiente:
   - No aparece la pestaña **Usuarios**, y no hay botones para crear o editar trabajadores ni unidades.
   - Puede registrar el día de hoy y guardar. Si recarga la página, los datos siguen ahí, porque vienen de la base de datos.
   - Un trabajador ya asignado aparece deshabilitado en las demás unidades.
   - Si retrocede 3 días o más, ve el aviso **Solo lectura**.
4. Como administradora, **desactiva** a la registradora. En su ventana, al recargar debe ver **Cuenta desactivada**.
5. Revisa **Reportes → diario y mensual** y descarga los CSV. Deben abrirse en Excel con tildes correctas y columnas separadas.
6. Cuando todo esté bien, borra los datos de prueba (o usa un proyecto nuevo) y carga la lista real de trabajadores y unidades.

### 2.5 Antes de operar con datos reales
- [ ] Las pruebas de RLS pasaron en el proyecto definitivo.
- [ ] El registro público está desactivado.
- [ ] La clave `service_role`/secret no está en el código, ni en `.env.local`, ni en el hosting (solo en Supabase).
- [ ] Hay al menos **dos** administradoras activas, para no quedarse sin acceso.
- [ ] Copias de seguridad: el plan Free no tiene backups automáticos descargables. Exporta los CSV mensuales o usa `supabase db dump` cada cierto tiempo, o pasa a un plan con backups.
- [ ] La tablet tiene bloqueo de pantalla, y cada persona usa su propia cuenta.

---

## 3. Uso diario
1. **Registro diario**: elige la fecha. Por defecto es hoy.
2. Si las tripulaciones se repiten, pulsa **Copiar asignación del día anterior**. Llena las unidades vacías con las personas del último día registrado, con estado *Presente*.
3. Ajusta el estado de cada persona. Para Presente y Tardanza puedes anotar la hora de llegada.
4. Pulsa **Guardar** en cada unidad o **Guardar todo**. Las tarjetas con cambios pendientes se marcan en amarillo, y la app avisa si intentas salir sin guardar.
5. Si no hay internet, la app muestra un error y **no da nada por guardado**. Cuando vuelva la conexión, pulsa Guardar otra vez.

## 4. Desarrollo local completo (opcional)
Con Docker y Supabase CLI: `supabase start` aplica la migración y la configuración de `config.toml` (con el registro desactivado). Luego ejecuta `supabase functions serve` y apunta `.env.local` a `http://127.0.0.1:54321`.
