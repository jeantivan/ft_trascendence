# Capítulo 00 (Parte A) — Qué es StrideSync, qué se puede hacer en la app y cómo acotamos los flujos (`#238`)

> **Lee este capítulo PRIMERO.** Antes de entrar en Docker, código o tu bloque concreto, aquí tienes la **foto completa de producto**: qué problema resuelve **StrideSync**, quién entra en la app, qué puede hacer cada persona, **los 11 flujos de principio a fin (`0` a `9` + `8b`)** y **dónde pusimos la frontera** (qué queda fuera a propósito para acotar el proyecto y llegar sólidos a la entrega).

---

## 1. Qué es StrideSync en 30 segundos (explicado a alguien que nunca la ha visto)

**StrideSync** es una plataforma web para **clubes de running** (corredores y entrenadores). Sustituye al caos de llevar un club con grupos de WhatsApp, hojas de Excel y PDFs sueltos por un único sitio ordenado y privado donde:

- Un **club** organiza a sus corredores en **Grupos** según nivel y objetivo (p. ej. *Iniciación · 10K*, *Avanzado · Maratón*).
- Los **entrenadores (`Manager`)** crean **plantillas de entrenamiento**, asignan sesiones, organizan **quedadas/eventos presenciales (`Event`)**, comparten **PDFs del club**, dan **Feedback privado** y siguen la evolución de sus corredores en un **panel de analítica (`/dashboard`)** con alertas si suben demasiado rápido de volumen (**Volume Alert > 10 %**).
- Los **corredores (`Athlete`)** ven su calendario de entrenamientos, registran cómo les fue cada sesión (**distancia, tiempo y esfuerzo percibido RPE 1–10**, solo si dan su **consentimiento explícito de salud**), se apuntan a eventos, chatean en tiempo real con su grupo, hacen **Contacts** con compañeros de grupo y hablan por **mensajes privados (DM)**.
- Los **administradores de la plataforma (`Admin`)** crean clubes, nombran Managers, gestionan cuentas y moderan denuncias humanas de mensajes — **pero jamás ven los datos de salud (RPE ni Feedback)**.

### Los 4 perfiles que existen en la app (mapa visual)

```mermaid
flowchart TB
    subgraph Roles["¿Quién usa StrideSync?"]
        NOCLUB["Usuario sin club\nSe registra, edita perfil,\nve catálogo de clubes,\nacepta invitaciones o pide entrar"]
        ATH["Athlete (por club)\nEntrena, registra métricas/RPE,\nve /dashboard, pide plaza en Events,\nchatea, hace Contacts y DMs"]
        MGR["Manager (por club)\nAprueba entradas, gestiona Grupos y PDFs,\ncrea Plantillas y Events, da Feedback,\nve /dashboard de sus Athletes (auditado)"]
        ADM["Admin (global, nunca Manager)\nCrea clubes, nombra Managers,\nprograma borrado de clubes (30 días),\ngestiona /admin/accounts y /admin/reports"]
    end

    NOCLUB -- "Entra a un club" --> ATH
    NOCLUB -- "Nombrado por Admin" --> MGR
    ATH -. "Puede ser Manager\nen OTRO club" .- MGR
    ADM -. "NUNCA lee RPE\nni Feedback" .- ATH
```

> **Clave de diseño que conviene repetir:** `Admin` es un rol **global** de toda la plataforma, mientras que `Manager` y `Athlete` son roles **por club** (`memberships`). La misma persona puede ser `Manager` en *Club Demo* y `Athlete` en *Club Dos*.

---

## 2. Mapa completo de todas las pantallas de la app

Para que tengas el «plano del edificio» entero en la cabeza:

| Zona | URL | Quién entra | Qué se hace ahí |
|---|---|---|---|
| **Públicas** | `/login`, `/register` | Cualquiera | Iniciar sesión o crear cuenta nueva (con avatar por defecto) |
| **Legales** | `/privacy`, `/terms`, `/account-deleted` | Cualquiera | Política de privacidad, Términos del servicio y pantalla tras borrar cuenta |
| **Panel / Analítica** | `/dashboard` | Athlete / Manager | Gráficas interactivas, evolución semanal, filtros/rangos, Volume Alert >10 %, export CSV/JSON y actualización SSE en vivo |
| **Entrenamiento** | `/training` | Athlete / Manager | Plantillas de entrenamiento (Manager), sesiones asignadas/customizadas/libres y registro de métricas + RPE (Athlete) |
| **Clubes** | `/club` | Todos (4 vistas SSR) | Catálogo/invitaciones (sin club), gestión de clubes (Admin), panel completo de solicitudes/grupos/miembros/PDFs (Manager), vista de club (Athlete) |
| **Perfil de club** | `/club/members/[userId]` | Miembros del club | Nick, avatar y estadísticas agregadas (solo si opt-in; nunca RPE ni Feedback) |
| **Eventos** | `/events`, `/events/[id]` | Miembros del club | Calendario de eventos futuros/pasados, crear/cancelar Event, pedir/aprobar plaza, **EventChat en vivo** y **Feedback privado** |
| **Social** | `/contacts`, `/contacts/[id]` | Usuarios con sesión | Solicitudes de Contact (requiere compartir Grupo), indicador **En línea / Desconectado** en vivo y **chat DM 1-a-1** en tiempo real |
| **Notificaciones** | `/notifications` | Usuarios con sesión | Bandeja de avisos en vivo por SSE (40+ tipos: creación, edición, borrado y avisos legales obligatorios) |
| **Ajustes y GDPR** | `/settings` | Usuarios con sesión | Nick, email, contraseña, subir/borrar avatar, preferencias de avisos, consentimiento de salud Art. 9, **Exportación ZIP (OTP)** y **Borrado de cuenta (OTP)** |
| **Panel Admin** | `/admin/accounts`, `/admin/reports` | Solo Admin (`404` al resto) | Lista/ficha/bloqueo/rol/borrado de cuentas y moderación humana de mensajes denunciados |
| **Correo demo** | `/mailpit/` | Con usuario `demo` | Bandeja interna de Docker donde llegan los códigos OTP y avisos por correo |

---

## 3. Cómo y por qué acotamos el proyecto (`#238`)

En un proyecto grande de 5 personas durante varias semanas, el mayor peligro es **intentar abarcar demasiado y entregar módulos a medias** — y el subject avisa claramente: **«Non-functional or incomplete modules = 0 points»**.

Por eso a mitad de desarrollo acordamos el ticket **`#238` (`docs(scope): flujos de demo y límites de desarrollo`)** con 4 fronteras claras:

1. **Los Flujos 0–9 mandan sobre todo lo demás:** toda la app se organiza alrededor de **10+1 flujos reales de uso** que demuestran punto por punto los **20 puntos de módulos** implementados (`7 Majors × 2 = 14 pts` + `6 Minors × 1 = 6 pts`; mínimo exigido `14 pts`, tope con bonus `19 pts`).
2. **Definición de «hecho»:** cada flujo debe funcionar en Chrome real sobre HTTPS (`make` limpio), con **0 errores ni warnings en consola**, permisos comprobados en servidor (`403`/`404`), validación en front y back, y tests automáticos de sus reglas de dominio.
3. **Límite realista de concurrencia (las 4 reglas de `#238`):** protegemos todo lo que puede provocar un usuario real o un evaluador con 2 navegadores/pestañas/doble clic (botón desactivado, índice único con `409`, update condicional de estado y bloqueo/comprobación del padre en transacción). Las combinaciones exóticas de sucesos independientes en el mismo milisegundo se documentan como **`Known limit`** y no bloquean la entrega.
4. **Etiqueta `post-entrega`:** cualquier mejora cosmética o de borde que no rompa un flujo de `#238`, la seguridad ni la integridad de datos se etiqueta `post-entrega` para no poner en riesgo la estabilidad antes de la defensa.

---

## 4. La historia completa de los 11 Flujos (`0` a `9` + `8b`)

En la defensa no enseñamos pantallas sueltas sin sentido: contamos **una sola historia continua** recorriendo los flujos en orden (los marcados con **★ TÚ** son los que llevas tú):

```mermaid
flowchart TD
    F0["Flujo 0 — Base, Infra y Legal\nRebeca (infra/SSR) + ★ TÚ (legal /privacy /terms)"]
    F1["Flujo 1 — Registro, Perfil y Avatar\nJean (registro/avatar defecto/settings) + Dani (subir avatar WebP)"]
    F2["★ Flujo 2 — Admin crea, edita y borra Club + nombra Manager ★\nTÚ (Marta)"]
    F3["★ Flujo 3 — Athlete entra al Club, Grupos, Club Profile + PDF ★\nTÚ (org/grupos/Club Profile) + Dani (PDF Club Resources)"]
    F4["Flujo 4 — Plan de Entrenamiento\nJean (Training Template → copia por valor → /training)"]
    F5["Flujo 5 — Métricas, RPE y Analytics Dashboard\nJean (SessionLog → /dashboard, gráficas, filtros, export, SSE, Volume Alert)"]
    F6["Flujo 6 — Events, Plazas, Feedback y EventChat\nDani (Event/Spot/Feedback) + Jacobo (EventChat en vivo)"]
    F7["Flujo 7 — Social: Contacts, Presencia Online y DM 1-a-1\nJacobo (aceptar/borrar Contact, online/offline, reconexión SSE, DM, denuncia)"]
    F8["★ Flujo 8 — Expulsión y Permisos 403 ★\nTÚ (expulsión del club + 403) + Dani (expulsión de Event)"]
    F8B["★ Flujo 8b — Panel Admin: Denuncias y Cuentas ★\nTÚ (/admin/reports) + Rebeca (/admin/accounts)"]
    F9["★ Flujo 9 — Cierre GDPR: Exportación ZIP y Borrado con OTP ★\nTÚ (Marta)"]

    F0 --> F1 --> F2 --> F3 --> F4 --> F5 --> F6 --> F7 --> F8 --> F8B --> F9

    style F2 fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:2px
    style F3 fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:2px
    style F8 fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:2px
    style F8B fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:2px
    style F9 fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:2px
```

### Explicación clara de cada flujo (qué pasa y para qué existe)

| Flujo | Qué ocurre en la app (paso a paso) | Qué módulos demuestra | Quién lo defiende |
|---|---|---|---|
| **0 · Base, HTTPS, SSR y Legal** | Arranca todo con `make` + `make seed`. Solo NGINX escucha en `https://localhost:8443`. `.env` fuera de Git. `make test` y `make test-nginx` en verde. Enlaces en el footer a `/privacy` y `/terms` con texto definitivo. `Ctrl+U` enseña datos ya renderizados en el HTML (SSR) y `<meta>` SEO en públicas. | **Web**, **ORM**, **SSR**, **GDPR** + Obligatorios | **Rebeca** (infra/SSR) + **TÚ** (legal) |
| **1 · Registro, Perfil y Avatar** | Una persona nueva (`demo.nuevo@test.local`) se registra en `/register` (validación cliente + Zod servidor), recibe un **avatar por defecto**, entra en `/settings`, edita su nick/privacidad/consentimiento de salud Art. 9 y puede subir/borrar su propia foto (re-codificada a WebP sin EXIF/GPS, máx. 8 MB). | **User Management**, **File Upload**, **GDPR** | **Jean** + **Dani** (avatar) |
| **2 · Crear, editar y borrar Club** | `admin@demo.local` crea un club (`Club Defensa`) y nombra Manager a `noclub@demo.local`. Después `noclub@demo.local` (como Manager) edita el club (descripción/zona horaria), programa su **borrado a 30 días** (con email y aviso obligatorio a miembros) y lo cancela/deja programado. | **Organization System**, **Permissions** | **★ TÚ (Marta)** |
| **3 · Entrada al Club, Grupos, Perfil y PDF** | Un usuario pide entrar (`requesting@demo.local`) y el Manager aprueba; otro (`invited@demo.local`) acepta su invitación. El Manager crea un **Group** (nivel + objetivo) y asigna al Athlete. Se abre un **Club Profile** (`/club/members/[userId]`: nick/avatar + stats solo si opt-in, nunca RPE). El Manager sube un **PDF** a Recursos del club (probando también 1 archivo inválido rechazado), el Athlete lo ve/descarga y el Manager lo borra. | **Organization System**, **User Interaction**, **File Upload** | **★ TÚ (Marta)** + **Dani** (PDF) |
| **4 · Plan de Entrenamiento** | El Manager crea una **Training Template** en `/training` y la asigna a un Grupo. Las sesiones se **copian por valor** (editar la plantilla luego no altera lo ya asignado). Al Athlete le salta la notificación y ve sus sesiones en `/training` (junto a sesiones customizadas y libres). | **Web**, **Notifications** | **Jean** |
| **5 · Métricas, RPE y Analytics** | El Athlete marca una sesión completada con distancia, tiempo y **RPE (1–10)**. En `/dashboard` ve evolución semanal, 3 gráficas interactivas Recharts, filtros/rangos de fecha, **Volume Alert** si sube > 10 % semanal y exportación **CSV/JSON**. El Manager ve a `athlete1` con actualización **SSE en vivo** (registrando `audit_log` al leer RPE) y con `athlete3` (sin consentimiento) el RPE queda oculto. | **Analytics Dashboard (Major)**, **Real-time**, **GDPR** | **Jean** |
| **6 · Eventos, Plazas, Feedback y EventChat** | El Manager crea un `Event`, el Athlete pide plaza (`Spot Request`) y el Manager la aprueba (el contador de apuntados sube en vivo por SSE). Chatean en tiempo real en **`<EventChat />`** con 2 ventanas. En un evento pasado de plantilla (`Rodaje con el grupo`), el Manager escribe **Feedback privado** (solo con consentimiento). Si el evento se cancela, el chat pasa a solo lectura. | **User Interaction**, **Real-time**, **Notifications** | **Dani** (Event/Feedback) + **Jacobo** (EventChat en vivo) |
| **7 · Social: Contacts, Presencia y DM** | Dos Athletes que comparten Grupo (`athlete1` y `athlete3`) aceptan su solicitud de **Contact** en `/contacts`, ven su estado **En línea / Desconectado** en tiempo real (incluyendo prueba de desconexión/reconexión SSE), chatean por **DM 1-a-1**, denuncian un mensaje y **eliminan el Contact** (el DM pasa a solo lectura conservando historial). | **User Interaction**, **Real-time**, **User Management** | **Jacobo** |
| **8 · Expulsión y Permisos (`403`)** | El Manager expulsa a un Athlete de un Event (deja de escribir en su chat) y a otro del club. Se comprueba que un Athlete intentando una acción de Manager recibe **`403 Forbidden`** en servidor. Además se enseña el **Design System** (19 componentes propios) y la vista **responsive móvil** en DevTools. | **Advanced Permissions**, **Organization System**, **Design System** | **★ TÚ (Marta)** + **Dani** (expulsión Event) |
| **8b · Panel Admin (`/admin/reports` y `/admin/accounts`)** | Al Admin le llega una **notificación obligatoria** por la denuncia del Flujo 7. Abre `/admin/reports/[messageId]` (lectura auditada en `audit_log`), revisa el hilo humano (`ADR 0003`) y retira el mensaje o desestima. En `/admin/accounts` lista/edita nick, bloquea/desbloquea, cambia rol global y comprueba la protección del **último Admin**. | **Advanced Permissions**, **User Management**, **Notifications** | **★ TÚ (`/admin/reports`)** + **Rebeca (`/admin/accounts`)** |
| **9 · Cierre GDPR (ZIP + Borrado OTP)** | Con `demo.nuevo@test.local` en `/settings`: solicita **exportación ZIP**, mete el OTP recibido en `/mailpit/` y descarga el ZIP (`data.json` con `access_log` dentro, CSVs protegidos contra CSV injection, `README.txt`). Después solicita **borrado definitivo**, mete el OTP → redirige a `/account-deleted` y llega el **email de confirmación** a `/mailpit/`. | **GDPR Compliance (Minor)** | **★ TÚ (Marta)** |

---

## 5. Qué SÍ hace StrideSync vs qué NO hace a propósito (para responder sin dudar)

Si el evaluador pregunta *«¿y por qué no habéis metido X?»*, tener esta tabla en la cabeza demuestra **criterio de producto e ingeniería**, no olvido:

| Qué quedó FUERA a propósito | Por qué lo descartamos (argumento sólido para la defensa) |
|---|---|
| **OAuth (Google/42) y 2FA (TOTP)** | Eran opcionales en `#238` y ya superábamos holgadamente los 19 pts puntuables (tenemos 20 pts con 7 Majors + 6 Minors). Las tablas `accounts`/`recovery_codes` quedaron reservadas vacías del esquema inicial y lo declaramos abiertamente en `README.md`. |
| **Moderación automática / filtros de palabras / denuncias anónimas** | Descartados en **`ADR 0003`**: automatizar bloqueos nos metería en el **Art. 22 RGPD** (decisiones automatizadas) y las denuncias anónimas exigirían CAPTCHAs/antiabuso. Solo moderación humana auditada y usuarios autenticados. |
| **Soporte para navegadores antiguos (IE / Safari antiguo)** | Descartado por acuerdo de equipo en `README.md`: el subject exige última versión estable de Chrome y nos permitió usar `<dialog>` nativo, CSS moderno de Tailwind 4 y HTTP/2 sin polyfills pesados. |
| **Microservicios / múltiples réplicas de Node / Redis / MinIO (S3)** | El subject exige arrancar con un solo comando en una máquina (`make`). Una sola instancia Next.js + PostgreSQL `LISTEN/NOTIFY` (`ADR 0001`) + volumen privado Docker (`ADR 0002`) cumple todos los requisitos con mucha menos superficie de fallo. |
| **Pagos, suscripciones o GPS en vivo (Strava)** | Fuera de los módulos del `README.md` y del alcance de `#238`; en StrideSync la distancia y duración se registran manualmente como *Session Metrics* opcionales. |
| **Buscador global de usuarios desconocidos para añadir amigos** | Decisión de privacidad: solo puedes pedir `Contact` a alguien con quien **ya compartes Grupo** dentro de un club. Nadie puede acosar o enumerar a corredores de otros clubes. |

---

➡️ **Siguiente paso:** ahora que ya tienes **el mapa completo de qué hace la app**, pasa al [Capítulo 00 (Parte B) — Por qué estas tecnologías, Docker y Tests](00-intro-tecnologias-docker-tests.md) o vuelve al [Índice](INDEX.md).
