'use strict';
const VALID_PARKS = new Set(['feu','transmission']);
const READ_CACHE_TTL_MS = 30000;
const readCache = new Map();
let githubPauseUntil = 0;
function githubRateLimit(res, body) {
  const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
  const retry = res.headers.get('retry-after');
  const retryMs = retry ? (/^\d+(?:\.\d+)?$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry)) : 0;
  const isRateLimit = res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || /rate.?limit|abuse detection/i.test(String(body && body.message || ''))));
  if (!isRateLimit) return null;
  const until = Math.max(Date.now() + 1000, Number.isFinite(retryMs) && retryMs > 0 ? retryMs : 0, Number.isFinite(reset) && reset > 0 ? reset : 0, Date.now() + 60000);
  githubPauseUntil = Math.max(githubPauseUntil, until);
  const err = new Error('Limite GitHub atteinte.'); err.status = 429; err.retryAt = new Date(githubPauseUntil).toISOString(); return err;
}
function assertGitHubAvailable() { if (githubPauseUntil > Date.now()) { const err = new Error('Limite GitHub atteinte.'); err.status = 429; err.retryAt = new Date(githubPauseUntil).toISOString(); throw err; } if (githubPauseUntil) githubPauseUntil = 0; }
function dataPath(parc){const dir=String(process.env.GITHUB_DATA_DIR||'data').replace(/^\/+|\/+$/g,'');if(!/^[a-zA-Z0-9._/-]+$/.test(dir)||dir.split('/').includes('..'))throw new Error('GITHUB_DATA_DIR invalide.');return (dir?dir+'/':'')+parc+'.json';}
function config(){const token=process.env.GITHUB_TOKEN,repo=process.env.GITHUB_REPO;if(!token||!repo)throw new Error('Configuration GitHub manquante (GITHUB_TOKEN, GITHUB_REPO).');const parts=repo.split('/');if(parts.length!==2||parts.some(x=>!x))throw new Error('GITHUB_REPO doit être au format owner/repo.');return {token,owner:parts[0],repo:parts[1],branch:process.env.GITHUB_BRANCH||'main'};}
function apiUrl(path){const c=config();return 'https://api.github.com/repos/'+encodeURIComponent(c.owner)+'/'+encodeURIComponent(c.repo)+'/contents/'+path.split('/').map(encodeURIComponent).join('/');}
function headers(){return Object.assign({'Accept':'application/vnd.github+json','Authorization':'Bearer '+config().token,'X-GitHub-Api-Version':'2022-11-28'}, {'Content-Type':'application/json'});}
function emptyState(){return {records:[],schoolState:null,schoolVersion:0};}
function decodeContent(b64){try{return JSON.parse(Buffer.from(b64,'base64').toString('utf8'));}catch(e){throw new Error('Le fichier de données GitHub est un JSON invalide.');}}
async function readRepo(parc,useCache){const cached=readCache.get(parc);if(useCache&&cached&&Date.now()-cached.at<READ_CACHE_TTL_MS)return JSON.parse(JSON.stringify(cached.value));assertGitHubAvailable();const c=config(),url=apiUrl(dataPath(parc))+'?ref='+encodeURIComponent(c.branch);const r=await fetch(url,{headers:headers()});if(r.status===404){const value={state:emptyState(),sha:null};readCache.set(parc,{at:Date.now(),value:value});return value;}const body=await r.json().catch(()=>({}));if(!r.ok){const limited=githubRateLimit(r,body);if(limited)throw limited;throw new Error('Lecture GitHub impossible ('+r.status+'): '+(body.message||r.statusText));}const value={state:Object.assign(emptyState(),decodeContent(body.content||'')),sha:body.sha};readCache.set(parc,{at:Date.now(),value:value});return value;}
async function writeRepo(parc,state,sha){assertGitHubAvailable();const c=config(),path=dataPath(parc);const payload={message:'Mise à jour flotte '+parc+' — '+new Date().toISOString()+' [skip ci]',content:Buffer.from(JSON.stringify(state,null,2)+'\n','utf8').toString('base64'),branch:c.branch};if(sha)payload.sha=sha;return fetch(apiUrl(path),{method:'PUT',headers:headers(),body:JSON.stringify(payload)});}
function validState(s){if(!s||typeof s!=='object'||Array.isArray(s))return emptyState();const state=emptyState();state.records=Array.isArray(s.records)?JSON.parse(JSON.stringify(s.records)):[];['schoolState','schoolVersion','tabLabels','tabLabelsVersion','feuTabLabels','feuTabLabelsVersion'].forEach(function(k){if(Object.prototype.hasOwnProperty.call(s,k))state[k]=s[k];});return state;}
function byId(records){const m={};records.forEach(r=>{if(r&&r.id!=null)m[String(r.id)]=r;});return m;}
function publicRecord(r){return Object.assign({},r);}
function apiMeta(s){return s;}
const ID_LIST_FIELDS_ = { annonces: true, defauts: true, manques: true, ctrls: true, prets: true };
function same_(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function stableJson_(value){if(Array.isArray(value))return '['+value.map(stableJson_).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(function(k){return JSON.stringify(k)+':'+stableJson_(value[k]);}).join(',')+'}';return JSON.stringify(value);}
function sameState_(a,b){return stableJson_(a)===stableJson_(b);}
function hasIdList_(v) { return Array.isArray(v) && v.every(function(x) { return x && typeof x === 'object' && x.id != null; }); }
function listConflict_(base, local, remote) {
  base = Array.isArray(base) ? base : []; local = Array.isArray(local) ? local : []; remote = Array.isArray(remote) ? remote : [];
  var bm = {}, lm = {}, rm = {};
  base.forEach(function(x) { bm[String(x.id)] = x; });
  local.forEach(function(x) { lm[String(x.id)] = x; });
  remote.forEach(function(x) { rm[String(x.id)] = x; });
  var ids = {};
  Object.keys(bm).concat(Object.keys(lm), Object.keys(rm)).forEach(function(id) { ids[id] = true; });
  return Object.keys(ids).some(function(id) {
    var b = bm[id], l = lm[id], r = rm[id];
    // Une suppression explicite l'emporte sur les modifications concurrentes :
    // elle ne doit pas devenir un conflit résolu ensuite en faveur d'une copie active.
    if ((b && b.deleted) || (l && l.deleted) || (r && r.deleted)) return false;
    if (!b) return false; // élément ajouté séparément n'entre pas en conflit.
    if (!l || !r) return (!l && r && !same_(r, b)) || (!r && l && !same_(l, b));
    return objectConflict_(b, l, r);
  });
}
function objectConflict_(base, local, remote) {
  var keys = {};
  Object.keys(base || {}).concat(Object.keys(local || {}), Object.keys(remote || {})).forEach(function(k) { keys[k] = true; });
  return Object.keys(keys).some(function(k) {
    var b = Object.prototype.hasOwnProperty.call(base || {}, k) ? base[k] : undefined;
    var l = Object.prototype.hasOwnProperty.call(local || {}, k) ? local[k] : undefined;
    var r = Object.prototype.hasOwnProperty.call(remote || {}, k) ? remote[k] : undefined;
    if (same_(l, b) || same_(r, b) || same_(l, r)) return false;
    return true;
  });
}
// Pour les points de défaut/manque, une suppression est irréversible : une
// copie active d'un autre appareil ne peut ni annuler ni effacer le tombstone.
function mergeIssueList_(base, local, remote) {
  base = Array.isArray(base) ? base : []; local = Array.isArray(local) ? local : []; remote = Array.isArray(remote) ? remote : [];
  var bm = {}, lm = {}, rm = {}, order = [];
  function indexIssues(list, map) { list.forEach(function(x) { if (!x || x.id == null) return; var id = String(x.id); if (!Object.prototype.hasOwnProperty.call(map, id)) order.push(id); if (!map[id] || (x.deleted && !map[id].deleted) || (x.deleted && map[id].deleted && String(x.deletedAt || '') > String(map[id].deletedAt || ''))) map[id] = x; }); }
  indexIssues(remote, rm); indexIssues(local, lm); indexIssues(base, bm);
  var seen = {};
  return order.filter(function(id) { if (seen[id]) return false; seen[id] = true; return true; }).map(function(id) {
    var b = bm[id], l = lm[id], r = rm[id], tombstone = [b, l, r].filter(function(x) { return x && x.deleted; }).sort(function(a, c) { return String(c.deletedAt || '').localeCompare(String(a.deletedAt || '')); })[0];
    if (tombstone) { var deleted = {}; Object.keys(tombstone).forEach(function(k) { deleted[k] = tombstone[k]; }); deleted.deleted = true; return deleted; }
    if (!b) return l && r ? mergeObject_(null, l, r) : (l || r);
    if (!l && !r) return null;
    if (!l) return same_(r, b) ? null : r;
    if (!r) return same_(l, b) ? null : l;
    return mergeObject_(b, l, r);
  }).filter(function(x) { return x !== null; });
}
function mergeIdList_(base, local, remote) {
  base = Array.isArray(base) ? base : []; local = Array.isArray(local) ? local : []; remote = Array.isArray(remote) ? remote : [];
  var bm = {}, lm = {}, rm = {}, order = [];
  function index(list, map) { list.forEach(function(x) { if (!x || typeof x !== 'object' || x.id == null) return; var id = String(x.id); if (!Object.prototype.hasOwnProperty.call(map, id)) order.push(id); if (!map[id] || (x.deleted && !map[id].deleted) || (x.deleted && map[id].deleted && String(x.deletedAt || '') > String(map[id].deletedAt || ''))) map[id] = x; }); }
  // Ordre stable: contenu serveur en premier, puis ajouts locaux et base.
  index(remote, rm); index(local, lm); index(base, bm);
  var seen = {};
  return order.filter(function(id) { if (seen[id]) return false; seen[id] = true; return true; }).map(function(id) {
    var b = bm[id], l = lm[id], r = rm[id], tombstone = [b, l, r].filter(function(x) { return x && x.deleted; }).sort(function(a, c) { return String(c.deletedAt || '').localeCompare(String(a.deletedAt || '')); })[0];
    // Tous les champs liste ID (annonces, points, contrôles, prêts) sont
    // supprimés de façon irréversible : le tombstone gagne sur chaque copie active.
    if (tombstone) { var deleted = {}; Object.keys(tombstone).forEach(function(k) { deleted[k] = tombstone[k]; }); deleted.deleted = true; return deleted; }
    if (!b) return l && r ? mergeObject_(null, l, r) : (l || r);
    if (!l && !r) return null;
    if (!l) return same_(r, b) ? null : r;
    if (!r) return same_(l, b) ? null : l;
    return mergeObject_(b, l, r);
  }).filter(function(x) { return x !== null; });
}
function mergeObject_(base, local, remote) {
  if (!local || typeof local !== 'object' || Array.isArray(local) || !remote || typeof remote !== 'object' || Array.isArray(remote)) return same_(local, base) ? remote : local;
  var out = {}, keys = {};
  Object.keys(base || {}).forEach(function(k) { keys[k] = true; });
  Object.keys(local || {}).forEach(function(k) { keys[k] = true; });
  Object.keys(remote || {}).forEach(function(k) { keys[k] = true; });
  Object.keys(keys).forEach(function(k) {
    var b = base && Object.prototype.hasOwnProperty.call(base, k) ? base[k] : undefined;
    var l = Object.prototype.hasOwnProperty.call(local, k) ? local[k] : undefined;
    var r = Object.prototype.hasOwnProperty.call(remote, k) ? remote[k] : undefined;
    var result;
    if ((k === 'defauts' || k === 'manques') && hasIdList_(l) && hasIdList_(r)) result = mergeIssueList_(b, l, r);
    else if (ID_LIST_FIELDS_[k] && hasIdList_(l) && hasIdList_(r)) result = mergeIdList_(b, l, r);
    else if (l && r && typeof l === 'object' && typeof r === 'object' && !Array.isArray(l) && !Array.isArray(r)) result = mergeObject_(b, l, r);
    else if (same_(l, b)) result = r;
    else if (same_(r, b) || same_(l, r)) result = l;
    else result = r; // même champ/élément changé des deux côtés: valeur serveur prioritaire.
    if (result !== undefined) out[k] = result;
  });
  return out;
}


function vehicleSave(state,body){const rec=body.record||{},id=String(rec.id||''),incoming={};if(!id||id.length>200)throw new Error('Identifiant invalide.');Object.keys(rec).forEach(k=>{if(!['version','updatedAt','updatedBy','deleted'].includes(k))incoming[k]=rec[k];});let fields=Array.isArray(body.changedFields)?body.changedFields.slice():[];if(!fields.length&&!body.deleted)fields=Object.keys(incoming).filter(k=>k!=='id');fields=fields.filter((k,i)=>k!=='id'&&!['version','updatedAt','updatedBy','deleted'].includes(k)&&fields.indexOf(k)===i);const map=byId(state.records),old=map[id],version=old?Number(old.version)||0:0;let merged=old?JSON.parse(JSON.stringify(old)):{id};
if(old&&Number(body.baseVersion||0)!==version){const base=body.baseData||{},conflicts=[];fields.forEach(k=>{const was=Object.prototype.hasOwnProperty.call(base,k)?base[k]:undefined,now=Object.prototype.hasOwnProperty.call(old,k)?old[k]:undefined,val=Object.prototype.hasOwnProperty.call(incoming,k)?incoming[k]:undefined;const mergeable=ID_LIST_FIELDS_[k]&&hasIdList_(was)&&hasIdList_(now)&&hasIdList_(val);if(mergeable?listConflict_(was,val,now):(!same_(now,was)&&!same_(val,now)))conflicts.push(k);});if(conflicts.length||(body.deleted&&old.deleted!==!!body.baseDeleted&&!old.deleted))return {ok:false,conflict:true,fields:conflicts,record:publicRecord(old),message:'Conflit sur le même enregistrement.'};}
fields.forEach(k=>{if(!Object.prototype.hasOwnProperty.call(incoming,k)){delete merged[k];return;}const local=incoming[k],remote=old&&old[k],base=body.baseData&&body.baseData[k];if((k==='defauts'||k==='manques')&&hasIdList_(local)&&hasIdList_(remote))merged[k]=mergeIssueList_(Array.isArray(base)?base:[],local,remote);else if(ID_LIST_FIELDS_[k]&&hasIdList_(local)&&hasIdList_(remote))merged[k]=mergeIdList_(Array.isArray(base)?base:[],local,remote);else merged[k]=local;});merged.id=id;let order=Number(merged.ordre);if(!Number.isFinite(order))order=old?Number(old.ordre)||state.records.indexOf(old):(state.records.length+1);merged.ordre=order;const next=Object.assign({},merged,{version:version+1,updatedAt:new Date().toISOString(),updatedBy:String(body.updatedBy||'utilisateur').slice(0,120),deleted:!!body.deleted});if(old)state.records=state.records.map(x=>String(x.id)===id?next:x);else state.records.push(next);return {ok:true,record:publicRecord(next)};}
function schoolSave(state,body){const meta=state.schoolState,version=Number(state.schoolVersion)||0,s=body.schoolState||{};if(s.current!=null&&(typeof s.current!=='string'||!/^[0-9]+\/[0-9]{2,4}$/.test(s.current)))throw new Error('Identifiant d’école invalide.');let deleted=Array.isArray(s.deletedSchools)?s.deletedSchools.filter((id,i,a)=>typeof id==='string'&&/^[0-9]+\/[0-9]{2,4}$/.test(id)&&a.indexOf(id)===i):[];if(meta&&Array.isArray(meta.deletedSchools))deleted=deleted.concat(meta.deletedSchools.filter(id=>!deleted.includes(id)));const schools=Array.isArray(s.schools)?s.schools.filter((id,i,a)=>typeof id==='string'&&/^[0-9]+\/[0-9]{2,4}$/.test(id)&&a.indexOf(id)===i&&!deleted.includes(id)):[];if(meta&&Array.isArray(meta.schools))meta.schools.forEach(id=>{if(!deleted.includes(id)&&!schools.includes(id))schools.push(id);});if(s.current&&!deleted.includes(s.current)&&!schools.includes(s.current))schools.push(s.current);const current=deleted.includes(s.current)?null:(s.current||null);if(Number(body.baseVersion||0)!==version)return {ok:false,conflict:true,version,schoolState:meta,message:'École active modifiée sur un autre appareil.'};const clean={current,schools,deletedSchools:deleted};state.schoolState=clean;state.schoolVersion=version+1;return {ok:true,version:state.schoolVersion,schoolState:clean};}
function tabLabelsSave(state,body){const defaults={PS:'Groupe 1',WS:'Groupe 2',Divers:'Groupe 3',G4:'Groupe 4'},version=Number(state.tabLabelsVersion)||0,input=body.labels||{},labels={};Object.keys(defaults).forEach(id=>{const value=typeof input[id]==='string'?input[id].trim():'';if(!value||value.length>40)throw new Error('Chaque nom d’onglet doit contenir de 1 à 40 caractères.');labels[id]=value;});if(new Set(Object.values(labels).map(x=>x.toLocaleLowerCase('fr-FR'))).size!==4)throw new Error('Les quatre noms de groupe doivent être distincts.');if(same_(labels,state.tabLabels||defaults))return {ok:true,version,labels};/* Les libellés forment un unique petit jeu de préférences : appliquer la dernière sauvegarde valide même si le client a une baseVersion périmée. La nouvelle version retournée resynchronise immédiatement le client. */state.tabLabels=labels;state.tabLabelsVersion=version+1;return {ok:true,version:state.tabLabelsVersion,labels};}
function saveFeuTabLabels(state,body){const result=tabLabelsSave(Object.assign({},state,{tabLabels:state.feuTabLabels,tabLabelsVersion:state.feuTabLabelsVersion}),body);state.feuTabLabels=result.labels;state.feuTabLabelsVersion=result.version;return result;}
function applyVehicleBatch(state,body){
  const changes=Array.isArray(body&&body.changes)?body.changes:[];
  if(!changes.length||changes.length>500)throw new Error('Lot de modifications invalide.');
  const results=[];
  for(const change of changes){
    if(!change||typeof change!=='object'||!change.record||typeof change.record!=='object')throw new Error('Modification de véhicule invalide.');
    const recordId=String(change.record.id||''),existing=(state.records||[]).find(x=>x&&String(x.id)===recordId);
    const incoming=change.record||{},fields=Array.isArray(change.changedFields)?change.changedFields:[];
    const noFieldChange=existing&&fields.every(k=>Object.prototype.hasOwnProperty.call(existing,k)===Object.prototype.hasOwnProperty.call(incoming,k)&&same_(existing[k],incoming[k]));
    if(noFieldChange&&!!existing.deleted===!!change.deleted){results.push(publicRecord(existing));continue;}
    const result=vehicleSave(state,change);
    if(result.conflict){
      const id=String((change.record||{}).id||''),current=(state.records||[]).find(x=>x&&String(x.id)===id);
      change.baseVersion=Number(current&&current.version)||0;
      change.baseData=current?JSON.parse(JSON.stringify(current)):{id:id};
      change.baseDeleted=!!(current&&current.deleted);
      const retried=vehicleSave(state,change);
      if(retried.conflict)throw new Error('La mutation n’a pas pu être rebasée sur la dernière version.');
      results.push(retried.record);
    }else results.push(result.record);
  }
  return results;
}
async function persistBatch(parc,arg){
  const loaded=await readRepo(parc,false),state=validState(loaded.state);
  const records=applyVehicleBatch(state,arg||{});
  if(sameState_(loaded.state,state)){readCache.delete(parc);return {status:200,result:{ok:true,records:records,unchanged:true}};}
  const res=await writeRepo(parc,state,loaded.sha);
  if(res.ok){readCache.delete(parc);return {status:200,result:{ok:true,records:records}};}
  const err=await res.json().catch(()=>({})),limited=githubRateLimit(res,err);
  if(limited)throw limited;
  if(res.status===409||res.status===422){readCache.delete(parc);throw new Error('Écriture GitHub impossible : SHA modifié par une écriture concurrente.');}
  throw new Error('Écriture GitHub impossible ('+res.status+'): '+(err.message||res.statusText));
}
function applyAction(state,method,arg,parc){state=validState(state);switch(method){case 'getData':{let records=state.records.filter(x=>x);const since=String(arg&&typeof arg==='object'?(arg.since||''):(arg||''));if(since)records=records.filter(x=>String(x.updatedAt||'')>since);records.sort((a,b)=>String(a.updatedAt||'').localeCompare(String(b.updatedAt||'')));return {result:{ok:true,records:records.map(publicRecord),schoolState:state.schoolState,schoolVersion:Number(state.schoolVersion)||0,tabLabels:parc==='transmission'?Object.assign({PS:'Groupe 1',WS:'Groupe 2',Divers:'Groupe 3',G4:'Groupe 4'},state.tabLabels||{}):undefined,tabLabelsVersion:parc==='transmission'?(Number(state.tabLabelsVersion)||0):undefined,feuTabLabels:parc==='feu'?Object.assign({PS:'Groupe 1',WS:'Groupe 2',Divers:'Groupe 3',G4:'Groupe 4'},state.feuTabLabels||{}):undefined,feuTabLabelsVersion:parc==='feu'?(Number(state.feuTabLabelsVersion)||0):undefined,serverTime:new Date().toISOString()},state};}case 'saveVehicle':return {result:vehicleSave(state,arg||{}),state};case 'saveSchoolState':return {result:schoolSave(state,arg||{}),state};case 'saveTabLabels':return parc==='transmission'?{result:tabLabelsSave(state,arg||{}),state}:{result:{ok:false,error:'Action réservée au parc Transmission.'},state};case 'saveFeuTabLabels':return parc==='feu'?{result:saveFeuTabLabels(state,arg||{}),state}:{result:{ok:false,error:'Action réservée au parc Feu.'},state};default:return {bad:true};}}
async function persistAction(parc,method,arg){if(method==='saveBatch')return persistBatch(parc,arg);for(let attempt=0;attempt<3;attempt++){const loaded=await readRepo(parc,method==='getData'&&!(arg&&arg.fresh)),state=validState(loaded.state),retryArg=Object.assign({},arg&&typeof arg==='object'?arg:{});if(typeof arg!=='object'&&arg!==undefined)retryArg.since=arg;if(attempt>0&&method==='saveSchoolState')retryArg.baseVersion=Number(state.schoolVersion)||0;let applied=applyAction(state,method,arg,parc);if(applied.bad)return {status:400,result:{ok:false,error:'Action inconnue.'}};if(!['saveVehicle','saveSchoolState','saveTabLabels','saveFeuTabLabels'].includes(method))return {status:200,result:applied.result};if(applied.result.conflict){
      // Conflit de révision client : relire la dernière version et rebaser la
      // mutation. Pour un même enregistrement, la dernière écriture reçue gagne.
      if(method==='saveVehicle'){const rec=(state.records||[]).find(x=>x&&String(x.id)===String((retryArg.record||{}).id));retryArg.baseVersion=Number(rec&&rec.version)||0;retryArg.baseData=rec?JSON.parse(JSON.stringify(rec)):{id:String((retryArg.record||{}).id||'')};retryArg.baseDeleted=!!(rec&&rec.deleted);}
      else if(method==='saveSchoolState')retryArg.baseVersion=Number(state.schoolVersion)||0;

      applied=applyAction(state,method,retryArg,parc);
      if(applied.result&&applied.result.conflict)throw new Error('La mutation n’a pas pu être rebasée sur la dernière version.');
    }
    if(sameState_(loaded.state,applied.state)){readCache.delete(parc);return {status:200,result:applied.result};}
    const res=await writeRepo(parc,applied.state,loaded.sha);if(res.ok){readCache.delete(parc);return {status:200,result:applied.result};}const err=await res.json().catch(()=>({}));const limited=githubRateLimit(res,err);if(limited)throw limited;if(res.status===409||res.status===422){readCache.delete(parc);if(attempt<2)continue;throw new Error('Écriture GitHub impossible après plusieurs tentatives.');}throw new Error('Écriture GitHub impossible ('+res.status+'): '+(err.message||res.statusText));}throw new Error('Écriture GitHub impossible après plusieurs tentatives.');}
module.exports=async function(req,res){if(req.method!=='POST')return res.status(405).json({ok:false,error:'Méthode HTTP non autorisée.'});try{const body=req.body||{},method=body.method,writeMethods=['saveVehicle','saveBatch','saveSchoolState','saveTabLabels','saveFeuTabLabels'];if(writeMethods.includes(method)&&process.env.API_SECRET&&req.headers['x-api-secret']!==process.env.API_SECRET)return res.status(401).json({ok:false,error:'Secret API manquant ou invalide.'});const parc=String(body.parc||'');if(!VALID_PARKS.has(parc))return res.status(400).json({ok:false,error:'Parc invalide.'});const answer=await persistAction(parc,body.method,body.arg===undefined?{}:body.arg);return res.status(answer.status).json(answer.result);}catch(err){if(err&&err.status===429&&err.retryAt)return res.status(429).json({ok:false,error:'Limite GitHub atteinte.',message:'Limite GitHub atteinte.',rateLimitRetryAt:err.retryAt});console.error(err);return res.status(500).json({ok:false,error:err.message||'Erreur serveur.'});}};
