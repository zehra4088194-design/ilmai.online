import {describe,expect,it} from 'vitest';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../database/review/online-direct-media-budget.sql',import.meta.url),'utf8');
describe('direct media atomic budget migration',()=>{
 it('globally admits affordable attempts only, binds owner/active reservations, retains legacy budget and excludes untrusted roles',async()=>{
  const db=new PGlite();
  try{
   await db.exec("create role anon;create role authenticated;create role service_role bypassrls;create schema wallet;create schema online;create table wallet.generation_requests(id uuid primary key,user_id uuid,app text,kind text,status text,expires_at timestamptz,created_at timestamptz,result jsonb);create table online.video_jobs(generation_request_id uuid,config jsonb);grant usage on schema wallet,online to service_role;grant select,update on wallet.generation_requests to service_role;grant select on online.video_jobs to service_role;");
   const user='11111111-1111-1111-1111-111111111111',other='22222222-2222-2222-2222-222222222222',legacy='00000000-0000-0000-0000-000000000001',a='00000000-0000-0000-0000-000000000002',b='00000000-0000-0000-0000-000000000003';
   await db.query("insert into wallet.generation_requests values($1,$2,'online','image','failed',now(),now()-interval '1 hour','{\"quote\":{\"maxUsd\":0.25}}')",[legacy,user]);
   await db.exec(migration);
   await db.query("insert into wallet.generation_requests values($1,$2,'online','image','reserved',now()+interval '1 hour',clock_timestamp(),'{\"quote\":{\"maxUsd\":0.75}}'),($3,$4,'online','video','reserved',now()+interval '1 hour',clock_timestamp(),null)",[a,user,b,other]);
   await db.query("insert into online.video_jobs values($1,'{\"quote\":{\"maxUsd\":0.5}}')",[b]);
   const admit=async(u:string,r:string,quote:number,limit=2000000,remaining=2000000)=>(await db.query<{ok:boolean}>("select wallet.admit_direct_media_attempt($1,$2,$3,$4,$5) ok",[u,r,quote,limit,remaining])).rows[0].ok;
   await db.exec('set role service_role');
   expect(await admit(other,a,10000)).toBe(false);
   expect(await admit(user,a,10000,2000001)).toBe(false);
   expect(await admit(user,a,10000,2000000,9999)).toBe(false);
   expect(await admit(user,a,750000)).toBe(true);
   expect(await admit(other,b,500000)).toBe(true);
   const raced=await Promise.all([admit(user,a,500000),admit(other,b,500000)]);
   expect(raced.filter(Boolean)).toHaveLength(1);expect(await admit(other,b,1)).toBe(false);
   const attempts=(await db.query<{n:string,used:string}>('select count(*) n,sum(requested_micros) used from wallet.media_direct_attempts')).rows[0];
   expect(Number(attempts.n)).toBe(3);expect(Number(attempts.used)).toBe(1750000);
   await db.exec('reset role;set role authenticated');
   await expect(db.query('select wallet.admit_direct_media_attempt($1,$2,1,2000000,2000000)',[user,a])).rejects.toThrow();
   await expect(db.query('select * from wallet.media_direct_attempts')).rejects.toThrow();
  }finally{await db.close()}
 },30000);
});
