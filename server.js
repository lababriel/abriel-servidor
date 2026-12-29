'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_KEY = String(process.env.ADMIN_KEY || '').trim();

if (!ADMIN_KEY) {
  console.warn('ADMIN_KEY no está configurada: la página pública funciona, pero las rutas /api/admin responderán 503 hasta definirla en las variables de entorno.');
}

// Claves administrativas aceptadas. ADMIN_KEY es la principal; ADMIN_KEYS permite
// conservar claves anteriores de la app Android separándolas por comas.
const CLAVES_ADMIN = [ADMIN_KEY, ...String(process.env.ADMIN_KEYS || '').split(',')]
  .map(k => k.trim())
  .filter(Boolean)
  .map(k => crypto.createHash('sha256').update(k).digest());

const ESTADOS = [
  'Equipo recibido',
  'En diagnóstico',
  'Esperando refacciones',
  'En reparación',
  'Pruebas de funcionamiento',
  'Listo para entregar',
  'Entregado'
];

const TIPOS_MEDIA = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
};

const TIPO_POR_EXTENSION = {
  '.jpg': 'foto',
  '.jpeg': 'foto',
  '.png': 'foto',
  '.webp': 'foto',
  '.mp4': 'video',
  '.webm': 'video'
};

const dir = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(dir, { recursive: true });
const mediaDir = path.join(dir, 'media');
fs.mkdirSync(mediaDir, { recursive: true });

const db = path.join(dir, 'reparaciones.json');

const MAX_CUERPO = 32 * 1024;
const MAX_ARCHIVO_MB = Math.max(1, Math.min(100, Number(process.env.MAX_ARCHIVO_MB) || 25));
const MAX_ARCHIVO = MAX_ARCHIVO_MB * 1024 * 1024;
const MAX_CUERPO_EVIDENCIA = Math.ceil(MAX_ARCHIVO * 1.4) + 64 * 1024;

function cargarEquipos() {
  if (!fs.existsSync(db)) return [];
  try {
    const datos = JSON.parse(fs.readFileSync(db, 'utf8'));
    if (!Array.isArray(datos)) throw new Error('El archivo no contiene una lista de equipos');
    return datos;
  } catch (error) {
    const respaldo = db + '.dañado-' + Date.now() + '.json';
    try { fs.copyFileSync(db, respaldo); } catch { /* sin copia disponible */ }
    console.error('No se pudo leer la base de registros (' + error.message + '). Se guardó una copia en ' + respaldo + ' y se inicia con la lista vacía.');
    return [];
  }
}

let equipos = cargarEquipos();

function guardar() {
  const tmp = db + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(equipos, null, 2));
  fs.renameSync(tmp, db);
}

function esPublico(valor) {
  return valor === true || valor === 1 || valor === 'true' || valor === '1';
}

function extensionPermitida(ext) {
  return Object.prototype.hasOwnProperty.call(TIPOS_MEDIA, ext);
}

function textoOpcional(valor, max) {
  return String(valor ?? '').trim().slice(0, max);
}

function firmaValida(ext, buf) {
  switch (ext) {
    case '.jpg':
    case '.jpeg':
      return buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF;
    case '.png':
      return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;
    case '.webp':
      return buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    case '.mp4':
      return buf.length > 8 && buf.toString('ascii', 4, 8) === 'ftyp';
    case '.webm':
      return buf.length > 4 && buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3;
    default:
      return false;
  }
}

// Devuelve el nombre de archivo si la url es /media/<nombre valido>; si no, null.
function urlMediaValida(url) {
  const m = /^\/media\/([A-Za-z0-9._-]+)$/.exec(String(url || ''));
  if (!m) return null;
  return extensionPermitida(path.extname(m[1]).toLowerCase()) ? m[1] : null;
}

function buscarPorCodigo(codigo) {
  const buscado = String(codigo || '').trim().toLowerCase();
  if (!buscado) return null;
  return equipos.find(x => String(x.codigo || '').toLowerCase() === buscado) || null;
}

// Uso administrativo: acepta el código único o el folio.
function buscarEquipo(referencia) {
  const ref = String(referencia || '').trim();
  if (!ref) return null;
  return buscarPorCodigo(ref) ||
    equipos.find(x => String(x.folio || '').toLowerCase() === ref.toLowerCase()) ||
    null;
}

function claveValida(encabezado) {
  const m = /^Bearer\s+(.+)$/i.exec(String(encabezado || '').trim());
  if (!m) return false;
  const token = crypto.createHash('sha256').update(m[1].trim()).digest();
  let ok = false;
  for (const clave of CLAVES_ADMIN) {
    if (clave.length === token.length && crypto.timingSafeEqual(clave, token)) ok = true;
  }
  return ok;
}

function enviar(res, code, data, extra) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  }, extra || {}));
  res.end(JSON.stringify(data));
}

function equipoPublico(eq) {
  const evidencias = Array.isArray(eq.evidencias) ? eq.evidencias : [];
  return {
    folio: eq.folio,
    equipo: eq.equipo,
    estado: eq.estado,
    problema: eq.problema || '',
    diagnostico: eq.problema || '',
    fecha: eq.fecha,
    actualizado: eq.actualizado,
    estados: ESTADOS,
    evidencias: evidencias
      .filter(e => esPublico(e.publico) && urlMediaValida(e.url))
      .map(e => ({ id: e.id, titulo: e.titulo, tipo: e.tipo, url: e.url, fecha: e.fecha }))
  };
}

class ErrorCuerpo extends Error {}

async function leerCuerpo(req, limite) {
  const pedazos = [];
  let total = 0;
  for await (const pedazo of req) {
    total += pedazo.length;
    if (total > limite) throw new ErrorCuerpo('grande');
    pedazos.push(pedazo);
  }
  return Buffer.concat(pedazos).toString('utf8');
}

function servirArchivo(req, res, archivo, mime) {
  fs.stat(archivo, (err, info) => {
    if (err || !info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      return res.end('Archivo no encontrado');
    }

    const total = info.size;
    let inicio = 0;
    let fin = total - 1;
    let code = 200;
    const cabeceras = {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=3600',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff'
    };

    const rango = req.headers.range;
    if (rango) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(rango).trim());
      if (m && (m[1] || m[2])) {
        if (m[1]) {
          inicio = Number(m[1]);
          fin = m[2] ? Number(m[2]) : total - 1;
        } else {
          const ultimo = Number(m[2]);
          inicio = Math.max(0, total - ultimo);
        }
        if (!Number.isFinite(inicio) || !Number.isFinite(fin) || inicio > fin || inicio >= total) {
          res.writeHead(416, {
            'Content-Range': 'bytes */' + total,
            'Content-Type': 'text/plain; charset=utf-8',
            'X-Content-Type-Options': 'nosniff'
          });
          return res.end('Rango no válido');
        }
        fin = Math.min(fin, total - 1);
        code = 206;
        cabeceras['Content-Range'] = 'bytes ' + inicio + '-' + fin + '/' + total;
      }
    }

    cabeceras['Content-Length'] = String(fin - inicio + 1);
    res.writeHead(code, cabeceras);
    if (req.method === 'HEAD') return res.end();

    const stream = fs.createReadStream(archivo, { start: inicio, end: fin });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Error al leer el archivo');
      } else {
        res.destroy();
      }
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
}

// Devuelve la referencia (folio o codigo) recibida en el cuerpo, o cadena vacía.
function referenciaDe(data) {
  return String(data.folio || data.codigo || '').trim();
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const ruta = url.pathname;

    // PÁGINA PÚBLICA DE SEGUIMIENTO
    if (ruta === '/' || ruta === '/seguimiento') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return enviar(res, 405, { error: 'Método no permitido' });
      }
      const archivo = path.join(__dirname, 'seguimiento.html');
      if (!fs.existsSync(archivo)) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Falta el archivo seguimiento.html');
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
      });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(archivo);
      stream.on('error', () => {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      res.on('close', () => stream.destroy());
      return stream.pipe(res);
    }

    if (ruta === '/logo.png') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return enviar(res, 405, { error: 'Método no permitido' });
      }
      return servirArchivo(req, res, path.join(__dirname, 'logo.png'), 'image/png');
    }

    // CONSULTA PÚBLICA (solo por código único de seguimiento)
    if (ruta === '/api/seguimiento') {
      if (req.method !== 'GET') {
        return enviar(res, 405, { error: 'Método no permitido' });
      }
      const codigo = (url.searchParams.get('codigo') || '').trim();
      if (!codigo) {
        return enviar(res, 400, { error: 'Falta el código de seguimiento' });
      }
      const equipo = buscarPorCodigo(codigo);
      if (!equipo) {
        return enviar(res, 404, { error: 'Seguimiento no encontrado' });
      }
      return enviar(res, 200, equipoPublico(equipo));
    }

    // FOTOGRAFÍAS Y VÍDEOS (solo evidencias marcadas como públicas)
    if (ruta.startsWith('/media/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return enviar(res, 405, { error: 'Método no permitido' });
      }
      let nombre;
      try {
        nombre = path.basename(decodeURIComponent(ruta.slice(7)));
      } catch {
        return enviar(res, 400, { error: 'Ruta inválida' });
      }
      if (!/^[A-Za-z0-9._-]+$/.test(nombre) || !extensionPermitida(path.extname(nombre).toLowerCase())) {
        return enviar(res, 404, { error: 'Archivo no encontrado' });
      }
      const esVisible = equipos.some(eq => (Array.isArray(eq.evidencias) ? eq.evidencias : [])
        .some(e => esPublico(e.publico) && urlMediaValida(e.url) === nombre));
      if (!esVisible) {
        return enviar(res, 404, { error: 'Archivo no encontrado' });
      }
      return servirArchivo(req, res, path.join(mediaDir, nombre), TIPOS_MEDIA[path.extname(nombre).toLowerCase()]);
    }

    // RUTAS ADMINISTRATIVAS
    if (ruta !== '/api/admin' && !ruta.startsWith('/api/admin/')) {
      return enviar(res, 404, { error: 'Ruta no encontrada' });
    }

    if (CLAVES_ADMIN.length === 0) {
      return enviar(res, 503, { error: 'Administración no configurada: define ADMIN_KEY en las variables de entorno del servidor.' });
    }

    if (!claveValida(req.headers.authorization)) {
      return enviar(res, 401, { error: 'Acceso no autorizado' }, { 'WWW-Authenticate': 'Bearer' });
    }

    if (ruta === '/api/admin' && req.method === 'GET') {
      return enviar(res, 200, equipos);
    }

    if (req.method !== 'POST') {
      return enviar(res, 405, { error: 'Método no permitido' });
    }

    let body;
    try {
      body = await leerCuerpo(req, ruta === '/api/admin/evidencias' ? MAX_CUERPO_EVIDENCIA : MAX_CUERPO);
    } catch (error) {
      if (error instanceof ErrorCuerpo) {
        enviar(res, 413, { error: 'Solicitud demasiado grande' });
        res.on('finish', () => req.destroy());
        return;
      }
      throw error;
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
    if (ruta === '/api/admin') {
      if (typeof data.equipo !== 'string' || !data.equipo.trim() || data.equipo.trim().length > 100) {
        return enviar(res, 400, { error: 'Modelo inválido' });
      }

      const estado = data.estado ? String(data.estado) : ESTADOS[0];
      if (!ESTADOS.includes(estado)) {
        return enviar(res, 400, { error: 'Estado inválido' });
      }

      const numero = equipos.reduce((max, x) => {
        const n = Number(String(x.folio || '').replace(/^ABR-/, ''));
        return Number.isFinite(n) ? Math.max(max, n) : max;
      }, 0) + 1;

      const ahora = new Date().toISOString();

      const equipo = {
        folio: 'ABR-' + String(numero).padStart(6, '0'),
        codigo: crypto.randomBytes(16).toString('hex'),
        cliente: textoOpcional(data.cliente, 120),
        telefono: textoOpcional(data.telefono, 40),
        equipo: data.equipo.trim(),
        problema: textoOpcional(data.problema ?? data.diagnostico, 2000),
        estado,
        fecha: ahora,
        actualizado: ahora,
        evidencias: []
      };

      equipos.push(equipo);
      guardar();

      return enviar(res, 201, equipo);
    }

    // ACTUALIZAR ESTADO (ruta compatible con la app Android)
    if (ruta === '/api/admin/estado') {
      if (!ESTADOS.includes(data.estado)) {
        return enviar(res, 400, { error: 'Estado inválido' });
      }
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }

      equipo.estado = data.estado;
      equipo.actualizado = new Date().toISOString();

      guardar();
      return enviar(res, 200, equipo);
    }

    // EDITAR FICHA
    if (ruta === '/api/admin/editar') {
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }

      let cambios = 0;

      if (data.equipo !== undefined) {
        if (typeof data.equipo !== 'string' || !data.equipo.trim() || data.equipo.trim().length > 100) {
          return enviar(res, 400, { error: 'Modelo inválido' });
        }
        equipo.equipo = data.equipo.trim();
        cambios++;
      }
      if (data.estado !== undefined) {
        if (!ESTADOS.includes(data.estado)) {
          return enviar(res, 400, { error: 'Estado inválido' });
        }
        equipo.estado = data.estado;
        cambios++;
      }
      if (data.cliente !== undefined) {
        equipo.cliente = textoOpcional(data.cliente, 120);
        cambios++;
      }
      if (data.telefono !== undefined) {
        equipo.telefono = textoOpcional(data.telefono, 40);
        cambios++;
      }
      if (data.problema !== undefined || data.diagnostico !== undefined) {
        equipo.problema = textoOpcional(data.problema ?? data.diagnostico, 2000);
        cambios++;
      }

      if (!cambios) {
        return enviar(res, 400, { error: 'Nada que actualizar' });
      }

      equipo.actualizado = new Date().toISOString();
      guardar();
      return enviar(res, 200, equipo);
    }

    // ELIMINAR FICHA
    if (ruta === '/api/admin/eliminar') {
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }

      for (const evidencia of (Array.isArray(equipo.evidencias) ? equipo.evidencias : [])) {
        const nombre = urlMediaValida(evidencia.url);
        if (nombre) {
          try { fs.unlinkSync(path.join(mediaDir, nombre)); } catch { /* archivo ya ausente */ }
        }
      }

      equipos = equipos.filter(x => x !== equipo);
      guardar();
      return enviar(res, 200, { eliminado: true, folio: equipo.folio });
    }

    // AGREGAR EVIDENCIA (foto o vídeo en base64)
    if (ruta === '/api/admin/evidencias') {
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }

      const archivo = data.archivo;
      if (!archivo || typeof archivo !== 'object' || typeof archivo.base64 !== 'string' || !archivo.base64.trim()) {
        return enviar(res, 400, { error: 'Falta el archivo en base64' });
      }

      const ext = path.extname(String(archivo.nombre || '')).toLowerCase();
      if (!extensionPermitida(ext)) {
        return enviar(res, 400, { error: 'Formato no permitido (jpg, jpeg, png, webp, mp4, webm)' });
      }

      const limpio = archivo.base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(limpio)) {
        return enviar(res, 400, { error: 'Contenido base64 inválido' });
      }

      const buffer = Buffer.from(limpio, 'base64');
      if (!buffer.length) {
        return enviar(res, 400, { error: 'Archivo vacío' });
      }
      if (buffer.length > MAX_ARCHIVO) {
        return enviar(res, 413, { error: 'El archivo supera el máximo de ' + MAX_ARCHIVO_MB + ' MB' });
      }
      if (!firmaValida(ext, buffer)) {
        return enviar(res, 400, { error: 'El archivo no corresponde al formato indicado' });
      }

      const nombre = crypto.randomBytes(12).toString('hex') + ext;
      fs.writeFileSync(path.join(mediaDir, nombre), buffer);

      const evidencia = {
        id: crypto.randomBytes(6).toString('hex'),
        titulo: textoOpcional(data.titulo, 120) || 'Evidencia de reparación',
        tipo: TIPO_POR_EXTENSION[ext],
        url: '/media/' + nombre,
        publico: esPublico(data.publico),
        fecha: new Date().toISOString()
      };

      if (!Array.isArray(equipo.evidencias)) equipo.evidencias = [];
      equipo.evidencias.push(evidencia);
      equipo.actualizado = evidencia.fecha;
      guardar();

      return enviar(res, 201, evidencia);
    }

    // PUBLICAR U OCULTAR EVIDENCIA
    if (ruta === '/api/admin/evidencias/publicar') {
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }
      const id = String(data.id || '').trim();
      if (!id) {
        return enviar(res, 400, { error: 'Falta el id de la evidencia' });
      }
      const evidencia = (Array.isArray(equipo.evidencias) ? equipo.evidencias : [])
        .find(e => String(e.id) === id);
      if (!evidencia) {
        return enviar(res, 404, { error: 'Evidencia no encontrada' });
      }

      evidencia.publico = esPublico(data.publico);
      equipo.actualizado = new Date().toISOString();
      guardar();
      return enviar(res, 200, evidencia);
    }

    // ELIMINAR EVIDENCIA
    if (ruta === '/api/admin/evidencias/eliminar') {
      const referencia = referenciaDe(data);
      if (!referencia) {
        return enviar(res, 400, { error: 'Falta folio o código' });
      }
      const equipo = buscarEquipo(referencia);
      if (!equipo) {
        return enviar(res, 404, { error: 'Equipo no encontrado' });
      }
      const id = String(data.id || '').trim();
      if (!id) {
        return enviar(res, 400, { error: 'Falta el id de la evidencia' });
      }
      const evidencias = Array.isArray(equipo.evidencias) ? equipo.evidencias : [];
      const evidencia = evidencias.find(e => String(e.id) === id);
      if (!evidencia) {
        return enviar(res, 404, { error: 'Evidencia no encontrada' });
      }

      const nombre = urlMediaValida(evidencia.url);
      if (nombre) {
        try { fs.unlinkSync(path.join(mediaDir, nombre)); } catch { /* archivo ya ausente */ }
      }

      equipo.evidencias = evidencias.filter(e => e !== evidencia);
      equipo.actualizado = new Date().toISOString();
      guardar();
      return enviar(res, 200, { eliminado: true, id });
    }

    return enviar(res, 404, { error: 'Ruta no encontrada' });
  } catch (error) {
    console.error(error);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    enviar(res, 500, { error: 'Error interno del servidor' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const direccion = server.address();
  console.log('Servidor Abriel activo en puerto ' + (direccion && direccion.port ? direccion.port : PORT));
});
