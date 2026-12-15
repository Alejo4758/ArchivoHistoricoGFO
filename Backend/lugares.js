// Directorio de lugares del Archivo Histórico.
//
// El "lugar representado" de cada registro es texto libre: "Plaza San Martín", "plaza san martin" y
// "Plaza San Martín." son el mismo lugar. Para mostrar cada lugar una sola vez se los agrupa por el
// texto normalizado (sin mayúsculas, tildes ni signos), igual que se hace con las personas. Todo se
// calcula sobre el índice en memoria de busqueda.js, con funciones puras: no tocan la base de datos
// ni Express y se pueden probar solas.

const { normalizar, aResultado } = require('./busqueda');
const { mejorVariante } = require('./personas');

// "  Plaza San Martín (frente) " -> "plaza san martin frente"
const limpiar = (valor) => normalizar(valor)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Textos que se cargan cuando no se sabe el lugar: no son un lugar
const SIN_DATO = new Set([
    'no especificado', 'no especificada', 'no especifica', 'sin especificar', 'desconocido', 'desconocida',
    'sin datos', 'sin dato', 'no tiene', 'no consta', 'no figura', 'no se sabe', 'sin lugar',
    'ninguno', 'ninguna', 's d', 'n a', 'n d', 'sd', 'na', 'nd'
]);

// Identificador para la dirección de la página: "plaza-san-martin". Vacío si no hay un lugar.
function claveDeLugar(texto) {
    const base = limpiar(texto);
    if (!base || SIN_DATO.has(base)) return '';
    return base.replace(/ /g, '-');
}

const sumar = (mapa, texto) => { if (texto) mapa.set(texto, (mapa.get(texto) || 0) + 1); };

function finalizar(grupo) {
    const nombre = mejorVariante(grupo.formas);
    const registros = [...grupo.registros.values()];
    const conFecha = registros.filter((r) => r.fecha_inicio !== null);
    const conImagen = registros
        .filter((r) => r.imagen)
        .sort((a, b) => Number(b.id) - Number(a.id));
    const otras = [...grupo.formas.entries()]
        .filter(([texto]) => texto !== nombre)
        .sort((a, b) => b[1] - a[1])
        .map(([texto]) => texto);

    return {
        clave: grupo.clave,
        nombre,
        otras_formas: otras.slice(0, 5),
        registros: registros.length,
        desde: conFecha.length ? Math.min(...conFecha.map((r) => r.fecha_inicio)) : null,
        hasta: conFecha.length ? Math.max(...conFecha.map((r) => r.fecha_fin)) : null,
        portada: conImagen.length ? conImagen[0].imagen : null,
        medio: conImagen.length ? conImagen[0].medio : null,
        _orden: grupo.clave,
        _texto: limpiar([nombre, ...otras].join(' ')),
        _registros: registros
    };
}

// Recorre el índice y arma un grupo por lugar. Los registros sin lugar (o con "desconocido", "No
// especificado"...) no pertenecen a ninguno y se cuentan aparte.
function agruparLugares(indice) {
    const grupos = new Map();
    let sinLugar = 0;

    for (const registro of indice) {
        const clave = claveDeLugar(registro.lugar);
        if (!clave) { sinLugar++; continue; }

        let grupo = grupos.get(clave);
        if (!grupo) {
            grupo = { clave, formas: new Map(), registros: new Map() };
            grupos.set(clave, grupo);
        }
        // la forma que se muestra: sin espacios de más ni punto o coma al final ("Plaza San Martín.")
        sumar(grupo.formas, String(registro.lugar).replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim());
        grupo.registros.set(registro.id, registro);
    }

    return { lugares: [...grupos.values()].map(finalizar), sinLugar };
}

// El índice se reemplaza entero cuando cambia algún registro, así que el agrupado se guarda
// atado a él y se descarta solo.
const memoria = new WeakMap();
function gruposDe(indice) {
    let grupos = memoria.get(indice);
    if (!grupos) {
        grupos = agruparLugares(indice);
        memoria.set(indice, grupos);
    }
    return grupos;
}

const publico = (l) => ({
    clave: l.clave,
    nombre: l.nombre,
    otras_formas: l.otras_formas,
    registros: l.registros,
    desde: l.desde,
    hasta: l.hasta,
    portada: l.portada,
    medio: l.medio
});

const entero = (valor, porDefecto, minimo, maximo) => {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
};

const ORDENES = {
    nombre: (a, b) => a._orden.localeCompare(b._orden, 'es'),
    registros: (a, b) => b.registros - a.registros || a._orden.localeCompare(b._orden, 'es')
};

// /api/lugares?q=plaza&orden=nombre|registros&pagina=1&limite=24
function listarLugares(indice, { q = '', orden = 'nombre', pagina = 1, limite = 24 } = {}) {
    const { lugares, sinLugar } = gruposDe(indice);
    const palabras = limpiar(q).split(' ').filter(Boolean);
    const clave = Object.hasOwn(ORDENES, orden) ? orden : 'nombre';

    const visibles = (palabras.length
        ? lugares.filter((l) => palabras.every((palabra) => l._texto.includes(palabra)))
        : lugares.slice()
    ).sort(ORDENES[clave]);

    const tamanio = entero(limite, 24, 1, 100);
    const paginas = Math.max(1, Math.ceil(visibles.length / tamanio));
    const actual = entero(pagina, 1, 1, paginas);

    return {
        total: visibles.length,
        pagina: actual,
        paginas,
        limite: tamanio,
        orden: clave,
        q: String(q ?? '').trim(),
        totales: { lugares: lugares.length, registros: indice.length - sinLugar, sin_lugar: sinLugar },
        lugares: visibles.slice((actual - 1) * tamanio, actual * tamanio).map(publico)
    };
}

// Registros más antiguos primero; los que no tienen año reconocible, al final
const cronologico = (a, b) =>
    (a.fecha_inicio ?? Infinity) - (b.fecha_inicio ?? Infinity) ||
    Number(b.id) - Number(a.id);

// /api/lugares/:clave -> datos del lugar y sus registros, en `lista_registros` (o null si no existe)
function fichaLugar(indice, clave) {
    const lugar = gruposDe(indice).lugares.find((l) => l.clave === String(clave ?? ''));
    if (!lugar) return null;

    return {
        ...publico(lugar),
        lista_registros: lugar._registros
            .slice()
            .sort(cronologico)
            .map((registro) => aResultado(registro, 'fotografias'))
    };
}

module.exports = { listarLugares, fichaLugar, agruparLugares, claveDeLugar, limpiar };
