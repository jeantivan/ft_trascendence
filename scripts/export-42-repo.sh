#!/usr/bin/env bash
set -euo pipefail

# export-42-repo.sh
# Crea una carpeta limpia con los archivos que deben ir al repositorio de 42
# (Vogsphere) para la evaluación de ft_transcendence, excluyendo secretos,
# archivos locales, apuntes personales, el enunciado, ficheros internos de IA
# y este mismo script.
#
# Uso:
#   ./scripts/export-42-repo.sh [carpeta_destino] [opciones]
#
# Opciones:
#   --with-git        Clona el repo conservando TODO el historial de commits
#                     de los 5 miembros (OBLIGATORIO en Cap. III.2 de
#                     transcendence.md) y crea un commit de limpieza final.
#   --ref <git-ref>   Rama o commit a exportar (por defecto: HEAD).
#   --keep-design-md  Conserva ideas/.../kinetic_obsidian/DESIGN.md.
#   --force           Borra carpeta_destino si ya existía.
#   -h, --help        Muestra esta ayuda.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

DEST_DIR=""
GIT_REF="HEAD"
WITH_GIT=0
KEEP_DESIGN_MD=0
FORCE=0

usage() {
  sed -n '3,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --with-git)
      WITH_GIT=1
      shift
      ;;
    --ref)
      if [[ $# -lt 2 ]]; then
        echo "Error: --ref requiere un valor (p. ej. main o HEAD)." >&2
        exit 1
      fi
      GIT_REF="$2"
      shift 2
      ;;
    --keep-design-md)
      KEEP_DESIGN_MD=1
      shift
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      echo "Error: opción desconocida: $1" >&2
      usage >&2
      exit 1
      ;;
    *)
      if [[ -n "$DEST_DIR" ]]; then
        echo "Error: solo se admite una carpeta de destino." >&2
        exit 1
      fi
      DEST_DIR="$1"
      shift
      ;;
  esac
done

if [[ -z "$DEST_DIR" ]]; then
  DEST_DIR="$(dirname "$REPO_ROOT")/ft_transcendence_42_eval"
fi

# Comprueba que el destino sea seguro (ni /, ni $HOME, ni dentro del repo, ni padre del repo)
if [[ "$DEST_DIR" == "/" ]]; then
  echo "Error: la carpeta destino no puede ser '/'." >&2
  exit 1
fi
mkdir -p "$(dirname "$DEST_DIR")"
DEST_ABS="$(cd "$(dirname "$DEST_DIR")" && pwd)/$(basename "$DEST_DIR")"
DEST_ABS="${DEST_ABS%/}"
DEST_ABS="${DEST_ABS:-/}"

if [[ "$DEST_ABS" == "/" ]] || [[ -n "${HOME:-}" && "$DEST_ABS" == "${HOME%/}" ]]; then
  echo "Error: la carpeta destino ($DEST_ABS) es un directorio protegido." >&2
  exit 1
fi

case "$DEST_ABS/" in
  "$REPO_ROOT/"*)
    echo "Error: la carpeta destino ($DEST_ABS) no puede ser ni estar dentro del repo ($REPO_ROOT)." >&2
    exit 1
    ;;
esac

case "$REPO_ROOT/" in
  "$DEST_ABS/"*)
    echo "Error: la carpeta destino ($DEST_ABS) contiene al propio repo ($REPO_ROOT)." >&2
    exit 1
    ;;
esac

cd "$REPO_ROOT"

# Valida --ref antes de borrar nada en destino
RESOLVED_FULL_SHA="$(git rev-parse --verify "${GIT_REF}^{commit}")"
RESOLVED_SHA="$(git rev-parse --short "$RESOLVED_FULL_SHA")"
BRANCH_NAME="$(git rev-parse --abbrev-ref "$GIT_REF" 2>/dev/null || echo "HEAD")"

if [[ -e "$DEST_ABS" ]]; then
  if [[ "$FORCE" -eq 1 ]]; then
    rm -rf "$DEST_ABS"
  else
    echo "Error: ya existe $DEST_ABS (usa --force para sobrescribirla)." >&2
    exit 1
  fi
fi

# En modo --with-git necesitamos autor configurado en Git (útil en PCs nuevos del campus 42)
if [[ "$WITH_GIT" -eq 1 ]]; then
  if [[ -z "$(git config user.name || true)" || -z "$(git config user.email || true)" ]]; then
    echo "Error: Git no tiene configurados user.name y/o user.email en esta máquina." >&2
    echo "Ejecuta primero:" >&2
    echo '  git config --global user.name "Tu Nombre"' >&2
    echo '  git config --global user.email "tu@email"' >&2
    exit 1
  fi
fi

# Rutas versionadas en GitHub que NO deben entregarse en el repo de 42:
# - .agent, .agents, .claude, AGENTS.md, docs/agents: skills/reglas de agentes IA
# - .scratch: borradores de planificación inicial
# - ideas: maquetas HTML/PNG de Stitch (6,9 MB de trabajo previo)
# - scripts/export-42-repo.sh: este propio script auxiliar
#
# Nota: .env, .env*.local, *.pem, *.key, *.crt, transcendence.md, defensa/,
# MEMORY.md, CLAUDE.local.md, web/AGENTS.md, web/CLAUDE.md, docs/lock-harness.local.md,
# .local/, .playwright-mcp/, node_modules/, web/node_modules/, web/.next/,
# web/src/generated/, .DS_Store NO están versionados en Git, por lo que al exportar
# desde Git (archive/clone) nunca entran en el destino.
EXCLUDED_TRACKED_PATHS=(
  ".agent"
  ".agents"
  ".claude"
  ".scratch"
  "AGENTS.md"
  "web/AGENTS.md"
  "web/CLAUDE.md"
  "docs/agents"
  "docs/lock-harness.local.md"
  "ideas"
  "scripts/export-42-repo.sh"
)

DESIGN_MD_REL="ideas/stitch_athlete_training_dashboard/kinetic_obsidian/DESIGN.md"

if [[ "$GIT_REF" == "HEAD" && "$BRANCH_NAME" != "main" ]]; then
  echo "⚠️  Aviso: estás exportando la rama '$BRANCH_NAME' (no 'main'). Usa --ref main si quieres main."
fi

echo "==> Exportando StrideSync ($GIT_REF @ $RESOLVED_SHA) hacia: $DEST_ABS"

if [[ "$WITH_GIT" -eq 1 ]]; then
  echo "==> Modo --with-git: clonando historial completo de commits del equipo..."
  git clone --no-hardlinks "$REPO_ROOT" "$DEST_ABS"
  git -C "$DEST_ABS" checkout -q -B main "$RESOLVED_FULL_SHA"

  # Quita el remoto local para evitar push accidental
  git -C "$DEST_ABS" remote remove origin

  for rel in "${EXCLUDED_TRACKED_PATHS[@]}"; do
    if [[ "$rel" == "ideas" && "$KEEP_DESIGN_MD" -eq 1 ]]; then
      if [[ -d "$DEST_ABS/ideas" ]]; then
        while IFS= read -r tracked_file; do
          if [[ "$tracked_file" != "$DESIGN_MD_REL" ]]; then
            git -C "$DEST_ABS" rm -q -- "$tracked_file"
          fi
        done < <(git -C "$DEST_ABS" ls-files ideas)
      fi
    else
      git -C "$DEST_ABS" rm -rq --ignore-unmatch -- "$rel" >/dev/null 2>&1 || true
    fi
  done

  if ! git -C "$DEST_ABS" diff --cached --quiet; then
    git -C "$DEST_ABS" commit -q -m "chore: remove internal agent and draft files for 42 evaluation"
    echo "==> Commit de limpieza creado manteniendo todo el historial de commits."
  fi
else
  echo "==> Modo carpeta limpia (sin .git) usando git archive..."
  mkdir -p "$DEST_ABS"
  git archive "$GIT_REF" | tar -x -C "$DEST_ABS"

  for rel in "${EXCLUDED_TRACKED_PATHS[@]}"; do
    if [[ "$rel" == "ideas" && "$KEEP_DESIGN_MD" -eq 1 ]]; then
      if [[ -f "$DEST_ABS/$DESIGN_MD_REL" ]]; then
        TMP_DESIGN="$(mktemp)"
        cp "$DEST_ABS/$DESIGN_MD_REL" "$TMP_DESIGN"
        rm -rf "$DEST_ABS/ideas"
        mkdir -p "$(dirname "$DEST_ABS/$DESIGN_MD_REL")"
        mv "$TMP_DESIGN" "$DEST_ABS/$DESIGN_MD_REL"
      else
        rm -rf "$DEST_ABS/ideas"
      fi
    else
      rm -rf "${DEST_ABS:?}/${rel}"
    fi
  done
fi

echo "==> Verificando requisitos de transcendence.md en $DEST_ABS..."

ERRORS=0

# 1. Archivos obligatorios
REQUIRED_PATHS=(
  "README.md"
  "Makefile"
  "docker-compose.yml"
  "docker-compose.dev.yml"
  "docker-compose.test.yml"
  ".env.example"
  ".gitignore"
  "nginx/app.conf"
  "nginx/Dockerfile"
  "scripts/env-sync.sh"
  "scripts/nginx.test.sh"
  "web/Dockerfile"
  "web/package.json"
  "web/package-lock.json"
  "web/prisma/schema.prisma"
  "web/content/legal/privacy-policy.md"
  "web/content/legal/terms-of-service.md"
  "CONTEXT.md"
  "CODING_STANDARDS.md"
  "docs/adr/0001-tiempo-real-sse-un-stream-por-pestana.md"
  "docs/gdpr/account-deletion-table.md"
  "docs/security/tokens.md"
)

for req in "${REQUIRED_PATHS[@]}"; do
  if [[ ! -e "$DEST_ABS/$req" ]]; then
    echo "  [FALLO] Falta archivo obligatorio: $req" >&2
    ERRORS=$((ERRORS + 1))
  fi
done

# 2. Primera línea obligatoria de README.md (Cap. VI)
FIRST_LINE="$(head -n 1 "$DEST_ABS/README.md")"
if [[ "$FIRST_LINE" != \*This\ project\ has\ been\ created\ as\ part\ of\ the\ 42\ curriculum\ by\ *\* ]]; then
  echo "  [FALLO] La primera línea de README.md no cumple el formato cursiva de 42: $FIRST_LINE" >&2
  ERRORS=$((ERRORS + 1))
fi

# 3. Secciones obligatorias de README.md (Cap. VI)
REQUIRED_README_SECTIONS=(
  "## Description"
  "## Instructions"
  "## Team Information"
  "## Project Management"
  "## Technical Stack"
  "## Database Schema"
  "## Features List"
  "## Modules"
  "## Individual Contributions"
  "## Resources"
)

for sec in "${REQUIRED_README_SECTIONS[@]}"; do
  if ! grep -Fq "$sec" "$DEST_ABS/README.md"; then
    echo "  [FALLO] Falta sección en README.md: $sec" >&2
    ERRORS=$((ERRORS + 1))
  fi
done

# 4. Archivos prohibidos (secretos, locales, compilados, IA, este script)
FORBIDDEN_FOUND="$(
  find "$DEST_ABS" -path "$DEST_ABS/.git" -prune -o \( \
    -name ".env" -o \
    -name ".env.*" ! -name ".env.example" -o \
    -name "*.pem" -o \
    -name "*.key" -o \
    -name "*.crt" -o \
    -name "transcendence.md" -o \
    -name "*.pdf" ! -path "*/web/prisma/seed/*" ! -path "*/web/tests/*" -o \
    -name "defensa" -o \
    -name "MEMORY.md" -o \
    -name "AGENTS.md" -o \
    -name "CLAUDE.md" -o \
    -name "CLAUDE.local.md" -o \
    -name ".agent" -o \
    -name ".agents" -o \
    -name ".claude" -o \
    -name ".scratch" -o \
    -name ".playwright-mcp" -o \
    -name ".local" -o \
    -name "node_modules" -o \
    -name ".next" -o \
    -name ".DS_Store" -o \
    -name "lock-harness.local.md" -o \
    -name "export-42-repo.sh" \
  \) -print
)"

if [[ -n "$FORBIDDEN_FOUND" ]]; then
  echo "  [FALLO] Se encontraron archivos que NO deben estar en el repo de 42:" >&2
  echo "$FORBIDDEN_FOUND" >&2
  ERRORS=$((ERRORS + 1))
fi

if [[ "$ERRORS" -gt 0 ]]; then
  echo "ERROR: La verificación encontró $ERRORS problema(s)." >&2
  exit 1
fi

TOTAL_FILES="$(find "$DEST_ABS" -path "$DEST_ABS/.git" -prune -o -type f -print | wc -l | tr -d ' ')"
TOTAL_SIZE="$(du -sh "$DEST_ABS" | awk '{print $1}')"

echo ""
echo "✅ Carpeta de evaluación generada y verificada correctamente."
echo "   Ruta:     $DEST_ABS"
echo "   Archivos: $TOTAL_FILES archivos ($TOTAL_SIZE)"
echo "   Contenido raíz:"
ls -1A "$DEST_ABS" | sed 's/^/     - /'

if [[ "$WITH_GIT" -eq 1 ]]; then
  echo ""
  echo "   Commits por miembro (Cap. III.2):"
  git -C "$DEST_ABS" shortlog -sn --no-merges HEAD | sed 's/^/     /'
  echo ""
  echo "   Para subir a Vogsphere (42):"
  echo "     cd \"$DEST_ABS\""
  echo "     git remote add vogsphere <URL_DEL_REPO_42>"
  echo "     git push vogsphere main"
else
  echo ""
  echo "⚠️  AVISO (Cap. III.2 de transcendence.md):"
  echo "   Esta carpeta NO incluye .git. Para entregar en Vogsphere conservando los"
  echo "   commits de los 5 miembros del equipo, ejecuta el script con --with-git:"
  echo "     ./scripts/export-42-repo.sh \"$DEST_ABS\" --with-git --force"
fi
