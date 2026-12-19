
// Porcentaje chiquito debajo de un KPI: "n de d" -> "83,5% de <referencia>".
function subPct(n, d, ref) {
  n = Number(n) || 0; d = Number(d) || 0;
  if (!d) return '';
  return (Math.round(n / d * 1000) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '% ' + ref;
}
function tarjetaKpiHtml(k) {
  const sub = k.sub ? `<span class="sub-pct" style="display:block;font-size:0.7em;opacity:0.7;margin-top:2px">${k.sub}</span>` : '';
  const estiloValor = k.moneda ? ' style="font-size:clamp(0.6rem,1.3vw,0.74rem);white-space:nowrap;overflow-wrap:normal"' : '';
  return `<div class="tarjeta-kpi"><span class="valor"${estiloValor}>${k.valor}</span><span class="etiqueta">${k.etiqueta}</span>${sub}</div>`;
}
// Escapa texto que viene de la base (nombres de estudios, mensajes del
// historial, errores) antes de meterlo en innerHTML, para que un valor raro
// en un Excel no se interprete como HTML/JS en el navegador.
function esc(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const supabaseClient = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);

// Supabase tiene un límite máximo de filas por consulta configurado a nivel
// de proyecto (normalmente 1000) que .limit() del lado del cliente NO puede
// pisar. Para traer TODO sin importar cuántas filas haya, pedimos "de a
// páginas" con .range() hasta que la página vuelva incompleta.
async function consultarPaginado(construirConsulta, tamanioPagina = 1000) {
  let todas = [];
  let desde = 0;
  while (true) {
    const { data, error } = await construirConsulta().range(desde, desde + tamanioPagina - 1);
    if (error) { console.error(error); break; }
    if (!data || data.length === 0) break;
    todas = todas.concat(data);
    if (data.length < tamanioPagina) break;
    desde += tamanioPagina;
  }
  return todas;
}

const COLOR_TINTA = '#25404a';
const COLOR_BRONCE = '#ca0130';
const COLOR_VERDE = '#3f6b4f';
const COLOR_ROJO = '#a23b2d';
const COLOR_LINEA = '#dedad0';
const COLOR_JUDICIAL = '#25404a';       // navy — bien distinto del extrajudicial
const COLOR_EXTRAJUDICIAL = '#c9820a';  // ámbar — bien distinto del judicial y del verde
const COLOR_CFN = '#ca0130';       // bronce/rojo
const COLOR_EM = '#25404a';        // navy
const COLOR_CONFINA = '#3f6b4f';   // verde

const formateadorMoneda = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formateadorNumero = new Intl.NumberFormat('es-AR');

let graficos = {}; // referencias a instancias de Chart.js, para poder destruir/redibujar

// ============================================================
// AUTENTICACIÓN
// ============================================================
async function iniciarApp() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session) {
    mostrarApp(session);
  } else {
    document.getElementById('pantalla-login').classList.remove('oculto');
  }
}

document.getElementById('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  const errorEl = document.getElementById('login-error');
  errorEl.textContent = '';

  const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) {
    errorEl.textContent = 'Email o contraseña incorrectos.';
    return;
  }
  mostrarApp(data.session);
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  await supabaseClient.auth.signOut();
  window.location.reload();
});

function mostrarApp(session) {
  document.getElementById('pantalla-login').classList.add('oculto');

  // Si el usuario fue creado con la marca "debe cambiar la contraseña" (se
  // pone al crearlo en Supabase, en el campo de metadata del usuario), no lo
  // dejamos entrar al dashboard hasta que la cambie.
  if (session.user.user_metadata && session.user.user_metadata.must_change_password) {
    document.getElementById('pantalla-cambiar-password').classList.remove('oculto');
    return;
  }

  document.getElementById('app').classList.remove('oculto');
  document.getElementById('usuario-email').textContent = session.user.email;
  llenarSelectorDeDias('rd-nacional-dia');
  llenarSelectorDeDias('rd-detalle-dia');
  llenarSelectorDeDias('selector-dia-nacional');
  llenarSelectorDeDias('selector-dia-todas');
  llenarSelectorDeDias('selector-dia-rd-acumulado');
  preseleccionarDiaHoy();
  cargarVistaResumen();
  cargarSelectorEstudios();
  cargarVistaEmpresa('CFN');
  cargarRdNacional('diario', diaRdNacional);
  cargarRdDetalle();
  cargarRdAcumuladoMes();
  cargarLogCargas();
}

// Por defecto, los gráficos con selector de día arrancan mostrando el
// comparativo "del 1 al día de hoy" (en vez de la línea de tiempo diaria
// continua) — se preselecciona el día actual en cada selector.
function preseleccionarDiaHoy() {
  const diaHoy = String(new Date().getDate());
  diaNacional = diaHoy;
  diaTodas = diaHoy;
  diaRdNacional = diaHoy;
  ['selector-dia-nacional', 'selector-dia-todas', 'rd-nacional-dia', 'rd-detalle-dia'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = diaHoy;
  });
}

document.getElementById('form-cambiar-password').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById('cambiar-password-error');
  errorEl.textContent = '';
  const nueva = document.getElementById('nueva-password').value;
  const confirmar = document.getElementById('nueva-password-confirmar').value;

  if (nueva !== confirmar) {
    errorEl.textContent = 'Las dos contraseñas no coinciden.';
    return;
  }

  const { data, error } = await supabaseClient.auth.updateUser({
    password: nueva,
    data: { must_change_password: false },
  });
  if (error) {
    errorEl.textContent = 'No se pudo guardar la contraseña: ' + error.message;
    return;
  }

  document.getElementById('pantalla-cambiar-password').classList.add('oculto');
  mostrarApp(data.user ? { user: data.user } : (await supabaseClient.auth.getSession()).data.session);
});

// ============================================================
// NAVEGACIÓN ENTRE PESTAÑAS
// ============================================================
document.getElementById('nav-pestanas').addEventListener('click', (e) => {
  const boton = e.target.closest('.pestana');
  if (!boton) return;
  document.querySelectorAll('.pestana').forEach(b => b.classList.remove('activa'));
  boton.classList.add('activa');
  document.querySelectorAll('.vista').forEach(v => v.classList.add('oculto'));
  document.getElementById(`vista-${boton.dataset.vista}`).classList.remove('oculto');
  document.getElementById('nav-pestanas').classList.add('oculto-menu');
});

document.getElementById('btn-toggle-menu').addEventListener('click', () => {
  document.getElementById('nav-pestanas').classList.toggle('oculto-menu');
});

// ============================================================
// VISTA: RESUMEN GENERAL
// ============================================================
async function cargarVistaResumen() {
  const { data: base, error: errBase } = await supabaseClient
    .from('base_gral')
    .select('parametro, valor, actualizado_en, estudios(nombre)');
  if (errBase) { console.error(errBase); return; }

  const nacionalDetalle = await consultarPaginado(() => supabaseClient
    .from('matriz_mensual')
    .select('mes, parametro, valor')
    .in('parametro', ['RECUPERO JUDICIAL', 'RECUPERO EXTRA', 'CAUSAS CON PAGOS JUD.', 'CAUSAS CON PAGOS EXT.'])
    .order('mes', { ascending: true })
  );
  // ---- KPIs (según el selector General/CFN/Megatone/Confina) ----
  cargarKpisGenerales('GENERAL');
  cargarGraficoRecuperoPorCompania('GENERAL');
  cargarSeguimientoTodasNacional('GENERAL', granularidadTodasNacional, diaTodas);

  const ultimaActualizacion = base.reduce((max, f) => f.actualizado_en > max ? f.actualizado_en : max, '');
  document.getElementById('resumen-actualizado').textContent = ultimaActualizacion
    ? `Actualizado: ${new Date(ultimaActualizacion).toLocaleString('es-AR')}`
    : '';

  // ---- Gráfico: recupero mensual nacional, judicial vs extrajudicial + fichas ----
  const sumarPor = (parametro) => {
    const acumulado = {};
    nacionalDetalle.filter(f => f.parametro === parametro).forEach(f => { acumulado[f.mes] = (acumulado[f.mes] || 0) + Number(f.valor); });
    return acumulado;
  };
  const porMesJud = sumarPor('RECUPERO JUDICIAL');
  const porMesExtra = sumarPor('RECUPERO EXTRA');
  const porMesFichasJud = sumarPor('CAUSAS CON PAGOS JUD.');
  const porMesFichasExtra = sumarPor('CAUSAS CON PAGOS EXT.');
  const meses = [...new Set(nacionalDetalle.map(f => f.mes))].sort();
  dibujarSeguimientoJudExtra('grafico-recupero-nacional', meses,
    meses.map(m => porMesJud[m] || 0), meses.map(m => porMesExtra[m] || 0),
    meses.map(m => porMesFichasJud[m] || 0), meses.map(m => porMesFichasExtra[m] || 0));

  cargarTodosLosSeguimientos(false);
  cargarTodosLosPasosDetalle(false);

  // ---- Gráfico: torta por estudio o por empresa (últ. mes cerrado) ----
  cargarTortaEstudios();

  // ---- Gráfico: torta judicial vs extrajudicial (último mes, todos los estudios) ----
  let totalJud = 0, totalExtra = 0;
  if (meses.length > 0) {
    const { data: judExtra } = await supabaseClient
      .from('matriz_mensual')
      .select('parametro, valor, mes')
      .in('parametro', ['RECUPERO JUDICIAL', 'RECUPERO EXTRA'])
      .eq('mes', meses[meses.length - 1]);
    totalJud = (judExtra || []).filter(f => f.parametro === 'RECUPERO JUDICIAL').reduce((a, f) => a + Number(f.valor), 0);
    totalExtra = (judExtra || []).filter(f => f.parametro === 'RECUPERO EXTRA').reduce((a, f) => a + Number(f.valor), 0);
  }
  dibujarTorta('grafico-torta-jud-extra', ['Judicial', 'Extrajudicial'], [totalJud, totalExtra], [COLOR_TINTA, COLOR_BRONCE]);

  // ---- Tabla detalle ----
  const porEstudio = {};
  base.forEach(f => {
    const nombre = f.estudios.nombre;
    porEstudio[nombre] = porEstudio[nombre] || {};
    porEstudio[nombre][f.parametro] = Number(f.valor);
  });

  // Recupero promedio de los últimos 6 meses cerrados (judicial + extrajudicial), por estudio.
  const ultimosSeisMeses = meses.slice(-6);
  const cantidadMesesSemestre = ultimosSeisMeses.length || 1;
  const totalSemestralPorEstudio = {};
  if (ultimosSeisMeses.length) {
    const { data: semestral } = await supabaseClient
      .from('matriz_mensual')
      .select('valor, estudios(nombre)')
      .in('parametro', ['RECUPERO JUDICIAL', 'RECUPERO EXTRA'])
      .in('mes', ultimosSeisMeses);
    (semestral || []).forEach(f => {
      const nombre = f.estudios.nombre;
      totalSemestralPorEstudio[nombre] = (totalSemestralPorEstudio[nombre] || 0) + Number(f.valor);
    });
  }

  const filasTabla = Object.entries(porEstudio).sort((a, b) => (b[1]['RECUPERO ULT.MES CERRADO'] || 0) - (a[1]['RECUPERO ULT.MES CERRADO'] || 0));
  document.querySelector('#tabla-base-gral tbody').innerHTML = filasTabla.map(([nombre, valores]) => `
    <tr>
      <td>${esc(nombre)}</td>
      <td class="numero">${formateadorMoneda.format(valores['RECUPERO ULT.MES CERRADO'] || 0)}</td>
      <td class="numero">${formateadorMoneda.format((totalSemestralPorEstudio[nombre] || 0) / cantidadMesesSemestre)}</td>
      <td class="numero">${formateadorNumero.format(valores['EN GESTIÓN'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(valores['INICIADAS'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(valores['CON EMBARGO HABERES'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(valores['CONTRAPARTE'] || 0)}</td>
    </tr>`).join('');
}

async function cargarKpisGenerales(companiaSeleccionada) {
  let valorFn, fichasJud = 0, fichasExt = 0;
  if (companiaSeleccionada === 'GENERAL') {
    const { data: base } = await supabaseClient.from('base_gral').select('parametro, valor');
    valorFn = (param) => (base || []).filter(f => f.parametro === param).reduce((acc, f) => acc + Number(f.valor), 0);
    const nacionalFichas = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor')
      .in('parametro', ['CAUSAS CON PAGOS JUD.', 'CAUSAS CON PAGOS EXT.'])
      .order('mes', { ascending: true }));
    const meses = [...new Set(nacionalFichas.map(f => f.mes))].sort();
    const ultimoMes = meses.length ? meses[meses.length - 1] : null;
    fichasJud = nacionalFichas.filter(f => f.mes === ultimoMes && f.parametro === 'CAUSAS CON PAGOS JUD.').reduce((a, f) => a + Number(f.valor), 0);
    fichasExt = nacionalFichas.filter(f => f.mes === ultimoMes && f.parametro === 'CAUSAS CON PAGOS EXT.').reduce((a, f) => a + Number(f.valor), 0);
  } else {
    const { data: base } = await supabaseClient.from('base_gral_por_compania').select('parametro, valor').eq('compania', companiaSeleccionada);
    valorFn = (param) => Number((base || []).find(f => f.parametro === param)?.valor || 0);
    const filasMes = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor')
      .in('parametro', [`CCP ${companiaSeleccionada} JUD.`, `CCP ${companiaSeleccionada} EXT.`])
      .order('mes', { ascending: true }));
    const meses = [...new Set(filasMes.map(f => f.mes))].sort();
    const ultimoMes = meses.length ? meses[meses.length - 1] : null;
    fichasJud = filasMes.filter(f => f.mes === ultimoMes && f.parametro === `CCP ${companiaSeleccionada} JUD.`).reduce((a, f) => a + Number(f.valor), 0);
    fichasExt = filasMes.filter(f => f.mes === ultimoMes && f.parametro === `CCP ${companiaSeleccionada} EXT.`).reduce((a, f) => a + Number(f.valor), 0);
  }
  const kpis = [
    { etiqueta: 'Recupero últ. mes', valor: formateadorMoneda.format(valorFn('RECUPERO ULT.MES CERRADO')), moneda: true },
    { etiqueta: 'Fichas con pago (últ. mes)', valor: formateadorNumero.format(fichasJud + fichasExt) },
    { etiqueta: 'Fichas con pago judicial', valor: formateadorNumero.format(fichasJud) },
    { etiqueta: 'Fichas con pago extrajudicial', valor: formateadorNumero.format(fichasExt) },
    { etiqueta: 'Total cartera', valor: formateadorNumero.format(valorFn('EN GESTIÓN') + valorFn('CANCELADAS')) },
    { etiqueta: 'Causas en gestión', valor: formateadorNumero.format(valorFn('EN GESTIÓN')) },
    { etiqueta: 'Iniciadas en gestión', valor: formateadorNumero.format(valorFn('INICIADAS')), sub: subPct(valorFn('INICIADAS'), valorFn('EN GESTIÓN'), 'de en gestión') },
    { etiqueta: 'Iniciadas totales', valor: formateadorNumero.format(valorFn('INICIADAS TOTALES')), sub: subPct(valorFn('INICIADAS TOTALES'), (valorFn('EN GESTIÓN') + valorFn('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas', valor: formateadorNumero.format(valorFn('CANCELADAS')), sub: subPct(valorFn('CANCELADAS'), (valorFn('EN GESTIÓN') + valorFn('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas iniciadas', valor: formateadorNumero.format(valorFn('CANCELADAS') - valorFn('CANCELADAS SIN INICIAR')), sub: subPct(valorFn('CANCELADAS') - valorFn('CANCELADAS SIN INICIAR'), valorFn('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Canceladas sin iniciar', valor: formateadorNumero.format(valorFn('CANCELADAS SIN INICIAR')), sub: subPct(valorFn('CANCELADAS SIN INICIAR'), valorFn('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Con embargo', valor: formateadorNumero.format(valorFn('CON EMBARGO HABERES')) },
  ];
  document.getElementById('kpis-generales').innerHTML = kpis.map(tarjetaKpiHtml).join('');
}

let granularidadTodasNacional = 'diario';
let diaNacional = '';
let diaTodas = '';

// Gráfico 1: Recupero mensual, con una línea + una barra de fichas por cada
// compañía (CFN/Megatone/Confina) — o, si se elige una compañía puntual en
// el desplegable, el mismo detalle judicial/extrajudicial que ya usa "Por
// Empresa" (mismos datos, mismo gráfico, reutilizado acá).
async function cargarGraficoRecuperoPorCompania(companiaSeleccionada) {
  const tituloEl = document.getElementById('titulo-grafico-recupero-companias');
  if (companiaSeleccionada === 'GENERAL') {
    tituloEl.textContent = 'Recupero Mensual — Por Compañía';
    const filas = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor')
      .in('parametro', ['RECUPERO CFN', 'RECUPERO EM', 'RECUPERO CONFINA', 'CCP CFN', 'CCP EM', 'CCP CONFINA'])
      .order('mes', { ascending: true }));
    const sumarPor = (parametro) => {
      const acc = {};
      filas.filter(f => f.parametro === parametro).forEach(f => { acc[f.mes] = (acc[f.mes] || 0) + Number(f.valor); });
      return acc;
    };
    const meses = [...new Set(filas.map(f => f.mes))].sort();
    const porCfn = sumarPor('RECUPERO CFN'), porEm = sumarPor('RECUPERO EM'), porConfina = sumarPor('RECUPERO CONFINA');
    const fichasCfn = sumarPor('CCP CFN'), fichasEm = sumarPor('CCP EM'), fichasConfina = sumarPor('CCP CONFINA');
    dibujarMultiSeguimiento('grafico-recupero-nacional-companias', meses,
      [
        { etiqueta: 'CFN SRL', datos: meses.map(m => porCfn[m] || 0), color: COLOR_CFN },
        { etiqueta: 'Electrónica Megatone SRL', datos: meses.map(m => porEm[m] || 0), color: COLOR_EM },
        { etiqueta: 'Confina SRL', datos: meses.map(m => porConfina[m] || 0), color: COLOR_CONFINA },
      ],
      [
        { etiqueta: 'Fichas CFN', datos: meses.map(m => fichasCfn[m] || 0), color: COLOR_CFN },
        { etiqueta: 'Fichas Megatone', datos: meses.map(m => fichasEm[m] || 0), color: COLOR_EM },
        { etiqueta: 'Fichas Confina', datos: meses.map(m => fichasConfina[m] || 0), color: COLOR_CONFINA },
      ]);
  } else {
    const nombreCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' }[companiaSeleccionada];
    tituloEl.textContent = `Recupero Mensual — ${nombreCia} (Judicial / Extrajudicial)`;
    const filas = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor')
      .in('parametro', [`RECUPERO ${companiaSeleccionada} JUD.`, `RECUPERO ${companiaSeleccionada} EXT.`, `CCP ${companiaSeleccionada} JUD.`, `CCP ${companiaSeleccionada} EXT.`])
      .order('mes', { ascending: true }));
    const sumarPor = (parametro) => {
      const acc = {};
      filas.filter(f => f.parametro === parametro).forEach(f => { acc[f.mes] = (acc[f.mes] || 0) + Number(f.valor); });
      return acc;
    };
    const meses = [...new Set(filas.map(f => f.mes))].sort();
    const porJud = sumarPor(`RECUPERO ${companiaSeleccionada} JUD.`), porExt = sumarPor(`RECUPERO ${companiaSeleccionada} EXT.`);
    const fichasJud = sumarPor(`CCP ${companiaSeleccionada} JUD.`), fichasExt = sumarPor(`CCP ${companiaSeleccionada} EXT.`);
    dibujarSeguimientoJudExtra('grafico-recupero-nacional-companias', meses,
      meses.map(m => porJud[m] || 0), meses.map(m => porExt[m] || 0),
      meses.map(m => fichasJud[m] || 0), meses.map(m => fichasExt[m] || 0));
  }
}

// Gráfico 2: mismo criterio, pero diario/semanal en vez de mensual.
async function cargarSeguimientoTodasNacional(companiaSeleccionada, granularidad, dia) {
  granularidadTodasNacional = granularidad;
  const tituloEl = document.getElementById('titulo-grafico-seguimiento-todas');

  if (companiaSeleccionada === 'GENERAL') {
    tituloEl.textContent = 'Seguimiento — TODAS (Nacional)';
    const filas = await consultarPaginado(() => supabaseClient.rpc('recupero_diario_por_compania_nacional', {
      fecha_desde: dia ? null : obtenerFechaDesdeSelector('todas'),
    }));
    const filasUsar = dia ? (filas || []).filter(f => Number(f.fecha.slice(8, 10)) <= Number(dia)) : (filas || []);
    const agrupado = {};
    filasUsar.forEach(f => {
      const clave = dia ? f.fecha.slice(0, 7) : (granularidad === 'semanal' ? claveDeSemana(f.fecha) : f.fecha);
      if (!agrupado[clave]) agrupado[clave] = { cfn: 0, em: 0, confina: 0, fCfn: 0, fEm: 0, fConfina: 0 };
      agrupado[clave].cfn += Number(f.valor_cfn || 0);
      agrupado[clave].em += Number(f.valor_em || 0);
      agrupado[clave].confina += Number(f.valor_confina || 0);
      agrupado[clave].fCfn += Number(f.cantidad_cfn || 0);
      agrupado[clave].fEm += Number(f.cantidad_em || 0);
      agrupado[clave].fConfina += Number(f.cantidad_confina || 0);
    });
    const claves = Object.keys(agrupado).sort();
    const sufCfn = dia ? ` (del 01 al ${dia})` : '';
    ajustarAnchoScroll('scroll-grafico-seguimiento-nacional-todas', claves.length);
    dibujarMultiSeguimiento('grafico-seguimiento-nacional-todas', claves,
      [
        { etiqueta: 'CFN SRL' + sufCfn, datos: claves.map(c => agrupado[c].cfn), color: COLOR_CFN },
        { etiqueta: 'Electrónica Megatone SRL' + sufCfn, datos: claves.map(c => agrupado[c].em), color: COLOR_EM },
        { etiqueta: 'Confina SRL' + sufCfn, datos: claves.map(c => agrupado[c].confina), color: COLOR_CONFINA },
      ],
      [
        { etiqueta: 'Fichas CFN', datos: claves.map(c => agrupado[c].fCfn), color: COLOR_CFN },
        { etiqueta: 'Fichas Megatone', datos: claves.map(c => agrupado[c].fEm), color: COLOR_EM },
        { etiqueta: 'Fichas Confina', datos: claves.map(c => agrupado[c].fConfina), color: COLOR_CONFINA },
      ]);
  } else {
    const nombreCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' }[companiaSeleccionada];
    tituloEl.textContent = `Seguimiento — ${nombreCia} (Nacional)`;
    const filas = await consultarPaginado(() => supabaseClient
      .from('recupero_diario_detalle')
      .select('fecha, tipo, valor, cantidad_fichas')
      .eq('compania', companiaSeleccionada)
      .order('fecha', { ascending: true }));
    const agrupado = {};
    filas.forEach(f => {
      const clave = granularidad === 'semanal' ? claveDeSemana(f.fecha) : f.fecha;
      if (!agrupado[clave]) agrupado[clave] = { judicial: 0, extrajudicial: 0, fichasJudicial: 0, fichasExtrajudicial: 0 };
      if (f.tipo === 'JUDICIAL') {
        agrupado[clave].judicial += Number(f.valor || 0);
        agrupado[clave].fichasJudicial += Number(f.cantidad_fichas || 0);
      } else if (f.tipo === 'EXTRAJUDICIAL') {
        agrupado[clave].extrajudicial += Number(f.valor || 0);
        agrupado[clave].fichasExtrajudicial += Number(f.cantidad_fichas || 0);
      }
    });
    const claves = Object.keys(agrupado).sort();
    const sufijo = granularidad === 'semanal' ? ' (semana del)' : '';
    ajustarAnchoScroll('scroll-grafico-seguimiento-nacional-todas', claves.length);
    dibujarSeguimientoJudExtra('grafico-seguimiento-nacional-todas', claves,
      claves.map(c => agrupado[c].judicial), claves.map(c => agrupado[c].extrajudicial),
      claves.map(c => agrupado[c].fichasJudicial), claves.map(c => agrupado[c].fichasExtrajudicial), sufijo);
  }
}

// ============================================================
// VISTA: POR ESTUDIO
// ============================================================
async function cargarSelectorEstudios() {
  const { data: estudios } = await supabaseClient.from('estudios').select('id, nombre').order('nombre');
  const selector = document.getElementById('selector-estudio');
  selector.innerHTML = estudios.map(e => `<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join('');
  selector.addEventListener('change', () => cargarVistaEstudio(selector.value));
  if (estudios.length) cargarVistaEstudio(estudios[0].id);

  const selectorRd = document.getElementById('rd-nacional-estudio');
  if (selectorRd) {
    selectorRd.innerHTML = '<option value="">Todos (nacional)</option>' +
      estudios.map(e => `<option value="${esc(e.id)}">${esc(e.nombre)}</option>`).join('');
    selectorRd.addEventListener('change', () => cargarRdNacional(granularidadRdNacional, diaRdNacional));
  }
}

async function cargarKpisEstudio(estudioId, companiaSeleccionada) {
  let valorFn, fichasJud = 0, fichasExt = 0;
  if (companiaSeleccionada === 'GENERAL') {
    const { data: base } = await supabaseClient.from('base_gral').select('parametro, valor').eq('estudio_id', estudioId);
    valorFn = (param) => Number((base || []).find(f => f.parametro === param)?.valor || 0);
    const filasMes = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor').eq('estudio_id', estudioId)
      .in('parametro', ['CAUSAS CON PAGOS JUD.', 'CAUSAS CON PAGOS EXT.']).order('mes', { ascending: true }));
    const meses = [...new Set(filasMes.map(f => f.mes))].sort();
    const ultimoMes = meses.length ? meses[meses.length - 1] : null;
    fichasJud = filasMes.filter(f => f.mes === ultimoMes && f.parametro === 'CAUSAS CON PAGOS JUD.').reduce((a, f) => a + Number(f.valor), 0);
    fichasExt = filasMes.filter(f => f.mes === ultimoMes && f.parametro === 'CAUSAS CON PAGOS EXT.').reduce((a, f) => a + Number(f.valor), 0);
  } else {
    const { data: base } = await supabaseClient.from('base_gral_por_estudio_compania').select('parametro, valor')
      .eq('estudio_id', estudioId).eq('compania', companiaSeleccionada);
    valorFn = (param) => Number((base || []).find(f => f.parametro === param)?.valor || 0);
    const filasMes = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor').eq('estudio_id', estudioId)
      .in('parametro', [`CCP ${companiaSeleccionada} JUD.`, `CCP ${companiaSeleccionada} EXT.`])
      .order('mes', { ascending: true }));
    const meses = [...new Set(filasMes.map(f => f.mes))].sort();
    const ultimoMes = meses.length ? meses[meses.length - 1] : null;
    fichasJud = filasMes.filter(f => f.mes === ultimoMes && f.parametro === `CCP ${companiaSeleccionada} JUD.`).reduce((a, f) => a + Number(f.valor), 0);
    fichasExt = filasMes.filter(f => f.mes === ultimoMes && f.parametro === `CCP ${companiaSeleccionada} EXT.`).reduce((a, f) => a + Number(f.valor), 0);
  }
  document.getElementById('kpis-estudio').innerHTML = [
    { etiqueta: 'Recupero últ. mes', valor: formateadorMoneda.format(valorFn('RECUPERO ULT.MES CERRADO')), moneda: true },
    { etiqueta: 'Fichas con pago (últ. mes)', valor: formateadorNumero.format(fichasJud + fichasExt) },
    { etiqueta: 'Fichas con pago judicial', valor: formateadorNumero.format(fichasJud) },
    { etiqueta: 'Fichas con pago extrajudicial', valor: formateadorNumero.format(fichasExt) },
    { etiqueta: 'Total cartera', valor: formateadorNumero.format(valorFn('EN GESTIÓN') + valorFn('CANCELADAS')) },
    { etiqueta: 'En gestión', valor: formateadorNumero.format(valorFn('EN GESTIÓN')) },
    { etiqueta: 'Iniciadas en gestión', valor: formateadorNumero.format(valorFn('INICIADAS')), sub: subPct(valorFn('INICIADAS'), valorFn('EN GESTIÓN'), 'de en gestión') },
    { etiqueta: 'Iniciadas totales', valor: formateadorNumero.format(valorFn('INICIADAS TOTALES')), sub: subPct(valorFn('INICIADAS TOTALES'), (valorFn('EN GESTIÓN') + valorFn('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas', valor: formateadorNumero.format(valorFn('CANCELADAS')), sub: subPct(valorFn('CANCELADAS'), (valorFn('EN GESTIÓN') + valorFn('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas iniciadas', valor: formateadorNumero.format(valorFn('CANCELADAS') - valorFn('CANCELADAS SIN INICIAR')), sub: subPct(valorFn('CANCELADAS') - valorFn('CANCELADAS SIN INICIAR'), valorFn('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Canceladas sin iniciar', valor: formateadorNumero.format(valorFn('CANCELADAS SIN INICIAR')), sub: subPct(valorFn('CANCELADAS SIN INICIAR'), valorFn('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Con embargo', valor: formateadorNumero.format(valorFn('CON EMBARGO HABERES')) },
    { etiqueta: 'Contraparte', valor: formateadorNumero.format(valorFn('CONTRAPARTE')) },
  ].map(tarjetaKpiHtml).join('');
}

document.getElementById('selector-compania-estudio').addEventListener('change', (e) => {
  if (estudioSeleccionadoActual) {
    cargarKpisEstudio(estudioSeleccionadoActual, e.target.value);
    cargarCaducidadEstudio(estudioSeleccionadoActual, e.target.value);
    cargarGraficosEstudio(estudioSeleccionadoActual, e.target.value);
    cargarPasosEstudio(estudioSeleccionadoActual, e.target.value);
  }
});

async function cargarGraficosEstudio(estudioId, companiaSeleccionada) {
  const tituloRecupero = document.getElementById('titulo-grafico-estudio-recupero');

  if (companiaSeleccionada === 'GENERAL') {
    tituloRecupero.textContent = 'Recupero Mensual — Total / Judicial / Extrajudicial';

    const filas = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor').eq('estudio_id', estudioId)
      .order('mes', { ascending: true }));
    const meses = [...new Set(filas.map(f => f.mes))].sort();
    const porParametro = (param) => meses.map(m => Number((filas.find(f => f.mes === m && f.parametro === param) || {}).valor || 0));
    dibujarSeguimientoJudExtra('grafico-estudio-recupero', meses,
      porParametro('RECUPERO JUDICIAL'), porParametro('RECUPERO EXTRA'),
      porParametro('CAUSAS CON PAGOS JUD.'), porParametro('CAUSAS CON PAGOS EXT.'));
  } else {
    const nombreCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' }[companiaSeleccionada];
    tituloRecupero.textContent = `Recupero Mensual — ${nombreCia} (Este Estudio)`;

    const filas = await consultarPaginado(() => supabaseClient
      .from('matriz_mensual').select('mes, parametro, valor').eq('estudio_id', estudioId)
      .in('parametro', [`RECUPERO ${companiaSeleccionada} JUD.`, `RECUPERO ${companiaSeleccionada} EXT.`, `CCP ${companiaSeleccionada} JUD.`, `CCP ${companiaSeleccionada} EXT.`])
      .order('mes', { ascending: true }));
    const sumarPorMes = (parametro) => {
      const acc = {};
      filas.filter(f => f.parametro === parametro).forEach(f => { acc[f.mes] = (acc[f.mes] || 0) + Number(f.valor); });
      return acc;
    };
    const meses = [...new Set(filas.map(f => f.mes))].sort();
    const porJud = sumarPorMes(`RECUPERO ${companiaSeleccionada} JUD.`), porExt = sumarPorMes(`RECUPERO ${companiaSeleccionada} EXT.`);
    const fichasJud = sumarPorMes(`CCP ${companiaSeleccionada} JUD.`), fichasExt = sumarPorMes(`CCP ${companiaSeleccionada} EXT.`);
    dibujarSeguimientoJudExtra('grafico-estudio-recupero', meses,
      meses.map(m => porJud[m] || 0), meses.map(m => porExt[m] || 0),
      meses.map(m => fichasJud[m] || 0), meses.map(m => fichasExt[m] || 0));
  }
}

// Riesgo de caducidad de un estudio: barras con las causas en gestión según el
// tiempo desde su último paso procesal (plazo de caducidad: 6 meses). Al pasar
// el mouse por una barra se ve la cantidad, el % y el total del estudio.
async function cargarCaducidadEstudio(estudioId, companiaSeleccionada) {
  const nota = document.getElementById('nota-caducidad-estudio');
  let consulta = supabaseClient.from('caducidad_estudio_compania')
    .select('compania, al_dia, por_vencer, sin_movimiento_6m, total, fecha_corte, limite_4m, limite_6m')
    .eq('estudio_id', estudioId);
  if (companiaSeleccionada !== 'GENERAL') consulta = consulta.eq('compania', companiaSeleccionada);
  const { data, error } = await consulta;
  if (error) { nota.textContent = 'No se pudo cargar el riesgo de caducidad.'; return; }
  const filas = data || [];
  const suma = (campo) => filas.reduce((acc, f) => acc + Number(f[campo] || 0), 0);
  const valores = [suma('al_dia'), suma('por_vencer'), suma('sin_movimiento_6m')];
  const total = suma('total');
  const corte = filas.map(f => f.fecha_corte).filter(Boolean).sort().pop();
  const corteTxt = corte ? corte.split('-').reverse().join('/') : '—';
  caducidadActual = { estudioId, compania: companiaSeleccionada, corte, limite4: filas[0]?.limite_4m || null, limite6: filas[0]?.limite_6m || null };
  const nombreCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' }[companiaSeleccionada];
  nota.textContent = `${nombreCia ? nombreCia + ' · ' : ''}Plazo de caducidad: 6 meses. Corte de pasos procesales: ${corteTxt}. Pasá el mouse por cada barra para ver el total.`;

  destruirSiExiste('grafico-caducidad-estudio');
  const ctx = document.getElementById('grafico-caducidad-estudio');
  graficos['grafico-caducidad-estudio'] = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: ['Al día (hasta 4 meses)', 'Por vencer (4 a 6 meses)', 'Sin paso en los últimos 6 meses'],
      datasets: [{ label: 'Causas en gestión', data: valores, backgroundColor: ['#3d8b5a', '#b07a0c', '#b23a28'] }],
    },
    options: {
      responsive: true,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => {
              const v = Number(c.parsed.y || 0);
              const pct = total ? (Math.round(v / total * 1000) / 10).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '0,0';
              return `${formateadorNumero.format(v)} causas (${pct}% del total)`;
            },
            afterLabel: () => `Total en gestión: ${formateadorNumero.format(total)}`,
          },
        },
      },
      scales: { y: { beginAtZero: true, ticks: { callback: (v) => formateadorNumero.format(v) } } },
    },
  });
}

var caducidadActual = null;

// Descarga en Excel de las causas de una categoría del riesgo de caducidad
// (al día / por vencer / sin paso en 6 meses) del estudio y compañía elegidos.
async function descargarCaducidadExcel(categoria) {
  const estadoEl = document.getElementById('estado-descarga-caducidad');
  const ca = caducidadActual;
  if (!ca || !ca.limite4 || !ca.limite6) { estadoEl.textContent = 'No hay datos de caducidad para descargar.'; return; }
  const botones = document.querySelectorAll('[data-caducidad]');
  botones.forEach(b => b.disabled = true);
  estadoEl.textContent = 'Preparando el archivo…';
  try {
    const columnas = 'ficha, compania, nro_expediente, juzgado, nivel, empresa, embargo, deuda_total, fecha_inicio_estudio, fecha_ultimo_pago, fecha_ultimo_paso, ultimo_paso';
    const construir = () => {
      let q = supabaseClient.from('cartera_causas').select(columnas)
        .eq('estudio_id', ca.estudioId).eq('activa', true);
      if (ca.compania !== 'GENERAL') q = q.eq('compania', ca.compania);
      if (categoria === 'al_dia') q = q.gt('fecha_ultimo_paso', ca.limite4);
      else if (categoria === 'por_vencer') q = q.lte('fecha_ultimo_paso', ca.limite4).gt('fecha_ultimo_paso', ca.limite6);
      else q = q.or(`fecha_ultimo_paso.is.null,fecha_ultimo_paso.lte.${ca.limite6}`);
      return q.order('ficha', { ascending: true });
    };
    const filas = await consultarPaginado(construir);
    if (!filas.length) { estadoEl.textContent = 'No hay causas en esta categoría.'; return; }

    const corteMs = ca.corte ? Date.parse(ca.corte) : null;
    const nombresCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' };
    const datos = filas.map(f => ({
      'Ficha': f.ficha,
      'Compañía': nombresCia[f.compania] || f.compania,
      'Nro. expediente': f.nro_expediente && f.nro_expediente !== 'nan' ? f.nro_expediente : '',
      'Juzgado': f.juzgado || '',
      'Nivel': (f.nivel || '').trim(),
      'Empresa (empleador)': f.empresa || '',
      'Embargo': f.embargo || '',
      'Deuda total': f.deuda_total === null ? null : Number(f.deuda_total),
      'Fecha inicio estudio': f.fecha_inicio_estudio || '',
      'Fecha último pago': f.fecha_ultimo_pago || '',
      'Fecha último paso': f.fecha_ultimo_paso || '',
      'Último paso procesal': f.ultimo_paso || '',
      'Días desde el último paso (al corte)': f.fecha_ultimo_paso && corteMs ? Math.round((corteMs - Date.parse(f.fecha_ultimo_paso)) / 86400000) : '',
    }));
    const hoja = XLSX.utils.json_to_sheet(datos);
    hoja['!cols'] = [10, 20, 16, 24, 26, 30, 8, 14, 14, 14, 14, 30, 16].map(w => ({ wch: w }));
    const libro = XLSX.utils.book_new();
    const nombreHoja = { al_dia: 'Al día', por_vencer: 'Por vencer', sin_movimiento: 'Sin paso 6 meses' }[categoria];
    XLSX.utils.book_append_sheet(libro, hoja, nombreHoja);
    const selector = document.getElementById('selector-estudio');
    const estudio = (selector.selectedOptions[0]?.textContent || 'estudio').trim().replace(/[^\w\-]+/g, '_');
    const cia = ca.compania === 'GENERAL' ? 'todas' : ca.compania;
    const sufijo = { al_dia: 'al_dia', por_vencer: 'por_vencer', sin_movimiento: 'sin_paso_6_meses' }[categoria];
    XLSX.writeFile(libro, `caducidad_${sufijo}_${estudio}_${cia}_corte_${ca.corte || ''}.xlsx`);
    estadoEl.textContent = `Listo: ${formateadorNumero.format(filas.length)} causas descargadas.`;
  } catch (err) {
    console.error(err);
    estadoEl.textContent = `Error al descargar: ${err.message}`;
  } finally {
    botones.forEach(b => b.disabled = false);
  }
}
document.querySelectorAll('[data-caducidad]').forEach(b => {
  b.addEventListener('click', () => descargarCaducidadExcel(b.dataset.caducidad));
});

async function cargarVistaEstudio(estudioId) {
  estudioSeleccionadoActual = estudioId;
  const companiaElegida = document.getElementById('selector-compania-estudio').value;
  cargarKpisEstudio(estudioId, companiaElegida);
  cargarGraficosEstudio(estudioId, companiaElegida);
  cargarCaducidadEstudio(estudioId, companiaElegida);

  // ---- Detalle Empresa: comparación fija CFN/Megatone/Confina para este estudio ----
  const { data: baseEmpresa } = await supabaseClient
    .from('base_gral_por_estudio_compania')
    .select('compania, parametro, valor')
    .eq('estudio_id', estudioId);
  const porCompania = {};
  (baseEmpresa || []).forEach(f => {
    porCompania[f.compania] = porCompania[f.compania] || {};
    porCompania[f.compania][f.parametro] = Number(f.valor);
  });
  const nombresCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' };
  document.querySelector('#tabla-estudio-por-empresa tbody').innerHTML = ['CFN', 'EM', 'CONFINA'].map(cia => {
    const v = porCompania[cia] || {};
    return `<tr>
      <td>${nombresCia[cia]}</td>
      <td class="numero">${formateadorMoneda.format(v['RECUPERO ULT.MES CERRADO'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['EN GESTIÓN'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['INICIADAS'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['CON EMBARGO HABERES'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['CONTRAPARTE'] || 0)}</td>
    </tr>`;
  }).join('');

  // ---- Cédulas de sentencia/liquidaciones/embargos — según la compañía elegida ----
  cargarPasosEstudio(estudioId, companiaElegida);
}

function cargarPasosEstudio(estudioId, companiaSeleccionada) {
  const compania = companiaSeleccionada === 'GENERAL' ? 'TOTAL' : companiaSeleccionada;
  const nombresCia = { TOTAL: 'Total', CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' };
  document.getElementById('titulo-grafico-pasos-estudio').textContent =
    `Cédulas de sentencia / liquidaciones / embargos — ${nombresCia[compania]} (Empresa)`;
  cargarPasosDinamico('grafico-pasos-estudio-total', compania, estudioId);
}

// ============================================================
// VISTA: POR EMPRESA (CFN / Megatone / Confina, a nivel nacional)
// ============================================================
let companiaSeleccionadaActual = 'CFN';
let granularidadEmpresa = 'diario';

document.getElementById('selector-empresa').addEventListener('change', (e) => {
  cargarVistaEmpresa(e.target.value);
});

async function cargarVistaEmpresa(compania) {
  companiaSeleccionadaActual = compania;

  const { data: base } = await supabaseClient.from('base_gral_por_compania').select('parametro, valor').eq('compania', compania);
  const valorBase = (param) => Number((base || []).find(f => f.parametro === param)?.valor || 0);

  const nombreParam = { CFN: 'CFN', EM: 'EM', CONFINA: 'CONFINA' }[compania];
  const filas = await consultarPaginado(() => supabaseClient
    .from('matriz_mensual')
    .select('mes, parametro, valor')
    .in('parametro', [`RECUPERO ${nombreParam} JUD.`, `RECUPERO ${nombreParam} EXT.`, `CCP ${nombreParam} JUD.`, `CCP ${nombreParam} EXT.`])
    .order('mes', { ascending: true })
  );
  const sumarPorMes = (parametro) => {
    const acumulado = {};
    filas.filter(f => f.parametro === parametro).forEach(f => { acumulado[f.mes] = (acumulado[f.mes] || 0) + Number(f.valor); });
    return acumulado;
  };
  const porMesJud = sumarPorMes(`RECUPERO ${nombreParam} JUD.`);
  const porMesExt = sumarPorMes(`RECUPERO ${nombreParam} EXT.`);
  const porMesFichasJud = sumarPorMes(`CCP ${nombreParam} JUD.`);
  const porMesFichasExt = sumarPorMes(`CCP ${nombreParam} EXT.`);
  const meses = [...new Set(filas.map(f => f.mes))].sort();
  const ultimoMes = meses.length ? meses[meses.length - 1] : null;
  const fichasJud = porMesFichasJud[ultimoMes] || 0;
  const fichasExt = porMesFichasExt[ultimoMes] || 0;

  document.getElementById('kpis-empresa').innerHTML = [
    { etiqueta: 'Recupero últ. mes', valor: formateadorMoneda.format(valorBase('RECUPERO ULT.MES CERRADO')), moneda: true },
    { etiqueta: 'Fichas con pago (últ. mes)', valor: formateadorNumero.format(fichasJud + fichasExt) },
    { etiqueta: 'Fichas con pago judicial', valor: formateadorNumero.format(fichasJud) },
    { etiqueta: 'Fichas con pago extrajudicial', valor: formateadorNumero.format(fichasExt) },
    { etiqueta: 'Total cartera', valor: formateadorNumero.format(valorBase('EN GESTIÓN') + valorBase('CANCELADAS')) },
    { etiqueta: 'En gestión', valor: formateadorNumero.format(valorBase('EN GESTIÓN')) },
    { etiqueta: 'Iniciadas en gestión', valor: formateadorNumero.format(valorBase('INICIADAS')), sub: subPct(valorBase('INICIADAS'), valorBase('EN GESTIÓN'), 'de en gestión') },
    { etiqueta: 'Iniciadas totales', valor: formateadorNumero.format(valorBase('INICIADAS TOTALES')), sub: subPct(valorBase('INICIADAS TOTALES'), (valorBase('EN GESTIÓN') + valorBase('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas', valor: formateadorNumero.format(valorBase('CANCELADAS')), sub: subPct(valorBase('CANCELADAS'), (valorBase('EN GESTIÓN') + valorBase('CANCELADAS')), 'del total de causas') },
    { etiqueta: 'Canceladas iniciadas', valor: formateadorNumero.format(valorBase('CANCELADAS') - valorBase('CANCELADAS SIN INICIAR')), sub: subPct(valorBase('CANCELADAS') - valorBase('CANCELADAS SIN INICIAR'), valorBase('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Canceladas sin iniciar', valor: formateadorNumero.format(valorBase('CANCELADAS SIN INICIAR')), sub: subPct(valorBase('CANCELADAS SIN INICIAR'), valorBase('CANCELADAS'), 'de las canceladas') },
    { etiqueta: 'Con embargo', valor: formateadorNumero.format(valorBase('CON EMBARGO HABERES')) },
    { etiqueta: 'Contraparte', valor: formateadorNumero.format(valorBase('CONTRAPARTE')) },
  ].map(tarjetaKpiHtml).join('');

  dibujarSeguimientoJudExtra('grafico-empresa-recupero', meses,
    meses.map(m => porMesJud[m] || 0), meses.map(m => porMesExt[m] || 0),
    meses.map(m => porMesFichasJud[m] || 0), meses.map(m => porMesFichasExt[m] || 0));

  // ---- Detalle por estudio (para esta compañía) ----
  const { data: baseEstCompania } = await supabaseClient
    .from('base_gral_por_estudio_compania')
    .select('parametro, valor, estudios(nombre)')
    .eq('compania', compania);
  const porEstudio = {};
  (baseEstCompania || []).forEach(f => {
    const nombre = f.estudios.nombre;
    porEstudio[nombre] = porEstudio[nombre] || {};
    porEstudio[nombre][f.parametro] = Number(f.valor);
  });
  const filasTablaEstudio = Object.entries(porEstudio)
    .sort((a, b) => (b[1]['RECUPERO ULT.MES CERRADO'] || 0) - (a[1]['RECUPERO ULT.MES CERRADO'] || 0));
  document.querySelector('#tabla-empresa-por-estudio tbody').innerHTML = filasTablaEstudio.map(([nombre, v]) => `
    <tr>
      <td>${esc(nombre)}</td>
      <td class="numero">${formateadorMoneda.format(v['RECUPERO ULT.MES CERRADO'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['EN GESTIÓN'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['INICIADAS'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['CON EMBARGO HABERES'] || 0)}</td>
      <td class="numero">${formateadorNumero.format(v['CONTRAPARTE'] || 0)}</td>
    </tr>`).join('');

  // ---- Cédulas de sentencia / liquidaciones / embargos (para esta compañía) ----
  const nombreCia = { CFN: 'CFN', EM: 'Electrónica Megatone', CONFINA: 'Confina' }[compania];
  document.getElementById('titulo-grafico-pasos-empresa').textContent = `Cédulas De Sentencia / Liquidaciones / Embargos — ${nombreCia}`;
  cargarPasosDinamico('grafico-pasos-empresa', compania, null);
}


// ============================================================
// SEGUIMIENTO DIARIO/SEMANAL DEL RECUPERO (nacional y por estudio,
// total y por compañía — judicial vs extrajudicial, con sus fichas)
// ============================================================
// Mapea cada "objetivo" del selector a: qué compañía filtrar en
// recupero_diario_detalle, si es a nivel nacional o de un estudio, y en qué
// canvas dibujarlo.
const CONFIG_SEGUIMIENTO = {
  'nacional': { compania: 'TOTAL', esEstudio: false, canvas: 'grafico-seguimiento-nacional' },
};
const granularidadPorObjetivo = {}; // 'diario' por defecto para cada uno
let estudioSeleccionadoActual = null;

// Agrupa una fecha en la semana a la que pertenece (lunes de esa semana),
// para el detalle "semanal" — se arma acá mismo, no hace falta guardar nada
// aparte: el dato diario ya alcanza.
function claveDeSemana(fechaIso) {
  const d = new Date(fechaIso + 'T00:00:00');
  const diaSemana = d.getDay() || 7; // domingo=0 -> tratarlo como 7
  d.setDate(d.getDate() - diaSemana + 1); // lunes de esa semana
  return d.toISOString().slice(0, 10);
}

// Lee el <select class="selector-rango"> de un gráfico y devuelve la fecha
// desde la que hay que pedir datos ('YYYY-MM-DD'), según los meses elegidos
// (6 por defecto, o 1 año). Si no hay selector para ese objetivo, no limita.
function obtenerFechaDesdeSelector(objetivo) {
  const select = document.querySelector(`.selector-rango[data-objetivo="${objetivo}"]`);
  if (!select) return null;
  const meses = Number(select.value) || 6;
  const hoy = new Date();
  const fecha = new Date(hoy.getFullYear(), hoy.getMonth() - meses, hoy.getDate());
  return fecha.toISOString().slice(0, 10);
}

// Antes esta función agrandaba el contenedor del gráfico según la cantidad
// de puntos, para que apareciera un scroll horizontal. Ahora que los
// gráficos diario/semanal están acotados por el selector de rango (6 meses
// o 1 año como máximo), ya no hace falta — el gráfico ocupa todo el
// recuadro disponible, como antes de tener años de historial cargados. Se
// deja la función (sin hacer nada) para no tener que tocar los ~10 lugares
// que la llaman.
function ajustarAnchoScroll(idContenedorScroll, cantidadPuntos, pxPorPunto = 42, minimo = 600) {
  // no-op a propósito
}

// Agrupa filas de recupero_diario_detalle por una clave (día/semana/mes según
// corresponda), sumando judicial/extrajudicial y sus fichas.
function agruparJudExtraPorClave(filas, obtenerClave) {
  const agrupado = {};
  filas.forEach(f => {
    const clave = obtenerClave(f);
    if (!agrupado[clave]) agrupado[clave] = { judicial: 0, extrajudicial: 0, fichasJudicial: 0, fichasExtrajudicial: 0 };
    if (f.tipo === 'JUDICIAL') {
      agrupado[clave].judicial += Number(f.valor || 0);
      agrupado[clave].fichasJudicial += Number(f.cantidad_fichas || 0);
    } else if (f.tipo === 'EXTRAJUDICIAL') {
      agrupado[clave].extrajudicial += Number(f.valor || 0);
      agrupado[clave].fichasExtrajudicial += Number(f.cantidad_fichas || 0);
    }
  });
  return agrupado;
}

// Llena un <select> de "día del mes" con las opciones 1 a 31.
function llenarSelectorDeDias(idSelect) {
  const select = document.getElementById(idSelect);
  if (!select || select.dataset.lleno) return;
  for (let dia = 1; dia <= 31; dia++) {
    const opcion = document.createElement('option');
    opcion.value = String(dia);
    opcion.textContent = `Día ${dia}`;
    select.appendChild(opcion);
  }
  select.dataset.lleno = '1';
}

async function cargarSeguimiento(objetivo, granularidad, estudioId, dia) {
  const config = CONFIG_SEGUIMIENTO[objetivo];
  if (!config) return;
  granularidadPorObjetivo[objetivo] = granularidad;
  if (config.esEstudio && !estudioId) return; // todavía no hay estudio elegido

  const filas = await consultarPaginado(() => supabaseClient.rpc('recupero_diario_agregado', {
    compania_filtro: config.compania,
    estudio_id_filtro: config.esEstudio ? estudioId : null,
    fecha_desde: dia ? null : obtenerFechaDesdeSelector(objetivo),
  }));

  let claves, agrupado, sufijo;
  if (dia) {
    const filtradas = (filas || []).filter(f => Number(f.fecha.slice(8, 10)) <= Number(dia));
    agrupado = agruparJudExtraPorClave(filtradas, f => f.fecha.slice(0, 7));
    claves = Object.keys(agrupado).sort();
    sufijo = ` (del 01 al ${dia})`;
  } else {
    agrupado = {};
    (filas || []).forEach(f => {
      const clave = granularidad === 'semanal' ? claveDeSemana(f.fecha) : f.fecha;
      if (!agrupado[clave]) agrupado[clave] = { judicial: 0, extrajudicial: 0, fichasJudicial: 0, fichasExtrajudicial: 0 };
      if (f.tipo === 'JUDICIAL') {
        agrupado[clave].judicial += Number(f.valor || 0);
        agrupado[clave].fichasJudicial += Number(f.cantidad_fichas || 0);
      } else if (f.tipo === 'EXTRAJUDICIAL') {
        agrupado[clave].extrajudicial += Number(f.valor || 0);
        agrupado[clave].fichasExtrajudicial += Number(f.cantidad_fichas || 0);
      }
    });
    claves = Object.keys(agrupado).sort();
    sufijo = granularidad === 'semanal' ? ' (semana del)' : '';
  }
  ajustarAnchoScroll('scroll-' + config.canvas, claves.length);
  dibujarSeguimientoJudExtra(config.canvas, claves,
    claves.map(c => agrupado[c].judicial), claves.map(c => agrupado[c].extrajudicial),
    claves.map(c => agrupado[c].fichasJudicial), claves.map(c => agrupado[c].fichasExtrajudicial),
    sufijo);
}


// ---- Seguimiento del Recupero — Nacional (con modo "comparar día") ----
let granularidadRdNacional = 'diario';
let diaRdNacional = '';

async function cargarRdNacional(granularidad, dia) {
  granularidadRdNacional = granularidad;
  diaRdNacional = dia;
  const estudioId = document.getElementById('rd-nacional-estudio').value || null;
  const nombreEstudio = estudioId ? document.querySelector(`#rd-nacional-estudio option[value="${estudioId}"]`)?.textContent : 'Nacional';
  document.getElementById('titulo-grafico-rd-nacional').textContent = `Seguimiento Del Recupero — ${nombreEstudio}`;

  const filas = await consultarPaginado(() => supabaseClient.rpc('recupero_diario_agregado', {
    compania_filtro: 'TOTAL',
    estudio_id_filtro: estudioId,
    fecha_desde: dia ? null : obtenerFechaDesdeSelector('rd-nacional'),
  }));

  let claves, agrupado, sufijo;
  if (dia) {
    const filtradas = (filas || []).filter(f => Number(f.fecha.slice(8, 10)) <= Number(dia));
    agrupado = agruparJudExtraPorClave(filtradas, f => f.fecha.slice(0, 7));
    claves = Object.keys(agrupado).sort();
    sufijo = ` (del 01 al ${dia})`;
  } else {
    agrupado = agruparJudExtraPorClave(filas || [], f => granularidad === 'semanal' ? claveDeSemana(f.fecha) : f.fecha);
    claves = Object.keys(agrupado).sort();
    sufijo = granularidad === 'semanal' ? ' (semana del)' : '';
  }

  ajustarAnchoScroll('scroll-grafico-rd-nacional', claves.length);
  dibujarSeguimientoJudExtra('grafico-rd-nacional', claves,
    claves.map(c => agrupado[c].judicial), claves.map(c => agrupado[c].extrajudicial),
    claves.map(c => agrupado[c].fichasJudicial), claves.map(c => agrupado[c].fichasExtrajudicial), sufijo);
}

// ---- Recupero Diario — Detallado (compañía + series elegibles + día) ----
async function cargarRdDetalle() {
  const companiaElegida = document.getElementById('rd-detalle-compania').value;
  const companiaReal = companiaElegida === 'TODAS' ? 'TOTAL' : companiaElegida;
  const seriesElegidas = Array.from(document.querySelectorAll('#rd-detalle-series input:checked')).map(el => el.value);
  const dia = document.getElementById('rd-detalle-dia').value;
  const granularidad = document.querySelector('.selector-granularidad[data-objetivo="rd-detalle"] .chip-granularidad.activa').dataset.granularidad;

  const filas = await consultarPaginado(() => supabaseClient.rpc('recupero_diario_agregado', {
    compania_filtro: companiaReal,
    estudio_id_filtro: null,
    fecha_desde: dia ? null : obtenerFechaDesdeSelector('rd-detalle'),
  }));

  let claves, agrupado, sufijo;
  if (dia) {
    const filtradas = (filas || []).filter(f => Number(f.fecha.slice(8, 10)) <= Number(dia));
    agrupado = agruparJudExtraPorClave(filtradas, f => f.fecha.slice(0, 7));
    claves = Object.keys(agrupado).sort();
    sufijo = ` (del 01 al ${dia})`;
  } else {
    agrupado = agruparJudExtraPorClave(filas || [], f => granularidad === 'semanal' ? claveDeSemana(f.fecha) : f.fecha);
    claves = Object.keys(agrupado).sort();
    sufijo = granularidad === 'semanal' ? ' (semana del)' : '';
  }

  const lineas = [], barras = [];
  if (seriesElegidas.includes('total')) {
    lineas.push({ etiqueta: 'Total' + sufijo, datos: claves.map(c => agrupado[c].judicial + agrupado[c].extrajudicial), color: COLOR_BRONCE });
    barras.push({ etiqueta: 'Fichas total', datos: claves.map(c => agrupado[c].fichasJudicial + agrupado[c].fichasExtrajudicial), color: COLOR_BRONCE });
  }
  if (seriesElegidas.includes('judicial')) {
    lineas.push({ etiqueta: 'Judicial' + sufijo, datos: claves.map(c => agrupado[c].judicial), color: COLOR_JUDICIAL });
    barras.push({ etiqueta: 'Fichas judicial', datos: claves.map(c => agrupado[c].fichasJudicial), color: COLOR_JUDICIAL });
  }
  if (seriesElegidas.includes('extrajudicial')) {
    lineas.push({ etiqueta: 'Extrajudicial' + sufijo, datos: claves.map(c => agrupado[c].extrajudicial), color: COLOR_EXTRAJUDICIAL });
    barras.push({ etiqueta: 'Fichas extrajudicial', datos: claves.map(c => agrupado[c].fichasExtrajudicial), color: COLOR_EXTRAJUDICIAL });
  }

  ajustarAnchoScroll('scroll-grafico-rd-detalle', claves.length);
  dibujarMultiSeguimiento('grafico-rd-detalle', claves, lineas, barras);
}

// ---- Recaudación acumulada del mes — comparativo (del 1 al día de hoy) ----
const NOMBRES_MES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

async function cargarRdAcumuladoMes() {
  const companiasElegidas = Array.from(document.querySelectorAll('#rd-acumulado-series input:checked')).map(el => el.value);
  const tiposElegidos = Array.from(document.querySelectorAll('#rd-acumulado-tipos input:checked')).map(el => el.value);
  const mostrarFichas = document.getElementById('rd-acumulado-fichas').checked;
  const columnasCompania = [
    { valor: 'total', etiqueta: 'Total', compania: 'TOTAL' },
    { valor: 'CFN', etiqueta: 'CFN', compania: 'CFN' },
    { valor: 'EM', etiqueta: 'EMSRL', compania: 'EM' },
    { valor: 'CONFINA', etiqueta: 'Confina', compania: 'CONFINA' },
  ].filter(c => companiasElegidas.includes(c.valor));
  const columnasTipo = [
    { valor: 'combinado', etiqueta: '' },
    { valor: 'JUDICIAL', etiqueta: 'JU' },
    { valor: 'EXTRAJUDICIAL', etiqueta: 'EX' },
  ].filter(t => tiposElegidos.includes(t.valor));

  if (!columnasCompania.length || !columnasTipo.length) {
    document.getElementById('rd-acumulado-encabezado').innerHTML = '<th>Mes</th>';
    document.querySelector('#tabla-rd-acumulado tbody').innerHTML = '';
    return;
  }

  const hoy = new Date();
  const diaElegido = document.getElementById('selector-dia-rd-acumulado').value;
  const diaLimite = diaElegido ? Number(diaElegido) : hoy.getDate();

  document.getElementById('titulo-rd-acumulado').textContent =
    `Recaudación Acumulada Del Mes — Comparativo (Del 1 Al ${String(diaLimite).padStart(2, '0')}, Mes Actual Primero)`;

  const mesesAtras = Number(document.querySelector('.selector-rango[data-objetivo="rd-acumulado"]')?.value) || 6;
  const filas = await consultarPaginado(() => supabaseClient.rpc('recupero_acumulado_mensual', { dia_limite: diaLimite, meses_atras: mesesAtras }));

  // acumulado[mes][compania][tipo] = { valor, fichas } ('combinado' = judicial + extrajudicial)
  const acumulado = {};
  (filas || []).forEach(f => {
    if (!acumulado[f.mes]) acumulado[f.mes] = {};
    if (!acumulado[f.mes][f.compania]) {
      acumulado[f.mes][f.compania] = {
        JUDICIAL: { valor: 0, fichas: 0 },
        EXTRAJUDICIAL: { valor: 0, fichas: 0 },
      };
    }
    if (f.tipo === 'JUDICIAL' || f.tipo === 'EXTRAJUDICIAL') {
      acumulado[f.mes][f.compania][f.tipo].valor += Number(f.valor || 0);
      acumulado[f.mes][f.compania][f.tipo].fichas += Number(f.cantidad_fichas || 0);
    }
  });

  const mesActual = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
  const otrosMeses = Object.keys(acumulado).filter(m => m !== mesActual).sort().reverse();
  const mesesOrdenados = [mesActual, ...otrosMeses];

  // Columnas = combinación compañía x tipo elegidos — cada una con su columna
  // de monto y, si está tildado el checkbox, una columna extra de fichas al lado.
  const columnas = [];
  columnasCompania.forEach(c => columnasTipo.forEach(t => {
    const etiquetaBase = t.valor === 'combinado' ? c.etiqueta : `${c.etiqueta} — ${t.etiqueta}`;
    columnas.push({ etiqueta: etiquetaBase, compania: c.compania, tipo: t.valor, esFichas: false });
    if (mostrarFichas) {
      columnas.push({ etiqueta: `${etiquetaBase} (fichas)`, compania: c.compania, tipo: t.valor, esFichas: true });
    }
  }));

  document.getElementById('rd-acumulado-encabezado').innerHTML =
    '<th>Mes</th>' + columnas.map(c => `<th class="numero">${c.etiqueta}</th>`).join('');

  const tabla = document.getElementById('tabla-rd-acumulado');
  tabla.style.minWidth = (140 + columnas.length * 110) + 'px';

  document.querySelector('#tabla-rd-acumulado tbody').innerHTML = mesesOrdenados.map(mes => {
    const [anio, mesNum] = mes.split('-');
    const etiquetaMes = `${NOMBRES_MES[Number(mesNum) - 1]} ${anio}` + (mes === mesActual ? ' (actual)' : '');
    const datosCia = acumulado[mes] || {};
    return `<tr${mes === mesActual ? ' class="fila-mes-actual"' : ''}>
      <td>${etiquetaMes}</td>
      ${columnas.map(c => {
        const datosMes = datosCia[c.compania] || { JUDICIAL: { valor: 0, fichas: 0 }, EXTRAJUDICIAL: { valor: 0, fichas: 0 } };
        if (c.tipo === 'combinado') {
          const valor = datosMes.JUDICIAL.valor + datosMes.EXTRAJUDICIAL.valor;
          const fichas = datosMes.JUDICIAL.fichas + datosMes.EXTRAJUDICIAL.fichas;
          return `<td class="numero">${c.esFichas ? formateadorNumero.format(fichas) : formateadorMoneda.format(valor)}</td>`;
        }
        const dato = datosMes[c.tipo] || { valor: 0, fichas: 0 };
        return `<td class="numero">${c.esFichas ? formateadorNumero.format(dato.fichas) : formateadorMoneda.format(dato.valor)}</td>`;
      }).join('')}
    </tr>`;
  }).join('');
}

document.getElementById('rd-nacional-dia').addEventListener('change', (e) => {
  cargarRdNacional(granularidadRdNacional, e.target.value);
});
document.getElementById('rd-detalle-compania').addEventListener('change', cargarRdDetalle);
document.getElementById('rd-detalle-dia').addEventListener('change', cargarRdDetalle);
document.querySelectorAll('#rd-detalle-series input').forEach(cb => cb.addEventListener('change', cargarRdDetalle));
document.querySelectorAll('#rd-acumulado-series input').forEach(cb => cb.addEventListener('change', cargarRdAcumuladoMes));
document.querySelectorAll('#rd-acumulado-tipos input').forEach(cb => cb.addEventListener('change', cargarRdAcumuladoMes));
document.getElementById('rd-acumulado-fichas').addEventListener('change', cargarRdAcumuladoMes);
document.getElementById('selector-dia-rd-acumulado').addEventListener('change', cargarRdAcumuladoMes);
document.getElementById('selector-dia-nacional').addEventListener('change', (e) => {
  diaNacional = e.target.value;
  cargarSeguimiento('nacional', granularidadPorObjetivo['nacional'] || 'diario', null, diaNacional);
});
document.getElementById('selector-dia-todas').addEventListener('change', (e) => {
  diaTodas = e.target.value;
  cargarSeguimientoTodasNacional('GENERAL', granularidadTodasNacional, diaTodas);
});

function cargarTodosLosSeguimientos(esEstudio, estudioId) {
  Object.keys(CONFIG_SEGUIMIENTO)
    .filter(objetivo => CONFIG_SEGUIMIENTO[objetivo].esEstudio === esEstudio)
    .forEach(objetivo => cargarSeguimiento(objetivo, granularidadPorObjetivo[objetivo] || 'diario', estudioId, objetivo === 'nacional' ? diaNacional : ''));
}

// Recarga el gráfico correspondiente a un objetivo, respetando la
// granularidad actual — se usa tanto al cambiar Diario/Semanal como al
// cambiar el selector de rango (6 meses / 1 año).
function recargarGraficoPorObjetivo(objetivo, granularidad) {
  if (objetivo === 'rd-acumulado') {
    cargarRdAcumuladoMes();
    return;
  }
  if (objetivo === 'todas') {
    cargarSeguimientoTodasNacional('GENERAL', granularidad, diaTodas);
    return;
  }
  if (objetivo === 'rd-nacional') {
    cargarRdNacional(granularidad, diaRdNacional);
    return;
  }
  if (objetivo === 'rd-detalle') {
    cargarRdDetalle();
    return;
  }
  const config = CONFIG_SEGUIMIENTO[objetivo];
  if (config) cargarSeguimiento(objetivo, granularidad, config.esEstudio ? estudioSeleccionadoActual : null, objetivo === 'nacional' ? diaNacional : '');
}

document.querySelectorAll('.selector-granularidad').forEach(selector => {
  selector.addEventListener('click', (e) => {
    const boton = e.target.closest('.chip-granularidad');
    if (!boton) return;
    selector.querySelectorAll('.chip-granularidad').forEach(b => b.classList.remove('activa'));
    boton.classList.add('activa');
    recargarGraficoPorObjetivo(selector.dataset.objetivo, boton.dataset.granularidad);
  });
});

document.querySelectorAll('.selector-rango').forEach(selector => {
  selector.addEventListener('change', () => {
    const objetivo = selector.dataset.objetivo;
    const selectorGranularidad = document.querySelector(`.selector-granularidad[data-objetivo="${objetivo}"] .chip-granularidad.activa`);
    const granularidad = selectorGranularidad ? selectorGranularidad.dataset.granularidad : (granularidadPorObjetivo[objetivo] || 'diario');
    recargarGraficoPorObjetivo(objetivo, granularidad);
  });
});

// ============================================================
// CÉDULAS DE SENTENCIA / LIQUIDACIONES / EMBARGOS, POR COMPAÑÍA
// (nacional y por estudio — cantidad de fichas por mes, sin selector de
// granularidad porque Pasos Procesales se carga a nivel mensual)
// ============================================================
const CONFIG_PASOS_DETALLE = {
  'nacional-total': { compania: 'TOTAL', esEstudio: false, canvas: 'grafico-pasos-nacional-total' },
};

// Gráfico de pasos procesales DINÁMICO: se usa tanto en "Por Empresa" (según
// la compañía elegida, a nivel nacional) como en "Por Estudio" (según la
// compañía elegida, para el estudio seleccionado) — reemplaza a los 3+4
// gráficos fijos que había antes por compañía.
async function cargarPasosDinamico(idCanvas, compania, estudioId) {
  const filas = await consultarPaginado(() => {
    let q = supabaseClient.from('pasos_mensual_detalle')
      .select('mes, metrica, cantidad_fichas')
      .eq('compania', compania)
      .order('mes', { ascending: true });
    if (estudioId) q = q.eq('estudio_id', estudioId);
    return q;
  });
  const agrupado = {};
  filas.forEach(f => {
    if (!agrupado[f.mes]) agrupado[f.mes] = { sentencia: 0, liquidacion: 0, embargo: 0 };
    if (f.metrica === 'SENTENCIA') agrupado[f.mes].sentencia += Number(f.cantidad_fichas || 0);
    else if (f.metrica === 'LIQUIDACION') agrupado[f.mes].liquidacion += Number(f.cantidad_fichas || 0);
    else if (f.metrica === 'EMBARGO') agrupado[f.mes].embargo += Number(f.cantidad_fichas || 0);
  });
  const meses = Object.keys(agrupado).sort();
  dibujarPasosPorMes(idCanvas, meses,
    meses.map(m => agrupado[m].sentencia), meses.map(m => agrupado[m].liquidacion), meses.map(m => agrupado[m].embargo));
}

async function cargarPasosDetalle(objetivo, estudioId) {
  const config = CONFIG_PASOS_DETALLE[objetivo];
  if (!config) return;
  if (config.esEstudio && !estudioId) return;

  const filas = await consultarPaginado(() => {
    let q = supabaseClient.from('pasos_mensual_detalle')
      .select('mes, metrica, cantidad_fichas')
      .eq('compania', config.compania)
      .order('mes', { ascending: true });
    if (config.esEstudio) q = q.eq('estudio_id', estudioId);
    return q;
  });

  const agrupado = {};
  filas.forEach(f => {
    if (!agrupado[f.mes]) agrupado[f.mes] = { sentencia: 0, liquidacion: 0, embargo: 0 };
    if (f.metrica === 'SENTENCIA') agrupado[f.mes].sentencia += Number(f.cantidad_fichas || 0);
    else if (f.metrica === 'LIQUIDACION') agrupado[f.mes].liquidacion += Number(f.cantidad_fichas || 0);
    else if (f.metrica === 'EMBARGO') agrupado[f.mes].embargo += Number(f.cantidad_fichas || 0);
  });
  const meses = Object.keys(agrupado).sort();
  dibujarPasosPorMes(config.canvas, meses,
    meses.map(m => agrupado[m].sentencia), meses.map(m => agrupado[m].liquidacion), meses.map(m => agrupado[m].embargo));
}

function cargarTodosLosPasosDetalle(esEstudio, estudioId) {
  Object.keys(CONFIG_PASOS_DETALLE)
    .filter(objetivo => CONFIG_PASOS_DETALLE[objetivo].esEstudio === esEstudio)
    .forEach(objetivo => cargarPasosDetalle(objetivo, estudioId));
}


// Después de subir los archivos, el servidor sigue procesando en segundo
// plano. En vez de obligar a refrescar la página a mano, consultamos el
// Historial de Cargas cada 8 segundos hasta ver que terminó (ok o error), y
// ahí actualizamos el dashboard solos.
async function esperarFinalizacionYRefrescar(estadoEl, horaInicioIso, mensajeExito) {
  const maxIntentos = 90; // 90 x 8s = 12 minutos como máximo
  for (let intento = 0; intento < maxIntentos; intento++) {
    await new Promise(r => setTimeout(r, 8000));
    const { data } = await supabaseClient
      .from('cargas_log')
      .select('subido_en, estado, mensaje')
      .gt('subido_en', horaInicioIso)
      .order('subido_en', { ascending: false })
      .limit(5);
    const filaFinal = (data || []).find(f => f.estado === 'ok' || f.estado === 'error');
    if (filaFinal) {
      if (filaFinal.estado === 'ok') {
        estadoEl.textContent = mensajeExito || `Listo: ${filaFinal.mensaje}`;
        estadoEl.className = 'mensaje-estado ok';
        cargarVistaResumen();
        cargarSelectorEstudios();
        cargarVistaEmpresa(companiaSeleccionadaActual);
        cargarRdNacional(granularidadRdNacional, diaRdNacional);
        cargarRdDetalle();
        cargarRdAcumuladoMes();
      } else {
        estadoEl.textContent = `Error: ${filaFinal.mensaje}`;
        estadoEl.className = 'mensaje-estado error';
      }
      cargarLogCargas();
      return;
    }
  }
  estadoEl.textContent = 'Sigue procesando hace rato — revisá el Historial de Cargas o los logs de Render.';
  estadoEl.className = 'mensaje-estado';
  cargarLogCargas();
}

document.getElementById('form-carga').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('carga-estado');
  const boton = document.getElementById('btn-cargar');
  estadoEl.textContent = 'Subiendo los archivos… con archivos grandes puede tardar varios minutos, no cierres esta pestaña.';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('cartera', document.getElementById('archivo-cartera').files[0]);
  formData.append('recupero', document.getElementById('archivo-recupero').files[0]);
  formData.append('juzgados', document.getElementById('archivo-juzgados').files[0]);
  formData.append('abogados', document.getElementById('archivo-abogados').files[0]);
  formData.append('pasos', document.getElementById('archivo-pasos').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/upload`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Archivos recibidos. Procesando en el servidor — esta pantalla se va a actualizar sola cuando termine, no hace falta que la refresques.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — la Matriz ya está actualizada.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-incremental').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('incremental-estado');
  const boton = document.getElementById('btn-incremental');
  estadoEl.textContent = 'Subiendo… puede tardar unos minutos, no cierres esta pestaña.';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const mesElegido = document.getElementById('incremental-mes').value; // 'YYYY-MM-DD'
  const formData = new FormData();
  formData.append('mes', mesElegido);
  formData.append('altas', document.getElementById('incremental-altas').files[0]);
  formData.append('bajas', document.getElementById('incremental-bajas').files[0]);
  formData.append('recupero_mes', document.getElementById('incremental-recupero').files[0]);
  formData.append('pasos_mes', document.getElementById('incremental-pasos').files[0]);
  const archivoJuzgados = document.getElementById('incremental-juzgados').files[0];
  const archivoAbogados = document.getElementById('incremental-abogados').files[0];
  if (archivoJuzgados) formData.append('juzgados', archivoJuzgados);
  if (archivoAbogados) formData.append('abogados', archivoAbogados);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/upload-incremental`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Archivos recibidos. Procesando en el servidor — esta pantalla se va a actualizar sola cuando termine, no hace falta que la refresques.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — la Matriz ya está actualizada.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-backfill-cancelados').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('backfill-cancelados-estado');
  const boton = document.getElementById('btn-backfill-cancelados');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('archivo', document.getElementById('backfill-cancelados-archivo').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/backfill-cancelados`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — las causas indicadas ya están dadas de baja.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-ultimo-paso').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('ultimo-paso-estado');
  const boton = document.getElementById('btn-ultimo-paso');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  Array.from(document.getElementById('ultimo-paso-archivos').files).forEach(f => formData.append('archivos', f));

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/cargar-ultimo-paso`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — el último paso procesal de cada causa quedó cargado.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-backfill-estudio').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('backfill-estudio-estado');
  const boton = document.getElementById('btn-backfill-estudio');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('archivo', document.getElementById('backfill-estudio-archivo').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/backfill-estudio`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — el estudio de esas fichas ya está corregido.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-backfill-compania').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('backfill-estado');
  const boton = document.getElementById('btn-backfill-compania');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('archivo', document.getElementById('backfill-archivo').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/backfill-compania`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — la Compañía ya está actualizada. Revisá "Por Empresa".');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-recupero-diario').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('rd-estado');
  const boton = document.getElementById('btn-recupero-diario');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('archivo', document.getElementById('rd-archivo').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/upload-recupero-diario`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — el Recupero del día ya está cargado.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

document.getElementById('form-pasos-historico').addEventListener('submit', async (e) => {
  e.preventDefault();
  const estadoEl = document.getElementById('pasos-historico-estado');
  const boton = document.getElementById('btn-pasos-historico');
  estadoEl.textContent = 'Subiendo…';
  estadoEl.className = 'mensaje-estado';
  boton.disabled = true;
  const horaInicio = new Date().toISOString();

  const { data: { session } } = await supabaseClient.auth.getSession();
  const formData = new FormData();
  formData.append('mes', document.getElementById('pasos-historico-mes').value);
  formData.append('pasos_mes', document.getElementById('pasos-historico-archivo').files[0]);

  try {
    const respuesta = await fetch(`${CONFIG.BACKEND_URL}/upload-pasos-historico`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
      body: formData,
    });
    const resultado = await respuesta.json();
    if (!respuesta.ok) throw new Error(resultado.detail || 'Error desconocido');

    estadoEl.textContent = 'Procesando… esta pantalla se va a actualizar sola cuando termine.';
    estadoEl.className = 'mensaje-estado ok';
    cargarLogCargas();
    esperarFinalizacionYRefrescar(estadoEl, horaInicio, 'Listo — Pasos Procesales de ese mes ya está cargado.');
  } catch (err) {
    estadoEl.textContent = `Error: ${err.message}`;
    estadoEl.className = 'mensaje-estado error';
  } finally {
    boton.disabled = false;
  }
});

async function cargarLogCargas() {
  const { data: log } = await supabaseClient
    .from('cargas_log')
    .select('subido_en, subido_por, estado, mensaje')
    .order('subido_en', { ascending: false })
    .limit(20);
  const filasHtml = (log || []).map(f => `
    <tr>
      <td>${new Date(f.subido_en).toLocaleString('es-AR')}</td>
      <td>${esc(f.subido_por)}</td>
      <td>${esc(f.estado)}</td>
      <td>${esc(f.mensaje)}</td>
    </tr>`).join('');
  document.querySelector('#tabla-log tbody').innerHTML = filasHtml;
  const tablaIncremental = document.querySelector('#tabla-log-incremental tbody');
  if (tablaIncremental) tablaIncremental.innerHTML = filasHtml;
}

// ============================================================
// HELPERS DE GRÁFICOS (Chart.js)
// ============================================================
function destruirSiExiste(id) {
  if (graficos[id]) { graficos[id].destroy(); delete graficos[id]; }
}

function dibujarLinea(id, etiquetas, series) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  graficos[id] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: etiquetas,
      datasets: series.map(s => ({
        label: s.etiqueta, data: s.datos, borderColor: s.color, backgroundColor: s.color + '22',
        tension: 0.25, fill: series.length === 1, pointRadius: 2,
      })),
    },
    options: { responsive: true, plugins: { legend: { display: series.length > 1 } } },
  });
}

// Gráfico combinado: montos en $ (línea, eje izquierdo) + cantidad de fichas
// (barras, eje derecho) — para mostrar cuántas causas componen cada monto.
function dibujarLineaConFichas(id, etiquetas, lineas, datosFichas) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  const datasets = [
    ...lineas.map(s => ({
      type: 'line', label: s.etiqueta, data: s.datos, borderColor: s.color,
      backgroundColor: s.color + '22', tension: 0.25, fill: lineas.length === 1,
      pointRadius: 2, yAxisID: 'y',
    })),
    {
      type: 'bar', label: 'Cantidad de fichas', data: datosFichas,
      backgroundColor: 'rgba(37, 64, 74, 0.18)', yAxisID: 'y1', order: 99,
    },
  ];
  graficos[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: etiquetas, datasets },
    options: {
      responsive: true,
      plugins: { legend: { display: true } },
      scales: {
        y: { position: 'left', title: { display: true, text: 'Monto ($)' } },
        y1: { position: 'right', title: { display: true, text: 'Cantidad de fichas' }, grid: { drawOnChartArea: false } },
      },
    },
  });
}

// Gráfico combinado con 2 líneas (judicial/extrajudicial, eje izquierdo en $)
// y 2 barras (cantidad de fichas judicial/extrajudicial, eje derecho) — para
// diferenciar completamente ambos circuitos en un mismo gráfico.
function dibujarSeguimientoJudExtra(id, etiquetas, valorJudicial, valorExtrajudicial, fichasJudicial, fichasExtrajudicial, sufijo) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  const valorTotal = etiquetas.map((_, i) => Number(valorJudicial[i] || 0) + Number(valorExtrajudicial[i] || 0));
  const fichasTotal = etiquetas.map((_, i) => Number(fichasJudicial[i] || 0) + Number(fichasExtrajudicial[i] || 0));
  const datasets = [
    {
      type: 'line', label: 'Total' + (sufijo || ''), data: valorTotal, borderColor: COLOR_BRONCE,
      backgroundColor: COLOR_BRONCE + '22', tension: 0.25, pointRadius: 2, yAxisID: 'y', borderWidth: 2.5,
    },
    {
      type: 'line', label: 'Judicial' + (sufijo || ''), data: valorJudicial, borderColor: COLOR_JUDICIAL,
      backgroundColor: COLOR_JUDICIAL + '22', tension: 0.25, pointRadius: 2, yAxisID: 'y',
    },
    {
      type: 'line', label: 'Extrajudicial' + (sufijo || ''), data: valorExtrajudicial, borderColor: COLOR_EXTRAJUDICIAL,
      backgroundColor: COLOR_EXTRAJUDICIAL + '22', tension: 0.25, pointRadius: 2, yAxisID: 'y',
    },
    {
      type: 'bar', label: 'Fichas total', data: fichasTotal,
      backgroundColor: COLOR_BRONCE + '33', yAxisID: 'y1', order: 98,
    },
    {
      type: 'bar', label: 'Fichas judicial', data: fichasJudicial,
      backgroundColor: COLOR_JUDICIAL + '33', yAxisID: 'y1', order: 99,
    },
    {
      type: 'bar', label: 'Fichas extrajudicial', data: fichasExtrajudicial,
      backgroundColor: COLOR_EXTRAJUDICIAL + '33', yAxisID: 'y1', order: 99,
    },
  ];
  graficos[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: etiquetas, datasets },
    options: {
      responsive: true,
      plugins: { legend: { display: true } },
      scales: {
        x: { ticks: { autoSkip: true, maxTicksLimit: 50, maxRotation: 60, minRotation: 45 } },
        y: { position: 'left', title: { display: true, text: 'Monto ($)' } },
        y1: { position: 'right', title: { display: true, text: 'Cantidad de fichas' }, grid: { drawOnChartArea: false } },
      },
    },
  });
}

// Versión genérica de dibujarSeguimientoJudExtra: en vez de 2 series fijas
// (judicial/extrajudicial), recibe un array de líneas y un array de barras
// — se usa para el desglose por compañía (CFN/Megatone/Confina), que son 3
// series en vez de 2.
// lineas / barras: [{ etiqueta, datos, color }]
function dibujarMultiSeguimiento(id, etiquetas, lineas, barras) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  const datasets = [
    ...lineas.map(l => ({
      type: 'line', label: l.etiqueta, data: l.datos, borderColor: l.color,
      backgroundColor: l.color + '22', tension: 0.25, pointRadius: 2, yAxisID: 'y',
    })),
    ...barras.map(b => ({
      type: 'bar', label: b.etiqueta, data: b.datos, backgroundColor: b.color + '33', yAxisID: 'y1', order: 99,
    })),
  ];
  graficos[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: etiquetas, datasets },
    options: {
      responsive: true,
      plugins: { legend: { display: true } },
      scales: {
        x: { ticks: { autoSkip: true, maxTicksLimit: 50, maxRotation: 60, minRotation: 45 } },
        y: { position: 'left', title: { display: true, text: 'Monto ($)' } },
        y1: { position: 'right', title: { display: true, text: 'Cantidad de fichas' }, grid: { drawOnChartArea: false } },
      },
    },
  });
}

// Gráfico de las 3 métricas de Pasos Procesales (cédulas de sentencia,
// liquidaciones, embargos) por mes — todas son "cantidad de fichas", así que
// van en un solo eje, sin necesitar el doble eje que sí usan los de Recupero.
function dibujarPasosPorMes(id, etiquetas, sentencia, liquidacion, embargo) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  graficos[id] = new Chart(ctx, {
    type: 'line',
    data: {
      labels: etiquetas,
      datasets: [
        { label: 'Cédulas de sentencia', data: sentencia, borderColor: COLOR_TINTA, backgroundColor: COLOR_TINTA + '22', tension: 0.25, pointRadius: 2 },
        { label: 'Liquidaciones', data: liquidacion, borderColor: COLOR_VERDE, backgroundColor: COLOR_VERDE + '22', tension: 0.25, pointRadius: 2 },
        { label: 'Embargos', data: embargo, borderColor: COLOR_BRONCE, backgroundColor: COLOR_BRONCE + '22', tension: 0.25, pointRadius: 2 },
      ],
    },
    options: {
      responsive: true,
      plugins: { legend: { display: true } },
      scales: { y: { title: { display: true, text: 'Cantidad de fichas' } } },
    },
  });
}

function dibujarBarras(id, etiquetas, datos, color, extra) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  const datasets = [{ label: 'Valor', data: datos, backgroundColor: color }];
  if (extra) datasets.push({ label: extra.etiqueta2, data: extra.datos2, backgroundColor: extra.color2 });
  graficos[id] = new Chart(ctx, {
    type: 'bar',
    data: { labels: etiquetas, datasets },
    options: { responsive: true, plugins: { legend: { display: !!extra } } },
  });
}

// Genera una paleta de colores distinguibles para tortas con muchas
// porciones (hasta 25 estudios).
function generarPaletaColores(cantidad) {
  const colores = [];
  for (let i = 0; i < Math.max(cantidad, 1); i++) {
    colores.push(`hsl(${Math.round((360 / Math.max(cantidad, 1)) * i)}, 55%, 45%)`);
  }
  return colores;
}

// Torta "Recupero del último mes cerrado" — por estudio (25 porciones) o
// por empresa (3 porciones: CFN/Megatone/Confina), con checkbox para elegir
// Total / Judicial / Extrajudicial.
async function cargarTortaEstudios() {
  const modo = document.getElementById('torta-estudios-modo').value;
  const tipoElegido = document.querySelector('#torta-estudios-tipos input:checked')?.value || 'combinado';

  const { data: mesesData } = await supabaseClient.from('matriz_mensual').select('mes').order('mes', { ascending: false }).limit(1);
  const ultimoMes = mesesData && mesesData.length ? mesesData[0].mes : null;
  if (!ultimoMes) { dibujarTorta('grafico-barras-estudios', [], [], []); return; }

  if (modo === 'estudio') {
    if (tipoElegido === 'combinado') {
      const { data: filas } = await supabaseClient.from('base_gral').select('valor, estudios(nombre)').eq('parametro', 'RECUPERO ULT.MES CERRADO');
      const filtradas = (filas || []).filter(f => Number(f.valor) > 0).sort((a, b) => b.valor - a.valor);
      dibujarTorta('grafico-barras-estudios', filtradas.map(f => f.estudios.nombre), filtradas.map(f => Number(f.valor)), generarPaletaColores(filtradas.length));
    } else {
      const parametro = tipoElegido === 'JUDICIAL' ? 'RECUPERO JUDICIAL' : 'RECUPERO EXTRA';
      const { data: filas } = await supabaseClient.from('matriz_mensual').select('valor, estudios(nombre)').eq('parametro', parametro).eq('mes', ultimoMes);
      const filtradas = (filas || []).filter(f => Number(f.valor) > 0).sort((a, b) => b.valor - a.valor);
      dibujarTorta('grafico-barras-estudios', filtradas.map(f => f.estudios.nombre), filtradas.map(f => Number(f.valor)), generarPaletaColores(filtradas.length));
    }
  } else {
    const parametros = tipoElegido === 'combinado'
      ? ['RECUPERO CFN', 'RECUPERO EM', 'RECUPERO CONFINA']
      : tipoElegido === 'JUDICIAL'
        ? ['RECUPERO CFN JUD.', 'RECUPERO EM JUD.', 'RECUPERO CONFINA JUD.']
        : ['RECUPERO CFN EXT.', 'RECUPERO EM EXT.', 'RECUPERO CONFINA EXT.'];
    const { data: filas } = await supabaseClient.from('matriz_mensual').select('parametro, valor').in('parametro', parametros).eq('mes', ultimoMes);
    const sumas = {};
    (filas || []).forEach(f => { sumas[f.parametro] = (sumas[f.parametro] || 0) + Number(f.valor); });
    const nombres = ['CFN', 'Electrónica Megatone', 'Confina'];
    dibujarTorta('grafico-barras-estudios', nombres, parametros.map(p => sumas[p] || 0), [COLOR_CFN, COLOR_EM, COLOR_CONFINA]);
  }
}

document.getElementById('torta-estudios-modo').addEventListener('change', cargarTortaEstudios);
document.querySelectorAll('#torta-estudios-tipos input').forEach(cb => {
  cb.addEventListener('change', (e) => {
    if (e.target.checked) {
      document.querySelectorAll('#torta-estudios-tipos input').forEach(otro => { if (otro !== e.target) otro.checked = false; });
    } else {
      e.target.checked = true; // siempre tiene que quedar uno tildado
    }
    cargarTortaEstudios();
  });
});

function dibujarTorta(id, etiquetas, datos, colores) {
  destruirSiExiste(id);
  const ctx = document.getElementById(id);
  graficos[id] = new Chart(ctx, {
    type: 'doughnut',
    data: { labels: etiquetas, datasets: [{ data: datos, backgroundColor: colores }] },
    options: { responsive: true },
  });
}

// ============================================================
// EXPORTAR INFORME COMPLETO A PDF
// ============================================================

// Dibuja un gráfico "fuera de pantalla" (no se ve en la página) solo para
// capturarlo como imagen y meterlo en el PDF. Se destruye apenas se usa.
async function renderizarGraficoParaPDF(tipo, etiquetas, datasets) {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 380;
  const chart = new Chart(canvas, {
    type: tipo,
    data: {
      labels: etiquetas,
      datasets: datasets.map(d => ({ tension: 0.25, pointRadius: 0, borderWidth: 2, ...d })),
    },
    options: { responsive: false, animation: false, plugins: { legend: { display: datasets.length > 1 } } },
  });
  await new Promise(r => setTimeout(r, 60));
  const imagen = canvas.toDataURL('image/png');
  chart.destroy();
  return imagen;
}

document.getElementById('btn-exportar-pdf').addEventListener('click', async () => {
  const boton = document.getElementById('btn-exportar-pdf');
  boton.disabled = true;
  const textoOriginal = boton.textContent;
  boton.textContent = 'Generando PDF… puede tardar un minuto';

  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const anchoPagina = doc.internal.pageSize.getWidth();
    const margen = 40;
    const anchoUtil = anchoPagina - margen * 2;

    // ---- Traer todos los datos necesarios ----
    const { data: estudios } = await supabaseClient.from('estudios').select('id, nombre').order('nombre');
    const base = await consultarPaginado(() => supabaseClient.from('base_gral').select('parametro, valor, estudios(nombre)'));
    const matrizCompleta = await consultarPaginado(() => supabaseClient.from('matriz_mensual').select('mes, parametro, valor, estudio_id'));

    const suma = (param) => base.filter(f => f.parametro === param).reduce((a, f) => a + Number(f.valor), 0);

    // ---- Página 1: Resumen General ----
    doc.setFontSize(18);
    doc.text('Matriz de Recupero — Informe General', margen, 50);
    doc.setFontSize(9);
    doc.setTextColor(120);
    doc.text(`Generado: ${new Date().toLocaleString('es-AR')}`, margen, 66);
    doc.setTextColor(0);

    doc.setFontSize(11);
    let y = 95;
    [
      ['Recupero últ. mes (nacional)', formateadorMoneda.format(suma('RECUPERO ULT.MES CERRADO'))],
      ['Causas en gestión', formateadorNumero.format(suma('EN GESTIÓN'))],
      ['Causas iniciadas', formateadorNumero.format(suma('INICIADAS'))],
      ['Con embargo', formateadorNumero.format(suma('CON EMBARGO HABERES'))],
    ].forEach(([etq, val]) => { doc.text(`${etq}: ${val}`, margen, y); y += 16; });

    const porMesNacional = {};
    matrizCompleta.filter(f => f.parametro === 'RECUPERO').forEach(f => {
      porMesNacional[f.mes] = (porMesNacional[f.mes] || 0) + Number(f.valor);
    });
    const mesesNacional = Object.keys(porMesNacional).sort();
    if (mesesNacional.length) {
      const imgNacional = await renderizarGraficoParaPDF('line', mesesNacional, [
        { label: 'Recupero total', data: mesesNacional.map(m => porMesNacional[m]), borderColor: COLOR_BRONCE, backgroundColor: COLOR_BRONCE + '22', fill: true },
      ]);
      doc.addImage(imgNacional, 'PNG', margen, y + 8, anchoUtil, 200);
      y += 220;
    }

    const porEstudioBase = {};
    base.forEach(f => {
      const nombre = f.estudios.nombre;
      porEstudioBase[nombre] = porEstudioBase[nombre] || {};
      porEstudioBase[nombre][f.parametro] = Number(f.valor);
    });
    const filasTabla = Object.entries(porEstudioBase)
      .sort((a, b) => (b[1]['RECUPERO ULT.MES CERRADO'] || 0) - (a[1]['RECUPERO ULT.MES CERRADO'] || 0))
      .map(([nombre, v]) => [
        nombre,
        formateadorMoneda.format(v['RECUPERO ULT.MES CERRADO'] || 0),
        formateadorNumero.format(v['EN GESTIÓN'] || 0),
        formateadorNumero.format(v['INICIADAS'] || 0),
        formateadorNumero.format(v['CON EMBARGO HABERES'] || 0),
      ]);
    doc.autoTable({
      startY: y,
      head: [['Estudio', 'Recupero últ. mes', 'En gestión', 'Iniciadas', 'Con embargo']],
      body: filasTabla,
      margin: { left: margen, right: margen },
      styles: { fontSize: 8 },
      headStyles: { fillColor: [37, 64, 74] },
    });

    // ---- Una página por estudio ----
    for (const est of estudios) {
      doc.addPage();
      const filasEst = matrizCompleta.filter(f => f.estudio_id === est.id);
      const mesesEst = [...new Set(filasEst.map(f => f.mes))].sort();
      const porParam = (p) => mesesEst.map(m => Number((filasEst.find(f => f.mes === m && f.parametro === p) || {}).valor || 0));

      doc.setFontSize(16);
      doc.text(est.nombre, margen, 50);

      let yEst = 75;
      if (mesesEst.length) {
        const imgEstudio = await renderizarGraficoParaPDF('line', mesesEst, [
          { label: 'Total', data: porParam('RECUPERO'), borderColor: COLOR_BRONCE },
          { label: 'Judicial', data: porParam('RECUPERO JUDICIAL'), borderColor: COLOR_TINTA },
          { label: 'Extrajudicial', data: porParam('RECUPERO EXTRA'), borderColor: COLOR_VERDE },
        ]);
        doc.addImage(imgEstudio, 'PNG', margen, yEst, anchoUtil, 190);
        yEst += 205;
      } else {
        doc.setFontSize(10);
        doc.text('Sin datos mensuales cargados para este estudio.', margen, yEst);
        yEst += 20;
      }

      const datosBase = porEstudioBase[est.nombre] || {};
      doc.setFontSize(10);
      [
        ['En gestión', datosBase['EN GESTIÓN']], ['Iniciadas', datosBase['INICIADAS']],
        ['Con embargo', datosBase['CON EMBARGO HABERES']], ['Contraparte', datosBase['CONTRAPARTE']],
        ['5 años sin pagos', datosBase['5 AÑOS SIN PAGOS']],
      ].forEach(([etq, val]) => {
        doc.text(`${etq}: ${formateadorNumero.format(val || 0)}`, margen, yEst);
        yEst += 15;
      });
    }

    doc.save(`matriz-recupero-${new Date().toISOString().slice(0, 10)}.pdf`);
  } catch (err) {
    console.error(err);
    alert('Error generando el PDF: ' + err.message);
  } finally {
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }
});

// Los gráficos dentro de un <details> pueden quedar mal dimensionados si se
// dibujaron mientras estaba cerrado — al reabrir, le pedimos a Chart.js que
// vuelva a calcular el tamaño.
document.querySelectorAll('details.desplegable').forEach(detalle => {
  detalle.addEventListener('toggle', () => {
    if (!detalle.open) return;
    const canvas = detalle.querySelector('canvas');
    if (canvas && graficos[canvas.id]) graficos[canvas.id].resize();
  });
});


// ============================================================
// VISTA: OKR DICIEMBRE (meta +30% de recaudacion, por sector)
// ============================================================
document.getElementById('okr-mes').addEventListener('change', cargarVistaOkr);
document.querySelector('[data-vista="okr"]').addEventListener('click', cargarVistaOkr);

function fechaCortaOkr(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}`;
}

async function cargarVistaOkr() {
  const mes = document.getElementById('okr-mes').value;
  const [sect, diario] = await Promise.all([
    supabaseClient.rpc('okr_diciembre_sectores', { p_mes: mes }),
    supabaseClient.rpc('okr_diciembre_diario', { p_mes: mes }),
  ]);
  if (sect.error || diario.error) {
    document.getElementById('okr-kpis').innerHTML = `<p class="ayuda">No se pudo cargar el seguimiento: ${esc((sect.error || diario.error).message)}</p>`;
    return;
  }
  const filas = sect.data || [];
  const suma = (campo, lista = filas) => lista.reduce((t, f) => t + (Number(f[campo]) || 0), 0);
  const ultima = filas.length ? filas[0].ultima_fecha : null;
  document.getElementById('okr-ultima').textContent = ultima ? fechaCortaOkr(ultima) : 'sin datos del mes todavía';

  const meta = suma('meta'), acum = suma('acumulado'), esperado = suma('esperado_a_la_fecha');
  const hayEsperado = ultima && esperado > 0;
  const dif = acum - esperado;
  document.getElementById('okr-kpis').innerHTML = [
    { etiqueta: 'Meta del mes (130% del promedio)', valor: formateadorMoneda.format(meta), moneda: true },
    { etiqueta: 'Recaudado en el mes', valor: formateadorMoneda.format(acum), moneda: true, sub: meta ? subPct(acum, meta, 'de la meta') : '' },
    { etiqueta: 'Esperado a la fecha', valor: hayEsperado ? formateadorMoneda.format(esperado) : '—', moneda: true },
    { etiqueta: 'Diferencia contra lo esperado', valor: hayEsperado ? formateadorMoneda.format(dif) : '—', moneda: true },
    { etiqueta: 'Falta para la meta', valor: formateadorMoneda.format(Math.max(meta - acum, 0)), moneda: true },
    { etiqueta: 'Judicial (acumulado del mes)', valor: formateadorMoneda.format(suma('judicial')), moneda: true },
    { etiqueta: 'Extrajudicial (acumulado del mes)', valor: formateadorMoneda.format(suma('extrajudicial')), moneda: true },
  ].map(tarjetaKpiHtml).join('');

  dibujarOkrDiario(diario.data || []);
  dibujarOkrSectores(filas);
  dibujarTablaOkr(filas);
}

function dibujarOkrDiario(filas) {
  destruirSiExiste('grafico-okr-diario');
  const aM = v => (v == null ? null : Number(v) / 1e6);
  const meta = filas.length ? aM(filas[0].meta_total) : 0;
  graficos['grafico-okr-diario'] = new Chart(document.getElementById('grafico-okr-diario'), {
    type: 'line',
    data: {
      labels: filas.map(f => fechaCortaOkr(f.fecha)),
      datasets: [
        { label: 'Recaudado (acumulado)', data: filas.map(f => aM(f.acumulado)), borderColor: COLOR_TINTA, backgroundColor: COLOR_TINTA + '22', tension: 0.2, pointRadius: 2, fill: true, spanGaps: false },
        { label: 'Esperado (curva del diciembre anterior)', data: filas.map(f => aM(f.esperado)), borderColor: COLOR_EXTRAJUDICIAL, borderDash: [6, 4], pointRadius: 0, tension: 0.2 },
        { label: 'Meta del mes', data: filas.map(() => meta), borderColor: COLOR_VERDE, borderDash: [2, 3], pointRadius: 0 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      scales: { y: { beginAtZero: true, title: { display: true, text: 'Millones de $' } } },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.y == null ? '—' : formateadorMoneda.format(c.parsed.y * 1e6)}` } } },
    },
  });
}

// Sectores que se muestran por separado en el resumen del OKR; el resto del pais se agrupa.
const OKR_SECTORES_RESUMEN = [
  ['Santa Fe', 'Santa Fe'], ['Entre Ríos', 'Entre Ríos'], ['Mendoza', 'Mendoza'], ['Córdoba', 'Córdoba'], ['Buenos Aires', 'Buenos Aires'], ['Multiprovincias', 'Multiprovincias'],
  ['Solo Centro de Contacto (extrajudicial)', 'Estudios solo extrajudiciales'],
  ['Judicial sin sector (estudios sin rol judicial)', 'Judicial sin sector'],
];
function okrFilasResumen(filas) {
  const principales = OKR_SECTORES_RESUMEN.map(([clave, etiqueta]) => {
    const f = filas.find(x => x.sector === clave);
    return f ? { ...f, sector: etiqueta } : null;
  }).filter(Boolean);
  const claves = new Set(OKR_SECTORES_RESUMEN.map(([c]) => c));
  const resto = filas.filter(f => !claves.has(f.sector));
  const s = campo => resto.reduce((t, f) => t + (Number(f[campo]) || 0), 0);
  const restoFila = resto.length ? {
    sector: 'Resto del país (judicial y extrajudicial)', grupo: 'Resto del país', orden: 50,
    base_promedio: s('base_promedio'), meta: s('meta'), acumulado: s('acumulado'),
    esperado_a_la_fecha: resto.some(f => f.esperado_a_la_fecha != null) ? s('esperado_a_la_fecha') : null,
    judicial: s('judicial'), extrajudicial: s('extrajudicial'), ultima_fecha: resto[0].ultima_fecha,
  } : null;
  return { principales, restoFila };
}

function dibujarOkrSectores(filasTodas) {
  destruirSiExiste('grafico-okr-sectores');
  const conMeta = okrFilasResumen(filasTodas).principales.filter(f => Number(f.meta) > 0);
  const pct = (v, m) => (m ? Math.round(Number(v) / m * 1000) / 10 : 0);
  document.getElementById('okr-sectores-caja').style.height = `${Math.max(260, conMeta.length * 40 + 90)}px`;
  graficos['grafico-okr-sectores'] = new Chart(document.getElementById('grafico-okr-sectores'), {
    type: 'bar',
    data: {
      labels: conMeta.map(f => f.sector),
      datasets: [
        { label: 'Avance real (% de la meta)', data: conMeta.map(f => pct(f.acumulado, Number(f.meta))), backgroundColor: COLOR_TINTA, maxBarThickness: 16 },
        { label: 'Esperado a la fecha (%)', data: conMeta.map(f => pct(f.esperado_a_la_fecha, Number(f.meta))), backgroundColor: COLOR_EXTRAJUDICIAL, maxBarThickness: 16 },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false, indexAxis: 'y',
      scales: { x: { beginAtZero: true, suggestedMax: 100, title: { display: true, text: '% de la meta del mes' } }, y: { ticks: { autoSkip: false } } },
      plugins: { tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.parsed.x.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` } } },
    },
  });
}

function dibujarTablaOkr(filas) {
  const m = v => formateadorMoneda.format(Number(v) || 0);
  const pctTxt = (a, b) => (Number(b) > 0 ? (Number(a) / Number(b) * 100).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '—');
  const hayEsp = filas.some(f => f.esperado_a_la_fecha != null);
  const celdaDif = (acum, esp) => {
    if (!hayEsp || esp == null) return '<td class="numero">—</td>';
    const d = Number(acum) - Number(esp);
    return `<td class="numero ${d < 0 ? 'okr-neg' : 'okr-pos'}">${m(d)}</td>`;
  };
  const fila = (f, clase = '', nombre = f.sector) => `
    <tr class="${clase}">
      <td>${esc(nombre)}</td><td class="numero">${m(f.base_promedio)}</td><td class="numero">${m(f.meta)}</td><td class="numero">${m(f.acumulado)}</td>
      <td class="numero">${pctTxt(f.acumulado, f.meta)}</td><td class="numero">${f.esperado_a_la_fecha != null ? m(f.esperado_a_la_fecha) : '—'}</td>
      ${celdaDif(f.acumulado, f.esperado_a_la_fecha)}
      <td class="numero">${m(f.judicial)}</td><td class="numero">${m(f.extrajudicial)}</td>
    </tr>`;
  const agrupar = lista => ({
    base_promedio: lista.reduce((t, f) => t + Number(f.base_promedio), 0),
    meta: lista.reduce((t, f) => t + Number(f.meta), 0),
    acumulado: lista.reduce((t, f) => t + Number(f.acumulado), 0),
    esperado_a_la_fecha: hayEsp ? lista.reduce((t, f) => t + Number(f.esperado_a_la_fecha || 0), 0) : null,
    judicial: lista.reduce((t, f) => t + Number(f.judicial), 0),
    extrajudicial: lista.reduce((t, f) => t + Number(f.extrajudicial), 0),
  });
  const { principales, restoFila } = okrFilasResumen(filas);
  let html = principales.map(f => fila(f)).join('');
  if (restoFila) html += fila(restoFila, 'okr-subtotal');
  html += fila(agrupar(filas), 'okr-total', 'TOTAL EMPRESA');
  document.querySelector('#tabla-okr tbody').innerHTML = html;
}

iniciarApp();
