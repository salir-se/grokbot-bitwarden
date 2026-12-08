# SALIR score v3 — warm, modern, melodic (original, generated)
import numpy as np, wave
SR=48000; DUR=69.5; N=int(SR*DUR)
BPM=124.0; B=60/BPM; BAR=B*4
bed=np.zeros(N); lead=np.zeros(N); drums=np.zeros(N)
def hz(n): return 440.0*2**((n-69)/12)
def sl(s,d):
    a=int(s*SR); b=min(int((s+d)*SR),N); return a,b,max(0,b-a)
def lp(x,k):           # simple lowpass
    if k<2: return x
    return np.convolve(x,np.ones(k)/k,mode='same')
def saw(f,n,det=0.0,harm=14):
    x=np.arange(n)/SR; o=np.zeros(n)
    for k in range(1,harm+1):
        o+=np.sin(2*np.pi*f*(1+det)*k*x)/k
    return o*(2/np.pi)
def adsr(n,a=0.01,d=0.12,s=0.7,r=0.3):
    e=np.zeros(n); ai=int(a*SR); di=int(d*SR); ri=min(int(r*SR),n)
    si=max(0,n-ai-di-ri)
    parts=[np.linspace(0,1,ai), np.linspace(1,s,di), np.full(si,s), np.linspace(s,0,ri)]
    e=np.concatenate(parts)[:n]
    if len(e)<n: e=np.pad(e,(0,n-len(e)))
    return e

def pad(freqs,at,dur,amp=0.05,cut=90):
    a,b,n=sl(at,dur)
    if n<=0: return
    o=sum(saw(f,n,det=0.004*(i-1.5),harm=10) for i,f in enumerate(freqs))/len(freqs)
    o=lp(o,cut)
    e=adsr(n,a=0.5,d=0.5,s=0.85,r=min(1.2,dur*0.4))
    bed[a:b]+=o*e*amp
def bass(f,at,dur,amp=0.30):
    a,b,n=sl(at,dur)
    if n<=0: return
    x=np.arange(n)/SR
    o=lp(saw(f,n,harm=8),40)*0.55+np.sin(2*np.pi*f*x)*0.9
    e=adsr(n,a=0.004,d=0.08,s=0.8,r=0.10)
    bed[a:b]+=o*e*amp
def pluck(f,at,dur,amp=0.13,into='lead'):
    a,b,n=sl(at,dur)
    if n<=0: return
    o=lp(saw(f,n,det=0.005,harm=12),12)*0.6+np.sin(2*np.pi*f*np.arange(n)/SR)*0.7
    e=np.exp(-5.5*np.arange(n)/SR)*np.minimum(1,np.arange(n)/(0.004*SR))
    tgt = lead if into=='lead' else bed
    tgt[a:b]+=o*e*amp
def chordstab(freqs,at,dur=0.42,amp=0.06):
    a,b,n=sl(at,dur)
    if n<=0: return
    o=sum(lp(saw(f,n,det=0.006*(i-1),harm=9),16) for i,f in enumerate(freqs))/len(freqs)
    e=np.exp(-6*np.arange(n)/SR)*np.minimum(1,np.arange(n)/(0.005*SR))
    bed[a:b]+=o*e*amp
def kick(at,amp=0.62):
    a,b,n=sl(at,0.36)
    if n<=0: return
    x=np.arange(n)/SR
    f=150*np.exp(-32*x)+50
    body=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-9*x)
    drums[a:b]+=(body+np.random.RandomState(int(at*91)%997).normal(0,1,n)*np.exp(-200*x)*0.22)*amp
def hat(at,amp=0.06,open_=False):
    d=0.20 if open_ else 0.07
    a,b,n=sl(at,d)
    if n<=0: return
    x=np.arange(n)/SR
    nz=np.random.RandomState(int(at*337)%997).normal(0,1,n)
    nz=nz-lp(nz,120)        # high-pass
    nz=lp(nz,9)             # darker: cut the ticking top end
    drums[a:b]+=nz*np.exp(-(9 if open_ else 34)*x)*amp*0.30
def clap(at,amp=0.19):
    a,b,n=sl(at,0.30)
    if n<=0: return
    x=np.arange(n)/SR
    nz=np.random.RandomState(int(at*57)%997).normal(0,1,n); nz=nz-lp(nz,18)
    nz=lp(nz,4)
    e=np.exp(-13*x)+0.45*np.exp(-45*np.abs(x-0.013))+0.35*np.exp(-45*np.abs(x-0.026))
    drums[a:b]+=nz*e*amp*0.8
def riser(at,dur,amp=0.13):
    a,b,n=sl(at,dur)
    if n<=0: return
    x=np.arange(n)/SR
    nz=lp(np.random.RandomState(21).normal(0,1,n),30)
    sweep=np.sin(2*np.pi*np.cumsum(np.linspace(400,2600,n))/SR)
    bed[a:b]+=(nz*0.9+sweep*0.3)*((x/dur)**2.2)*amp
def impact(at,amp=0.45):
    a,b,n=sl(at,2.0)
    if n<=0: return
    x=np.arange(n)/SR
    drums[a:b]+=(np.sin(2*np.pi*(64*np.exp(-3*x)+38)*x)*np.exp(-2.1*x)
                 + lp(np.random.RandomState(7).normal(0,1,n),8)*np.exp(-4*x)*0.25)*amp

# ---- harmony: I–V–vi–IV in C (universally warm) ----
CH=[([hz(60),hz(64),hz(67)],hz(36)),   # C
    ([hz(59),hz(62),hz(67)],hz(31)),   # G
    ([hz(60),hz(64),hz(69)],hz(33)),   # Am
    ([hz(60),hz(65),hz(69)],hz(29))]   # F
# ---- hook melody (C major pentatonic, singable) per bar: (beat, note, len)
HOOK=[
 [(0,hz(76),1.0),(1,hz(79),0.5),(1.5,hz(76),0.5),(2,hz(72),1.0),(3,hz(74),1.0)],
 [(0,hz(74),1.0),(1,hz(79),0.5),(1.5,hz(81),0.5),(2,hz(79),2.0)],
 [(0,hz(81),1.0),(1,hz(79),0.5),(1.5,hz(76),0.5),(2,hz(72),1.0),(3,hz(74),0.5),(3.5,hz(76),0.5)],
 [(0,hz(77),1.0),(1,hz(76),0.5),(1.5,hz(72),0.5),(2,hz(74),2.0)],
]
GROOVE=3.4; MELODY=12.6; FULL=21.0; BREAK=38.5; DROP=43.0; OUTRO=60.5
kicks=[]
bar=0; tt=0.0
while tt<DUR:
    ch,bs=CH[bar%4]
    pad([f/2 for f in ch]+ch, tt, BAR+0.4, 0.040 if tt<FULL else 0.048)
    if tt>=GROOVE and not (BREAK<=tt<DROP):
        for k in range(8):
            st=tt+k*(B/2)
            bass(bs if k%2==0 else bs*2, st, B*0.44, 0.26 if tt>=FULL else 0.19)
    if tt>=GROOVE and not (BREAK<=tt<DROP):
        chordstab(ch,tt,0.5,0.05)
        if tt>=FULL: chordstab(ch,tt+B*2.5,0.4,0.04)
    # melody
    if MELODY<=tt<BREAK or DROP<=tt<OUTRO+BAR:
        for (bt,f,ln) in HOOK[bar%4]:
            pluck(f, tt+bt*B, ln*B*0.95, 0.115)
    bar+=1; tt+=BAR

tt=GROOVE
while tt<DUR-0.5:
    if not (BREAK<=tt<DROP):
        for k in range(4):
            kt=tt+k*B; kick(kt, 0.56 if tt<FULL else 0.64); kicks.append(kt)
        for k in range(8):
            hat(tt+k*(B/2), 0.042 if k%2==0 else 0.0)
        if tt>=FULL:
            hat(tt+B*3.5,0.038,open_=True)
            clap(tt+B,0.20); clap(tt+B*3,0.20)
    tt+=BAR

# transitions
tt=BREAK+2.2; step=B/2
while tt<DROP-0.05:
    clap(tt,0.16+0.10*(tt-BREAK)/4); step=max(B/8,step*0.82); tt+=step
riser(BREAK+2.4,2.5,0.15); impact(DROP,0.48)
riser(OUTRO-1.4,1.4,0.10); impact(OUTRO,0.36)

# delay on lead (musical echo)
dly=int(B*0.75*SR); fb=0.34; out=lead.copy()
for i in range(1,4):
    d=np.zeros(N); s=dly*i
    if s<N: d[s:]=lead[:N-s]*(fb**i)
    out+=d
lead=out
# cheap plate: a few decaying taps
rev=np.zeros(N)
for tap,g in [(0.031,0.30),(0.047,0.24),(0.071,0.18),(0.113,0.13),(0.157,0.09)]:
    s=int(tap*SR); rev[s:]+=(lead[:N-s]+bed[:N-s]*0.5)*g
rev=lp(rev,60)

# sidechain
duck=np.ones(N); el=int(0.26*SR); shape=1-0.55*np.exp(-np.arange(el)/(0.07*SR))
for kt in kicks:
    a=int(kt*SR); b=min(a+el,N)
    if b>a: duck[a:b]=np.minimum(duck[a:b],shape[:b-a])
mix=(bed+lead+rev*0.35)*duck+drums
mix=np.tanh(mix*1.2)*0.82
fi=int(0.5*SR); fo=int(3.2*SR)
mix[:fi]*=np.linspace(0,1,fi)**1.2; mix[-fo:]*=np.linspace(1,0,fo)**1.2
mix/=(np.max(np.abs(mix))+1e-9); mix*=0.9
L=mix; R=np.roll(mix,int(0.003*SR))*0.99
pcm=(np.stack([L,R],1)*32767).astype(np.int16)
with wave.open('score.wav','w') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
print("ok kicks",len(kicks))
