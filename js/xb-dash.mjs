import {Input,BlobSource,MP4,EncodedPacketSink,EncodedVideoPacketSource,EncodedAudioPacketSource,Output,Mp4OutputFormat,BufferTarget} from '../lib/mediabunny.min.mjs';

export async function combine(video,audio,signal,progress,parallel=1){
  const output=new Output({format:new Mp4OutputFormat(),target:new BufferTarget()});
  let done=0, bytes=0;
  const total=video.segments.length+audio.segments.length+2;
  async function track(list,isVideo){
    const parts=list.segments, init=parts[0]?.map;
    if(!init?.resolvedUri || parts.some(p=>p.map?.resolvedUri!==init.resolvedUri || p.key || p.byterange) || init.byterange)
      throw Error('Cấu trúc DASH này chưa được hỗ trợ.');
    const chunks=[],queue=[init,...parts];
    let cursor=0;
    const stop=new AbortController();
    const cancel=()=>stop.abort();
    signal.throwIfAborted();
    signal.addEventListener("abort",cancel,{once:true});
    async function next(){
      while(cursor<queue.length){
        const index=cursor++,part=queue[index];
        const url=new URL(part.resolvedUri);
        if(!/^https?:$/.test(url.protocol))throw Error('Địa chỉ không hợp lệ.');
        for(let attempt=0;;attempt++){
          stop.signal.throwIfAborted();
          const request=new AbortController();
          const abort=()=>request.abort();
          stop.signal.addEventListener("abort",abort,{once:true});
          const timer=setTimeout(abort,60000);
          try{
            const res=await fetch(url,{signal:request.signal,referrerPolicy:'no-referrer'});
            if(!res.ok)throw Error('HTTP '+res.status);
            const chunk=await res.blob();
            if(!chunk.size)throw Error('Đoạn trống');
            bytes+=chunk.size;
            if(bytes>512*1024*1024)throw Error('Vượt giới hạn 512 MB. Chọn độ phân giải thấp hơn.');
            chunks[index]=chunk;
            progress(++done,total);
            break;
          }catch(e){
            if(stop.signal.aborted || attempt===2 || /HTTP 4|512 MB/.test(e.message))throw e;
            await new Promise(r=>setTimeout(r,500*(attempt+1)));
          }finally{
            clearTimeout(timer);
            stop.signal.removeEventListener("abort",abort);
          }
        }
      }
    }
    try{await Promise.all(Array.from({length:Math.min(3,parallel)},next));}
    finally{signal.removeEventListener("abort",cancel);stop.abort();}
    const input=new Input({source:new BlobSource(new Blob(chunks)),formats:[MP4]});
    const t=await (isVideo?input.getPrimaryVideoTrack():input.getPrimaryAudioTrack());
    if(!t?.codec)throw Error('Không đọc được luồng '+(isVideo?'hình':'tiếng'));
    const src=isVideo?new EncodedVideoPacketSource(t.codec):new EncodedAudioPacketSource(t.codec);
    if(isVideo)output.addVideoTrack(src);else output.addAudioTrack(src);
    const decoderConfig=await t.getDecoderConfig();
    return async ()=>{
      let count=0;
      for await(const packet of new EncodedPacketSink(t).packets()){
        signal.throwIfAborted();
        await src.add(packet,count++===0?{decoderConfig}:undefined);
      }
      if(!count)throw Error('Luồng trống');
      src.close();
    };
  }
  const v=await track(video,true),a=await track(audio,false);
  await output.start();
  await Promise.all([v(),a()]);
  await output.finalize();
  return output.target.buffer;
}
