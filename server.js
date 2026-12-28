const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY;

if (!ADMIN_KEY || ADMIN_KEY.length < 16) {
  console.error('Configura ADMIN_KEY en Render.');
  process.exit(1);
}

const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dir, { recursive: true });

const db = path.join(dir, 'reparaciones.json');
const publicDir = path.join(__dirname, 'public');

if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

const mediaDir = path.join(dir, 'media');
fs.mkdirSync(mediaDir, { recursive: true });

let equipos = fs.existsSync(db)
  ? JSON.parse(fs.readFileSync(db, 'utf8'))
  : [];

function guardar() {
  fs.writeFileSync(db + '.tmp', JSON.stringify(equipos, null, 2));
  fs.renameSync(db + '.tmp', db);
}

const estados = [
  'Equipo recibido',
  'En diagnóstico',
  'Esperando refacciones',
  'En reparación',
  'Pruebas de funcionamiento',
  'Listo para entregar',
  'Entregado'
];

function enviar(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function buscarEquipo(codigo) {
  return equipos.find(x =>
    x.codigo === codigo || x.folio === codigo
  );
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');

    // PORTAL DE SEGUIMIENTO
    if (url.pathname === '/' || url.pathname === '/seguimiento') {
      if (req.method !== 'GET') {
        return enviar(res, 405, { error: 'Método no permitido' });
      }

      const archivo = path.join(__dirname, 'seguimiento.html');

      if (!fs.existsSync(archivo)) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Falta crear seguimiento.html');
      }

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      });

      return fs.createReadStream(archivo).pipe(res);
    }

    // CONSULTA PÚBLICA
    if (url.pathname === '/api/seguimiento' && req.method === 'GET') {
      const codigo = (url.searchParams.get('codigo') || '').trim();

      if (!codigo) {
        return enviar(res, 400, { error: 'Falta el folio de seguimiento' });
      }

      const equipo = buscarEquipo(codigo);

      if (!equipo) {
        return enviar(res, 404, { error: 'Seguimiento no encontrado' });
      }

      return enviar(res, 200, {
        folio: equipo.folio,
        equipo: equipo.equipo,
        estado: equipo.estado,
        fecha: equipo.fecha,
        actualizado: equipo.actualizado,
        evidencias: (equipo.evidencias || []).filter(x => x.publico === true)
      });
    }

    // SERVIR FOTOGRAFÍAS Y VÍDEOS
    if (url.pathname.startsWith('/media/') && req.method === 'GET') {
      const nombre = path.basename(decodeURIComponent(url.pathname.slice(7)));
      const archivo = path.join(mediaDir, nombre);

      if (!fs.existsSync(archivo)) {
        res.writeHead(404);
        return res.end('Archivo no encontrado');
      }

      const extension = path.extname(nombre).toLowerCase();
      const tipos = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.mp4': 'video/mp4',
        '.webm': 'video/webm'
      };

      res.writeHead(200, {
        'Content-Type': tipos[extension] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=3600',
        'X-Content-Type-Options': 'nosniff'
      });

      return fs.createReadStream(archivo).pipe(res);
    }

    // RUTAS ADMINISTRATIVAS
    if (!url.pathname.startsWith('/api/admin')) {
      return enviar(res, 404, { error: 'Ruta no encontrada' });
    }

    if (req.headers.authorization !== 'Bearer ' + ADMIN_KEY) {
      return enviar(res, 401, { error: 'Acceso no autorizado' });
    }

    if (url.pathname === '/api/admin' && req.method === 'GET') {
      return enviar(res, 200, equipos);
    }

    if (req.method !== 'POST') {
      return enviar(res, 405, { error: 'Método no permitido' });
    }

    let body = '';

    for await (const chunk of req) {
      body += chunk;
      if (body.length > 16384) {
        return enviar(res, 413, { error: 'Solicitud demasiado grande' });
      }
    }

    let data;

    try {
      data = JSON.parse(body);
    } catch {
      return enviar(res, 400, { error: 'JSON inválido' });
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return enviar(res, 400, { error: 'Datos inválidos' });
    }

    // REGISTRAR EQUIPO
    if (url.pathname === '/api/admin') {
      if (typeof data.equipo !== 'string' || !data.equipo.trim() || data.equipo.length > 100) {
        return enviar(res, 400, { error: 'Modelo inválido' });
      }

      const estado = data.estado || 'Equipo recibido';

      if (!estados.includes(estado)) {
        return enviar(res, 400, { error: 'Estado inválido' });
      }

      const numero = equipos.reduce((max, x) => {
        const n = Number(String(x.folio || '').replace('ABR-', ''));
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;

      const ahora = new Date().toISOString();

      const equipo = {
        folio: 'ABR-' + String(numero).padStart(6, '0'),
        codigo: crypto.randomBytes(16).toString('hex'),
        cliente: String(data.cliente || ''),
        telefono: String(data.telefono || ''),
        equipo: data.equipo.trim(),
        problema: String(data.problema || ''),
        estado,
        fecha: ahora,
        actualizado: ahora,
        evidencias: []
      };

      equipos.push(equipo);
      guardar();

      return enviar(res, 201, equipo);
    }

    // ACTUALIZAR ESTADO
    if (url.pathname === '/api/admin/estado') {
      if (!estados.includes(data.estado)) {
        return enviar(res, 400, { error: 'Estado inválido' });
      }

      const referencia = data.folio || data.codigo;
      const equipo = buscarEquipo(referencia);

      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }

      equipo.estado = data.estado;
      equipo.actualizado = new Date().toISOString();

      guardar();
      return enviar(res, 200, equipo);
    }

    return enviar(res, 404, { error: 'Ruta no encontrada' });

  } catch (error) {
    console.error(error);
    return enviar(res, 500, { error: 'Error interno del servidor' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Servidor Abriel activo en puerto ' + PORT);
});
