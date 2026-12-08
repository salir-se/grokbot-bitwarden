"""Fresh source-hash-bound captions/actions; only idle browser holds are retimed."""
from pathlib import Path
import difflib
import hashlib
import json
import math
import subprocess
from runtime import run_dir

root = run_dir()
film = json.loads((root / 'gbb-video-run.json').read_text())['film']
rows = json.loads((root / 'audio/measured.json').read_text())
scenes = json.loads((root / 'scenes.json').read_text())
assert [(r['scene'], r['text']) for r in rows] == [(r['scene'], r['text']) for r in scenes]
texts = json.loads((root / 'caption-text-groups.json').read_text())['by_scene']
voices = {r['scene']: r for r in rows}
maps = {}


def norm(text):
    return ''.join(c for c in text.lower() if c.isalnum())


def alignment(row):
    source = (root / row['file']).resolve()
    assert source.is_relative_to(root / 'audio')
    assert hashlib.sha256(source.read_bytes()).hexdigest() == row['sha256']
    words = json.loads((root / 'timing' / (row['scene'] + '.words.json')).read_text())
    assert words['source_sha256'] == row['sha256']
    spoken, spans = '', []
    for word in words['words']:
        recognized = word['text'].lower()
        # Whisper commonly writes the spoken public domain as separate .SALIR/.1 tokens.
        if recognized.startswith('.') and len(recognized) > 1:
            recognized = 'dot' + recognized[1:]
        for number, spoken_number in [('1', 'one'), ('2', 'two'), ('3', 'three')]:
            recognized = recognized.replace(number, spoken_number)
        text = norm(recognized)
        spoken += text
        spans.extend([(word['start'], word['end'])] * len(text))
    canonical, mapping = norm(row['text']), {}
    for block in difflib.SequenceMatcher(None, canonical, spoken, autojunk=False).get_matching_blocks():
        for k in range(block.size):
            mapping[block.a + k] = block.b + k
    coverage = len(mapping) / len(canonical)
    assert coverage > .8, ('VIDEO_ASR_MATCH_LOW', row['scene'], coverage)
    maps[row['scene']] = (canonical, mapping, spans)
    return coverage


def phrase(scene, label):
    canonical, mapping, spans = maps[scene]
    query = norm(label)
    start = canonical.index(query)
    positions = [mapping[x] for x in range(start, start + len(query)) if x in mapping]
    assert len(positions) / len(query) > .65, ('VIDEO_ACTION_ANCHOR_UNCLEAR', scene, label)
    return spans[min(positions)][0], spans[max(positions)][1]


captions, checks = {}, []
for row in rows:
    sid = row['scene']
    if not row['text']:
        captions[sid] = []
        continue
    coverage = alignment(row)
    chunks = texts[sid].copy()
    # Avoid a flash tail while retaining the complete canonical wording.
    if film == 'ask-every-time' and len(chunks) > 1 and len(chunks[-1].split()) <= 3:
        prior, tail = chunks[-2].splitlines(), chunks[-1].splitlines()
        if len(prior) == 2 and len(tail) == 1:
            chunks[-2], chunks[-1] = prior[0], prior[1] + '\n' + tail[0]
    assert ' '.join(x.replace('\n', ' ') for x in chunks) == row['text']
    canonical, mapping, spans = maps[sid]
    raw, cursor = [], 0
    for text in chunks:
        length = len(norm(text))
        positions = [mapping[x] for x in range(cursor, cursor + length) if x in mapping]
        assert positions
        raw.append((spans[min(positions)][0], spans[max(positions)][1]))
        cursor += length
    duration, count = row['duration_seconds'], len(chunks)
    assert duration >= count, ('VIDEO_CAPTION_PACE_TOO_FAST', sid)
    bounds = [0]
    for i in range(1, count):
        desired = (raw[i - 1][1] + raw[i][0]) / 2
        bounds.append(max(bounds[-1] + 1, min(desired, duration - (count - i))))
    bounds.append(duration)
    captions[sid] = [{'start': bounds[i], 'end': bounds[i + 1], 'text': text} for i, text in enumerate(chunks)]
    limit = 42 if film == 'ask-every-time' else 40
    assert all(len(c['text'].splitlines()) <= 2 and all(len(line) <= limit for line in c['text'].splitlines()) for c in captions[sid])
    checks.append({'scene': sid, 'source_sha256': row['sha256'], 'canonical_character_coverage': coverage})

(root / 'caption-plan.json').write_text(json.dumps({'canonical_text_preserved': True, 'timing': 'Fresh offline ASR character matching, approximate; not phonetic alignment or listening', 'by_scene': captions}, indent=2) + '\n')
if film == 'ask-every-time':
    cues = {
        'bridge-notifications': {'show_notifications': phrase('bridge-notifications', 'notifications are enabled')[1] + .25, 'return_source': phrase('bridge-notifications', 'Notifications bring you back')[0]},
        'navigate': {'scroll': phrase('navigate', 'Access settings')[1] + .25},
        'request': {'arrive': phrase('request', 'Docker Hub')[1] + .25},
        'review': {'open': phrase('review', 'sample notification')[1] + .25},
        'allow': {'approve': phrase('allow', 'Allow fill')[1] + .25},
        'separate': {'arrive': phrase('separate', 'one-time code')[1] + .25, 'open': phrase('separate', 'sample notification')[1] + .25},
        'deny': {'deny': phrase('deny', 'Deny')[1] + .25},
    }
    for sid, events in cues.items():
        assert max(events.values()) < voices[sid]['duration_seconds']
    (root / 'capture-cues.json').write_text(json.dumps(cues, indent=2) + '\n')
else:
    actions = {
        'locate_focus': phrase('locate', 'Bitwarden connected card')[0],
        'disconnect': max(phrase('locate', 'Disconnect')[0], phrase('locate', 'Disconnect')[1] - .2),
        'log_focus': max(0, phrase('log-instructions', 'Your access log')[0] - .7),
        'download': max(phrase('log-instructions', 'Download access log')[0], phrase('log-instructions', 'Download access log')[1] - .2),
        'settings': phrase('recovery', 'Access settings')[0],
        'expand': phrase('recovery', 'When Grok Bot should ask')[1],
        'ask': max(phrase('recovery', 'Ask me every time')[0], phrase('recovery', 'Ask me every time')[1] - .2),
    }

# Original public Chrome clip: preserve all native focus/type/Enter/load/click/scroll motion.
source = root / 'assets/website-browser-10s.mp4'
source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
assert source_hash == 'f9346832fea6d705392dbe3e2071eb95c3eba81fbc287e08554ccce33fe7740a'
ceil = lambda x: math.ceil(x * 30 - 1e-8) / 30
open_end = phrase('bridge-setup', 'open')[1]
domain_end = phrase('bridge-setup', 'gbb dot salir dot one')[1]
prompt_end = phrase('bridge-setup', 'Get the setup prompt')[1]
margin = .25
focus, enter, click, proof = 1.122793151, 2.608868963, 5.656, 6.869
A = ceil(open_end + margin - (focus - 1))
C = max(.2, ceil(domain_end + margin - (enter - 2.5)) - (A + 1))
D = A + 1 + C + .5
E = max(.2, ceil(prompt_end + margin - (click - 5.4)) - D)
F = D + E
if film == 'ask-every-time':
    end = ceil(max(voices['bridge-setup']['duration_seconds'] + 1.2, F + proof - 5.4 + 3))
else:
    end = ceil(phrase('bridge-setup', 'return to your own access page')[1] + .35)
G = end - (F + 1.5)
assert G > 0, 'VIDEO_SETUP_RETURN_TOO_EARLY'
segments = [(0, 1, A), (1, 2, 1), (2, 2.5, C), (2.5, 3, .5), (3, 5.4, E), (5.4, 6.9, 1.5), (6.9, 10, G)]
filters = ['[0:v]split=7' + ''.join(f'[s{i}]' for i in range(7))]
timeline, start = [], 0
for i, (lo, hi, length) in enumerate(segments):
    selected_end = min(hi, lo + length)
    filters.append(f'[s{i}]trim=start={lo}:end={selected_end},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration={max(0,length-(hi-lo))},trim=duration={length},fps=30,setsar=1[v{i}]')
    timeline.append({'source': [lo, selected_end], 'edited': [start, start + length], 'native_action_speed': 1})
    start += length
filters.append(''.join(f'[v{i}]' for i in range(7)) + 'concat=n=7:v=1:a=0[v]')
target = root / ('browser-retimed.mp4' if film == 'ask-every-time' else 'assets/setup-retimed.mp4')
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-threads', '2', '-i', str(source), '-filter_complex_threads', '2', '-filter_complex', ';'.join(filters), '-map', '[v]', '-an', '-t', str(end), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-threads', '2', str(target)], check=True)
events = {'focus': A + focus - 1, 'enter': A + 1 + C + enter - 2.5, 'setup_click': F + click - 5.4, 'proof_ready': F + proof - 5.4}
receipt = {'source': 'assets/website-browser-10s.mp4', 'source_sha256': source_hash, 'duration_seconds': end, 'events': events, 'segments': timeline, 'scope': 'Only idle holds retimed; public guide is a reused recording, not a new pairing', 'word_anchor_source': 'timing/bridge-setup.words.json'}
name = 'browser-retiming.json' if film == 'ask-every-time' else 'setup-retiming.json'
(root / 'evidence' / name).write_text(json.dumps(receipt, indent=2) + '\n')
if film == 'emergency-reaction':
    actions['setup_return'] = end + .02
    (root / 'action-plan.json').write_text(json.dumps(actions, indent=2) + '\n')
(root / 'evidence/caption-alignment.json').write_text(json.dumps({'caption_count': sum(map(len, captions.values())), 'minimum_cue_seconds': min(c['end'] - c['start'] for group in captions.values() for c in group), 'scenes': checks, 'actual_listening': 'not_tested'}, indent=2) + '\n')
