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

const dir = process.env.DATA_DIR ||
  path.join(__dirname, 'data');

fs.mkdirSync(dir, { recursive: true });

const db = path.join(dir, 'reparaciones.json');

let equipos = fs.existsSync(db)
  ? JSON.parse(fs.readFileSync(db, 'utf8'))
  : [];

function guardar() {
  fs.writeFileSync(
    db + '.tmp',
    JSON.stringify(equipos, null, 2)
  );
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

const server = http.createServer(async (req, res) => {

  const send = (code, data) => {
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(data));
  };

  try {
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/' && req.method === 'GET') {
      const file = path.join(__dirname, 'index.html');

      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8'
      });

      return res.end(fs.readFileSync(file));
    }

    // CONSULTAR SEGUIMIENTO

    if (
      url.pathname === '/api/seguimiento' &&
      req.method === 'GET'
    ) {
      const codigo = (
        url.searchParams.get('codigo') || ''
      ).trim();

      if (!codigo) {
        return send(400, {
          error: 'Escribe un código de seguimiento'
        });
      }

      const equipo = equipos.find(x =>
        x.codigo === codigo || x.folio === codigo
      );

      if (!equipo) {
        return send(404, {
          error: 'Código de seguimiento no encontrado'
        });
      }

      return send(200, {
        folio: equipo.folio,
        equipo: equipo.equipo,
        estado: equipo.estado,
        actualizado: equipo.actualizado
      });
    }

    // ADMINISTRACIÓN

    if (!url.pathname.startsWith('/api/admin')) {
      return send(404, {
        error: 'Ruta no encontrada'
      });
    }

    if (
      req.headers.authorization !==
      'Bearer ' + ADMIN_KEY
    ) {
      return send(401, {
        error: 'Acceso no autorizado'
      });
    }

    if (
      url.pathname === '/api/admin' &&
      req.method === 'GET'
    ) {
      return send(200, equipos);
    }

    if (req.method !== 'POST') {
      return send(405, {
        error: 'Método no permitido'
      });
    }

    let body = '';

    for await (const chunk of req) {
      body += chunk;

      if (body.length > 16384) {
        return send(413, {
          error: 'Solicitud demasiado grande'
        });
      }
    }

    let data;

    try {
      data = JSON.parse(body);
    } catch {
      return send(400, {
        error: 'JSON inválido'
      });
    }

    if (!data || typeof data !== 'object') {
      return send(400, {
        error: 'Datos inválidos'
      });
    }

    // REGISTRAR EQUIPO

    if (url.pathname === '/api/admin') {

      if (
        typeof data.equipo !== 'string' ||
        !data.equipo.trim() ||
        data.equipo.length > 100
      ) {
        return send(400, {
          error: 'Modelo del equipo inválido'
        });
      }

      const estado = data.estado || 'Equipo recibido';

      if (!estados.includes(estado)) {
        return send(400, {
          error: 'Estado inválido'
        });
      }

      const numero = equipos.reduce((max, x) => {
        const n = Number(
          String(x.folio || '').replace('ABR-', '')
        );
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;

      const equipo = {
        folio: 'ABR-' + String(numero).padStart(6, '0'),
        codigo: crypto.randomBytes(16).toString('hex'),
        cliente: String(data.cliente || ''),
        telefono: String(data.telefono || ''),
        equipo: data.equipo.trim(),
        problema: String(data.problema || ''),
        estado: estado,
        fecha: new Date().toISOString(),
        actualizado: new Date().toISOString()
      };

      equipos.push(equipo);
      guardar();

      return send(201, equipo);
    }

    // CAMBIAR ESTADO

    if (url.pathname === '/api/admin/estado') {

      if (!estados.includes(data.estado)) {
        return send(400, {
          error: 'Estado inválido'
        });
      }

      const referencia = data.folio || data.codigo;

      if (!referencia) {
        return send(400, {
          error: 'Falta el folio o código'
        });
      }

      const equipo = equipos.find(x =>
        x.folio === referencia ||
        x.codigo === referencia
      );

      if (!equipo) {
        return send(404, {
          error: 'Código no encontrado'
        });
      }

      equipo.estado = data.estado;
      equipo.actualizado = new Date().toISOString();

      guardar();

      return send(200, equipo);
    }

    return send(404, {
      error: 'Ruta no encontrada'
    });

  } catch (error) {
    console.error(error);

    return send(500, {
      error: 'Error interno del servidor'
    });
  }

});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Servidor Abriel activo en puerto ' + PORT);
});
