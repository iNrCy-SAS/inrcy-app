export type SiteImportErrorCode = "SITE_IMPORT_INVALID_FILE" | "SITE_IMPORT_FILE_TOO_LARGE" | "SITE_IMPORT_UNSUPPORTED_FILE" | "SITE_IMPORT_INVALID_ZIP" | "SITE_IMPORT_UNSAFE_PATH" | "SITE_IMPORT_ARCHIVE_TOO_LARGE" | "SITE_IMPORT_ZIP_UNSUPPORTED" | "SITE_IMPORT_INVALID_HTML" | "SITE_IMPORT_HTML_TOO_COMPLEX" | "SITE_IMPORT_NO_PAGES" | "SITE_IMPORT_INVALID_MAPPING" | "SITE_IMPORT_MAPPING_TOO_LARGE" | "SITE_IMPORT_CONFIRMATION_REQUIRED" | "SITE_IMPORT_SOURCE_CHANGED";
/** Fixed public errors only; never expose parser errors, uploaded snippets or provider bodies. */
export class SiteImportError extends Error {
  readonly code: SiteImportErrorCode;
  readonly status: number;
  constructor(code: SiteImportErrorCode, status = 422) { super(code); this.name = "SiteImportError"; this.code = code; this.status = status; }
}
