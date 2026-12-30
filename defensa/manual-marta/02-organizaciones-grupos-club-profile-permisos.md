# Capítulo 02 — Organizaciones, Grupos, Invitaciones, Club Profile y Permisos (`Flujos 2, 3 y 8`)

> **Cuándo defiendes esto:** es el **núcleo de tu Bloque 3** (~9 min).
> **Módulos que puntúan aquí:** **Organization System (Major — 2 pts)**, **Advanced Permissions System (Major — 2 pts)** y tu parte de **User Interaction (Club Profile)**.

---

## 1. El modelo mental de los clubes y los dos niveles de roles

Un error muy común en principiantes de web es poner una sola columna `role` en la tabla `users` (`admin | manager | athlete`). **¿Por qué eso NO nos servía en StrideSync?**
Porque **una misma persona puede pertenecer a varios clubes con roles distintos**: puede ser **Manager** en *Club Demo* y **Athlete** en *Club Dos*.

Por eso separamos **dos niveles de rol** completamente independientes:
1. **Rol global (`users.role_global`):** `"admin"` o `"user"`. Un `Admin` gestiona la plataforma (crea clubes, nombra Managers, modera denuncias), **nunca** puede ser Manager de un club (`AdminCannotBeManagerError`) y **nunca** lee RPE ni Feedback.
2. **Rol por club (`memberships.role`):** `"manager"` o `"athlete"`, en una tabla intermedia con clave primaria compuesta `(user_id, org_id)`.

```mermaid
erDiagram
    users ||--o{ memberships : "user_id (CASCADE)"
    organizations ||--o{ memberships : "org_id (CASCADE)"
    organizations ||--o{ membership_requests : "org_id (CASCADE)"
    users ||--o{ membership_requests : "user_id (CASCADE)"
    organizations ||--o{ groups : "org_id (CASCADE)"
    groups ||--o{ group_members : "group_id (CASCADE)"
    users ||--o{ group_members : "user_id (CASCADE)"

    organizations {
        uuid id PK
        text name UK "Único exacto"
        text description
        text timezone "IANA p.ej. Europe/Madrid"
        timestamptz delete_at "Si != null: borrado en 30 días"
    }
    memberships {
        uuid user_id PK,FK
        uuid org_id PK,FK
        enum role "manager | athlete"
    }
    membership_requests {
        uuid id PK
        uuid org_id FK
        uuid user_id FK
        enum kind "invite | request"
        enum status "pending | accepted | rejected | revoked"
    }
    groups {
        uuid id PK
        uuid org_id FK
        text name
        text level
        text objective
    }
```

> **¿Por qué `organizations.timezone`?** Porque el **Volumen Semanal** y las estadísticas del club se calculan de lunes 00:00 a lunes 00:00 en la **zona horaria del club** (p. ej. `Europe/Madrid`), no en UTC ni en la hora del navegador del usuario (`web/prisma/schema.prisma:160-163`).

---

## 2. Cómo decide `/club` qué vista pintar en el servidor (SSR por rol)

Una sola ruta (`/club`) sirve **4 vistas completamente distintas** según quién seas — y esa decisión se toma **100 % en el servidor** antes de enviar HTML (`web/src/app/(app)/club/page.tsx`):

```mermaid
flowchart TD
    REQ["GET /club (?orgId=...&view=...)"] --> AUTH["requireAuth()\nComprueba JWT + fila viva en BD\n(si borrado o bloqueado → /auth/signed-out)"]
    AUTH --> IS_ADMIN{"¿user.roleGlobal === 'admin'?"}
    IS_ADMIN -- "Sí" --> V_ADMIN["Vista Admin\nCreateClubForm + AdminClubsSection\n(crear clubes, nombrar/retirar Managers,\nprogramar/cancelar borrado a 30 días)"]
    IS_ADMIN -- "No" --> MYCLUBS["getMyClubs()"]
    MYCLUBS --> HAS{"¿Pertenece a >= 1 club?"}
    HAS -- "No" --> V_DIR["Vista sin club (Directorio)\nInvitaciones pendientes +\nSolicitudes enviadas + Catálogo"]
    HAS -- "Sí" --> VIEW{"¿view === 'directory'?"}
    VIEW -- "Sí" --> V_DIR
    VIEW -- "No" --> ROLE{"¿membership.role === 'manager'?"}
    ROLE -- "Sí" --> V_MGR["Vista Manager\nClubHeader + Solicitudes + Invitaciones +\nMiembros + Grupos + Recursos PDF"]
    ROLE -- "No" --> V_ATH["Vista Athlete\nClubHeader + Sus Grupos +\nMiembros (Club Profile) + Recursos PDF"]
```

**Código real — `web/src/app/(app)/club/page.tsx` (líneas 81–116):**
```tsx
export default async function ClubPage({
  searchParams,
}: {
  searchParams: Promise<{ orgId?: string | string[]; view?: string | string[] }>;
}) {
  const user = await requireAuth();
  if (user.roleGlobal === "admin") {
    const { clubs, candidates } = await getAdminClubWorkspace();
    return ( ... <CreateClubForm /> <AdminClubsSection /> ... );
  }

  const myClubs = await getMyClubs();
  if (myClubs.length > 0) {
    const { orgId, view } = await searchParams;
    const requestedOrgId = firstSearchParam(orgId);
    // Si el usuario inventa un ?orgId que no es suyo, cae en su primer club real
    const membership = myClubs.find((club) => club.orgId === requestedOrgId) ?? myClubs[0];
```

---

## 3. Flujo 2: Crear, editar y programar el borrado de un club (30 días)

El subject exige explícitamente en **Organization System (Major 2 pts)**: *«Create, edit, and delete organizations»*.

### Ciclo de vida del borrado a 30 días (y por qué NO borramos el club al instante)
Si un Admin pudiera borrar un club de un clic al instante, 50 atletas perderían su historial de entrenamientos sin previo aviso ni tiempo para descargar sus datos GDPR. Por eso diseñamos un **borrado programado en 2 fases**:

```mermaid
stateDiagram-v2
    [*] --> Activo: Admin crea club (createOrganization)
    Activo --> Activo: Manager edita descripción/timezone (updateOrganization)
    Activo --> BorradoProgramado: Admin pulsa "Programar borrado"\ndelete_at = now + 30 días\n+ email y aviso obligatorio a TODOS los miembros
    BorradoProgramado --> Activo: Admin pulsa "Cancelar borrado"\ndelete_at = null\n+ aviso obligatorio a TODOS los miembros
    BorradoProgramado --> EliminadoFisicamente: Job diario purgeExpiredOrganizations()\ncuando delete_at <= now
```

### Detalle técnico brillante que encanta a los evaluadores (`purge-expired-organizations.ts`)
En `web/prisma/schema.prisma`, `TrainingSession.organization` tiene **`onDelete: Restrict`** (prohíbe a nivel de base de datos borrar un club que todavía tenga sesiones, así ningún bug de código puede destruir un club por accidente).
Por eso, cuando caducan los 30 días, **`web/src/lib/org/purge-expired-organizations.ts` (líneas 18–39)** borra en un orden explícito dentro de una transacción con bloqueo de fila `FOR UPDATE`:

```ts
// web/src/lib/org/purge-expired-organizations.ts (líneas 19–37)
const deleted = await db.$transaction(
  async (tx) => {
    const clubs = await tx.$queryRaw<{ id: string; delete_at: Date | null }[]>`
      SELECT id, delete_at FROM organizations WHERE id = ${candidate.id}::uuid FOR UPDATE`;
    if (clubs.length === 0) return false;
    const club = clubs[0];
    // Comprobación bajo bloqueo: si el Admin acaba de cancelar el borrado hace 1 ms, NO borra
    if (club.delete_at === null || club.delete_at > now) return false;

    // 1. Feedback de eventos de este club (tiene onDelete: SetNull)
    await tx.feedback.deleteMany({ where: { event: { orgId: candidate.id } } });
    // 2. Sesiones del club (TrainingSession tiene onDelete: Restrict; borra en cascada session_logs)
    await tx.trainingSession.deleteMany({ where: { orgId: candidate.id } });
    // 3. Organización (cascada: memberships, requests, groups, templates, events, chats, club_resources)
    await tx.organization.delete({ where: { id: candidate.id } });
    return true;
  },
  { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
);
```

---

## 4. Flujo 3: Invitaciones, Solicitudes, Grupos y Club Profile

### Invitaciones vs Solicitudes (`membership_requests`)
Guardamos ambas en una misma tabla `membership_requests` con `kind: "invite" | "request"` y `status: "pending" | "accepted" | "rejected" | "revoked"`:
- **Invitación (`invite`):** la envía el Manager (`invited@demo.local`) → la acepta o rechaza el usuario.
- **Solicitud (`request`):** la envía el usuario (`requesting@demo.local`) → la aprueba o rechaza el Manager.
- **Regla anti-duplicados en PostgreSQL:** existe un **índice único parcial** (`WHERE status = 'pending'`) sobre `(org_id, user_id)` (migración `20261116190000_membership_request_pending_unique`). Aunque dos peticiones lleguen al mismo milisegundo (doble clic), PostgreSQL rechaza la segunda (`P2002`) y la app responde limpiamente sin duplicar.

### Grupos (`groups` + `group_members`)
Cada club organiza a sus Athletes en **Grupos** con dos atributos independientes: **`level`** (p. ej. Iniciación, Avanzado) y **`objective`** (p. ej. maratón, 10K, media distancia). Un Athlete puede pertenecer a varios Grupos, y **compartir al menos un Grupo** es lo que luego habilita poder enviarse solicitudes de **Contact** (Flujo 7).

### Club Profile (`/club/members/[userId]` — privacidad estricta)
En `web/src/app/(app)/club/members/[userId]/page.tsx` (líneas 10–25) y `web/src/lib/org/club-profile-queries.ts` (líneas 107–159):
- **Quién puede verlo:** solo miembros del mismo club (`ORG_ROLES["clubProfile.read"] = ["manager", "athlete"]`). **Ni siquiera el Admin** entra aquí.
- **Qué enseña siempre:** nick, foto, rol en el club y fecha de incorporación.
- **Qué enseña solo si el usuario activó `statsPublic` (opt-in, desactivado por defecto):** distancia total, sesiones completadas y frecuencia semanal de las últimas 6 semanas del club.
- **Qué NUNCA lee ni devuelve (ni siquiera hace el `SELECT` en SQL):** email, **RPE** ni **Feedback**.

**Código real — `web/src/lib/org/club-profile-queries.ts` (líneas 133–149):**
```ts
  // Si statsPublic es false, NI SIQUIERA consulta la tabla session_logs
  const stats = membership.user.statsPublic
    ? await fetchClubProfileStats(
        normalizedOrgId,
        normalizedTargetId,
        membership.organization.timezone,
        now,
        db,
      )
    : null;
```
> **Detalle de robustez (línea 116):** antes de consultar a Prisma validamos `if (!isDbId(orgId) || !isDbId(targetUserId)) return null;`. Si alguien teclea `/club/members/hola-mundo` en la URL, devuelve `404` limpio en vez de un `500` de PostgreSQL por UUID malformado.

---

## 5. Flujo 8: Expulsión, Último Manager y Sistema de Permisos (Major 2 pts)

### Regla del «Último Manager» (un detalle súper importante de negocio + GDPR)
Hay dos situaciones distintas que conviene distinguir muy bien en la defensa:
1. **Un Admin intenta quitar el rol de Manager (`removeManager`, `organization-service.ts:87`):** **BLOQUEADO (`LastManagerError`)** si es el último Manager del club. Un Admin no puede dejar un club huérfano queriendo.
2. **El último Manager decide abandonar el club o borrar su cuenta (`leaveClub` / `deleteAccount`):** **NO SE BLOQUEA**, porque el **derecho de supresión GDPR (Art. 17)** prevalece — nadie puede quedar «secuestrado» en un club. En su lugar, **`web/src/lib/org/club-without-manager.ts` (líneas 23–50)** bloquea la fila del club (`FOR UPDATE`), vuelve a contar cuántos Managers activos quedan y, si quedan `0`, envía una **notificación obligatoria (`CLUB_WITHOUT_MANAGER`) a todos los Admins** (imposible de desactivar).

### Cómo funciona nuestra arquitectura de permisos (por qué NO basta el JWT ni ocultar botones)

```mermaid
sequenceDiagram
    actor Atacante as Athlete (o alguien con curl)
    participant Action as Server Action / Page
    participant Auth as getCurrentUser()
    participant Role as requireOrgRole()
    participant Matrix as ORG_ROLES (#2)
    participant DB as PostgreSQL

    Atacante->>Action: Intenta acción de Manager (p. ej. crear Grupo en orgId X)
    Action->>Role: requireOrgRole(orgId, ORG_ROLES["group.write"])
    Role->>Auth: 1. Lee JWT de cookie HttpOnly
    Auth->>DB: 2. SELECT id, email, nick, role_global, blocked_at FROM users WHERE id = ?
    Note over Auth,DB: Si fue borrado o blocked_at != null → redirect /auth/signed-out
    Role->>DB: 3. SELECT role FROM memberships WHERE user_id = ? AND org_id = ?
    Role->>Matrix: 4. ¿role está en ["manager"]?
    alt No es miembro del club
        Role-->>Atacante: notFound() → HTTP 404 (no revela si el club existe)
    else Es miembro, pero es "athlete"
        Role-->>Atacante: forbidden() → HTTP 403 (Acceso denegado)
    else Es "manager"
        Role-->>Action: OK → ejecuta servicio
    end
```

- **Por qué `404` si no eres miembro y `403` si eres Athlete del club (`web/src/lib/permissions/require-org-role.ts:15-26`):**
  - Si un desconocido prueba IDs de clubes ajenos, recibir `404` **no le filtra si ese club existe o no** (anti-enumeración).
  - Si ya eres miembro (`athlete`) y pruebas una acción de `manager`, recibes **`403 Forbidden`** (`web/src/app/forbidden.tsx`).
- **Por qué `getCurrentUser` usa `cache()` de React (`web/src/lib/permissions/current-user.ts:20`):** durante el render de una misma página, `AppLayout`, `ClubPage` y sus componentes comparten **una sola lectura a PostgreSQL** en vez de hacer 4 queries repetidas; pero en cada petición nueva o Server Action **siempre** vuelve a leer la BD para enterarse al instante si la cuenta fue bloqueada o borrada.
- **Un único espejo de la matriz de permisos (`web/src/lib/permissions/org-roles.ts`):** todas las acciones por club consultan `ORG_ROLES["group.write"]`, `ORG_ROLES["member.expel"]`, etc., verificadas por una batería entera de tests de integración contra PostgreSQL real (`web/tests/integration/permissions-*.db.test.ts`).

### Las 4 reglas de concurrencia de `#238` (resumen para recitar si preguntan)
Cuando dos personas hacen clic a la vez sobre lo mismo (p. ej. dos Managers aprobando la misma solicitud, o doble clic rápido), nos protegemos en **4 capas**:
1. **UI:** botón `disabled` mientras se envía (`isPending` / `submitting`).
2. **Base de datos:** índices únicos / parciales que devuelven conflicto (`409` / `P2002`).
3. **Update condicional de estado:** `UPDATE ... WHERE id = ? AND status = 'pending'` (solo 1 de los 2 Managers actualiza 1 fila; el segundo ve `count === 0` y recibe error limpio).
4. **Comprobación del padre en la misma transacción:** bloquear la fila padre (`FOR UPDATE` / `FOR NO KEY UPDATE`) y comprobar que no está borrado/cancelado antes de escribir hijos.

---

➡️ **Siguiente capítulo:** [Capítulo 03 — Chat de Eventos (`<EventChat />`) y Moderación Humana (`/admin/reports`, `Flujo 8b`)](03-event-chat-y-moderacion-admin.md)
