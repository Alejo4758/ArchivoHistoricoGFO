// Cronología del Archivo Histórico: los registros agrupados por década.
//
// La fecha de cada registro es un texto libre ("19/5/1974", "1970 (aproximado)", "1941-1945",
// "década del 60"…). busqueda.js ya la interpreta y guarda el año inicial y final de cada
// registro; acá solo se reparten esos años en décadas. Un registro que abarca varias décadas
// ("1938-1942") aparece en cada una de ellas. Los que no tienen una fecha reconocible van
// aparte, en "sin fecha". Son funciones puras sobre el índice en memoria: no usan Express ni
// la base, y se pueden probar solas.

const { aResultado } = require('./busqueda');

const decadaDe = (anio) => Math.floor(anio / 10) * 10;

// Décadas que toca un registro. Un año posterior al actual es un error de carga: queda "sin fecha".
function decadasDeRegistro(registro, anioActual) {
    const { fecha_inicio: inicio, fecha_fin: fin } = registro;
    if (inicio === null || inicio > anioActual) return [];
    const decadas = [];
    for (let d = decadaDe(inicio); d <= decadaDe(Math.min(fin, anioActual)); d += 10) decadas.push(d);
    return decadas;
}

// Más antiguo primero; a igual fecha, el orden en que se cargaron
const cronologico = (a, b) => a.fecha_inicio - b.fecha_inicio || a.fecha_fin - b.fecha_fin || Number(a.id) - Number(b.id);
const masRecienteCargado = (a, b) => Number(b.id) - Number(a.id);

function agrupar(indice, anioActual) {
    const porDecada = new Map();
    const sinFecha = [];
    const conFecha = [];

    for (const registro of indice) {
        const decadas = decadasDeRegistro(registro, anioActual);
        if (!decadas.length) { sinFecha.push(registro); continue; }
        conFecha.push(registro);
        decadas.forEach((d) => {
            if (!porDecada.has(d)) porDecada.set(d, []);
            porDecada.get(d).push(registro);
        });
    }

    porDecada.forEach((lista) => lista.sort(cronologico));
    conFecha.sort(cronologico);
    sinFecha.sort(masRecienteCargado);
    return { porDecada, conFecha, sinFecha, anioActual };
}

// El índice se reemplaza entero cuando cambia un registro: el agrupado se guarda atado a él.
const memoria = new WeakMap();
function gruposDe(indice, anioActual) {
    let grupos = memoria.get(indice);
    if (!grupos || grupos.anioActual !== anioActual) {
        grupos = agrupar(indice, anioActual);
        memoria.set(indice, grupos);
    }
    return grupos;
}

const entero = (valor, porDefecto, minimo, maximo) => {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
};

// "1970" | "1975" | "sin-fecha" | "todas" (cualquier otra cosa) -> selección normalizada
function normalizarSeleccion(decada) {
    const texto = String(decada ?? '').trim().toLowerCase();
    if (texto === 'sin-fecha') return 'sin-fecha';
    if (/^\d{4}$/.test(texto)) return String(decadaDe(Number(texto)));
    return 'todas';
}

// /api/cronologia?decada=1970|sin-fecha|todas&pagina=1&limite=24
function cronologia(indice, { decada = '', pagina = 1, limite = 24, anioActual = new Date().getFullYear() } = {}) {
    const { porDecada, conFecha, sinFecha } = gruposDe(indice, anioActual);
    const seleccion = normalizarSeleccion(decada);

    let lista;
    if (seleccion === 'todas') lista = [...conFecha, ...sinFecha];
    else if (seleccion === 'sin-fecha') lista = sinFecha;
    else lista = porDecada.get(Number(seleccion)) || [];

    const tamanio = entero(limite, 24, 1, 100);
    const paginas = Math.max(1, Math.ceil(lista.length / tamanio));
    const actual = entero(pagina, 1, 1, paginas);

    return {
        total: indice.length,
        sin_fecha: sinFecha.length,
        decadas: [...porDecada.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([d, registros]) => ({ decada: d, cantidad: registros.length })),
        seleccion,
        total_seleccion: lista.length,
        pagina: actual,
        paginas,
        limite: tamanio,
        registros: lista.slice((actual - 1) * tamanio, actual * tamanio).map((r) => aResultado(r, 'fotografias'))
    };
}

module.exports = { cronologia, decadasDeRegistro, decadaDe };
