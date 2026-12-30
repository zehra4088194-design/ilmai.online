import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { adminClient } from '@/lib/supabase/admin';
import { reconcilePendingImages } from '@/lib/openrouter-image-reconcile';
import { reconcileOpenRouterVideo } from '@/lib/openrouter-video-reconcile';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=300;
const ACTIVE=['queued','submitted','processing','downloading','storing'];
/** Configure Coolify to invoke regularly; paid video remains gated until the
 * scheduler and shared reservation migration have been verified. */
export async function GET(req:NextRequest) {
  if(!env.cronSecret||req.headers.get('authorization')!=='Bearer '+env.cronSecret)return Response.json({error:'Unauthorized'},{status:401});
  const db=adminClient();
  const rows=await db.from('video_jobs').select('*').in('status',ACTIVE).contains('config',{provider:'openrouter'}).order('last_polled_at',{ascending:true,nullsFirst:true}).order('id',{ascending:true}).limit(3);
  if(rows.error)return Response.json({error:'Video reconciliation query failed'},{status:503});
  const result={examined:0,failed:0,rotationFailures:0,images:await reconcilePendingImages().catch(()=>({completed:0,unresolved:0,error:'Image reconciliation failed'}))};
  const deadline=Date.now()+250000;
  for(const job of rows.data??[]){
    if(Date.now()>deadline)break;
    result.examined++;
    try{await reconcileOpenRouterVideo(job)}catch{
      result.failed++;
      // Move an attempted but failed job behind untouched jobs. Do not change
      // updated_at (it is the existing download claim lease), status, or
      // reservation. CAS avoids overwriting a newer concurrent poll.
      try{
        const q=db.from('video_jobs').update({last_polled_at:new Date().toISOString()})
          .eq('id',job.id).eq('user_id',job.user_id).in('status',ACTIVE)
          .contains('config',{provider:'openrouter'});
        const rotated=await (job.last_polled_at==null?q.is('last_polled_at',null):q.eq('last_polled_at',job.last_polled_at));
        if(rotated.error)result.rotationFailures++;
      }catch{result.rotationFailures++}
    }
  }
  return Response.json(result,{status:result.failed||'error' in result.images?503:200,headers:{'Cache-Control':'no-store'}});
}
