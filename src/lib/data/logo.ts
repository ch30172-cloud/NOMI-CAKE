import "server-only";
import { DEFAULT_LOGO_PATH } from "@/components/branding/logo";
import type { BusinessSettingsRow } from "@/types/database";

/**
 * Resolves the logo to display: the uploaded logo from settings, else the bundled
 * original file in /public/branding (shipped with the site; no file-system check,
 * so this also works on Cloudflare Workers).
 */
export function resolveLogoUrl(settings: BusinessSettingsRow | null): string | null {
  if (settings?.logo_url) return settings.logo_url;
  return DEFAULT_LOGO_PATH;
}
