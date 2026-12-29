# Laboratorio Celular Abriel — Servidor de seguimiento (V3)

Servidor Node.js sin dependencias externas para el seguimiento de equipos en reparación. Sirve la página pública de consulta y la API que consume la aplicación Android de Laboratorio Celular Abriel V3.

## Requisitos

- Node.js 18 o superior.
- Variable de entorno `ADMIN_KEY` (obligatoria): clave administrativa que envía la app Android en `Authorization: Bearer <clave>`.
- `ADMIN_KEYS` (opcional): lista de claves anteriores aceptadas, separadas por comas, para no romper versiones previas de la app.

La clave prevista para el despliegue es `LABORATORIOCELULARABRIEL`. También se acepta la clave corta anterior (`ABRIEL2006`): el servidor ya no exige una longitud mínima.

## Ejecutar en local

```bash
ADMIN_KEY=LABORATORIOCELULARABRIEL npm start
# http://localhost:3000
```

Pruebas automatizadas:

```bash
npm test
```

Otras variables opcionales:

| Variable | Valor por defecto | Uso |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP (el hosting lo asigna). |
| `DATA_DIR` | `./data` | Carpeta del archivo `reparaciones.json` y de `media/`. |
| `MAX_ARCHIVO_MB` | `25` | Tamaño máximo por foto o vídeo subido en base64 (1–100 MB). |

## Rutas públicas

- `GET /` y `GET /seguimiento` — página pública (negro, morado y dorado). Admite `?codigo=<código>`.
- `GET /api/seguimiento?codigo=<código>` — respuesta JSON:
  `{ folio, equipo, estado, problema, diagnostico, fecha, actualizado, estados, evidencias }`.
  `codigo` es el código único de 32 caracteres hexadecimales; el folio secuencial **no** sirve para consultar en público.
  Solo se incluyen las evidencias marcadas como públicas.
- `GET /media/<archivo>` — fotografía o vídeo. Solo responde si el archivo pertenece a una evidencia con `publico: true` (admite `Range` para vídeo).
- `GET /logo.png` — logotipo del encabezado.

## Rutas administrativas (`Authorization: Bearer <ADMIN_KEY>`)

| Ruta | Cuerpo JSON | Resultado |
| --- | --- | --- |
| `GET /api/admin` | — | Lista todos los equipos (incluye datos privados). |
| `POST /api/admin` | `{ equipo, cliente?, telefono?, problema?, estado? }` | Crea la ficha. Responde `201` con `folio`, `codigo`, `fecha`, etc. |
| `POST /api/admin/estado` | `{ folio \| codigo, estado }` | Cambia el estado de la reparación. |
| `POST /api/admin/editar` | `{ folio \| codigo, equipo?, cliente?, telefono?, problema? \| diagnostico?, estado? }` | Modifica campos de la ficha. |
| `POST /api/admin/eliminar` | `{ folio \| codigo }` | Elimina la ficha y sus archivos de media. |
| `POST /api/admin/evidencias` | `{ folio \| codigo, titulo?, publico?, archivo: { nombre, base64 } }` | Sube una foto o vídeo (jpg, jpeg, png, webp, mp4, webm). Responde `201` con `{ id, titulo, tipo, url, publico, fecha }`. |
| `POST /api/admin/evidencias/publicar` | `{ folio \| codigo, id, publico }` | Publica u oculta una evidencia existente. |
| `POST /api/admin/evidencias/eliminar` | `{ folio \| codigo, id }` | Elimina la evidencia y su archivo. |

Estados válidos: `Equipo recibido`, `En diagnóstico`, `Esperando refacciones`, `En reparación`, `Pruebas de funcionamiento`, `Listo para entregar`, `Entregado`.

## Ejemplos con curl

```bash
# Crear ficha
curl -X POST https://TU-URL.onrender.com/api/admin \
  -H "Authorization: Bearer LABORATORIOCELULARABRIEL" \
  -H "Content-Type: application/json" \
  -d '{"equipo":"Samsung A54","cliente":"Ana","problema":"No carga"}'

# Consultar en público (usar el codigo devuelto al crear)
curl "https://TU-URL.onrender.com/api/seguimiento?codigo=<CODIGO>"
```

## Publicar en internet (gratis, HTTPS)

### Opción A: AppJet (hosting administrado)

1. El servidor ya está desplegado desde esta rama; la URL HTTPS aparece en Settings → Deployment.
2. En **Settings → Environment variables**, define `ADMIN_KEY` con el valor `LABORATORIOCELULARABRIEL`. Si tu app Android aún envía `ABRIEL2006`, agrega `ADMIN_KEYS=ABRIEL2006` para que ambas funcionen.
3. Guarda y redeploy; comprueba `https://TU-URL/` y `GET /api/seguimiento?codigo=...`.

### Opción B: Render (plan Free)

1. Sube este repositorio a GitHub.
2. En Render: **New → Web Service → Build and deploy from a Git repository** y elige el repo.
3. Runtime **Node**, *Build Command* vacío (o `npm install`), *Start Command* `npm start`.
4. En **Environment → Environment Variables** agrega `ADMIN_KEY = LABORATORIOCELULARABRIEL` (y `ADMIN_KEYS=ABRIEL2006` si la app aún usa la clave corta).
5. *Instance Type*: **Free**. Render asigna una URL `https://...onrender.com` con certificado automático.
6. Acepta el despliegue y verifica `https://TU-URL.onrender.com/`.

### Nota importante sobre el almacenamiento

Los planes gratuitos (AppJet Free y Render Free) **no incluyen disco persistente**: el archivo `data/reparaciones.json` y `data/media/` viven en el contenedor y se pierden en cada redeploy o reinicio. Para conservarlos de forma permanente necesitas:

- un **disco persistente** (AppJet Starter/Pro en Settings → Billing, o un disco de pago en Render) montado en `/var/data` y `DATA_DIR=/var/data`; o
- una base de datos externa (por ejemplo Supabase gratuito) con almacenamiento de archivos.

## Diseño de la página pública

Colores de Laboratorio Celular Abriel: fondo negro (`#100e15`), paneles morados (`#201a29`, `#56317e`) y acentos dorados (`#d5ae63`, `#e6bf70`). No hay panel administrativo web: la administración se hace desde la aplicación Android.
