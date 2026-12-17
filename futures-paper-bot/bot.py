import os, time, json, urllib.request, statistics, logging
from pathlib import Path
logging.basicConfig(level=logging.INFO, format='%(asctime)s %(message)s')
P=Path(os.getenv('STATE_PATH','/data/state.json'))
SYMBOLS=['BTCUSDT','ETHUSDT','SOLUSDT']
FEE=.0005; SLIP=.0002

def candles(s):
    url=f'https://fapi.binance.com/fapi/v1/klines?symbol={s}&interval=5m&limit=100'
    with urllib.request.urlopen(url,timeout=15) as r: return json.load(r)

def ema(a,n):
    v=a[0]
    for x in a[1:]: v+=(x-v)*2/(n+1)
    return v

def signal(rows):
    r=rows[:-1]; c=[float(x[4]) for x in r]; v=[float(x[5]) for x in r]
    d=[b-a for a,b in zip(c,c[1:])][-14:]; g=sum(max(x,0) for x in d); l=sum(max(-x,0) for x in d); rsi=100*g/(g+l) if g+l else 50
    atr=statistics.mean(max(float(x[2])-float(x[3]),abs(float(x[2])-float(y[4])),abs(float(x[3])-float(y[4]))) for y,x in zip(r[-15:-1],r[-14:]))
    macd=ema(c,12)-ema(c,26); old=ema(c[:-1],12)-ema(c[:-1],26)
    side=1 if ema(c,9)>ema(c,21) and macd>old and 50<rsi<70 else -1 if ema(c,9)<ema(c,21) and macd<old and 30<rsi<50 else 0
    if v[-1]<statistics.mean(v[-21:-1]): side=0
    return side,atr,c[-1],int(r[-1][0])

def save(s):
    P.parent.mkdir(parents=True,exist_ok=True); t=P.with_suffix('.tmp'); t.write_text(json.dumps(s,indent=2)); t.replace(P)

def step(s):
    day=time.strftime('%Y-%m-%d',time.gmtime())
    if s['day']!=day: s.update(day=day,day_start=s['balance'])
    pos=s.get('position')
    if pos:
        rows=candles(pos['symbol']); price=float(rows[-1][4]); side=pos['side']; stop=pos['stop']; target=pos['target']
        # Check all returned bars since entry; ambiguous bars assume stop first.
        for row in rows:
            if int(row[0])<=pos['entry_bar']: continue
            hi,lo=float(row[2]),float(row[3]); hit_stop=lo<=stop if side==1 else hi>=stop; hit_target=hi>=target if side==1 else lo<=target
            if hit_stop or hit_target:
                exit_price=(stop if hit_stop else target)*(1-side*SLIP); pnl=side*(exit_price-pos['entry'])*pos['qty']-FEE*pos['qty']*(pos['entry']+exit_price)
                s['balance']=max(0,s['balance']+pnl); s['position']=None; s['last_bar']=int(rows[-2][0]); logging.info('PAPER EXIT %s pnl %.4f balance %.4f',pos['symbol'],pnl,s['balance']); save(s); return
        return
    if s['balance']<=0 or s['balance']<=s['day_start']*.95: return
    for symbol in SYMBOLS:
        rows=candles(symbol); side,atr,price,bar=signal(rows)
        if not side or bar<=s.get('last_bar',0) or atr<=0: continue
        lev=10 if atr/price>.005 else 15 if atr/price>.0025 else 20
        entry=float(rows[-1][4])*(1+side*SLIP); dist=max(atr*1.5,entry*.002)
        if dist/entry>=.5/lev: continue
        risk=min(s['balance']*.02,max(0,s['balance']-s['day_start']*.95)); qty=min(risk/(dist+entry*(2*FEE+SLIP)),s['balance']*.5*lev/entry)
        if qty<=0: continue
        s.update(last_bar=bar,position=dict(symbol=symbol,side=side,entry=entry,stop=entry-side*dist,target=entry+side*dist*2,qty=qty,leverage=lev,entry_bar=int(rows[-1][0])))
        save(s); logging.info('PAPER ENTRY %s side %s leverage %s',symbol,side,lev); return

def main():
    s=json.loads(P.read_text()) if P.exists() else dict(balance=8.25,day='',day_start=8.25,position=None,last_bar=0)
    save(s)
    while True:
        try: step(s); save(s)
        except Exception: logging.exception('Polling failed')
        time.sleep(20)
if __name__=='__main__': main()
