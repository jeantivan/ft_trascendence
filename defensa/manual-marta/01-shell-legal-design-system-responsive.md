# Capítulo 01 — Shell de la app, Textos Legales (`/privacy`, `/terms`), Custom Design System y Responsive

> **Cuándo defiendes esto:** al principio de tu **Bloque 3** (Flujo 0 legal + Design System + Responsive en DevTools).
> **Módulos que cubres aquí:** requisito obligatorio del subject (**Privacy Policy & Terms of Service**), **Web (Major 2 pts — shell y páginas de error)**, **Custom Design System (Minor 1 pt — 19 componentes propios)** y **Frontend Responsive (Cap. III.3)**.

---

## 1. Cómo organiza Next.js las páginas: el *App Router* y los *Layouts*

Si nunca has hecho desarrollo web con Next.js, piensa en la carpeta `web/src/app/` como **el árbol de URLs de la aplicación**: cada subcarpeta con un archivo `page.tsx` se convierte automáticamente en una URL.

### ¿Qué son las carpetas entre paréntesis `(app)` y `(public)`?
Se llaman **Route Groups** (grupos de rutas): **no aparecen en la URL**, pero permiten dar a un grupo de páginas un marco exterior (*Layout*) distinto:

```mermaid
flowchart TB
    ROOT["RootLayout\nweb/src/app/layout.tsx\nCarga fuentes (Space Grotesk + Hanken Grotesk)\nImporta globals.css · <html lang='es'>"]

    ROOT --> PUB["Grupo (public)\nweb/src/app/(public)/layout.tsx\nPublicHeader + contenido + footer con LegalLinks"]
    ROOT --> APP["Grupo (app)\nweb/src/app/(app)/layout.tsx\nNotificationsProvider (1 SSE) + Sidebar + MobileNav + footer"]
    ROOT --> ERR["Páginas de error globales\nnot-found.tsx (404)\nforbidden.tsx (403)\nerror.tsx (500)"]

    PUB --> P1["/privacy"]
    PUB --> P2["/terms"]
    PUB --> P3["/account-deleted"]

    APP --> A1["/dashboard"]
    APP --> A2["/club y /club/members/[userId]"]
    APP --> A3["/training · /events · /contacts"]
    APP --> A4["/settings · /notifications"]
    APP --> A5["/admin/accounts · /admin/reports"]
```

### Detalle clave en `AppLayout` (que el evaluador puede preguntar)
Fíjate en `web/src/app/(app)/layout.tsx` (líneas 8–29):
1. Es un **Server Component `async`** (corre en el servidor, nunca en el navegador).
2. Comprueba `getCurrentUser()` **solo para decidir si pinta el enlace "Admin"** en la barra lateral — **no** es la barrera de seguridad real; cada página vuelve a comprobar sus permisos.
3. Envuelve toda la app autenticada con `<NotificationsProvider>`: así **toda la pestaña comparte una única conexión SSE (`/api/events`)** entre la barra lateral, el menú móvil y el chat/dashboard (`ADR 0001`).

**Código real — `web/src/app/(app)/layout.tsx` (líneas 8–29):**
```tsx
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Only to show the Admin panel link (#102); each page still checks its own access
  const current = await getCurrentUser();
  const isAdmin = current.ok && current.user.roleGlobal === "admin";
  const sidebarUser = current.ok ? await getSidebarUser(current.user) : null;

  // One SSE stream per tab (ADR 0001): the sidebar, the mobile menu and the pages share it (#326)
  return (
    <NotificationsProvider>
      <div className="flex min-h-screen">
        <Sidebar isAdmin={isAdmin} user={sidebarUser} />
        <div className="flex min-w-0 flex-1 flex-col">
          <MobileNav isAdmin={isAdmin} user={sidebarUser} />
          <main className="mx-auto w-full max-w-content flex-1 p-4 md:p-8">{children}</main>
          <footer className="flex flex-wrap gap-4 border-t border-border-subtle px-4 py-4 text-sm text-text-secondary md:px-8">
            <LegalLinks />
          </footer>
        </div>
      </div>
    </NotificationsProvider>
  );
}
```

### Páginas de error propias (`404`, `403`, `500`)
- En Next.js, cuando el código del servidor llama a `forbidden()` (por ejemplo un Athlete intentando entrar en una ruta de Manager o Admin), Next.js devuelve **HTTP 403** y renderiza **`web/src/app/forbidden.tsx`** (líneas 4–17).
- Cuando algo no existe (`notFound()`), devuelve **HTTP 404** con `web/src/app/not-found.tsx`.
- Cuando ocurre un fallo inesperado en tiempo de ejecución, entra **`web/src/app/error.tsx`** (Client Component con botón «Reintentar» llamando a `retry()`).

**Código real — `web/src/app/forbidden.tsx` (líneas 4–17):**
```tsx
export default function Forbidden() {
  return (
    <ErrorPage
      code="403"
      label="Acceso denegado"
      title="No tienes permiso para ver esto."
      description="Tu cuenta no tiene acceso a esta página."
      tone="amber"
    >
      <ErrorNavButton href="/dashboard">
        Volver al Dashboard
      </ErrorNavButton>
    </ErrorPage>
  );
}
```

---

## 2. Flujo 0 (Legal): `/privacy` y `/terms`

### ¿Por qué es tan importante enseñarlo al inicio del Bloque 3?
El subject de `ft_transcendence` (Cap. III.2) establece que si faltan la **Política de Privacidad** o los **Términos del Servicio**, si tienen texto de relleno (*Lorem ipsum* / placeholders), o si no son accesibles desde la app, **el proyecto puede ser rechazado**.

### Cómo está implementado (SSR estático + SEO + 1 sola fuente de verdad)
1. **Accesibles desde cualquier página** (pública o con sesión) gracias al componente **`web/src/components/ui/LegalLinks.tsx`** (líneas 6–17) dentro del `<footer>` de ambos layouts (`(public)/layout.tsx` y `(app)/layout.tsx`).
2. **Textos definitivos en Markdown** en `web/content/legal/privacy-policy.md` y `web/content/legal/terms-of-service.md` (escritos en español y alineados exactamente con lo que hace el código: sin mencionar 2FA ni OAuth que no existen, y detallando la retención de mensajes/DM y datos de salud Art. 9).
3. **Renderizados en el servidor (SSR + SEO):** `web/src/app/(public)/privacy/page.tsx` exporta `metadata` (`title` y `description` para `<head>`) y llama a `<LegalPage file="privacy-policy.md" />`, que lee el `.md` desde disco con `node:fs/promises` en el servidor y lo pinta como HTML limpio.

**Código real — `web/src/app/(public)/privacy/page.tsx` (líneas 1–11) y `web/src/components/LegalPage.tsx` (líneas 5–14):**
```tsx
// web/src/app/(public)/privacy/page.tsx
export const metadata: Metadata = {
  title: "Política de Privacidad",
  description: "Qué datos personales guarda StrideSync, para qué los usa y qué derechos tienes sobre ellos.",
};

export default function PrivacyPolicyPage() {
  return <LegalPage file="privacy-policy.md" />;
}
```
```tsx
// web/src/components/LegalPage.tsx
export async function LegalPage({ file }: { file: string }) {
  const filePath = path.join(process.cwd(), "content", "legal", file);
  const markdown = await readFile(filePath, "utf-8");

  return (
    <main className="mx-auto w-full max-w-3xl p-4 md:p-8">
      <MarkdownDocument>{markdown}</MarkdownDocument>
    </main>
  );
}
```

---

## 3. Custom Design System — Kinetic Obsidian (Minor 1 pt)

### ¿Qué es un Design System (para principiantes)?
Imagina que 5 personas construyen 20 pantallas distintas. Si cada una elige a ojo un azul oscuro `#121820` o `#151B28`, un botón de 40 px o 50 px y un modal distinto, la app parece un Frankenstein.

Un **Design System** resuelve esto en **dos capas**:
1. **Design Tokens (variables de diseño):** nombres semánticos para cada color, tipografía, radio, espaciado y sombra, definidos en **un solo sitio** (`web/src/app/globals.css`, siguiendo `ideas/stitch_athlete_training_dashboard/kinetic_obsidian/DESIGN.md`). Nunca escribimos `#CCFF00` a mano en un componente: escribimos `bg-volt` o `text-rpe-max`.
2. **Biblioteca de componentes reutilizables (`web/src/components/ui/`):** **19 componentes propios** (el subject exige mínimo 10), construidos **desde cero sin ninguna librería UI externa** (ni MUI, ni Chakra, ni Bootstrap, ni shadcn), y cada uno documentado en `web/src/components/ui/docs/`.

```mermaid
flowchart LR
    DESIGN["DESIGN.md\n(Paleta Kinetic Obsidian\nJean + consenso equipo)"]
    TOKENS["Design Tokens\nweb/src/app/globals.css\n@theme { --color-volt, --text-headline-md... }"]
    CN["cn()\nweb/src/lib/cn.ts\nextendTailwindMerge()"]
    UI["19 Componentes propios\nweb/src/components/ui/\nButton · Card · Modal · Input · Select\nBadge · RpeBadge · RpeSelector · Alert\nAvatar · EmptyState · FormField · Icon\nLegalLinks · Logo · RadioGroup · Switch\nTabs · Textarea"]
    PAGES["Todas las pantallas\n/club · /training · /dashboard\n/events · /contacts · /admin · /settings"]

    DESIGN --> TOKENS --> CN --> UI --> PAGES
```

### Capa 1: Tokens en `web/src/app/globals.css` y carga de fuentes en `layout.tsx`
- En `web/src/app/layout.tsx` (líneas 5–13) cargamos **Space Grotesk** (`--font-space-grotesk`, para títulos y números de métricas) y **Hanken Grotesk** (`--font-hanken-grotesk`, para texto corrido) usando `next/font/google`, que las descarga en build y evita parpadeos de fuente.
- En `web/src/app/globals.css` (líneas 3–101) Tailwind CSS v4 convierte automáticamente cada variable `--color-*`, `--text-*`, `--radius-*` y `--shadow-*` dentro de `@theme` en clases utilitarias (`bg-surface-elevated`, `text-headline-md`, `shadow-button-glow`).

**Código real — `web/src/app/globals.css` (líneas 8–26):**
```css
@theme {
  --color-surface-base: #090d12;
  --color-surface-elevated: #131923;
  --color-surface-overlay: #1e2638;
  --color-border-subtle: #253047;
  --color-border-strong: #374563;
  --color-text-primary: #f8fafc;
  --color-text-secondary: #94a3b8;
  --color-volt: #ccff00;
  --color-session-rodaje: #00f0ff;
  --color-session-intervalos: #ff3366;
  --color-session-cuestas: #ff8800;
  --color-session-tirada-larga: #a855f7;
  --color-session-fartlek: #ccff00;
  --color-rpe-low: #10b981;
  --color-rpe-moderate: #eab308;
  --color-rpe-hard: #f97316;
  --color-rpe-max: #ef4444;
  --color-volume-alert: #ffb800;
}
```

### El truco inteligente: `cn()` con `extendTailwindMerge` (`web/src/lib/cn.ts`)
- **Problema:** si `<Card>` tiene `p-6` por defecto y una pantalla le pasa `className="p-4"`, en CSS normal no es obvio cuál gana (depende del orden en la hoja compilada, no del orden en el string).
- **Solución:** `cn()` (`web/src/lib/cn.ts`, líneas 9–43) usa `extendTailwindMerge` y registra **todos nuestros tokens personalizados** (`text-body-sm`, `px-margin`, `shadow-button-glow`...). Así, si pasas una clase en `className`, sustituye limpiamente a la clase por defecto del mismo grupo. ¡Incluso tenemos un test automático (`tests/unit/cn.test.ts`) que falla si alguien añade un token a `globals.css` y se olvida de registrarlo en `cn.ts`!

### 3 componentes clave que puedes abrir si el evaluador pide ver código

1. **`web/src/components/ui/Button.tsx`:**
   - **Por qué es polimórfico:** si le pasas `href="/events"`, renderiza un `<Link>` de Next.js (navegación); si no, un `<button type="button">` (nunca envía un formulario por accidente salvo que pongas explícitamente `type="submit"`).
   - **3 variantes semánticas:** `primary` (volt `#CCFF00`), `ghost` (borde sutil) y `destructive` (rojo `#EF4444` con foco rojo `focus-visible:outline-rpe-max`).
   - *(Incluye además `size="md" | "sm"` con `min-h-12` / `min-h-11` en móvil `< 640px` según `DESIGN.md`, y fondo `bg-surface-base` `#090D12` en `destructive` para superar contraste **WCAG AA 5,18:1**.)*

2. **`web/src/components/ui/Card.tsx` (líneas 7–23):**
   - Fíjate en el comentario de la línea 7: escribimos los nombres completos (`"border-l-4 border-l-session-rodaje"`) en un mapa estático en vez de concatenar `` `border-l-session-${accent}` ``. ¿Por qué? Porque **Tailwind escanea el texto del código fuente en tiempo de compilación** para generar solo las clases que existen; si construyes el nombre dinámicamente con strings, Tailwind no la ve y no genera el CSS.

3. **`web/src/components/ui/Modal.tsx` (líneas 15–75):**
   - Construido sobre la etiqueta **HTML nativa `<dialog>`** con `dialog.showModal()`.
   - **Por qué `<dialog>` nativo en vez de un `<div>` con `z-index: 9999`:** el propio navegador gestiona gratis la capa superior (*top layer*), atrapa el foco del teclado dentro del modal, vuelve inerte el resto de la página para lectores de pantalla y devuelve el foco al botón que lo abrió al cerrarse.
   - **Detalle de calidad (`pressStartedOnBackdrop`, líneas 36–43):** si el usuario empieza a seleccionar texto *dentro* del modal y suelta el ratón *fuera* sobre el fondo oscuro, el modal **no** se cierra por accidente porque comprobamos que el `mousedown` también empezó en el backdrop.

---

## 4. Responsive y Accesibilidad (Cap. III.3 y `#471`)

### ¿Qué significa *Mobile-First* en Tailwind?
En Tailwind, las clases **sin prefijo** aplican primero a **móvil** (`< 640px`), y los prefijos (`sm:` ≥ 640px, `md:` ≥ 768px, `lg:` ≥ 1024px) sobrescriben para pantallas más grandes:
- Ejemplo en `AppLayout` (`web/src/app/(app)/layout.tsx:21`): `<main className="mx-auto w-full max-w-content flex-1 p-4 md:p-8">` → `16px` de relleno en móvil para no desperdiciar ancho, `32px` en escritorio.
- En móvil, `<Sidebar>` se oculta (`hidden md:flex`) y aparece **`<MobileNav>`** arriba con menú desplegable accesible.
- **Accesibilidad clave que puedes mencionar:**
  - Objetivos táctiles mínimos de **44 px** (`min-h-11`) en móvil (`< 640px` para `size="sm"`, `48px` para `size="md"`).
  - Contraste **WCAG AA (> 4,5:1)** revisado en botones `destructive` y enlaces.
  - Foco visible por teclado (`focus-visible:outline-2 focus-visible:outline-volt`) y navegación completa con `Tab` y `Escape` en modales.
  - Sin scroll horizontal desde `320 px` (`320 / 360 / 375×812`) hasta escritorio (`1280×900`).

### Cómo enseñarlo en 30 segundos durante la defensa
1. Abre **Chrome DevTools (`Cmd+Opt+I`) → icono de móvil (`Toggle Device Toolbar`, 375 px)** en `/club` y `/dashboard`.
2. Enseña que la barra lateral desaparece, aparece el menú móvil, las tarjetas y botones se apilan limpiamente y **no hay scroll horizontal**.
3. Si preguntan por el Design System, abre `web/src/app/globals.css` (tokens) y la carpeta `web/src/components/ui/` (los 19 componentes y `docs/`).

---

➡️ **Siguiente capítulo:** [Capítulo 02 — Organizaciones, Grupos, Invitaciones, Club Profile y Permisos (`Flujos 2, 3 y 8`)](02-organizaciones-grupos-club-profile-permisos.md)
