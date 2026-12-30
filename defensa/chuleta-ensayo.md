# Chuleta de Ensayo y Demo en Vivo — StrideSync (#448 / #238)

Guía paso a paso para ejecutar el ensayo en limpio (`#448`) y la defensa real cubriendo todos los requisitos del subject (`transcendence.md` v21.2) sin improvisar cuentas ni ventanas.

---

## 0. Preparación previa (antes de que empiece el evaluador)

### Comandos en terminal
```sh
make fclean && make && make seed
make test
make test-nginx
make ps
```
> **Nota:** cronometrad cuánto tarda `make fclean && make && make seed` en el ordenador de la defensa. Si el evaluador pide una **modificación en vivo** (Cap. VIII), cambiad a `make dev` (hot-reload) para no esperar el build de producción (~5 min).

### Contraseñas (leer en `.env`, nunca versionar ni exponer)
- **Admin inicial (`admin@stridesync.local`):** `ADMIN_PASSWORD` en `.env`.
- **Todas las cuentas demo (`*@demo.local`):** `SEED_USER_PASSWORD` en `.env`.

### Configuración del navegador (Google Chrome estable)
- Abrir **2 ventanas lado a lado**:
  - **Ventana A (Chrome normal):** `https://localhost:8443` (aceptar certificado autofirmado).
  - **Ventana B (Chrome incógnito):** `https://localhost:8443` (aceptar certificado autofirmado).
- Abrir **DevTools → Console** durante el ensayo `#448` para confirmar **0 errores y 0 warnings** en cada flujo.
- Tener una pestaña auxiliar en Ventana A con **`https://localhost:8443/mailpit/`** para ver correos OTP y confirmaciones al instante.
- Tener preparados en el escritorio **3 archivos de prueba**:
  - Una foto JPG/PNG (< 8 MB, idealmente con metadatos EXIF) para subir como avatar.
  - Un archivo PDF (< 8 MB) para subir a **Recursos del club**.
  - Un archivo inválido (p. ej. `.txt` o `.png` para intentar subirlo como PDF) para demostrar validación cliente + servidor.

---

## Tabla rápida de cuentas y datos seed (`make seed`)

| Cuenta | Nick | Rol / Club | Para qué se usa en la demo |
|---|---|---|---|
| `admin@demo.local` | `Admin` | Admin global | Crear club, nombrar Manager, `/admin/accounts`, `/admin/reports` |
| `manager@demo.local` | `Manager` | Manager de `Club Demo` | Aprobar solicitudes, crear grupos/plantillas/eventos, PDFs, Feedback, expulsar |
| `athlete1@demo.local` | `Uno` | Athlete (`Iniciación`, 6 sem. histórico, **con** consentimiento) | Flujos 4, 5, 6, 7. Ya es Contact de `athlete2` (DM 3 msgs) y tiene solicitud de `athlete3` |
| `athlete2@demo.local` | `Dos` | Athlete (`Avanzado`, 6 sem. histórico, **con** consentimiento) | DM con `athlete1`, pendiente en `Series en pista`, admitido en `Rodaje con el grupo` |
| `athlete3@demo.local` | `Tres` | Athlete (`Iniciación`, **sin** consentimiento de salud) | Probar RPE oculto en Analytics y aceptar/eliminar Contact con `athlete1` |
| `invited@demo.local` | — | Invitación pendiente a `Club Demo` | Aceptar invitación al club (Flujo 3) |
| `requesting@demo.local` | — | Solicitud pendiente a `Club Demo` | Aprobar solicitud desde Manager (Flujo 3) |
| `noclub@demo.local` | — | Sin club | Nombrar Manager en `Club Defensa` (Flujo 2) |
| `blocked@demo.local` | — | Bloqueado | Probar desbloqueo/bloqueo en `/admin/accounts` (Flujo 8b) |
| `athlete4@demo.local` | — | Athlete en `Club Dos` | Tiene `DataExport` listo en seed (opcional) |
| *(Nueva cuenta)* | p. ej. `demo.nuevo@test.local` | Registrada en Flujo 1 | Registro + avatar por defecto + **export y borrado definitivo OTP en Flujo 9** |

### Eventos ya cargados en `Club Demo`
- **`Series en pista`** (+3 días): `athlete1` admitido, `athlete2` pendiente → ideal para chatear en vivo.
- **`Tirada larga del sábado`** (+10 días): sin reservas → ideal para pedir plaza o cancelar.
- **`Cuestas en el parque`** (+5 días, **cancelado**): `athlete1` admitido → ideal para enseñar chat en solo lectura.
- **`Rodaje con el grupo`** (-3 días, **pasado con plantilla**): `athlete1` y `athlete2` admitidos → ideal para enseñar **Feedback privado**.

---

## Guion paso a paso (Intro + 5 bloques · Flujos 0–9)

### BLOQUE 0 — `jtivan-r` + `jmateo-v` / `rebgarci` (~3 min) · Equipo, Roles y Git (Cap. II.1.2 y III.2)
1. Presentar en 30 s qué es **StrideSync** y los 5 roles (PO `jtivan-r`, PM compartido `jmateo-v`/`rebgarci`, Tech Lead `rebgarci`, Devs `mvigara-` y `dagimeno`).
2. Explicar brevemente cómo se organizó el trabajo (GitHub Issues/PRs con revisión obligatoria, CI, reuniones quincenales, `CONTEXT.md` y `docs/adr/`).
3. Mostrar en terminal `git shortlog -sn --no-merges` (commits de los 5 miembros) y `README.md` si el evaluador lo pide.

---

### BLOQUE 1 — `rebgarci` (~7 min) · Infra, ORM, SSR/SEO y Permisos base (Flujo 0)
- **Terminal:**
  1. Mostrar `make ps` (contenedores `app`, `db`, `nginx`, `mailpit`; solo `nginx` expone `8443`).
  2. Mostrar `.env` ignorado en `.gitignore` y `.env.example` versionado (Cap. III.3).
  3. Mostrar resultado en verde de `make test` y `make test-nginx`.
- **Ventana A:**
  4. Abrir `https://localhost:8443` (HTTPS único).
  5. En una página pública (`/register` o `/privacy`), pulsar `Ctrl+U` (o `Cmd+Opt+U` en Mac) para enseñar `<title>` y `<meta description>` (**SSR + SEO**).
  6. Iniciar sesión como `manager@demo.local`, ir a `/club` o `/dashboard` y pulsar `Ctrl+U` para enseñar que los datos ya vienen renderizados en el HTML (**SSR de páginas con datos**) y referenciar `web/tests/app/ssr.test.tsx`.
  7. Explicar brevemente los 26 modelos en Prisma, `requireAuth` / `requireOrgRole` / `requireAdmin` en servidor y `/mailpit/`.
  8. Cerrar sesión en Ventana A.

---

### BLOQUE 2 — `jtivan-r` (~10 min) · Flujos 1, 4 y 5 (Usuario, Entrenamientos y Analytics)
- **Flujo 1 — Registro y `/settings` (Ventana A):**
  1. Ir a `/register`, provocar un error de validación (p. ej. contraseña corta) para enseñar validación front y back (Zod), y registrar `demo.nuevo@test.local`.
  2. Señalar expresamente el **avatar por defecto** asignado antes de subir ninguna foto (requisito de User Management, Cap. IV.3).
  3. Entrar en `/settings`: cambiar nick, activar consentimiento de salud (Art. 9) y privacidad de Club Profile. *(Guardar esta cuenta para el Flujo 9).*
  4. Cerrar sesión en Ventana A.
- **Flujo 4 — Plan de entrenamiento (Ventana A = `manager@demo.local` | Ventana B = `athlete1@demo.local`):**
  5. En **Ventana A** (`manager@demo.local`): ir a `/training`, crear una **Training Template** y asignarla al grupo `Iniciación` (explicar copia por valor).
  6. En **Ventana B** (`athlete1@demo.local`): comprobar que llega la notificación y aparecen las nuevas sesiones en `/training`.
- **Flujo 5 — Métricas y Analytics Dashboard:**
  7. En **Ventana B** (`athlete1@demo.local`): marcar una sesión como completada con RPE, distancia alta (para disparar **Volume Alert >10%**) y tiempo.
  8. Ir a `/dashboard` en **Ventana B**: enseñar evolución a 6 semanas, gráficos interactivos, filtros/rangos de fecha, Volume Alert y exportación CSV/JSON.
  9. En **Ventana A** (`manager@demo.local`): abrir `/dashboard`, comprobar actualización en tiempo real (SSE) al seleccionar `athlete1@demo.local` (explicar `audit_log`), y cambiar el selector a `athlete3@demo.local` para mostrar que **el RPE permanece oculto sin consentimiento de salud**.

---

### BLOQUE 3 — `mvigara-` (~9 min) · Flujos 0 (legal), 2, 3 (org), 8 (club), Design System y Responsive
- **Flujo 0 legal (Ventana A):**
  1. Hacer clic en los enlaces del footer a `/privacy` y `/terms` para verificar textos definitivos sin huecos.
- **Flujo 2 — Admin crea club y nombra Manager; Manager edita y programa borrado (Ventana A = `admin@demo.local`, luego `noclub@demo.local`):**
  2. Iniciar sesión como `admin@demo.local`, ir a `/club`, crear un club nuevo (`Club Defensa`) y asignar como Manager a `noclub@demo.local`.
  3. **Obligatorio (Cap. IV.3):** iniciar sesión como `noclub@demo.local` (ya Manager de `Club Defensa`), editar el club (p. ej. descripción/zona horaria) y programar su **borrado a 30 días** (y cancelarlo o dejarlo programado) para demostrar *Create, edit, and delete organizations*.
- **Flujo 3 (org) — Solicitudes, Grupos y Club Profile (Ventana A = `manager@demo.local` | Ventana B = `invited@demo.local`):**
  4. En **Ventana A** (`manager@demo.local`): en `/club`, aprobar la solicitud pendiente de `requesting@demo.local`.
  5. En **Ventana B** (`invited@demo.local`): aceptar la invitación a `Club Demo`.
  6. En **Ventana A** (`manager@demo.local`): crear un nuevo `Group` (nivel + objetivo) y añadir a `requesting@demo.local`.
  7. Abrir un **Club Profile** (`/club/members/[userId]`): enseñar nick, avatar y estadísticas agregadas (solo si opt-in; nunca RPE ni Feedback).
- **Flujo 8 (club) — Expulsión, 403, Design System y Responsive:**
  8. En **Ventana A** (`manager@demo.local`): expulsar a `invited@demo.local` de `Club Demo`.
  9. En **Ventana B** (`athlete1@demo.local` o `invited@demo.local`): demostrar que intentar una acción/ruta de Manager devuelve `403` / acceso denegado en servidor.
  10. Abrir **DevTools → vista móvil (responsive)** en 2–3 pantallas (`/club`, `/training`, `/dashboard`) para verificar Cap. III.3, y mencionar el **Custom Design System** (19 componentes en `web/src/components/ui/` + tokens Kinetic Obsidian).

---

### BLOQUE 4 — `dagimeno` (~9 min) · Flujos 1/3 (File Upload), 6 (Events/Feedback), 8 (expulsión) y Notificaciones
- **File Upload — Tipo 1: Avatar (Ventana B = `athlete1@demo.local`):**
  1. Ir a `/settings`, subir la imagen de prueba (mostrar preview y progreso) y explicar conversión a WebP sin EXIF/GPS (Sharp), límite 8 MB, volumen privado `/data/uploads` y botón de borrado de avatar.
- **File Upload — Tipo 2: Club Resources PDF + validación (Ventana A = `manager@demo.local` | Ventana B = `athlete1@demo.local`):**
  2. En **Ventana A** (`manager@demo.local`): ir a `/club` → Recursos del club → intentar subir el **archivo inválido** para demostrar el rechazo de validación (Cap. IV.1).
  3. Subir el PDF válido de prueba.
  4. En **Ventana B** (`athlete1@demo.local`): visualizar inline / descargar el PDF (Route Handler autenticado, no NGINX).
  5. En **Ventana A** (`manager@demo.local`): borrar el PDF de prueba.
- **Flujo 6 — Events, Spot Requests y Feedback privado:**
  6. En **Ventana A** (`manager@demo.local`): ir a `/events` y crear un nuevo `Event` futuro (`Rodaje defensa`).
  7. En **Ventana B** (`athlete1@demo.local`): pedir plaza (`Spot Request`) en `Rodaje defensa`.
  8. En **Ventana A** (`manager@demo.local`): aprobar la plaza y señalar cómo el **contador de apuntados** sube en vivo en ambas ventanas.
  9. Abrir **`Rodaje con el grupo`** (evento pasado de plantilla): mostrar el **Feedback privado** existente o escribir uno nuevo a un Athlete admitido con consentimiento.
- **Flujo 8 (expulsión) + Cancelación + `/notifications`:**
  10. En **Ventana A**: expulsar a `athlete1` de `Rodaje defensa` (o cancelar el evento) y mostrar que ya no puede escribir en el chat.
  11. En **Ventana B**: abrir `/notifications`, enseñar el contador de no leídas en tiempo real y remarcar que hay notificaciones de **creación, actualización y borrado** (Cap. IV.1).

---

### BLOQUE 5 — `jmateo-v` → `mvigara-` → `rebgarci` (~12 min) · Flujos 6 (chat), 7 (social), 8b (admin) y 9 (GDPR)

#### Parte A — `jmateo-v`: Tiempo Real (SSE), Event Chat, Contacts, Presencia y DM
- **Flujo 6 — Event Chat en tiempo real (Ventana A = `manager@demo.local` | Ventana B = `athlete1@demo.local`):**
  1. Abrir **`Series en pista`** en ambas ventanas y enviar mensajes en directo sin recargar.
  2. *(Opcional)* Abrir **`Cuestas en el parque`** para enseñar el chat en solo lectura de un evento cancelado.
- **Flujo 7 — Social: Contacts, Presencia, Reconexión SSE y DM 1-to-1 (Ventana A = `athlete1@demo.local` | Ventana B = `athlete3@demo.local`):**
  3. En **Ventana A** (`athlete1@demo.local`): ir a `/contacts`, aceptar la solicitud pendiente de `athlete3@demo.local` (`Tres`).
  4. Comprobar el estado **online/offline** en vivo.
  5. **Prueba de desconexión/reconexión (Cap. IV.1):** cerrar la pestaña de Ventana B (o alternar `Offline → Online` en DevTools Network) para enseñar cómo pasa a *offline* y al volver reconecta `/api/events` limpiamente sin errores en consola.
  6. Abrir el **DM 1-to-1** entre `athlete1` y `athlete3` y cruzar mensajes en tiempo real.
  7. Desde **Ventana B**, **denunciar un mensaje** de Ventana A seleccionando un motivo (puente directo a moderación).
  8. **Obligatorio (Cap. IV.1 — *"add/remove friends"*):** eliminar el Contact desde `/contacts` y enseñar que el DM pasa a solo lectura sin perder el historial.

#### Parte B — `mvigara-`: Moderación de denuncias (Flujo 8b)
- **Ventana A (`admin@demo.local`):**
  9. Mostrar la notificación obligatoria de nueva denuncia llegada al Admin.
  10. Ir a `/admin/reports`, abrir el hilo del mensaje denunciado (explicar `audit_log` y moderación humana `ADR 0003`) y retirar el mensaje (o desestimar).

#### Parte C — `rebgarci`: Panel de cuentas Admin (Flujo 8b)
- **Ventana A (`admin@demo.local`):**
  11. Ir a `/admin/accounts`: enseñar lista paginada y ficha de usuario.
  12. Editar un nick, desbloquear/bloquear `blocked@demo.local`, cambiar un rol global e intentar degradar/eliminar al último Admin para mostrar la protección.

#### Parte D — `mvigara-`: Cierre GDPR (Flujo 9)
- **Ventana B (`demo.nuevo@test.local`, creada en el Flujo 1):**
  13. Ir a `/settings` → solicitar **exportación de datos (ZIP)** → coger el código OTP en `/mailpit/` → confirmar y descargar el ZIP (enseñar `data.json` —que incluye `access_log`—, CSVs y `README.txt`).
  14. En `/settings` → solicitar **borrado permanente de cuenta** → coger el código OTP en `/mailpit/` → confirmar → comprobar redirección a `/account-deleted` y **email de confirmación** en `/mailpit/`.

---

## Checklist final del ensayo (#448)

- [ ] `make fclean && make && make seed` limpio sin errores.
- [ ] `make test` y `make test-nginx` en verde.
- [ ] Consola de Chrome con **0 errores y 0 warnings** en los 5 bloques.
- [ ] `.env` en `.gitignore`, `.env.example` completo, `git shortlog` con los 5 miembros.
- [ ] Vista móvil (responsive) verificada en Chrome DevTools sin roturas.
- [ ] `/contacts` operativo (añadir y eliminar Contact + online/offline + reconexión SSE).
- [ ] Crear, editar y programar borrado de club operativos en `/club`.
- [ ] Denuncia desde chat llega a `/admin/reports` y genera notificación al Admin.
- [ ] Analytics cumple los 4 puntos del Major (gráficos interactivos, filtros/rangos, export CSV/JSON `#440`, SSE `#441`).
- [ ] Notificaciones llegan en tiempo real cubriendo creación, edición y borrado.
- [ ] Cerrar issues `#14`, `#17`, `#238` y `#448`.
