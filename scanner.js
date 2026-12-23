const preview = $('preview');
const video = $('video');
const status = message => { $('status').textContent = message; };

function findMarkers(pixels, width, height) {
  const mask = new Uint8Array(width * height);
  // Local paper brightness compensates for cast shadows and uneven lighting.
  const stride=width+1, sums=new Uint32Array(stride*(height+1));
  for(let y=0;y<height;y++){
    let row=0;
    for(let x=0;x<width;x++){
      const i=y*width+x,p=i*4;
      mask[i]=(pixels[p]+2*pixels[p+1]+pixels[p+2])>>2;
      row+=mask[i];
      sums[(y+1)*stride+x+1]=row+sums[y*stride+x+1];
    }
  }
  const r=Math.max(14,Math.round(Math.max(width,height)*.04));
  for(let y=0;y<height;y++){
    const t=Math.max(0,y-r),b=Math.min(height,y+r+1);
    for(let x=0;x<width;x++){
      const l=Math.max(0,x-r),h=Math.min(width,x+r+1);
      const mean=(sums[b*stride+h]-sums[t*stride+h]-sums[b*stride+l]+sums[t*stride+l])/((h-l)*(b-t));
      const i=y*width+x;
      mask[i]=mask[i]<mean*.75-6;
    }
  }
  const queue = new Int32Array(mask.length);
  const candidates = [];
  for(let start=0;start<mask.length;start++){
    if(!mask[start]) continue;
    let head=0, tail=1, left=width, right=0, top=height, bottom=0, sx=0, sy=0;
    queue[0]=start;
    mask[start]=0;
    while(head<tail){
      const i=queue[head++], x=i%width, y=Math.floor(i/width);
      left=Math.min(left,x); right=Math.max(right,x); top=Math.min(top,y); bottom=Math.max(bottom,y);
      sx+=x; sy+=y;
      const visit=j=>{ if(mask[j]){mask[j]=0;queue[tail++]=j;} };
      if(x>0) visit(i-1);
      if(x<width-1) visit(i+1);
      if(y>0) visit(i-width);
      if(y<height-1) visit(i+width);
    }
    const w=right-left+1,h=bottom-top+1;
    if(Math.min(w,h)>=9 && Math.max(w,h)<Math.min(width,height)*.12 &&
       w/h>.58 && w/h<1.73 && tail/(w*h)>.60){
      candidates.push({x:sx/tail,y:sy/tail,area:tail});
    }
  }
  if(candidates.length<4) throw Error('หาสี่เหลี่ยมดำไม่ครบ กรุณาจัดให้เห็นทั้งสี่มุมและเพิ่มแสง');
  // Rank complete rectangles instead of choosing the nearest blob to each frame corner.
  const points=candidates.sort((a,b)=>b.area-a.area).slice(0,24);
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  let found,best=Infinity;
  for(const a of points)for(const b of points){
    const short=dist(a,b);
    if(short<Math.min(width,height)*.28 || short<Math.sqrt(a.area)*15 || short>Math.sqrt(a.area)*36) continue;
    for(const d of points){
      const long=dist(a,d);
      if(long/short<1.08||long/short>2.05)continue;
      const cos=((b.x-a.x)*(d.x-a.x)+(b.y-a.y)*(d.y-a.y))/(short*long);
      if(Math.abs(cos)>.46 || (b.x-a.x)*(d.y-a.y)<=(b.y-a.y)*(d.x-a.x))continue;
      for(const c of points){
        const error=Math.hypot(b.x+d.x-a.x-c.x,b.y+d.y-a.y-c.y)/short;
        if(error>.45)continue;
        const shape=[a,b,c,d], areas=shape.map(v=>v.area);
        if(Math.min(...areas)<.24*Math.max(...areas))continue;
        const score=error+Math.abs(cos)+Math.abs(long/short-1375/940)+
          shape.reduce((n,v)=>n+Math.abs(Math.sqrt(v.area)*23.5/short-1),0)*.55;
        if(score<best){found=shape;best=score;}
      }
    }
  }
  if(!found)throw Error('ขยับให้กระดาษเต็มภาพ · ถือกล้องขนานกับแผ่นและให้เห็นสี่เหลี่ยมดำทั้ง 4 จุด');
  return found;
}

function pageProjection([a,b,c,d]){
  // Project the rectangle between the printed markers onto the photographed quadrilateral.
  const dx=b.x-c.x, dy=b.y-c.y, ex=d.x-c.x, ey=d.y-c.y;
  const fx=a.x-b.x+c.x-d.x, fy=a.y-b.y+c.y-d.y;
  const det=dx*ey-ex*dy;
  if(Math.abs(det)<1) throw Error('มุมกระดาษผิดรูป กรุณาถ่ายใหม่');
  const g=(fx*ey-ex*fy)/det, h=(dx*fy-fx*dy)/det;
  return (x,y)=>{
    const u=(x-markers[0][0])/(markers[1][0]-markers[0][0]);
    const v=(y-markers[0][1])/(markers[3][1]-markers[0][1]);
    const scale=1+g*u+h*v;
    return [(a.x+((1+g)*b.x-a.x)*u+((1+h)*d.x-a.x)*v)/scale,
            (a.y+((1+g)*b.y-a.y)*u+((1+h)*d.y-a.y)*v)/scale];
  };
}

function darkness(read,x,y){
  let background=0, count=0;
  for(let i=0;i<12;i++){
    const angle=i*Math.PI/6;
    background+=read(x+22*Math.cos(angle),y+22*Math.sin(angle));
  }
  const cutoff=background/12-32;
  let dark=0;
  for(let dy=-11;dy<=11;dy+=2) for(let dx=-11;dx<=11;dx+=2){
    if(dx*dx+dy*dy>121) continue;
    count++;
    if(read(x+dx,y+dy)<cutoff) dark++;
  }
  return dark/count;
}
function readChoice(cells, symbols, read){
  const scores=cells.map(([x,y],i)=>({symbol:symbols[i],score:darkness(read,x,y)}));
  scores.sort((a,b)=>b.score-a.score);
  if(scores[0].score<.14) return {value:'',uncertain:false};
  if(scores[0].score>=.48 && scores[1].score<.24) return {value:scores[0].symbol,uncertain:false};
  return {value:'',uncertain:true};
}
function readSheet(source,w,h,automatic=false){
  if(!w || !h) throw Error('ภาพยังไม่พร้อม กรุณาลองอีกครั้ง');
  const scale=Math.min(1,1400/Math.max(w,h));
  preview.width=Math.round(w*scale); preview.height=Math.round(h*scale);
  const ctx=preview.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(source,0,0,preview.width,preview.height);
  const {width,height}=preview;
  const {data}=ctx.getImageData(0,0,width,height);
  const corners=findMarkers(data,width,height);
  let project=pageProjection(corners);
  const read=(x,y)=>{
    const [px,py]=project(x,y).map(Math.round);
    if(px<0||py<0||px>=width||py>=height) return 255;
    const i=(py*width+px)*4;
    return (data[i]+data[i+1]+data[i+2])/3;
  };
  if(darkness(read,115,65)<.55){
    corners.push(...corners.splice(0,2));
    project=pageProjection(corners);
  }
  if(darkness(read,115,65)<.55) throw Error('ยืนยันด้านบนของแผ่นไม่ได้ กรุณาหันหัวกระดาษขึ้นและถ่ายใหม่');
  // A valid scan must also line up with the printed circle outlines.
  const form=typeof variants==='undefined'?null:readChoice(variants,['1','2','3','4','5'],read);
  let layout=answerCells;
  function alignment(grid){
  let aligned=0;
  for(const [x,y] of grid.flat()){
    let contrast=0;
    for(let i=0;i<8;i++){
      const angle=i*Math.PI/4;
      const at=r=>read(x+r*Math.cos(angle),y+r*Math.sin(angle));
      contrast+=at(22)-Math.min(at(14),at(16),at(18));
    }
    if(contrast/8>19) aligned++;
  }
  return aligned;
  }
  let aligned=alignment(layout);
  if(aligned<85&&typeof ringCells==='function'){
    const ringCount=alignment(ringCells(0));
    if(ringCount>=85){
      if(!form.value||form.uncertain)throw Error('อ่านรหัสแบบด้านขวาไม่ได้ กรุณาถ่ายใหม่');
      layout=ringCells(Number(form.value)-1);
    }
    aligned=Math.max(aligned,ringCount);
  }
  const circular=layout!==answerCells;
  if(aligned<85) throw Error('พบ 4 มุมแล้ว · วงชัด '+aligned+'/120 ขยับเข้าใกล้และถือให้นิ่ง');
  const id=(circular?ringID:idCells).map(cells=>readChoice(cells,digits,read));
  const readNo=id.every(item=>item.value!==''&&!item.uncertain)?Number(id.map(item=>item.value).join('')):0;
  const answers=layout.map(cells=>readChoice(cells,choices,read));
  if(automatic){
    const signature=JSON.stringify([circular?form.value:0,readNo,answers]);
    if(signature!==lastFrame){
      lastFrame=signature;
      status('พบกระดาษแล้ว · ถือให้นิ่งอีกครู่');
      return;
    }
    autoPaused=true;
    $('nextSheet').hidden=false;
  }
  ctx.strokeStyle='#1baf87'; ctx.lineWidth=3;
  ctx.beginPath(); corners.forEach(({x,y},i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y)); ctx.closePath(); ctx.stroke();
  answers.forEach((answer,i)=>{
    if(!answer.value&&!answer.uncertain) return;
    const cells=answer.uncertain?layout[i]:[layout[i][choices.indexOf(answer.value)]];
    ctx.strokeStyle=answer.uncertain?'#ee9a10':'#1baf87';
    for(const [x,y] of cells){
      const [px,py]=project(x,y);
      ctx.beginPath();ctx.arc(px,py,Math.max(6,width*.013),0,Math.PI*2);ctx.stroke();
    }
  });
  showReview(roster.find(student=>student.no===readNo)?.no||'',answers);
  if(circular)$('recognition').textContent+=' · วงกลมแบบ '+form.value;
  $('review').scrollIntoView({block:'start'});
  status('อ่านภาพแล้ว ตรวจชื่อและคำตอบก่อนบันทึก');
}
function showReview(no,answers,existing){
  scanRequest++;
  $('student').disabled=Boolean(existing);
  preview.classList.remove('large');
  reviewState={answers:answers.map(a=>a.value),pending:new Set()};
  $('student').value=no;
  $('recognition').textContent=existing?'กำลังแก้ไขคะแนนที่บันทึกไว้':no?'อ่านเลขที่จากกระดาษได้ '+no:'อ่านเลขที่ไม่ได้ กรุณาเลือกนักเรียนจากรายชื่อ';
  preview.hidden=Boolean(existing);
  $('answers').replaceChildren();
  answers.forEach((answer,i)=>{
    const label=document.createElement('label');
    label.textContent=i+1;
    const select=document.createElement('select');
    select.setAttribute('aria-label','ข้อ '+(i+1));
    select.innerHTML=(answer.uncertain?'<option value="review">ตรวจ</option>':'')+
      '<option value="">ว่าง</option>'+choices.map(choice=>'<option>'+choice+'</option>').join('');
    select.value=answer.uncertain?'review':answer.value;
    if(answer.uncertain){reviewState.pending.add(i);label.dataset.flag='true';}
    select.onchange=()=>{
      if(select.value==='review') return;
      select.querySelector('option[value="review"]')?.remove();
      reviewState.pending.delete(i);
      reviewState.answers[i]=select.value;
      label.dataset.flag='false';
      updateScore();
    };
    label.append(select);$('answers').append(label);
  });
  loadWrittenScores();
  $('review').hidden=false;
  updateScore();
}
const manualScore=id=>$(id).value===''?null:$(id).valueAsNumber;
const total=record=>record.fill===null||record.write===null?null:record.mc+record.fill+record.write;
const autoScore=answers=>answers.reduce((sum,answer,i)=>sum+Number(answer===key[i]),0);
function updateScore(){
  if(!reviewState) return;
  const mc=autoScore(reviewState.answers),fill=manualScore('fill'),write=manualScore('write');
  const pending=reviewState.pending.size;
  const valid=['fill','write'].every(id=>$(id).validity.valid);
  $('score').textContent=pending?'รอตรวจ '+pending+' ข้อ': 'ปรนัย '+mc+'/30'+
    (valid&&total({mc,fill,write})!==null?' · รวม '+total({mc,fill,write})+'/50':'');
  let blank=0;
  const wrong=[];
  [...$('answers').children].forEach((label,i)=>{
    const value=reviewState.answers[i];
    const incorrect=value && value!==key[i];
    label.classList.toggle('incorrect',Boolean(incorrect));
    if(incorrect) wrong.push(i+1);
    if(!value&&!reviewState.pending.has(i)) blank++;
  });
  $('breakdown').textContent='ถูก '+mc+' · ผิด '+wrong.length+' · ว่าง '+blank+(wrong.length?' · ข้อที่ผิด '+wrong.join(', '):'');
  if(!valid) $('score').textContent='กรอกคะแนน 0–10 ครั้งละ 0.5 คะแนน';
  $('save').disabled=Boolean(reviewState.demo||pending||!valid||!$('student').value);
}
function loadWrittenScores(){
  const saved=records[$('student').value];
  $('fill').value=saved?.fill??'';
  $('write').value=saved?.write??'';
}
$('student').onchange=()=>{loadWrittenScores();updateScore();};
['fill','write'].forEach(id=>$(id).oninput=updateScore);
$('cancel-review').onclick=clearReview;
function clearReview(){
  reviewState=null;
  $('review').hidden=true;
  preview.width=0;
  status('');
}
function canReplace(){
  return !reviewState||reviewState.demo||confirm('ยกเลิกคำตอบที่ยังไม่ได้บันทึกเพื่อเปิดรายการใหม่หรือไม่?');
}
$('save').onclick=()=>{
  if(!reviewState||$('save').disabled) return;
  const no=$('student').value;
  if(records[no]&&!confirm('บันทึกทับคะแนนเดิมของเลขที่ '+no+' หรือไม่?')) return;
  const answers=reviewState.answers.slice();
  const latest=readRecords(storageKey);
  if(!latest) return;
  if(JSON.stringify(latest[no])!==JSON.stringify(records[no])){
    status('คะแนนเปลี่ยนจากอีกหน้าต่าง กรุณาโหลดหน้าใหม่ก่อนบันทึก');
    return;
  }
  const next={...latest,[no]:{answers,mc:autoScore(answers),fill:manualScore('fill'),write:manualScore('write')}};
  try{localStorage.setItem(storageKey,JSON.stringify(next));}
  catch{status('บันทึกไม่ได้ เบราว์เซอร์ไม่อนุญาตให้เก็บข้อมูล');return;}
  records=next;
  sendScores();
  renderRecords();
  clearReview();
  status('บันทึกเลขที่ '+no+' แล้ว · ปรนัย '+next[no].mc+'/30 · '+(total(next[no])===null?'รอคะแนนส่วนอื่น':'รวม '+total(next[no])+'/50'));
  if(stream&&autoPaused)status($('status').textContent+' · เปลี่ยนแผ่นแล้วกดสแกนแผ่นถัดไป');
  $('scanner').scrollIntoView();
};
let liveTimer,lastFrame='',autoPaused=false;
function startDetection(){
  clearInterval(liveTimer);
  lastFrame='';
  autoPaused=false;
  showNext(false);
  liveTimer=setInterval(()=>{
    if(!stream||!roster.length||reviewState||autoPaused||!$('autoRead')?.checked||
       document.hidden||video.readyState<2)return;
    try{readSheet(video,video.videoWidth,video.videoHeight,true);}
    catch(error){lastFrame='';status(error.message);}
  },550);
}
function showNext(show){if($('nextSheet'))$('nextSheet').hidden=!show;}
if($('nextSheet'))$('nextSheet').onclick=()=>{
  if(!canReplace())return;
  clearReview();
  startDetection();
  status('กำลังหาแผ่นใหม่');
};
if($('autoRead'))$('autoRead').onchange=()=>{
  lastFrame='';
  if(stream&&!reviewState&&!autoPaused)status($('autoRead').checked?'กำลังหาแผ่น':'กดจับภาพและตรวจเมื่อพร้อม');
};
function stopCamera(){
  clearInterval(liveTimer);
  showNext(false);
  cameraRequest++;
  stream?.getTracks().forEach(track=>track.stop());
  stream=null; video.srcObject=null; video.hidden=true;
  $('capture').disabled=true; $('stop').disabled=true; $('camera').disabled=false;
}
$('camera').onclick=async()=>{
  if(!canReplace())return;
  clearReview();
  const request=++cameraRequest;
  $('camera').disabled=true;
  status('กำลังเปิดกล้อง');
  try{
    if(!navigator.mediaDevices?.getUserMedia) throw Error('camera unavailable');
    const next=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1080}}});
    if(request!==cameraRequest){next.getTracks().forEach(track=>track.stop());return;}
    stream=next;video.srcObject=stream;video.hidden=false;
    await video.play();
    if(request!==cameraRequest) return;
    $('capture').disabled=!roster.length;$('stop').disabled=false;
    startDetection();
    video.scrollIntoView({block:'center'});
    status(roster.length?'จัดให้เห็นสี่เหลี่ยมครบทั้งสี่มุม แล้วกดจับภาพและตรวจ':'กล้องพร้อมแล้ว กรุณาเลือก teacher.json ด้านบนก่อนจับภาพ');
  }catch(error){
    if(request!==cameraRequest)return;
    stopCamera();
    const hint={NotAllowedError:'อนุญาตกล้องในการตั้งค่าเว็บไซต์ แล้วเปิดใหม่ใน Safari หรือ Chrome',NotReadableError:'ปิดแอปอื่นที่ใช้กล้องแล้วลองใหม่',NotFoundError:'ไม่พบกล้องบนอุปกรณ์'};
    status((hint[error.name]||'เปิดกล้องสดไม่ได้')+' หรือกด “ถ่ายด้วยกล้องมือถือ”');
  }
};
$('stop').onclick=()=>{stopCamera();status('ปิดกล้องแล้ว');};
window.addEventListener('pagehide',stopCamera);
function scan(source,w,h){
  if(!canReplace()) return;
  clearReview();
  try{readSheet(source,w,h);if(stream){autoPaused=true;showNext(true);}}catch(error){status(error.message);}
}
$('capture').onclick=()=>{scanRequest++;scan(video,video.videoWidth,video.videoHeight);};
if($('take'))$('take').onclick=()=>{
  if(!roster.length){$('import-box').open=true;$('roster-file').click();status('เลือกไฟล์ครูแล้วกดถ่ายอีกครั้ง');return;}
  stopCamera();
  $('nativePhoto').click();
};
$('photo').onchange=async event=>{
  const file=event.target.files[0]; event.target.value='';
  if(!file) return;
  if(stream)stopCamera();
  const request=++scanRequest;
  try{
    const bitmap=await createImageBitmap(file);
    if(request===scanRequest) scan(bitmap,bitmap.width,bitmap.height);
    bitmap.close();
  }catch{if(request===scanRequest) status('เปิดภาพไม่ได้ กรุณาใช้ภาพ JPG หรือ PNG');}
};
if($('nativePhoto'))$('nativePhoto').onchange=$('photo').onchange;
function renderRecords(){
  $('count').textContent='บันทึกแล้ว '+Object.keys(records).length+' / '+roster.length+' คน';
  $('results').replaceChildren();
  for(const student of roster){
    const record=records[student.no];
    const row=$('results').insertRow();
    const values=[student.no,student.id,student.name,record?.mc,record?.fill,record?.write,record&&total(record)];
    for(const value of values) row.insertCell().textContent=value??'—';
    const actions=row.insertCell();
    {
      const button=document.createElement('button');button.textContent=record?'แก้คะแนน':'กรอก';
      button.onclick=()=>{
        if(!canReplace()) return;
        if(record) showReview(student.no,record.answers.map(value=>({value})),record);
        else startManual(student.no);
        $('review').scrollIntoView({block:'start'});
      };
      actions.append(button);
    }
  }
}
$('csv').onclick=()=>{
  const rows=[['เลขที่','เลขประจำตัว','ชื่อ','ปรนัย /30','เติมคำ /10','เขียน /10','รวม /50']];
  for(const student of roster){
    const record=records[student.no];
    rows.push([student.no,student.id,student.name,record?.mc,record?.fill,record?.write,record&&total(record)]);
  }
  const csv=rows.map(row=>row.map(field=>'"'+String(field??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download='scores-31206.csv';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
};
function updateRosterControls(){
  for(const [id,placeholder] of [['print-student','แผ่นเปล่า'],['student','เลือกรายชื่อ']]){
    $(id).replaceChildren(new Option(placeholder,''));
    for(const {no,id:studentId,name} of roster){
      $(id).append(new Option(no+' · '+studentId+' · '+name,no));
    }
  }
  for(const id of ['print-class','photo','csv','backup','restore','manual','demo']) $(id).disabled=!roster.length;
  renderRecords();
}
function openClass(data){
  if(!/^[ABCD]{30}$/.test(data.key)||!Array.isArray(data.roster)||!data.roster.length) throw Error('ตรวจสอบไฟล์ครู');
  const numbers=new Set(),ids=new Set();
  for(const student of data.roster){
    if(!Number.isInteger(student.no)||student.no<1||student.no>99||!/^\d+$/.test(student.id)||
       !/^[\p{L}\p{M} .'-]+$/u.test(student.name)||numbers.has(student.no)||ids.has(student.id)) throw Error('ข้อมูลรายชื่อไม่ถูกต้อง');
    numbers.add(student.no);
    ids.add(student.id);
  }
  key.splice(0,key.length,...data.key);
  roster=data.roster;
  storageKey=classKey(roster);
  records=readRecords(storageKey)||{};
  $('import-box').open=false;
  $('roster-status').textContent='พร้อมตรวจ · นักเรียน '+roster.length+' คน';
  updateRosterControls();
}
$('roster-file').onchange=async event=>{
  const file=event.target.files[0];
  if(!file)return;
  event.target.value='';
  try{
    const data=JSON.parse(await file.text());
    if(!canReplace())return;
    openClass(data);
    clearReview();
    if(stream){$('capture').disabled=false;startDetection();status('กล้องพร้อมตรวจแล้ว');video.scrollIntoView({block:'center'});}
  }catch(error){$('roster-status').textContent='เปิดไฟล์ครูไม่ได้ · '+error.message;}
};
function classKey(students){
  const ids=students.map(s=>s.no+'='+s.id).join(',');
  if(classroom.length && ids===classroom.map(s=>s.no+'='+s.id).join(',')) return 'english-31206-food-exam-v1';
  return 'exam-31206-scores-v1:'+ids;
}
function validateRecords(data,students){
  if(!data||typeof data!=='object'||Array.isArray(data)) throw Error('รูปแบบข้อมูลไม่ถูกต้อง');
  const validScore=n=>n===null||(Number.isFinite(n)&&n>=0&&n<=10&&Number.isInteger(n*2));
  for(const [no,record] of Object.entries(data)){
    if(!students.some(s=>String(s.no)===no)||!Array.isArray(record?.answers)||
       record.answers.length!==30||record.answers.some(a=>a!==''&&!choices.includes(a))||
       !validScore(record.fill)||!validScore(record.write)||autoScore(record.answers)!==record.mc){
      throw Error('ข้อมูลคะแนนไม่ตรงกับข้อสอบหรือรายชื่อ');
    }
  }
  return data;
}
function readRecords(id,students=roster){
  try{return validateRecords(JSON.parse(localStorage.getItem(id)??'{}'),students);}
  catch{status('อ่านข้อมูลเดิมไม่ได้ กรุณาตรวจสิทธิ์การเก็บข้อมูลหรือกู้คืนไฟล์สำรอง');return null;}
}
$('backup').onclick=()=>downloadBackup(storageKey);
$('previous').onclick=()=>downloadBackup(storageKey+'-before-sync');
function downloadBackup(source){
  const saved=readRecords(source);
  if(!saved) return;
  const file=new Blob([JSON.stringify({exam:'exam-31206-scores-v1:'+roster.map(s=>s.no+'='+s.id).join(','),records:saved})],{type:'application/json'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download='exam-31206-'+new Date().toISOString().slice(0,10)+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
};
$('restore').onchange=async event=>{
  const file=event.target.files[0];
  if(!file) return;
  event.target.value='';
  try{
    const backup=JSON.parse(await file.text());
    const expected='exam-31206-scores-v1:'+roster.map(s=>s.no+'='+s.id).join(',');
    if(backup.exam!==expected) throw Error('กรุณาเลือกไฟล์สำรองที่ตรงกับรายชื่อนี้');
    const imported=validateRecords(backup.records,roster);
    const count=Object.keys(imported).length;
    if(!count) throw Error('ไฟล์นี้ไม่มีคะแนน');
    if(!canReplace()||!confirm('นำเข้าคะแนน '+count+' คน และแทนที่คะแนนเลขที่ซ้ำกันหรือไม่?')) return;
    const latest=readRecords(storageKey);
    if(!latest) return;
    const next={...latest,...imported};
    localStorage.setItem(storageKey,JSON.stringify(next));
    records=next;
  sendScores();
    clearReview();
    renderRecords();
    $('backup-status').textContent='กู้คืนแล้ว '+count+' คน';
  }catch(error){$('backup-status').textContent='กู้คืนไม่ได้ · '+error.message;}
};
function startManual(no){
  showReview(no,Array.from({length:30},()=>({value:''})));
  preview.hidden=true;
  $('recognition').textContent='กรอกคำตอบจากกระดาษ แล้วตรวจชื่อก่อนบันทึก';
  $('review').scrollIntoView();
}
$('manual').onclick=()=>{if(canReplace())startManual('');};
preview.onclick=()=>preview.classList.toggle('large');
$('demo').onclick=async()=>{
  if(!canReplace())return;
  if(stream)stopCamera();
  const request=++scanRequest;
  const image=new Image();
  const sample=key.map((answer,i)=>bubble(answerCells[i][i===0?0:choices.indexOf(answer)],true)).join('');
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(sheet().replace('</svg>',sample+'</svg>'));
  try{
    await image.decode();
    if(request!==scanRequest) return;
    clearReview();
    readSheet(image,1050,1485);
    reviewState.demo=true;
    $('student').disabled=true;
    $('recognition').textContent='ตัวอย่างทดลอง · ผิดข้อ 1 หนึ่งข้อ ควรได้ 29/30 · ปิดการบันทึกไว้';
    status('ทดลองอ่านแผ่นตัวอย่าง');
    updateScore();
  }catch(error){status(error.message);}
};
const hosted=Boolean(window.google?.script?.run);
const cloudMessage=message=>{ $('cloud').textContent=message; };
let version=0;
let sending=false;
function sendScores(){
  if(!hosted||sending)return;
  sending=true;
  const snapshot=JSON.stringify(records);
  $('retry').hidden=true;
  cloudMessage('กำลังส่งคะแนนไปยัง Google Drive…');
  google.script.run.withSuccessHandler(result=>{
    sending=false;
    if(result.conflict){
      cloudMessage('มีการแก้ไขจากอีกเครื่อง สำรองคะแนนเครื่องนี้ก่อนโหลดหน้าใหม่');
      return;
    }
    version=result.version;
    if(snapshot!==JSON.stringify(records))sendScores();
    else cloudMessage('บันทึกบน Google Drive แล้ว · '+Object.keys(records).length+' คน');
  }).withFailureHandler(()=>{
    sending=false;
    $('retry').hidden=false;
    cloudMessage('ส่งไม่สำเร็จ คะแนนยังอยู่ในเครื่อง กดส่งอีกครั้ง');
  }).saveScores(snapshot,version);
}
$('retry').onclick=sendScores;
updateRosterControls();
if(hosted){
  $('import-box').hidden=true;
  cloudMessage('กำลังเปิดรายชื่อจาก Google Drive…');
  google.script.run.withSuccessHandler(data=>{
    openClass(data);
    version=data.version;
    const cloud=validateRecords(data.records,roster);
    const local=records;
    if(Object.keys(local).length && JSON.stringify(local)!==JSON.stringify(cloud)){
      localStorage.setItem(storageKey+'-before-sync',JSON.stringify(local));
      $('previous').hidden=false;
    }
    records=cloud;
    localStorage.setItem(storageKey,JSON.stringify(records));
    renderRecords();
    cloudMessage('เชื่อมต่อ Google Drive แล้ว');
  }).withFailureHandler(()=>cloudMessage('เปิด Drive ไม่สำเร็จ กรุณาเข้าสู่ระบบบัญชีโรงเรียนแล้วโหลดใหม่')).loadScores();
}else{
  cloudMessage('กล้องทำงานบนหน้านี้ · คะแนนบันทึกในเครื่อง · ดูวิธีส่งเข้า Drive ที่เมนูดูคะแนน');
}
