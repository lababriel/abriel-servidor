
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
      return equipo
        ? send(200, equipo)
        : send(404, { error: "Código no encontrado" });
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
