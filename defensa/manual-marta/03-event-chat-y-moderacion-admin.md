# Capítulo 03 — Chat de Eventos (`<EventChat />`) y Moderación Humana (`/admin/reports`, `Flujo 8b`)

> **Cuándo defiendes esto:** en el **Bloque 5 — Parte B** (justo después de que Jacobo denuncie un mensaje desde el chat en vivo) y si el evaluador pregunta por la interfaz del chat de eventos (`<EventChat />`) que construiste tú.
> **Módulos que cubres aquí:** **User Interaction (Major — 2 pts)**, **Advanced Permissions (Major — 2 pts)** y **Complete Notification System (Minor — 1 pt)**.

---

## 1. Cómo funciona `<EventChat />` sin filtrar datos por el tiempo real

Si nunca has programado un chat web, la tentación normal es meter el texto del mensaje dentro del evento en tiempo real y enviarlo a todo el mundo. **En StrideSync NO hacemos eso (y es una decisión clave de seguridad):**

1. El stream SSE (`/api/events`) actúa solo como un **timbre**: avisa *"ha llegado un mensaje nuevo en el evento X"* llevando **solo IDs (`orgId`, `eventId`)**, **jamás el texto del mensaje**.
2. Al oír el timbre, `<EventChat />` (`web/src/components/events/EventChat.tsx`) hace un `fetch` a `GET /api/orgs/<orgId>/events/<eventId>/messages?after=<últimoId>` (aprovechando que `messages.id` es un `bigint` creciente!).
3. Ese endpoint **vuelve a comprobar permisos en el servidor** antes de entregar el texto. Si un Athlete acaba de ser expulsado, el servidor devuelve `403` o cambia `access` a `"read"` (solo lectura) y el chat se bloquea automáticamente.

```mermaid
sequenceDiagram
    actor Manager as Ventana A (Manager)
    participant Action as postEventMessageAction
    participant PG as PostgreSQL (LISTEN/NOTIFY)
    participant SSE as Stream SSE (/api/events)
    actor Athlete as Ventana B (<EventChat />)
    participant API as GET /api/orgs/.../messages

    Manager->>Action: 1. Envía "Nos vemos en la pista"
    Action->>PG: 2. INSERT INTO messages + NOTIFY ft_events (SOLO IDs!)
    PG-->>SSE: 3. Tras COMMIT, entrega ping { orgId, eventId }
    SSE-->>Athlete: 4. Evento event_message_created (sin texto)
    Athlete->>API: 5. fetch(".../messages?after=42")
    Note over API: Comprueba requireAuth +<br/>acceso vigente al Event en BD
    API-->>Athlete: 6. { access: "write", messages: [{ id: "43", body: "..." }] }
    Note over Athlete: mergeMessages() añade sin duplicar<br/>y hace auto-scroll al final
```

### Detalles reales de `<EventChat />` que conviene saber enseñar
**Código real — `web/src/components/events/EventChat.tsx` (líneas 109–175):**
```tsx
  const fetchMessages = useCallback(
    async (afterId?: string) => {
      try {
        const query = afterId ? `?after=${encodeURIComponent(afterId)}` : "";
        const response = await fetch(`/api/orgs/${orgId}/events/${eventId}/messages${query}`);
        if (response.status === 403 || response.status === 404) {
          router.refresh();
          return;
        }
        if (!response.ok) return;

        const data = (await response.json()) as MessagesApiResponse;
        setAccess(data.access);
        setMessages((prev) => (afterId ? mergeMessages(prev, data.messages) : data.messages));
      } catch { ... }
    },
    [orgId, eventId, router],
  );
```
- **Un único stream compartido:** `useOptionalNotifications()` (línea 75) engancha `<EventChat />` al mismo stream SSE de `AppLayout` (`ADR 0001`). Nunca abre un segundo `EventSource`.
- **Retirada instantánea en vivo (líneas 151–157):** cuando escucha `EVENT_MESSAGE_DELETED_CHANNEL` (disparado tanto si borra un Manager como si **tú como Admin retiras el mensaje en `/admin/reports`**), marca `{ deleted: true, body: null }` al instante sin recargar la página.
- **Reconexión limpia (líneas 159–165):** en eventos `"open"` y `"resync"` del stream SSE, llama a `fetchMessages()` para ponerse al día si se perdió la conexión.
- **Solo lectura automática:** cuando un evento se cancela (`cancelled`) o un Athlete es expulsado/retirado (`access === "read"`), desaparece la caja de envío pero **conserva la lectura del historial y el botón «Denunciar»** (en mensajes ajenos no retirados).
- **Anti-hydration mismatch (`createdAtLabel`, línea 28):** los mensajes iniciales de SSR traen la hora pre-formateada desde el servidor para que la hora de Node y la del navegador nunca difieran (evitando warnings en consola de React).

---

## 2. Por qué nuestra moderación es 100 % humana (`ADR 0003`)

Antes de mirar `/admin/reports`, ten muy clara esta decisión escrita en **`docs/adr/0003-moderacion-exclusivamente-humana.md`**:

- **¿Por qué NO pusimos un filtro automático de palabrotas o bloqueo automático por 3 denuncias?**
  1. **RGPD Art. 22 (decisiones automatizadas):** si un algoritmo sanciona o bloquea contenido/cuentas sin intervención humana, entras en el artículo 22 del RGPD (obligación de explicar la lógica del algoritmo, derecho a revisión humana y recurso específico).
  2. **DSA Art. 16 (Ley de Servicios Digitales):** toda decisión de retirada/restricción debe ser motivada y comunicada al afectado con la cláusula aplicada y cómo recurrir.
  3. **Sin denuncias anónimas en la app:** solo usuarios autenticados pueden denunciar mensajes que **ya tienen permiso para leer** (evitando CAPTCHAs y spam masivo). Para terceros sin cuenta existe el correo legal indicado en `/terms`.
- **Consecuencia clave:** el Admin **jamás** puede curiosear chats privados por su cuenta; **solo** puede abrir una conversación si existe una denuncia `pending` sobre un mensaje de esa conversación, y **cada apertura deja rastro obligatorio en `audit_log`**.

---

## 3. Flujo 8b paso a paso: desde la denuncia hasta `/admin/reports`

```mermaid
sequenceDiagram
    actor User as Usuario denunciante (Ventana B)
    participant Rep as ReportMessageButton / Action
    participant PG as PostgreSQL
    actor Admin as Admin (Ventana A - TÚ)
    participant Page as /admin/reports/[messageId]
    participant Svc as message-reports.ts
    participant Chat as Chats abiertos (<EventChat />)

    User->>Rep: 1. Pulsa "Denunciar" y elige motivo cerrado<br/>(acoso / spam / inapropiado / otro)
    Rep->>PG: 2. INSERT message_reports (UNIQUE reporter+message)<br/>+ notify() obligatorio a TODOS los Admins
    PG-->>Admin: 3. Llega notificación en vivo (no se puede desactivar)

    Admin->>Page: 4. Abre /admin/reports/[messageId]
    Page->>Svc: 5. requireAdmin() (404 si no es Admin) → openReportedConversation()
    Svc->>PG: 6. MISMA TRANSACCIÓN: lee hilo completo +<br/>INSERT audit_log (action='read', 1 fila por autor vivo, SOLO IDs)
    PG-->>Admin: 7. Muestra hilo completo y formulario de decisión

    Admin->>Svc: 8. Pulsa "Retirar mensaje" (resolved) o "Desestimar" (dismissed)
    Svc->>PG: 9. MISMA TRANSACCIÓN:<br/>• Cierra TODAS las denuncias pendientes del mensaje<br/>• Si resolved: marca message.deleted_at = now<br/>• INSERT audit_log ('delete' o 'update', SOLO IDs)<br/>• notify() a denunciantes + aviso obligatorio MESSAGE_WITHDRAWN al autor<br/>• Si era chat de Event y se retiró: publish(EVENT_MESSAGE_DELETED)
    PG-->>Chat: 10. Oculta el texto del mensaje en vivo en las pestañas abiertas
```

### Trozos reales de tu código en `web/src/lib/admin/message-reports.ts`

#### 1) Protección contra IDs inventados y `404` oculto para no-Admins
- En `web/src/lib/admin/queries.ts` (líneas 40–52), `requireAdmin()` devuelve **`404` (y no `403`)** a cualquiera que no sea Admin, para ni siquiera confirmar que existe el panel `/admin/reports`.
- En `web/src/lib/admin/message-reports.ts` (líneas 24–31), `parseMessageId` comprueba que el segmento de la URL sean solo dígitos y `<= 9223372036854775807` (`BIGINT` máximo de PostgreSQL) antes de consultar BD, evitando errores `500` con URLs malformadas.

#### 2) Lectura auditada de forma atómica (`openReportedConversation`, líneas 41–60)
Fíjate en el diseño: la auditoría se escribe **dentro de la misma transacción** que lee la conversación. **Si falla escribir el `audit_log`, la transacción hace rollback y el Admin no ve nada** (*«never without a trace»*).

```ts
// web/src/lib/admin/message-reports.ts (líneas 41–60)
export async function openReportedConversation(
  repository: MessageReportRepository,
  { adminId, messageId }: { adminId: string; messageId: string },
): Promise<ReportedConversation | null> {
  const id = parseMessageId(messageId);
  if (id === null) return null;
  return repository.getReportedConversation(id, async (tx, conversation) => {
    const authorIds = new Set<string>();
    for (const message of conversation.messages) {
      if (message.authorId !== null) authorIds.add(message.authorId);
    }
    for (const authorId of authorIds) {
      await recordAdminAction(tx, {
        adminId,
        action: "read",
        resource: "message",
        subjectId: authorId,
        resourceId: conversation.messageId.toString(),
      });
    }
  });
}
```
> **Por qué una fila por cada `authorId` de la conversación:** al abrir el hilo completo para tener contexto, el Admin lee mensajes del denunciado, del denunciante y de otros participantes. Por transparencia RGPD (Art. 15), el día que cualquiera de ellos descargue su exportación ZIP verá en el apartado `access_log` de `data.json` que un Admin consultó esa conversación por una denuncia — **solo con IDs y fecha, nunca el texto del mensaje**.

#### 3) Decisión transaccional + notificaciones + retirada en vivo (`decideMessageReports`, líneas 66–105)
```ts
// web/src/lib/admin/message-reports.ts (líneas 77–104)
  return repository.decideReports(id, adminId, decision, now, async (tx, closed) => {
    await recordAdminAction(tx, {
      adminId,
      // delete: esta decisión retiró el mensaje. update: se cerró sin retirarlo
      action: closed.withdrawn ? "delete" : "update",
      resource: "message",
      subjectId: closed.authorId,
      resourceId: id.toString(),
    });
    const reporterType = decision === "resolved" ? MESSAGE_REPORT_RESOLVED : MESSAGE_REPORT_DISMISSED;
    for (const userId of closed.reporterIds) {
      await notify(tx, { userId, type: reporterType, payload: { messageId: id.toString() } });
    }
    if (closed.withdrawn && closed.authorId !== null) {
      await notify(tx, { userId: closed.authorId, type: MESSAGE_WITHDRAWN, payload: { messageId: id.toString() } });
    }
    if (closed.withdrawn && closed.chat.kind === "event") {
      await publish(tx, EVENT_MESSAGE_DELETED_CHANNEL, {
        orgId: closed.chat.orgId,
        eventId: closed.chat.eventId,
        messageId: id.toString(),
      });
    }
  });
```

### Dos reglas extra que te harán brillar si preguntan
1. **Un mensaje con 3 denuncias pendientes se decide de una sola vez:** en `/admin/reports` agrupamos por mensaje (una fila por mensaje denunciado, los más antiguos primero) y al decidir cerramos todas las denuncias pendientes de ese mensaje a la vez y avisamos a todos los denunciantes.
2. **No se puede borrar un Event mientras su chat tenga una denuncia pendiente (ni siquiera el Admin):** evita destruir pruebas antes de resolver la moderación (`CONTEXT.md`). Además, si un Manager o el autor borran el mensaje antes, la denuncia **sigue abierta** para que el Admin pueda cerrarla formalmente.

---

➡️ **Siguiente capítulo:** [Capítulo 04 — Cumplimiento GDPR (`Flujo 9`), Exportación ZIP, Borrado de Cuenta, `audit_log` y Deadlocks (`ADR 0004`)](04-gdpr-export-borrado-audit-deadlocks.md)
