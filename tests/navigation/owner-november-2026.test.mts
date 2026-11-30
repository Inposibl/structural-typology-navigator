import test from 'node:test';
import assert from 'node:assert/strict';
import { composeScheduleEnrollmentAnswer, detectServiceRequest, composeCommercialConditionsAnswer } from '../../src/lib/navigation/owner-service-lanes.ts';
import { formatAuthoritativeCoursePrice } from '../../src/lib/navigation/commercial-price-response.ts';

const unavailable = { status: 'UNAVAILABLE', reason: 'NETWORK' } as const;
const empty = { status: 'AVAILABLE', sourceUrl: 'https://structural-typology.academy/calendar', readDate: '2026-11-30', pageLastModified: null, sessions: [], ignoredItemCount: 0 } as const;

test('flagship schedule survives an unavailable calendar and lists every session', () => {
  assert.equal(detectServiceRequest('Какие даты занятий шестого потока курса «Структурная типология личности»?'), 'SCHEDULE_ENROLLMENT');
  const answer = composeScheduleEnrollmentAnswer(unavailable, 'structural-typology').message;
  for (const date of ['07.02.2027', '08.05.2027', '25.07.2027']) assert.ok(answer.includes(date), date);
  assert.match(answer, /суббота.*9 мая/u);
  assert.match(answer, /25 онлайн-встреч/u);
});

test('course without dates offers course-specific preregistration', () => {
  const answer = composeScheduleEnrollmentAnswer(empty, 'maslow').message;
  assert.match(answer, /предварительн/iu);
  assert.match(answer, /Тихон/u);
  assert.match(answer, /start=maslow/u);
});

test('flagship price states payment deadlines without forbidden wording', () => {
  const answer = `${formatAuthoritativeCoursePrice('structural-typology')} ${composeCommercialConditionsAnswer().message}`;
  assert.match(answer, /06\.02\.2027/u);
  assert.match(answer, /100[\s\u00a0]000/u);
  assert.doesNotMatch(answer, /рассрочк/iu);
});

test('named schedule question reaches calendar without depending on model classification', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  let reads = 0;
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Какие даты занятий шестого потока курса «Структурная типология личности»?' }], {
    dependencies: {
      classifyAct: async () => { throw new Error('model must not be needed'); },
      readCalendar: async () => { reads++; return unavailable; },
    },
  });
  assert.equal(reads, 1);
  assert.match(result.message, /07\.02\.2027/u);
  assert.match(result.message, /25\.07\.2027/u);
});

test('live calendar lists every published date of an active short course', () => {
  const calendar = { ...empty, sessions: [
    { courseId: 'maslow' as const, cohortLabel: '1', date: '2026-12-05' },
    { courseId: 'maslow' as const, cohortLabel: '1', date: '2026-12-12' },
  ] };
  const answer = composeScheduleEnrollmentAnswer(calendar, 'maslow').message;
  assert.match(answer, /05\.12\.2026/u);
  assert.match(answer, /12\.12\.2026/u);
  assert.doesNotMatch(answer, /предварительн/iu);
});

test('starting advice gives a specific first step without a model call', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'С чего начать?' }], {
    dependencies: { classifyAct: async () => { throw new Error('model must not be needed'); } },
  });
  assert.match(result.message, /Различные уровни сознания/u);
  assert.match(result.message, /Структурная типология/u);
  assert.doesNotMatch(result.message, /Маслоу|Нормативная ситуация/u);
});

test('mixed price and dates answers both from their sources', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  const result = await orchestrateNavigatorResponse([{ role: 'user', content: 'Сколько стоит курс Маслоу и когда старт?' }], {
    dependencies: { classifyAct: async () => { throw new Error('model must not be needed'); }, readCalendar: async () => empty },
  });
  assert.match(result.message, /60[\s\u00a0]000/u);
  assert.match(result.message, /предварительн/iu);
  assert.match(result.message, /start=maslow/u);
});

test('a rejected course mention does not trigger the calendar shortcut', async () => {
  const { orchestrateNavigatorResponse } = await import('../../src/lib/navigation/orchestrate-navigation.ts');
  let reads = 0;
  await orchestrateNavigatorResponse([{ role: 'user', content: 'Курс Маслоу мне не нужен. Когда начинается курс Алхимия?' }], {
    dependencies: { classifyAct: async () => ({ state: 'OUT_OF_SCOPE' }), readCalendar: async () => { reads++; return empty; } },
  });
  assert.equal(reads, 0);
});
