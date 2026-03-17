// Configuración
const PERSONAL_CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vQ8ihPAX5tJ7UJ-jbKCp-bCvmnVBWrRrbeq_aaWVCI28nZt_xaouhaRrx85MSl_VBMH1cGtMVF9CNeY/pub?output=csv";
const ARQUEOS_API_URL = "https://script.google.com/macros/s/AKfycbxZIkoa2zRKdOpnh3wHlkOXD2PfatgDY5F0kyxO-vDZuTwAKuFRNzgDg_YxAEZjXdMkDA/exec";


// Estado de la aplicación
let appData = [];
let filteredData = [];
let currentDataHash = "";
// Variable crucial para evitar los parpadeos por "Caché viejo" intermitente de Google
let lastKnownArqueosCount = 0;
let filters = {
    year: new Set(),
    month: new Set(),
    day: new Set(),
    hour: new Set()
};

// Elementos del DOM
const loadingSpinner = document.getElementById('loading');
const emptyState = document.getElementById('empty-state');
const cardsGrid = document.getElementById('cards-grid');
const gridSizeSelect = document.getElementById('grid-size');
const currentYearSpan = document.getElementById('current-year');

// Modal Elements
const modal = document.getElementById('detail-modal');
const closeModalBtn = document.getElementById('close-modal');

// Inicializar la aplicación
document.addEventListener('DOMContentLoaded', () => {
    // Configurar año en el footer
    currentYearSpan.textContent = new Date().getFullYear();
    
    // Cargar datos inicialmente
    loadData(false);
    
    // Polling cada 6 segundos para simular WebSockets (Google Sheets bloquea si es más rápido)
    setInterval(() => {
        loadData(true);
    }, 6000);
    
    // Configurar Event Listeners
    setupEventListeners();
});

// Función para obtener un valor de columna tolerando pequeñas variaciones en el nombre
function getVal(row, possibleNames) {
    for (const name of possibleNames) {
        // Búsqueda exacta
        if (row[name] !== undefined) return row[name];
        
        // Búsqueda insensible a mayúsculas/minúsculas y espacios al final/inicio
        const keys = Object.keys(row);
        const match = keys.find(k => k.trim().toLowerCase() === name.toLowerCase());
        if (match) return row[match];
    }
    return "";
}

// Función para limpiar montos monetarios y convertir a número
function parseMoney(val) {
    if (!val) return 0;
    // Remueve símbolos de moneda, comas, espacios y letras
    const cleanStr = String(val).replace(/[$€£a-zA-Z\s,]/g, '').trim();
    const num = parseFloat(cleanStr);
    return isNaN(num) ? 0 : num;
}

// Formatear como moneda
function formatMoney(amount) {
    return new Intl.NumberFormat('es-CO', {
        style: 'currency',
        currency: 'COP',
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
    }).format(amount);
}

// Promisify PapaParse usando fetch para mejor control de caché y evitar esperas largas
async function parseCSV(url) {
    try {
        // En lugar de que PapaParse descargue, hacemos un fetch con cache: reload
        // para asegurar la versión más reciente pero evitando esperas de 20s si no hay cambios.
        const response = await fetch(url, { cache: 'no-store' });
        if (!response.ok) throw new Error("Error HTTP " + response.status);
        const text = await response.text();
        
        return new Promise((resolve, reject) => {
            Papa.parse(text, {
                header: true,
                skipEmptyLines: true,
                complete: function(results) {
                    resolve(results.data);
                },
                error: function(error) {
                    reject(error);
                }
            });
        });
    } catch (err) {
        throw err;
    }
}

// Cargar y procesar los datos de los CSVs
async function loadData(isBackground = false) {
    if (!isBackground) {
        loadingSpinner.style.display = 'block';
        cardsGrid.style.display = 'none';
        emptyState.style.display = 'none';
    }

    try {
        console.log(`[POLLING] Solicitando datos... (isBackground: ${isBackground})`);
        
        // El caché buster sigue siendo útil para el CSV del personal
        const bust = "&_cb=" + new Date().getTime();
        
        // Obtenemos los datos en paralelo: Personal (CSV nativo viejo) y Arqueos (API JSON Nueva y Rápida)
        const [personalData, arqueosData] = await Promise.all([
            parseCSV(PERSONAL_CSV_URL + bust),
            fetch(ARQUEOS_API_URL).then(res => res.json())
        ]);
        
        console.log(`[POLLING] Filas Arqueos recibidas: ${arqueosData.length} | Filas Personal recibidas: ${personalData.length}`);
        
        // Protección contra bloqueos de Google: Si Google responde vacío por consultar muy rápido, abortamos para no borrar la pantalla
        if (arqueosData.length === 0 || personalData.length === 0) {
            console.warn("[ERROR] Fallo temporal de Google Sheets (Throttling o Base Vacia). Ignorando ciclo...");
            return;
        }

        // EL SECRETO CONTRA EL FANTASMA (Caché viejo de Google):
        // La CDN de Google a veces nos manda una respuesta más vieja de lo que ya sabíamos
        if (isBackground) {
            if (arqueosData.length < lastKnownArqueosCount) {
                console.warn(`[CACHE VIEJO] Google mandó ${arqueosData.length} líneas, pero ya sabíamos de ${lastKnownArqueosCount}! Rebotando los datos fantasmas...`);
                return; // Ignoramos este ciclo, está recibiendo una actualización retrasada de un servidor lento de Google.
            }
        }
        
        // Actualizamos nuestra memoria de cuál es el último record en tamaño
        lastKnownArqueosCount = Math.max(lastKnownArqueosCount, arqueosData.length);
        
        if (!isBackground) {
            console.log("Datos de personal cargados:", personalData);
            console.log("Datos de arqueos cargados:", arqueosData);
        }
        
        processData(personalData, arqueosData, isBackground);
        
    } catch (err) {
        // Si hay un error de fondo silencioso, mejor no interrumpir al usuario cada 2 segundos
        if (!isBackground) {
            loadingSpinner.style.display = 'none';
            Swal.fire({
                icon: 'error',
                title: 'Error de conexión',
                text: 'No se pudieron cargar las bases de datos de Google Sheets.',
                background: '#1e293b',
                color: '#fff'
            });
            console.error("Error cargando CSVs:", err);
        }
    }
}

function extractDateInfo(dateStr) {
    if (!dateStr) return null;
    let date;
    const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    
    // Función de apoyo para un formateo consistente de horas
    function formatTime(h, m, s) {
        return h.toString().padStart(2, '0') + ":" + m.toString().padStart(2, '0') + ":" + s.toString().padStart(2, '0');
    }

    try {
        // ¿Es un string ISO nativo de Apps Script? (ej. 2026-03-17T03:54:48.000Z)
        if (dateStr.includes('T') && dateStr.includes('Z')) {
            date = new Date(dateStr);
            if (!isNaN(date.getTime())) {
                return {
                    year: date.getFullYear().toString(),
                    monthValue: date.getMonth(),
                    monthName: months[date.getMonth()],
                    day: date.getDate().toString().padStart(2, '0'),
                    hour: date.getHours().toString().padStart(2, '0'),
                    fullTime: formatTime(date.getHours(), date.getMinutes(), date.getSeconds()),
                    dateShort: `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth()+1).toString().padStart(2, '0')}/${date.getFullYear()}`
                };
            }
        }

        // Formato Manual DD/MM/YYYY o DD.MM.YYYY HH:mm:ss de un CSV texto
        if (dateStr.includes('/') || dateStr.includes('.')) {
            const parts = dateStr.split(/[\s\/\.:-]/);
            if (parts.length >= 3) {
                const day = parseInt(parts[0], 10);
                const month = parseInt(parts[1], 10) - 1; // 0-indexed
                let year = parseInt(parts[2], 10);
                if (year < 100) year += 2000;
                
                if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
                    // Extraer hora manual
                    const timeRegex = /(\d{1,2}):(\d{2}):(\d{2})/;
                    const match = dateStr.match(timeRegex);
                    let hStr = "?", timeStr = "HH:mm:ss";
                    if (match) {
                        let h = parseInt(match[1], 10);
                        const isPM = dateStr.toLowerCase().includes('p');
                        const isAM = dateStr.toLowerCase().includes('a');
                        if (isPM && h < 12) h += 12;
                        if (isAM && h === 12) h = 0;
                        hStr = h.toString().padStart(2, '0');
                        timeStr = `${hStr}:${match[2]}:${match[3]}`;
                    }
                    
                    return {
                        year: year.toString(),
                        monthValue: month,
                        monthName: months[month],
                        day: day.toString().padStart(2, '0'),
                        hour: hStr,
                        fullTime: timeStr,
                        dateShort: `${day.toString().padStart(2, '0')}/${(month+1).toString().padStart(2, '0')}/${year}`
                    };
                }
            }
        }
        
        // Formato final fallback
        date = new Date(dateStr);
        if (!isNaN(date.getTime())) {
            return {
                year: date.getFullYear().toString(),
                monthValue: date.getMonth(),
                monthName: months[date.getMonth()],
                day: date.getDate().toString().padStart(2, '0'),
                hour: date.getHours().toString().padStart(2, '0'),
                fullTime: formatTime(date.getHours(), date.getMinutes(), date.getSeconds()),
                dateShort: `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth()+1).toString().padStart(2, '0')}/${date.getFullYear()}`
            };
        }
        
    } catch(e) { console.error("Error parseando fecha", e); }
    
    return null;
}

function processData(personalData, arqueosData, isBackground) {
    appData = [];
    const availableYears = new Set();
    const availableMonths = new Set();
    const availableDays = new Set();
    const availableHours = new Set();
    
    // Crear un diccionario (mapa) del personal usando el "ID Operador" como clave
    // para búsquedas rápidas al cruzar datos.
    const personalMap = {};
    personalData.forEach(person => {
        const idOperador = getVal(person, ["ID Operador", "ID Cargador", "Usuario"]);
        if (idOperador) {
            personalMap[idOperador] = {
                nombre: getVal(person, ["Nombre", "Name"]),
                cedula: getVal(person, ["Cédula", "Cedula", "Identificación"]),
            };
        }
    });

    arqueosData.forEach((row, index) => {
        // En la base de arqueos buscamos el ID
        const idCargador = getVal(row, ["Usuario", "ID Cargador", "ID Operador", "ID de Operador", "Cargador"]);
        
        // No procesar filas vacías o sin usuario
        if (!idCargador) return;

        // Buscar en la base personal
        const dataPersona = personalMap[idCargador] || {};
        const nombre = dataPersona.nombre || "Desconocido";
        const cedula = dataPersona.cedula || "N/A";

        const dateInicio = getVal(row, ["Fecha/Hora Inic Trabajo:", "Fecha/Hora Inic Trabajo", "Fecha Inicio", "Timestamp", "Marca temporal", "Timestamp"]);
        const dateCierre = getVal(row, ["Fecha/Hora CierreTrabajo:", "Fecha/Hora CierreTrabajo", "Fecha Cierre"]);
        
        const nroRecargas = getVal(row, ["Nro. Recargas:", "Nro. Recargas"]);
        const valRecargas = getVal(row, ["Valor Recargas:", "Valor Recargas"]);
        
        const nroAnulac = getVal(row, ["Nro. Anulac. Recargas:", "Nro. Anulac. Recargas"]);
        const valAnulac = getVal(row, ["Valor Anulac. Recargas:", "Valor Anulac. Recargas", "Valor Anulac. Recargas"]);
        
        const nroVentas = getVal(row, ["Nro. Venta tarjetas:", "Nro. Venta tarjetas"]);
        const valVentas = getVal(row, ["Valor Ventas tarjetas:", "Valor Ventas tarjetas"]);
        
        const nroReembolsos = getVal(row, ["Nro. Recarga reembolsos:", "Nro. Recarga reembolsos"]);
        const valReembolsos = getVal(row, ["Valor Recarga reembolsos:", "Valor Recarga reembolsos"]);
        
        const nroSubsidio = getVal(row, ["Nro. Subsidio/Convenio:", "Nro. Subsidio/Convenio"]);
        const valSubsidio = getVal(row, ["Valor Subsidio/Convenio:", "Valor Subsidio/Convenio"]);
        
        const ingresosEfectivo = getVal(row, ["Total Ingresos efectivo:", "Total Ingresos efectivo"]);
        const cajaBase = getVal(row, ["Caja base de operación:", "Caja base de operación"]);
        
        const montoSupuesto = parseMoney(getVal(row, ["Monto ingresado supuesto:", "Monto ingresado supuesto", "Monto reportado"]));
        const efectivoReal = parseMoney(getVal(row, ["Efectivo real en caja:", "Efectivo real en caja", "Monto Real"]));
        
        // Cálculo de diferencia exacto 
        const diferencia = montoSupuesto - efectivoReal;
        // Si es 0 es aprobado, si no es rechazado
        const aprobado = (diferencia === 0);

        // Parsear fechas para los filtros basadas en la fecha de CIERRE
        const dateInfo = extractDateInfo(dateCierre) || { 
            year: "Desconocido", monthValue: -1, monthName: "?", day: "?", hour: "?", fullTime: "HH:mm:ss", dateShort: dateCierre || "N/A"
        };
        
        // Helper para mapear rápidamente fechas crudas ISO para el Modal
        function formatRawDate(dStr) {
            if (!dStr) return null;
            if (dStr.includes('T') && dStr.includes('Z')) {
                const d = new Date(dStr);
                if (!isNaN(d)) {
                    const pad = n => n.toString().padStart(2, '0');
                    return `${pad(d.getDate())}/${pad(d.getMonth()+1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
                }
            }
            return dStr;
        }

        if (dateInfo.year !== "Desconocido") {
            availableYears.add(dateInfo.year);
            availableMonths.add(JSON.stringify({ value: dateInfo.monthValue, name: dateInfo.monthName }));
            availableDays.add(dateInfo.day);
            if (dateInfo.hour !== "?") availableHours.add(dateInfo.hour);
        }

        const record = {
            id: index,
            nombre: nombre || "Desconocido",
            cedula: cedula || "N/A",
            idCargador: idCargador || "N/A",
            
            fechas: {
                inicioRes: formatRawDate(dateInicio) || "Sin registro",
                cierreRes: formatRawDate(dateCierre) || "Sin registro",
                ...dateInfo
            },
            
            transacciones: {
                nroRecargas, valRecargas: parseMoney(valRecargas),
                nroAnulac, valAnulac: parseMoney(valAnulac),
                nroVentas, valVentas: parseMoney(valVentas),
                nroReembolsos, valReembolsos: parseMoney(valReembolsos),
                nroSubsidio, valSubsidio: parseMoney(valSubsidio)
            },
            
            cierre: {
                ingresosEfectivo: parseMoney(ingresosEfectivo),
                cajaBase: parseMoney(cajaBase),
                montoSupuesto: montoSupuesto,
                efectivoReal: efectivoReal,
                diferencia: diferencia,
                aprobado: aprobado
            }
        };
        
        appData.push(record);
    });

    // Invertir para mostrar los más recientes primero (asumiendo orden cronológico en Excel)
    appData.reverse();
    
    // Generar botones de filtro basados en los datos
    // En polling background no queremos repintar los botones si no nos hace falta,
    // así que lo encapsulamos.
    if (!isBackground) {
        generateFilterButtons(availableYears, availableMonths, availableDays, availableHours);
    } else {
        // En background, solo generamos botones si hay años, meses o días nuevos
        const oldYears = Array.from(document.querySelectorAll('#filter-year .glass-btn:not([data-value="all"])')).map(b => b.dataset.value);
        if (oldYears.length !== availableYears.size) {
            generateFilterButtons(availableYears, availableMonths, availableDays, availableHours);
        }
    }
    
    // Obtener qué filtros están activos actualmente para preservarlos
    const yearBtns = document.querySelectorAll('#filter-year .glass-btn.active');
    const monthBtns = document.querySelectorAll('#filter-month .glass-btn.active');
    const dayBtns = document.querySelectorAll('#filter-day .glass-btn.active');
    const hourBtns = document.querySelectorAll('#filter-hour .glass-btn.active');
    
    const activeYearBtn = document.querySelector('#filter-year .glass-btn.active:not([data-value="all"])');
    const activeMonthBtn = document.querySelector('#filter-month .glass-btn.active:not([data-value="all"])');
    const activeDayBtn = document.querySelector('#filter-day .glass-btn.active:not([data-value="all"])');
    const activeHourBtn = document.querySelector('#filter-hour .glass-btn.active:not([data-value="all"])');

    filters.year.clear(); filters.month.clear(); filters.day.clear(); filters.hour.clear();
    
    if (activeYearBtn) yearBtns.forEach(b => { if(b.getAttribute('data-value') !== 'all') filters.year.add(b.getAttribute('data-value')) });
    if (activeMonthBtn) monthBtns.forEach(b => { if(b.getAttribute('data-value') !== 'all') filters.month.add(b.getAttribute('data-value')) });
    if (activeDayBtn) dayBtns.forEach(b => { if(b.getAttribute('data-value') !== 'all') filters.day.add(b.getAttribute('data-value')) });
    if (activeHourBtn) hourBtns.forEach(b => { if(b.getAttribute('data-value') !== 'all') filters.hour.add(b.getAttribute('data-value')) });

    // Restaurar los botones visualmente a su estado (si los datos previos tenían botones antes definidos)
    if (isBackground) {
        ['year', 'month', 'day', 'hour'].forEach(group => {
            const container = document.getElementById(`filter-${group}`);
            if (!container) return;
            const allBtn = container.querySelector('.glass-btn[data-value="all"]');
            
            if (filters[group].size === 0) {
                if (allBtn) allBtn.classList.add('active');
            } else {
                if (allBtn) allBtn.classList.remove('active');
                filters[group].forEach(val => {
                    const btn = container.querySelector(`.glass-btn[data-value="${val}"]`);
                    if (btn) btn.classList.add('active');
                });
            }
        });
    }
    
    // Render inicial / Render actualizado
    applyFilters();
}

function generateFilterButtons(years, monthsStr, days, hours) {
    const yearContainer = document.getElementById('filter-year');
    const monthContainer = document.getElementById('filter-month');
    const dayContainer = document.getElementById('filter-day');
    const hourContainer = document.getElementById('filter-hour');
    
    // Limpiar botones existentes excepto 'Todos'
    yearContainer.innerHTML = '<button class="glass-btn active" data-value="all">Todos</button>';
    monthContainer.innerHTML = '<button class="glass-btn active" data-value="all">Todos</button>';
    dayContainer.innerHTML = '<button class="glass-btn active" data-value="all">Todos</button>';
    if (hourContainer) hourContainer.innerHTML = '<button class="glass-btn active" data-value="all">Todos</button>';
    
    // Años
    Array.from(years).sort().reverse().forEach(y => {
        yearContainer.innerHTML += `<button class="glass-btn" data-value="${y}">${y}</button>`;
    });
    
    // Meses
    const months = Array.from(monthsStr).map(m => JSON.parse(m)).sort((a,b) => a.value - b.value);
    months.forEach(m => {
        monthContainer.innerHTML += `<button class="glass-btn" data-value="${m.value}">${m.name}</button>`;
    });
    
    // Días
    Array.from(days).sort().forEach(d => {
        dayContainer.innerHTML += `<button class="glass-btn" data-value="${d}">${d}</button>`;
    });
    
    // Horas
    if (hourContainer && hours) {
        Array.from(hours).sort((a,b) => parseInt(a) - parseInt(b)).forEach(h => {
            hourContainer.innerHTML += `<button class="glass-btn" data-value="${h}">${h}:00</button>`;
        });
    }

    // Añadir event listeners a los nuevos botones
    document.querySelectorAll('.filter-group .glass-btn').forEach(btn => {
        btn.addEventListener('click', handleFilterClick);
    });
}

function handleFilterClick(e) {
    const btn = e.target;
    // Identificar a qué grupo pertenece
    const group = btn.parentElement.id.replace('filter-', '');
    const value = btn.getAttribute('data-value');
    
    // Lógica de Toggles para Selección Múltiple
    if (value === 'all') {
        filters[group].clear();
    } else {
        if (filters[group].has(value)) {
            filters[group].delete(value); // Deseleccionar
        } else {
            filters[group].add(value); // Seleccionar
        }
    }
    
    // Actualizar estado visual de los botones
    const container = document.getElementById(`filter-${group}`);
    const allBtn = container.querySelector('.glass-btn[data-value="all"]');
    
    if (filters[group].size === 0) {
        // Ninguno seleccionado = Todos seleccionado
        container.querySelectorAll('.glass-btn').forEach(b => b.classList.remove('active'));
        if (allBtn) allBtn.classList.add('active');
    } else {
        // Hay seleccionados
        if (allBtn) allBtn.classList.remove('active');
        container.querySelectorAll('.glass-btn:not([data-value="all"])').forEach(b => {
            const v = b.getAttribute('data-value');
            if (filters[group].has(v)) b.classList.add('active');
            else b.classList.remove('active');
        });
    }
    
    applyFilters();
}

function applyFilters() {
    filteredData = appData.filter(record => {
        const matchYear = filters.year.size === 0 || filters.year.has(record.fechas.year);
        const matchMonth = filters.month.size === 0 || filters.month.has(record.fechas.monthValue.toString());
        const matchDay = filters.day.size === 0 || filters.day.has(record.fechas.day);
        const matchHour = filters.hour.size === 0 || filters.hour.has(record.fechas.hour);
        
        return matchYear && matchMonth && matchDay && matchHour;
    });
    
    // Agregamos un log para ver cómo funciona el orden de filtrado interno.
    // La logica de appData es que el indice [0] (mostrado arriba-izq) debe ser el último logueo (el más reciente)
    console.log(`[DOM] Actualizando vista web con ${filteredData.length} tarjetas permitidas por filtros.`);
    renderCards();
}

function renderCards() {
    loadingSpinner.style.display = 'none';
    
    if (filteredData.length === 0) {
        cardsGrid.style.display = 'none';
        emptyState.style.display = 'block';
        return;
    }
    
    cardsGrid.style.display = 'grid';
    emptyState.style.display = 'none';
    
    // Almacena los IDs de las tarjetas que deben estar en el DOM
    const currentRecordIds = new Set(filteredData.map(r => r.id.toString()));
    
    // Eliminar tarjetas que ya no existen en filteredData
    Array.from(cardsGrid.children).forEach(card => {
        const cardId = card.getAttribute('data-id');
        if (!currentRecordIds.has(cardId)) {
            cardsGrid.removeChild(card);
        }
    });

    // Agregar o actualizar tarjetas en orden ESTRICTO de arreglo
    filteredData.forEach((record, index) => {
        const isApproved = record.cierre.aprobado;
        const cardClass = isApproved ? 'card-approved' : 'card-rejected';
        const iconClass = isApproved ? 'fa-circle-check' : 'fa-circle-xmark';
        
        // Extraer formato corto y el tiempo completo
        const fechaShort = record.fechas.dateShort;
        const timeFull = record.fechas.fullTime;
        
        // Buscar si la tarjeta ya existe en el DOM
        let existingCard = cardsGrid.querySelector(`.record-card[data-id="${record.id}"]`);
        
        const cardInnerContent = `
            <div class="card-header">
                <div>
                    <h3 class="card-title">${record.nombre}</h3>
                    <span class="card-subtitle"><i class="fa-regular fa-id-card"></i> ${record.cedula}</span>
                </div>
                <i class="fa-solid ${iconClass} card-icon"></i>
            </div>
            
            <div class="card-body">
                <div class="info-row">
                    <span class="info-label">ID Cargador:</span>
                    <span class="info-value">${record.idCargador}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">Supuesto:</span>
                    <span class="info-value text-blue">${formatMoney(record.cierre.montoSupuesto)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">Efectivo Real:</span>
                    <span class="info-value">${formatMoney(record.cierre.efectivoReal)}</span>
                </div>
                <div class="info-row" style="margin-top: 4px; border-top: 1px dashed rgba(255,255,255,0.1); padding-top: 4px;">
                    <span class="info-label">Diferencia:</span>
                    <span class="info-value font-weight-bold" style="color: ${isApproved ? '#10b981' : '#ef4444'}">
                        ${formatMoney(record.cierre.diferencia)}
                    </span>
                </div>
            </div>
            
            <div class="card-footer">
                <span class="date-badge"><i class="fa-regular fa-calendar"></i> ${fechaShort}</span>
                <span class="time-badge"><i class="fa-regular fa-clock"></i> ${timeFull}</span>
                <span class="click-hint">Ver detalles →</span>
            </div>
        `;
        
        if (existingCard) {
             // Comparamos el HTML interno para no tocar el DOM al menos que cambie de verdad (evita pintar bordes por ej)
             if(existingCard.innerHTML.trim() !== cardInnerContent.trim()){
                 existingCard.innerHTML = cardInnerContent;
                 existingCard.className = `record-card ${cardClass}`;
             }
             
             // Aquí re-ordenamos en base a index: Si en la cuadrícula no está de [index], lo movemos.
             if (cardsGrid.children[index] !== existingCard) {
                 if (cardsGrid.children[index]) {
                     cardsGrid.insertBefore(existingCard, cardsGrid.children[index]);
                 } else {
                     cardsGrid.appendChild(existingCard);
                 }
             }
        } else {
            console.log(`[DOM] Aparece nuevo registro ID: ${record.id}! Se incrusta en posocióngrid de UI: ${index}`);
            // Crear nueva tarjeta
            const newCard = document.createElement('div');
            newCard.className = `record-card ${cardClass}`;
            newCard.setAttribute('data-id', record.id);
            newCard.onclick = () => openModal(record.id);
            newCard.innerHTML = cardInnerContent;
            
            // Insertar en la posición correspondiente matemáticamente
            if (cardsGrid.children[index]) {
                cardsGrid.insertBefore(newCard, cardsGrid.children[index]);
            } else {
                cardsGrid.appendChild(newCard);
            }
        }
    });
}

function openModal(id) {
    const record = appData.find(r => r.id === id);
    if (!record) return;

    // Poblar encabezado
    document.getElementById('modal-name').textContent = record.nombre;
    const badge = document.getElementById('modal-status-badge');
    badge.className = 'status-badge ' + (record.cierre.aprobado ? 'status-approved' : 'status-rejected');
    badge.innerHTML = record.cierre.aprobado ? '<i class="fa-solid fa-check"></i> Aprobado' : '<i class="fa-solid fa-xmark"></i> No Aprobado';
    
    // Poblar Información personal
    document.getElementById('modal-cedula').textContent = record.cedula;
    document.getElementById('modal-id-cargador').textContent = record.idCargador;
    
    // Poblar horarios
    document.getElementById('modal-inicio').textContent = record.fechas.inicioRes || '-';
    document.getElementById('modal-cierre').textContent = record.fechas.cierreRes || '-';
    
    // Poblar transacciones
    document.getElementById('modal-nro-recargas').textContent = record.transacciones.nroRecargas || '0';
    document.getElementById('modal-valor-recargas').textContent = formatMoney(record.transacciones.valRecargas);
    
    document.getElementById('modal-nro-anulac').textContent = record.transacciones.nroAnulac || '0';
    document.getElementById('modal-valor-anulac').textContent = formatMoney(record.transacciones.valAnulac);
    
    document.getElementById('modal-nro-ventas').textContent = record.transacciones.nroVentas || '0';
    document.getElementById('modal-valor-ventas').textContent = formatMoney(record.transacciones.valVentas);
    
    document.getElementById('modal-nro-reembolsos').textContent = record.transacciones.nroReembolsos || '0';
    document.getElementById('modal-valor-reembolsos').textContent = formatMoney(record.transacciones.valReembolsos);
    
    document.getElementById('modal-nro-subsidio').textContent = record.transacciones.nroSubsidio || '0';
    document.getElementById('modal-valor-subsidio').textContent = formatMoney(record.transacciones.valSubsidio);
    
    // Poblar cierre
    document.getElementById('modal-total-ingresos').textContent = formatMoney(record.cierre.ingresosEfectivo);
    document.getElementById('modal-caja-base').textContent = formatMoney(record.cierre.cajaBase);
    document.getElementById('modal-monto-supuesto').textContent = formatMoney(record.cierre.montoSupuesto);
    document.getElementById('modal-efectivo-real').textContent = formatMoney(record.cierre.efectivoReal);
    
    // Diferencia box
    const diffBox = document.getElementById('modal-difference-box');
    const diffVal = document.getElementById('modal-diferencia');
    const diffMsg = document.getElementById('modal-diff-msg');
    
    diffBox.className = 'difference-box ' + (record.cierre.aprobado ? 'diff-approved' : 'diff-rejected');
    diffVal.textContent = formatMoney(record.cierre.diferencia);
    
    if (record.cierre.aprobado) {
        diffMsg.textContent = "¡Cierre de caja exitoso! Sin diferencias reportadas.";
        diffMsg.innerHTML = '<i class="fa-solid fa-thumbs-up"></i> ' + diffMsg.textContent;
    } else {
        const isFaltante = record.cierre.diferencia > 0;
        const typeStr = isFaltante ? "Faltante" : "Sobrante"; // Si supuesto > real = Falta plata en caja, si supuesto < real = sobra plata
        diffMsg.textContent = `Se ha detectado una diferencia en el cierre (${typeStr}). Requiere revisión.`;
        diffMsg.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ' + diffMsg.textContent;
    }
    
    // Mostrar modal
    modal.classList.add('active');
    document.body.style.overflow = 'hidden'; // Evitar scroll de fondo
}

function setupEventListeners() {
    // Cerrar modal
    closeModalBtn.addEventListener('click', () => {
        modal.classList.remove('active');
        document.body.style.overflow = '';
    });
    
    // Cerrar clickeando fuera del modal
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            modal.classList.remove('active');
            document.body.style.overflow = '';
        }
    });
    
    // Botón reiniciar filtros
    document.getElementById('btn-reset-filters').addEventListener('click', () => {
        filters = { year: 'all', month: 'all', day: 'all' };
        document.querySelectorAll('.filter-group .glass-btn').forEach(btn => {
            if (btn.getAttribute('data-value') === 'all') {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
        applyFilters();
    });
    
    // Selector de tamaño de cuadrícula
    gridSizeSelect.addEventListener('change', (e) => {
        const val = e.target.value;
        // Limpiar clases de grid
        cardsGrid.className = 'cards-grid';
        
        if (val === 'auto-fit') {
            cardsGrid.classList.add('grid-auto');
        } else {
            cardsGrid.classList.add(`grid-${val}`);
        }
    });

    // Lógica para colapsar sección de filtros
    const filtersToggle = document.getElementById('filters-toggle');
    if (filtersToggle) {
        filtersToggle.addEventListener('click', toggleFilters);
    }

    // Accesibilidad con teclado para modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal.classList.contains('active')) {
            modal.classList.remove('active');
            document.body.style.overflow = '';
        }
    });
}

function toggleFilters() {
    const filtersContent = document.getElementById('filters-content');
    const filtersIcon = document.getElementById('filters-icon');
    
    if (filtersContent && filtersIcon) {
        filtersContent.classList.toggle('collapsed');
        filtersIcon.classList.toggle('collapsed');
    }
}
