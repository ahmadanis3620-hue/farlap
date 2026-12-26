import { describe, expect, it } from 'vitest';
import {
  daysUntil, findWorkout, LIBRARY, nextWorkout, PER_WEEK, PLAN_INFO, PLAN_KINDS, planWorkouts, schedule, type Plan,
} from '../plans';
import {
  advance, byDistance, byTime, isDone, leftInStep, pacesFrom5k, plannedSeconds, repeat, sayDistance, sayPace, sayTime, sportForWorkout, spokenStep,
  startWorkout, stepText, WORKOUT_SPORTS, workoutSummary, type Workout,
} from '../workout';

const intervals: Workout = {
  id: 'w', title: 'Test',
  steps: [byTime('walk', 300, 'warmup'), ...repeat(2, byDistance('hard', 400), byTime('walk', 90)), byTime('walk', 300, 'cooldown')],
};

describe('following a workout', () => {
  it('moves on when a step is reached, and starts the next one at that moment', () => {
    let w = startWorkout(intervals);
    expect(advance(w, 299, 400).began).toEqual([]);
    const r = advance(w, 310, 410);
    expect(r.began).toEqual([1]);
    // The warm-up ended at 300 s, so the distance then is worked out from the average speed.
    expect(r.state.fromS).toBe(300);
    expect(r.state.fromM).toBeCloseTo(396.8, 1);
    w = r.state;
    expect(leftInStep(w, 330, 500)).toEqual({ metres: expect.closeTo(296.8, 1) });
    // A long gap between updates can finish several steps at once.
    const jump = advance(w, 600, 1400);
    expect(jump.began).toEqual([2, 3]);
    expect(jump.state.index).toBe(3);
    expect(leftInStep(jump.state, 600, 1400).metres).toBeGreaterThanOrEqual(0);
  });
  it('is done after the last step, and stays done', () => {
    const r = advance(startWorkout(intervals), 10_000, 10_000);
    expect(isDone(r.state)).toBe(true);
    expect(r.began).toHaveLength(intervals.steps.length);
    expect(advance(r.state, 20_000, 20_000).began).toEqual([]);
    expect(leftInStep(r.state, 0, 0)).toEqual({});
  });
  it('does not move while stopped', () => {
    const w = startWorkout({ id: 'x', title: 'x', steps: [byTime('easy', 60), byTime('walk', 60)] });
    const a = advance(w, 30, 80).state;
    expect(advance(a, 30, 80).began).toEqual([]);
    expect(leftInStep(a, 30, 80)).toEqual({ seconds: 30 });
  });
});

describe('what is said', () => {
  it('says times and distances the way people do', () => {
    expect(sayTime(45)).toBe('45 seconds');
    expect(sayTime(60)).toBe('1 minute');
    expect(sayTime(90)).toBe('90 seconds');
    expect(sayTime(150)).toBe('2 minutes 30 seconds');
    expect(sayTime(1200)).toBe('20 minutes');
    expect(sayDistance(400, 'metric')).toBe('400 metres');
    expect(sayDistance(1000, 'metric')).toBe('1 kilometre');
    expect(sayDistance(21_097.5, 'metric')).toBe('21.1 kilometres');
    expect(sayDistance(400, 'imperial')).toBe('440 yards');
    expect(sayDistance(1609.344, 'imperial')).toBe('1 mile');
  });
  it('names each step, the last hard one, and the end', () => {
    expect(stepText(intervals.steps[0]!, 'metric')).toBe('Warm up: walk for 5 minutes.');
    expect(stepText(intervals.steps[1]!, 'metric')).toBe('Run fast for 400 metres.');
    let w = startWorkout(intervals);
    expect(spokenStep(w, 'metric')).toBe('Warm up: walk for 5 minutes.');
    w = { ...w, index: 3 };
    expect(spokenStep(w, 'metric')).toBe('Last one. Run fast for 400 metres.');
    w = { ...w, index: intervals.steps.length };
    expect(spokenStep(w, 'metric')).toMatch(/^Workout done/);
  });
  it('adds a pace to aim for when a recent 5 km time is known', () => {
    // 25 minutes for 5 km is 5:00 per km.
    const paces = pacesFrom5k(1500)!;
    expect(paces).toEqual({ easy: 390, steady: 324, hard: 291 });
    expect(pacesFrom5k(60)).toBeNull();
    expect(pacesFrom5k(5000)).toBeNull();
    expect(sayPace(330, 'metric')).toBe('5 minutes 30 seconds per kilometre');
    expect(sayPace(300, 'imperial')).toBe('8 minutes 3 seconds per mile');
    const w = { ...startWorkout(intervals, paces), index: 1 };
    expect(spokenStep(w, 'metric')).toBe('Run fast for 400 metres. Aim for 4 minutes 51 seconds per kilometre.');
    // Walking has no pace.
    expect(spokenStep(startWorkout(intervals, paces), 'metric')).toBe('Warm up: walk for 5 minutes.');
  });
  it('sums up a workout in one line', () => {
    expect(workoutSummary(intervals.steps, 'metric')).toBe('Fast 400 m, walk 1:30 min, 2 times');
    expect(workoutSummary([byTime('easy', 1800)], 'metric')).toBe('Run 30 min');
  });
});

describe('training plans', () => {
  it('has the weeks it promises, three workouts each, every one with steps', () => {
    for (const kind of PLAN_KINDS) {
      const all = planWorkouts(kind);
      expect(all, kind).toHaveLength(PLAN_INFO[kind].weeks * PER_WEEK);
      expect(new Set(all.map((w) => w.id)).size).toBe(all.length);
      for (const w of all) {
        expect(w.steps.length, w.id).toBeGreaterThan(0);
        expect(w.steps.every((s) => (s.seconds ?? 0) > 0 !== (s.metres ?? 0) > 0), w.id).toBe(true);
      }
    }
  });
  it('builds up slowly from a run-walk to 30 minutes', () => {
    const all = planWorkouts('start');
    // The longest run without a walk grows every week.
    const longest = (i: number) => Math.max(...all[i]!.steps.filter((s) => s.effort !== 'walk').map((s) => s.seconds!));
    for (let i = PER_WEEK; i < all.length; i += PER_WEEK) expect(longest(i)).toBeGreaterThan(longest(i - PER_WEEK));
    expect(all.at(-1)).toMatchObject({ title: 'Run 30 minutes' });
    expect(all[0]!.title).toBe('Week 1, run 1');
    // No session is too long for a beginner.
    for (const w of all) expect(plannedSeconds(w.steps)).toBeLessThanOrEqual(41 * 60);
  });
  it('ends each race plan with the race', () => {
    expect(planWorkouts('5k').at(-1)).toMatchObject({ title: 'Race day: 5 km', steps: [{}, { metres: 5000 }, {}] });
    expect(planWorkouts('half').at(-1)!.title).toBe('Race day: 21.1 km');
    expect(planWorkouts('10k')[2]!.title).toBe('Long easy run');
  });
  it('suggests training days from the start, and the next workout is the first not done', () => {
    // Monday 1 June 2026.
    const plan: Plan = { kind: '5k', startedAt: new Date(2026, 5, 1, 15).getTime(), days: [1, 3, 6], done: [] };
    const s = schedule(plan);
    expect(s).toHaveLength(18);
    expect(s.slice(0, 4).map((x) => new Date(x.day).getDate())).toEqual([1, 3, 6, 8]);
    expect(new Date(s[0]!.day).getHours()).toBe(0);
    expect(nextWorkout(plan)!.id).toBe('5k-1-1');
    expect(nextWorkout({ ...plan, done: ['5k-1-1', '5k-1-3'] })!.id).toBe('5k-1-2');
    expect(nextWorkout({ ...plan, done: planWorkouts('5k').map((w) => w.id) })).toBeNull();
    expect(daysUntil(s[1]!.day, s[0]!.day + 5 * 3600_000)).toBe(2);
    // Across the October change of clocks in London, days still fall on midnight.
    const autumn = schedule({ ...plan, kind: 'half', startedAt: new Date(2026, 9, 20).getTime() });
    expect(autumn.every((x) => new Date(x.day).getHours() === 0)).toBe(true);
  });
  it('finds any workout by its id', () => {
    expect(findWorkout('lib-400s')).toBe(LIBRARY.find((w) => w.id === 'lib-400s'));
    expect(findWorkout('10k-3-2')).toMatchObject({ week: 3, n: 2, title: 'Steady run' });
    expect(findWorkout('nope')).toBeNull();
  });
});

describe('the sport a guided workout is recorded as', () => {
  it('is a run after a walk or a ride, so the workout counts as a run and gets target paces', () => {
    expect(sportForWorkout('walk')).toBe('run');
    expect(sportForWorkout('ride')).toBe('run');
    expect(sportForWorkout('hike')).toBe('run');
  });
  it('keeps a run or a trail run as it is', () => {
    expect(sportForWorkout('run')).toBe('run');
    expect(sportForWorkout('trail_run')).toBe('trail_run');
    for (const s of WORKOUT_SPORTS) expect(sportForWorkout(s)).toBe(s);
  });
});
