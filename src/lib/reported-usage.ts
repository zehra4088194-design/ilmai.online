import type {ModelInfo} from '@/lib/models';
import {HttpError} from '@/lib/http';
type Reported={prompt_tokens?:number|null;completion_tokens?:number|null;cost?:number|null};
const count=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0;
const cost=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
/** A reported zero is real. Missing cost requires exact token counts and the actual model's tariff. */
export function resolveReportedUsage(usage:Reported|null|undefined, model:ModelInfo|undefined){
 if(usage?.cost!==null&&usage?.cost!==undefined&&!cost(usage.cost))throw new HttpError(502,'Invalid reported provider cost');
 const pt=usage?.prompt_tokens,ct=usage?.completion_tokens;
 if((pt!=null&&!count(pt))||(ct!=null&&!count(ct)))throw new HttpError(502,'Invalid provider token counts');
 if(cost(usage?.cost))return {promptTokens:pt??0,completionTokens:ct??0,costUsd:usage.cost,basis:'reported_cost'};
 if(!count(pt)||!count(ct)||!model||![model.pricePromptPerM,model.priceCompletionPerM,model.pricePerRequest].every(cost))throw new HttpError(502,'Provider usage or actual model tariff is missing');
 return {promptTokens:pt,completionTokens:ct,costUsd:(pt*model.pricePromptPerM+ct*model.priceCompletionPerM)/1e6+model.pricePerRequest,basis:'catalog_token_tariff'};
}
