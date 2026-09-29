# Despliegue (Caddy + Cloudflare Tunnel)

La app es una SPA 100 % estática: el PC de la LAN solo sirve ficheros, no
ejecuta código de servidor. Node 22 solo hace falta en el momento del build
(`pnpm install && pnpm build`); en ejecución basta Caddy sirviendo `dist/`.

## Requisitos

| Lado         | Requisito                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Servidor LAN | Caddy 2.8+, ~10 MB en disco para `dist/`, Node 22 solo para compilar                                          |
| Red          | `cloudflared` con un túnel hacia el puerto de Caddy                                                           |
| Cliente      | Navegador con WebGL2 (Chrome/Edge/Firefox recientes); la pestaña puede usar cientos de MB con modelos grandes |

## Publicar una versión

```bash
pnpm install
pnpm check && pnpm test && pnpm lint && pnpm build
pnpm deploy:preloads   # regenera deploy/preloads.snippet con los hashes nuevos
```

Copia `dist/` a `/srv/3d-mesh-slicer` del servidor y recarga Caddy. El
snippet de preloads **hay que regenerarlo en cada build** (los hashes
cambian); si se sirve un snippet viejo, los `Link` apuntan a ficheros que ya
no existen y el navegador los ignora (degradación, no rotura).

## Caddy

Parte de `deploy/Caddyfile.example`. Puntos clave:

- `try_files … /index.html`: la app es una sola página; sin esto, recargar con
  la URL tal cual daría 404.
- `encode zstd gzip`: el JS total son ~920 KB (~250 KB gzip); sin compresión
  la primera carga en móvil se nota.
- Caché: `/assets/*` lleva hash en el nombre → `immutable` un año.
  `index.html` → `no-cache` (si se cachea, los despliegues no llegan).
- `.wasm` se sirve como `application/wasm` (Caddy ya lo conoce; la línea del
  ejemplo lo deja explícito).
- CSP: `script-src 'self' 'wasm-unsafe-eval'` es lo mínimo para que el WASM de
  Manifold compile sin abrir `unsafe-eval`. `style-src 'unsafe-inline'` lo
  exige `m3-svelte` (estilos en línea). Verificado contra `dist/` con Chrome
  headless: 0 errores de consola con esta política.
- `frame-ancestors 'none'`: nadie puede embeber la app en un iframe
  (clickjacking). Si necesitas embeberla, cámbialo a `frame-ancestors 'self'`.

## Cloudflare Tunnel

```bash
cloudflared tunnel --url http://localhost:80
```

(o el puerto donde escuche Caddy). Recomendado en el dashboard del dominio:

- **Early Hints**: activado. Cloudflare convierte las cabeceras
  `Link rel=preload` del snippet en respuestas 103, así el navegador pide los
  vendors antes de terminar de leer el HTML.
- **Regla de caché**: respetar cabeceras de origen (para no cachear
  `index.html` por encima del `no-cache`).
- El túnel ya cifra de extremo a extremo; HSTS en Caddy es opcional.

## Equivalencia Nginx (si se prefiere)

```nginx
server {
    listen 80;
    root /srv/3d-mesh-slicer;
    location / { try_files $uri /index.html; }
    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable";
    }
    location = /index.html { add_header Cache-Control "no-cache"; }
    # + gzip_static / brotli, CSP y demás cabeceras del ejemplo Caddy.
}
```

## Comprobación post-despliegue

1. `curl -sI https://tu-dominio/ | grep -iE "content-security|cache-control"`.
2. Abrir la app, subir `samples/*.stl`, cortar y exportar: 0 errores en consola.
3. En DevTools → Red: los 3 `vendor-*.js` salen del 103 o con prioridad alta,
   y en la segunda visita vienen de caché (los hashes no cambian si no se
   actualizan las dependencias).
