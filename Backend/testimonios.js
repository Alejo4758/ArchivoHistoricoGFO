// Testimonios del Archivo Histórico: los registros que son audio o video.
//
// No hace falta agrupar nada (cada testimonio es un registro): esto filtra del índice en memoria de
// busqueda.js los registros cuyo medio es "audio" o "video", y permite buscar, ordenar y paginar.
// Son funciones puras: no tocan la base de datos ni Express y se pueden probar solas.

const { normalizar, aResultado } = require('./busqueda');

const MEDIOS = ['audio', 'video'];

const limpiar = (valor) => normalizar(valor).replace(/[^a-z0-9]+/g, ' ').trim();

const entero = (valor, porDefecto, minimo, maximo) => {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
};

// Registros más antiguos primero según el año del testimonio; los que no tienen año, al final
const porFecha = (a, b) =>
    (a.fecha_inicio ?? Infinity) - (b.fecha_inicio ?? Infinity) ||
    Number(b.id) - Number(a.id);

const ORDENES = {
    recientes: (a, b) => Number(b.id) - Number(a.id),               // los últimos cargados primero
    antiguos: porFecha,
    titulo: (a, b) => limpiar(a.titulo).localeCompare(limpiar(b.titulo), 'es') || Number(b.id) - Number(a.id)
};

// Lo que se busca: título, código, descripción, lugar, palabras clave y personas identificadas
const textoBuscable = (registro) =>
    limpiar([registro._n.titulo, registro._n.codigo, registro._n.descripcion, registro._n.lugar,
        registro._n.palabras, ...registro._n.personas].join(' '));

// Nombres de las personas identificadas, sin repetir ("Juan Pérez" cargado dos veces cuenta una)
function nombresDePersonas(registro) {
    const vistos = new Set();
    const nombres = [];
    for (const p of registro.personas) {
        const nombre = (p.nombre || p.apodo || '').trim();
        const clave = limpiar(nombre);
        if (clave && !vistos.has(clave)) { vistos.add(clave); nombres.push(nombre); }
    }
    return nombres;
}

function publico(registro) {
    const personas = nombresDePersonas(registro);
    return aResultado(registro, 'fotografias', {
        lugar: registro.lugar || null,
        personas: personas.slice(0, 3),
        personas_total: personas.length
    });
}

// /api/testimonios?q=&medio=todos|audio|video&orden=recientes|antiguos|titulo&pagina=1&limite=24
function listarTestimonios(indice, { q = '', medio = 'todos', orden = 'recientes', pagina = 1, limite = 24 } = {}) {
    const testimonios = indice.filter((r) => MEDIOS.includes(r.medio));
    const palabras = limpiar(q).split(' ').filter(Boolean);
    const filtroMedio = MEDIOS.includes(medio) ? medio : 'todos';
    const clave = Object.hasOwn(ORDENES, orden) ? orden : 'recientes';

    const coinciden = palabras.length
        ? testimonios.filter((r) => { const texto = textoBuscable(r); return palabras.every((p) => texto.includes(p)); })
        : testimonios;

    // Cantidades con lo que se está buscando, para los botones Todos / Audios / Videos
    const cantidades = {
        todos: coinciden.length,
        audio: coinciden.filter((r) => r.medio === 'audio').length,
        video: coinciden.filter((r) => r.medio === 'video').length
    };

    const visibles = (filtroMedio === 'todos' ? coinciden : coinciden.filter((r) => r.medio === filtroMedio))
        .slice()
        .sort(ORDENES[clave]);

    const tamanio = entero(limite, 24, 1, 100);
    const paginas = Math.max(1, Math.ceil(visibles.length / tamanio));
    const actual = entero(pagina, 1, 1, paginas);

    return {
        total: visibles.length,
        pagina: actual,
        paginas,
        limite: tamanio,
        medio: filtroMedio,
        orden: clave,
        q: String(q ?? '').trim(),
        cantidades,
        totales: {
            testimonios: testimonios.length,
            audios: testimonios.filter((r) => r.medio === 'audio').length,
            videos: testimonios.filter((r) => r.medio === 'video').length
        },
        registros: visibles.slice((actual - 1) * tamanio, actual * tamanio).map(publico)
    };
}

module.exports = { listarTestimonios, publico, limpiar, textoBuscable, ORDENES };
