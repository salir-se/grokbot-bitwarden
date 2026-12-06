"""Soundtrack metadata checks; do not measure, listen to, or license actual music."""
import re


def _filled(v):
    return isinstance(v, str) and bool(v.strip())


def _hash(v):
    return isinstance(v, str) and bool(re.fullmatch(r'[a-f0-9]{64}', v))


def check_music_plan(plan):
    errors = []
    def need(ok, msg):
        if not ok: errors.append('Soundtrack plan: ' + msg)
    if not isinstance(plan, dict): return ['Soundtrack plan missing or malformed']
    mode = plan.get('mode')
    need(mode in {'none', 'music'}, 'explicit music or none decision required')
    need(_filled(plan.get('rationale')), 'selection rationale missing')
    need(_filled(plan.get('discovery')), 'existing approved soundtrack discovery missing')
    if mode == 'none':
        need(plan.get('track') is None, 'no-music plan must not declare a track')
        return errors
    if mode != 'music': return errors
    track = plan.get('track')
    if not isinstance(track, dict): return errors + ['Soundtrack plan: track record missing']
    for key in ('id', 'source_locator', 'approval_evidence', 'rights_evidence', 'style', 'attribution'):
        need(_filled(track.get(key)), f'track {key} missing')
    need(_hash(track.get('sha256')), 'source hash missing or invalid')
    need(track.get('approved') is True, 'track not approved for intended use')
    need(type(track.get('reused_existing')) is bool, 'reuse decision not explicit')
    if track.get('reused_existing') is not True:
        need(_filled(plan.get('reuse_exception')), 'non-reuse requires rationale')
    need(type(track.get('instrumental')) is bool, 'instrumental status not explicit')
    if track.get('instrumental') is not True:
        need(_filled(plan.get('vocal_exception')), 'noninstrumental choice requires rationale')
    need(_filled(plan.get('series_style_reference')), 'series style reference missing')
    need(type(plan.get('series_style_match')) is bool, 'series style fit not explicit')
    if plan.get('series_style_match') is not True:
        need(_filled(plan.get('style_exception')), 'series style deviation requires rationale')
    for key in ('ducking', 'fades', 'loops', 'silence'):
        need(_filled(plan.get(key)), f'{key} strategy missing')
    need(plan.get('speech_priority') is True, 'speech priority required')
    need(plan.get('retime_on_voice_or_edit_change') is True, 'mix retiming required')
    return errors


def check_music_review(review, plan, report, production, mode):
    errors = []
    def need(ok, msg):
        if not ok: errors.append('Soundtrack review: ' + msg)
    if not isinstance(review, dict): return ['Soundtrack review missing or malformed']
    if not isinstance(plan, dict): return ['Soundtrack review: soundtrack plan missing']
    state = review.get('mode')
    need(state == plan.get('mode') and state in {'none', 'music'}, 'rendered soundtrack differs from plan')
    need(_hash(review.get('media_sha256')) and review.get('media_sha256') == report.get('media_sha256'), 'stale mix media hash')
    need(review.get('full_mix_reviewed') is True and _filled(review.get('evidence')), 'actual complete mix review not recorded')
    if state == 'none':
        need(review.get('no_music_confirmed') is True, 'absence of background music not verified')
        need(review.get('track_sha256') is None, 'no-music review must not declare track')
        return errors
    if state != 'music': return errors
    track = plan.get('track') or {}
    need(_hash(review.get('track_sha256')) and review.get('track_sha256') == track.get('sha256'), 'source track differs from plan')
    sources = [a for a in production.get('assets', []) if a.get('role') == 'soundtrack_source']
    need(any(a.get('sha256') == review.get('track_sha256') for a in sources), 'authorized soundtrack source asset not preserved')
    for key in ('rights_verified', 'series_fit_verified', 'fades_smooth', 'loops_unobtrusive', 'no_distracting_vocals'):
        need(review.get(key) is True, f'{key} not verified')
    # loops_unobtrusive includes confirming that no loop was used.
    audio = report.get('audio', {})
    if audio.get('has_speech') is True:
        need(review.get('speech_dominant') is True, 'speech dominance not verified')
        need(review.get('ducking_verified') is True, 'narration ducking not verified')
        need(_filled(review.get('voice_id')) and review.get('voice_id') == audio.get('voice_id'), 'mix reviewed against stale voice')
        need(_hash(review.get('timeline_sha256')) and review.get('timeline_sha256') == audio.get('timeline_sha256'), 'mix reviewed against stale timeline')
    else:
        need(mode == 'preview' and audio.get('has_speech') is False, 'speech checks can only be omitted for explicitly speechless preview')
        need(review.get('speech_dominant') is None and review.get('ducking_verified') is None, 'speechless preview must not claim speech checks')
    return errors
