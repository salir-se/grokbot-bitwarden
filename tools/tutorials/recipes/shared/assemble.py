"""Assemble a fresh capture and whole measured narration clips in a prepared run."""
import array
import hashlib
import json
import math
import re
import subprocess
from pathlib import Path
from runtime import run_dir

root = run_dir()
film = json.loads((root / 'gbb-video-run.json').read_text())['film']
rows = json.loads((root / 'audio/measured.json').read_text())
approved = json.loads((root / 'scenes.json').read_text())
assert [(r['scene'], r['text']) for r in rows] == [(r['scene'], r['text']) for r in approved]
voice = {r['scene']: r for r in rows}
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
run = lambda args: subprocess.run(args, check=True, capture_output=True, text=True)


def probe(path):
    return json.loads(run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', str(path)]).stdout)


def stamp(seconds, sep=','):
    h, rest = divmod(round(seconds * 1000), 3600000)
    m, rest = divmod(rest, 60000)
    s, ms = divmod(rest, 1000)
    return f'{h:02}:{m:02}:{s:02}{sep}{ms:03}'


ceil = lambda x: math.ceil(x * 30 - 1e-8) / 30
first = film == 'ask-every-time'
demo = 'premium-app' if first else 'emergency'
marks = json.loads((root / f'.argo/{demo}/.timing.json').read_text())
source = root / f'.argo/{demo}/video.mp4'
source_duration = float(probe(source)['format']['duration'])
capture = json.loads((root / 'evidence' / ('capture-events.json' if first else 'capture-actions.json')).read_text())
assert capture['result'] == 'passed'
if not first:
    assert capture['trace'] == ['local-lock', 'account-reset-ack', 'old-binding-new-request-refused']
    assert len(rows) == len(marks) == 21
if first:
    browser = json.loads((root / 'evidence/browser-retiming.json').read_text())
    browser_start = 3 + ceil(voice['bridge-project']['duration_seconds'] + .85)
    app_start = browser_start + browser['duration_seconds']
    end = ceil(app_start + marks['close'] / 1000 + voice['close']['duration_seconds'] + 3.2)
    timeline = [
        {'scene_id': 'bridge-project', 'start_seconds': 3, 'end_seconds': browser_start},
        {'scene_id': 'bridge-setup', 'start_seconds': browser_start, 'end_seconds': app_start},
    ]
    ids = list(marks)
    for i, sid in enumerate(ids):
        timeline.append({'scene_id': sid, 'start_seconds': app_start + marks[sid] / 1000,
                         'end_seconds': app_start + marks[ids[i + 1]] / 1000 if i + 1 < len(ids) else end})
else:
    end = ceil(max(source_duration, marks[rows[-1]['scene']] / 1000 + rows[-1]['duration_seconds'] + 3.1))
    timeline = [{'scene_id': row['scene'], 'start_seconds': marks[row['scene']] / 1000,
                 'end_seconds': marks[rows[i + 1]['scene']] / 1000 if i + 1 < len(rows) else end}
                for i, row in enumerate(rows)]
assert [r['scene_id'] for r in timeline] == [r['scene'] for r in rows]
for row in timeline:
    clip = voice[row['scene_id']]
    source_audio = (root / clip['file']).resolve()
    assert source_audio.is_relative_to(root / 'audio')
    assert sha(source_audio) == clip['sha256']
    row.update(audio_seconds=clip['duration_seconds'], narration=clip['text'], audio_file=clip['file'],
               audio_sha256=clip['sha256'], voice_profile=clip.get('voice_profile'),
               hold_seconds=row['end_seconds'] - row['start_seconds'] - clip['duration_seconds'])
    assert row['hold_seconds'] >= -.001
    if row['scene_id'].startswith('milestone-'):
        assert row['hold_seconds'] >= 2.99

# Given: fresh measured clips and recorded Argo marks. When: silence fills UI holds.
# Then: each complete source PCM clip remains byte-identical at its recorded start.
sample_rate = 24000
mix = bytearray(round(end * sample_rate) * 4)
previous_end, placements = 0, []
for row in timeline:
    pcm = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(root / row['audio_file']), '-f', 'f32le', '-ac', '1', '-ar', str(sample_rate), '-'])
    offset = round(row['start_seconds'] * sample_rate) * 4
    assert offset >= previous_end
    assert abs(len(pcm) / 4 / sample_rate - row['audio_seconds']) < .0001
    mix[offset:offset + len(pcm)] = pcm
    previous_end = offset + len(pcm)
    assert bytes(mix[offset:offset + len(pcm)]) == pcm
    placements.append({'scene': row['scene_id'], 'start_sample': offset // 4, 'pcm_sha256': hashlib.sha256(pcm).hexdigest(), 'exact': True})
raw = root / 'audio/narration-full.f32'
raw.write_bytes(mix)
narration = root / 'production/narration-final.wav'
audio_filter = [] if first else ['-af', 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000']
run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(sample_rate), '-ac', '1', '-i', str(raw), *audio_filter, '-c:a', 'pcm_f32le', str(narration)])
run(['ffmpeg', '-v', 'error', '-y', '-i', str(narration), '-c:a', 'libmp3lame', '-b:a', '192k', str(root / 'production/narration-final.mp3')])
plan = json.loads((root / 'caption-plan.json').read_text())['by_scene']
cues = [(row['start_seconds'] + cue['start'], row['start_seconds'] + cue['end'], cue['text'])
        for row in timeline for cue in plan[row['scene_id']]]
assert all(b - a >= .999 for a, b, _ in cues)
assert all(cues[i + 1][0] >= cues[i][1] - .001 for i in range(len(cues) - 1))
assert ' '.join(' '.join(t.split()) for _, _, t in cues) == ' '.join(' '.join(r['text'] for r in rows).split())
(root / 'captions.srt').write_text('\n\n'.join(f'{i}\n{stamp(a)} --> {stamp(b)}\n{t}' for i, (a, b, t) in enumerate(cues, 1)) + '\n')
(root / 'captions.vtt').write_text('WEBVTT\n\n' + '\n\n'.join(f'{stamp(a,".")} --> {stamp(b,".")}\n{t}' for a, b, t in cues) + '\n')
(root / 'production/transcript.txt').write_text('\n\n'.join(row['text'] for row in rows if row['text']) + '\n')
target = root / 'production' / ('ask-me-every-time.mp4' if first else 'emergency-reaction.mp4')
if first:
    app_length = end - app_start
    graph = ';'.join([
        f'[0:v]trim=duration={browser_start},setpts=PTS-STARTPTS,fps=30,setsar=1,format=yuv420p[concept]',
        '[3:v]split=2[b1raw][b2raw]',
        f'[b1raw]trim=duration={browser["duration_seconds"]},setpts=PTS-STARTPTS[b1]',
        f'[b2raw]trim=duration={app_length},setpts=PTS-STARTPTS[b2]',
        f'[1:v]trim=duration={browser["duration_seconds"]},setpts=PTS-STARTPTS,fps=30,scale=972:1728[web]',
        '[b1][web]overlay=54:96:shortest=1,setsar=1,format=yuv420p[setup]',
        f'[2:v]setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration={app_length},trim=duration={app_length},fps=30,scale=972:1728[page]',
        '[b2][page]overlay=54:96:shortest=1,setsar=1,format=yuv420p[app]',
        '[concept][setup][app]concat=n=3:v=1:a=0[v]',
    ])
    command = ['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', str(browser_start), '-threads', '1', '-i', str(root / 'assets/ask-branding.png'), '-threads', '2', '-i', str(root / 'browser-retimed.mp4'), '-threads', '2', '-i', str(source), '-loop', '1', '-framerate', '30', '-t', str(max(app_length, browser['duration_seconds'])), '-threads', '1', '-i', str(root / 'assets/device-background.png'), '-i', str(narration), '-i', str(root / 'captions.srt'), '-filter_complex_threads', '2', '-filter_complex', graph, '-map', '[v]', '-map', '4:a:0', '-map', '5:0', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'default']
else:
    chapters = [('Concept and setup', 0, marks['urgent']), ('Stop the bleeding', marks['urgent'], marks['log-bridge']), ('Control the impact', marks['log-bridge'], marks['next']), ('Know your next move', marks['next'], round(end * 1000))]
    (root / 'chapters.ffmeta').write_text(';FFMETADATA1\n' + ''.join(f'[CHAPTER]\nTIMEBASE=1/1000\nSTART={a}\nEND={b}\ntitle={title}\n' for title, a, b in chapters))
    command = ['ffmpeg', '-v', 'error', '-y', '-threads', '2', '-i', str(source), '-i', str(narration), '-f', 'ffmetadata', '-i', str(root / 'chapters.ffmeta'), '-filter_threads', '2', '-vf', f'tpad=stop_mode=clone:stop_duration=5,trim=duration={end},fps=30,scale=1080:1920:flags=lanczos,setsar=1', '-map', '0:v:0', '-map', '1:a:0', '-map_metadata', '2', '-map_chapters', '2']
run(command + ['-t', str(end), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-threads', '2', '-c:a', 'aac', '-ar', '48000', '-b:a', '192k', '-movflags', '+faststart', str(target)])
media = probe(target)
assert abs(float(media['format']['duration']) - end) < .1
assert {s['codec_type'] for s in media['streams']} >= {'video', 'audio'}
assert ('subtitle' in {s['codec_type'] for s in media['streams']}) == first
scan = run(['ffmpeg', '-hide_banner', '-nostats', '-threads', '2', '-i', str(target), '-vf', 'blackdetect=d=0:pix_th=0.02:pic_th=0.98', '-progress', 'pipe:1', '-f', 'null', '-'])
black = [line for line in scan.stderr.splitlines() if 'black_start:' in line]
assert not black
frames = int(re.findall(r'^frame=(\d+)$', scan.stdout, re.M)[-1])
(root / 'production/media-probe.json').write_text(json.dumps(media, indent=2) + '\n')
(root / 'production-script.json').write_text(json.dumps({'duration_seconds': end, 'timeline': timeline, 'caption_count': len(cues)}, indent=2) + '\n')
(root / 'evidence/audio-placement.json').write_text(json.dumps({'all_exact_before_normalization': True, 'normalization': 'none' if first else '-16 LUFS/-1.5 dBTP settings, not measured listening results', 'placements': placements}, indent=2) + '\n')
receipt = {'status': 'needs_review', 'video': str(target.relative_to(root)), 'sha256': sha(target), 'duration_seconds': float(media['format']['duration']), 'caption_count': len(cues), 'embedded_subtitle_track': first, 'captions_burned_in': not first, 'decoded_frames': frames, 'black_events': black, 'full_decode': 'passed', 'actual_listening': 'not_tested', 'normal_speed_playback': 'not_tested', 'independent_review': 'pending', 'real_vault': False, 'physical_push_receipt': False, 'website_sign_in_proved': False, 'external_upload': False}
(root / 'run-evidence.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps(receipt))
