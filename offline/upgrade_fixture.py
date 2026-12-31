"""Synthetic, single-profile Windows upgrade evidence. Never open a user's workspace."""
import json
import sqlite3
from contextlib import closing


def workspace(version):
    title = 'Chemical Kinetics – Day 01'
    day = '2026-11-30'
    data = dict(
        theme='light', density='comfortable', accentColor='#4F46E5',
        preferences=dict(name='Offline QA', email='', major='', localBackupAuto=True,
                         pomodoroFocusMin=25, pomodoroBreakMin=5, autoCheckUpdates=False),
        subjects=[dict(id='chem', name='Chemistry', code='CHEM', chapters=[], units=[],
                       color='#4F46E5', weeklyGoalHours=6, instructor='', targetGrade='A')],
        tasks=[dict(id='day1', title=title, subjectId='chem', dueDate=day, dueLabel=day,
                    priority='medium', status='todo', estimatedMinutes=150, description='', subtasks=[])],
        notes=[dict(id='note', folderId='f', subjectId='chem', title='රසායන විද්‍යාව',
                    content='ප්‍රතික්‍රියා වේගය', updatedAt=day, pinned=True, tags=[],
                    linkedResources=[], attachments=[], pdfHighlights=[])],
        folders=[dict(id='f', name='Chemistry')],
        sessions=[dict(id='block', date=day, dayIndex=0, title=title, status='upcoming',
                       startHour=9, durationHours=2.5, blockType='study', subjectId='chem',
                       linkedTaskId='day1', countsTowardStudy=True)],
        goals=[dict(id='goal', title='Chemistry weekly', subjectId='chem', category='tasks',
                    current=0, target=1, unit='tasks', deadline=day,
                    milestones=[dict(id='m', taskId='day1', label=title, date=day, done=False)])],
        focusHistory=[dict(id='run1', taskTitle=title, taskId='day1', subjectId='chem',
                           calendarSessionId='block', mode='Custom', completedAt=day,
                           source='pc', durationMinutes=150, qualityRating=4,
                           startedAtMs=1796009400000, endedAtMs=1796018400000)],
        xpPoints=420, decks=[], flashcards=[], quizzes=[], exams=[], challenges=[], notifications=[])
    if version in ('2.1.0', '2.1.1', '2.1.2', '2.1.3', '2.1.4', '2.1.5', '2.1.6', '2.1.7', '2.2.0', '2.2.1', '2.2.2', '2.2.3', '2.2.4', '2.2.5', '2.2.6', '2.2.7', '2.3.0', '2.4.0', '2.4.1'):
        scope = dict(owner='local', workspace='offline-synthetic-upgrade')
        grants = {}
        pins = []
        for family, tier, reward in [
            ('deep_focus_craft', 2, 'medal.deep_focus_craft.t2'),
            ('long_horizon', 4, 'trophy.four_season_astrolabe'),
        ]:
            rule = 'ach.' + family
            key = json.dumps(['local', scope['workspace'], rule, tier, 'once'], separators=(',', ':'))
            grants[key] = dict(**scope, grant_key=key, achievement_id=rule, tier=tier, revision=1,
                               repeat='once', reward_id=reward, historical=True,
                               awarded_at='2026-11-20T08:00:00Z', reason_code=family,
                               reason_parameters=dict(blocks=25))
            pins.append(reward)
        data['achievements'] = dict(version=1, scope=scope, grants=grants, corrections={},
                                    display=dict(pins=pins, equipped=['cosmetic.pip_brass_timer_pin',
                                                                     'Four-Season Scholar'], muted=True))
    return data


def seed(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.touch(exist_ok=False)
    with closing(sqlite3.connect(path)) as db:
        db.execute('PRAGMA user_version=1')
        db.execute('CREATE TABLE documents(name TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), data TEXT NOT NULL CHECK(json_valid(data))) STRICT')
        db.execute("INSERT INTO documents VALUES('workspace',1,?)", (json.dumps(data),))
        db.commit()


def verify(path, expected):
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
        actual = json.loads(db.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])
    for name in ['subjects', 'tasks', 'goals', 'notes', 'sessions', 'focusHistory']:
        assert len(actual[name]) == len(expected[name]), name
        for field, value in expected[name][0].items():
            assert actual[name][0][field] == value, (name, field)
    assert actual['xpPoints'] == expected['xpPoints']
    if 'achievements' in expected:
        for key in ['grants', 'display', 'scope']:
            assert actual['achievements'][key] == expected['achievements'][key], key
    assert actual['tasks'][0]['status'] == 'todo'
    assert actual['focusHistory'][0]['durationMinutes'] * 60 == 9000
    print('Verified', path.name, '9000 s pending, Sinhala note, schedule, goal and linked data', flush=True)
    return True
