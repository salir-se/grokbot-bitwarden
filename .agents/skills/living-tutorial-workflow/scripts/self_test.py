#!/usr/bin/env python3
"""Smoke-test structural validation against the synthetic fixture and intentional faults."""
import json
import shutil
import tempfile
from pathlib import Path
from validate_run import ROOT, validate

FIXTURE = ROOT/'assets/examples/synthetic-run'

def patch(folder,name,fn):
    path=folder/name
    data=json.loads(path.read_text())
    fn(data)
    path.write_text(json.dumps(data,indent=2))

def case(label,mutator,expected):
    with tempfile.TemporaryDirectory() as tmp:
        folder=Path(tmp)/'run'
        shutil.copytree(FIXTURE,folder)
        mutator(folder)
        errors,_=validate(folder)
        assert any(expected in e for e in errors), (label,errors)
        print('PASS:',label)

errors,_=validate(FIXTURE)
assert not errors,errors
print('PASS: valid synthetic fixture')
case('unknown evidence reference',lambda d:patch(d,'feature-facts.json',lambda x:x['claims'][0]['evidence_ids'].append('MISSING')),'unknown reference MISSING')
case('unsupported claim in script',lambda d:patch(d,'feature-facts.json',lambda x:x['claims'][0].update(status='hypothesis')),'unsupported factual claim')
case('unclosed promise',lambda d:patch(d,'scene-graph.json',lambda x:x['scenes'][2].update(closes=[])),'Not all declared promises')
case('invalid dependency',lambda d:patch(d,'scene-graph.json',lambda x:x['scenes'][0]['depends_on'].append('SC04')),'dependencies: unknown reference')
case('cue after reveal',lambda d:patch(d,'production-script.json',lambda x:x['timeline'][2].update(cue_at=40,event_at=36)),'cue must precede')
case('hold outside scene',lambda d:patch(d,'production-script.json',lambda x:x['timeline'][2].update(hold_seconds=99)),'hold extends beyond')
case('blocking gate failed',lambda d:patch(d,'validation-report.json',lambda x:x['gates'][0].update(status='fail')),'blocking gate not passed')
case('unresolved finding',lambda d:patch(d,'validation-report.json',lambda x:x['findings'][0].update(status='open')),'Unresolved blocking finding')
case('false video readiness',lambda d:patch(d,'run.json',lambda x:x.update(mode='video',status='video_ready')),'Missing artifact: production-report.json')
case('missing stage artifact',lambda d:(d/'audio-script.json').unlink(),'Missing artifact: audio-script.json')
case('duplicate scene',lambda d:patch(d,'scene-graph.json',lambda x:x['scenes'].append(x['scenes'][0])),'duplicate SC01')
case('unregistered technique',lambda d:patch(d,'technique-plan.json',lambda x:x['scenes'][0]['selected'].append('invented_technique')),'unknown reference invented_technique')
print('All 13 smoke tests passed.')
