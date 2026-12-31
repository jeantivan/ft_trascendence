# Capítulo 00 — El mapa completo: Cómo funciona la web, por qué elegimos estas tecnologías, Docker y Tests

> **Objetivo de este capítulo:** que entiendas **el todo** antes de entrar en **tus partes**, como si nunca hubieras tocado desarrollo web. Aunque la infraestructura de Docker y el arnés de tests los lideró Rebeca (`rebgarci`), entender cómo encajan te permite defender con seguridad cualquier pregunta transversal del evaluador (y no quedarte en blanco si te preguntan «¿cómo arranca esto?» o «¿qué pasa cuando un usuario hace clic?»).

---

## 1. Cómo funciona una aplicación web (explicado desde C/C++ en 42)

En 42 estás acostumbrada a programas locales: escribes C/C++, compilas a un binario (`./minishell`, `./ircserv`) y ese proceso vive en tu máquina. En una **aplicación web** el programa está partido en **dos ordenadores distintos** que se hablan por red mediante **HTTP/HTTPS**:

1. **El Cliente (el navegador Chrome del usuario):** solo entiende **3 lenguajes**:
   - **HTML:** el esqueleto (títulos, botones, párrafos, formularios). Como los `struct` que definen qué elementos existen.
   - **CSS:** la pintura y colocación (colores, tamaños, márgenes, si va en columna en móvil o en fila en escritorio).
   - **JavaScript (JS):** el comportamiento interactivo dentro de la pestaña (abrir un modal, mostrar un error al escribir, escuchar mensajes en vivo).
   - **Regla de oro de seguridad:** **el navegador es territorio enemigo**. Cualquier usuario puede abrir DevTools (`F12`), cambiar el HTML, habilitar un botón desactivado o inventarse una petición HTTP con `curl`. **Nunca se confía en el cliente.**
2. **El Servidor (nuestros contenedores Docker):** es el único sitio que tiene las claves secretas, toca la base de datos y decide si alguien tiene permiso o no.

```mermaid
sequenceDiagram
    actor Usuario as Usuario (Chrome)
    participant NGINX as NGINX (:8443 HTTPS)
    participant Next as Next.js / Node (:3000)
    participant PG as PostgreSQL (:5432)

    Usuario->>NGINX: 1. Petición HTTPS GET /club (con cookie de sesión)
    Note over NGINX: Descifra TLS 1.3 (HTTPS)<br/>Recorta ?token en logs<br/>Reenvía por red privada Docker
    NGINX->>Next: 2. HTTP interno a http://app:3000/club
    Next->>PG: 3. Comprueba sesión en BD (requireAuth) y pide datos del club
    PG-->>Next: 4. Filas SQL (clubes, grupos, roles)
    Note over Next: React Server Component<br/>fabrica el HTML ya relleno (SSR)
    Next-->>NGINX: 5. HTML completo + JS mínimo para botones/interacción
    NGINX-->>Usuario: 6. Respuesta HTTPS 200 OK
    Note over Usuario: Chrome pinta la pantalla al instante<br/>e "hidrata" botones y stream SSE
```

### Traducción rápida de conceptos web a tu cerebro de C/C++

| Concepto web | Qué es en palabras llanas | Equivalente en C/C++ (42) |
|---|---|---|
| **TypeScript** | JavaScript al que le añadimos tipos estáticos (`string`, `number`, `interface`) | Como pasar de `void *` a tipos estrictos en C++; `tsc` comprueba errores antes de ejecutar |
| **React** | Librería para construir pantallas como **funciones que devuelven HTML** (`<Button>Guardar</Button>`) | Como componer funciones pequeñas que devuelven un árbol de nodos |
| **SSR (Server-Side Rendering)** | El **servidor** ejecuta esas funciones React, lee la BD y envía el **HTML ya relleno** | Como generar un archivo completo en el servidor y mandarlo ya hecho |
| **Client Component (`"use client"`)** | Un trozo de pantalla que **sí** envía JavaScript al navegador porque necesita interactividad (`useState`, clics, modales, gráficos) | El código que corre en el cliente en `ft_irc` |
| **Server Action** | Una función marcada `"use server"` que el botón del navegador llama como si fuera una función normal, pero **se ejecuta en el servidor** por HTTP POST | Una llamada RPC (Remote Procedure Call): el cliente pide, el servidor valida y ejecuta |
| **Route Handler (`/api/...`)** | Un endpoint HTTP clásico (`GET`, `POST`) que devuelve JSON, un ZIP, un PDF o un stream SSE | Un handler de ruta en `webserv` |
| **ORM (Prisma)** | Traductor tipado entre objetos TypeScript y tablas SQL de PostgreSQL | En vez de escribir `sprintf(sql, ...)` a mano (riesgo de SQL injection), llamas a `prisma.organization.findMany(...)` |
| **Cookie `HttpOnly` + JWT** | Pase de identidad firmado criptográficamente que el navegador envía en cada petición automáticamente, pero que el JS de la página **no puede leer** (protege contra XSS) | Un carnet sellado con firma HMAC que enseñas en cada puerta |
| **Reverse Proxy (NGINX)** | El portero único en la puerta del edificio: habla HTTPS con la calle y pasa cada petición al despacho correcto por dentro | El router/dispatcher frontal delante de tus servicios |

---

## 2. Por qué elegimos cada tecnología (y qué descartamos)

Si el evaluador pregunta *«¿por qué Next.js y no React + Express? ¿Por qué SSE y no WebSockets? ¿Por qué PostgreSQL y no MongoDB?»*, aquí tienes las razones reales de arquitectura y sus implicaciones:

| Pieza | Qué elegimos | Por qué lo elegimos (implicaciones reales) | Qué descartamos y por qué |
|---|---|---|---|
| **Framework Full-Stack** | **Next.js 16 (App Router) + React 19 + TypeScript 5.9** | Un solo proyecto y un solo lenguaje tipado de punta a punta (BD → servidor → UI). Permite **SSR nativo** (módulo Minor 1 pt), **Server Actions** y **Route Handlers** en el mismo contenedor, y comprueba permisos en el servidor *antes* de enviar ningún dato al navegador. | **SPA separada (Vite) + Express/NestJS:** implicaba mantener dos repos/contenedores, duplicar tipos entre front y back, configurar CORS y añadir complejidad para lograr SSR real. |
| **Estilos y UI** | **Tailwind CSS 4 + Design System propio (Kinetic Obsidian)** | Nos da el módulo **Custom Design System (1 pt)** sin depender de librerías externas. Tailwind 4 compila solo las clases usadas y usa variables CSS nativas (`@theme` en `globals.css`) como *Design Tokens*. | **MUI / Bootstrap / shadcn:** el subject exige un Design System propio (mín. 10 componentes reutilizables); usar librerías externas de componentes nos quitaría control y puntos. |
| **Base de datos** | **PostgreSQL 18.4** | Nuestro dominio es **muy relacional** (26 tablas: clubes, roles por club, grupos, sesiones, eventos, chats, denuncias) y tiene **reglas críticas de concurrencia y GDPR**: índices únicos parciales, `CHECK`, `ON DELETE CASCADE/SET NULL`, bloqueos de fila (`SELECT ... FOR UPDATE`) y `LISTEN/NOTIFY` integrado. | **MongoDB / SQLite:** MongoDB no garantiza integridad referencial relacional ni bloqueos transaccionales estrictos con la misma sencillez; SQLite no sirve bien para concurrencia multi-conexión ni tiene `LISTEN/NOTIFY`. |
| **ORM** | **Prisma 7 (`@prisma/adapter-pg`)** | Genera tipos TypeScript exactos desde `schema.prisma`, versiona cada cambio en SQL (`prisma/migrations/`), evita SQL injection por parámetros preparados y permite bajar a SQL crudo (`$queryRaw`) cuando necesitamos `SELECT ... FOR UPDATE` (`ADR 0004`). | **SQL crudo en todo el proyecto:** propenso a errores de tipeo y desincronización entre BD y código. |
| **Autenticación** | **Auth.js (NextAuth v5) + `bcryptjs` + Zod 4** | Gestiona cookies `HttpOnly`, firma JWT y flujo de login estándar; `bcryptjs` hashea contraseñas con *salt*; `Zod` valida todos los inputs en servidor. **Implicación clave:** como un JWT no se entera al segundo si bloquean al usuario o le cambian el rol, nuestras guardas (`requireAuth`, `requireOrgRole`, `requireAdmin`) **vuelven a consultar PostgreSQL en cada acción**. | **Sesión solo en JWT sin consultar BD:** si un Admin bloquea a un usuario o le quita el rol de Manager, el JWT viejo seguiría colando hasta caducar. |
| **Tiempo real** | **SSE (`/api/events`) + HTTP POST + PostgreSQL `LISTEN/NOTIFY`** (`ADR 0001`) | Cumple *"WebSockets or similar technology"* sobre **HTTP/2 estándar** a través de NGINX sin montar un servidor WebSocket ni Redis aparte. Un solo stream por pestaña y solo emite eventos **después del `COMMIT`** de PostgreSQL (si la transacción falla, nadie recibe un evento fantasma). | **WebSockets (Socket.io) + Redis:** añade un demonio extra y un broker extra; además exige reimplementar autenticación y reconexión que SSE ya trae (`EventSource` + `Last-Event-ID`). |
| **Archivos privados** | **Volumen Docker privado `/data/uploads` + Sharp + Archiver** (`ADR 0002`) | Avatares (re-codificados a WebP sin EXIF/GPS con Sharp), PDFs de club y ZIPs GDPR **nunca** se sirven desde NGINX como archivos públicos: pasan por un Route Handler autenticado que comprueba permisos. | **Carpeta `public/` o NGINX estático:** cualquiera que adivinase la URL vería archivos privados o datos GDPR sin iniciar sesión. |
| **Correo en desarrollo/demo** | **Nodemailer 8 + Mailpit 1.32** | Todos los correos (OTP de exportación/borrado, confirmación de borrado, aviso de club) se envían por SMTP real a `mailpit:1025` dentro de Docker y se leen en `/mailpit/` protegido por contraseña. Nada sale a Internet ni requiere cuenta de Gmail. | **SMTP externo (Gmail/Resend):** fallaría sin credenciales de terceros o en redes restringidas como el campus 42. |
| **Proxy frontal** | **NGINX 1.30.6** | Única puerta de entrada por HTTPS (`:8443`, TLS 1.3 + HTTP/2), recorta `?token=...` de los logs de acceso (`docs/security/tokens.md`) y desactiva buffering en `/api/events` para que el tiempo real llegue al instante. | **Exponer Next.js directo en `:3000`:** el subject exige HTTPS obligatorio y no exponer servicios internos; además Node no es ideal para terminación TLS ni control fino de logs/proxy. |

---

## 3. Docker y NGINX (la parte de Rebeca explicada para principiantes)

### ¿Qué es Docker? (Puente a 42)
Seguro que recuerdas **Inception** en 42 (o si no, piensa en **cajas selladas**):
- Una **imagen** es como un **binario congelado + su sistema operativo mínimo** (p. ej. Linux Alpine + Node 24 + tu código compilado).
- Un **contenedor** es un **proceso en ejecución** nacido de esa imagen, aislado de tu Mac/Linux.
- Un **volumen** es un **disco duro virtual** que sobrevive aunque borres y recrees los contenedores (si no hubiera volúmenes, al hacer `make down` perderías toda la base de datos).
- **Docker Compose** es la «partitura» (`docker-compose.yml`) que levanta todos los contenedores a la vez y los conecta en una **red privada virtual** donde se encuentran por nombre (`db`, `app`, `mailpit`, `nginx`) gracias al DNS interno de Docker (`127.0.0.11`).

### Mapa de contenedores y red en StrideSync

```mermaid
flowchart TB
    Internet["Navegador del usuario\nhttps://localhost:8443"]

    subgraph DockerNet["Red privada interna de Docker (proyecto: transcendence)"]
        NGINX["nginx (:8443 HTTPS / HTTP2)\nÚNICO puerto expuesto al exterior"]
        APP["app (:3000 Next.js + Node 24)\nSin puertos expuestos"]
        MIGRATE["migrate (trabajo one-shot)\nAplica migraciones + Admin inicial y se apaga"]
        DB["db (:5432 PostgreSQL 18.4)\nSin puertos expuestos"]
        MAILPIT["mailpit (:1025 SMTP / :8025 Web UI)\nSin puertos expuestos"]
    end

    subgraph Volumes["Volúmenes persistentes"]
        V_CERTS[("certs\n/etc/nginx/certs")]
        V_UPLOADS[("uploads\n/data/uploads\navatars/ resources/ exports/")]
        V_PG[("pgdata\n/var/lib/postgresql")]
    end

    Internet -- "TLS 1.3 (:8443)" --> NGINX
    NGINX -- "proxy_pass / y /api/events" --> APP
    NGINX -- "proxy_pass /mailpit/" --> MAILPIT
    NGINX -. monta .-> V_CERTS
    APP -- "SQL + LISTEN/NOTIFY (:5432)" --> DB
    APP -- "SMTP (:1025)" --> MAILPIT
    APP -. monta .-> V_UPLOADS
    MIGRATE -- "prisma migrate deploy" --> DB
    MIGRATE -. monta (para make seed) .-> V_UPLOADS
    DB -. monta .-> V_PG
```

### Cómo arranca `make` (orden exacto de dependencias)

Fíjate en `docker-compose.yml`: no arranca todo a lo loco, sino en **orden estricto** gracias a `depends_on` + `healthcheck`:

1. Primero arranca **`db`** (PostgreSQL) y cada 5 s ejecuta `pg_isready` hasta declararse `service_healthy`.
2. Solo cuando `db` está sana arranca **`migrate`**: aplica todas las migraciones SQL pendientes (`npx prisma migrate deploy`), crea el Admin inicial si no existe (`initial-admin.ts`), y **termina con código 0** (`restart: "no"`).
3. Solo cuando `migrate` termina bien (`service_completed_successfully`) arranca **`app`** (Next.js). Así la aplicación **nunca** arranca contra una base de datos a medio crear.
4. Al final arranca **`nginx`**, que en su primer arranque genera un certificado SSL autofirmado en el volumen `certs` y expone **únicamente el puerto `8443`** al exterior.

**Código real — `docker-compose.yml` (líneas 16–60):**
```yaml
  migrate:
    build:
      context: ./web
      target: migrate
    ...
    depends_on:
      db:
        condition: service_healthy
    restart: "no"

  app:
    build: ./web
    ...
    volumes:
      - uploads:/data/uploads
    depends_on:
      db:
        condition: service_healthy
      migrate:
        condition: service_completed_successfully
    # No ports: only nginx is reachable from outside Docker (HTTPS only)
    restart: unless-stopped
```

### El `Dockerfile` multi-stage de `web/Dockerfile` (por qué tiene 5 fases)

En lugar de meter todo en una imagen gigante y peligrosa con herramientas de compilación, usamos un **Dockerfile multi-stage** (varias fases `FROM ... AS ...` en el mismo archivo):

```mermaid
flowchart LR
    DEPS["1. deps\nnode:24-alpine\nnpm ci (todas las deps)"] --> DEV["dev (make dev / make test)\nnext dev + hot reload"]
    DEPS --> MIG["migrate (servicio migrate)\ncódigo + prisma CLI\nprisma migrate deploy"]
    DEPS --> BUILD["2. build\nprisma generate +\nnpm run build (.next/standalone)"]
    BUILD --> RUNNER["3. runner (producción: make)\nSolo .next/standalone + static\nSIN código fuente ni devDeps\nUsuario: node (no root)"]
```

- **¿Por qué esto mola en la defensa?**
  1. **Seguridad:** la imagen final (`runner`, líneas 59–73 de `web/Dockerfile`) corre como usuario **`node` (no `root`)** y **no lleva** ni Prisma CLI ni librerías de test ni TypeScript; solo el servidor standalone (`node server.js`).
  2. **Carpetas de uploads preparadas con dueño `node`:** fíjate en las líneas 24–25, 44–45 y 69 de `web/Dockerfile`: creamos `/data/uploads/{avatars,exports,resources}` y hacemos `chown -R node:node /data/uploads` en los 3 stages que montan ese volumen. ¿Por qué? Porque en el **Docker rootless del campus 42**, `make dev` necesita correr como `root` (`scripts/container-user.sh`) para entrar en `./web`, y si el contenedor creara la carpeta tarde como `root`, luego `make` (que corre como `node`) no tendría permisos para escribir archivos ahí.

**Código real — `web/Dockerfile` (líneas 59–73):**
```dockerfile
# Stage 3: final image, only what is needed to run
FROM node:24.21.0-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
RUN mkdir -p /data/uploads/avatars /data/uploads/exports /data/uploads/resources && chown -R node:node /data/uploads
USER node
EXPOSE 3000
CMD ["node", "server.js"]
```

### Diferencia clave entre `make`, `make dev`, `make seed` y `make fclean`

| Comando (`Makefile`) | Qué hace | Cuándo usarlo |
|---|---|---|
| **`make`** (líneas 31–43) | Modo **producción**: compila la imagen `runner` (tarda ~5 min en limpio), arranca `db` → `migrate` → `app` + `mailpit` + `nginx`. Sin datos demo (solo el Admin inicial). | Arranque oficial de la evaluación. |
| **`make seed`** (líneas 57–59) | Ejecuta `prisma migrate deploy && prisma db seed` dentro de `migrate`. Es **idempotente** (puedes correrlo dos veces y no duplica nada). | Justo después de `make` para cargar `Club Demo` y las cuentas `demo.local`. |
| **`make dev`** (líneas 47–49) | Usa `docker-compose.dev.yml`: monta tu carpeta local `./web` dentro del contenedor (`/app`) manteniendo `/app/node_modules` de Linux en un volumen anónimo, y lanza `next dev` con **hot-reload** (cambias código y se actualiza en segundos). | Desarrollo diario y **si el evaluador pide una modificación en vivo (Cap. VIII)**. |
| **`make fclean`** (líneas 120+) | Borra contenedores, red, **volúmenes (`pgdata`, `uploads`, `certs`)** e imágenes propias. **¡BORRA TODA LA BD!** | Antes del ensayo final (`make fclean && make && make seed`). |

> **Secreto del `.env`:** `make` llama siempre a `env: sh scripts/env-sync.sh` (`Makefile:63`). Si falta `.env`, lo crea a partir de `.env.example` generando contraseñas aleatorias seguras automáticamente. `.env` está en `.gitignore` y **nunca** se sube a Git ni se imprime en logs.

### Los 4 trucos de seguridad y tiempo real en `nginx/app.conf`

Si abres `nginx/app.conf`, verás decisiones muy pensadas que el evaluador suele preguntar:

1. **HTTP/2 activado (`nginx/app.conf:40`):** en HTTP/1.1 Chrome solo permite 6 conexiones simultáneas al mismo servidor. Como cada pestaña abierta mantiene 1 conexión abierta en `/api/events` (SSE), la 7.ª pestaña se quedaría colgada. Con **HTTP/2**, todas las pestañas comparten una sola conexión TCP multiplexada.
2. **Logs sin query string (`nginx/app.conf:19-33`):** definimos `log_format no_query` usando `$request_path` (todo lo anterior a `?`) y `add_header Referrer-Policy "strict-origin" always;` (línea 75). Así, cuando alguien descarga su ZIP GDPR desde `/api/gdpr/export/<id>/download?token=...`, **el token secreto jamás queda grabado en los logs de NGINX**. Y además en los bloques `location` con token (líneas 133–147) subimos `error_log` a `crit` porque el formato de error de NGINX no se puede personalizar.
3. **DNS dinámico de Docker (`nginx/app.conf:83-84`):** `resolver 127.0.0.11 valid=10s; set $app_upstream http://app:3000;`. Si se recrea `app` y cambia su IP interna, NGINX resuelve la nueva IP en 10 s en vez de quedarse dando `502 Bad Gateway`.
4. **SSE sin buffering (`nginx/app.conf:150-161`):**
```nginx
    location = /api/events {
        proxy_pass $app_upstream;
        proxy_buffering off;
        proxy_read_timeout 60s;
    }
```
   Sin `proxy_buffering off`, NGINX acumularía los mensajes del chat en un buffer interno hasta llenarlo antes de mandárselos a Chrome, y el chat no sería en tiempo real. El servidor manda un *heartbeat* cada 15 s para no tocar nunca el timeout de 60 s.

---

## 4. Cómo funcionan los Tests y la Integración Continua (CI)

### ¿Por qué tenemos tantos tests y qué tipos existen?

En C/C++ probabas a mano con `./minishell` y un tester externo. En una web con 26 tablas y 5 personas tocando código a la vez, probar todo a mano en cada cambio es imposible. Por eso usamos **Vitest 5** con **5 niveles de pruebas**:

```mermaid
flowchart LR
    T1["1. Unitarios\n(*.test.ts)\nLógica pura: Zod, cálculo\nvolumen, CSV injection"]
    T2["2. Componentes DOM\n(*.test.tsx en jsdom)\nSimula navegador: botones,\nmodales, filtros, EventChat"]
    T3["3. Integración BD real\n(*.db.test.ts)\nPostgreSQL 18 real en RAM:\npermisos, locks 40P01, SSE"]
    T4["4. Auditoría SSR\n(tests/app/ssr.test.tsx)\nRenderiza páginas en servidor\ny exige datos en el HTML"]
    T5["5. Infra / NGINX\n(make test-nginx)\nComprueba HTTPS, TLS 1.3,\npuertos cerrados y sin tokens"]

    T1 --> T2 --> T3 --> T4 --> T5
```

### Cómo funciona `make test` sin romper tu base de datos (`docker-compose.test.yml`)

Fíjate en lo inteligente que es `docker-compose.test.yml` (líneas 4–46):
- Usa un **nombre de proyecto distinto (`name: transcendence-test`)** al de la app (`transcendence`). Puedes correr `make test` mientras `make dev` está levantado y **jamás** se mezclan ni se tocan.
- **`db-test`** usa exactamente la misma imagen `postgres:18.4-alpine` que producción, pero monta su disco en **memoria RAM (`tmpfs: - /var/lib/postgresql`, líneas 16–17)**. ¿Implicación? Es rapidísima, arranca **100 % vacía** en cada ejecución y desaparece al terminar.
- **Doble candado anti-desastres en `web/vitest.config.mts` (líneas 8–45):**
  1. La BD de test **tiene que acabar en `_test`** (`${POSTGRES_DB}_test`); si no, Vitest se niega a arrancar (imposible borrar por error la BD real).
  2. `fileParallelism: false` (línea 27): los archivos de test corren en serie porque comparten una misma BD de test y dos archivos borrando `users` a la vez provocarían falsos deadlocks.
  3. **`projects` (líneas 35–44):** los `.test.ts` corren en entorno `node` (rápido) y solo los `.test.tsx` cargan `jsdom` (emulador de DOM del navegador, que cuesta ~0.5 s por archivo).
- **Trampa de limpieza en `Makefile:84`:** `trap 'docker compose -f docker-compose.test.yml down --volumes --remove-orphans' EXIT;` garantiza que, aunque un test falle o pulses `Ctrl+C`, los contenedores de test siempre se eliminan solos.

**Código real — `docker-compose.test.yml` (líneas 9–42):**
```yaml
  db-test:
    image: postgres:18.4-alpine
    environment:
      POSTGRES_DB: ${POSTGRES_DB:?POSTGRES_DB must be set in .env}_test
    tmpfs:
      - /var/lib/postgresql

  test:
    image: transcendence-app-dev
    environment:
      DATABASE_URL: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db-test:5432/${POSTGRES_DB}_test
      DATABASE_URL_TEST: postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@db-test:5432/${POSTGRES_DB}_test
    command: ["sh", "-c", "npx prisma generate && npx prisma migrate deploy && npm test -- ${TEST_ARGS:-}"]
```

### El flujo de GitHub Actions CI (`.github/workflows/ci.yml` — que montaste tú)

Cada vez que alguien abre o actualiza un Pull Request contra `main`, GitHub lanza **2 jobs en paralelo** automáticamente:

```mermaid
flowchart TB
    PR["Push / Pull Request a main"] --> J1["Job 1: web (Ubuntu + Postgres 18.4 real)"]
    PR --> J2["Job 2: nginx (Ubuntu + Docker)"]

    J1 --> S1["1. check-no-coauthor.sh\n(0 líneas Co-Authored-By)"]
    S1 --> S2["2. make check-compose\n(valida los 3 docker-compose)"]
    S2 --> S3["3. npm ci + prisma generate"]
    S3 --> S4["4. npm run lint (ESLint)\n+ next typegen + tsc --noEmit"]
    S4 --> S5["5. prisma migrate deploy\n+ npm test (300+ archivos, 4400+ tests)"]
    S5 --> S6["6. npm run build (compila producción)\n+ tests de scripts shell"]

    J2 --> N1["1. make (levanta pila real)"]
    N1 --> N2["2. make test-nginx\n(comprueba HTTPS, puertos y logs sin tokens)"]
    N2 --> N3["3. make down (limpia siempre)"]
```

- **Detalle de seguridad en `.github/workflows/ci.yml` (líneas 36–43):** los datos del PR (`BASE_SHA`, `HEAD_SHA`) pasan siempre mediante `env:` y nunca interpolados dentro de `run:` con `${{ }}`, evitando inyección de comandos en CI.

---

## Frase de 30 segundos para la defensa (si te preguntan por arquitectura / Docker / tests)

> *"StrideSync corre detrás de un único punto de entrada HTTPS con NGINX sobre HTTP/2 y TLS 1.3; ni Next.js, ni PostgreSQL, ni Mailpit exponen puertos al exterior. Elegimos Next.js App Router + PostgreSQL 18 + Prisma 7 para tener un único stack tipado con SSR real, permisos siempre comprobados en base de datos y tiempo real por SSE + `LISTEN/NOTIFY` sin brokers extra. Además, `make test` levanta una base de datos PostgreSQL 18 idéntica en RAM (`tmpfs`) para probar migraciones, permisos, concurrencia y SSR en aislado, y todo se valida automáticamente en cada PR con dos jobs de CI (`web` y `nginx`)."*

---

➡️ **Siguiente capítulo:** [Capítulo 01 — Shell de la app, Textos Legales (`/privacy`, `/terms`), Custom Design System y Responsive](01-shell-legal-design-system-responsive.md)
