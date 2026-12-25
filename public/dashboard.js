const baseMetrics = [
  ['sleep_score', 'Sleep Score', 'score'],
  ['readiness_score', 'Readiness', 'score'],
  ['activity_score', 'Activity', 'score'],
  ['sleep_minutes', 'Spavanje (h)', 'duration'],
  ['deep_minutes', 'Duboki san (h)', 'duration'],
  ['rem_minutes', 'REM (h)', 'duration'],
  ['hrv', 'HRV (ms)', 'number'],
  ['lowest_pulse', 'Najniži puls (bpm)', 'number'],
  ['temperature_delta', 'Temp. odstupanje (°C)', 'temperature'],
  ['steps', 'Koraci', 'number']
];

let metrics = [...baseMetrics];
let metricGroup = 'Osnovni';
const element = id => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat('hr-HR', {day:'2-digit', month:'2-digit', timeZone:'UTC'});
const monthFormat = new Intl.DateTimeFormat('hr-HR', {month:'short', year:'2-digit', timeZone:'UTC'});
const numberFormat = new Intl.NumberFormat('hr-HR', {maximumFractionDigits:0});
const lastSyncFormat = new Intl.DateTimeFormat('hr-HR', {dateStyle:'short', timeStyle:'short', timeZone:'Europe/Zagreb'});
const tabs = document.querySelectorAll('[data-view]');
const svgNamespace = 'http://www.w3.org/2000/svg';
const oauthResult = new URLSearchParams(location.search).get('oura');
if (oauthResult) history.replaceState(null, '', '/');

let model;
let view = 'daily';
let selected = 6;
let loading = false;

function mean(values) {
  const measured = values.filter(Number.isFinite);
  return measured.length ? measured.reduce((sum, value) => sum + value, 0) / measured.length : null;
}

function format(value, type) {
  if (!Number.isFinite(value)) return '—';
  if (type === 'clock') {const minute=Math.round(value)%1440;return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');}
  if (type === 'duration') {
    const minutes = Math.round(value);
    return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0');
  }
  if (type === 'decimal') return new Intl.NumberFormat('hr-HR',{maximumFractionDigits:1}).format(value);
  if (type === 'temperature') return (value > 0 ? '+' : '') + value.toFixed(1).replace('.', ',');
  return numberFormat.format(value);
}

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function groups(snapshot) {
  const today = new Date(snapshot.today + 'T00:00:00Z');
  const byDay = new Map(snapshot.days.map(row => [row.day, row]));
  return Array.from({length:view === 'monthly' ? 14 : 21}, (_, index) => {
    const date = new Date(today);
    if (view === 'monthly') {
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() - index);
      const prefix = dayKey(date).slice(0, 7);
      return {label:monthFormat.format(date), rows:snapshot.days.filter(row => row.day.startsWith(prefix))};
    }
    date.setUTCDate(date.getUTCDate() - index);
    const row = byDay.get(dayKey(date));
    return {label:index === 0 ? 'Danas' : dateFormat.format(date), rows:row ? [row] : []};
  });
}

function appendCell(row, tag, value, className) {
  const cell = document.createElement(tag);
  if (className) cell.className = className;
  if (value instanceof Node) cell.append(value);
  else cell.textContent = value;
  row.append(cell);
  return cell;
}

function recentValues(days, key, offset = 0) {
  const end = new Date(model.today + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - offset);
  const lastDay = dayKey(end);
  end.setUTCDate(end.getUTCDate() - days + 1);
  const firstDay = dayKey(end);
  return model.days.filter(row => row.day >= firstDay && row.day <= lastDay).map(row => row[key]);
}

function appendAverage(row, values, previousValues, key, type, className = '') {
  const current = values.filter(Number.isFinite);
  const previous = previousValues.filter(Number.isFinite);
  const value = mean(current);
  const cell = appendCell(row, 'td', format(value, type), className);
  if (value === null) cell.classList.add('muted');
  if (current.length < 3 || previous.length < 3 || !baseMetrics.some(metric=>metric[0]===key)) return;

  const baseline = mean(previous);
  const delta = type === 'temperature' ? Math.abs(baseline) - Math.abs(value)
    : key === 'lowest_pulse' ? baseline - value : value - baseline;
  const tolerance = type === 'temperature' ? 0.1 : Math.abs(baseline) * 0.05;
  const status = delta > tolerance ? 'higher' : delta < -tolerance ? 'lower' : 'steady';
  const labels = {higher:'Povoljniji trend', lower:'Nepovoljniji trend', steady:'Sličan prosjek'};
  cell.classList.add('average-' + status);
  cell.title = labels[status] + ' · prethodni prosjek ' + format(baseline, type);
  cell.setAttribute('aria-label', cell.textContent + ' · ' + cell.title);
}

function appendRecentAverage(row, days, key, type, className) {
  appendAverage(row, recentValues(days, key), recentValues(days, key, days), key, type, className);
}

function renderTable(periods) {
  const table = element('dataTable');
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const [text, className] of [['Pokazatelj','metric-name'],['Ø 7 d','avg'],['Ø 14 d','avg'],...periods.map(period => [period.label])]) {
    appendCell(head, 'th', text, className).scope = 'col';
  }
  const body = table.createTBody();
  metrics.forEach(([key,label,type,group='Osnovni'], index) => {
    if (group !== metricGroup) return;
    const row = body.insertRow();
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'metricbutton';
    button.textContent = label;
    button.onclick = () => {
      selected = index;
      renderChart(periods);
      element('charts').scrollIntoView({behavior:'smooth', block:'nearest'});
    };
    appendCell(row, 'th', button, 'metric-name').scope = 'row';
    for (const days of [7,14]) appendRecentAverage(row, days, key, type, 'avg');
    periods.forEach((period, periodIndex) => {
      const values = period.rows.map(item => item[key]);
      if (view === 'monthly') {
        let previous = periods[periodIndex + 1]?.rows || [];
        if (periodIndex === 0) {
          const dayOfMonth = model.today.slice(8);
          previous = previous.filter(item => item.day.slice(8) <= dayOfMonth);
        }
        appendAverage(row, values, previous.map(item => item[key]), key, type);
      } else {
        const value = mean(values);
        appendCell(row, 'td', format(value,type), value === null ? 'muted' : '');
      }
    });
  });
}

function renderSummary() {
  const cards = [6,7,3,1].map(index => {
    const [key,label,type] = metrics[index];
    const latest = model.days.find(row => Number.isFinite(row[key]));
    const card = document.createElement('article');
    card.className = 'metric';
    for (const [className, text] of [
      ['label',label],
      ['value',format(latest?.[key],type)],
      ['foot',latest ? dateFormat.format(new Date(latest.day + 'T00:00:00Z')) : 'Čeka mjerenje']
    ]) {
      const div = document.createElement('div');
      div.className = className;
      div.textContent = text;
      card.append(div);
    }
    return card;
  });
  element('summary').replaceChildren(...cards);
}

function graphic(parent, tag, attributes, label) {
  const node = document.createElementNS(svgNamespace,tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  if (label) node.textContent = label;
  parent.append(node);
  return node;
}

function renderChart(periods) {
  const [key,label,type] = metrics[selected];
  const svg = element('chart');
  svg.replaceChildren();
  svg.setAttribute('aria-label', 'Trend · ' + label);
  element('chartTitle').textContent = label + ' · ' + (view === 'monthly' ? '14 mjeseci' : '21 dan');
  const ordered = [...periods].reverse();
  const values = ordered.map(period => mean(period.rows.map(item => item[key])));
  const measured = values.filter(Number.isFinite);
  if (!measured.length) {
    graphic(svg,'text',{x:350,y:95,'text-anchor':'middle',fill:'#587087'},'Nema mjerenja u ovom razdoblju.');
    return;
  }
  const min = Math.min(...measured), max = Math.max(...measured);
  const margin = (max - min || 1) * 0.13;
  const lower = min - margin, upper = max + margin;
  const x = index => 66 + index / (values.length - 1) * 609;
  const y = value => 153 - (value - lower) / (upper - lower) * 118;
  for (const tick of new Set([min, (min + max) / 2, max])) {
    graphic(svg,'line',{x1:66,x2:675,y1:y(tick),y2:y(tick),stroke:'#e0e6ee'});
    graphic(svg,'text',{x:55,y:y(tick) + 4,fill:'#526479','text-anchor':'end','font-size':12},format(tick,type));
  }
  for (const index of [0,Math.floor(ordered.length / 2),ordered.length - 1]) {
    graphic(svg,'text',{x:x(index),y:185,fill:'#526479','text-anchor':'middle','font-size':12},ordered[index].label);
  }
  values.forEach((value,index) => {
    if (!Number.isFinite(value)) return;
    if (Number.isFinite(values[index - 1])) {
      graphic(svg,'line',{x1:x(index-1),x2:x(index),y1:y(values[index-1]),y2:y(value),stroke:'#315ed1','stroke-width':3});
    }
    const dot = graphic(svg,'circle',{cx:x(index),cy:y(value),r:3,fill:'#315ed1'});
    graphic(dot,'title',{},ordered[index].label + ' · ' + format(value,type));
  });
}

function renderRecovery() {
  const table = element('recovery');
  table.replaceChildren();
  const head = table.createTHead().insertRow();
  for (const label of ['Razdoblje','HRV (ms)','Puls (bpm)']) appendCell(head,'th',label).scope = 'col';
  const body = table.createTBody();
  for (const days of [7,30,90]) {
    const row = body.insertRow();
    appendCell(row,'th',days + ' d').scope = 'row';
    appendRecentAverage(row, days, 'hrv', 'number');
    appendRecentAverage(row, days, 'lowest_pulse', 'number');
  }
}

function renderResilience() {
  const linked = model.enabled && model.connection && model.connection.state !== 'reconnect';
  element('resilience').hidden = !linked;
  const data = model.resilience ?? [];
  element('resilienceScroll').hidden = !data.length;
  if (!linked) return;
  const levels = {limited:'Limited', adequate:'Adequate', solid:'Solid', strong:'Strong', exceptional:'Exceptional'};
  const latest = data.find(row => levels[row.level]);
  const asOf = latest ? dateFormat.format(new Date(latest.day + 'T00:00:00Z')) : '';
  element('resilienceDetail').textContent = latest
    ? 'Zadnja dostupna razina: ' + levels[latest.level] + ' (' + asOf + '). Zadnjih 14 dana · — znači da nema podatka.'
    : data.length ? 'Razina nije dostupna. Prikazani su doprinosi koje je Oura poslala.'
    : 'Još nema podataka za Resilience iz Oure.';
  const table = element('resilienceTable');
  table.replaceChildren();
  if (!data.length) return;
  const byDay = new Map(data.map(row => [row.day, row]));
  const dates = Array.from({length:14}, (_, offset) => {
    const date = new Date(model.today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() - offset);
    return date;
  });
  const head = table.createTHead().insertRow();
  appendCell(head,'th','Pokazatelj','metric-name').scope = 'col';
  for (const date of dates) appendCell(head,'th',dateFormat.format(date)).scope = 'col';
  const body = table.createTBody();
  for (const [key,label] of [['level','Razina'], ['stress','Dnevni stres'],
    ['daytime_recovery','Dnevni oporavak'], ['sleep_recovery','Noćni oporavak']]) {
    const row = body.insertRow();
    appendCell(row,'th',label,'metric-name').scope = 'row';
    for (const day of dates) {
      const value = byDay.get(dayKey(day))?.[key];
      appendCell(row,'td',key === 'level' ? levels[value] ?? '—' : format(value,'score'));
    }
  }
}

const cardioMetrics = [
  ['pulse_wave_velocity','PWV (m/s)'], ['vascular_age','Vaskularna dob (god.)'],
  ['vo2_max','VO₂ max (ml/kg/min)'], ['hrv','HRV (ms)'],
  ['systolic','Sistolički tlak (mmHg)'], ['diastolic','Dijastolički tlak (mmHg)']
];
const cardioFormat = new Intl.NumberFormat('hr-HR',{maximumFractionDigits:1});
const formatCardio = v => Number.isFinite(v) ? cardioFormat.format(v) : '—';
function cardioRows(key) {
  if (key === 'hrv') return model.days.map(row => ({day:row.day,value:row.hrv}));
  if (key === 'systolic' || key === 'diastolic') {
    // Each date gets equal weight, even if measured multiple times.
    const groups = new Map();
    for (const row of model.pressure ?? []) {
      const day = row.measured_at.slice(0,10);
      if (!groups.has(day)) groups.set(day,[]);
      groups.get(day).push(row[key]);
    }
    return [...groups].map(([day,values]) => ({day,value:mean(values)}));
  }
  return (model.cardiovascular ?? []).map(row=>({day:row.day,value:row[key]}));
}
function cardioWindow(key,days) {
  const end = new Date(model.today+'T00:00:00Z');
  end.setUTCDate(end.getUTCDate()-days+1);
  return cardioRows(key).filter(row=>row.day>=dayKey(end) && row.day<=model.today && Number.isFinite(row.value));
}
function renderCardioChart() {
  const key = element('cardioMetric').value;
  const period = element('cardioPeriod').value;
  const dated=cardioRows(key).filter(row=>Number.isFinite(row.value)).map(row=>row.day).sort();
  const count = period==='all' ? Math.max(2,Math.round((Date.parse(model.today)-Date.parse(dated[0]??model.today))/86400000)+1) : Number(period);
  const rows = cardioWindow(key,count).sort((a,b)=>a.day.localeCompare(b.day));
  const svg = element('cardioChart');
  svg.replaceChildren();
  svg.setAttribute('aria-label',cardioMetrics.find(metric=>metric[0]===key)[1]+' · '+count+' dana');
  if (!rows.length) {
    graphic(svg,'text',{x:350,y:95,'text-anchor':'middle',fill:'#587087'},'Nema mjerenja u ovom razdoblju.');
    return;
  }
  const values = rows.map(row=>row.value), min=Math.min(...values), max=Math.max(...values);
  const pad=(max-min || Math.max(min*0.05,0.1))*0.15;
  const x = day => 65 + (count-1-(Date.parse(model.today)-Date.parse(day))/86400000)/(count-1)*610;
  const y = v => 153-(v-min+pad)/(max-min+2*pad)*118;
  for (const tick of new Set([min,(min+max)/2,max])) {
    graphic(svg,'line',{x1:65,x2:675,y1:y(tick),y2:y(tick),stroke:'#e0e6ee'});
    graphic(svg,'text',{x:55,y:y(tick)+4,'text-anchor':'end',fill:'#526479','font-size':12},formatCardio(tick));
  }
  for(const offset of [count-1,Math.floor(count/2),0]) {
    const d=new Date(model.today+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-offset);
    graphic(svg,'text',{x:x(dayKey(d)),y:185,'text-anchor':'middle',fill:'#526479','font-size':12},(count>365?monthFormat:dateFormat).format(d));
  }
  rows.forEach((row,i)=>{
    const prev=rows[i-1];
    if(prev) graphic(svg,'line',{x1:x(prev.day),x2:x(row.day),y1:y(prev.value),y2:y(row.value),stroke:'#315ed1','stroke-width':2,'stroke-dasharray':Date.parse(row.day)-Date.parse(prev.day)>86400000?'4 4':'none'});
    const dot=graphic(svg,'circle',{cx:x(row.day),cy:y(row.value),r:3,fill:'#315ed1'});
    graphic(dot,'title',{},row.day+' · '+formatCardio(row.value));
  });
}
function renderCardio() {
  const table=element('cardioTable');table.replaceChildren();
  const head=table.createTHead().insertRow();
  for(const label of ['Pokazatelj','Zadnja vrijednost','Datum','Ø 30 d','Ø 90 d','Ø 365 d']) appendCell(head,'th',label,label==='Pokazatelj'?'metric-name':'').scope='col';
  const body=table.createTBody();
  for(const [key,label] of cardioMetrics) {
    const row=body.insertRow();appendCell(row,'th',label,'metric-name').scope='row';
    const latest=cardioRows(key).filter(r=>Number.isFinite(r.value)).sort((a,b)=>b.day.localeCompare(a.day))[0];
    const pressureLatest=(key==='systolic'||key==='diastolic')?model.pressure?.[0]:null;
    appendCell(row,'td',formatCardio(pressureLatest?pressureLatest[key]:latest?.value));
    appendCell(row,'td',latest?.day??'—');
    for(const period of [30,90,365]) {
      const data=cardioWindow(key,period);
      const cell=appendCell(row,'td',formatCardio(mean(data.map(r=>r.value))));
      cell.title=data.length+' dana s mjerenjem';
    }
  }
  const history=element('pressureTable');history.replaceChildren();
  const h=history.createTHead().insertRow();
  for(const label of ['Datum i vrijeme','Tlak (mmHg)','Puls (bpm)']) appendCell(h,'th',label).scope='col';
  const b=history.createTBody();
  for(const entry of model.pressure??[]) {
    const row=b.insertRow();
    appendCell(row,'th',entry.measured_at.replace('T',' ')).scope='row';
    appendCell(row,'td',entry.systolic+'/'+entry.diastolic);
    appendCell(row,'td',formatCardio(entry.pulse));
  }
  if(!(model.pressure??[]).length) appendCell(b.insertRow(),'td','Još nema ručnih mjerenja.').colSpan=3;
  if(!element('pressureTime').value) {
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Zagreb',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(({type,value})=>[type,value]));
    element('pressureTime').value=parts.year+'-'+parts.month+'-'+parts.day+'T'+parts.hour+':'+parts.minute;
  }
  renderCardioChart();
}
for(const id of ['cardioMetric','cardioPeriod']) element(id).addEventListener('change',()=>{if(model)renderCardioChart();});
element('pressureForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  button.disabled=true;
  const status=element('pressureStatus');
  try {
    const response=await fetch('/api/health/pressure',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
      measured_at:element('pressureTime').value,
      systolic:Number(element('pressureSys').value),diastolic:Number(element('pressureDia').value),
      pulse:element('pressurePulse').value?Number(element('pressurePulse').value):null
    })});
    if(!response.ok) throw new Error('save');
    status.textContent='Mjerenje je spremljeno.';
    for(const id of ['pressureSys','pressureDia','pressurePulse','pressureTime']) element(id).value='';
    await load();
  } catch {status.textContent='Mjerenje nije spremljeno. Provjeri datum i vrijednosti pa pokušaj ponovno.';}
  finally {button.disabled=false;}
});

element('pressureImportForm').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.currentTarget.querySelector('button');
  const status=element('pressureImportStatus');
  const file=element('pressureFile').files[0];
  if(!file || file.size>250000){status.textContent='Odaberi CSV datoteku do 250 KB.';return;}
  button.disabled=true;
  let inserted=0,skipped=0;
  try {
    const lines=(await file.text()).replace(/^\uFEFF/,'').trim().split(/\r?\n/);
    const delimiter=lines[0].includes(';')?';':',';
    if(lines.shift().trim().toLowerCase().split(delimiter).map(s=>s.trim()).join(',')!=='measured_at,systolic,diastolic,pulse')throw new Error('Zaglavlje CSV-a nije ispravno.');
    const rows=lines.filter(line=>line.trim()).map((line,i)=>{
      const parts=line.split(delimiter).map(s=>s.trim());
      const [measured_at,a,b,c]=parts;
      const systolic=Number(a),diastolic=Number(b),pulse=c===''?null:Number(c);
      if(parts.length!==4||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(measured_at)||!Number.isFinite(Date.parse(measured_at+'Z'))||new Date(measured_at+'Z').toISOString().slice(0,16)!==measured_at||measured_at.slice(0,10)>model.today||!Number.isInteger(systolic)||systolic<40||systolic>300||!Number.isInteger(diastolic)||diastolic<20||diastolic>200||systolic<=diastolic||(pulse!==null&&(!Number.isInteger(pulse)||pulse<20||pulse>300)))throw new Error('Provjeri CSV redak '+(i+2)+'.');
      return {measured_at,systolic,diastolic,pulse};
    });
    if(!rows.length||rows.length>3000)throw new Error('Datoteka mora sadržavati između 1 i 3000 mjerenja.');
    for(let i=0;i<rows.length;i+=30){
      status.textContent='Uvoz '+Math.min(i+30,rows.length)+' / '+rows.length+'…';
      const response=await fetch('/api/health/pressure/import',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({rows:rows.slice(i,i+30)})});
      if(!response.ok)throw new Error('Uvoz je prekinut. Ponovni uvoz sigurno preskače već spremljena mjerenja.');
      const result=await response.json();inserted+=result.inserted;skipped+=result.skipped;
    }
    status.textContent=`Spremljeno ${inserted} novih mjerenja; preskočeno ${skipped} postojećih.`;
    element('pressureFile').value='';
    await load();
  } catch(error){status.textContent=error.message+` Spremljeno: ${inserted}.`;if(inserted)await load();}
  finally{button.disabled=false;}
});

function render() {
  if (!model) return;
  const {enabled,connection,days,setupIssues} = model;
  const linked = !!connection && connection.state !== 'reconnect';
  element('connect').hidden = !enabled;
  element('connect').textContent = linked ? 'Dopuni Oura pristup' : 'Poveži Oura račun';
  element('refresh').hidden = !linked;
  element('connection').classList.toggle('live',linked);
  element('connection').textContent = linked ? 'Oura povezana' : 'Oura nije povezana';
  const setupMessage = setupIssues?.length
    ? 'U Cloudflareu provjeri postavke ' + setupIssues.join(', ') + '.'
    : 'Oura povezivanje čeka aktivaciju.';
  const message = !enabled ? setupMessage
    : !connection ? 'Poveži svoj Oura račun za uvoz podataka.'
    : !linked ? 'Ponovno poveži Oura račun kako bi se sinkronizacija nastavila.'
    : connection.state === 'retry' ? 'Sinkronizacija će se automatski ponovno pokušati.'
    : connection.importing ? 'Povijest se uvozi od najnovijih prema starijim mjerenjima.'
    : connection.lastSynced ? 'Zadnja sinkronizacija · ' + lastSyncFormat.format(connection.lastSynced * 1000)
    : 'Prvi uvoz je u tijeku.';
  const result = {denied:'Odobrenje Oura pristupa je otkazano. ',invalid:'Povezivanje je isteklo. ',failed:'Oura povezivanje nije uspjelo. '}[oauthResult];
  element('notice').textContent = (result || '') + message;
  element('tableScroll').hidden = !days.length;
  element('empty').hidden = !!days.length;
  element('charts').hidden = !days.length;
  for (const tab of tabs) {
    if (tab.dataset.view === 'trends') continue;
    const active = tab.dataset.view === view;
    tab.classList.toggle('on',active);
    tab.setAttribute('aria-pressed',String(active));
  }
  element('periodLabel').textContent = view === 'monthly' ? 'Mjesečni prosjeci · najnoviji mjesec prvi' : 'Dnevni pregled · najnoviji dan prvi';
  metrics=[...baseMetrics,...(model.extraDefinitions??[])];
  const select=element('metricGroup');
  const available=[...new Set(metrics.map(metric=>metric[3]??'Osnovni'))];
  if(!available.includes(metricGroup)) metricGroup='Osnovni';
  if(select.options.length!==available.length) {
    select.replaceChildren(...available.map(name=>{const option=document.createElement('option');option.value=name;option.textContent=name;return option;}));
  }
  select.value=metricGroup;
  if((metrics[selected]?.[3]??'Osnovni')!==metricGroup)selected=metrics.findIndex(m=>(m[3]??'Osnovni')===metricGroup);
  renderSummary();
  renderResilience();
  renderCardio();
  if (days.length) {
    const periods = groups(model);
    renderTable(periods);
    renderChart(periods);
    renderRecovery();
  }
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    const response = await fetch('/api/health', {cache:'no-store'});
    if (response.status === 401) {
      document.querySelector('main').hidden = true;
      location.replace('/login');
      return;
    }
    if (!response.ok) throw new Error('Health data unavailable');
    model = await response.json();
    render();
    document.querySelector('main').hidden = false;
  } catch {
    element('notice').textContent = 'Podaci trenutačno nisu dostupni. Pokušat ću ponovno.';
  } finally {
    loading = false;
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => {
    if (tab.dataset.view === 'trends') {
      (element('charts').hidden ? element('empty') : element('charts')).scrollIntoView({behavior:'smooth'});
      return;
    }
    view = tab.dataset.view;
    render();
  });
}

element('metricGroup').addEventListener('change',event=>{metricGroup=event.target.value;render();});

element('connect').addEventListener('click', async event => {
  if(model?.connection && model.connection.state!=='reconnect' && !confirm('Oura će zatražiti dodatna odobrenja za podatke o srcu, kisiku, pulsu, treninzima i sesijama. Koristi isti Oura račun. Povijest Oure će se ponovno uvesti; ručno uneseni tlak ostaje spremljen. Nastaviti?'))return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch('/oura/connect', {method:'POST', redirect:'error'});
    if (!response.ok) throw new Error('Oura unavailable');
    const {destination} = await response.json();
    location.assign(destination);
  } catch {
    element('notice').textContent = 'Povezivanje trenutačno nije dostupno. Učitaj stranicu ponovno.';
    button.disabled = false;
  }
});

element('refresh').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch('/api/health/sync', {method:'POST'});
    if (response.status !== 202) throw new Error('Sync unavailable');
    await load();
    setTimeout(load,2000);
  } catch {
    element('notice').textContent = 'Osvježavanje trenutačno nije dostupno.';
  } finally {
    button.disabled = false;
  }
});

window.addEventListener('pageshow', event => {
  if (event.persisted) document.querySelector('main').hidden = true;
  load();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
setInterval(() => {
  if (!document.hidden) load();
},30000);

