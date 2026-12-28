
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY;

let equipos = [];

const estados = [
  "Equipo recibido",
  "En diagnóstico",
  "Esperando refacciones",
  "En reparación",
  "Pruebas de funcionamiento",
  "Listo para entregar",
  "Entregado"
];

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const send = (code, data) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };

  let body = "";
  req.on("data", chunk => body += chunk);

  req.on("end", () => {
    let data = {};
    try {
      data = body ? JSON.parse(body) : {};
    } catch {
      return send(400, { error: "JSON inválido" });
    }

    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/") {
      const file = path.join(__dirname, "index.html");
      if (!fs.existsSync(file)) {
        res.writeHead(404);
        return res.end("Abriel: servidor activo");
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(fs.readFileSync(file));
    }

    
    if (url.pathname === "/api/seguimiento" && req.method === "GET") {
      const codigo = url.searchParams.get("codigo");
      const equipo = equipos.find(x =>
        x.codigo === codigo || x.folio === codigo
      );

      if (!equipo) {
        return send(404, {
          error: "Código de seguimiento no encontrado"
        });
      }

      const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Seguimiento Abriel</title>
<style>
*{box-sizing:border-box}
body{
 margin:0;
 min-height:100vh;
 background:linear-gradient(145deg,#100d15,#21142c,#100d15);
 color:white;
 font-family:Arial,sans-serif;
 display:flex;
 justify-content:center;
 padding:25px 15px;
}
.card{
 width:100%;max-width:480px;
 background:#1b1721;
 border:1px solid #57416a;
 border-radius:20px;
 padding:25px;
 box-shadow:0 15px 45px #0008;
 height:max-content;
}
.logo{text-align:center;color:#d7b76a;font-size:27px;font-weight:bold}
.sub{text-align:center;color:#bda9ce;font-size:12px;letter-spacing:3px}
.line{height:1px;background:#57416a;margin:22px 0}
h2{color:#d7b76a;font-size:21px}
.label{color:#a99bb4;font-size:12px;margin-top:18px}
.value{font-size:17px;margin-top:5px;overflow-wrap:anywhere}
.status{
 background:#30213b;border:1px solid #a27bc0;
 padding:17px;border-radius:12px;
 color:#e5c982;font-size:19px;font-weight:bold;
 margin-top:10px;
}
.footer{text-align:center;color:#aa9bb5;font-size:12px;margin-top:28px}
</style>
</head>
<body>
<div class="card">
 <div class="logo">ABRIEL</div>
 <div class="sub">LABORATORIO CELULAR</div>
 <div class="line"></div>
 <h2>Seguimiento de reparación</h2>

 <div class="label">FOLIO</div>
 <div class="value">${String(equipo.folio || equipo.codigo).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</div>

 <div class="label">EQUIPO</div>
 <div class="value">${String(equipo.equipo || 'No especificado').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</div>

 <div class="label">ESTADO ACTUAL</div>
 <div class="status">${String(equipo.estado || 'En revisión').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}</div>

 <div class="footer">
 Laboratorio Celular Abriel<br>
 Conectamos, reparamos, solucionamos.
 </div>
</div>
</body>
</html>`;

      return send(200, html, "text/html; charset=utf-8");
    }


    if (url.pathname.startsWith("/api/admin")) {
      if (!ADMIN_KEY ||
          req.headers.authorization !== `Bearer ${ADMIN_KEY}`) {
        return send(401, { error: "Acceso no autorizado" });
      }

      if (url.pathname === "/api/admin" && req.method === "GET") {
        return send(200, { equipos, estados });
      }

      if (url.pathname === "/api/admin" && req.method === "POST") {
        const equipo = {
          folio: `ABR-${String(equipos.length + 1).padStart(6, "0")}`,
          codigo: data.codigo || `ABR-${String(equipos.length + 1).padStart(6, "0")}`,
          cliente: data.cliente || "",
          telefono: data.telefono || "",
          equipo: data.equipo || "",
          problema: data.problema || "",
          estado: "Equipo recibido",
          fecha: new Date().toISOString()
        };
        equipos.push(equipo);
        return send(201, equipo);
      }

      if (url.pathname === "/api/admin/estado" && req.method === "POST") {
        const equipo = equipos.find(x =>
          x.codigo === data.codigo || x.folio === data.codigo
        );

        if (!equipo) return send(404, { error: "Código no encontrado" });
        if (!estados.includes(data.estado)) {
          return send(400, { error: "Estado inválido" });
        }

        equipo.estado = data.estado;
        equipo.actualizado = new Date().toISOString();
        return send(200, equipo);
      }
    }

    send(404, { error: "Ruta no encontrada" });
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor Abriel activo en puerto ${PORT}`);
});
