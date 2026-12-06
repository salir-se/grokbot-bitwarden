#!/usr/bin/env python3
"""Structural and cross-reference checks; not an editorial or factual verifier."""
import argparse
import hashlib
import json
import sys
from pathlib import Path
from field_contracts import check_experience, check_render
from music_contracts import check_music_plan, check_music_review

ROOT = Path(__file__).resolve().parents[1]
STAGES = {
    '01': ['feature-facts.json', 'evidence.json', 'capabilities.json', 'reference-environment.json'],
    '02': ['audience-profile.json', 'production-profile.json'], '03': ['value-map.json'],
    '04': ['distribution-brief.json'], '05': ['emotional-design.json'],
    '06': ['story-candidates.json'], '07': ['creative-brief.json'],
    '08': ['narrative-contract.json'], '09': ['scene-graph.json'],
    '10': ['technique-plan.json'], '11': ['audio-script.json'],
    '12': ['visual-storyboard.json'],
    '13': ['production-script.json', 'capture-plan.json', 'distribution-package.json', 'experience-plan.json'],
    '14': ['validation-report.json'],
    '15': ['diversity-review.json', 'creative-fingerprint.json'],
    '16': ['feedback-analysis.json'],
}
SCHEMAS = {'run.json':'run', 'feature-facts.json':'feature', 'evidence.json':'evidence',
           'story-candidates.json':'story', 'narrative-contract.json':'narrative',
           'scene-graph.json':'scene', 'technique-plan.json':'technique',
           'audio-script.json':'audio', 'visual-storyboard.json':'visual',
           'production-script.json':'script', 'validation-report.json':'review',
           'production-report.json':'production-report'}
READY = {'script_ready','preview_ready','video_ready'}


def validate(run_dir):
    errors, warnings = [], []
    d = Path(run_dir).resolve()
    data = {}
    def err(msg): errors.append(msg)
    def load(name, required=False):
        if name in data: return data[name]
        path = (d / name).resolve()
        if not path.is_relative_to(d):
            err(f'Path escapes run directory: {name}'); return {}
        if not path.is_file():
            if required: err(f'Missing artifact: {name}')
            return {}
        try:
            value = json.loads(path.read_text(encoding='utf-8'))
            if not isinstance(value, dict): raise ValueError('expected JSON object')
            data[name] = value
            return value
        except (OSError, ValueError) as ex:
            err(f'{name}: {ex}'); return {}
    def index(rows, key, label):
        result = {}
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get(key), str) or not row[key]:
                err(f'{label}: missing/invalid {key}'); continue
            if row[key] in result: err(f'{label}: duplicate {row[key]}')
            result[row[key]] = row
        return result
    def refs(values, known, label):
        for value in values:
            if value not in known: err(f'{label}: unknown reference {value}')
    manifest = load('run.json', True)
    state, mode = manifest.get('status'), manifest.get('mode')
    ready = state in READY
    if state not in READY | {'in_progress','blocked','needs_review'}: err('Invalid run status')
    if mode not in {'script','preview','video'}: err('Invalid mode')
    if ready and state != f'{mode}_ready': err('Ready status does not match requested mode')
    if ready and manifest.get('blockers'): err('Ready run contains blockers')
    if state == 'blocked' and not manifest.get('blockers'): err('Blocked run has no blocker description')
    stages = index(manifest.get('stages', []), 'id', 'stages')
    if set(stages) != set(STAGES): err('Manifest must declare all 16 stages exactly once')
    for sid, names in STAGES.items():
        stage = stages.get(sid, {})
        if stage.get('status') not in {'pending','in_progress','passed','blocked','deferred'}:
            err(f'Stage {sid}: invalid status')
        if ready and sid != '16' and stage.get('status') != 'passed': err(f'Stage {sid} not passed')
        if stage.get('status') == 'passed':
            for name in names:
                if name not in stage.get('artifacts', []): err(f'Stage {sid}: artifact not registered: {name}')
                load(name, True)
        for name in stage.get('artifacts', []): load(name, True)
    load('decision-log.json', ready)
    if ready and mode in {'preview','video'}:
        load('production-report.json', True)
        load('render-review.json', True)
    for name in SCHEMAS: load(name)
    try:
        from jsonschema import Draft202012Validator
    except ImportError:
        warnings.append('jsonschema unavailable: full schema checks skipped; built-in checks still ran.')
    else:
        for name, schema_id in SCHEMAS.items():
            if name not in data: continue
            schema = json.loads((ROOT/'assets/schemas'/f'{schema_id}.schema.json').read_text())
            for issue in Draft202012Validator(schema).iter_errors(data[name]):
                err(f'{name} {list(issue.path)}: {issue.message}')
    if errors: return errors, warnings
    ledger = index(data.get('evidence.json',{}).get('records',[]), 'id','evidence')
    claims = index(data.get('feature-facts.json',{}).get('claims',[]),'id','claims')
    for cid, claim in claims.items():
        ids = claim.get('evidence_ids',[]); refs(ids,ledger,cid)
        if claim.get('status') == 'supported' and not any(ledger.get(i,{}).get('kind') in {'observed','documented'} for i in ids):
            err(f'{cid}: supported claim lacks documented/observed evidence')
    candidates = index(data.get('story-candidates.json',{}).get('candidates',[]),'id','candidates')
    pattern_ids = {p['id'] for p in json.loads((ROOT/'references/libraries/narrative-patterns.json').read_text())}
    tech_ids = {p['id'] for p in json.loads((ROOT/'references/libraries/storytelling-techniques.json').read_text())}
    for cid,c in candidates.items():
        refs(c.get('evidence_ids',[]),ledger,cid)
        # A novel pattern is allowed if explicitly declared and explained.
        if c.get('pattern') not in pattern_ids and not c.get('pattern_rationale'): err(f'{cid}: unknown pattern without rationale')
    creative = data.get('creative-brief.json',{})
    if creative: refs([creative.get('selected_id')],candidates,'selected story')
    narr = data.get('narrative-contract.json',{})
    promises = index(narr.get('promises',[]),'id','promises')
    graph = data.get('scene-graph.json',{})
    scenes = index(graph.get('scenes',[]),'id','scenes')
    order = graph.get('order',[])
    if graph and (len(order)!=len(set(order)) or set(order)!=set(scenes)): err('Scene order must contain every scene once')
    introduced, open_ids, closed_ids = set(), set(), set()
    for sid in order:
        scene = scenes.get(sid,{})
        refs(scene.get('depends_on',[]),introduced,f'{sid} dependencies')
        refs(scene.get('claim_ids',[]),claims,f'{sid} claims')
        for pid in scene.get('opens',[]):
            refs([pid],promises,f'{sid} opens')
            if pid in open_ids or pid in closed_ids: err(f'{sid}: promise {pid} opened twice')
            open_ids.add(pid)
        for pid in scene.get('closes',[]):
            if pid not in open_ids: err(f'{sid}: closing unopened promise {pid}')
            else: open_ids.remove(pid)
            closed_ids.add(pid)
        introduced.add(sid)
    if ready and (open_ids or set(promises)!=closed_ids): err('Not all declared promises were opened and closed')
    plans={}
    for name in ('technique-plan.json','audio-script.json','visual-storyboard.json'):
        if name not in data: continue
        rows=index(data[name].get('scenes',[]),'scene_id',name); plans[name]=rows
        refs(rows,scenes,name)
        if ready and set(rows)!=set(scenes): err(f'{name}: incomplete scene coverage')
        for sid,row in rows.items():
            if name=='technique-plan.json': refs(row.get('selected',[]),tech_ids,f'{sid} techniques')
            if name=='visual-storyboard.json': refs(row.get('evidence_ids',[]),ledger,f'{sid} visuals')
    script=data.get('production-script.json',{})
    timeline=script.get('timeline',[])
    if script and [s.get('scene_id') for s in timeline]!=order: err('Timeline order differs from scene graph')
    last=0
    for row in timeline:
        sid=row.get('scene_id'); start,end=row.get('start'),row.get('end')
        if not isinstance(start,(int,float)) or not isinstance(end,(int,float)) or end<=start:
            err(f'{sid}: invalid timeline interval'); continue
        if abs(start-last)>0.05: err(f'{sid}: unexpected gap or overlap in timeline')
        last=end
        cue,event,hold=row.get('cue_at'),row.get('event_at'),row.get('hold_seconds',0)
        if cue is not None and (event is None or not start<=cue<event<=end): err(f'{sid}: cue must precede visual event in scene')
        if event is not None and not start<=event<=end: err(f'{sid}: event outside interval')
        if event is not None and event+hold>end+0.05: err(f'{sid}: visual hold extends beyond scene')
        refs(row.get('claim_ids',[]),claims,f'{sid} timeline claims')
        refs(row.get('evidence_ids',[]),ledger,f'{sid} timeline evidence')
        refs(row.get('technique_ids',[]),tech_ids,f'{sid} timeline techniques')
        for cid in row.get('claim_ids',[]):
            cl=claims.get(cid,{})
            if cl.get('status')!='supported': err(f'{sid}: unsupported factual claim {cid}')
            if not set(cl.get('evidence_ids',[])).intersection(row.get('evidence_ids',[])): err(f'{sid}: missing supporting evidence link for {cid}')
        if set(row.get('claim_ids',[]))!=set(scenes.get(sid,{}).get('claim_ids',[])): err(f'{sid}: claim links differ from scene graph')
        ap=plans.get('audio-script.json',{}).get(sid,{})
        if ap and row.get('narration')!=ap.get('narration'): err(f'{sid}: narration differs from audio script')
        tp=plans.get('technique-plan.json',{}).get(sid,{})
        if tp and set(row.get('technique_ids',[]))!=set(tp.get('selected',[])): err(f'{sid}: techniques differ from plan')
        if 'visual_attention_trigger' in row.get('technique_ids',[]) and cue is None: err(f'{sid}: missing visual attention cue')
    if script and abs(last-script.get('duration_seconds',0))>0.05: err('Timeline duration mismatch')
    if ready:
        errors.extend(check_experience(data.get('experience-plan.json',{}), data.get('production-profile.json',{}), data.get('reference-environment.json',{}), order, timeline, ledger, manifest.get('synthetic',False)))
        errors.extend(check_music_plan(data.get('experience-plan.json',{}).get('music_plan')))
    gate_config=json.loads((ROOT/'references/validation/quality-gates.json').read_text())
    def check_gates(report, kind):
        rows=index(report.get('gates',[]),'id',kind+' gates')
        for gate in gate_config[kind]:
            row=rows.get(gate['id'],{}); status=row.get('status')
            na=gate.get('allow_na') and (kind=='script' or mode=='preview')
            if ready and not (status=='pass' or (na and status=='not_applicable' and row.get('evidence'))): err(f'{gate["id"]}: blocking gate not passed')
            if row and not row.get('evidence'): err(f'{gate["id"]}: missing rationale/evidence')
    review=data.get('validation-report.json',{})
    if review: check_gates(review,'script')
    if ready:
        for finding in review.get('findings',[]):
            if finding.get('blocking') and finding.get('status')!='resolved': err(f'Unresolved blocking finding: {finding.get("id")}')
    production=data.get('production-report.json',{})
    if production:
        if production.get('mode')!=mode: err('Production report mode mismatch')
        if ready and production.get('blockers'): err('Production blockers present')
        check_gates(production,'production')
        roles=set()
        for asset in production.get('assets',[]):
            path=(d/asset.get('path','')).resolve()
            if not path.is_relative_to(d) or not path.is_file() or path.stat().st_size==0:
                err(f'Invalid/missing/empty production asset: {asset.get("path")}'); continue
            h=hashlib.sha256()
            with path.open('rb') as fh:
                for chunk in iter(lambda:fh.read(1024*1024),b''): h.update(chunk)
            if h.hexdigest()!=asset.get('sha256'): err(f'Asset hash mismatch: {asset.get("path")}')
            roles.add(asset.get('role'))
        if ready and mode=='video' and not {'final_video','captions','transcript','editable_timeline'}.issubset(roles): err('Video mode lacks required final asset roles')
        if ready and mode=='preview' and 'preview_video' not in roles: err('Preview mode lacks preview video')
        if ready:
            report = data.get('render-review.json',{})
            errors.extend(check_render(report, production, mode, order, d))
            errors.extend(check_music_review(report.get('music_review'), data.get('experience-plan.json',{}).get('music_plan'), report, production, mode))
    if ready and manifest.get('synthetic'): warnings.append('Synthetic fixture: no real product evidence or audience validation.')
    if not ready: warnings.append('Run is not ready; structural success is not a completion claim.')
    warnings.append('Mechanical checks do not verify factual truth, media playback, artistic quality, or audience response.')
    return errors,warnings


def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('run_directory'); args=p.parse_args()
    try: errors,warnings=validate(args.run_directory)
    except (TypeError,KeyError,ValueError,AttributeError) as exc:
        errors,warnings=[f'Malformed artifact: {exc}'],[]
    print(json.dumps({'valid':not errors,'errors':errors,'warnings':warnings},indent=2))
    return int(bool(errors))

if __name__=='__main__': sys.exit(main())
