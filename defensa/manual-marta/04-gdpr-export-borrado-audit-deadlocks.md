# Capítulo 04 — Cumplimiento GDPR (`Flujo 9`), Exportación ZIP, Borrado de Cuenta, `audit_log` y Deadlocks (`ADR 0004`)

> **Cuándo defiendes esto:** en el **Bloque 5 — Parte D** (el gran cierre de la demo con la cuenta `demo.nuevo@test.local`) y en las preguntas técnicas más jugosas de la defensa.
> **Módulos que cubres aquí:** **GDPR Compliance (Minor — 1 pt)**, **Advanced Permissions (`audit_log`)** y la ingeniería de concurrencia que resuelve **deadlocks PostgreSQL (`40P01`)**.

---

## 1. ¿Qué exige el RGPD (GDPR) explicado para principiantes?

El **RGPD** (Reglamento General de Protección de Datos europeo) no es solo un texto legal aburrido: impone **4 obligaciones técnicas reales** que diseñamos directamente en el código y en la base de datos:

| Artículo RGPD | Qué significa en palabras llanas | Cómo lo cumple StrideSync |
|---|---|---|
| **Art. 6 (Licitud y transparencia)** | Decir claramente qué datos guardas y para qué | `/privacy` y `/terms` definitivos (Cap. 01) + retención documentada |
| **Art. 9 (Datos de salud)** | Los datos de salud requieren **consentimiento explícito y revocable aparte** | **RPE** y **Feedback** son datos de salud (`users.health_consent_at` + `version`). Sin consentimiento no se guardan ni se muestran; si se revoca, se purgan. Nunca van a logs ni a payloads SSE |
| **Art. 15 y 20 (Acceso y portabilidad)** | El usuario tiene derecho a saber quién miró sus datos y a llevárselos en formato abierto | **Exportación ZIP con OTP**: `data.json` (incluye `access_log`), CSVs y `README.txt` |
| **Art. 17 (Derecho de supresión)** | El usuario puede borrar su cuenta definitivamente sin quedar «atrapado» | **Borrado permanente con OTP** + tabla `Cascade`/`SetNull` + borrado de archivos en disco + email de confirmación |

---

## 2. Exportación de datos en ZIP con OTP (`Flujo 9 — Parte 1`)

### ¿Por qué pedimos un código OTP por email antes de exportar o borrar?
Imagina que alguien se deja el ordenador desbloqueado en la biblioteca 2 minutos. Si bastara un clic para descargarse todos sus datos de salud o borrarle la cuenta, sería un desastre. Por eso exigimos **verificación por código OTP de un solo uso** enviado por correo (en la demo lo lees al instante en `/mailpit/`):
- Guardamos solo el **hash** del código en `email_otp_codes` (nunca en texto claro), con caducidad y límite de intentos.
- El intento se reserva **fuera de la transacción** (`verifyOtpWithoutConsuming`) para que un fallo posterior nunca regale intentos infinitos contra fuerza bruta.

### Flujo completo de la exportación ZIP

```mermaid
sequenceDiagram
    actor User as Usuario (/settings)
    participant API as POST /api/gdpr/export/otp y /export
    participant Mail as Mailpit (/mailpit/)
    participant Gen as generateExport + Archiver
    participant Disk as Volumen /data/uploads/exports
    participant Down as GET /api/gdpr/export/{id}/download?token=...

    User->>API: 1. Pulsa "Solicitar código"
    API->>Mail: 2. Envía código OTP de 6 dígitos (solo hash en BD)
    User->>API: 3. Introduce OTP → solicita exportación
    API->>Gen: 4. Valida y consume OTP + crea fila DataExport (pending)
    Gen->>Disk: 5. Construye ZIP (.tmp → rename atómico) con:<br/>data.json (incluye access_log) · sessions.csv<br/>session_logs.csv · messages.csv · README.txt
    Gen->>Mail: 6. Envía email con enlace privado ?token=... (sin datos!)
    User->>Down: 7. Abre enlace de descarga (con sesión activa)
    Note over Down: Comprueba: requireApiAuth() +<br/>dueño === session.user.id +<br/>hash(token) + no caducado (7 días)
    Down-->>User: 8. Streaming del ZIP (Cache-Control: private, no-store)
```

### Los 4 detalles técnicos de ingeniería que te harán destacar en la defensa

1. **Protección contra *CSV Injection* (`web/src/lib/gdpr/export/csv.ts`, líneas 6–19):**
   - **¿Qué es CSV Injection?** Si un usuario escribe en un mensaje del chat `=HYPERLINK("http://malo.com", "Click")` y luego abre su `messages.csv` en Excel o Google Sheets, la hoja de cálculo **ejecutaría esa fórmula**.
   - **Nuestra defensa:** cualquier texto que empiece por `=`, `+`, `-`, `@`, `\t` o `\r` se neutraliza anteponiendo una comilla simple `'`:
   ```ts
   // web/src/lib/gdpr/export/csv.ts (líneas 6–12)
   const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

   export function neutralizeCell(value: string): string {
     return FORMULA_PREFIXES.some((prefix) => value.startsWith(prefix)) ? `'${value}` : value;
   }
   ```

2. **Token siempre en `?token=...`, nunca en la ruta (`docs/security/tokens.md` + `nginx/app.conf:131-134`):**
   - Al poner el token después de `?`, nuestro `log_format no_query` de NGINX lo recorta automáticamente de los logs de acceso, y el bloque `location ~ ^/api/gdpr/export/.+/download/?$` evita que salga en el log de errores.

3. **Almacenamiento en volumen privado y descarga en *streaming* (`ADR 0002` + `download/route.ts`):**
   - El ZIP se guarda en `/data/uploads/exports/` (jamás servido por NGINX).
   - **Código real — `web/src/app/api/gdpr/export/[id]/download/route.ts` (líneas 16–64):**
   ```ts
   const user = await requireApiAuth();
   if (user instanceof Response) return user;

   const { id } = await params;
   const token = new URL(request.url).searchParams.get("token");
   if (!UUID.test(id) || token === null || token === "") return notFound();

   // user.id viene de la sesión, nunca de la URL; 404 uniforme para no filtrar nada
   const relativePath = await findExportForDownload(user.id, id, token);
   if (relativePath === null) return notFound();

   // Streaming (nunca carga el ZIP entero en RAM) + un solo handle de archivo
   const handle = await open(path.join(UPLOADS_DIR, relativePath));
   ...
   return new Response(body, {
     headers: {
       "Content-Type": "application/zip",
       "Content-Disposition": 'attachment; filename="my-data.zip"',
       "Cache-Control": "private, no-store", // ningún proxy o navegador puede cachear datos personales
       "X-Content-Type-Options": "nosniff",
     },
   });
   ```

4. **Purga automática a los 7 días (`purge-expired-exports.ts`):** el job diario borra tanto los ZIPs caducados (> 7 días) como archivos `.tmp` huérfanos, y el borrado de cuenta los borra de inmediato.

---

## 3. Borrado permanente de cuenta con OTP (`Flujo 9 — Parte 2`)

### ¿Qué se borra (`Cascade`) y qué se conserva desvinculado (`SetNull`)?
Al borrar una cuenta no puedes hacer `DELETE` ciego de todo, porque romperías los chats y eventos de otros usuarios del club. Seguimos nuestra matriz **`docs/gdpr/account-deletion-table.md`**:

```mermaid
flowchart LR
    DEL["Usuario borra su cuenta\n(deleteAccountWithOtp)"]

    DEL --> CASC["SE BORRA EN CASCADA (Cascade)\n• Perfil (users) y OTPs\n• Memberships y group_members\n• SessionLogs (RPE/tiempos)\n• Free & Customized Sessions\n• Feedback RECIBIDO\n• Contacts, SpotRequests, Notifications\n• Archivos en disco: avatar + ZIPs"]

    DEL --> NULL["SE CONSERVA CON author = null (SetNull)\n(otros usuarios lo necesitan)\n• Mensajes en chats de Event\n• Mensajes en DM (si el otro sigue vivo)\n• Feedback ESCRITO como Manager\n• Events y Templates creados\n• Denuncias hechas o resueltas"]

    DEL --> DM["REGLA ESPECIAL DM\nSi el OTRO usuario tampoco tiene\ncuenta → se borra la conversación DM\ny todos sus mensajes"]

    DEL --> AUDIT["SE CONSERVA 12 MESES\n• Fila account_deleted en audit_log\n• Sin FK a users, solo UUIDs"]
```

### Orden exacto dentro de `web/src/lib/gdpr/delete-account.ts` (líneas 62–107 y 168–245)
1. **Fuera de la transacción:** `verifyOtpWithoutConsuming(...)` comprueba el hash del OTP y gasta 1 intento.
2. **Dentro de una sola transacción `READ COMMITTED`:**
   - Consume el OTP (`consumeIfUnusedFor` — si llegan dos peticiones simultáneas con el mismo código, solo una lo consume).
   - Escribe `account_deleted` en `audit_log` (si algo falla abajo, también hace rollback).
   - Bloquea `users` + todos los Admins (`lockAccountAndAdmins`) y rechaza con `LastAdminError` si era el último Admin activo.
   - Lee las rutas en disco de sus `avatars` y `dataExports` **antes** de que el `CASCADE` borre esas filas.
   - Si era el último Manager de algún club: **no se bloquea** (prevalece Art. 17 RGPD), pero avisa a todos los Admins (`notifyAdminsOfClubsWithoutManager`).
   - Bloquea sus conversaciones DM (`ORDER BY id FOR UPDATE`) y borra las que ya no tienen a nadie vivo (`deleteDirectMessagesLeftEmpty`, líneas 226–245).
   - Ejecuta `tx.user.delete({ where: { id: userId } })`.
3. **Después del `COMMIT`:**
   - Borra de disco los archivos de avatar y ZIPs (`deleteUploadedFiles`). Si falla borrar un fichero de disco, **no deshace** el borrado de cuenta (los jobs de limpieza de huérfanos lo recogerán).
   - Envía el **email de confirmación** (`sendAccountDeletedEmail`, líneas 146–157, *best-effort*: un error temporal de SMTP nunca impide el borrado) y redirige a **`/account-deleted`**.

---

## 4. `audit_log`: auditoría sin datos sensibles (`web/src/lib/gdpr/audit.ts`)

Tres preguntas que casi siempre caen sobre `audit_log`:
1. **¿Por qué NO tiene Foreign Key a `users`?** Porque si tuviera `ON DELETE CASCADE`, borrar la cuenta borraría las pruebas de quién accedió a sus datos; y si tuviera `SetNull`, perdería los IDs. Al ser columnas `uuid` sin FK, el registro **sobrevive 12 meses** tras el borrado (y luego lo limpia el job `purgeOldAuditRows`, `audit.ts:47-51`).
2. **¿Cómo garantizamos que nunca guarda RPE, Feedback ni texto de mensajes?** La tabla directamente **no tiene columna de texto/payload**, solo `(actor_id, subject_id, actor_role, action, resource, resource_id, created_at)` — y además TypeScript valida en compilación (`AuditEntry`, `audit.ts:19-28`) qué acciones puede registrar cada rol.
3. **¿Cómo ve el usuario sus accesos?** En el ZIP de exportación (`listAccessesToUser`, `audit.ts:69-92`), el campo `access_log` dentro de `data.json` lista los accesos hechos por terceros (`actorRole !== null`, p. ej. Manager leyendo RPE o Admin abriendo denuncia), **ocultando `actor_id`** para no exponer IDs internos de terceros y mostrando solo fecha, acción, recurso y rol.

---

## 5. Deadlocks PostgreSQL `40P01` y `ADR 0004` (explicado con *Philosophers* de 42)

¡Esta es la joya de la corona que te diferencia de cualquier proyecto medio de 42!

### ¿Qué es un deadlock (`40P01`)? — Puente directo a `philo` de 42
En **Philosophers** (42), si el Filósofo A coge el tenedor 1 y espera el tenedor 2, mientras el Filósofo B coge el tenedor 2 y espera el tenedor 1 → **se quedan bloqueados para siempre**.
En PostgreSQL pasa **exactamente igual** cuando dos peticiones simultáneas bloquean filas en **orden cruzado** (PostgreSQL detecta el ciclo y mata una de las dos con el error **`40P01: deadlock detected`**):

```mermaid
flowchart LR
    subgraph MAL["❌ SIN orden fijo (Deadlock 40P01)"]
        direction TB
        T1["Transacción 1 (Borrar cuenta)\n1. Bloquea users\n2. Pide organizations..."]
        T2["Transacción 2 (Cambiar Manager)\n1. Bloquea organizations\n2. Pide users..."]
        T1 -- "espera a T2" --> T2
        T2 -- "espera a T1" --> T1
    end

    subgraph BIEN["✅ CON orden global fijo (ADR 0004)"]
        direction TB
        O1["Nivel 1: users (ORDER BY id)"]
        O2["Nivel 2: organizations (ORDER BY id)"]
        O3["Nivel 3: conversations (ORDER BY id)"]
        O1 --> O2 --> O3
    end
```

### Cómo lo resolvimos en `ADR 0004` (dos ideas simples)
1. **Un solo `SELECT ... FOR UPDATE ORDER BY id` para todos los Admins (`web/src/lib/admin/lock-account-and-admins.ts`, líneas 27–44):**
   Cuando se borra, bloquea o degrada una cuenta, **una sola sentencia** bloquea la fila de la cuenta **y todas las filas de Admins ordenadas por `id`**.
   ```ts
   // web/src/lib/admin/lock-account-and-admins.ts (líneas 32–44)
   const locked = await tx.$queryRaw<LockedAccount[]>`
     SELECT id, role_global AS "roleGlobal", blocked_at AS "blockedAt"
     FROM users
     WHERE id = ${id}::uuid OR role_global = 'admin'
     ORDER BY id
     FOR UPDATE`;

   const target = locked.find((row) => row.id === id) ?? null;
   const anotherAdminLeft = locked.some(
     (row) => row.id !== id && row.roleGlobal === "admin" && row.blockedAt === null,
   );
   const isLastAdmin = target?.roleGlobal === "admin" && target.blockedAt === null && !anotherAdminLeft;
   ```
   - Si dos Admins se intentan borrar a la vez, ambos piden las filas en el mismo orden de `id`: uno gana, el segundo espera al `COMMIT`, relee las filas reales y ve `isLastAdmin === true` → **nunca se queda la plataforma sin Admin y jamás hay deadlock**.
2. **Jerarquía fija entre tablas (`users → organizations → conversations`):**
   Tanto `delete-account.ts` como `club-locks.ts` (`lockUserThenClub`) bloquean **siempre `users` primero y `organizations` después**. Incluso afinamos el tipo de bloqueo (`FOR NO KEY UPDATE` en `users` para que no choque con `KEY SHARE` de las foreign keys de `notifications`, `club-locks.ts:34-43`).
3. **Verificado de forma determinista con `LockHarness`:** en vez de cruzar los dedos con `Promise.all` y esperar que «por casualidad» coincidan dos peticiones, construimos un arnés de tests de integración (`LockHarness`, `web/tests/support/lock-harness.ts`) que pausa la Transacción 1 justo después de tomar el primer bloqueo, lanza la Transacción 2, verifica en `pg_stat_activity` que espera limpiamente en cola y confirma **0 deadlocks `40P01`** contra PostgreSQL 18 real.

---

➡️ **Último capítulo:** [Capítulo 05 — Banco de Preguntas Difíciles del Evaluador y Guía para el Cambio en Vivo (`make dev`)](05-preguntas-evaluador-y-cambio-en-vivo.md)
