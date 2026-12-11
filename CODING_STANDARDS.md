# Coding Standards

Criterios de revisión para `code-review` (las comprobaciones mecánicas viven en ESLint, TypeScript y Vitest).

## Separación de capas

- **Repositorios** (`*Repository`, `Prisma*Repository`, `InMemory*Repository`): solo acceso a datos y transacciones; no comprueban permisos de usuario.
  - Excepción: `EventChatRepository` (`web/src/lib/events/chat-repository.ts`, #337) comprueba el acceso al chat del Event (`chatAccess`) dentro de su transacción y bajo bloqueo, para que la regla se cumpla en el momento de escribir el mensaje (regla 4 del #238). Las Server Actions siguen comprobando antes el rol con `requireOrgRole`; viven en `chat-actions.ts` y se prueban en `chat-actions.test.ts`.
- **Servicios** (`*Service`): validan entrada, comprueban membresía y rol vigente en base de datos y aplican las reglas de dominio.
- **Server Actions** (`web/src/lib/<modulo>/actions.ts`): validan rol en la entrada con `requireOrgRole` / `requireAuth` / `requireAdmin` (fuera de `try/catch`), eligen el permiso de `ORG_ROLES` que coincide con el alcance de la acción y traducen errores de dominio a señales de Next.js (`notFound()`, `forbidden()`) o `{ success: false, error }`.
- **Tests de acciones**: toda Server Action añadida o modificada en `web/src/lib/<modulo>/actions.ts` debe quedar cubierta en `web/tests/unit/<modulo>/actions.test.ts`.
- **Paridad de repositorios**: cuando un módulo tenga suite de contrato compartida (`*-repository-contract.ts`), los casos nuevos de repositorio se añaden en el contrato para validar a la vez la implementación en memoria y la de Prisma.

## Autorización y anti-enumeración

- **404 (`NotFoundError`)**: para recursos de otro club, identificadores inexistentes, actores fuera del club, recursos personales de ex-miembros que salieron del club (#150), intentos de un Athlete de leer recursos privados de otro Athlete y rutas de Admin (`requireAdmin` / `requireApiAdmin`) para quien no es Admin (#199, decidido en #2) — evita revelar existencia de IDs o del panel.
- **403 (`ForbiddenError`)**: cuando un miembro legítimo del club intenta una acción sobre un recurso visible para él reservada a otro rol dentro de su propio club (p. ej. un Athlete llamando a una acción de Manager, o un Manager intentando editar/borrar una `Free Session` de un Athlete activo).

## Concurrencia y validación

- **Bloqueos Postgres frente a FKs (`FOR UPDATE` vs `FOR NO KEY UPDATE`)**: un `INSERT` en una tabla hija toma `FOR KEY SHARE` sobre la fila padre por su foreign key; en Postgres, `FOR NO KEY UPDATE` no bloquea contra `FOR KEY SHARE`, así que las guardias que dependen de que no exista ninguna fila hija (p. ej. `SESSION_ALREADY_LOGGED` frente a `SessionLog`) deben bloquear la fila padre con `FOR UPDATE`.
- **Esquemas Zod en actualizaciones parciales**: no reutilizar `.nullable().default(null)` en esquemas de edición (sobrescribiría con `null` cualquier campo omitido); usar `.nullable().optional()` para distinguir campo omitido (`undefined`, conservar) de borrado explícito (`null`).

## Datos de salud y privacidad

- **Minimización con `select`**: al consultar tablas con datos de salud (`session_logs`, `feedback`) solo para comprobar existencia o relaciones, usar `select` explícito (p. ej. `select: { sessionId: true }`) sin cargar `rpe` ni `body`.
- **Notificaciones y SSE**: los payloads llevan únicamente identificadores (`*Id`), nunca RPE, Feedback ni texto sensible.

## Terminología y alcance

- Usar el vocabulario de `CONTEXT.md` (`Organization`, `Group`, `Training Template`, `Template Session`, `Customized Session`, `Free Session`, `Spot Request`, `Session Metrics`).
- Concurrencia fuera de los flujos de demo de #238 (carreras entre sucesos independientes en el mismo milisegundo) se documenta con `Known limit (#238)` en lugar de añadir tests o complejidad innecesaria.
