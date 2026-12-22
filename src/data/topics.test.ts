import { describe, expect, it } from 'vitest';
import { TOPICS, TOPIC_GROUPS } from './topics';

describe('TOPIC_GROUPS', () => {
  it('每個專題剛好出現在一個分組', () => {
    expect(TOPIC_GROUPS.flatMap((g) => g.slugs).sort()).toEqual(TOPICS.map((t) => t.slug).sort());
  });
});
