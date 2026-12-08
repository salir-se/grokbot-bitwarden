from pathlib import Path
import hashlib,json,math,subprocess
import numpy as np
from runtime import run_dir,repo_dir
r=run_dir();repo=repo_dir();asset=repo/'docs/tutorials/assets/audio/salir-instrumental-v1';source=r/'production/ask-me-every-time.mp4';sr=48000
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def run(a):return subprocess.run(a,check=True,capture_output=True,text=True)
def probe(p):return json.loads(run(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(p)]).stdout)
base=probe(source);duration=float(base['format']['duration']);n=round(duration*sr);baseline=sha(source)
provenance=json.loads((asset/'provenance.json').read_text());master=asset/provenance['master_file']
assert sha(master)==provenance['master_sha256']
assert sha(asset/'render-score.py')==provenance['generator_sha256']
assert next(x for x in base['streams']if x['codec_type']=='audio')['channels']==1,'VIDEO_MIX_EXPECTS_MONO_NARRATION'
pcm=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(master),'-ac','2','-ar',str(sr),'-f','s16le','-'])
original=np.frombuffer(pcm,dtype='<i2').reshape(-1,2).astype(np.float64)/32768
music_source=original.mean(axis=1);length=len(music_source);crossfade=4.;cross=round(crossfade*sr);step=length-cross;loops=math.ceil((n-cross)/step)
looped=np.zeros(n);placements=[]
for i in range(loops):
 start=i*step;take=min(length,n-start)
 if take<=0:break
 v=music_source[:take].copy();envelope=np.ones(take)
 if i>0:
  m=min(cross,take);envelope[:m]*=np.sin(np.linspace(0,np.pi/2,m))
 if start+length<n:
  m=min(cross,take);envelope[-m:]*=np.cos(np.linspace(0,np.pi/2,m))
 looped[start:start+take]+=v*envelope;placements.append({'source_seconds':[0,take/sr],'film_seconds':[start/sr,(start+take)/sr],'crossfade_seconds':crossfade if i else 0})
voice_raw=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(source),'-map','0:a:0','-ac','1','-ar',str(sr),'-f','f32le','-'])
voice_all=np.frombuffer(voice_raw,dtype='<f4');voice=np.zeros(n,dtype=np.float64);voice[:min(n,len(voice_all))]=voice_all[:n]
rows=json.loads((r/'production-script.json').read_text())['timeline'];time=np.arange(n)/sr;gain=np.full(n,.04);attack=.5;release=1.2;floor=.015
for row in rows:
 a=row['start_seconds'];b=a+row['audio_seconds'];g=np.full(n,.04)
 m=(time>=a-attack)&(time<a);x=(time[m]-(a-attack))/attack;g[m]=floor+(.04-floor)*.5*(1+np.cos(np.pi*x));g[(time>=a)&(time<=b)]=floor
 m=(time>b)&(time<b+release);x=(time[m]-b)/release;g[m]=floor+(.04-floor)*.5*(1-np.cos(np.pi*x));gain=np.minimum(gain,g)
fadein=1.2;fadeout=3.;globalfade=np.ones(n);m=time<fadein;globalfade[m]=.5*(1-np.cos(np.pi*time[m]/fadein));m=time>duration-fadeout;globalfade[m]=.5*(1+np.cos(np.pi*(time[m]-(duration-fadeout))/fadeout))
initial_bed=looped*gain*globalfade
rms=lambda x:float(np.sqrt(np.mean(x*x)))
def measure(bed):
 checks=[]
 for row in rows:
  lo=round(row['start_seconds']*sr);hi=min(n,round((row['start_seconds']+row['audio_seconds'])*sr));v=rms(voice[lo:hi]);m=rms(bed[lo:hi]);checks.append({'scene':row['scene_id'],'start_seconds':lo/sr,'end_seconds':hi/sr,'voice_rms':v,'music_rms':m,'voice_above_music_db':20*math.log10(v/max(m,1e-14))})
 return checks
before=measure(initial_bed);target=24.;min_before=min(x['voice_above_music_db']for x in before);adjust=min(1.,10**((min_before-target)/20));bed=initial_bed*adjust;checks=measure(bed);assert min(x['voice_above_music_db']for x in checks)>=23.999
mix=(voice+bed).astype('<f4');assert np.max(np.abs(mix))<.99
error=float(np.max(np.abs(mix.astype(np.float64)-bed-voice)));assert error<1e-7
for name,data in [('narration-original',voice.astype('<f4')),('music-bed',bed.astype('<f4')),('music-loop-unattenuated',looped.astype('<f4')),('mix',mix)]:
 raw=r/f'stems/{name}.f32';raw.write_bytes(data.tobytes());run(['ffmpeg','-loglevel','error','-y','-f','f32le','-ar',str(sr),'-ac','1','-i',str(raw),'-c:a','pcm_f32le',str(r/f'stems/{name}.wav')])
out=r/'production/ask-me-every-time-music.mp4'
run(['ffmpeg','-loglevel','error','-y','-i',str(source),'-i',str(r/'stems/mix.wav'),'-map','0:v:0','-map','1:a:0','-map','0:s:0','-map_metadata','0','-map_chapters','0','-c:v','copy','-c:s','copy','-c:a','aac','-b:a','192k','-ar',str(sr),'-ac','1','-t',str(duration),'-write_btrt','0','-movflags','+faststart',str(out)])
def packets(p,stream):
 obj=json.loads(run(['ffprobe','-v','error','-select_streams',stream,'-show_packets','-show_data_hash','sha256','-show_entries','packet=pts_time,dts_time,duration_time,size,data_hash,flags','-of','json',str(p)]).stdout);return obj['packets']
stream_checks={}
for stream in ['v:0','s:0']:
 a=packets(source,stream);b=packets(out,stream);assert a==b;stream_checks[stream]={'packet_count':len(a),'data_hashes_and_timestamps_exact':True}
# Verify codec configuration as well as payload/timestamp identity.
for stream in ['v:0','s:0']:
 def config(path):
  rows=json.loads(run(['ffprobe','-v','error','-select_streams',stream,'-show_streams','-show_data_hash','sha256','-of','json',str(path)]).stdout)['streams'];return [(x.get('codec_name'),x.get('extradata_hash'))for x in rows]
 assert config(source)==config(out)
output_probe=probe(out);assert abs(float(output_probe['format']['duration'])-duration)<.03;assert next(x for x in output_probe['streams']if x['codec_type']=='audio')['channels']==1
run(['ffmpeg','-loglevel','error','-i',str(out),'-f','null','-'])
audio=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(out),'-map','0:a:0','-f','f32le','-ar',str(sr),'-ac','1','-']);decoded=np.frombuffer(audio,dtype='<f4');k=min(len(decoded),len(mix));cos=float(np.dot(decoded[:k].astype(float),mix[:k].astype(float))/np.sqrt(np.dot(decoded[:k].astype(float),decoded[:k].astype(float))*np.dot(mix[:k].astype(float),mix[:k].astype(float))));assert cos>.995;assert np.max(np.abs(decoded))<1
assert sha(source)==baseline
receipt={'status':'review_cut_needs_listening','video':str(out.relative_to(r)),'sha256':sha(out),'duration_seconds':float(output_probe['format']['duration']),'source_video_sha256':sha(source),'source_music_sha256':sha(master),'source_generator_sha256':sha(asset/'render-score.py'),'video_and_subtitle_stream_copy':stream_checks,'narration_gain':1.,'narration_speed':1.,'narration_before_encode_preserved_max_float_error':error,'narration_source':'Source first MP4 AAC decoded directly; no regenerated voice','channel_strategy':'Keep original mono narration; average clean stereo instrumental to mono; narration gain remains1','audio_trailing_padding_trimmed_samples':max(0,len(voice_all)-n),'last_spoken_end':max(x['start_seconds']+x['audio_seconds']for x in rows),'music_loops':placements,'music_gain_under_speech':floor*adjust,'music_gain_in_gaps_maximum':.04*adjust,'global_music_gain_adjustment':adjust,'duck_attack_seconds':attack,'duck_release_seconds':release,'fade_in_seconds':fadein,'fade_out_seconds':fadeout,'target_voice_above_music_db':target,'minimum_measured_voice_above_music_db':min(x['voice_above_music_db']for x in checks),'voiced_interval_measurements':checks,'aac_mix_correlation':cos,'decoded_peak':float(np.max(np.abs(decoded))),'clipped_samples':int(np.count_nonzero(np.abs(decoded)>=1)),'source_media_hash_unchanged':sha(source)==baseline,'human_listening':'not_tested','typical_device_playback':'not_tested','paid_provider_requests':0,'upload_performed':False}
(r/'evidence/mix-evidence.json').write_text(json.dumps(receipt,indent=2)+'\n');(r/'production/media-probe.json').write_text(json.dumps(output_probe,indent=2)+'\n');print(json.dumps({k:receipt[k]for k in ['video','sha256','duration_seconds','minimum_measured_voice_above_music_db','decoded_peak','clipped_samples','video_and_subtitle_stream_copy']}),flush=True)
