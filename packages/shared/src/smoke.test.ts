import { describe, expect, it } from 'vitest';
import { VERSION } from './index';

describe('workspace smoke', () => {
  it('exports the shared package version', () => {
    expect(VERSION).toBe('0.1.0');
  });
});
