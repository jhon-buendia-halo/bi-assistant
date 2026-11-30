import {
  EMPTY_QUALITY_FILTERS,
  formatErrorRate,
  formatLastEval,
  formatPass3Count,
  formatPerQuestion,
  formatVolume,
  qualityRangeStart,
  qualityTone,
  toQualityQuery,
} from './agent-quality.model';

describe('agent quality model', () => {
  const now = new Date(2026, 10, 22, 15, 30);

  it('starts periods at local midnight', () => {
    expect(qualityRangeStart('week', now)).toEqual(new Date(2026, 10, 16));
    expect(qualityRangeStart('month', now)).toEqual(new Date(2026, 9, 24));
    expect(qualityRangeStart('quarter', now)).toEqual(new Date(2026, 7, 25));
    expect(qualityRangeStart('any', now)).toBeNull();
  });

  it('builds a query with only the set values', () => {
    expect(toQualityQuery({ ...EMPTY_QUALITY_FILTERS, range: 'any' })).toEqual(
      {},
    );
    expect(
      toQualityQuery(
        { agent: 'assistant', set: 's', model: 'm', range: 'week' },
        now,
      ),
    ).toEqual({
      agent: 'assistant',
      set: 's',
      model: 'm',
      from: new Date(2026, 10, 16).toISOString(),
    });
  });

  it('picks tones', () => {
    expect(qualityTone(1)).toBe('success');
    expect(qualityTone(0.8)).toBe('warning');
    expect(qualityTone(0.79)).toBe('danger');
  });

  it('formats figures', () => {
    expect(formatVolume(414, 1242)).toBe('414 questions · 1,242 answers');
    expect(formatVolume(1, 1)).toBe('1 question · 1 answer');
    expect(formatPass3Count(0.7536, 414, 414)).toBe('312 of 414 right');
    expect(formatPass3Count(0.5, 8, 10)).toBe('4 of 8 right, 2 need more runs');
    expect(formatPerQuestion(2.345)).toBe('2.3');
    expect(formatPerQuestion(null)).toBe('—');
    expect(formatErrorRate(0.125)).toBe('12.5 %');
    expect(formatErrorRate(null)).toBe('—');
    expect(formatLastEval(new Date(2026, 10, 21, 12).toISOString())).toBe(
      'Nov 21',
    );
  });
});
