import {get,set} from "../lib/idb-keyval.mjs";
import {site,page,outline,wait,listen,openLesson,click,until} from "./sapp-page.mjs";
import {clean,pathFor,existing,write,verify,exportFiles,prepareFolders} from "./sapp-files.mjs";
import {combine} from "./xb-dash.mjs";
import {inspect} from "./xb-manifest.mjs";

const $=id=>document.getElementById(id);
const key=id=>"sapp-v1:"+id;
const sources=new Map();
let state,root,controller,worker,scanMode=false,live;
const status=(s,error=false)=>{$("notice").textContent=s;$("notice").classList.toggle("error",error);};
const persist=()=>set(key(state.id),state);
const num=s=>Number(s.match(/\d+/)?.[0]||0);
const isDone=i=>i.complete && i.clips.length && i.clips.every(c=>c.size);
const report=i=>i.error|| (isDone(i)?i.clips.length+" video đã lưu":i.clips.length?i.clips.filter(c=>c.size).length+"/"+i.clips.length+" video":"Chờ tải");
function el(p,tag,text,cls){
  const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;p.append(e);return e;
}
function summary(){
  const a=state.items,done=a.filter(isDone).length,marked=a.filter(i=>i.selected).length;
  const clips=a.flatMap(i=>i.clips).filter(c=>c.size);
  $("stats").textContent=done+"/"+a.length+" bài hoàn tất  ·  "+clips.length+" video  ·  "+a.filter(i=>i.error).length+" lỗi";
  $("amount").textContent=(clips.reduce((n,c)=>n+c.size,0)/1048576).toFixed(1)+" MB";
  $("all").checked=!!marked&&marked===a.length;$("all").indeterminate=!!marked&&marked<a.length;
  $("start").textContent=(state.paused?"Tiếp tục":"Tải đã chọn")+" ("+marked+")";
  for(const id of ["scan","section","course","folder","quality","start","retry","export","all"])$(id).disabled=!!controller;
  $("pause").disabled=!controller;
  $("start").disabled ||= !marked;
  $("retry").disabled ||= !a.some(i=>i.error);
  $("section").disabled ||= !sources.get(state.id)?.chapter;
  $("export").disabled ||= !a.length;
  $("dest").textContent=root?"Thư mục đã chọn   /   "+root.name+"   /   "+clean(state.name,46):"Chọn thư mục đích, ví dụ E:\\ACCA\\F8\\SAPP";
  if(!controller)$("tree").querySelectorAll("input").forEach(x=>x.disabled=false);
}
let groups=[],rows=new Map();
function sync(){
  for(const {box,items} of groups){
    const n=items.filter(i=>i.selected).length;
    box.checked=n===items.length;box.indeterminate=n>0&&n<items.length;box.disabled=!!controller;
  }
  for(const [i,{box,s}] of rows){
    box.checked=i.selected;box.disabled=!!controller;
    s.textContent=live?.i===i?live.text:report(i);
    s.className=live?.i===i?"active":i.error?"error":isDone(i)?"done":"";
  }
  summary();
}
function render(){
  const tree=$("tree"),opened=new Set([...tree.querySelectorAll("details[open]")].map(d=>d.dataset.key));
  tree.replaceChildren();groups=[];rows.clear();
  $("name").textContent=state.name;
  $("quality").value=state.quality||"1080";
  function build(parent,items,level=0,prefix=""){
    const map=new Map();
    for(const i of items){
      const title=[i.part,i.chapter,i.unit][level];
      if(!map.has(title))map.set(title,[]);
      map.get(title).push(i);
    }
    for(const [title,sub] of map){
      const d=el(parent,"details");d.dataset.key=prefix+"/"+title;
      d.open=opened.has(d.dataset.key)||(!opened.size&&(level===0?map.keys().next().value===title:items.length<20));
      const label=el(el(d,"summary"),"label");
      const box=el(label,"input");box.type="checkbox";el(label,"span",title+"  ·  "+sub.length);
      groups.push({box,items:sub});
      box.onchange=()=>{sub.forEach(i=>i.selected=box.checked);sync();persist();};
      if(level<2)build(d,sub,level+1,d.dataset.key);
      else for(const i of sub){
        const r=el(d,"div","","row"),l=el(r,"label"),b=el(l,"input");b.type="checkbox";
        el(l,"b",i.text);const s=el(r,"span");rows.set(i,{box:b,s});
        b.onchange=()=>{i.selected=b.checked;sync();persist();};
      }
    }
  }
  build(tree,state.items);
  for(const error of state.errors)el(tree,"p",error,"error");
  sync();
}
async function load(id){
  const source=sources.get(id);
  state=await get(key(id))||{id,name:source.name,items:[],errors:[],quality:"1080"};
  root=await get("sapp-directory:"+id);
  render();status(state.paused?"Hàng đợi đã lưu. Bấm Tiếp tục để kiểm tra tệp và chạy tiếp.":"Chọn quét toàn môn hoặc chương đang mở.");
}
async function init(){
  for(const t of await chrome.tabs.query({url:site+"/courses/*"})){
    const id=new URL(t.url).pathname.match(/^\/courses\/(?:my-course\/)?([\w-]+)/)?.[1];
    if(!id||["my-course","dashboard"].includes(id))continue;
    const p=await page(t.id).catch(()=>null);
    if(!p?.course)continue;
    if(!sources.has(id)||p.chapter)sources.set(id,{...p,name:p.course,tabId:t.id});
  }
  if(!sources.size){status("Mở môn học trên SAPP rồi tải lại trang này.",true);document.querySelectorAll("button,input,select").forEach(e=>e.disabled=true);return;}
  for(const [id,s] of sources)$("course").add(new Option(s.name,id));
  await load($("course").value);
}
$("course").onchange=()=>load($("course").value);
$("quality").onchange=()=>{state.quality=$("quality").value;persist();};
$("all").onchange=()=>{state.items.forEach(i=>i.selected=$("all").checked);sync();persist();};
$("folder").onclick=async()=>{
  try{
    const next=await showDirectoryPicker({id:"xb-sapp",mode:"readwrite"});
    if(root && !await next.isSameEntry(root) && state.items.some(i=>i.clips.length)){
      if(!confirm("Đổi thư mục sẽ kiểm tra lại tệp ở vị trí mới. Tệp cũ vẫn được giữ. Tiếp tục?"))return;
      for(const i of state.items){i.clips=[];i.complete=false;}
    }
    root=next;await set("sapp-directory:"+state.id,root);await persist();sync();
    status("Đã chọn "+root.name+". Tiện ích sẽ tạo thư mục môn học bên trong.");
  }catch(e){status("Chưa chọn thư mục. "+e.message,true);}
};
async function folder(){
  if(!root)throw Error("Chọn thư mục đích trước khi tải.");
  if(await root.requestPermission({mode:"readwrite"})!=="granted")throw Error("Cần quyền ghi vào thư mục đã chọn.");
  const dir=await root.getDirectoryHandle(clean(state.name,46),{create:true});
  const old=await existing(dir,["Tien-do-tai.json"]);
  if(old){
    const prev=JSON.parse(await old.text());
    if(prev.format!=="XB-SAPP-1"||prev.course!==state.id)throw Error("Thư mục có dữ liệu khác. Hãy chọn vị trí khác.");
    // Recover verified entries after reinstall, without trusting paths from disk.
    for(const i of state.items){
      if(i.clips.length)continue;
      const oldItem=prev.items?.find(x=>x.id===i.id);
      if(!oldItem?.clips?.length)continue;
      const safe=oldItem.clips.every((c,index)=>typeof c.title==="string" && Array.isArray(c.path) &&
        JSON.stringify(c.path)===JSON.stringify(pathFor(i,index,c.title)) && /^\d+\.\d+$/.test(c.key));
      if(!safe)continue;
      i.clips=oldItem.clips.map(({key,path,title,size,seconds,height})=>({key,path,title,size,seconds,height}));
      i.complete=!!oldItem.complete;
    }
  }else if(await existing(dir,["Muc-luc.html"]))throw Error("Đã có mục lục khác trong thư mục này.");
  await prepareFolders(dir,state);
  return dir;
}
async function run(mode){
  if(controller)return;
  await navigator.locks.request("xb-sapp",{ifAvailable:true},async lock=>{
    if(!lock){status("Một cửa sổ khác đang chạy.",true);return;}
    controller=new AbortController();const {signal}=controller;
    scanMode=["scan","section"].includes(mode);
    sync();$("pause").textContent=scanMode?"Dừng quét":"Tạm dừng";
    try{
      if(mode==="export"){await exportFiles(await folder(),state);status("Đã xuất Muc-luc.html và Tien-do-tai.json.");return;}
      const dir=scanMode?null:await folder();
      worker=await chrome.tabs.create({url:"about:blank",active:false});
      if(scanMode){
        let only=null;
        if(mode==="section"){
          only=await page(sources.get(state.id).tabId);
          if(!only?.part||!only.chapter)throw Error("Mở lại chương trên SAPP và làm mới bảng tải.");
        }
        state.errors=[];
        const errors=await outline(worker.id,state.id,signal,status,async({part,chapter,link,activities})=>{
          const ids=new Set();
          for(const {unit,text} of activities){
            const id=JSON.stringify([part,chapter,unit,text]);
            if(ids.has(id))continue;
            ids.add(id);
            const item=state.items.find(i=>i.id===id);
            if(item)item.link=link;
            else state.items.push({id,part,chapter,unit,text,link,selected:false,clips:[],complete:false});
          }
          state.items=state.items.filter(i=>i.part!==part || i.chapter!==chapter || ids.has(i.id) || i.clips.some(c=>c.size) || !ids.size);
          if(!ids.size)state.errors.push(chapter+" — Không nhận diện được bài video. Kiểm tra lại trên SAPP.");
          state.items.sort((a,b)=>a.part.localeCompare(b.part)||num(a.chapter)-num(b.chapter)||num(a.unit)-num(b.unit)||num(a.text)-num(b.text));
          await persist();render();
        },only);
        state.errors.push(...errors);render();
        if(root && await root.queryPermission({mode:"readwrite"})==="granted")await checkpoint(await folder());
        status("Đã nhận diện "+state.items.length+" Activity video. Số video con sẽ được cập nhật khi mở từng bài. "+(state.errors.length?"Xem các mục cần kiểm tra bên dưới.":""),!!state.errors.length);
      }else await queue(dir,signal,mode==="retry");
    }catch(e){
      if(signal.aborted){state.paused=!scanMode;status(scanMode?"Đã dừng quét.":"Đã tạm dừng. Tiến độ được lưu trên máy.");}
      else status(e.message,true);
    }finally{
      if(worker){
        const t=await chrome.tabs.get(worker.id).catch(()=>null);
        if(t&&(t.url==="about:blank"||t.url?.startsWith(site+"/courses/")))await chrome.tabs.remove(worker.id).catch(()=>{});
      }
      worker=null;live=null;controller=null;sync();await persist();
    }
  });
}
for(const id of ["scan","section","start","retry","export"])$(id).onclick=()=>run(id).catch(e=>status(e.message,true));
$("pause").onclick=()=>controller?.abort();
init().catch(e=>status(e.message,true));

async function checkpoint(dir){
  await persist();
  await exportFiles(dir,state);
}
async function queue(dir,signal,retry){
  const pending=state.items.filter(i=>retry?i.error:i.selected);
  state.paused=true;
  if(retry)for(const i of state.items)i.selected=!!i.error;
  await persist();
  let skipped=0,failed=0,added=0;
  for(const [idx,i] of pending.entries()){
    signal.throwIfAborted();
    i.error="";
    const note=(text,percent=0)=>{
      live={i,text};sync();
      status((idx+1)+"/"+pending.length+" • "+i.chapter+" / "+i.text+" • "+text);
      $("amount").textContent=text;

      document.querySelector("progress").value=100*(idx+percent/100)/pending.length;
    };
    try{
      note("Kiểm tra tệp");
      for(const c of i.clips){
        if(!c.size)continue;
        const f=await existing(dir,c.path);
        if(!f){c.size=0;i.complete=false;continue;}
        if(f.size!==c.size)throw Error("Tệp đã thay đổi. Kiểm tra trước khi tải lại.");
        await verify(f,c.seconds);
      }
      if(isDone(i)){skipped++;continue;}
      note("Đang mở bài");
      const tracker=listen(worker.id);
      try{
        const first=await openLesson(worker.id,i,signal);
        let seq=0;
        for(let tab=0;tab<Math.max(1,first.tabs.length);tab++){
          signal.throwIfAborted();
          let view=await page(worker.id);
          if(first.tabs.length && view.tab!==tab){
            tracker.hits.length=0;
            await click(worker.id,"tab",tab);
            await until(worker.id,p=>p.tab===tab,signal,"Không chọn được mục con.");
          }
          await wait(550);
          view=await until(worker.id,p=>p.video||p.radios.length,signal,"Mục này không có video khả dụng.",9500);
          for(let r=0;r<Math.max(1,view.radios.length);r++){
            signal.throwIfAborted();
            const pos=seq++;
            const key=tab+"."+r;
            const prev=i.clips.find(c=>c.key===key);
            if(prev?.size)continue;
            if(view.radios.length && (await page(worker.id)).radio!==r){
              tracker.hits.length=0;
              await click(worker.id,"radio",r);
              await until(worker.id,p=>p.radio===r,signal,"Không chuyển được video");
            }
            const prefix="Video "+(pos+1);
            note(prefix+" • tìm nguồn");
            let media;
            for(let pass=0;pass<32;pass++){
              signal.throwIfAborted();
              if(tracker.hits.length){await wait(500);media=tracker.hits.at(-1);break;}
              await wait(450);
            }
            if(!media)throw Error(prefix+" • không thấy luồng DASH. Kiểm tra video có mở được trên SAPP.");
            const current=await page(worker.id);
            if(current.path!==first.path || (first.tabs.length&&current.tab!==tab) || (view.radios.length&&current.radio!==r))
              throw Error("Bài học đã thay đổi trong lúc tải.");
            const info=await inspect(media.url);
            if(current.seconds && Math.abs(current.seconds-info.duration)>Math.max(4,info.duration*.02))
              throw Error(prefix+" • thời lượng nguồn khác trình phát.");
            const q=info.qualities.find(v=>v.height<=Number(state.quality))||info.qualities.at(-1);
            const video=info.videos[q.index];
            const title=current.caption||first.tabs[tab]||i.text;
            const path=prev?.path||pathFor(i,pos,title);
            const found=await existing(dir,path);
            if(found?.size)throw Error("Đã có tệp cùng tên, không ghi đè. "+path.at(-1));
            const c=prev||{key,path,title,size:0};
            if(!prev)i.clips.push(c);
            const buffer=await combine(video,info.audio,signal,(n,total)=>{
              const percent=Math.floor(n*100/total);
              note(prefix+" · "+q.height+"p · "+percent+"%",100*(tab+(r+n/total)/Math.max(1,view.radios.length))/Math.max(1,first.tabs.length));
            },3);
            signal.throwIfAborted();
            note(prefix+" • kiểm tra hình và tiếng");
            const blob=new Blob([buffer],{type:"video/mp4"});
            const expected=await verify(blob,info.duration);
            signal.throwIfAborted();
            if((await existing(dir,path))?.size)throw Error("Tệp đã tồn tại.");
            const file=await write(dir,path,blob);
            if(file.size!==expected.size)throw Error("Ghi tệp chưa đủ.");
            Object.assign(c,await verify(file,info.duration));
            added++;
            await checkpoint(dir);
          }
        }
        if(!seq||seq!==i.clips.length)throw Error("Số video đã thay đổi. Cần kiểm tra lại.");
        i.complete=true;
      }finally{tracker.close();}
    }catch(e){
      signal.throwIfAborted();failed++;i.complete=false;
      i.error=String(e.message||e).replace(/https?:\/\/\S+/g,"[nguồn]").slice(0,170);
    }finally{
      live=null;sync();await checkpoint(dir);
    }
  }
  state.paused=false;
  document.querySelector("progress").value=100;
  status("Đã lưu "+added+" video, bỏ qua "+skipped+" bài đủ tệp, "+failed+" bài lỗi.",!!failed);
}
