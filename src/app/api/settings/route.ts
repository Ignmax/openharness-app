import { NextResponse } from "next/server";
import { updateState } from "@/lib/store";
import type { CompanionProfile, RuntimeSettings } from "@/lib/types";
import { isLang } from "@/lib/i18n";
import { SHOP_COUNTRIES, SHOP_CURRENCIES } from "@/lib/shop";
import { parseFavorites, type EngineSettings } from "@/lib/models";
import { parseFreeModels } from "@/lib/free-llm";
import { sanitizeErrorMessage, validateSafeAssetUrl } from "@/lib/security";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      companion?: Partial<CompanionProfile>;
      settings?: Partial<RuntimeSettings>;
    };

    const { companion, settings } = updateState((state) => {
      if (body.companion && typeof body.companion === "object") {
        const c = body.companion;
        if (typeof c.name === "string" && c.name.trim()) {
          state.companion.name = c.name.trim().slice(0, 64);
        }
        if (typeof c.vibe === "string") {
          state.companion.vibe = c.vibe.trim().slice(0, 120);
        }
        if (typeof c.emoji === "string") {
          state.companion.emoji = c.emoji.trim().slice(0, 16);
        }
        if (typeof c.avatarUrl === "string" && c.avatarUrl.trim()) {
          state.companion.avatarUrl = validateSafeAssetUrl(c.avatarUrl);
        }
        if (typeof c.standingAvatarUrl === "string" && c.standingAvatarUrl.trim()) {
          state.companion.standingAvatarUrl = validateSafeAssetUrl(c.standingAvatarUrl);
        }
      }

      if (body.settings?.freeModels !== undefined) state.settings.freeModels = parseFreeModels(body.settings.freeModels);
      if (body.settings?.favoriteModels !== undefined) state.settings.favoriteModels = parseFavorites(body.settings.favoriteModels);
      const engine = state.settings as RuntimeSettings & EngineSettings;
      const next = body.settings as (Partial<RuntimeSettings> & EngineSettings) | undefined;
      if (typeof next?.autoSwitch === "boolean") engine.autoSwitch = next.autoSwitch;
      if (typeof next?.keepAwake === "boolean") engine.keepAwake = next.keepAwake;
      if (typeof next?.memoryPaused === "boolean") engine.memoryPaused = next.memoryPaused;
      if (isLang(next?.language)) engine.language = next!.language;
      if (next?.shopCountry === "" || SHOP_COUNTRIES.some((c) => c[0] === next?.shopCountry)) engine.shopCountry = next!.shopCountry;
      if (next?.shopCurrency === "" || SHOP_CURRENCIES.includes(next?.shopCurrency ?? "-")) engine.shopCurrency = next!.shopCurrency;
      return state;
    });
    return NextResponse.json({ companion, settings });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 400 }
    );
  }
}
