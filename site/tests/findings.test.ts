/** The findings' rows, the check of the file, and the headline chosen from the data. */
import { describe, expect, it } from 'vitest';
import published from '../public/data/results.json';
import { parseReport, rowsOf, type Report } from '../src/ui/findingsData';
import { headline, likelyReason, rankable } from '../src/ui/headline';

const NAMES = ['ariadne', 'large', 'hdplanner'];

interface Made {
  share: number;
  walk: number;
  sha?: string;
  min?: number | null;
  px?: number;
}

/** A report with the given explorers; a pair differs clearly where its figures differ by more than 0.02 or 20 px. */
function report(made: Record<string, Made>): Report {
  const clone = structuredClone(published) as any;
  const base = clone.robots.ariadne;
  clone.robots = {};
  for (const [id, m] of Object.entries(made)) {
    const robot = structuredClone(base);
    delete robot.name;
    Object.assign(robot, { modelSha256: m.sha ?? id, minUtility: m.min ?? null, sensorPx: m.px ?? 80 });
    for (const rule of ['mapped', 'strict'])
      for (const c of Object.values<any>(robot[rule].conditions)) {
        c.explored.share = m.share;
        c.distance.mean = m.walk;
      }
    clone.robots[id] = robot;
  }
  const ids = Object.keys(made);
  const difference = (d: number, edge: number) => ({ diff: d, ci: [d, d], n: 1, clear: Math.abs(d) > edge });
  for (const rule of ['mapped', 'strict'])
    for (const c of Object.keys(clone.pairs[rule]))
      clone.pairs[rule][c] = ids.flatMap((a, i) =>
        ids.slice(i + 1).map((b) => ({ a, b, explored: difference(made[a]!.share - made[b]!.share, 0.02), distance: difference(made[a]!.walk - made[b]!.walk, 20) })),
      );
  return parseReport(clone);
}
const said = (r: Report, rule?: string, condition?: string) => headline(r, rowsOf(r), rule, condition);

describe('the headline', () => {
  it('names those ahead and behind where the difference is clear', () => {
    const got = said(report({ ariadne: { share: 0.97, walk: 1200 }, large: { share: 0.8, walk: 1100 }, hdplanner: { share: 0.96, walk: 1350 } }));
    expect(got.title).toBe('When walls were dropped mid-race, ARiADNE and HDPlanner finished the most mazes, level with each other; Large-Scale finished clearly fewer');
    expect(got.more).toBe('But on the mazes they all finished, Large-Scale walked the shortest routes.');
  });

  it('names a single leader, whoever it is', () => {
    const got = said(report({ ariadne: { share: 0.7, walk: 1000 }, large: { share: 0.99, walk: 1300 }, hdplanner: { share: 0.8, walk: 1300 } }));
    expect(got.title).toContain('Large-Scale finished the most mazes, clearly more than the others');
    expect(got.more).toContain('ARiADNE walked the shortest routes');
  });

  it('says level where no difference is clear', () => {
    const got = said(report({ ariadne: { share: 0.97, walk: 1200 }, large: { share: 0.96, walk: 1195 }, hdplanner: { share: 0.975, walk: 1210 } }));
    expect(got.title).toContain('no explorer finished clearly more mazes than another');
    expect(got.more).toContain('level');
  });

  it('never calls a difference clear that the file marks as not supported', () => {
    const r = report({ ariadne: { share: 0.97, walk: 1200 }, large: { share: 0.5, walk: 900 } });
    for (const pair of r.pairs.mapped!.drop!) {
      pair.explored.supported = false;
      pair.distance.supported = false;
    }
    expect(said(r).title).toContain('no explorer finished clearly more mazes than another');
    expect(said(r).more).toContain('level');
  });

  it('lets a clear difference stand where there was only nothing to check it with, as the file does', () => {
    // results.json: a pair with an unmatched row has checked: false; it is also
    // supported: false and clear: false only under strict smash and both.
    const r = report({ ariadne: { share: 0.97, walk: 1200 }, large: { share: 0.5, walk: 900 } });
    const pair = r.pairs.mapped!.drop![0]!;
    for (const d of [pair.explored, pair.distance]) Object.assign(d, { checked: false, supported: null });
    expect(said(r).title).toContain('ARiADNE finished the most mazes, clearly more');
    for (const d of [pair.explored, pair.distance]) Object.assign(d, { clear: false, supported: false });
    expect(said(r).title).toContain('no explorer finished clearly more');
  });

  it('ranks nobody on smashed walls under the strict count', () => {
    const r = report({ ariadne: { share: 0.9, walk: 1200 }, large: { share: 0.5, walk: 900 } });
    for (const condition of ['smash', 'both']) {
      expect(rankable('strict', condition)).toBe(false);
      expect(rankable('mapped', condition)).toBe(true);
      expect(said(r, 'strict', condition).title).not.toContain('ARiADNE');
      expect(said(r, 'strict', condition).more).toBe('');
    }
  });

  it('copes with a missing explorer', () => {
    expect(said(report({ large: { share: 0.9, walk: 900 } })).title).toContain('Only Large-Scale was measured');
    expect(said(report({ ariadne: { share: 0.9, walk: 900 }, large: { share: 0.5, walk: 900 } })).title).toContain('ARiADNE finished the most');
  });

  it('takes in a new explorer, and leaves variants out', () => {
    const made = {
      ariadne: { share: 0.9, walk: 1200, sha: 'a' },
      large: { share: 0.8, walk: 1100, sha: 'b', min: 5 },
      large4: { share: 1, walk: 100, sha: 'b', min: 4 },
      ours: { share: 0.99, walk: 1150, sha: 'c', min: 4 },
    };
    const got = said(report(made));
    expect(got.title).toContain('Ours finished the most mazes, clearly more than the others');
    expect(got.title + got.more).not.toContain('minimum');
  });
});

/** Marks one pair of the main rule's drop figures as not borne out. */
function unsupported(r: Report, a: string, b: string, what: 'explored' | 'distance') {
  r.pairs.mapped!.drop!.find((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a))![what].supported = false;
}
const three = (ariadne: Made, large: Made, hdplanner: Made) => ({ ariadne, large, hdplanner });
const all = (r: Report) => `${said(r).title}. ${said(r).more}`;

describe('no sentence claims more than the pairs show', () => {
  it('does not call explorers level when two of them differ clearly, though neither does from the best', () => {
    // Each is within the edge of ARiADNE; Large-Scale and HDPlanner are made to differ clearly.
    const r = report(three({ share: 0.915, walk: 1200 }, { share: 0.9, walk: 1210 }, { share: 0.905, walk: 1215 }));
    Object.assign(r.pairs.mapped!.drop!.find((p) => p.a === 'large' && p.b === 'hdplanner')!, {
      explored: { diff: -0.03, clear: true },
      distance: { diff: -30, clear: true },
    });
    expect(said(r).title).toBe('When walls were dropped mid-race, no explorer finished clearly fewer mazes than the best');
    expect(said(r).more).toBe('On the mazes they all finished, no explorer walked clearly further than the shortest.');
    expect(all(r)).not.toContain('level');
  });

  it('says three are level when no pair among them is clear', () => {
    const r = report(three({ share: 0.9, walk: 1200 }, { share: 0.9, walk: 1200 }, { share: 0.9, walk: 1200 }));
    expect(said(r).title).toBe('When walls were dropped mid-race, no explorer finished clearly more mazes than another');
    expect(said(r).more).toBe('On the mazes they all finished, their walks were level: no clear difference in length.');
  });

  it('words a group with a clear pair inside it as no gap to the best', () => {
    const r = report({ ...three({ share: 0.99, walk: 1000 }, { share: 0.975, walk: 1015 }, { share: 0.985, walk: 1005 }), ours: { share: 0.5, walk: 2000 } });
    Object.assign(r.pairs.mapped!.drop!.find((p) => p.a === 'large' && p.b === 'hdplanner')!, {
      explored: { diff: -0.01, clear: true },
      distance: { diff: 10, clear: true },
    });
    expect(said(r).title).toContain('ARiADNE, Large-Scale and HDPlanner finished the most mazes, with no clear gap to the best; Ours finished clearly fewer');
    expect(said(r).more).toContain('ARiADNE walked the shortest routes, with no clear lead over Large-Scale and HDPlanner.');
    expect(all(r)).not.toContain('level');
  });

  const trained = (share: number, walk: number) => report({ ...three({ share: 0.9, walk: 1200 }, { share: 0.8, walk: 1100 }, { share: 0.89, walk: 1300 }), ours: { share, walk } });

  it('takes ours as the best', () => {
    const got = said(trained(0.99, 1000));
    expect(got.title).toBe('When walls were dropped mid-race, Ours finished the most mazes, clearly more than the others');
    expect(got.more).toBe('On the mazes they all finished, Ours walked the shortest routes.');
  });

  it('takes ours in the middle', () => {
    const got = said(trained(0.85, 1150));
    expect(got.title).toBe('When walls were dropped mid-race, ARiADNE and HDPlanner finished the most mazes, level with each other; Large-Scale and Ours finished clearly fewer');
    expect(got.more).toBe('But on the mazes they all finished, Large-Scale walked the shortest routes.');
  });

  it('takes ours as the worst', () => {
    const got = said(trained(0.5, 2000));
    expect(got.title).toContain('ARiADNE and HDPlanner finished the most mazes, level with each other; Large-Scale and Ours finished clearly fewer');
    expect(got.title.split(';')[0]).not.toContain('Ours');
  });

  it('names no one who finished fewer as finishing the most, when a pair is not supported', () => {
    const r = report(three({ share: 0.97, walk: 1200 }, { share: 0.5, walk: 1200 }, { share: 0.8, walk: 1200 }));
    unsupported(r, 'ariadne', 'large', 'explored');
    expect(said(r).title).toBe('When walls were dropped mid-race, ARiADNE finished the most mazes, with no clear lead over Large-Scale; HDPlanner finished clearly fewer than ARiADNE');
  });

  it('does not say the others finished fewer than each of the leaders when one pair is not supported', () => {
    const r = report(three({ share: 0.97, walk: 1200 }, { share: 0.5, walk: 1200 }, { share: 0.96, walk: 1200 }));
    unsupported(r, 'large', 'hdplanner', 'explored');
    expect(said(r).title).toBe('When walls were dropped mid-race, ARiADNE and HDPlanner finished the most mazes, level with each other; Large-Scale finished clearly fewer than ARiADNE');
  });
});

describe('the likely reason for Large-Scale giving up', () => {
  const made = (share = 0.8, extra: Record<string, Made> = {}) => {
    const r = report({ ariadne: { share: 0.97, walk: 1200, sha: 'a', min: 3 }, large: { share, walk: 1100, sha: 'b', min: 5 }, ...extra });
    Object.assign((r.robots.large!.mapped as any).conditions.drop, { n: 300, explored: { count: 261, share, ci: [0, 1] }, stopped: { count: 29, share: 0.1, ci: [0, 1] } });
    return r;
  };
  const reason = (r: Report) => likelyReason(r, rowsOf(r));

  it('counts, from the data, the unfinished mazes it gave up in', () => {
    expect(reason(made())).toMatchObject({ stopped: 29, unfinished: 39, min: 5, theirs: 3 });
  });

  it('is not offered when the gap to ARiADNE is not clear, or not supported', () => {
    expect(reason(made(0.96))).toBeNull();
    const r = made();
    unsupported(r, 'ariadne', 'large', 'explored');
    expect(reason(r)).toBeNull();
  });

  it('is not offered when giving up is not most of the unfinished', () => {
    const r = made();
    (r.robots.large!.mapped as any).conditions.drop.stopped.count = 19;
    expect(reason(r)).toBeNull();
  });

  it('names the lowered setting only where that row finishes clearly more', () => {
    const better = made(0.8, { large4: { share: 0.9, walk: 1100, sha: 'b', min: 4 } });
    expect(reason(better)?.variant?.id).toBe('large4');
    expect(reason(made(0.8, { large4: { share: 0.8, walk: 1100, sha: 'b', min: 4 } }))).toBeNull();
    unsupported(better, 'large', 'large4', 'explored');
    expect(reason(better)).toBeNull();
  });
});

describe('the rows', () => {
  it('put each variant after its explorer, in its colour, named by what differs', () => {
    const rows = rowsOf(
      report({
        ours: { share: 1, walk: 1, sha: 'c' },
        mystery: { share: 1, walk: 1, sha: 'm' },
        hdplanner100: { share: 1, walk: 1, sha: 'h', px: 100 },
        large4: { share: 1, walk: 1, sha: 'b', min: 4 },
        hdplanner: { share: 1, walk: 1, sha: 'h' },
        large: { share: 1, walk: 1, sha: 'b', min: 5 },
      }),
    );
    expect(rows.map((r) => r.name)).toEqual(['Large-Scale', 'Large-Scale, minimum 4', 'HDPlanner', 'HDPlanner, 100 px sensor', 'Ours', 'mystery']);
    expect(rows[1]!.colour).toBe(rows[0]!.colour);
    expect(rows.map((r) => r.variant)).toEqual([false, true, false, true, false, false]);
    expect(rows.map((r) => r.colour).join()).not.toContain('#FF3B3B');
  });
});

describe('the file', () => {
  it('as published is accepted, and the headline chooses from it', () => {
    const r = parseReport(published);
    expect(rowsOf(r).map((row) => row.id).slice(0, 2)).toEqual(['ariadne', 'large']);
    expect(said(r).title).toContain('Large-Scale');
    expect(NAMES.every((id) => id in r.robots)).toBe(true);
  });

  it('is refused when damaged', () => {
    const broken = structuredClone(published) as any;
    delete broken.robots.large.strict.conditions.drop.explored.ci;
    for (const bad of [null, 3, {}, { meta: {}, robots: {}, pairs: {} }, broken]) expect(() => parseReport(bad)).toThrow(/results\.json/);
  });
});
