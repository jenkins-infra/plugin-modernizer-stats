import { describe, it, expect } from 'vitest';
import { fillMonths } from '../../src/util/months';

describe('fillMonths', () => {
  it('adds the missing months between the first and last', () => {
    expect(fillMonths(['2025-07', '2025-10'])).toEqual(['2025-07', '2025-08', '2025-09', '2025-10']);
  });

  it('continues into the next year', () => {
    expect(fillMonths(['2025-11', '2026-02'])).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('handles months in any order', () => {
    expect(fillMonths(['2025-09', '2025-07'])).toEqual(['2025-07', '2025-08', '2025-09']);
  });

  it('keeps a single month as it is', () => {
    expect(fillMonths(['2025-12'])).toEqual(['2025-12']);
  });

  it('returns an empty list when there are no months', () => {
    expect(fillMonths([])).toEqual([]);
  });
});
