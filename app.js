'use strict';

/* ============================ Helpers ============================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const fmtBRL = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number.isFinite(n) ? n : 0);
const fmtPct = n => (Number.isFinite(n) ? n : 0).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + '%';
const fmtNum = n => (Number.isFinite(n) ? n : 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Currency mask: keep digits, treat as cents
function parseCurrency(str) {
  const d = String(str).replace(/\D/g, '');
  return d ? parseInt(d, 10) / 100 : 0;
}
function parseNumber(str) {
  const s = String(str).replace(/\./g, '').replace(',', '.').replace(/[^\d.]/g, '');
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : 0;
}

/* ============================ Info texts ============================ */
const INFO = {
  valorInicial: 'O montante que você já possui hoje e serve como ponto de partida da simulação.',
  taxa: 'A taxa de juros aplicada. Escolha ao lado se ela é anual, mensal, diária, trimestral ou semanal.',
  duracao: 'Por quanto tempo o dinheiro ficará investido. Defina ao lado se está em anos ou meses.',
  deposito: 'Valor que você adiciona ao investimento todo mês, no início ou no fim do mês.',
  tipoAno: 'Convenção de dias por ano usada para converter taxas diárias (360 ou 365 dias).',
  capitalizacao: 'Com que frequência os juros são incorporados ao saldo (juros sobre juros).',
};

/* ============================ Toast / tooltip ============================ */
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.hidden = true), 2200);
}
function showInfo(key) {
  $('#tipText').textContent = INFO[key] || '';
  $('#tipPop').hidden = false;
  $('#tipBackdrop').hidden = false;
}
function hideInfo() { $('#tipPop').hidden = true; $('#tipBackdrop').hidden = true; }
$('#tipClose').addEventListener('click', hideInfo);
$('#tipBackdrop').addEventListener('click', hideInfo);

/* ============================ Currency inputs ============================ */
function bindCurrency(el) {
  const format = () => { el.value = fmtBRL(parseCurrency(el.value)); };
  el.addEventListener('input', () => {
    const caretEnd = el.selectionStart === el.value.length;
    el.value = fmtBRL(parseCurrency(el.value));
    if (caretEnd) el.setSelectionRange(el.value.length, el.value.length);
    scheduleCalc();
  });
  el.addEventListener('blur', format);
}
$$('.cur').forEach(bindCurrency);

// Percent: position the % sign right after the typed number
function updatePctSuffix() {
  const el = $('#taxa');
  const cs = getComputedStyle(el);
  const cv = document.createElement('canvas').getContext('2d');
  cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const w = cv.measureText(el.value || '0').width;
  el.closest('.field').style.setProperty('--pctw', `${Math.min(w, 120)}px`);
}
$('#taxa').addEventListener('input', () => { updatePctSuffix(); scheduleCalc(); });

/* ============================ Calculation engine ============================ */
function basicMonthlyRate(ratePct, unit) {
  const r = ratePct / 100;
  switch (unit) {
    case 'anual': return r / 12;
    case 'mensal': return r;
    case 'trimestral': return r / 3;
    case 'semanal': return r * 30 / 7;   // 30-day month
    case 'diario': return r * 30;         // 30-day month
    default: return r / 12;
  }
}

function nominalAnnual(ratePct, unit, daysYear) {
  const r = ratePct / 100;
  switch (unit) {
    case 'anual': return r;
    case 'mensal': return r * 12;
    case 'trimestral': return r * 4;
    case 'semanal': return r * (daysYear / 7);
    case 'diario': return r * daysYear;
    default: return r;
  }
}

const FREQ_MONTHS = { anual: 12, semestral: 6, trimestral: 3, mensal: 1 };
const FREQ_PER_MONTH = { semanal: 30 / 7, quinzenal: 2 };

function readFlow(el) {
  const limited = $('.flow-limit', el)?.checked;
  return {
    freq: $('.flow-freq', el)?.value || 'mensal',
    timing: $('.flow-timing', el)?.value || 'inicio',
    type: $('.flow-type', el)?.value || 'fixo',
    value: parseCurrency($('.flow-value', el)?.value || 0),
    limited,
    start: limited ? Math.max(1, parseNumber($('.flow-start', el)?.value || 1)) : 1,
    end: limited ? parseNumber($('.flow-end', el)?.value || 0) : Infinity,
  };
}

function flowAmountForMonth(f, m, months) {
  if (m < f.start || m > f.end) return 0;
  if (FREQ_PER_MONTH[f.freq]) return f.value * FREQ_PER_MONTH[f.freq];
  const iv = FREQ_MONTHS[f.freq] || 1;
  return (m % iv === 0) ? f.value : 0;
}

function calculate() {
  const mode = document.body.dataset.mode;
  const initial = parseCurrency($('#valorInicial').value);
  const ratePct = parseNumber($('#taxa').value);
  const rateUnit = $('#taxaUnidade').value;
  const dur = Math.max(0, parseNumber($('#duracao').value));
  const durUnit = $('#duracaoUnidade').value;
  const months = Math.round(durUnit === 'anos' ? dur * 12 : dur);

  let mr; // effective monthly rate
  let deposits = [];
  let withdrawals = [];

  if (mode === 'basico') {
    mr = basicMonthlyRate(ratePct, rateUnit);
    const dep = parseCurrency($('#depositoMensal').value);
    if (dep > 0) deposits.push({ freq: 'mensal', timing: $('#depositoTiming').value, type: 'fixo', value: dep, start: 1, end: Infinity });
  } else {
    const daysYear = parseInt($('#tipoAno').value, 10);
    const cap = parseInt($('#capitalizacao').value, 10);
    const periodic = nominalAnnual(ratePct, rateUnit, daysYear) / cap;
    mr = Math.pow(1 + periodic, cap / 12) - 1; // convert to effective monthly
    deposits = $$('#depositosList .flow').map(readFlow);
    withdrawals = $$('#saquesList .flow').map(readFlow);
  }

  // Monthly simulation
  let balance = initial;
  let totalDep = 0, totalWit = 0;
  const series = [{ m: 0, balance, invested: initial, interest: 0, dep: 0, wit: 0 }];

  for (let m = 1; m <= months; m++) {
    let monthDep = 0, monthWit = 0;

    // deposits at start of month
    for (const f of deposits) {
      if (f.timing === 'inicio') { const a = flowAmountForMonth(f, m, months); balance += a; monthDep += a; }
    }

    const before = balance;
    balance *= (1 + mr);
    const interest = balance - before;

    // deposits at end of month
    for (const f of deposits) {
      if (f.timing !== 'inicio') { const a = flowAmountForMonth(f, m, months); balance += a; monthDep += a; }
    }
    // withdrawals at end of month
    for (const f of withdrawals) {
      let a = flowAmountForMonth(f, m, months);
      if (f.type === 'percentual') a = balance * (f.value / 100) * (FREQ_PER_MONTH[f.freq] ? 1 : 1);
      a = Math.min(a, balance);
      balance -= a; monthWit += a;
    }

    totalDep += monthDep; totalWit += monthWit;
    series.push({ m, balance, invested: initial + totalDep, interest, dep: monthDep, wit: monthWit });
  }

  const effectiveAnnual = (Math.pow(1 + mr, 12) - 1) * 100;
  return {
    mode, months, initial, mr,
    series,
    saldoFinal: balance,
    totalInvestido: initial,
    totalDepositos: totalDep,
    totalSaques: totalWit,
    juros: balance - initial - totalDep + totalWit,
    effectiveAnnual,
    hasWithdrawals: totalWit > 0 || (mode === 'avancado' && withdrawals.length > 0),
  };
}

/* ============================ Rendering ============================ */
let groupBy = 'ano';

function render() {
  const r = calculate();

  $('#saldoFinal').textContent = fmtBRL(r.saldoFinal);
  $('#totalInvestido').textContent = fmtBRL(r.totalInvestido);
  $('#jurosTotais').textContent = fmtBRL(r.juros);
  $('#totalDepositos').textContent = fmtBRL(r.totalDepositos);
  $('#totalSaques').textContent = fmtBRL(r.totalSaques);
  $('#taxaEfetiva').textContent = fmtPct(r.effectiveAnnual);

  const saqItem = $('#saquesItem');
  saqItem.hidden = !r.hasWithdrawals;
  const grid = $('#resultGrid');
  grid.classList.toggle('center-last', !r.hasWithdrawals);

  renderChart(r);
  renderBreakdown(r);
  updateGroupLabels();
}

function updateGroupLabels() {
  const label = groupBy === 'ano' ? 'Por ano' : 'Por mês';
  $('#groupToggleChart span').textContent = label;
  $('#groupToggleTable span').textContent = label;
  $('.x-title').textContent = groupBy === 'ano' ? 'Anos' : 'Meses';
}

function niceMax(v) {
  if (v <= 0) return 100;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  for (const s of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * pow >= v) return s * pow;
  return 10 * pow;
}

// pick points according to grouping
function groupedPoints(r) {
  const s = r.series;
  if (groupBy === 'mes') return s.map(p => ({ x: p.m, ...p }));
  const out = [];
  for (let m = 0; m <= r.months; m += 12) out.push({ x: m / 12, ...s[m] });
  if (r.months % 12 !== 0) out.push({ x: r.months / 12, ...s[r.months] }); // partial last year
  return out;
}

function renderChart(r) {
  const pts = groupedPoints(r);
  const host = $('#chart');
  const W = 340, H = 300, padL = 78, padR = 14, padT = 12, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;

  const maxVal = niceMax(Math.max(r.saldoFinal, r.totalInvestido, r.initial, ...pts.map(p => p.balance)));
  const xMax = pts.length > 1 ? pts[pts.length - 1].x : 1;
  const X = x => padL + (xMax ? (x / xMax) * plotW : 0);
  const Y = v => padT + plotH - (v / maxVal) * plotH;

  // gridlines (5 lines: 0..max)
  const lines = 4;
  let grid = '';
  for (let i = 0; i <= lines; i++) {
    const v = maxVal * i / lines;
    const y = Y(v);
    grid += `<line class="gridline" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}"/>`;
    grid += `<text class="axis-label" x="${padL - 8}" y="${y + 4}" text-anchor="end">${fmtBRL(v)}</text>`;
  }

  // x labels
  let xlabels = '';
  const nTicks = Math.min(pts.length, groupBy === 'ano' ? Math.min(xMax + 1, 6) : 6);
  for (let i = 0; i < nTicks; i++) {
    const xv = xMax * i / (nTicks - 1 || 1);
    xlabels += `<text class="axis-label" x="${X(xv)}" y="${H - 12}" text-anchor="middle">${groupBy === 'ano' ? Math.round(xv) : Math.round(xv)}</text>`;
  }

  const pathFor = key => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p[key]).toFixed(1)}`).join(' ');
  const showDots = pts.length <= 26;
  const dots = key => showDots ? pts.map(p => `<circle class="dot-${key === 'balance' ? 'balance' : 'invested'}" cx="${X(p.x)}" cy="${Y(p[key])}" r="4.5"/>`).join('') : '';

  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    ${grid}${xlabels}
    <path class="line-invested" d="${pathFor('invested')}"/>
    <path class="line-balance" d="${pathFor('balance')}"/>
    ${dots('invested')}${dots('balance')}
    <rect id="hitArea" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
    <line id="hoverLine" class="hover-line" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" style="display:none"/>
  </svg>
  <div class="chart-tip" id="chartTip" style="display:none"></div>`;

  bindChartHover(host, pts, X, Y, padL, padR, W);
}

function bindChartHover(host, pts, X, Y, padL, padR, W) {
  const svg = host.querySelector('svg');
  const tip = host.querySelector('#chartTip');
  const hLine = host.querySelector('#hoverLine');
  const move = e => {
    const rect = svg.getBoundingClientRect();
    const px = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    const svgX = px / rect.width * W;
    let nearest = pts[0], best = Infinity;
    for (const p of pts) { const d = Math.abs(X(p.x) - svgX); if (d < best) { best = d; nearest = p; } }
    hLine.style.display = 'block';
    hLine.setAttribute('x1', X(nearest.x)); hLine.setAttribute('x2', X(nearest.x));
    const label = groupBy === 'ano' ? (nearest.x === 0 ? 'Início' : `Ano ${Math.round(nearest.x)}`) : (nearest.m === 0 ? 'Início' : `Mês ${nearest.m}`);
    tip.innerHTML = `<div class="t-lbl">${label}</div>
      <div class="t-row"><i style="background:#3ea6ff"></i>${fmtBRL(nearest.balance)}</div>
      <div class="t-row"><i style="background:#fff"></i>${fmtBRL(nearest.invested)}</div>`;
    tip.style.display = 'block';
    const leftPx = X(nearest.x) / W * rect.width;
    tip.style.left = Math.max(60, Math.min(rect.width - 60, leftPx)) + 'px';
    tip.style.top = (Y(nearest.balance) / 300 * rect.height) + 'px';
  };
  const hide = () => { tip.style.display = 'none'; hLine.style.display = 'none'; };
  svg.addEventListener('mousemove', move);
  svg.addEventListener('mouseleave', hide);
  svg.addEventListener('touchstart', move, { passive: true });
  svg.addEventListener('touchmove', move, { passive: true });
  svg.addEventListener('touchend', hide);
}

function renderBreakdown(r) {
  const host = $('#breakdown');
  const s = r.series;
  let rows = `<div class="brow"><div class="brow-head"><div><div class="brow-title">Valor inicial</div>
      <div class="brow-col"><span class="k">Saldo:</span><span class="v">${fmtBRL(r.initial)}</span></div></div></div></div>`;

  const buildRow = (title, endIdx, startIdx) => {
    let interest = 0, dep = 0, wit = 0;
    for (let i = startIdx + 1; i <= endIdx; i++) { interest += s[i].interest; dep += s[i].dep; wit += s[i].wit; }
    const balance = s[endIdx].balance;
    const details = [];
    if (dep) details.push(['Depósitos', fmtBRL(dep)]);
    if (wit) details.push(['Saques', fmtBRL(wit)]);
    details.push(['Juros', fmtBRL(interest)]);
    const detailHtml = details.map(d => `<div class="d"><span>${d[0]}</span><strong>${d[1]}</strong></div>`).join('');
    return `<div class="brow alt">
      <div class="brow-head">
        <div><div class="brow-title">${title}</div>
          <div class="brow-col"><span class="k">Saldo:</span><span class="v">${fmtBRL(balance)}</span></div></div>
        <div class="brow-right">
          <div class="brow-yield brow-col"><span class="k">Rendimento:</span><span class="v">${fmtBRL(interest)}</span></div>
          <svg class="chev" viewBox="0 0 24 24" width="24" height="24"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
      </div>
      <div class="brow-detail">${detailHtml}</div>
    </div>`;
  };

  if (groupBy === 'ano') {
    let y = 1;
    for (let m = 12; m <= r.months; m += 12) { rows += buildRow(`Ano ${y}`, m, m - 12); y++; }
    if (r.months % 12 !== 0 && r.months > 0) { const startFull = (y - 1) * 12; rows += buildRow(`Ano ${y}`, r.months, startFull); }
  } else {
    for (let m = 1; m <= r.months; m++) rows += buildRow(`Mês ${m}`, m, m - 1);
  }

  host.innerHTML = rows;
  $$('.brow.alt', host).forEach(row => {
    row.querySelector('.brow-head').addEventListener('click', () => row.classList.toggle('open'));
  });
}

/* ============================ Advanced flows ============================ */
let flowId = 0;
function flowTemplate(kind, n) {
  const id = ++flowId;
  const isSaque = kind === 'saque';
  const timingOrType = isSaque
    ? `<div class="field select"><label>Tipo</label>
        <select class="flow-type"><option value="fixo">Valor fixo</option><option value="percentual">Percentual</option></select></div>`
    : `<div class="field select"><label>Depósitos são feitos no</label>
        <select class="flow-timing"><option value="inicio">Início do mês</option><option value="fim">Fim do mês</option></select></div>`;
  return `<div class="flow" data-id="${id}">
    <div class="flow-head"><h3>${isSaque ? 'Saques' : 'Depósitos'} ${n}</h3>
      <button class="flow-remove" data-remove="${id}" aria-label="Remover">−</button></div>
    <div class="grid2">
      <div class="field select"><label>Frequência</label>
        <select class="flow-freq">
          <option value="mensal">Mensal</option>
          <option value="semanal">Semanal</option>
          <option value="quinzenal">Quinzenal</option>
          <option value="trimestral">Trimestral</option>
          <option value="semestral">Semestral</option>
          <option value="anual">Anual</option>
        </select></div>
      ${timingOrType}
    </div>
    <div class="field"><label>Valor</label><input type="text" inputmode="numeric" class="flow-value cur" value="R$ 0,00" /></div>
    <label class="checkrow"><input type="checkbox" class="flow-limit" /> Limite os ${isSaque ? 'saques' : 'depósitos'} a um intervalo de período.</label>
    <div class="range-fields" hidden>
      <div class="field"><label>Do mês</label><input type="text" inputmode="numeric" class="flow-start" value="1" /></div>
      <div class="field"><label>Até o mês</label><input type="text" inputmode="numeric" class="flow-end" value="12" /></div>
    </div>
  </div>`;
}

function addFlow(kind) {
  const list = kind === 'saque' ? $('#saquesList') : $('#depositosList');
  const n = list.children.length + 1;
  list.insertAdjacentHTML('beforeend', flowTemplate(kind, n));
  const el = list.lastElementChild;
  bindCurrency($('.flow-value', el));
  el.querySelector('.flow-limit').addEventListener('change', e => {
    el.querySelector('.range-fields').hidden = !e.target.checked; scheduleCalc();
  });
  el.querySelector('[data-remove]').addEventListener('click', () => { el.remove(); renumberFlows(); scheduleCalc(); });
  $$('select, input', el).forEach(c => c.addEventListener('input', scheduleCalc));
  scheduleCalc();
}
function renumberFlows() {
  $$('#depositosList .flow .flow-head h3').forEach((h, i) => h.textContent = `Depósitos ${i + 1}`);
  $$('#saquesList .flow .flow-head h3').forEach((h, i) => h.textContent = `Saques ${i + 1}`);
}
$('#addDeposito').addEventListener('click', () => addFlow('deposito'));
$('#addSaque').addEventListener('click', () => addFlow('saque'));

/* ============================ Events ============================ */
let calcT;
function scheduleCalc() { clearTimeout(calcT); calcT = setTimeout(render, 60); }

$$('input, select').forEach(el => {
  if (el.classList.contains('cur') || el.id === 'taxa') return;
  el.addEventListener('input', scheduleCalc);
});

// mode toggle
$('#modeSeg').addEventListener('click', e => {
  const btn = e.target.closest('.seg'); if (!btn) return;
  $$('.seg').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  document.body.dataset.mode = btn.dataset.mode;
  if (btn.dataset.mode === 'avancado' && $('#depositosList').children.length === 0) addFlow('deposito');
  render();
});

// grouping toggles
function toggleGroup() { groupBy = groupBy === 'ano' ? 'mes' : 'ano'; render(); }
$('#groupToggleChart').addEventListener('click', toggleGroup);
$('#groupToggleTable').addEventListener('click', toggleGroup);

// info buttons
$$('.info').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); showInfo(b.dataset.info); }));

/* ============================ Menu & actions ============================ */
const menu = $('#menu'), menuBack = $('#menuBackdrop');
function openMenu() { menu.hidden = false; menuBack.hidden = false; }
function closeMenu() { menu.hidden = true; menuBack.hidden = true; }
$('#menuBtn').addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
menuBack.addEventListener('click', closeMenu);

function collectState() {
  const s = {
    mode: document.body.dataset.mode,
    valorInicial: $('#valorInicial').value, taxa: $('#taxa').value, taxaUnidade: $('#taxaUnidade').value,
    duracao: $('#duracao').value, duracaoUnidade: $('#duracaoUnidade').value,
    depositoMensal: $('#depositoMensal').value, depositoTiming: $('#depositoTiming').value,
    tipoAno: $('#tipoAno').value, capitalizacao: $('#capitalizacao').value,
    depositos: $$('#depositosList .flow').map(readFlowRaw),
    saques: $$('#saquesList .flow').map(readFlowRaw),
    groupBy,
  };
  return s;
}
function readFlowRaw(el) {
  return {
    freq: $('.flow-freq', el).value, timing: $('.flow-timing', el)?.value, type: $('.flow-type', el)?.value,
    value: $('.flow-value', el).value, limited: $('.flow-limit', el).checked,
    start: $('.flow-start', el)?.value, end: $('.flow-end', el)?.value, kind: $('.flow-type', el) ? 'saque' : 'deposito',
  };
}
function applyState(s) {
  document.body.dataset.mode = s.mode || 'basico';
  $$('.seg').forEach(b => b.classList.toggle('active', b.dataset.mode === document.body.dataset.mode));
  const set = (id, v) => { if (v != null) $('#' + id).value = v; };
  set('valorInicial', s.valorInicial); set('taxa', s.taxa); set('taxaUnidade', s.taxaUnidade);
  set('duracao', s.duracao); set('duracaoUnidade', s.duracaoUnidade);
  set('depositoMensal', s.depositoMensal); set('depositoTiming', s.depositoTiming);
  set('tipoAno', s.tipoAno); set('capitalizacao', s.capitalizacao);
  $('#depositosList').innerHTML = ''; $('#saquesList').innerHTML = '';
  (s.depositos || []).forEach(f => { addFlow('deposito'); fillFlow($('#depositosList').lastElementChild, f); });
  (s.saques || []).forEach(f => { addFlow('saque'); fillFlow($('#saquesList').lastElementChild, f); });
  groupBy = s.groupBy || 'ano';
  updatePctSuffix();
  render();
}
function fillFlow(el, f) {
  $('.flow-freq', el).value = f.freq;
  if ($('.flow-timing', el) && f.timing) $('.flow-timing', el).value = f.timing;
  if ($('.flow-type', el) && f.type) $('.flow-type', el).value = f.type;
  $('.flow-value', el).value = f.value || 'R$ 0,00';
  if (f.limited) { $('.flow-limit', el).checked = true; $('.range-fields', el).hidden = false; $('.flow-start', el).value = f.start; $('.flow-end', el).value = f.end; }
}

menu.addEventListener('click', e => {
  const item = e.target.closest('.menu-item'); if (!item) return;
  const action = item.dataset.action;
  closeMenu();
  if (action === 'save') {
    localStorage.setItem('calc_juros_save', JSON.stringify(collectState()));
    const blob = new Blob([JSON.stringify(collectState(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'calculo-juros.json'; a.click();
    toast('Cálculo salvo ✓');
  } else if (action === 'load') {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
    inp.onchange = () => {
      const file = inp.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { try { applyState(JSON.parse(reader.result)); toast('Cálculo carregado ✓'); } catch { toast('Arquivo inválido'); } };
      reader.readAsText(file);
    };
    inp.click();
  } else if (action === 'pdf') {
    toast('Abrindo impressão…'); setTimeout(() => window.print(), 300);
  } else if (action === 'premium') {
    toast('✨ Você já tem tudo desbloqueado aqui!');
  } else if (action === 'review') {
    toast('Obrigado! ⭐️⭐️⭐️⭐️⭐️');
  } else if (action === 'settings') {
    toast('Configurações em breve…');
  }
});

// reset
$('#resetBtn').addEventListener('click', () => {
  applyState({
    mode: 'basico', valorInicial: 'R$ 0,00', taxa: '0', taxaUnidade: 'anual',
    duracao: '0', duracaoUnidade: 'anos', depositoMensal: 'R$ 0,00', depositoTiming: 'inicio',
    tipoAno: '360', capitalizacao: '12', depositos: [], saques: [], groupBy: 'ano',
  });
  toast('Limpo ✓');
});

/* ============================ Init ============================ */
document.body.dataset.mode = 'basico';
updatePctSuffix();
// restore last save silently if present
const last = localStorage.getItem('calc_juros_save');
render();
