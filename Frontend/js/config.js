export const config = (() => {
  "use strict";

  const config = Object.freeze({
    // Servidor (Express). Para probar contra otro servidor: <script>window.AH_BACKEND = "http://localhost:6002"</script>
    backendUrl: (window.AH_BACKEND || "https://archivohistoricofo-back.fi.uncoma.edu.ar").replace(/\/+$/, ""),
    fallbackImage: "estacion-fernandez-oro.jpg",
    detailPage: "detalle.html",
    gestorPage: "subir-archivo.html",
    // Categorías que todavía no tienen datos: se muestran, pero avisan "en construcción"
    pendingCategories: Object.freeze(["acontecimientos", "documentos"]),
    featuredCount: 3,
    dates: Object.freeze({ min: 1930, max: new Date().getFullYear() }),
    pagination: Object.freeze({ preview: 4 }),
    minQueryLength: 2,
    placeholders: Object.freeze({
      all: "Buscar en todo el archivo...",
      fotografias: "Buscar fotografías...",
      acontecimientos: "Buscar acontecimientos históricos...",
      personas: "Buscar personas...",
      lugares: "Buscar lugares...",
      documentos: "Buscar documentos..."
    }),
    categoryLabels: Object.freeze({
      fotografias: "Fotografía",
      acontecimientos: "Acontecimiento",
      personas: "Persona",
      lugares: "Lugar",
      documentos: "Documento"
    }),
    categoryIcons: Object.freeze({
      fotografias: "image",
      acontecimientos: "calendar-days",
      personas: "users",
      lugares: "map-pin",
      documentos: "file-text"
    }),
    categories: Object.freeze({
      all: "Todo el archivo", fotografias: "Fotografías",
      acontecimientos: "Acontecimientos", personas: "Personas",
      lugares: "Lugares", documentos: "Documentos"
    }),
  });


  return config;
})();
