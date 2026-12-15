// Directorio de personas del Archivo Histórico.
//
// En la base, cada vez que se carga un registro se crea una fila nueva en `persona`, aunque
// ya exista alguien con ese nombre. Para mostrar a cada persona una sola vez, acá se las agrupa
// por nombre y apellido normalizados (sin mayúsculas, tildes ni puntos): "Juan Pérez" y
// "juan perez" son la misma persona. Todo se calcula sobre el índice en memoria de busqueda.js,
// así que son funciones puras: no tocan la base de datos ni Express y se pueden probar solas.

const { normalizar, aResultado } = require('./busqueda');

// "  J. PÉREZ " -> "j perez"
const limpiar = (valor) => normalizar(valor)
    .replace(/[.,;:]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// Identificador estable para la dirección de la página: "juan-perez", "ana-maria-lopez".
// Se arma con el nombre completo, así "Ana María" + "López" y "Ana" + "María López" (cargados
// de distinta forma en los campos) resultan la misma persona. Sin nombre ni apellido (solo
// apodo) queda "~el-gringo".
function claveDePersona(nombre, apellido, apodo = '') {
    // Un nombre hecho solo de signos ("-", "?", "...") no identifica a nadie
    const conLetras = (texto) => (/[a-z0-9]/.test(texto) ? texto : '');
    const completo = conLetras(limpiar(`${nombre ?? ''} ${apellido ?? ''}`));
    if (completo) return completo.replace(/ /g, '-');
    const o = conLetras(limpiar(apodo));
    return o ? `~${o.replace(/ /g, '-')}` : '';
}

// De las distintas formas de escribir lo mismo, elige la más frecuente; si empatan, la mejor
// presentada: con tildes ("Muñoz" antes que "Munoz") y con mayúsculas bien puestas
// ("Pérez" antes que "PEREZ" o "perez").
const puntajeDeTexto = (texto) => (texto === texto.toUpperCase() ? 0 : 2) + (texto === texto.toLowerCase() ? 0 : 1);
const cantidadDeTildes = (texto) => texto.normalize('NFD').replace(/[^\u0300-\u036f]/g, '').length;

function mejorVariante(conteos) {
    return [...conteos.entries()]
        .sort((a, b) =>
            b[1] - a[1] ||
            cantidadDeTildes(b[0]) - cantidadDeTildes(a[0]) ||
            puntajeDeTexto(b[0]) - puntajeDeTexto(a[0]) ||
            b[0].length - a[0].length)
        .map(([texto]) => texto)[0] || '';
}

const sumar = (mapa, texto) => { if (texto) mapa.set(texto, (mapa.get(texto) || 0) + 1); };

function finalizar(grupo) {
    // Nombre y apellido salen de la misma carga (si se tomaran por separado podrían mezclarse
    // formas incompatibles: "Ana" de una y "López" de otra cuando una dividió "Ana María López" distinto)
    const [nombre, apellido] = (mejorVariante(grupo.formas) || '\u0000').split('\u0000');

    // Apodos distintos (sin repetir "el gringo" / "El Gringo"), los más usados primero
    const apodos = [];
    const vistos = new Set();
    [...grupo.apodos.entries()].sort((a, b) => b[1] - a[1]).forEach(([texto]) => {
        const k = limpiar(texto);
        if (!vistos.has(k)) { vistos.add(k); apodos.push(texto); }
    });

    const registros = [...grupo.registros.values()];
    const anios = registros.map(({ registro }) => registro).filter((r) => r.fecha_inicio !== null);
    const conImagen = registros
        .filter(({ registro }) => registro.imagen)
        .sort((a, b) => (b.confirmada - a.confirmada) || (Number(b.registro.id) - Number(a.registro.id)));
    const nombreCompleto = [nombre, apellido].filter(Boolean).join(' ') || apodos[0] || '';
    const base = limpiar(apellido || nombre || apodos[0] || '');
    const letra = /^[a-z]/.test(base) ? base[0].toUpperCase() : '#';

    return {
        clave: grupo.clave,
        nombre,
        apellido,
        nombre_completo: nombreCompleto,
        apodos,
        registros: registros.length,
        confirmados: registros.filter((r) => r.confirmada).length,
        desde: anios.length ? Math.min(...anios.map((r) => r.fecha_inicio)) : null,
        hasta: anios.length ? Math.max(...anios.map((r) => r.fecha_fin)) : null,
        portada: conImagen.length ? conImagen[0].registro.imagen : null,
        medio: conImagen.length ? conImagen[0].registro.medio : null,
        _letra: letra,
        _orden: `${base} ${limpiar(nombre)}`,
        _texto: limpiar([nombre, apellido, ...apodos].join(' ')),
        _registros: registros
    };
}

// Recorre el índice y arma un grupo por persona. Dentro de un mismo registro, cada persona
// cuenta una vez (aunque se la haya cargado dos veces); basta que una de las cargas sea
// "confirmada" para considerar confirmada su identificación en ese registro.
function agruparPersonas(indice) {
    const grupos = new Map();

    for (const registro of indice) {
        for (const p of registro.personas) {
            const clave = claveDePersona(p.nombre_pila, p.apellido, p.apodo);
            if (!clave) continue;

            let grupo = grupos.get(clave);
            if (!grupo) {
                grupo = { clave, formas: new Map(), apodos: new Map(), registros: new Map() };
                grupos.set(clave, grupo);
            }
            if (p.nombre_pila || p.apellido) {
                const forma = `${p.nombre_pila}\u0000${p.apellido}`;
                grupo.formas.set(forma, (grupo.formas.get(forma) || 0) + 1);
            }
            sumar(grupo.apodos, p.apodo);

            const previo = grupo.registros.get(registro.id);
            if (previo) previo.confirmada = previo.confirmada || p.confirmada;
            else grupo.registros.set(registro.id, { registro, confirmada: !!p.confirmada });
        }
    }

    return [...grupos.values()].map(finalizar);
}

// El índice se reemplaza entero cuando cambia algún registro, así que el agrupado se guarda
// atado a él y se descarta solo.
const memoria = new WeakMap();
function gruposDe(indice) {
    let grupos = memoria.get(indice);
    if (!grupos) {
        grupos = agruparPersonas(indice);
        memoria.set(indice, grupos);
    }
    return grupos;
}

const publica = (p) => ({
    clave: p.clave,
    nombre: p.nombre,
    apellido: p.apellido,
    nombre_completo: p.nombre_completo,
    apodos: p.apodos,
    registros: p.registros,
    confirmados: p.confirmados,
    desde: p.desde,
    hasta: p.hasta,
    portada: p.portada,
    medio: p.medio
});

const entero = (valor, porDefecto, minimo, maximo) => {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, minimo), maximo) : porDefecto;
};

const ORDENES = {
    apellido: (a, b) => a._orden.localeCompare(b._orden, 'es'),
    registros: (a, b) => b.registros - a.registros || a._orden.localeCompare(b._orden, 'es')
};

// /api/personas?q=perez&letra=P&orden=apellido|registros&pagina=1&limite=24
function listarPersonas(indice, { q = '', letra = '', orden = 'apellido', pagina = 1, limite = 24 } = {}) {
    const todas = gruposDe(indice);
    const palabras = limpiar(q).split(' ').filter(Boolean);
    const filtroLetra = String(letra ?? '').trim().toUpperCase().slice(0, 1);
    const clave = Object.hasOwn(ORDENES, orden) ? orden : 'apellido';

    const coinciden = palabras.length
        ? todas.filter((p) => palabras.every((palabra) => p._texto.includes(palabra)))
        : todas;

    // Letras disponibles con lo que se está buscando (para habilitar o apagar la botonera A–Z)
    const porLetra = new Map();
    coinciden.forEach((p) => porLetra.set(p._letra, (porLetra.get(p._letra) || 0) + 1));
    const letras = [...porLetra.entries()]
        .sort((a, b) => (a[0] === '#') - (b[0] === '#') || a[0].localeCompare(b[0]))
        .map(([l, cantidad]) => ({ letra: l, cantidad }));

    const visibles = (filtroLetra ? coinciden.filter((p) => p._letra === filtroLetra) : coinciden)
        .slice()
        .sort(ORDENES[clave]);

    const tamanio = entero(limite, 24, 1, 100);
    const paginas = Math.max(1, Math.ceil(visibles.length / tamanio));
    const actual = entero(pagina, 1, 1, paginas);

    const registrosConPersonas = new Set();
    todas.forEach((p) => p._registros.forEach(({ registro }) => registrosConPersonas.add(registro.id)));

    return {
        total: visibles.length,
        pagina: actual,
        paginas,
        limite: tamanio,
        orden: clave,
        q: String(q ?? '').trim(),
        letra: filtroLetra,
        totales: { personas: todas.length, registros: registrosConPersonas.size },
        letras,
        personas: visibles.slice((actual - 1) * tamanio, actual * tamanio).map(publica)
    };
}

// Registros más antiguos primero; los que no tienen año reconocible, al final
const cronologico = (a, b) =>
    (a.registro.fecha_inicio ?? Infinity) - (b.registro.fecha_inicio ?? Infinity) ||
    Number(b.registro.id) - Number(a.registro.id);

// /api/personas/:clave -> datos de la persona y los registros donde aparece, en `apariciones` (o null)
function fichaPersona(indice, clave) {
    const persona = gruposDe(indice).find((p) => p.clave === String(clave ?? ''));
    if (!persona) return null;

    return {
        ...publica(persona),
        apariciones: persona._registros
            .slice()
            .sort(cronologico)
            .map(({ registro, confirmada }) => aResultado(registro, 'fotografias', { confirmada }))
    };
}

module.exports = { listarPersonas, fichaPersona, agruparPersonas, claveDePersona, limpiar, mejorVariante };
