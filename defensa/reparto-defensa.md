# Plan y Reparto de la Defensa — StrideSync

Propuesta de cómo encarar y dividir la defensa de **StrideSync** (`ft_transcendence`) entre los 5 miembros del equipo, alineada con el subject (`transcendence.md` v21.2), el issue de QA (**#448**), los flujos de demo (**#238**), el checklist de evaluación (**#14**) y las contribuciones reales recogidas en `README.md`.

---

## 1. Avisos previos antes del ensayo (#448)

1. **Usar el reparto real de `README.md`, no el de `#9`:**
   - `#9` es de hace dos meses y quedó desfasado (asignaba OAuth/2FA a `jtivan-r` y Analytics a `dagimeno`).
   - En la defensa cada persona debe enseñar y explicar **el código que realmente escribió y lideró**.
2. **Revisar tickets abiertos que afectan a `#448` y al subject:**
   - `#440` (exportación Analytics) y `#441` (actualización SSE de `/dashboard`) siguen `OPEN` aunque aparecen como implementados en `README.md`: **imprescindible confirmar** que están mergeados en `main`, porque ambos son requisitos del Major de Analytics (Cap. IV.8).
   - `#407`, `#409`, `#368`, `#369`, `#330` (tests de SSR y permisos de `/contacts` y Event Chat) y el último punto de `#14` (revisión SSR) siguen `OPEN`.
   - `#375` (documentar Real-time en el README) ya está cubierto en `README.md` y puede cerrarse.
   - `#471` (repaso estético móvil): revisar las pantallas clave en modo responsive de Chrome antes de la defensa, ya que el Cap. III.3 exige frontend responsive.
   - `#468` (accesibilidad chat) y `#467` (`post-entrega`): confirmar en equipo si quedan pospuestos o se cierran antes de la defensa.

---

## 2. Estrategia general de la defensa

- **Formato recomendado:** una sola historia continua de **45–50 minutos** (más turno de preguntas y posible modificación en vivo), empezando por **2–3 minutos de presentación del equipo y organización** (Cap. II.1.2) y siguiendo en orden los **flujos 0–9 de `#238`** en **5 bloques encadenados**.
- **Setup de pantalla:** **1 portátil proyectado con dos ventanas de Chrome lado a lado** (Ventana A normal + Ventana B incógnito) para los flujos multiusuario (6, 7 y 8). Así el evaluador ve el tiempo real al instante sin cambiar de pantalla. Solo usar un segundo equipo si el evaluador pide comprobar acceso en red local (`https://<IP>:8443`).
- **Gestión de cuentas durante la demo:** usar la cuenta recién registrada en el **Flujo 1** para el borrado definitivo del **Flujo 9** (o dejar el Flujo 9 como cierre final), para no alterar ni eliminar cuentas seed necesarias en bloques intermedios.
- **Colchón de puntuación:** el proyecto implementa **20 puntos** (**7 Majors = 14 pts** + **6 Minors = 6 pts**), frente a un mínimo de **14 pts** y un tope puntuable de **19 pts**. Recordar la regla del Cap. IV: *"Non-functional or incomplete modules = 0 points"*. No reclamar OAuth/2FA como módulos; si preguntan al ver el diagrama ER, explicar brevemente que `accounts`, `recovery_codes` y las columnas 2FA quedaron reservadas sin usar.
- **Uso de IA y defensa de código (Cap. I):** el README declara honestamente el uso de IA; cada miembro debe poder abrir cualquier archivo de su parte y explicarlo línea a línea.
- **Modificación en vivo (Cap. VIII):** el evaluador puede pedir un cambio pequeño en directo (unos minutos). Si ocurre, **no** recompilar producción con `make` (~5 min según `#269`): cambiar a `make dev` para tener hot-reload en segundos.

---

## 3. Reparto en 6 pasos (Intro + 5 bloques)

| Orden | Bloque y duración | Líder | Flujos `#238` / Subject | Módulos que defiende |
|---|---|---|---|---|
| **0** | Presentación, roles y gestión de equipo (~3 min) | **`jtivan-r`** (PO) + **`jmateo-v`** / **`rebgarci`** (PM/TL) | Cap. II.1.2, Cap. III.2 (Git) y Cap. VI (README) | Visión de producto, reparto de roles, flujo de Issues/PRs/CI |
| **1** | Infra, arquitectura, BD y permisos base (~7 min) | **`rebgarci`** | Flujo 0 (arranque, HTTPS, `.env`, tests, SSR/SEO) | **ORM**, **SSR**, base de **Advanced Permissions**, infra de **Web** |
| **2** | Identidad, Entrenamientos y Analytics (~10 min) | **`jtivan-r`** | Flujos 1, 4 y 5 | **User Management** (base + avatar por defecto), **Analytics Dashboard** (Major), **Kinetic Obsidian** |
| **3** | Clubes, Grupos, Perfil de club, Responsive y Design System (~9 min) | **`mvigara-`** | Flujos 0 (legal), 2, 3 (org) y 8 (club) + Cap. III.3 (responsive) | **Organization System** (Major: crear, editar y borrar), **Custom Design System**, **Web** (shell/CI) |
| **4** | Archivos, Eventos, Plazas, Feedback y Notificaciones (~9 min) | **`dagimeno`** | Flujos 1/3 (upload + rechazo inválido), 6 (evento/plaza/feedback) y 8 (expulsión evento) | **File Upload**, **Events / Spot Requests / Feedback**, UI de **Complete Notification System** (create/update/delete) |
| **5** | Tiempo real, Social, Moderación, Admin y cierre GDPR (~12 min) | **`jmateo-v`** → cierre **`mvigara-`** y **`rebgarci`** | Flujos 6 (chat), 7 (social + eliminar Contact + reconexión), 8b (admin) y 9 (GDPR) | **Real-time** (Major), **User Interaction** (Major), **User Management** (amigos/online), motor `notify()`, **GDPR** y **Admin** |

---

## 4. Qué enseña y qué debe preparar cada miembro

### Bloque 0 — Intro de equipo (`jtivan-r` + `jmateo-v` / `rebgarci`)
- **Qué demuestra:** resumen de 30 s de qué es **StrideSync**, reparto de roles (PO, PM compartido, Tech Lead, Devs), organización en GitHub Issues/PRs con CI obligatoria, `CONTEXT.md` + `docs/adr/`, comunicación y reparto real de commits (`git shortlog -sn`).

### `rebgarci` — Infraestructura, ORM, SSR, Permisos y Admin de cuentas
- **Bloques:** Bloque 1 (inicio) + cierre de cuentas en Bloque 5 (Flujo 8b).
- **Qué demuestra:**
  - Arranque limpio (`make ps`, acceso exclusivo por `https://localhost:8443`, sin puerto 3000 expuesto), `.env` en `.gitignore` y `.env.example` versionado (Cap. III.3), `make test` y `make test-nginx` en verde, `/mailpit/`.
  - **SSR real + SEO (Cap. IV.1):** `Ctrl+U` en una página con datos (`/dashboard` o `/club`, datos ya en el HTML) + `Ctrl+U` en una página pública (`/privacy` o `/register`) para enseñar las etiquetas `<title>` / `<meta description>`, y referencia a `web/tests/app/ssr.test.tsx`.
  - **Admin cuentas (Flujo 8b):** `/admin/accounts` — lista paginada, ficha, editar nick, bloquear/desbloquear (`blocked@demo.local`), cambiar rol global e intentar degradar/borrar al último Admin (protegido).
- **Preguntas técnicas a preparar:**
  - Por qué NGINX es la única puerta de entrada y cómo se configura HTTP/2 + `proxy_buffering off` para SSE.
  - Cómo evitáis fugas de tokens en logs (`docs/security/tokens.md`).
  - Por qué `requireAuth`, `requireOrgRole` y `requireAdmin` consultan el estado vigente en BD y no confían solo en el JWT ni en `proxy.ts`.
  - Esquema de 26 tablas, `CHECK` / índices únicos parciales y bloqueo de filas (`ADR 0004`) para la regla del último Admin.

### `jtivan-r` — Identidad, Perfil, Entrenamientos y Analytics
- **Bloque:** Bloque 2 (+ apertura de Bloque 0 como PO).
- **Qué demuestra:**
  - **Flujo 1:** registro con validación front y back (Zod en servidor), login, señalar el **avatar por defecto** de la cuenta nueva (requisito explícito de User Management), `/settings` (nick, email, contraseña, privacidad y consentimiento explícito de salud Art. 9).
  - **Flujo 4:** Manager crea una `Training Template` y la asigna a un `Group`; el Athlete ve sus sesiones en `/training` (explicar los 3 orígenes: `template`, `customized`, `free`).
  - **Flujo 5 (Analytics Dashboard):** Athlete completa una sesión con RPE, distancia y tiempo → `/dashboard` con evolución a 6 semanas, gráficos interactivos, filtros/rangos de fecha, exportación CSV/JSON, actualización SSE en vivo, **Volume Alert >10%**, vista de Manager con selector de Athlete (`AuditLog` al leer RPE) y prueba con `athlete3@demo.local` (RPE oculto sin consentimiento).
- **Preguntas técnicas a preparar:**
  - Por qué las plantillas se copian por valor al asignarse a un grupo (editar la plantilla no altera sesiones ya asignadas).
  - Qué ocurre cuando un Athlete revoca su consentimiento de salud (purga de datos de salud y RPE oculto).
  - Cómo se registra en `audit_log` la lectura de RPE por parte de un Manager sin guardar el dato de salud en el log.

### `mvigara-` — Organizaciones, Design System, Responsive, Moderación de Denuncias y GDPR
- **Bloques:** Bloque 3 + cierres de Bloque 5 (`/admin/reports` y Flujo 9 GDPR).
- **Qué demuestra:**
  - **Flujo 0 legal:** enlaces del footer a `/privacy` y `/terms` con texto definitivo (requisito de rechazo inmediato si faltan, Cap. III.2).
  - **Flujo 2:** Admin crea un club (`Club Defensa`) y nombra Manager. **Obligatorio por subject:** editar el club y programar su borrado a 30 días (y cancelarlo o dejarlo programado) para cubrir *Create, edit, and delete organizations*.
  - **Flujo 3 (org):** flujo de invitación/solicitud (`invited@demo.local` / `requesting@demo.local`), creación de `Group` y asignación de Athlete, **Club Profile** (`/club/members/[userId]` con opt-in de estadísticas agregadas, nunca RPE/Feedback).
  - **Flujo 8 (club):** expulsión de un Athlete del club y comprobación de `403` cuando un Athlete intenta una acción de Manager.
  - **Custom Design System + Responsive:** vista rápida de tokens en `web/src/app/globals.css`, los 19 componentes propios en `web/src/components/ui/` (mínimo 10, sin librerías UI externas) y vista móvil en DevTools en 2–3 pantallas clave (Cap. III.3).
  - **Bloque 5 — `/admin/reports`:** notificación obligatoria al Admin tras la denuncia del chat, lectura del hilo completo (auditada en `audit_log`), retirada de mensaje o desestimación (`ADR 0003`).
  - **Bloque 5 — Flujo 9 (GDPR):** solicitud y descarga de exportación ZIP con OTP (verificación en `/mailpit/`, contenido `data.json` —con `access_log` dentro—, CSVs, `README.txt`) y borrado permanente de cuenta con OTP + **email de confirmación** (`/account-deleted`).
- **Preguntas técnicas a preparar:**
  - Matriz de borrado Art. 17 vs retención legal (`docs/gdpr/account-deletion-table.md`): qué se borra en cascada y qué se anonimiza (`SetNull`).
  - Prevención de deadlocks PostgreSQL `40P01` con orden fijo `users -> organizations` (`ADR 0004` y `LockHarness`), y las 4 reglas de concurrencia de `#238` (Cap. III.2).
  - Protección contra CSV injection en la exportación GDPR y purga automática a los 7 días.

### `dagimeno` — File Upload, Eventos, Plazas, Feedback y Notificaciones UI
- **Bloque:** Bloque 4.
- **Qué demuestra:**
  - **File Upload (2 tipos de archivo + validación + borrado):**
    1. Avatar en `/settings` (preview, progreso, conversión con Sharp a WebP sin EXIF/GPS, límite 8 MB y opción de borrar avatar).
    2. **Club Resources (PDF)** en `/club`: probar **1 subida inválida** (p. ej. archivo no-PDF para demostrar validación cliente + servidor), subir PDF válido, visualizarlo/descargarlo como Athlete y borrarlo como Manager.
  - **Flujo 6 (Events + Spot Requests + Feedback):** Manager crea un `Event`, Athlete solicita plaza (`Spot Request`), Manager la aprueba (contador de apuntados en vivo vía SSE), vista de `/events/[id]`, **Feedback privado** en un evento pasado de plantilla (`Rodaje con el grupo`), expulsión de un Athlete de un Event (Flujo 8) y cancelación de Event (chat pasa a solo lectura).
  - **Notificaciones UI:** `/notifications` y contador en vivo, remarcando que el sistema cubre acciones de **creación, actualización y borrado** (Cap. IV.1); explicación breve de `calculateVolumeTrend` (zona horaria del club para el Volume Alert >10%).
- **Preguntas técnicas a preparar:**
  - Validación por magic bytes + límite de 8 MB + almacenamiento en volumen privado `/data/uploads` servido por Route Handler autenticado (`ADR 0002`, nunca directo desde NGINX) y limpieza de huérfanos.
  - Reglas de negocio de `Event` y `Feedback` (solo eventos de plantilla empezados y sin cancelar, solo si el Athlete tiene consentimiento de salud, máximo 1 por Event/Athlete/Manager, prohibición de borrar Event con denuncia pendiente).
  - Concurrencia en transiciones de `Spot Request` (update condicional / 409).

### `jmateo-v` — Tiempo Real (SSE), Social y Motor de Notificaciones
- **Bloque:** Bloque 5 (parte principal multiusuario con 2 ventanas) + apoyo en Bloque 0 como PM.
- **Qué demuestra:**
  - **Flujo 6 (Event Chat en vivo):** Manager y Athlete admitido chatean en tiempo real en `<EventChat />` (uno en cada ventana) y ven estado solo lectura en evento cancelado (`Cuestas en el parque`).
  - **Flujo 7 (Social + reconexión):** dos Athletes del mismo `Group` (`athlete1` y `athlete3`): aceptar solicitud de **Contact**, comprobar indicador **online/offline** en vivo (cerrar pestaña o alternar `Offline → Online` en DevTools Network para demostrar **desconexión y reconexión limpia** de `/api/events`, Cap. IV.1), conversar por **DM 1-to-1** en tiempo real y **eliminar el Contact** (obligatorio por Cap. IV.1: *"add/remove friends"*) mostrando que el DM pasa a solo lectura.
  - **Puente a moderación:** denunciar un mensaje desde el chat (motivo cerrado) para que `mvigara-` lo resuelva inmediatamente en `/admin/reports`.
- **Preguntas técnicas a preparar:**
  - **Justificación de SSE + HTTP POST + PostgreSQL `LISTEN/NOTIFY` (`ADR 0001`)** frente a WebSockets (*"WebSockets or similar technology"* del subject).
  - Por qué hay un único stream SSE por pestaña (`/api/events`), heartbeat de 15 s, reconexión con `Last-Event-ID` y evento `resync`.
  - Seguridad en tiempo real: payloads solo con IDs (nunca RPE, Feedback ni texto del mensaje), resolución de destinatarios verificada en BD (`resolveRecipients`) y transaccionalidad de `notify(tx, ...)`.

---

## 5. Criterio de cierre del ensayo (#448)

El ensayo se considera listo para la defensa cuando se cumplen los 6 puntos de `#448` más las verificaciones del subject:
- [ ] `make fclean && make && make seed` arranca limpio y `make test` + `make test-nginx` pasan en verde.
- [ ] Flujos 0–9 de `#238` recorridos completos en Chrome sobre `https://localhost:8443` (con 2 ventanas simultáneas en 6, 7 y 8).
- [ ] **0 errores y 0 warnings** en la consola JS del navegador en todos los flujos.
- [ ] Verificados `/contacts` (añadir y eliminar Contact + online/offline + reconexión SSE), crear/editar/borrar club en `/club`, vista móvil responsive, denuncia desde chat → `/admin/reports`, todos los puntos de Analytics (incluidos `#440` y `#441`) y notificaciones create/update/delete en tiempo real.
- [ ] Reparto de defensa oral confirmado por las 5 personas (y cada una capaz de explicar su código y hacer un pequeño cambio rápido con `make dev` si se pide en Cap. VIII).
- [ ] Issues `#14`, `#17`, `#238` y `#448` cerrados.
