// Fill a customer form from a Greek VAT number (ΑΦΜ).
//   node --env-file=.env examples/lookup-vat-number.ts <VAT number>
import { AuthError, checkVies, lookupVatNumber, VatNotFoundError } from '../src/index.ts';

const afm = process.argv[2] ?? '';

try {
  const company = await lookupVatNumber(afm, {
    username: process.env['GSIS_USERNAME'] ?? '',
    password: process.env['GSIS_PASSWORD'] ?? '',
  });
  console.log(company);
} catch (err) {
  if (err instanceof VatNotFoundError) console.error('Unknown VAT number');
  else if (err instanceof AuthError) console.error('Check the GSIS username/password');
  else throw err;
}

// Cross-check with VIES (needed before 0% intra-community VAT).
console.log(await checkVies('GR', afm));
