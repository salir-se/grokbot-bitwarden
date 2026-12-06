#!/usr/bin/env python3
"""Synthetic regression records only; no listening or rights verification claimed."""
import copy
import json
import shutil
import tempfile
from pathlib import Path
from music_contracts import check_music_plan, check_music_review
from validate_run import ROOT, validate

fixture = ROOT / 'assets/examples/synthetic-run'
none = json.loads((fixture/'experience-plan.json').read_text())['music_plan']
plan = dict(none, mode='music', rationale='Synthetic choice', discovery='Synthetic catalog', track={'id':'demo','source_locator':'fixture/demo.wav','sha256':'a'*64,'approved':True,'approval_evidence':'fixture approval','rights_evidence':'fixture rights','attribution':'fixture attribution','style':'calm instrumental','reused_existing':True,'instrumental':True}, series_style_reference='fixture series', series_style_match=True, ducking='manual voice-aligned gain', fades='gentle', loops='no loops', silence='mute for dense instruction')
report = {'media_sha256':'b'*64,'audio':{'has_speech':True,'voice_id':'voice-v2','timeline_sha256':'c'*64}}
production = {'assets':[{'role':'soundtrack_source','sha256':'a'*64}]}
review = {'mode':'music','media_sha256':'b'*64,'track_sha256':'a'*64,'full_mix_reviewed':True,'evidence':'fixture only','rights_verified':True,'series_fit_verified':True,'fades_smooth':True,'loops_unobtrusive':True,'no_distracting_vocals':True,'speech_dominant':True,'ducking_verified':True,'voice_id':'voice-v2','timeline_sha256':'c'*64}
quiet = {'mode':'none','media_sha256':'b'*64,'track_sha256':None,'full_mix_reviewed':True,'no_music_confirmed':True,'evidence':'fixture only'}
count=0
def case(name,errors,expected=None):
    global count
    assert (not errors if expected is None else any(expected in x for x in errors)),(name,errors)
    count+=1; print('PASS:',name)
def patch(x,**values):
    y=copy.deepcopy(x);y.update(values);return y
def qc(x=review,p=plan,r=report,prod=production,mode='video'): return check_music_review(x,p,r,prod,mode)
case('no-music plan',check_music_plan(none))
case('approved reuse plan',check_music_plan(plan))
case('missing explicit soundtrack decision',check_music_plan(None),'missing')
case('unapproved track',check_music_plan(patch(plan,track=patch(plan['track'],approved=False))),'not approved')
case('missing license evidence',check_music_plan(patch(plan,track=patch(plan['track'],rights_evidence=''))),'rights_evidence')
case('unjustified non-reuse',check_music_plan(patch(plan,track=patch(plan['track'],reused_existing=False))),'non-reuse')
case('unjustified vocal choice',check_music_plan(patch(plan,track=patch(plan['track'],instrumental=False))),'noninstrumental')
case('unjustified style deviation',check_music_plan(patch(plan,series_style_match=False)),'series style deviation')
case('missing ducking strategy',check_music_plan(patch(plan,ducking='')),'ducking strategy')
case('missing mix retiming',check_music_plan(patch(plan,retime_on_voice_or_edit_change=False)),'mix retiming')
case('valid music review metadata',qc())
case('valid silent-bed review metadata',qc(quiet,p=none))
case('unverified music absence',qc(patch(quiet,no_music_confirmed=False),p=none),'absence')
case('speech not dominant',qc(patch(review,speech_dominant=False)),'speech dominance')
case('ducking not verified',qc(patch(review,ducking_verified=False)),'ducking')
case('abrupt fades',qc(patch(review,fades_smooth=False)),'fades_smooth')
case('audible loop seam',qc(patch(review,loops_unobtrusive=False)),'loops_unobtrusive')
case('distracting vocals',qc(patch(review,no_distracting_vocals=False)),'no_distracting_vocals')
case('stale export',qc(patch(review,media_sha256='d'*64)),'stale mix media hash')
case('stale voice',qc(patch(review,voice_id='voice-v1')),'stale voice')
case('stale timeline',qc(patch(review,timeline_sha256='d'*64)),'stale timeline')
case('missing soundtrack source',qc(prod={'assets':[]}),'source asset not preserved')
case('speechless preview with music',qc(patch(review,speech_dominant=None,ducking_verified=None),r=patch(report,audio={'has_speech':False}),mode='preview'))
case('speechless video disallowed',qc(patch(review,speech_dominant=None,ducking_verified=None),r=patch(report,audio={'has_speech':False})),'speech checks can only')
with tempfile.TemporaryDirectory() as d:
    dest=Path(d)/'run';shutil.copytree(fixture,dest)
    p=dest/'experience-plan.json';x=json.loads(p.read_text());x.pop('music_plan');p.write_text(json.dumps(x));case('validator rejects missing soundtrack plan',validate(dest)[0],'Soundtrack plan missing')
print(f'All {count} soundtrack contract checks passed.')
