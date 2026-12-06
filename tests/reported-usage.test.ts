import {describe,it,expect} from 'vitest';
import {resolveReportedUsage} from '@/lib/reported-usage';
import type {ModelInfo} from '@/lib/models';
const model={pricePromptPerM:2,priceCompletionPerM:4,pricePerRequest:0.001} as ModelInfo;
describe('actual provider metering',()=>{
 it('does not charge a token estimate for known zero reported cost',()=>expect(resolveReportedUsage({cost:0,prompt_tokens:1000,completion_tokens:1000},model).costUsd).toBe(0));
 it('uses the actual model tariff for missing cost and known counts',()=>expect(resolveReportedUsage({prompt_tokens:1000,completion_tokens:2000},model).costUsd).toBeCloseTo(.011));
 it('rejects missing or invalid usage instead of inventing cost',()=>{expect(()=>resolveReportedUsage(undefined,model)).toThrow();expect(()=>resolveReportedUsage({prompt_tokens:10,completion_tokens:20},undefined)).toThrow();expect(()=>resolveReportedUsage({cost:-1},model)).toThrow();});
});
