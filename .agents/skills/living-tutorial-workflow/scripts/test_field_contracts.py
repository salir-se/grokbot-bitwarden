#!/usr/bin/env python3
"""Regression tests with synthetic metadata; no actual product or video review claimed."""
import copy
import json
from pathlib import Path
from field_contracts import check_experience, check_render
from validate_run import ROOT, validate
import tempfile, shutil

fixture=ROOT/'assets/examples/synthetic-run'
def read(n): return json.loads((fixture/n).read_text())
plan=read('experience-plan.json'); profile=read('production-profile.json'); env=read('reference-environment.json'); graph=read('scene-graph.json'); order=graph['order']; timeline=read('production-script.json')['timeline']; ledger={e['id']:e for e in read('evidence.json')['records']}
def exp(p=plan, pr=profile, e=env): return check_experience(p,pr,e,order,timeline,ledger,True)
def test(name, fn, expected):
    errors=fn(); assert any(expected in x for x in errors),(name,errors); print('PASS:',name)
def change(obj,fn):
    x=copy.deepcopy(obj);fn(x);return x
assert not exp(),exp(); print('PASS: valid planned experience fixture')
test('navigation gap',lambda: exp(change(plan,lambda p:p['navigation'][1].update(entry_state='unshown_admin'))),'navigation gap')
test('missing intermediate action',lambda: exp(change(plan,lambda p:p['navigation'][1]['actions'].pop(0))),'navigation action gap')
test('missing branch return',lambda:exp(change(plan,lambda p:p['optional_branches'].append({'explanation_scene_id':'SC01','entry_scene_id':'SC02','return_scene_id':'missing','why':'optional','when_required':'never','when_skippable':'always','return_state':'quiet_hours_saved'}))),'missing explanation, entry or return')
test('unjustified milestone omission',lambda:exp(change(plan,lambda p:p.update(milestone_exception=None))),'requires rationale')
test('incorrect milestone number',lambda:exp(change(plan,lambda p:p['milestones'].append({'number':2,'scene_id':'SC03','achievement':'a','proof':'b','evidence_ids':['E2'],'spoken_confirmation':'not spoken','style':'bronze'}))),'Milestone numbers')
test('milestone not spoken',lambda:exp(change(plan,lambda p:p['milestones'].append({'number':1,'scene_id':'SC03','achievement':'a','proof':'b','evidence_ids':['E2'],'spoken_confirmation':'not spoken','style':'bronze'}))),'spoken confirmation not in')
test('unknown environment evidence',lambda:exp(e=change(env,lambda e:e.update(evidence_ids=['BAD']))),'unknown evidence')
test('automatic publishing policy',lambda:exp(change(plan,lambda p:p['review_policy'].update(publication='automatic'))),'nonautomatic')
test('voice retiming plan omitted',lambda:exp(change(plan,lambda p:p['voice_plan'].update(retime_on_voice_change=False))),'retiming')
# Deliberately fake metadata fixture to exercise the verifier only, never actual media proof.
prod={'assets':[{'role':'final_video','path':'movie.mp4','sha256':'a'*64},{'role':'editable_timeline','path':'timeline.json','sha256':'b'*64},{'role':'captions','path':'captions.vtt','sha256':'c'*64}]}
render={'media_path':'movie.mp4','media_sha256':'a'*64,'reviewer':'synthetic checker','frame_scan':{'method':'fixture metadata','decoded_frames':120,'analyzed_frames':120,'flags_reviewed':True},'boundary_scene_ids':order,'full_playback':{'completed':True,'speed':1,'evidence':'fixture only'},'audio':{'has_speech':True,'independent_review':True,'voice_id':'voice-v2','timing_voice_id':'voice-v2','timeline_sha256':'b'*64,'caption_sha256':'c'*64,'evidence':'fixture only'},'revision':{'number':2,'changed_scene_ids':['SC02'],'rechecked_scene_ids':['SC01','SC02','SC03']},'handoff':{'status':'reviewed','path_verified':True,'publication_authorized':False},'findings':[]}
def qc(x=render): return check_render(x,prod,'video',order,fixture)
assert not qc(),qc();print('PASS: structurally valid synthetic review metadata (no media reviewed)')
test('stale export review',lambda:qc(change(render,lambda r:r.update(media_sha256='d'*64))),'does not match delivered media')
test('partial frame scan',lambda:qc(change(render,lambda r:r['frame_scan'].update(analyzed_frames=119))),'coverage incomplete')
test('missing boundary',lambda:qc(change(render,lambda r:r.update(boundary_scene_ids=order[:-1]))),'boundary inspection incomplete')
test('missing playback',lambda:qc(change(render,lambda r:r['full_playback'].update(completed=False))),'playback not recorded')
test('stale voice timing',lambda:qc(change(render,lambda r:r['audio'].update(timing_voice_id='voice-v1'))),'without timeline retiming')
test('stale captions',lambda:qc(change(render,lambda r:r['audio'].update(caption_sha256='d'*64))),'caption_sha256 does not match')
test('adjacent scene not rechecked',lambda:qc(change(render,lambda r:r['revision'].update(rechecked_scene_ids=['SC02']))),'adjacent scene not rechecked')
test('approval leakage',lambda:qc(change(render,lambda r:r['handoff'].update(publication_authorized=True))),'publication is external')
with tempfile.TemporaryDirectory() as d:
    dest=Path(d)/'run';shutil.copytree(fixture,dest);(dest/'experience-plan.json').unlink();test('missing field contract',lambda:validate(dest)[0],'Missing artifact: experience-plan.json')
print('All 20 field-contract tests passed.')
