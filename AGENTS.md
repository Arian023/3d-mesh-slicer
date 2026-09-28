<svelte-mcp-tools>
You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.
</svelte-mcp-tools>

## Registro de reglas (.ai/RULES.md)

- Existe un archivo de reglas duraderas en `.ai/RULES.md` con hallazgos verificados
  del proyecto (stack real, soldadura de vértices, WASM+Manifold, m3-svelte, flujo).
- **Obligación:** cuando descubras algo que evite repetir errores (nombres de
  paquete obsoletos, APIs que lanzan en vez de devolver estado, configuraciones
  de build imprescindibles, semánticas geométricas contraintuitivas), anótalo en
  `.ai/RULES.md` en el mismo commit o en un commit `docs:` inmediatamente posterior.
- No dupliques el PLAN: RULES.md solo recoge hechos verificados con evidencia
  (comando, volumen, error observado), no intenciones.

## Pautas generales de trabajo

- **Evidencia antes que síntesis:** inspecciona archivos y tipos instalados
  (`node_modules/.../*.d.ts`) antes de afirmar cómo funciona una API. La
  documentación del plan puede estar desactualizada (ej.: nombre del paquete
  Manifold, método `subtract` vs `difference`).
- **Verificación por ejecución:** `pnpm check` + `pnpm build` + `pnpm lint`
  (ESLint + Prettier) deben pasar antes de cada commit. La lógica geométrica/CPU
  se valida con scripts headless de Node siempre que sea posible (three y
  manifold-3d no necesitan DOM); exige números (volúmenes, nº de tris, vértices
  antes/después), no impresiones.
- **Cambios pequeños y reversibles:** un commit conventional por unidad de trabajo
  (`feat(faseN)`, `fix`, `chore`, `docs`). Tras ediciones con reemplazo exacto,
  relee la zona editada: un `oldString` que termina en salto de línea puede unir
  líneas y corromper el archivo.
- **Preferir editar a crear** y no generar archivos innecesarios. Tipar en
  TypeScript las fronteras UI ↔ three/Manifold.
- **Rendimiento y UX:** las operaciones pesadas (WASM/CSG) corren tras ceder un
  frame, con `LinearProgress` + `snackbar` de `m3-svelte` para que la UI nunca
  parezca congelada.
- **Idioma:** responde al usuario en español, de forma concisa y objetiva.
