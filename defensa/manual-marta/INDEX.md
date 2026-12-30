# Manual de Defensa de StrideSync — Edición Marta (`mvigara-`)

Guía completa para defender tu parte del proyecto **StrideSync** (`ft_transcendence`) explicando tanto **el todo** (cómo encaja la aplicación de punta a punta) como **las partes** (línea a línea del código real que escribiste y lideraste), escrita **desde cero** como si nunca hubieras hecho desarrollo web y con puentes a C/C++ (42).

> **Ubicación:** carpeta `defensa/manual-marta/` (disponible en GitHub para el equipo y el campus; excluida automáticamente del repo de 42 Vogsphere por `scripts/export-42-repo.sh`; complemento práctico de [`../reparto-defensa.md`](../reparto-defensa.md) y [`../chuleta-ensayo.md`](../chuleta-ensayo.md)).
> **Cómo usar este manual:** léelo en orden del capítulo `00` al `05`. Si cualquier concepto, diagrama o trozo de código te chirría o quieres bajar un nivel más, anótalo y lo ampliamos directamente dentro de su capítulo.

---

## Tu mapa exacto en la defensa (qué flujos y módulos defiendes tú)

En el guion acordado con el equipo ([`../reparto-defensa.md`](../reparto-defensa.md)), la demo recorre de forma continua los **flujos 0–9 de `#238`** en **5 bloques** (~45–50 min). **A ti te toca liderar el Bloque 3 y dos cierres clave del Bloque 5**, además de poder contestar sobre la arquitectura global, Docker y tests:

```mermaid
flowchart LR
    B0["Bloque 0 (~3 min)\nIntro equipo\n(Jean / Jacobo / Rebeca)"] --> B1["Bloque 1 (~7 min)\nInfra, ORM, SSR, Permisos\n(Rebeca)"]
    B1 --> B2["Bloque 2 (~10 min)\nUsuario, Entreno, Analytics\n(Jean)"]
    B2 --> B3["★ BLOQUE 3 (~9 min) ★\nTÚ (Marta)\nLegal + Clubes + Grupos +\nClub Profile + 403 +\nDesign System + Responsive"]
    B3 --> B4["Bloque 4 (~9 min)\nUploads, Eventos,\nFeedback, Notif UI\n(Dani)"]
    B4 --> B5A["Bloque 5A\nTiempo real, Chat, DM\n(Jacobo)"]
    B5A --> B5B["★ BLOQUE 5B ★\nTÚ (Marta)\nModeración /admin/reports\n(Flujo 8b)"]
    B5B --> B5C["Bloque 5C\n/admin/accounts\n(Rebeca)"]
    B5C --> B5D["★ BLOQUE 5D ★\nTÚ (Marta)\nCierre GDPR: ZIP + Borrado\n(Flujo 9)"]

    style B3 fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:3px
    style B5B fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:3px
    style B5D fill:#5938B7,color:#fff,stroke:#CCFF00,stroke-width:3px
```

### Tabla de flujos `#238` y requisitos del subject que defiendes tú

| Momento | Flujo `#238` / Subject | Qué enseñas en pantalla (en vivo) | Módulos que puntúan aquí | Capítulo del manual |
|---|---|---|---|---|
| **Base transversal** | Todo el sistema (apoyo a Bloque 1) | Entender la pila tecnológica, Docker, NGINX, `.env`, tests y CI para responder cualquier pregunta global | **Web (Major 2 pts)**, **ORM (Minor 1 pt)**, **SSR (Minor 1 pt)** | [Cap. 00](00-intro-tecnologias-docker-tests.md) |
| **Bloque 3 (inicio)** | **Flujo 0 (legal)** + Cap. III.2 | Enlaces del footer a `/privacy` y `/terms` (requisito eliminatorio si faltan o tienen huecos) | **GDPR Compliance (Minor 1 pt)** + Mandatory | [Cap. 01](01-shell-legal-design-system-responsive.md) |
| **Bloque 3 (UI)** | **Cap. III.3 (responsive)** + Design System | Tokens en `globals.css`, los 19 componentes propios en `ui/` (mínimo 10, 0 librerías UI externas) y vista móvil en DevTools | **Custom Design System (Minor 1 pt)** + **Web (Major 2 pts)** | [Cap. 01](01-shell-legal-design-system-responsive.md) |
| **Bloque 3 (Flujo 2)** | **Flujo 2 (crear/editar/borrar club)** | Como `admin@demo.local`: crear `Club Defensa` y nombrar Manager a `noclub@demo.local`; después como `noclub@demo.local` (Manager): **editar** descripción/zona horaria y programar **borrado a 30 días** (y cancelarlo) | **Organization System (Major 2 pts)** | [Cap. 02](02-organizaciones-grupos-club-profile-permisos.md) |
| **Bloque 3 (Flujo 3)** | **Flujo 3 (org + Club Profile)** | Aprobar solicitud de `requesting@demo.local`, aceptar invitación de `invited@demo.local`, crear un `Group` (nivel + objetivo) y añadir Athlete, abrir `/club/members/[userId]` (opt-in stats, nunca RPE/Feedback) | **Organization System (Major 2 pts)** + **User Interaction (Major 2 pts)** | [Cap. 02](02-organizaciones-grupos-club-profile-permisos.md) |
| **Bloque 3 (Flujo 8)** | **Flujo 8 (expulsión y 403)** | Expulsar a `invited@demo.local` del club, demostrar `403` en servidor cuando un Athlete intenta acción de Manager y explicar el invariante de último Manager | **Advanced Permissions (Major 2 pts)** + **Organization System** | [Cap. 02](02-organizaciones-grupos-club-profile-permisos.md) |
| **Bloque 5 — Parte B** | **Flujo 6 (UI EventChat)** + **Flujo 8b (`/admin/reports`)** | Tras la denuncia de Jacobo: enseñar notificación obligatoria al Admin, abrir `/admin/reports/[messageId]` (lectura auditada en `audit_log`), retirar mensaje o desestimar (`ADR 0003`) | **User Interaction (Major 2 pts)** + **Advanced Permissions** + **Notifications (Minor 1 pt)** | [Cap. 03](03-event-chat-y-moderacion-admin.md) |
| **Bloque 5 — Parte D** | **Flujo 9 (GDPR cierre)** | Con la cuenta `demo.nuevo@test.local`: pedir exportación ZIP con OTP (`/mailpit/`), enseñar contenido (`data.json` con `access_log` dentro, CSVs, `README.txt`), pedir borrado permanente con OTP → `/account-deleted` + email de confirmación | **GDPR Compliance (Minor 1 pt)** | [Cap. 04](04-gdpr-export-borrado-audit-deadlocks.md) |
| **Turno de preguntas y Cap. VIII** | Defensa oral + modificación en vivo | Responder preguntas difíciles (seguridad, concurrencia `40P01`, SSR, IA) y saber hacer un pequeño cambio rápido en `make dev` | Todos | [Cap. 05](05-preguntas-evaluador-y-cambio-en-vivo.md) |

---

## Índice de capítulos del manual

0. **[00A — Qué es StrideSync, qué se puede hacer en la app y cómo acotamos los flujos (`#238`)](00-que-hace-stridesync-y-sus-flujos.md)** *(¡Empieza por aquí!)*
   - Explicación global del producto para alguien que nunca lo ha visto, mapa de actores y todas las pantallas (URLs).
   - Recorrido de los **11 flujos (`0`–`9` + `8b`)** en una sola historia continua.
   - Cómo acotamos el alcance (`#238`) y tabla «qué SÍ hace vs qué NO hace a propósito (y por qué)».
1. **[00B — Introducción técnica: El todo, por qué estas tecnologías, Docker y Tests](00-intro-tecnologias-docker-tests.md)**
   - Cómo funciona una web de principio a fin (traducción C/C++ → Web).
   - Por qué elegimos Next.js, React, TypeScript, Tailwind, PostgreSQL, Prisma, Auth.js, Zod, SSE y NGINX (y qué alternativas descartamos).
   - Cómo funciona Docker, `docker-compose.yml`, el `Dockerfile` multi-stage, `nginx/app.conf` y `Makefile` (la parte de Rebeca explicada para principiantes).
   - Cómo funcionan los tests (`make test`, `tmpfs` Postgres, Vitest, SSR, NGINX) y el CI de GitHub Actions.
2. **[01 — Shell de la app, Textos Legales (`/privacy`, `/terms`), Custom Design System y Responsive](01-shell-legal-design-system-responsive.md)**
   - App Router: `layout.tsx`, grupos de rutas, páginas de error (`404`, `403`, `error.tsx`) y navegación.
   - Flujo 0 legal: `/privacy`, `/terms`, `<LegalLinks />` y por qué es requisito eliminatorio.
   - Custom Design System: tokens en `globals.css`, `cn()` (`tailwind-merge`), `<Button>`, `<Card>`, `<Modal>` (`<dialog>` nativo) y los 19 componentes propios.
   - Responsive (mobile-first) y accesibilidad (44 px táctil, contraste WCAG AA).
3. **[02 — Organizaciones, Grupos, Invitaciones, Club Profile y Permisos (`Flujos 2, 3 y 8`)](02-organizaciones-grupos-club-profile-permisos.md)**
   - El modelo de clubes en PostgreSQL/Prisma (`organizations`, `memberships`, `membership_requests`, `groups`).
   - Ciclo de vida del club: crear, nombrar Managers, editar, **borrado programado a 30 días** y purga automática.
   - Invitaciones, solicitudes (índice único parcial → `409`), Grupos y **Club Profile** (`/club/members/[userId]` sin filtrar nunca RPE/Feedback).
   - Seguridad real: `requireAuth` + `requireOrgRole` + matriz `ORG_ROLES` (`#2`) + las 4 reglas de concurrencia de `#238`.
4. **[03 — Chat de Eventos (`<EventChat />`) y Moderación Humana (`/admin/reports`, `Flujo 8b`)](03-event-chat-y-moderacion-admin.md)**
   - Cómo funciona `<EventChat />` en tiempo real suscribiéndose al stream SSE único sin perder el estado de solo lectura.
   - Por qué la moderación es 100 % humana (`ADR 0003`, DSA / GDPR Art. 22).
   - Flujo completo de una denuncia: notificación obligatoria al Admin, lectura del hilo auditada en `audit_log`, resolución (retirar mensaje vs desestimar) y bloqueo de borrado de Event con denuncia pendiente.
5. **[04 — Cumplimiento GDPR (`Flujo 9`), Exportación ZIP, Borrado de Cuenta, `audit_log` y Deadlocks (`ADR 0004`)](04-gdpr-export-borrado-audit-deadlocks.md)**
   - RGPD explicado sin rodeos (Art. 6, Art. 9 datos de salud, Art. 15/20 portabilidad, Art. 17 supresión).
   - Exportación ZIP con OTP: `email_otp_codes`, `Archiver`, protección CSV injection, descarga con `?token=...` (`docs/security/tokens.md`), volumen privado (`ADR 0002`) y purga a 7 días.
   - Borrado permanente de cuenta: `Cascade` vs `SetNull`, borrado de DM huérfano, email de confirmación y `/account-deleted`.
   - `audit_log` (sin foreign keys, sin contenido sensible, 12 meses) y **deadlocks PostgreSQL `40P01` (`ADR 0004` + `LockHarness`)** explicados con el problema de los filósofos de 42.
6. **[05 — Preguntas difíciles del evaluador y guía para el cambio en vivo (`make dev`)](05-preguntas-evaluador-y-cambio-en-vivo.md)**
   - Banco de preguntas frecuentes del evaluador con respuesta clara de 30 segundos y ruta exacta del código a enseñar.
   - Manual de supervivencia para el Cap. VIII (modificación en vivo en menos de 3 minutos con `make dev`).

---

## Puntos del proyecto (contexto rápido para recordar)

- **Implementados:** **20 puntos** (**7 Majors × 2 = 14 pts** + **6 Minors × 1 = 6 pts**).
- **Mínimo exigido:** 14 pts · **Tope puntuable con bonus:** 19 pts (tenemos 1 punto extra de colchón, pero recuerda: *"módulo incompleto o roto = 0 puntos"*).
- **Ojo si ven tablas vacías en el diagrama ER:** `accounts`, `recovery_codes` y las columnas `totp_*` / `email_2fa_enabled` quedaron reservadas del esquema inicial; **no** reclamamos OAuth ni 2FA como módulos.
