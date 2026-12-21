// Edge Function: gestionar-usuarios
// Permite a una ADMINISTRADORA activa crear cuentas (el registro público está
// desactivado) y restablecer contraseñas.
//
// La clave service_role SOLO existe aquí, en el servidor de Supabase
// (variable SUPABASE_SERVICE_ROLE_KEY que Supabase inyecta automáticamente).
// Nunca se envía al navegador ni se guarda en el repositorio.
//
// Despliegue:  supabase functions deploy gestionar-usuarios
// Variable opcional: ORIGENES_PERMITIDOS="https://mi-app.netlify.app,http://localhost:5173"

import { createClient } from "npm:@supabase/supabase-js@2";

const ORIGENES = (Deno.env.get("ORIGENES_PERMITIDOS") ?? "*")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function cabecerasCors(origen: string | null): Record<string, string> {
  const permitido =
    ORIGENES.includes("*") ? "*" : origen && ORIGENES.includes(origen) ? origen : ORIGENES[0] ?? "";
  return {
    "Access-Control-Allow-Origin": permitido,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function responder(cuerpo: unknown, estado: number, cors: Record<string, string>) {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  const cors = cabecerasCors(req.headers.get("Origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return responder({ error: "Método no permitido" }, 405, cors);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // 1) Identificar a quien llama con SU token (no con la service key)
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return responder({ error: "No autenticado" }, 401, cors);
  }
  const clienteUsuario = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: datosUsuario, error: errUsuario } = await clienteUsuario.auth.getUser();
  if (errUsuario || !datosUsuario.user) {
    return responder({ error: "Sesión inválida" }, 401, cors);
  }

  // 2) Verificar que es administradora activa (consulta sujeta a RLS)
  const { data: perfil } = await clienteUsuario
    .from("perfiles")
    .select("rol, activo")
    .eq("id", datosUsuario.user.id)
    .maybeSingle();
  if (!perfil || perfil.rol !== "administradora" || !perfil.activo) {
    return responder({ error: "Solo una administradora activa puede gestionar usuarios" }, 403, cors);
  }

  // 3) Operación privilegiada con la service key (solo en el servidor)
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  let cuerpo: Record<string, unknown>;
  try {
    cuerpo = await req.json();
  } catch {
    return responder({ error: "JSON inválido" }, 400, cors);
  }

  const accion = String(cuerpo.accion ?? "");

  if (accion === "crear") {
    const email = String(cuerpo.email ?? "").trim().toLowerCase();
    const password = String(cuerpo.password ?? "");
    const nombre = String(cuerpo.nombre ?? "").trim().slice(0, 120);
    const rol = cuerpo.rol === "administradora" ? "administradora" : "registradora";

    if (!EMAIL_RE.test(email)) return responder({ error: "Correo inválido" }, 400, cors);
    if (password.length < 10) {
      return responder({ error: "La contraseña debe tener al menos 10 caracteres" }, 400, cors);
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      // app_metadata: solo modificable con service_role → el trigger lo usa para el rol
      app_metadata: { rol, nombre },
    });
    if (error) return responder({ error: error.message }, 400, cors);
    return responder({ ok: true, id: data.user?.id }, 200, cors);
  }

  if (accion === "restablecer_password") {
    const id = String(cuerpo.id ?? "");
    const password = String(cuerpo.password ?? "");
    if (password.length < 10) {
      return responder({ error: "La contraseña debe tener al menos 10 caracteres" }, 400, cors);
    }
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (error) return responder({ error: error.message }, 400, cors);
    return responder({ ok: true }, 200, cors);
  }

  return responder({ error: "Acción no reconocida" }, 400, cors);
});
