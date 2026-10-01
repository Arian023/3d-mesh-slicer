# Entorno Chrome y trampas de sesiones anteriores

Evidencia específica de esta máquina, no garantías de versiones o plataformas
futuras. Consultar configuración, catálogo y versión instalados al diagnosticar.

## Configuración

- `opencode.json` configura Chrome aislado y headed para chrome-devtools y
  playwright. chrome-devtools usa `--viewport 1600x900` y `pageId` numérico
  sacado de `list_pages`. Playwright usa `--output-dir /tmp/opencode/playwright-mcp`;
  sin él puede crear `.playwright-mcp/` en el repo.
- `--autoConnect` exige el Chrome diario con puerto habilitado y puede buscar
  `~/.config/google-chrome/DevToolsActivePort`. Para una instancia aislada ya
  lanzada, conectar al browser URL de su puerto, no al perfil personal.
- Chrome/Wayland escuchó en `[::1]:9222`; otra configuración en IPv4.
  Vite escuchó solo en `[::1]` y falló con `127.0.0.1`: preferir `localhost`
  en este entorno y verificar el puerto real, no suponer conectividad.

## GPU y plataforma

- Headed dio WebGL2 ANGLE sobre GPU NVIDIA; headless cayó a SwiftShader
  con `MAX_TEXTURE_SIZE` 8192. Para juzgar render/rendimiento, headed;
  headless sirve para smoke, no para prometer tiempos con GPU real.
- En la sesión verificada `--ozone-platform=x11` rompió Chrome con error GLib
  `g_main_context_pop_thread_default` y `MESA-LOADER ... Permission denied`.
  No usar esa opción como arreglo genérico. Wayland/headless tampoco garantizó Vulkan.
- El aviso de fallback software se podía silenciar con
  `--chromeArg=--enable-unsafe-swiftshader`; silenciarlo no mejora rendimiento.
- El smoke antiguo midió unos 515 ms de carga y captura de 280 KB, con 26
  botones. Es evidencia histórica, no un conteo vigente de UI ni un SLA.
- `puppeteer-mcp` estaba deprecado y `@puppeteer/mcp` devolvía 404: no añadirlos
  como alternativa sin reevaluar; ya hay dos MCP de navegador configurados.

## Foco CDP

Un target `browser_ui` del omnibox aparecido durante la sesión hizo que
`Input.dispatchMouseEvent` no entregara `pointerdown` al DOM. Antes de fiarse de
clics por coordenadas, comprobar targets/foco y el resultado real de la acción.
No confundirlo con que existan targets no-page de serie: headless Chrome 154
tenía `browser_ui`/`service_worker` incluso en pruebas válidas. Los drops sintéticos
y lecturas JS no prueban el mismo canal de entrada.

## Procesos

Solo cerrar procesos de prueba propios. No matar el navegador personal ni
procesos ajenos para liberar un puerto. Borrar un perfil de Chrome en ejecución
no detiene su proceso. Un `pkill -f` puede coincidir con el propio comando y matar
el shell; si se necesita terminación, identificar primero el PID/alcance y verificar
el puerto libre antes de lanzar otra instancia.
