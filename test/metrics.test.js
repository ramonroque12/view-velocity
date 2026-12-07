import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageInDays, engagementRate, parseIsoDuration, viewsPerDay, viewsPerSubscriber } from '../src/index.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');

test('ageInDays counts fractional days and never goes negative', () => {
  assert.equal(ageInDays('2026-12-05T12:00:00Z', NOW), 2);
  assert.equal(ageInDays('2026-12-07T00:00:00Z', NOW), 0.5);
  assert.equal(ageInDays('2026-12-08T00:00:00Z', NOW), 0);
  assert.equal(ageInDays('not a date', NOW), null);
});

test('viewsPerDay divides by age with a one-day floor', () => {
  assert.equal(viewsPerDay(10_000, '2026-11-27T12:00:00Z', NOW), 1_000);
  assert.equal(viewsPerDay(5_000, '2026-12-07T10:00:00Z', NOW), 5_000);
  assert.equal(viewsPerDay(null, '2026-12-01T00:00:00Z', NOW), null);
});

test('viewsPerSubscriber handles hidden and zero subscribers', () => {
  assert.equal(viewsPerSubscriber(50_000, 10_000), 5);
  assert.equal(viewsPerSubscriber(300, 0), 300);
  assert.equal(viewsPerSubscriber(300, null), null);
});

test('engagementRate needs likes and views', () => {
  assert.equal(engagementRate(1_000, 40, 10), 0.05);
  assert.equal(engagementRate(1_000, 40, null), 0.04);
  assert.equal(engagementRate(1_000, null, 10), null);
  assert.equal(engagementRate(0, 4, 1), null);
});

test('parseIsoDuration reads YouTube durations', () => {
  assert.equal(parseIsoDuration('PT1H2M3S'), 3_723);
  assert.equal(parseIsoDuration('PT45S'), 45);
  assert.equal(parseIsoDuration('PT10M'), 600);
  assert.equal(parseIsoDuration('P1DT2H'), 93_600);
  assert.equal(parseIsoDuration('P0D'), 0);
  assert.equal(parseIsoDuration('garbage'), null);
  assert.equal(parseIsoDuration(undefined), null);
});
