import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLAYER_MODELS } from '../src/domain/aircraft/AircraftSpec';
import { ALL_MISSIONS, STANDARD_RULES, withRules } from '../src/domain/mission/missions';
import { WORLD_MAPS } from '../src/domain/world/maps';
import { setLanguage, t, tell } from '../src/presentation/language/language';
import { TURKISH, TURKISH_TOLD } from '../src/presentation/language/turkish';
import { describeReward } from '../src/presentation/reward';
import { describeTally } from '../src/presentation/rivalry';

beforeEach(() => setLanguage('tr'));
afterEach(() => setLanguage('en'));

const slotsOf = (text: string): string[] => [...text.matchAll(/\{\d\}/g)].map(([slot]) => slot).sort();
const numbersIn = (text: string): string[] => text.match(/\d+/g) ?? [];
const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?]) (?=[A-Z(])/);

/** Every sentence that was said in Turkish has to be in the dictionary, and to keep its numbers. */
const expectTurkish = (english: string): void => {
  for (const sentence of sentencesOf(english)) {
    expect(Object.keys(TURKISH_TOLD), sentence).toContain(sentence.replace(/\d+/g, '#'));
    expect(numbersIn(tell(sentence)), sentence).toEqual(numbersIn(sentence));
  }
  const spoken = tell(english);
  for (const sentence of sentencesOf(english)) expect(spoken).toContain(tell(sentence));
};

describe('Turkish', () => {
  it('has the same places for names and numbers as English', () => {
    for (const [english, turkish] of Object.entries(TURKISH)) expect(slotsOf(turkish), english).toEqual(slotsOf(english));
  });

  it('knows every mission, by all rules that a host can choose', () => {
    for (const mission of ALL_MISSIONS) {
      for (const minutes of [3, 20]) {
        for (const points of [5, null]) {
          for (const killsEach of [1, 5]) {
            for (const rewards of [true, false]) {
              const { title, briefing, objectives } = withRules(mission, { ...STANDARD_RULES, minutes, points, killsEach, rewards });
              for (const text of [title, briefing, ...objectives.map(({ label }) => label)]) expectTurkish(text);
            }
          }
        }
      }
    }
    for (const { name } of Object.values(WORLD_MAPS)) expectTurkish(name);
    for (const note of ['7:05 left', '2 of 3 hangars standing', 'Wave 2 of 3 inbound', 'Time is up: the next point decides']) expectTurkish(note);
  });

  it('knows every tournament, whatever aircraft the host picks', () => {
    const picks = PLAYER_MODELS.flatMap((first, i) => [[first], ...PLAYER_MODELS.slice(i + 1).flatMap((last) => [[first, last], [last, first]])]);
    for (const mission of ALL_MISSIONS.filter(({ ladder }) => ladder)) {
      for (const pick of picks) {
        for (const killsEach of [1, 5]) {
          const { briefing, objectives } = withRules(mission, { ...STANDARD_RULES, killsEach, order: pick, leftOut: PLAYER_MODELS.filter((model) => !pick.includes(model)) });
          for (const text of [briefing, objectives[0]!.label]) expectTurkish(text);
        }
      }
    }
  });

  it('knows what the host and the network can complain about', () => {
    const files = ['application/HostRoom', 'application/GuestRoom', 'infrastructure/network/peerNetwork', 'infrastructure/network/peerVoice'];
    const complaints = files.flatMap((file) => [...readFileSync(`src/${file}.ts`, 'utf8').matchAll(/['`]([A-Z][^'`\n]* [^'`\n]*[.)])['`]/g)].map(([, text]) => text!));
    expect(complaints.length).toBeGreaterThan(8);
    for (const text of complaints) expectTurkish(text.replace(/ \(\$\{(type|waysOut\(connection\))\}\)/, '').replace('${MAX_PILOTS}', '8'));
    expect(tell('The connection service cannot be reached. Check your internet connection. (network)')).toBe('Bağlantı hizmetine ulaşılamıyor. İnternet bağlantını kontrol et. (network)');
  });

  it('leaves alone what it does not know', () => {
    expect(tell('Something new.')).toBe('Something new.');
    expect(tell('')).toBe('');
  });

  it('puts names and numbers where they belong', () => {
    expect(t('{0} shot down {1}', 'Kaya', 'Deniz')).toBe('Kaya düşürdü: Deniz');
    expect(describeReward({ hull: 25, rounds: 75, rockets: 1, smoke: 0, streak: null })).toBe('+%25 can, +75 mermi, +1 füze');
    expect(describeTally({ won: 7, lost: 4 }, 'Kaya')).toBe('Kaya karşısında öndesin 7–4');
  });

  it('gives way to English at once', () => {
    setLanguage('en');
    expect(t('{0} shot down {1}', 'Kaya', 'Deniz')).toBe('Kaya shot down Deniz');
    expect(tell('Island bay')).toBe('Island bay');
  });
});
