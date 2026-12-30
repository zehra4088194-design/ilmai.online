import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { adminClient } from '@/lib/supabase/admin';
import { reconcilePendingImages } from '@/lib/openrouter-image-reconcile';
import { reconcileOpenRouterVideo } from '@/lib/openrouter-video-reconcile';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=300;
/** Configure Coolify to invoke regularly; paid video remains gated until the
 * scheduler and shared reservation migration have been verified. */
export async function GET(req:NextRequest) {
  if(!env.cronSecret||req.headers.get('authorization')!=='Bearer '+env.cronSecret)return Response.json({error:'Unauthorized'},{status:401});
  const db=adminClient();
  const rows=await db.from('video_jobs').select('*').in('status',['queued','submitted','processing','downloading','storing']).contains('config',{provider:'openrouter'}).order('last_polled_at',{ascending:true,nullsFirst:true}).limit(3);
  if(rows.error)return Response.json({error:'Video reconciliation query failed'},{status:503});
  const result={examined:0,failed:0,images:await reconcilePendingImages().catch(()=>({completed:0,unresolved:0,error:'Image reconciliation failed'}))};
  const deadline=Date.now()+250000;
  for(const job of rows.data??[]){
    if(Date.now()>deadline)break;
    result.examined++;
    try{await reconcileOpenRouterVideo(job)}catch{result.failed++;}
  }
  return Response.json(result,{headers:{'Cache-Control':'no-store'}});
}
