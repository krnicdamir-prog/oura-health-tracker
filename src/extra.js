// Explicit allowlist of Oura health summaries: no profile, raw sensor data, tags or device identifiers.
const fields = (prefix,names) => names.map(([key,label,unit='number',scale=1])=>[prefix+key,label,unit,key,scale]);
const scores = (prefix,names) => names.map(([key,label])=>[prefix+key,label,'score','contributors.'+key,1]);
export const sources = {
  sleep:{group:'San', fields:fields('sleep_',[
    ['average_breath','Disanje u snu (udisaja/min)','decimal'],['average_heart_rate','Prosječan noćni puls (bpm)','decimal'],
    ['efficiency','Efikasnost sna (%)'],['awake_time','Budnost u krevetu (h)','duration',1/60],
    ['light_sleep_duration','Lagani san (h)','duration',1/60],['latency','Uspavljivanje (min)','decimal',1/60],
    ['time_in_bed','Vrijeme u krevetu (h)','duration',1/60],['restless_periods','Nemirne epizode'],
    ['bedtime_start','Odlazak na spavanje','clock'],['bedtime_end','Buđenje','clock']])},
  daily_sleep:{group:'Sleep Score – doprinosi', fields:scores('sleep_score_',[
    ['deep_sleep','Duboki san · bodovi'],['efficiency','Efikasnost · bodovi'],['latency','Uspavljivanje · bodovi'],
    ['rem_sleep','REM · bodovi'],['restfulness','Mirnoća sna · bodovi'],['timing','Vrijeme sna · bodovi'],['total_sleep','Trajanje sna · bodovi']])},
  daily_readiness:{group:'Readiness – doprinosi',fields:[
    ...scores('readiness_', [['activity_balance','Ravnoteža aktivnosti'],['body_temperature','Tjelesna temperatura'],
      ['hrv_balance','HRV ravnoteža'],['previous_day_activity','Prethodna aktivnost'],['previous_night','Prethodna noć'],
      ['recovery_index','Indeks oporavka'],['resting_heart_rate','Puls u mirovanju · bodovi'],
      ['sleep_balance','Ravnoteža sna'],['sleep_regularity','Redovitost sna']]),
    ...fields('readiness_', [['temperature_trend_deviation','Trend temperature (°C)','temperature']])]},
  daily_activity:{group:'Aktivnost',fields:[
    ...fields('activity_',[
      ['active_calories','Aktivne kalorije (kcal)'],['total_calories','Ukupne kalorije (kcal)'],
      ['equivalent_walking_distance','Ekvivalent hodanja (km)','decimal',0.001],
      ['high_activity_time','Visoka aktivnost (h)','duration',1/60],['medium_activity_time','Srednja aktivnost (h)','duration',1/60],
      ['low_activity_time','Niska aktivnost (h)','duration',1/60],['sedentary_time','Sjedilačko vrijeme (h)','duration',1/60],
      ['resting_time','Vrijeme mirovanja (h)','duration',1/60],['non_wear_time','Bez prstena (h)','duration',1/60],
      ['average_met_minutes','Prosječni MET','decimal'],['high_activity_met_minutes','Visoki intenzitet (MET-min)'],
      ['medium_activity_met_minutes','Srednji intenzitet (MET-min)'],['low_activity_met_minutes','Niski intenzitet (MET-min)'],
      ['sedentary_met_minutes','Sjedilački MET-min'],['inactivity_alerts','Upozorenja o neaktivnosti'],
      ['target_calories','Cilj kalorija (kcal)'],['target_meters','Cilj ekvivalentnog hodanja (km)','decimal',0.001],
      ['meters_to_target','Do cilja hodanja (km)','decimal',0.001]]),
    ...scores('activity_score_', [['meet_daily_targets','Dnevni ciljevi'],['move_every_hour','Kretanje svaki sat'],
      ['recovery_time','Vrijeme oporavka'],['stay_active','Ostati aktivan'],['training_frequency','Učestalost treninga'],['training_volume','Volumen treninga']])]},
  daily_spo2:{group:'Disanje i stres',fields:[
    ['spo2_avg','Prosječni SpO₂ (%)','decimal','spo2_percentage.average',1],
    ['breathing_disturbance','Indeks poremećaja disanja','decimal','breathing_disturbance_index',1]]},
  daily_stress:{group:'Disanje i stres',fields:fields('stress_',[['stress_high','Visoki stres (h)','duration',1/60],
    ['recovery_high','Visoki oporavak (h)','duration',1/60]])},
  daily_resilience:{group:'Disanje i stres',fields:scores('resilience_',[['stress','Resilience · stres'],
    ['daytime_recovery','Resilience · dnevni oporavak'],['sleep_recovery','Resilience · noćni oporavak']])},
  workout:{group:'Treninzi i sesije',fields:fields('workout_', [['count','Broj treninga'],['duration','Trajanje treninga (min)','decimal'],
    ['calories','Kalorije na treningu (kcal)'],['distance','Udaljenost treninga (km)','decimal']])},
  session:{group:'Treninzi i sesije',fields:fields('session_', [['count','Broj vođenih/slobodnih sesija'],['duration','Trajanje sesija (min)','decimal']])},
  heartrate:{group:'Puls tijekom dana',fields:fields('heart_', [['mean','Prosječan puls (bpm)','decimal'],['min','Najniži zabilježen puls (bpm)'],
    ['max','Najviši zabilježen puls (bpm)'],['awake','Prosječan budni puls (bpm)','decimal'],['samples','Broj mjerenja pulsa']])}
};
export const extraDefinitions = Object.values(sources).flatMap(({group,fields})=>fields.map(([id,label,unit])=>[id,label,unit,group]));
const dayKey = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const localDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Zagreb',year:'numeric',month:'2-digit',day:'2-digit'});
const get = (obj,path)=>path.split('.').reduce((value,k)=>value?.[k],obj);
const average = a => a.length ? a.reduce((s,v)=>s+v,0)/a.length : null;
export function normalizeExtra(name,rows,start,end) {
  const definition=sources[name], groups=new Map(), result=new Map();
  if(!definition) return result;
  for(const item of rows) {
    if(!item||typeof item!=='object')continue;
    const day=name==='heartrate' && Number.isFinite(Date.parse(item.timestamp)) ? localDate.format(new Date(item.timestamp)) : item.day;
    if(!dayKey(day)||day<start||day>end)continue;
    if(name==='sleep'&&item.type!=='long_sleep')continue;
    if(!groups.has(day))groups.set(day,[]);
    groups.get(day).push(item);
  }
  for(const [day,items] of groups) {
    let source=items[items.length-1];
    if(name==='sleep') source=items.reduce((a,b)=>(b.total_sleep_duration??0)>(a.total_sleep_duration??0)?b:a);
    if(name==='workout'||name==='session') {
      const mins=items.map(x=>(Date.parse(x.end_datetime)-Date.parse(x.start_datetime))/60000).filter(v=>Number.isFinite(v)&&v>=0);
      const sum=key=>{const values=items.map(x=>x[key]).filter(Number.isFinite);return values.length?values.reduce((a,b)=>a+b,0):null;};
      const distance=sum('distance');
      source={count:items.length,duration:mins.length?mins.reduce((a,b)=>a+b,0):null,calories:sum('calories'),distance:distance===null?null:distance/1000};
    }
    if(name==='heartrate') {
      const valid=items.filter(x=>Number.isFinite(x.bpm)&&x.bpm>0);
      const bpms=valid.map(x=>x.bpm);
      if(!bpms.length)continue;
      source={mean:average(bpms),min:Math.min(...bpms),max:Math.max(...bpms),awake:average(valid.filter(x=>x.source==='awake').map(x=>x.bpm)),samples:valid.length};
    }
    const values={};
    for(const [id,,unit,path,scale] of definition.fields) {
      const value=get(source,path);
      if(unit==='clock' && typeof value==='string' && /T\d{2}:\d{2}/.test(value)) {
        const [h,m]=value.split('T')[1].slice(0,5).split(':').map(Number);
        if(h<24&&m<60) values[id]=h*60+m+(path==='bedtime_start'&&h<12?1440:0);
      } else if(Number.isFinite(value))values[id]=value*scale;
    }
    if(Object.keys(values).length)result.set(day,values);
  }
  return result;
}
