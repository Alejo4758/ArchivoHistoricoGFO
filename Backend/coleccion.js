// Fotografías y documentos escaneados del Archivo Histórico.
//
// Cada registro del archivo es una fotografía o un documento escaneado (columna tipo_registro). Los audios y
// videos son los testimonios y no aparecen acá. Esto filtra el índice en memoria de busqueda.js por tipo y
// permite buscar, elegir una década, ordenar y paginar. Son funciones puras: no tocan la base ni Express.

const { decadasDeRegistro, decadaDe } = require('./cronologia');
const { publico, limpiar, textoBuscable, ORDENES } = require('./testimonios');

const TIPOS = ['fotografia', 'documento'];

const entero = (valor, porDefecto, minimo, maximo) => {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
};

// "1970" | "1975" | "sin-fecha" | "todas" (cualquier otra cosa) -> selección normalizada
function normalizarDecada(valor) {
    const texto = String(valor ?? '').trim().toLowerCase();
    if (texto === 'sin-fecha') return 'sin-fecha';
    if (/^\d{4}$/.test(texto)) return String(decadaDe(Number(texto)));
    return 'todas';
}

// /api/fotografias | /api/documentos ?q=&decada=1970|sin-fecha&orden=recientes|antiguos|titulo&pagina=1&limite=24
function listarColeccion(indice, {
    tipo = 'fotografia', q = '', decada = '', orden = 'recientes', pagina = 1, limite = 24,
    anioActual = new Date().getFullYear()
} = {}) {
    const tipoElegido = TIPOS.includes(tipo) ? tipo : 'fotografia';
    const base = indice.filter((r) => r.tipo_registro === tipoElegido && r.medio === null);

    const palabras = limpiar(q).split(' ').filter(Boolean);
    const coinciden = palabras.length
        ? base.filter((r) => { const texto = textoBuscable(r); return palabras.every((p) => texto.includes(p)); })
        : base;

    // Décadas que tocan los registros que coinciden con la búsqueda (uno que abarca dos aparece en ambas)
    const porDecada = new Map();
    let sinFecha = 0;
    const decadasDe = new Map();
    for (const registro of coinciden) {
        const decadas = decadasDeRegistro(registro, anioActual);
        decadasDe.set(registro, decadas);
        if (!decadas.length) sinFecha++;
        for (const d of decadas) porDecada.set(d, (porDecada.get(d) || 0) + 1);
    }

    const seleccion = normalizarDecada(decada);
    const ordenElegido = Object.hasOwn(ORDENES, orden) ? orden : 'recientes';
    const visibles = coinciden
        .filter((r) => {
            if (seleccion === 'todas') return true;
            const decadas = decadasDe.get(r);
            return seleccion === 'sin-fecha' ? !decadas.length : decadas.includes(Number(seleccion));
        })
        .sort(ORDENES[ordenElegido]);

    const tamanio = entero(limite, 24, 1, 100);
    const paginas = Math.max(1, Math.ceil(visibles.length / tamanio));
    const actual = entero(pagina, 1, 1, paginas);

    return {
        tipo: tipoElegido,
        total: visibles.length,
        pagina: actual,
        paginas,
        limite: tamanio,
        q: String(q ?? '').trim(),
        decada: seleccion,
        orden: ordenElegido,
        cantidad: coinciden.length,          // con la búsqueda, sin filtrar por década
        sin_fecha: sinFecha,
        decadas: [...porDecada.entries()].sort((a, b) => a[0] - b[0]).map(([d, cantidad]) => ({ decada: d, cantidad })),
        totales: { registros: base.length },
        registros: visibles.slice((actual - 1) * tamanio, actual * tamanio).map(publico)
    };
}

module.exports = { listarColeccion };
