import vocabulary from './observation-tags.json';

export const observationTopics: readonly string[] = vocabulary;

export function toggleObservationTag(current: readonly string[], tag: string): string[] {
  return current.includes(tag) ? current.filter(t => t !== tag) : [...current, tag];
}
