import { config } from "./config.js";
import { utils } from "./utils.js";
import "./cabecera.js";

/*
 * Directorio de personas (personas.html).
 * Pide /api/personas al servidor, que ya devuelve a cada persona una sola vez
 * (agrupadas por nombre) con la cantidad de registros donde aparece.
 */
(() => {
  "use strict";

  const { escapeHTML, iconHTML, imageUrl } = utils;
  const $ = id => document.getElementById(id);

  const TAMANIO = 24;
  const TIMEOUT_MS = 15000;
  const ESPERA_BUSQUEDA_MS = 250;
  const ORDENES = ["apellido", "registros"];

  const grilla = $("pGrilla");
  const cuenta = $("pCuenta");
  const paginasNav = $("pPaginas");
  const campoBuscar = $("pBuscar");
  const campoOrden = $("pOrden");
  if (!grilla) return;

  const estado = { q: "", orden: "apellido", pagina: 1 };
  let pedidoActual = 0;
  let controlador = null;
  let temporizadorBusqueda = null;

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const iconos = () => window.GabIcons?.scan?.();

  /* ---------- Estado <-> dirección de la página ---------- */

  function leerUrl() {
    const parametros = new URL(location.href).searchParams;
    const orden = parametros.get("orden");
    const pagina = parseInt(parametros.get("pagina"), 10);
    estado.q = (parametros.get("q") || "").trim().slice(0, 80);
    estado.orden = ORDENES.includes(orden) ? orden : "apellido";
    estado.pagina = Number.isFinite(pagina) && pagina > 0 ? pagina : 1;
  }

  function escribirUrl() {
    const url = new URL(location.href);
    ["q", "orden", "pagina"].forEach(clave => url.searchParams.delete(clave));
    if (estado.q) url.searchParams.set("q", estado.q);
    if (estado.orden !== "apellido") url.searchParams.set("orden", estado.orden);
    if (estado.pagina > 1) url.searchParams.set("pagina", String(estado.pagina));
    history.replaceState(null, "", url);
  }

  function sincronizarControles() {
    campoBuscar.value = estado.q;
    campoOrden.value = estado.orden;
  }

  /* ---------- Dibujo ---------- */

  function iniciales(persona) {
    const palabras = (persona.nombre_completo || "").split(/\s+/).filter(Boolean);
    if (!palabras.length) return "?";
    const primera = palabras[0][0];
    const ultima = palabras.length > 1 ? palabras[palabras.length - 1][0] : "";
    return (primera + ultima).toUpperCase();
  }

  const periodo = persona => !persona.desde ? "" : persona.desde === persona.hasta
    ? String(persona.desde) : `${persona.desde}–${persona.hasta}`;

  function tarjeta(persona) {
    const href = `persona.html?p=${encodeURIComponent(persona.clave)}`;
    const foto = persona.portada
      ? `<img src="${escapeHTML(imageUrl(persona.portada))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : "";
    const apodo = persona.apodos[0]
      ? `<p class="p-card-aka">«${escapeHTML(persona.apodos[0])}»${persona.apodos.length > 1 ? ` <span>+${persona.apodos.length - 1}</span>` : ""}</p>`
      : "";
    const fechas = periodo(persona)
      ? `<li>${iconHTML("calendar-days")}${escapeHTML(periodo(persona))}</li>` : "";
    const confirmada = persona.confirmados > 0
      ? `<li class="is-ok">${iconHTML("badge-check")}${plural(persona.confirmados, "confirmada", "confirmadas")}</li>` : "";

    return `<a class="p-card" href="${escapeHTML(href)}">
      <span class="p-card-media" aria-hidden="true"><span class="p-card-initials">${escapeHTML(iniciales(persona))}</span>${foto}</span>
      <span class="p-card-body">
        <h3>${escapeHTML(persona.nombre_completo)}</h3>
        ${apodo}
        <ul class="p-card-meta">
          <li>${iconHTML("images")}${plural(persona.registros, "registro", "registros")}</li>
          ${fechas}${confirmada}
        </ul>
      </span>
    </a>`;
  }

  function pintarCargando() {
    grilla.setAttribute("aria-busy", "true");
    grilla.innerHTML = Array.from({ length: 8 }, () =>
      `<div class="p-card p-skeleton" aria-hidden="true"><span class="p-card-media"></span><span class="p-card-body"><i></i><i></i></span></div>`
    ).join("");
  }

  function pintarEstado(titulo, texto, boton) {
    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = `<div class="p-state">
      <span class="p-state-icon">${iconHTML("users")}</span>
      <p class="p-state-title">${escapeHTML(titulo)}</p>
      <p>${escapeHTML(texto)}</p>
      ${boton ? `<button type="button" class="p-btn" data-accion="${boton.accion}">${escapeHTML(boton.texto)}</button>` : ""}
    </div>`;
    iconos();
  }

  function textoCuenta(datos) {
    if (!datos.total) return "";
    const desde = (datos.pagina - 1) * datos.limite + 1;
    const hasta = Math.min(datos.pagina * datos.limite, datos.total);
    const rango = datos.total > datos.limite ? `Mostrando ${desde}–${hasta} de ${datos.total}` : `${datos.total}`;
    return `${rango} ${datos.total === 1 ? "persona" : "personas"}${datos.q ? ` · «${datos.q}»` : ""}`;
  }

  function pintar(datos) {
    estado.pagina = datos.pagina;
    escribirUrl();

    const { personas: cantidadPersonas, registros: cantidadRegistros } = datos.totales;
    $("pStats").textContent = cantidadPersonas
      ? `${plural(cantidadPersonas, "persona identificada", "personas identificadas")} en ${plural(cantidadRegistros, "registro", "registros")}`
      : "";

    cuenta.textContent = textoCuenta(datos);

    if (!datos.total) {
      paginasNav.classList.add("p-hide");
      if (estado.q) {
        pintarEstado("No encontramos personas con ese criterio",
          "Probá con otro nombre, apellido o apodo.",
          { accion: "limpiar", texto: "Quitar la búsqueda" });
      } else {
        pintarEstado("Todavía no hay personas identificadas",
          "Las personas aparecen acá cuando se las identifica al cargar un registro.");
      }
      return;
    }

    grilla.setAttribute("aria-busy", "false");
    grilla.innerHTML = datos.personas.map(tarjeta).join("");

    paginasNav.classList.toggle("p-hide", datos.paginas <= 1);
    $("pPaginaInfo").textContent = `Página ${datos.pagina} de ${datos.paginas}`;
    $("pAnterior").disabled = datos.pagina <= 1;
    $("pSiguiente").disabled = datos.pagina >= datos.paginas;
    iconos();
  }

  /* ---------- Pedido al servidor ---------- */

  async function cargar() {
    const id = ++pedidoActual;
    controlador?.abort();
    const esteControlador = new AbortController();
    controlador = esteControlador;
    const vence = setTimeout(() => esteControlador.abort(), TIMEOUT_MS);

    pintarCargando();
    cuenta.textContent = "";

    try {
      const url = new URL(`${config.backendUrl}/api/personas`);
      if (estado.q) url.searchParams.set("q", estado.q);
      if (estado.orden !== "apellido") url.searchParams.set("orden", estado.orden);
      url.searchParams.set("pagina", String(estado.pagina));
      url.searchParams.set("limite", String(TAMANIO));

      const respuesta = await fetch(url, { signal: esteControlador.signal });
      if (!respuesta.ok) throw new Error(`El servidor respondió ${respuesta.status}`);
      const datos = await respuesta.json();
      if (id !== pedidoActual) return;          // llegó una búsqueda más nueva
      pintar(datos);
    } catch (error) {
      if (id !== pedidoActual) return;
      paginasNav.classList.add("p-hide");
      pintarEstado("No pudimos cargar el directorio",
        "Revisá tu conexión o probá de nuevo en unos minutos.",
        { accion: "reintentar", texto: "Reintentar" });
    } finally {
      clearTimeout(vence);
    }
  }

  function cambiar(cambios) {
    Object.assign(estado, cambios);
    escribirUrl();
    cargar();
  }

  /* ---------- Eventos ---------- */

  $("pForm").addEventListener("submit", event => {
    event.preventDefault();
    clearTimeout(temporizadorBusqueda);
    cambiar({ q: campoBuscar.value.trim(), pagina: 1 });
  });

  campoBuscar.addEventListener("input", () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(() => {
      const q = campoBuscar.value.trim();
      if (q !== estado.q) cambiar({ q, pagina: 1 });
    }, ESPERA_BUSQUEDA_MS);
  });

  campoOrden.addEventListener("change", () => cambiar({ orden: campoOrden.value, pagina: 1 }));

  const irAPagina = numero => {
    cambiar({ pagina: numero });
    $("pForm").scrollIntoView({ block: "start" });
  };
  $("pAnterior").addEventListener("click", () => irAPagina(Math.max(1, estado.pagina - 1)));
  $("pSiguiente").addEventListener("click", () => irAPagina(estado.pagina + 1));

  grilla.addEventListener("click", event => {
    const accion = event.target.closest("[data-accion]")?.dataset.accion;
    if (accion === "reintentar") cargar();
    if (accion === "limpiar") {
      campoBuscar.value = "";
      cambiar({ q: "", pagina: 1 });
    }
  });

  window.addEventListener("popstate", () => {
    leerUrl();
    sincronizarControles();
    cargar();
  });

  leerUrl();
  sincronizarControles();
  cargar();
})();
