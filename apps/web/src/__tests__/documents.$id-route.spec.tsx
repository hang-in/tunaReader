import { describe, it, expect } from 'vitest';
import { documentViewRoute } from '../routes/documents.$id';

const validateSearch = documentViewRoute.options.validateSearch as (s: Record<string, unknown>) => { page: number };

describe('documents.$id validateSearch', () => {
  it('parses "2" to 2', () => {
    const parsed = validateSearch({ page: '2' });
    expect(parsed.page).toBe(2);
  });

  it('falls back to 1 on invalid input', () => {
    const parsed = validateSearch({ page: 'abc' });
    expect(parsed.page).toBe(1);
  });
});
