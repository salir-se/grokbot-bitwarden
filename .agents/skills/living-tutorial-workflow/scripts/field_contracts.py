"""Mechanical field-contract checks. Does not inspect media or prove reviewer assertions."""

def check_experience(plan, profile, env, order, timeline, ledger, synthetic=False):
    errors = []
    def need(ok, message):
        if not ok: errors.append(message)
    def filled(value): return isinstance(value, str) and bool(value.strip())
    def evidence(ids, label):
        need(bool(ids) and all(i in ledger for i in ids), f'{label}: missing or unknown evidence')
    def row(scene_id): return next((x for x in timeline if x.get('scene_id') == scene_id), {})
    need(filled(env.get('environment')) and env.get('environment') != 'unknown', 'Reference environment unresolved')
    need(filled(env.get('project_revision')) and env.get('project_revision') != 'unknown', 'Reference revision unresolved')
    need(bool(env.get('entry_points')), 'Reference entry points missing')
    evidence(env.get('evidence_ids', []), 'Reference environment')
    opening = plan.get('opening', {})
    for key in ('product_identification','future_outcome','preview','entry_bridge'):
        need(filled(opening.get(key)), f'Opening missing {key}')
    nav = plan.get('navigation', [])
    need([n.get('scene_id') for n in nav] == order, 'Navigation must cover all scenes in timeline order')
    previous = None
    for n in nav:
        sid = n.get('scene_id'); start = n.get('entry_state'); end = n.get('exit_state')
        need(filled(start) and filled(end), f'{sid}: missing navigation state')
        need(filled(n.get('bridge_from_previous')), f'{sid}: missing navigation bridge')
        if previous is not None: need(start == previous, f'{sid}: navigation gap from previous exit state')
        state = start
        for action in n.get('actions', []):
            need(action.get('from') == state, f'{sid}: navigation action gap')
            need(filled(action.get('to')) and filled(action.get('instruction')), f'{sid}: incomplete navigation action')
            evidence(action.get('evidence_ids', []), f'{sid} navigation action')
            state = action.get('to')
        need(state == end, f'{sid}: navigation exit state not reached')
        previous = end
    for branch in plan.get('optional_branches', []):
        ids = [branch.get(k) for k in ('explanation_scene_id','entry_scene_id','return_scene_id')]
        if all(i in order for i in ids):
            need(order.index(ids[0]) <= order.index(ids[1]) <= order.index(ids[2]), 'Optional branch explanation/entry/return out of order')
        else: need(False, 'Optional branch missing explanation, entry or return scene')
        for k in ('why','when_required','when_skippable','return_state'):
            need(filled(branch.get(k)), f'Optional branch missing {k}')
        if ids[2] in order:
            ret = next((n for n in nav if n.get('scene_id') == ids[2]), {})
            need(ret.get('exit_state') == branch.get('return_state'), 'Optional branch return state not reached')
    ms = plan.get('milestones', []); mprofile = profile.get('milestones', {})
    need([m.get('number') for m in ms] == list(range(1, len(ms)+1)), 'Milestone numbers must be sequential starting at 1')
    if not mprofile.get('enabled', True): need(not ms, 'Disabled milestone profile contains milestones')
    if len(ms) != mprofile.get('target_count', 3): need(filled(plan.get('milestone_exception')), 'Milestone count deviation requires rationale')
    if not ms: need(filled(plan.get('milestone_exception')), 'No milestones requires rationale')
    ids = [m.get('scene_id') for m in ms]
    if all(i in order for i in ids): need([order.index(i) for i in ids] == sorted(order.index(i) for i in ids), 'Milestones out of scene order')
    else: need(False, 'Unknown milestone scene')
    for m in ms:
        sid = m.get('scene_id'); spoken = m.get('spoken_confirmation')
        need(filled(m.get('achievement')) and filled(m.get('proof')), 'Milestone missing meaningful achievement/proof')
        evidence(m.get('evidence_ids', []), 'Milestone')
        need(filled(spoken) and spoken in row(sid).get('narration',''), 'Milestone spoken confirmation not in scene narration')
        need(m.get('style') == mprofile.get('style'), 'Milestone style differs from resolved profile')
    completion = plan.get('completion', {})
    need(completion.get('scene_id') in order and filled(completion.get('proof')) and filled(completion.get('next_use')), 'Completion proof or next use missing')
    evidence(completion.get('evidence_ids', []), 'Completion')
    review = plan.get('review_policy', {})
    need(review.get('publication') == 'not_automatic_per_video_revision', 'Publication policy must be per-video and nonautomatic')
    need(review.get('strategy') in {'individual','batch_with_individual_review'}, 'Review strategy must preserve individual review')
    need(filled(review.get('scenario_reviewer')) and filled(review.get('independence')), 'Scenario reviewer or independence disclosure missing')
    voice = plan.get('voice_plan', {})
    need(voice.get('retime_on_voice_change') is True, 'Voice plan must require retiming on voice change')
    for k in ('draft','final','pronunciation_guide'): need(filled(voice.get(k)), f'Voice plan missing {k}')
    return errors


def check_render(report, production, mode, order, run_dir):
    errors = []
    def need(ok, msg):
        if not ok: errors.append(msg)
    def filled(v): return isinstance(v,str) and bool(v.strip())
    roles = {a.get('role'): a for a in production.get('assets', [])}
    target = roles.get('final_video' if mode=='video' else 'preview_video', {})
    need(report.get('media_path') == target.get('path') and report.get('media_sha256') == target.get('sha256') and filled(report.get('media_sha256')), 'Render review hash/path does not match delivered media')
    need(filled(report.get('reviewer')), 'Render reviewer missing')
    scan = report.get('frame_scan', {})
    count=scan.get('decoded_frames'); analyzed=scan.get('analyzed_frames')
    need(type(count) is int and count>0 and analyzed==count and filled(scan.get('method')), 'Full-frame scan coverage incomplete')
    need(scan.get('flags_reviewed') is True, 'Flagged frame inspection incomplete')
    need(set(report.get('boundary_scene_ids', [])) == set(order), 'Scene boundary inspection incomplete')
    play=report.get('full_playback', {})
    need(play.get('completed') is True and play.get('speed')==1 and filled(play.get('evidence')), 'Full normal-speed playback not recorded')
    audio=report.get('audio', {})
    if mode=='video': need(audio.get('has_speech') is True, 'Video requires actual narration')
    if audio.get('has_speech') is True:
        need(audio.get('independent_review') is True and filled(audio.get('evidence')), 'Independent final audio review missing')
        need(filled(audio.get('voice_id')) and audio.get('voice_id')==audio.get('timing_voice_id'), 'Voice changed without timeline retiming')
        for field, role in [('timeline_sha256','editable_timeline'),('caption_sha256','captions')]:
            expected=roles.get(role,{}).get('sha256')
            need(filled(expected) and audio.get(field)==expected, f'Voice timing review {field} does not match delivered asset')
    else: need(mode=='preview' and audio.get('has_speech') is False, 'Speech state must be explicit')
    revision=report.get('revision', {})
    changed=revision.get('changed_scene_ids', []); checked=set(revision.get('rechecked_scene_ids', []))
    need(type(revision.get('number')) is int and revision['number']>0, 'Media revision missing')
    for sid in changed:
        if sid not in order: need(False, 'Unknown changed scene'); continue
        i=order.index(sid)
        need(set(order[max(0,i-1):i+2])<=checked, f'{sid}: revised scene or adjacent scene not rechecked')
    handoff=report.get('handoff', {})
    need(handoff.get('status') in {'reviewed','approved','published'} and handoff.get('path_verified') is True, 'Reviewer-accessible revision not verified')
    # The framework never publishes; any downstream status must be recorded separately.
    need(handoff.get('status')=='reviewed' and handoff.get('publication_authorized') is False, 'Render handoff must be reviewed only; publication is external and per revision')
    for finding in report.get('findings', []):
        if finding.get('blocking') and finding.get('status')!='resolved': need(False, f'Unresolved render finding: {finding.get("id")}')
    return errors
