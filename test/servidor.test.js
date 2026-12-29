'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const RAIZ = path.join(__dirname, '..');
const HOST = ['127', '0', '0', '1'].join('.');
// Clave corta (10 caracteres): el servidor debe aceptarla, antes se negaba a arrancar.
const CLAVE = 'ABRIEL2006';
// PNG 1x1 transparente válido.
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '0.0.0.0', () => {
      const puerto = s.address().port;
      s.close(() => resolve(puerto));
    });
  });
}

async function iniciarServidor(dataDir, adminKey) {
  const puerto = await puertoLibre();
  const env = { ...process.env, PORT: String(puerto), DATA_DIR: dataDir };
  delete env.ADMIN_KEY;
  delete env.ADMIN_KEYS;
  if (adminKey) env.ADMIN_KEY = adminKey;
  const proceso = spawn(process.execPath, ['server.js'], {
    cwd: RAIZ,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let errores = '';
  proceso.stderr.on('data', d => { errores += d.toString(); });
  proceso.stdout.on('data', () => {});

  const base = 'http://' + HOST + ':' + puerto;
  const limite = Date.now() + 10000;

  for (;;) {
    if (proceso.exitCode !== null || proceso.signalCode !== null) {
      throw new Error('El servidor terminó antes de responder: ' + errores);
    }
    try {
      const r = await fetch(base + '/api/seguimiento?codigo=inexistente');
      if (r.status === 404) break;
    } catch {
      // todavía no escucha
    }
    if (Date.now() > limite) {
      proceso.kill('SIGKILL');
      throw new Error('El servidor no respondió a tiempo: ' + errores);
    }
    await new Promise(r => setTimeout(r, 100));
  }

  return {
    base,
    errores: () => errores,
    async detener() {
      if (proceso.exitCode !== null || proceso.signalCode !== null) return;
      const fin = new Promise(resolve => proceso.once('exit', resolve));
      proceso.kill('SIGTERM');
      await fin;
    }
  };
}

test('servidor Abriel: autenticación, seguimiento público y administración', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abriel-'));
  const srv = await iniciarServidor(dataDir, CLAVE);
  t.after(async () => {
    await srv.detener();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const auth = { authorization: 'Bearer ' + CLAVE, 'content-type': 'application/json' };

  let folio = '';
  let codigo = '';
  let idEvidencia = '';
  let nombreMedia = '';

  await t.test('arranca con la clave corta y sirve HTML válido sin escapes', async () => {
    const r = await fetch(srv.base + '/');
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /^<!DOCTYPE html>/i);
    assert.ok(!html.includes('\\<'), 'el HTML no debe contener etiquetas escapadas');
    assert.ok(html.includes('LABORATORIO CELULAR ABRIEL'));
    assert.ok(!html.includes(CLAVE), 'la clave administrativa no debe aparecer en la página pública');
  });

  await t.test('rechaza solicitudes administrativas sin clave o con clave incorrecta', async () => {
    const sinClave = await fetch(srv.base + '/api/admin', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ equipo: 'X' })
    });
    assert.equal(sinClave.status, 401);

    const malaClave = await fetch(srv.base + '/api/admin', {
      method: 'POST',
      headers: { authorization: 'Bearer otraclave', 'content-type': 'application/json' },
      body: JSON.stringify({ equipo: 'X' })
    });
    assert.equal(malaClave.status, 401);
  });

  await t.test('registra un equipo con folio y código único', async () => {
    const r = await fetch(srv.base + '/api/admin', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        equipo: 'Samsung Galaxy A54',
        cliente: 'Ana Pérez',
        telefono: '5551234567',
        problema: 'No carga, puerto dañado'
      })
    });
    assert.equal(r.status, 201);
    const eq = await r.json();
    assert.equal(eq.folio, 'ABR-000001');
    assert.match(eq.codigo, /^[0-9a-f]{32}$/);
    assert.equal(eq.estado, 'Equipo recibido');
    folio = eq.folio;
    codigo = eq.codigo;
  });

  await t.test('la consulta pública devuelve diagnóstico, fecha y estados', async () => {
    const r = await fetch(srv.base + '/api/seguimiento?codigo=' + codigo);
    assert.equal(r.status, 200);
    const datos = await r.json();
    assert.equal(datos.folio, folio);
    assert.equal(datos.equipo, 'Samsung Galaxy A54');
    assert.equal(datos.estado, 'Equipo recibido');
    assert.equal(datos.problema, 'No carga, puerto dañado');
    assert.equal(datos.diagnostico, 'No carga, puerto dañado');
    assert.ok(datos.fecha, 'debe incluir fecha de ingreso');
    assert.equal(datos.estados.length, 7);
    assert.deepEqual(datos.evidencias, []);
    assert.equal(datos.cliente, undefined);
    assert.equal(datos.telefono, undefined);
  });

  await t.test('no permite enumerar reparaciones usando el folio secuencial', async () => {
    const r = await fetch(srv.base + '/api/seguimiento?codigo=' + folio);
    assert.equal(r.status, 404);
  });

  await t.test('valida y actualiza el estado', async () => {
    const sinRef = await fetch(srv.base + '/api/admin/estado', {
      method: 'POST', headers: auth, body: JSON.stringify({ estado: 'En diagnóstico' })
    });
    assert.equal(sinRef.status, 400);

    const estadoInvalido = await fetch(srv.base + '/api/admin/estado', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio, estado: 'Inventado' })
    });
    assert.equal(estadoInvalido.status, 400);

    const ok = await fetch(srv.base + '/api/admin/estado', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio, estado: 'En diagnóstico' })
    });
    assert.equal(ok.status, 200);
    const eq = await ok.json();
    assert.equal(eq.estado, 'En diagnóstico');

    const pub = await (await fetch(srv.base + '/api/seguimiento?codigo=' + codigo)).json();
    assert.equal(pub.estado, 'En diagnóstico');
  });

  await t.test('edita la ficha y refleja el diagnóstico en la consulta pública', async () => {
    const r = await fetch(srv.base + '/api/admin/editar', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ folio, diagnostico: 'Puerto de carga reemplazado, en pruebas', cliente: 'Ana P.' })
    });
    assert.equal(r.status, 200);

    const pub = await (await fetch(srv.base + '/api/seguimiento?codigo=' + codigo)).json();
    assert.equal(pub.diagnostico, 'Puerto de carga reemplazado, en pruebas');

    const vacio = await fetch(srv.base + '/api/admin/editar', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio })
    });
    assert.equal(vacio.status, 400);

    const modeloMalo = await fetch(srv.base + '/api/admin/editar', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio, equipo: '   ' })
    });
    assert.equal(modeloMalo.status, 400);
  });

  await t.test('las evidencias privadas no se publican ni se pueden descargar', async () => {
    const r = await fetch(srv.base + '/api/admin/evidencias', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        folio,
        titulo: 'Antes de reparar',
        publico: false,
        archivo: { nombre: 'antes.png', base64: PNG_BASE64 }
      })
    });
    assert.equal(r.status, 201);
    const ev = await r.json();
    idEvidencia = ev.id;
    assert.equal(ev.tipo, 'foto');
    nombreMedia = ev.url.split('/').pop();

    const pub = await (await fetch(srv.base + '/api/seguimiento?codigo=' + codigo)).json();
    assert.equal(pub.evidencias.length, 0);

    const mediaPrivada = await fetch(srv.base + ev.url);
    assert.equal(mediaPrivada.status, 404);
  });

  await t.test('rechaza archivos con formato o contenido inválido', async () => {
    const exe = await fetch(srv.base + '/api/admin/evidencias', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ folio, archivo: { nombre: 'virus.exe', base64: PNG_BASE64 } })
    });
    assert.equal(exe.status, 400);

    const falso = await fetch(srv.base + '/api/admin/evidencias', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ folio, archivo: { nombre: 'falso.png', base64: Buffer.from('esto no es un png').toString('base64') } })
    });
    assert.equal(falso.status, 400);
  });

  await t.test('al publicar una evidencia se muestra en la página y se sirve con su tipo', async () => {
    const r = await fetch(srv.base + '/api/admin/evidencias/publicar', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio, id: idEvidencia, publico: true })
    });
    assert.equal(r.status, 200);

    const pub = await (await fetch(srv.base + '/api/seguimiento?codigo=' + codigo)).json();
    assert.equal(pub.evidencias.length, 1);
    assert.equal(pub.evidencias[0].url, '/media/' + nombreMedia);
    assert.equal(pub.evidencias[0].publico, undefined);

    const media = await fetch(srv.base + '/media/' + nombreMedia);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'image/png');
    assert.equal(media.headers.get('x-content-type-options'), 'nosniff');
    const bytes = Buffer.from(await media.arrayBuffer());
    assert.equal(bytes.length, Buffer.from(PNG_BASE64, 'base64').length);

    const rango = await fetch(srv.base + '/media/' + nombreMedia, { headers: { range: 'bytes=0-7' } });
    assert.equal(rango.status, 206);
    assert.equal((await rango.arrayBuffer()).byteLength, 8);
  });

  await t.test('bloquea rutas de medios inválidas y métodos no permitidos', async () => {
    const traversal = await fetch(srv.base + '/media/..%2Freparaciones.json');
    assert.equal(traversal.status, 404);

    const malCodificada = await fetch(srv.base + '/media/%E0%A4%A');
    assert.equal(malCodificada.status, 400);

    const metodo = await fetch(srv.base + '/api/seguimiento', { method: 'POST' });
    assert.equal(metodo.status, 405);

    const adminGet = await fetch(srv.base + '/api/admin/eliminar', { headers: auth });
    assert.equal(adminGet.status, 405);
  });

  await t.test('rechaza solicitudes administrativas demasiado grandes', async () => {
    const grande = JSON.stringify({ equipo: 'A', problema: 'x'.repeat(40000) });
    const r = await fetch(srv.base + '/api/admin', { method: 'POST', headers: auth, body: grande });
    assert.equal(r.status, 413);
  });

  await t.test('elimina una evidencia y su archivo', async () => {
    const r = await fetch(srv.base + '/api/admin/evidencias/eliminar', {
      method: 'POST', headers: auth, body: JSON.stringify({ folio, id: idEvidencia })
    });
    assert.equal(r.status, 200);

    const pub = await (await fetch(srv.base + '/api/seguimiento?codigo=' + codigo)).json();
    assert.equal(pub.evidencias.length, 0);
    assert.equal((await fetch(srv.base + '/media/' + nombreMedia)).status, 404);
    assert.equal(fs.existsSync(path.join(dataDir, 'media', nombreMedia)), false);
  });

  await t.test('los registros sobreviven a un reinicio del servidor', async () => {
    const r = await fetch(srv.base + '/api/admin', {
      method: 'POST', headers: auth, body: JSON.stringify({ equipo: 'iPhone 13', problema: 'Pantalla rota' })
    });
    assert.equal(r.status, 201);
    const creado = await r.json();

    await srv.detener();

    const srv2 = await iniciarServidor(dataDir, CLAVE);
    try {
      const pub = await fetch(srv2.base + '/api/seguimiento?codigo=' + creado.codigo);
      assert.equal(pub.status, 200);
      const datos = await pub.json();
      assert.equal(datos.folio, creado.folio);
      assert.equal(datos.diagnostico, 'Pantalla rota');

      const original = await fetch(srv2.base + '/api/seguimiento?codigo=' + codigo);
      assert.equal(original.status, 200);
      assert.equal((await original.json()).folio, folio);
    } finally {
      await srv2.detener();
    }
  });

  await t.test('elimina una ficha completa', async () => {
    const srv3 = await iniciarServidor(dataDir, CLAVE);
    try {
      const r = await fetch(srv3.base + '/api/admin/eliminar', {
        method: 'POST', headers: auth, body: JSON.stringify({ folio })
      });
      assert.equal(r.status, 200);

      const pub = await fetch(srv3.base + '/api/seguimiento?codigo=' + codigo);
      assert.equal(pub.status, 404);

      const lista = await (await fetch(srv3.base + '/api/admin', { headers: auth })).json();
      assert.ok(!lista.some(x => x.folio === folio));
    } finally {
      await srv3.detener();
    }
  });
});

test('sin ADMIN_KEY la página pública funciona y la administración responde 503', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'abriel-sin-clave-'));
  const srv = await iniciarServidor(dataDir, null);
  t.after(async () => {
    await srv.detener();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const pagina = await fetch(srv.base + '/');
  assert.equal(pagina.status, 200);
  assert.ok((await pagina.text()).includes('LABORATORIO CELULAR ABRIEL'));

  const admin = await fetch(srv.base + '/api/admin', {
    method: 'GET',
    headers: { authorization: 'Bearer LABORATORIOCELULARABRIEL', 'content-type': 'application/json' }
  });
  assert.equal(admin.status, 503);

  const pub = await fetch(srv.base + '/api/seguimiento?codigo=inexistente');
  assert.equal(pub.status, 404);
});
