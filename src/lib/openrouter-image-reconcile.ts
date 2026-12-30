import 'server-only';
import { adminClient } from '@/lib/supabase/admin';
import { actualMediaCharge, type MediaQuote } from './openrouter-media-pricing';
const record=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};

/** Recover exact paid output whose original request already saved a valid,
 * private pending image. Never retry a paid provider generation. */
export async function reconcilePendingImages() {
  const db=adminClient();
  const requests=await db.schema('wallet').from('generation_requests').select('id,user_id,reserved,result,created_at').eq('app','online').eq('kind','image').eq('status','reserved').gt('expires_at',new Date().toISOString()).contains('result',{provider:'openrouter'}).limit(20);
  if(requests.error)throw requests.error;
  let completed=0,unresolved=0;
  for(const row of requests.data??[]){
    const result=record(row.result);
    if(!['provider_completed','storing'].includes(String(result.mediaStatus))){unresolved++;continue}
    const quote=result.quote as MediaQuote,usage=record(result.providerUsage);
    try{
      if(usage.is_byok===true){unresolved++;continue}
      const actual=actualMediaCharge(usage.cost,quote);
      const assets=await db.from('media_assets').select('id,model').eq('user_id',row.user_id).eq('kind','image').eq('status','pending').contains('meta',{request_id:row.id,provider:'openrouter'}).limit(2);
      if(assets.error||assets.data?.length!==1){unresolved++;continue}
      const asset=assets.data[0],reserved=Number(row.reserved);
      if(!Number.isSafeInteger(reserved)||reserved<0||(reserved!==0&&actual.credits>reserved)){unresolved++;continue}
      const charge=reserved===0?0:actual.credits;
      const done=await db.rpc('complete_image_generation',{p_id:row.id,p_user:row.user_id,p_asset:asset.id,p_charge:charge,p_usage:{model:asset.model,provider:'openrouter-image-api',cost_usd:actual.usd,prompt_tokens:0,completion_tokens:0,provider_usage:usage,usage_details:{mediaKind:'image',count:1,reconciled:true},model_tier:'media',credit_multiplier:quote.policy.multiplier},p_result:{provider:'openrouter',assetId:asset.id,creditsCharged:charge}});
      if(done.error){unresolved++;continue}
      completed++;
    }catch{unresolved++}
  }
  return {completed,unresolved};
}
