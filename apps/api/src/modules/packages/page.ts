/**
 * Trang bọc gói SCORM, chạy ở miền nội dung riêng (không phải miền của trang học): định nghĩa đối tượng API
 * (SCORM 1.2: window.API; SCORM 2004: window.API_1484_11) rồi mở nội dung trong khung con cùng miền,
 * để nội dung tìm thấy API ở window.parent như chuẩn yêu cầu. Lưu dữ liệu bằng Commit về máy chủ; báo trạng thái
 * cho trang học bằng postMessage (chỉ gửi tới đúng miền trang học).
 */
export function wrapperPage(p: { standard: 'SCORM12' | 'SCORM2004'; title: string; parentOrigin: string; nonce: string; base: string }) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(p.title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style nonce="${p.nonce}">html,body{margin:0;height:100%;background:#fff;font-family:system-ui,sans-serif}iframe{border:0;width:100%;height:100%;display:block}#msg{padding:24px;color:#474c55}</style></head>
<body><div id="msg" role="status">Đang mở bài học…</div>
<script nonce="${p.nonce}">${runtimeJs(p.standard, p.parentOrigin, p.base)}</script></body></html>`;
}

function runtimeJs(std: string, parentOrigin: string, base: string) {
  return `(function(){
var V=${JSON.stringify(std)}, PARENT=${JSON.stringify(parentOrigin)}, BASE=${JSON.stringify(base)}, S12=V==='SCORM12';
var data={}, state=0, last=0, dirty=false, started=Date.now(), launch='', review=false;
var RO=/^cmi\\.(core\\.(student_id|student_name|credit|entry|total_time|lesson_mode)|launch_data|student_data\\.|learner_id|learner_name|credit|mode|entry|total_time|completion_threshold|scaled_passing_score|time_limit_action|max_time_allowed)/;
var WO=/^cmi\\.(core\\.)?(exit|session_time)$/;
var W12=[/^cmi\\.core\\.(lesson_location|lesson_status|exit|session_time)$/,/^cmi\\.core\\.score\\.(raw|min|max)$/,/^cmi\\.(suspend_data|comments)$/,/^cmi\\.student_preference\\.(audio|language|speed|text)$/,/^cmi\\.objectives\\.\\d+\\.(id|status|score\\.(raw|min|max))$/,/^cmi\\.interactions\\.\\d+\\.(id|time|type|weighting|student_response|result|latency|objectives\\.\\d+\\.id|correct_responses\\.\\d+\\.pattern)$/];
var W04=[/^cmi\\.(location|completion_status|success_status|exit|session_time|suspend_data|progress_measure)$/,/^cmi\\.score\\.(scaled|raw|min|max)$/,/^cmi\\.learner_preference\\.(audio_level|language|delivery_speed|audio_captioning)$/,/^cmi\\.comments_from_learner\\.\\d+\\.(comment|location|timestamp)$/,/^cmi\\.objectives\\.\\d+\\.(id|success_status|completion_status|progress_measure|description|score\\.(scaled|raw|min|max))$/,/^cmi\\.interactions\\.\\d+\\.(id|type|timestamp|weighting|learner_response|result|latency|description|objectives\\.\\d+\\.id|correct_responses\\.\\d+\\.pattern)$/,/^adl\\.nav\\.request$/];
var W=S12?W12:W04;
var CHILD={'cmi.core':'student_id,student_name,lesson_location,credit,lesson_status,entry,score,total_time,lesson_mode,exit,session_time','cmi.core.score':'raw,min,max','cmi.score':'scaled,raw,min,max','cmi.objectives':S12?'id,score,status':'id,score,success_status,completion_status,progress_measure,description','cmi.interactions':S12?'id,objectives,time,type,correct_responses,weighting,student_response,result,latency':'id,type,objectives,timestamp,correct_responses,weighting,learner_response,result,latency,description','cmi.student_preference':'audio,language,speed,text','cmi.learner_preference':'audio_level,language,delivery_speed,audio_captioning','cmi.comments_from_learner':'comment,location,timestamp'};
var MSG={0:'No error',101:'General exception',102:'General initialization failure',103:'Already initialized',104:'Content instance terminated',112:'Termination before initialization',113:'Termination after termination',122:'Retrieve data before initialization',123:'Retrieve data after termination',132:'Store data before initialization',133:'Store data after termination',142:'Commit before initialization',143:'Commit after termination',201:'Invalid argument',202:'Element cannot have children',203:'Element not an array',301:S12?'Not initialized':'General get failure',351:'General set failure',391:'General commit failure',401:S12?'Not implemented error':'Undefined data model element',402:S12?'Invalid set value, element is a keyword':'Unimplemented data model element',403:S12?'Element is read only':'Data model element value not initialized',404:S12?'Element is write only':'Data model element is read only',405:S12?'Incorrect data type':'Data model element is write only',406:'Data model element type mismatch',407:'Data model element value out of range'};
function err(c){last=c;return c;}
function ok(){last=0;}
function writable(k){for(var i=0;i<W.length;i++)if(W[i].test(k))return true;return false;}
function count(prefix){var n=-1,re=new RegExp('^'+prefix.replace(/\\./g,'\\\\.')+'\\\\.(\\\\d+)\\\\.');for(var k in data){var m=re.exec(k);if(m&&+m[1]>n)n=+m[1];}return n+1;}
function status(){return S12?data['cmi.core.lesson_status']:(data['cmi.completion_status']+'/'+data['cmi.success_status']);}
function send(finish){
  var body={values:{},finish:!!finish,elapsedSec:Math.round((Date.now()-started)/1000)};
  for(var k in data)if(writable(k))body.values[k]=data[k];
  dirty=false;
  return fetch(BASE+'commit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),keepalive:!!finish,credentials:'omit'})
    .then(function(r){return r.json();}).then(function(j){if(window.parent!==window)window.parent.postMessage({type:'lms-package',status:j},PARENT);return true;})
    .catch(function(){dirty=true;return false;});
}
function init(){if(state===1)return err(S12?101:103),'false';if(state===2)return err(S12?101:104),'false';state=1;started=Date.now();ok();return 'true';}
function fin(){if(state===0)return err(S12?301:112),'false';if(state===2)return err(S12?101:113),'false';state=2;send(true);ok();return 'true';}
function get(k){
  k=String(k||'');
  if(state===0)return err(S12?301:122),'';
  if(state===2&&!S12)return err(123),'';
  if(!k)return err(S12?201:301),'';
  var m=/^(.*)\\._(children|count|version)$/.exec(k);
  if(m){if(m[2]==='version'&&!S12&&m[1]==='cmi'){ok();return '1.0';}
    if(m[2]==='children'){if(CHILD[m[1]]){ok();return CHILD[m[1]];}return err(S12?202:301),'';}
    if(m[2]==='count'){if(/(objectives|interactions|comments_from_learner|correct_responses)$/.test(m[1])){ok();return String(count(m[1]));}return err(S12?203:301),'';}}
  if(WO.test(k))return err(S12?404:405),'';
  if(Object.prototype.hasOwnProperty.call(data,k)){ok();return data[k];}
  if(writable(k)||RO.test(k)){if(S12){ok();return '';}return err(403),'';}
  return err(401),'';
}
var VOC={'cmi.core.lesson_status':['passed','completed','failed','incomplete','browsed','not attempted'],'cmi.completion_status':['completed','incomplete','not attempted','unknown'],'cmi.success_status':['passed','failed','unknown'],'cmi.core.exit':['time-out','suspend','logout',''],'cmi.exit':['time-out','suspend','logout','normal','']};
function set(k,v){
  k=String(k||'');v=v===undefined||v===null?'':String(v);
  if(state===0)return err(S12?301:132),'false';
  if(state===2)return err(S12?101:133),'false';
  if(/\\._(children|count|version)$/.test(k))return err(S12?402:404),'false';
  if(RO.test(k))return err(S12?403:404),'false';
  if(!writable(k))return err(S12?(k.indexOf('cmi.')===0?401:201):401),'false';
  if(VOC[k]&&VOC[k].indexOf(v)<0)return err(S12?405:406),'false';
  if(/score\\.(raw|min|max|scaled)$|progress_measure$/.test(k)){var n=Number(v);if(v===''||!isFinite(n))return err(S12?405:406),'false';
    if(/scaled$/.test(k)&&(n<-1||n>1))return err(407),'false';if(/progress_measure$/.test(k)&&(n<0||n>1))return err(407),'false';}
  var a=/^(cmi\\.(?:objectives|interactions|comments_from_learner))\\.(\\d+)\\./.exec(k);
  if(a&&+a[2]>count(a[1]))return err(S12?201:351),'false';
  if(review){ok();return 'true';}
  data[k]=v;dirty=true;ok();return 'true';
}
function commit(){if(state===0)return err(S12?301:142),'false';if(state===2)return err(S12?101:143),'false';if(dirty)send(false);ok();return 'true';}
function code(){return String(last);}
function str(c){return MSG[+c]||'';}
if(S12)window.API={LMSInitialize:init,LMSFinish:fin,LMSGetValue:get,LMSSetValue:set,LMSCommit:commit,LMSGetLastError:code,LMSGetErrorString:str,LMSGetDiagnostic:str};
else window.API_1484_11={Initialize:init,Terminate:fin,GetValue:get,SetValue:set,Commit:commit,GetLastError:code,GetErrorString:str,GetDiagnostic:str};
setInterval(function(){if(state===1&&dirty)send(false);},30000);
window.addEventListener('pagehide',function(){if(state===1)send(true);});
fetch(BASE+'init',{credentials:'omit'}).then(function(r){if(!r.ok)throw new Error(r.status);return r.json();}).then(function(j){
  data=j.values;launch=j.launch;review=!!j.review;
  var f=document.createElement('iframe');f.title=j.title;f.src=BASE+'c/'+launch;f.allow='fullscreen; autoplay';
  document.getElementById('msg').remove();document.body.appendChild(f);
}).catch(function(){document.getElementById('msg').textContent='Không mở được bài. Hãy tải lại trang.';});
})();`;
}
