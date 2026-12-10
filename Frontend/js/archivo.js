import { config } from "./config.js";
import { utils } from "./utils.js";

/* Acceso a los datos del archivo: todo se pide al servidor (Express + PostgreSQL). */
export const archive = (() => {
    "use strict";

    const TIMEOUT_MS = 15000;

    async function pedir(ruta, parametros) {
        const url = new URL(`${config.backendUrl}${ruta}`);
        Object.entries(parametros).forEach(([clave, valor]) => {
            if (valor !== null && valor !== undefined && valor !== "") url.searchParams.set(clave, valor);
        });

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
            const response = await fetch(url, { signal: controller.signal });
            if (!response.ok) throw new Error(`El servidor respondió ${response.status}`);
            const data = await response.json();
            if (!Array.isArray(data)) throw new Error("Respuesta inesperada del servidor");
            // el servidor devuelve la ruta tal como está en la base; acá se arma la URL de la imagen
            return data.map(registro => ({ ...registro, imagen: utils.imageUrl(registro.imagen) }));
        } finally {
            clearTimeout(timeout);
        }
    }

    const buscar = async ({ consulta, categoria = "all", fecha = null }) => {
        // Acontecimientos y Documentos todavía no tienen datos cargados
        if (config.pendingCategories.includes(categoria)) return [];
        return pedir("/api/buscar", {
            q: String(consulta ?? "").trim(),
            categoria,
            desde: fecha ? fecha.desde : null,
            hasta: fecha ? fecha.hasta : null
        });
    };

    const destacados = () => pedir("/api/destacados", { limite: config.featuredCount });

    return Object.freeze({ buscar, destacados });
})();
