# Changelog

## 0.2.0 (2026-12-23)

- Greek VAT numbers are normalized (`EL` / `GR` prefix and spaces removed) and their check digit is verified. A wrong one throws `INVALID_VAT_NUMBER` before sending, so documents with an invalid number that used to go out now fail. Country `EL` is treated as `GR`. (#1)
- `allTransmittedDocs()` takes the same filters as `requestTransmittedDocs()`. New `allDocs()` walks every page of received documents. (#2)
- The JSDoc of `serviceSaleRule` now shows up in editors. It was attached to an internal constant.

## 0.1.1 (2026-12-14)

- The package can be loaded with `require()` on Node 22.12+.
- Generated XML is validated against a copy of the AADE schemas in CI.

## 0.1.0 (2026-12-14)

- Initial release: myDATA client, company lookup by Greek VAT number (GSIS), VIES check.
