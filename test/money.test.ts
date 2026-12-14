import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatCents, isValidGreekVatNumber, normalizeGreekVatNumber, splitGross, toCents } from '../src/index.ts';

test('toCents survives binary floating point', () => {
  assert.equal(toCents(1.005), 101);
  assert.equal(toCents(0.1 + 0.2), 30);
  assert.equal(toCents(19.99), 1999);
  assert.throws(() => toCents(Number.NaN), { code: 'BAD_AMOUNT' });
});

test('formatCents', () => {
  assert.equal(formatCents(0), '0.00');
  assert.equal(formatCents(5), '0.05');
  assert.equal(formatCents(12340), '123.40');
  assert.equal(formatCents(-150), '-1.50');
});

test('splitGross: net + vat equals gross for every cent amount', () => {
  for (const rate of [24, 13, 6, 0]) {
    for (let gross = 1; gross <= 20_000; gross++) {
      const { netCents, vatCents } = splitGross(gross, rate);
      assert.equal(netCents + vatCents, gross);
    }
  }
  assert.deepEqual(splitGross(12400, 24), { netCents: 10000, vatCents: 2400 });
});

test('isValidGreekVatNumber checks the check digit', () => {
  assert.equal(isValidGreekVatNumber('012345670'), true);
  assert.equal(isValidGreekVatNumber('800123456'), true);
  assert.equal(isValidGreekVatNumber('012345678'), false); // wrong check digit
  assert.equal(isValidGreekVatNumber('12345670'), false); // 8 digits
  assert.equal(isValidGreekVatNumber('000000000'), false);
  assert.equal(isValidGreekVatNumber('abcdefghi'), false);
});

test('normalizeGreekVatNumber strips the EL prefix and spaces', () => {
  assert.equal(normalizeGreekVatNumber('EL 012 345 670'), '012345670');
  assert.equal(normalizeGreekVatNumber('gr012345670'), '012345670');
});
