Website typography v2

DM Sans (body/modern display) and Cormorant Garamond (editorial display) are
redistributed under the included SIL Open Font License 1.1. The original source
URLs, CSS source hashes, WOFF2 hashes, weights and Unicode ranges are recorded in
sources.json. Fonts were obtained from the official Google Fonts endpoints.

The OFL notices are UTF-8 text. The builder converts CRLF to LF and checks the
complete text against oflLfSha256, including its final newline. It then restores
the downloaded line endings recorded in oflSourceLineEnding and verifies those
bytes against the original oflSha256. The generated notice includes these
verified download bytes on every platform. Font binaries are checked byte for byte.

The immutable font rules embed Latin and Latin Extended WOFF2 subsets
as data URLs. They make no Google Fonts request, set no font-related cookie, and
have no runtime dependency on an app asset host or server filesystem. Thai and
Chinese use the configured local system fallbacks. font-display:swap keeps the
content visible while the browser decodes the font.

The generator writes four face modules and the complete notice under
lib/sites/siteTypography/. The public siteTypographyV2Fonts.ts module exports
SITE_TYPOGRAPHY_FACES and SITE_TYPOGRAPHY_NOTICE for individually served styles,
plus SITE_TYPOGRAPHY_V2_CSS, whose UTF-8 bytes match cssSha256 in sources.json.

No package installation or font download is needed to build/deploy:
  node ops/sites-typography/build-font-css.mjs --check
Rebuild after an intentional reviewed asset/source update:
  node ops/sites-typography/build-font-css.mjs --write

Keep the full OFL text in the generated stylesheet. Do not fetch a font from a
model-supplied URL. The typography module is used only by composition version2;
accepted version1 publication files must remain byte-identical.
