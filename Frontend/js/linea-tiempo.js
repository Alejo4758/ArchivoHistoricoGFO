import { config } from "./config.js";

/*
 * Línea de tiempo de la portada: muestra algunas décadas del archivo, cada una con su cantidad de
 * registros, y enlaza a esa década en cronologia.html.
 *
 * Los datos salen de /api/cronologia (las décadas que realmente tienen registros). Si el servidor
 * no responde, la línea decorativa de siempre queda como está: el botón de la sección sigue
 * funcionando.
 */
(() => {
  "use strict";

  // Cuántas décadas se muestran como máximo. Si el archivo tiene más, se eligen las que tienen
  // más registros y se muestran en orden cronológico.
  const MAX_DECADAS = 6;
  const TIMEOUT_MS = 10000;

  const linea = document.querySelector(".cronologia-linea");
  if (!linea) return;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  function elegirDecadas(decadas) {
    if (decadas.length <= MAX_DECADAS) return decadas;
    return [...decadas]
      .sort((a, b) => b.cantidad - a.cantidad || b.decada - a.decada)
      .slice(0, MAX_DECADAS)
      .sort((a, b) => a.decada - b.decada);
  }

  function cargarEstilos() {
    if (document.querySelector("link[data-linea-tiempo]")) return Promise.resolve();
    return new Promise(resolve => {
      const enlace = document.createElement("link");
      enlace.rel = "stylesheet";
      enlace.href = new URL("../css/linea-tiempo.css", import.meta.url).href;
      enlace.dataset.lineaTiempo = "";
      enlace.onload = enlace.onerror = () => resolve();
      document.head.appendChild(enlace);
    });
  }

  async function pedirDecadas() {
    const controlador = new AbortController();
    const timeout = setTimeout(() => controlador.abort(), TIMEOUT_MS);
    try {
      // limite=1: acá interesa el resumen por década, no los registros
      const respuesta = await fetch(`${config.backendUrl}/api/cronologia?limite=1`, { signal: controlador.signal });
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      const datos = await respuesta.json();
      if (!Array.isArray(datos?.decadas)) throw new Error("Respuesta inesperada del servidor");
      return datos.decadas.filter(d => Number.isInteger(d.decada) && d.cantidad > 0);
    } finally {
      clearTimeout(timeout);
    }
  }

  function dibujar(decadas) {
    const lista = document.createElement("ol");
    lista.className = "lt-lista";
    lista.style.setProperty("--lt-cantidad", decadas.length);

    decadas.forEach(({ decada, cantidad }) => {
      const item = document.createElement("li");
      const enlace = document.createElement("a");
      enlace.className = "lt-decada";
      enlace.href = `cronologia.html?decada=${decada}`;
      enlace.setAttribute("aria-label", `Década de ${decada}: ${plural(cantidad, "registro", "registros")}`);

      const punto = document.createElement("span");
      punto.className = "lt-punto";
      punto.setAttribute("aria-hidden", "true");

      const anio = document.createElement("strong");
      anio.className = "lt-anio";
      anio.textContent = decada;

      const total = document.createElement("small");
      total.className = "lt-cantidad";
      total.textContent = plural(cantidad, "registro", "registros");

      enlace.append(punto, anio, total);
      item.appendChild(enlace);
      lista.appendChild(item);
    });

    linea.classList.add("lt");
    linea.removeAttribute("aria-hidden");
    linea.setAttribute("role", "navigation");
    linea.setAttribute("aria-label", "Décadas con registros en el archivo");
    linea.replaceChildren(lista);
  }

  async function iniciar() {
    try {
      const [decadas] = await Promise.all([pedirDecadas(), cargarEstilos()]);
      if (!decadas.length) return;
      dibujar(elegirDecadas(decadas));
    } catch (error) {
      // Sin datos, queda la línea decorativa; no hace falta avisar al visitante.
      console.warn("No se pudo cargar la línea de tiempo:", error.message);
    }
  }

  iniciar();
})();
