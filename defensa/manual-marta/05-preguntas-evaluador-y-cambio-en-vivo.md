# Capítulo 05 — Preguntas Difíciles del Evaluador y Guía de Supervivencia para el Cambio en Vivo (`make dev`)

> **Cómo usar este capítulo:** repásalo el día antes y 10 minutos antes de la defensa. Cada pregunta trae **la respuesta corta de 20–30 segundos** (en palabras normales, sin paja) y el **archivo exacto que puedes abrir** si el evaluador dice *«enséñame eso en el código»*.

---

## 1. Banco de preguntas frecuentes (y sus respuestas exactas)

### A. Arquitectura, Docker y Tecnologías
1. **«¿Por qué elegisteis Next.js en vez de separar Frontend (React) y Backend (Express/NestJS)?»**
   - *Respuesta:* Para tener un único stack TypeScript tipado de punta a punta con **SSR real** (el servidor lee la BD y manda el HTML ya pintado), **Server Actions** y **Route Handlers** en el mismo contenedor, comprobando permisos en servidor antes de entregar cualquier dato y evitando mantener CORS ni dos despliegues.
   - *Enseñar:* `web/src/app/(app)/club/page.tsx`.
2. **«¿Por qué SSE + PostgreSQL `LISTEN/NOTIFY` en lugar de WebSockets + Redis?»**
   - *Respuesta:* El subject pide *"WebSockets or similar technology"*. Con **SSE sobre NGINX HTTP/2 (`proxy_buffering off`)** mantenemos un único stream por pestaña sin montar otro servidor WebSocket ni Redis, tenemos reconexión nativa (`Last-Event-ID`), y `LISTEN/NOTIFY` solo emite eventos tras el **`COMMIT`** de PostgreSQL.
   - *Enseñar:* `docs/adr/0001-tiempo-real-sse-un-stream-por-pestana.md` y `nginx/app.conf:150-161`.
3. **«¿Qué pasa si abro 10 pestañas a la vez con SSE?»**
   - *Respuesta:* En HTTP/1.1 Chrome limitaría a 6 conexiones y la 7.ª se colgaría. Por eso activamos **`http2 on`** en `nginx/app.conf:40`: todas las pestañas se multiplexan en una sola conexión TCP.
4. **«¿Cómo funciona `make test` sin borrar la base de datos de la app?»**
   - *Respuesta:* `docker-compose.test.yml` usa otro proyecto (`transcendence-test`), levanta un PostgreSQL 18 en memoria RAM (`tmpfs`), exige que el nombre de la BD acabe en `_test` (`web/vitest.config.mts`) y un `trap ... EXIT` en `Makefile:84` borra los contenedores al terminar aunque falle un test.
5. **«Veo tablas `accounts`, `recovery_codes` y columnas `totp_*` en el diagrama ER. ¿Tenéis OAuth o 2FA?»**
   - *Respuesta honesta:* No, quedaron reservadas del esquema inicial de Prisma y **no** las reclamamos como módulos; las dejamos documentadas en `README.md` como reservadas y vacías.

---

### B. Design System, Shell y Legal
6. **«¿Usáis alguna librería de componentes externa (MUI, Bootstrap, shadcn)?»**
   - *Respuesta:* No, cero librerías UI externas. Tenemos **19 componentes propios** en `web/src/components/ui/` sobre nuestros **Design Tokens** de Kinetic Obsidian en `web/src/app/globals.css`, con documentación propia por componente en `web/src/components/ui/docs/`.
7. **«¿Por qué usáis `cn()` con `extendTailwindMerge` en lugar de juntar strings?»**
   - *Respuesta:* Para que un `className` pasado desde fuera (por ejemplo `p-4` sobre un `<Card>` con `p-6`) sustituya limpiamente la clase por defecto del mismo grupo sin depender del orden en el CSS compilado. Además registramos nuestros tokens personalizados en `web/src/lib/cn.ts` y un test (`tests/unit/cn.test.ts`) vigila que no falte ninguno.
8. **«¿Por qué `<Modal>` usa `<dialog>` nativo de HTML?»**
   - *Respuesta:* Con `dialog.showModal()` el navegador gestiona gratis la capa superior, atrapa el foco del teclado, hace inerte el fondo y devuelve el foco al cerrarse. Además controlamos `pressStartedOnBackdrop` para que arrastrar texto fuera no cierre el modal por accidente.
   - *Enseñar:* `web/src/components/ui/Modal.tsx:15-45`.

---

### C. Organizaciones, Club Profile y Permisos
9. **«Si un Athlete se inventa un `orgId` en la URL o envía un POST a una Server Action de Manager con `curl`, ¿qué pasa?»**
   - *Respuesta:* Todas las páginas y Server Actions pasan por **`requireAuth()`** (que comprueba el JWT **y vuelve a leer PostgreSQL** por si la cuenta fue bloqueada o borrada) y **`requireOrgRole(orgId, ORG_ROLES[...])`** (que consulta la fila real en `memberships`). Si no pertenece al club recibe **`404`** (para no filtrar qué clubes existen); si es Athlete intentando algo de Manager recibe **`403 Forbidden`**.
   - *Enseñar:* `web/src/lib/permissions/current-user.ts`, `require-org-role.ts` y `org-roles.ts`.
10. **«¿Por qué el borrado de club tarda 30 días en vez de borrarse al instante?»**
    - *Respuesta:* Para dar preaviso por correo y notificación obligatoria a todos los miembros y que puedan descargar sus datos GDPR. Además, en Prisma `TrainingSession.organization` tiene `onDelete: Restrict`, así que nadie puede borrar un club con sesiones por error; solo el job `purgeExpiredOrganizations` borra ordenadamente bajo `FOR UPDATE` cuando caducan los 30 días.
    - *Enseñar:* `web/src/lib/org/purge-expired-organizations.ts:18-39`.
11. **«¿Puede un club quedarse sin Manager?»**
    - *Respuesta:* Un Admin **no puede** quitar el rol al último Manager (`LastManagerError`). La única excepción es si el último Manager decide **abandonar el club o borrar su cuenta**: prevalece su derecho de supresión GDPR Art. 17, así que no le bloqueamos, pero bloqueamos el club (`FOR UPDATE`) y enviamos una **notificación obligatoria (`club_without_manager`) a todos los Admins**.
    - *Enseñar:* `web/src/lib/org/club-without-manager.ts:23-50`.
12. **«¿Qué puede ver otro miembro en un Club Profile (`/club/members/[userId]`)?»**
    - *Respuesta:* Solo miembros del mismo club (ni el Admin entra). Siempre nick y foto; estadísticas agregadas solo si el usuario activó `statsPublic` (opt-in). **Jamás** lee ni devuelve email, RPE ni Feedback.
    - *Enseñar:* `web/src/lib/org/club-profile-queries.ts:107-159`.

---

### D. Moderación y `<EventChat />`
13. **«¿El stream SSE del chat envía el texto de los mensajes?»**
    - *Respuesta:* Nunca. Por seguridad y privacidad (`ADR 0001`), SSE envía solo IDs (`orgId`, `eventId`). `<EventChat />` recibe el aviso y pide los mensajes nuevos a `GET /api/orgs/.../messages?after=...`, que vuelve a comprobar permisos en servidor antes de entregar texto.
    - *Enseñar:* `web/src/components/events/EventChat.tsx:109-157`.
14. **«¿Por qué no pusisteis moderación automática de insultos o spam?»**
    - *Respuesta:* Decisión documentada en `ADR 0003`: cualquier bloqueo o retirada automática entra en el Art. 22 del RGPD (decisiones automatizadas). Toda denuncia la revisa un Admin humano, cada apertura del hilo escribe una fila `read` en `audit_log` dentro de la misma transacción (si falla la auditoría, no se devuelve nada) y la decisión notifica a denunciantes y al autor si se retira.
    - *Enseñar:* `web/src/lib/admin/message-reports.ts:41-104`.

---

### E. GDPR, Seguridad de Tokens y Deadlocks (`40P01`)
15. **«¿Cómo protegéis la descarga del ZIP GDPR para que nadie robe datos?»**
    - *Respuesta:* Cuatro capas: (1) generar el ZIP exige **OTP por email**; (2) el archivo vive en el volumen privado `/data/uploads/exports` y nunca lo sirve NGINX (`ADR 0002`); (3) el Route Handler exige **sesión activa del mismo dueño + token válido en `?token=...` + no caducado (7 días)** y responde con streaming + `Cache-Control: private, no-store`; (4) NGINX recorta `?token=...` de los logs (`log_format no_query`, `docs/security/tokens.md`).
    - *Enseñar:* `web/src/app/api/gdpr/export/[id]/download/route.ts:16-64` y `web/src/lib/gdpr/export/csv.ts` (CSV injection).
16. **«Cuando un usuario borra su cuenta, ¿por qué siguen viéndose sus mensajes antiguos en un chat grupal?»**
    - *Respuesta:* Según nuestra matriz Art. 17 (`docs/gdpr/account-deletion-table.md`), todo dato personal suyo (perfil, `session_logs`, RPE, Feedback recibido, contactos, avatar y ZIP en disco) se borra de inmediato (`Cascade`), pero los mensajes de chats compartidos pasan a `author_id = null` («Cuenta eliminada») para no romper el historial de terceros. En un **DM**, cuando el segundo participante también borra su cuenta, `deleteDirectMessagesLeftEmpty` elimina toda la conversación.
17. **«¿Qué pasa si dos Admins intentan borrarse entre sí al mismo milisegundo, o si un Manager borra su cuenta justo cuando el Admin le cambia el rol?»**
    - *Respuesta:* Aplicamos el mismo principio que *Philosophers* en 42 (`ADR 0004`): **orden global único de bloqueos** (`users` por `id` ascendente → `organizations` → `conversations`). `lockAccountAndAdmins` bloquea en **una sola sentencia `SELECT ... FOR UPDATE ORDER BY id`** la cuenta y todos los Admins, y comprueba `isLastAdmin` **después** del bloqueo. Lo probamos de forma determinista contra PostgreSQL real con `LockHarness` (0 deadlocks `40P01`).
    - *Enseñar:* `web/src/lib/admin/lock-account-and-admins.ts:27-44`.

---

## 2. Manual de supervivencia: Modificación en vivo (Cap. VIII)

El subject avisa de que el evaluador puede pedir **un pequeño cambio en directo** (por ejemplo: cambiar un color/texto, añadir una validación, cambiar un límite o añadir un campo visible) para comprobar que entendéis el código.

### Regla de oro (¡NO te atasques compilando!)
**NUNCA ejecutes `make` para probar un cambio en vivo** (recompilar producción tarda ~5 min). Cambia a **`make dev`** (hot-reload en 2 segundos):

```mermaid
flowchart LR
    S1["1. Parar producción\nmake down\n(NO borra la BD!)"] --> S2["2. Arrancar dev con hot-reload\nmake dev"]
    S2 --> S3["3. Editar el archivo pedido\nGuardar → Chrome recarga en 2 s"]
    S3 --> S4["4. Enseñar el cambio en\nhttps://localhost:8443"]
    S4 --> S5["5. Si piden test:\nmake test args='tests/...ruta...'"]
```

### Mapa exprés «si me piden cambiar X, ¿qué archivo abro?»

| Si el evaluador te pide cambiar... | Archivo exacto |
|---|---|
| Un color, tamaño de texto o borde del Design System | `web/src/app/globals.css` |
| Un botón, tarjeta, badge o modal | `web/src/components/ui/Button.tsx` · `Card.tsx` · `Modal.tsx` |
| Un texto legal (`/privacy` o `/terms`) | `web/content/legal/privacy-policy.md` · `terms-of-service.md` |
| Los enlaces del footer o la barra lateral | `web/src/components/ui/LegalLinks.tsx` · `web/src/components/Sidebar.tsx` · `web/src/components/MobileNav.tsx` |
| La página de `403`, `404` o `500` | `web/src/app/forbidden.tsx` · `not-found.tsx` · `error.tsx` |
| Algo de la vista `/club` o `/club/members/[userId]` | `web/src/app/(app)/club/page.tsx` · `web/src/components/club/` |
| Una regla de negocio de clubes (p. ej. días de borrado) | `web/src/lib/org/organization-repository.ts` · `organization-service.ts` |
| Quién tiene permiso para una acción de club | `web/src/lib/permissions/org-roles.ts` |
| La interfaz del chat de un Event | `web/src/components/events/EventChat.tsx` |
| El panel o decisión de denuncias `/admin/reports` | `web/src/lib/admin/message-reports.ts` · `web/src/components/admin/` |
| La exportación ZIP o neutralización CSV | `web/src/lib/gdpr/export/build-export-files.ts` · `csv.ts` |
| El borrado de cuenta o los meses de retención de `audit_log` | `web/src/lib/gdpr/delete-account.ts` · `audit.ts` |

> **Último recordatorio:** cuando termines el cambio en vivo, si quieres comprobar si rompiste algún test de esa zona, corre solo ese archivo: `make test args="tests/components/Button.test.tsx"` (tarda ~10 s en vez de correr los 300+ archivos).

---

🔙 **Volver al índice:** [INDEX.md](INDEX.md)
