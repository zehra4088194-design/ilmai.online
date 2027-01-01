/** Bound diagnostic/catalogue JSON before parsing. Never log upstream payloads. */
export async function readBoundedJson(response:Response,maxBytes:number):Promise<unknown>{
  const reader=response.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const value=await reader.read();if(value.done)break;
      size+=value.value.byteLength;if(size>maxBytes)return null;chunks.push(value.value);
    }
    const bytes=new Uint8Array(size);let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
    return JSON.parse(new TextDecoder().decode(bytes));
  }catch{return null}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
}
export const asObject=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
