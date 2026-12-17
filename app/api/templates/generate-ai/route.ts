import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";
import { asRecord } from "@/lib/tsSafe";
import {
  generateTemplateAiContent,
  TemplateAiGenerationError,
} from "@/lib/templateAiGeneration";
import { getSimpleFrenchErrorMessage } from "@/lib/userFacingErrors";

// The shared generation budget lasts up to 90 s, including the recovery pass.
export const maxDuration = 120;

export async function POST(req: Request) {
  const deadlineAt = Date.now() + (maxDuration - 10) * 1000;
  try {
    const { supabase, authUserId, errorResponse, activeUserId } = await requireUser();
    if (errorResponse) return errorResponse;

    const body = asRecord(await req.json().catch(() => ({})) as unknown);
    const generated = await generateTemplateAiContent({
      supabase,
      userId: activeUserId,
      quotaUserId: activeUserId,
      actorUserId: authUserId,
      aiFeature: "templates.generate",
      deadlineAt,
      input: body,
    });

    return NextResponse.json(generated);
  } catch (e) {
    if (e instanceof TemplateAiGenerationError) {
      return NextResponse.json(
        {
          error: getSimpleFrenchErrorMessage(e, "La génération IA n’a pas pu aboutir."),
          ...(e.code ? { code: e.code } : {}),
        },
        { status: e.status, headers: e.headers },
      );
    }

    console.error("templates/generate-ai", { status: 500 });
    return NextResponse.json({ error: "La génération IA n’a pas pu aboutir." }, { status: 500 });
  }
}
