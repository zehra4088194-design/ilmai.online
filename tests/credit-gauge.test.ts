import {describe,it,expect,vi,beforeEach} from 'vitest';
const io=vi.hoisted(()=>({from:vi.fn(),eq:vi.fn(),maybe:vi.fn()}));
vi.mock('@/lib/supabase/admin',()=>({walletDb:()=>({from:io.from})}));
import {creditGaugeState} from '@/lib/credit-gauge';
import {readCreditGauge} from '@/lib/credit-gauge.server';
const b={walletBalance:1200,walletReserved:200,planBalance:6000,planReserved:500,planId:'student-pro-monthly',periodStart:'2026-12-30T00:00:00+00:00',periodEnd:'2027-01-30T00:00:00+00:00',frozen:false};
describe('shared credit gauge, display only',()=>{
 beforeEach(()=>{vi.resetAllMocks();const chain={select:()=>chain,eq:(...a:unknown[])=>{io.eq(...a);return chain},order:()=>chain,limit:()=>chain,maybeSingle:io.maybe};io.from.mockReturnValue(chain);io.maybe.mockResolvedValue({data:{credits_granted:12000,credits_remaining:6000,credits_reserved:500},error:null});});
 it('uses verified same-owner active grant and net reserves; wallet stays separate',async()=>{
 const x=await readCreditGauge('owner',6500,b);
 expect(x).toEqual({total:6500,planAvailable:5500,walletAvailable:1000,planGrant:12000});
 expect(io.eq).toHaveBeenCalledWith('user_id','owner');expect(io.eq).toHaveBeenCalledWith('period_start',b.periodStart);expect(io.eq).toHaveBeenCalledWith('period_end',b.periodEnd);
 expect(creditGaugeState(6500,x).percent).toBeCloseTo(45.8333);expect(creditGaugeState(6500,x).detail).toContain('Wallet 1,000');
 });
 it('does not fake denominator when bucket changed or wallet-only',async()=>{
 io.maybe.mockResolvedValue({data:{credits_granted:12000,credits_remaining:5000,credits_reserved:0},error:null});
 const x=await readCreditGauge('owner',6500,b);expect(x?.planGrant).toBeNull();expect(creditGaugeState(6500,x).percent).toBeNull();
 const y=await readCreditGauge('owner',1000,{...b,planBalance:0,planReserved:0,planId:null});expect(creditGaugeState(1000,y).kind).toBe('unknown');expect(creditGaugeState(1000,y).detail).toContain('1,000 credits available');
 expect(await readCreditGauge('owner',6500,{...b,frozen:true})).toBeNull();
 expect(creditGaugeState(6500,null,true).kind).toBe('unlimited');
 });
 it('keeps a depleted plan gauge at zero, preserves exact total and does not accept stale mismatched gauge',()=>{
 const x={total:1000,planAvailable:0,planGrant:12000,walletAvailable:1000};
 expect(creditGaugeState(1000,x)).toMatchObject({percent:0,kind:'plan'});
 expect(creditGaugeState(999,x).percent).toBeNull();
 });
});

import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {CreditGauge} from '@/components/chat/CreditGauge';
it('renders 50% ring and accessible exact details; no prominent numeric balance',()=>{
 const html=renderToStaticMarkup(createElement(CreditGauge,{credits:7000,gauge:{total:7000,planAvailable:6000,walletAvailable:1000,planGrant:12000},isAdmin:false,compact:true}));
 expect(html).toContain('stroke-dasharray="50 100"');expect(html).toContain('50%');
 expect(html).toContain('aria-label="7,000 credits available');
 expect(html).not.toMatch(/>7,000 credits available</);
 const unknown=renderToStaticMarkup(createElement(CreditGauge,{credits:100,gauge:null,isAdmin:false,compact:true}));
 expect(unknown).toContain('stroke-dasharray="4 5"');expect(unknown).toContain('No verified allowance');
});
