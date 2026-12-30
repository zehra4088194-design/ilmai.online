import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

type Job={id:string;user_id:string;status:string;config:{provider:string};last_polled_at:string|null;updated_at:string};
const io=vi.hoisted(()=>({jobs:[] as Job[],updates:[] as Record<string,unknown>[],failUpdate:false,reconcile:vi.fn(),images:vi.fn(),select:vi.fn()}));
vi.mock('@/lib/env',()=>({env:{cronSecret:'fixture-secret'}}));
vi.mock('@/lib/openrouter-video-reconcile',()=>({reconcileOpenRouterVideo:io.reconcile}));
vi.mock('@/lib/openrouter-image-reconcile',()=>({reconcilePendingImages:io.images}));
vi.mock('@/lib/supabase/admin',()=>({adminClient:()=>({from:(table:string)=>{
  if(table!=='video_jobs')throw new Error('unexpected table');
  return {
    select:()=>{
      io.select();
      let filtered=io.jobs;
      const q={
        in:(_key:string,values:string[])=>{filtered=filtered.filter(j=>values.includes(j.status));return q},
        contains:(_key:string,value:{provider:string})=>{filtered=filtered.filter(j=>j.config.provider===value.provider);return q},
        order:()=>q,
        limit:async(n:number)=>({data:[...filtered].sort((a,b)=>(a.last_polled_at??'').localeCompare(b.last_polled_at??'')||a.id.localeCompare(b.id)).slice(0,n).map(j=>({...j})),error:null})
      };
      return q;
    },
    update:(body:Record<string,unknown>)=>{
      const predicates:Array<(job:Job)=>boolean>=[];
      const finish=async()=>{
        if(io.failUpdate)return {error:new Error('fixture DB failed')};
        for(const j of io.jobs.filter(j=>predicates.every(pred=>pred(j)))){io.updates.push({...body});Object.assign(j,body)}
        return {error:null};
      };
      const q={
        eq:(key:keyof Job,val:unknown)=>{predicates.push(j=>j[key]===val);return key==='last_polled_at'?finish():q},
        is:(key:keyof Job,val:unknown)=>{predicates.push(j=>j[key]===val);return finish()},
        in:(_key:string,vals:string[])=>{predicates.push(j=>vals.includes(j.status));return q},
        contains:(_key:string,val:{provider:string})=>{predicates.push(j=>j.config.provider===val.provider);return q},
      };
      return q;
    }
  };
}})}));
import { GET } from '@/app/api/cron/media-reconcile/route';
function req(auth=true){return new NextRequest('https://fixture.invalid/api/cron/media-reconcile',{headers:auth?{authorization:'Bearer fixture-secret'}:{}})}
const past='2026-01-01T00:00:00Z';
function fixture(id:string,poll:string|null=null):Job{return {id,user_id:'fixture-owner',status:'processing',config:{provider:'openrouter'},last_polled_at:poll,updated_at:past}}
beforeEach(()=>{vi.resetAllMocks();io.jobs.length=0;io.updates.length=0;io.failUpdate=false;io.images.mockResolvedValue({completed:0,unresolved:0});io.reconcile.mockResolvedValue({})});
describe('media reconcile cron queue',()=>{
  it('denies unauthorized and does no work',async()=>{expect((await GET(req(false))).status).toBe(401);expect(io.select).not.toHaveBeenCalled();expect(io.images).not.toHaveBeenCalled()});
  it('empty queue returns 200 but not a completion proof',async()=>{const res=await GET(req());expect(res.status).toBe(200);expect(await res.json()).toMatchObject({examined:0,failed:0,rotationFailures:0})});
  it('rotates three stale failing jobs and allows the fourth through on next tick',async()=>{
    io.jobs.push(fixture('a'),fixture('b'),fixture('c'),fixture('d',past));
    io.reconcile.mockImplementation(async(job:Job)=>{if(job.id!=='d')throw new Error('fixture provider failed');return {}});
    const first=await GET(req());
    await GET(req());
    expect(io.reconcile.mock.calls[3][0].id).toBe('d');
    expect(first.status).toBe(503);expect(await first.json()).toMatchObject({examined:3,failed:3,rotationFailures:0});
    expect(io.jobs.slice(0,3).every(j=>j.last_polled_at!==null&&j.updated_at===past)).toBe(true);
    expect(io.updates.every(u=>Object.keys(u).join()==='last_polled_at')).toBe(true);
  });
  it('does not overwrite newer polled time or touch terminal jobs',async()=>{
    io.jobs.push(fixture('a',past),fixture('b'));
    io.reconcile.mockImplementation(async(job:Job)=>{const live=io.jobs.find(x=>x.id===job.id)!;if(job.id==='a')live.last_polled_at='2026-12-30T00:00:00Z';else live.status='ready';throw new Error('fixture failure')});
    expect((await GET(req())).status).toBe(503);expect(io.updates).toHaveLength(0);expect(io.jobs[0].last_polled_at).toBe('2026-12-30T00:00:00Z');expect(io.jobs[1].status).toBe('ready');
  });
  it('reports database rotation failures and image exceptions as unhealthy',async()=>{
    io.jobs.push(fixture('a'));io.failUpdate=true;io.reconcile.mockRejectedValue(new Error('fixture failure'));io.images.mockRejectedValue(new Error('fixture image failure'));
    const response=await GET(req());expect(response.status).toBe(503);expect(await response.json()).toMatchObject({failed:1,rotationFailures:1,images:{error:'Image reconciliation failed'}});
  });
  it('reports an image-only exception as unhealthy',async()=>{io.images.mockRejectedValue(new Error('fixture image failure'));expect((await GET(req())).status).toBe(503)});
});
