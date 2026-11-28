import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = process.cwd();
const read = (relativePath: string) =>
  readFileSync(path.join(ROOT, relativePath), "utf8");

test("les médias source restent distincts des références d'identité strictes", () => {
  const contracts = read("lib/aiMediaGenerationContracts.ts");
  const generator = read("app/dashboard/_components/MediaGenerator.tsx");
  const hook = [read("app/dashboard/_hooks/useMediaGeneration.ts"), read("lib/mediaGenerationClientRequest.ts")].join("\n");

  assert.match(contracts, /let inspirationImages = normalizeInspirationImages/);
  assert.match(contracts, /const requiredCharacterReferences = inspirationImages\.filter/);
  assert.match(
    contracts,
    /image\.role === "character" && image\.usage === "required"/
  );
  assert.match(contracts, /const strictIdentityReferenceRequested =/);
  assert.match(
    contracts,
    /identityMode !== "auto" &&[\s\S]{0,40}characterReferences\.length > 0/
  );
  assert.doesNotMatch(contracts, /kind !== "video"[\s\S]{0,180}inspiration/);
  assert.match(generator, /const strictIdentityReferenceMode =/);
  assert.match(generator, /role: MediaGenerationReferenceRole/);
  assert.match(generator, /image\.role === args\.role/);
  assert.match(generator, /identityMode: effectiveIdentityMode/);
  assert.match(generator, /inspirationImages: mediaSourceMode === "real" \? inspirationImages : \[\]/);
  assert.doesNotMatch(
    generator,
    /kind === "video" && peopleMode !== "none" \? \(\s*<>[\s\S]{0,200}ai_generator_video_character_label/,
  );
  assert.match(hook, /function hasStrictIdentityReferences/);
  assert.match(hook, /identityMode:[\s\S]*?request\.peopleMode !== "none"/);
  assert.match(hook, /inspirationImages: request\.inspirationImages\?\.length/);
  assert.doesNotMatch(hook, /request\.peopleMode !== "none" \? request\.inspirationImages/);
});

test("les moteurs image reçoivent les références sans repli photo silencieux", () => {
  const gateway = read("lib/aiMediaGateway.ts");
  const server = read("lib/aiMediaGenerationServer.ts");
  const route = read("app/api/media-generation/generate/route.ts");
  const publicErrors = read("lib/aiMediaGenerationPublicErrors.ts");
  const imageBranchStart = server.indexOf(
    'if (providerRequest.kind === "image")',
    server.indexOf("let normalized:"),
  );
  const imageBranchEnd = server.indexOf("\n  } else {", imageBranchStart);
  const imageBranch = server.slice(imageBranchStart, imageBranchEnd);

  assert.match(gateway, /identityReferences\?: readonly Buffer\[\]/);
  assert.match(gateway, /referenceRoles\?: ReadonlyArray/);
  assert.match(gateway, /const referenceImages = \[[\s\S]*?\.\.\.providedReferences/);
  assert.match(gateway, /images: referenceImages/);
  assert.match(gateway, /ai_image_identity_not_generated/);
  assert.match(gateway, /generateAiMediaImageWithGoogle/);
  assert.match(gateway, /DEFAULT_GOOGLE_IMAGE_MODEL = "gemini-3\.1-flash-image"/);
  assert.match(gateway, /response_format: \{[\s\S]*?type: "image"/);
  assert.match(gateway, /mime_type: "image\/jpeg"/);
  assert.doesNotMatch(gateway, /inputFidelity/);
  assert.match(gateway, /Ne (?:pas )?préserver ni recopier (?:son|aucune) identité/);
  assert.match(gateway, /décor de référence/);
  assert.match(gateway, /produit à intégrer/);
  assert.match(server, /\(\{ role, usage, characterIndex \}\)/);
  assert.match(gateway, /"role" \| "usage" \| "characterIndex"/);
  assert.match(
    gateway,
    /reference\.role === "character" && reference\.usage === "required"/,
  );
  assert.match(gateway, /usage === "inspiration"/);
  assert.match(gateway, /Ne (?:pas )?préserver ni recopier (?:son|aucune) identité/);
  assert.match(gateway, /Détecter toutes les personnes distinctes visibles/);
  assert.match(gateway, /les mettre naturellement en action/);
  assert.match(
    server,
    /role === "character" &&[\s\S]{0,120}usage === "required"/,
  );
  assert.doesNotMatch(gateway, /catch[\s\S]{0,400}generateImage\([\s\S]{0,250}args\.prompt/);
  assert.match(server, /prepareAiMediaIdentityReferences\(args\.request\.inspirationImages\)/);
  assert.match(server, /identityReferences: preparedIdentityReferences\.buffers/);
  assert.match(server, /identityMode: providerRequest\.identityMode/);
  assert.match(imageBranch, /generateAiMediaImageWithGoogle\(/);
  assert.match(imageBranch, /generateAiMediaImageWithTechnicalFallback/);
  const fallback = read("lib/aiMediaImageFallback.ts");
  const technical = read("lib/aiMediaTechnicalFallback.ts");
  assert.match(fallback, /input\.identityMode !== "auto"/);
  assert.match(technical, /account\.\?limit\|guard\.\?unavailable/);
  assert.match(imageBranch, /ai_image_provider_output_invalid/);
  assert.doesNotMatch(imageBranch, /getLocalFallbackFrame\(/);
  assert.doesNotMatch(imageBranch, /createReferenceIdentityMontage\(/);
  assert.doesNotMatch(imageBranch, /inrcy-local-composer/);
  assert.doesNotMatch(imageBranch, /image_local_fallback/);
  assert.match(route, /classifyAiMediaGenerationError/);
  assert.match(publicErrors, /AI_MEDIA_IMAGE_IDENTITY_REFERENCE_REJECTED/);
  assert.match(publicErrors, /AI_MEDIA_IMAGE_PROVIDERS_UNAVAILABLE/);
  assert.match(publicErrors, /Le moteur n’a pas pu respecter l’identité/);
});

test("aucune photo ni empreinte de photo n'est persistée dans les traces", () => {
  const route = read("app/api/media-generation/generate/route.ts");
  const server = read("lib/aiMediaGenerationServer.ts");
  const preferences = read("lib/aiMediaGenerationPreferences.ts");

  for (const source of [route, server, preferences]) {
    assert.doesNotMatch(source, /inspiration_image_sha256/);
    assert.doesNotMatch(source, /identity_reference_base64/);
  }
  assert.match(route, /inspiration_image_count/);
  assert.match(server, /inspiration_image_count/);
  assert.match(preferences, /cannot retain uploaded image bytes/);
});

test("iNrStudio accepte le catalogue image Booster et convertit les formats navigateur incompatibles", () => {
  const generator = read("app/dashboard/_components/MediaGenerator.tsx");
  const freeGenerator = read("app/dashboard/_components/MediaFreeGenerator.tsx");
  const referenceClient = read("lib/mediaGenerationReferenceClient.ts");
  const inspirationPolicy = read("lib/studioInspirationImagePolicy.ts");
  const uploadPolicy = read("lib/mediaUploadPolicy.ts");
  const uploadIntent = read("app/api/media-pipeline/upload-intent/route.ts");
  const conversionRoute = read(
    "app/api/media-generation/normalize-reference/route.ts",
  );

  for (const form of [generator, freeGenerator]) {
    assert.match(form, /INR_MEDIA_ALLOWED_IMAGE_MIME_TYPES/);
    assert.match(form, /INR_MEDIA_ALLOWED_IMAGE_EXTENSIONS/);
    assert.doesNotMatch(form, /INR_MEDIA_ALLOWED_VIDEO_|prepareVideoReferenceFrame/);
    assert.match(form, /assertStudioInspirationImageMetadata/);
    assert.match(form, /ai_generator_inspiration_images_only/);
    assert.match(form, /imagesOnly: true/);
    assert.match(form, /accept="image"/);
  }
  assert.equal((generator.match(/accept=\{INSPIRATION_IMAGE_ACCEPT\}/g) || []).length, 2);
  assert.match(freeGenerator, /accept=\{IMAGE_ACCEPT\}/);
  assert.doesNotMatch(generator, /INSPIRATION_MEDIA_ACCEPT/);
  assert.doesNotMatch(freeGenerator, /VIDEO_ACCEPT/);
  assert.match(generator, /htmlFor="ai-media-reference-multiple"/);
  assert.match(generator, /export \{ prepareMediaGenerationImageReference \} from "@\/lib\/mediaGenerationReferenceClient"/);
  assert.match(freeGenerator, /from "@\/lib\/mediaGenerationReferenceClient"/);
  assert.match(referenceClient, /target: "ai_identity_reference"/);
  assert.match(referenceClient, /prepareInspirationImageInBrowser/);
  assert.match(referenceClient, /prepareInspirationImageOnServer/);
  assert.match(referenceClient, /await assertStudioInspirationImageFile\(file\);[\s\S]*?return await prepareInspirationImageInBrowser\(file\)/);
  assert.match(inspirationPolicy, /type\.startsWith\("video\/"\)/);
  assert.match(inspirationPolicy, /VIDEO_EXTENSIONS\.has\(extension\)/);
  assert.match(inspirationPolicy, /studioInspirationBytesAreVideo\(prefix\)/);
  assert.match(inspirationPolicy, /"avif"[\s\S]*?"heic"/);
  assert.match(referenceClient, /export async function prepareVideoReferenceFrame/);
  assert.match(uploadPolicy, /"ai_identity_reference"/);
  assert.match(uploadIntent, /folder: "studio-identity-reference"/);
  assert.match(uploadIntent, /registerSource: false/);
  assert.match(conversionRoute, /normalizeImageAiPreviewBuffer/);
  assert.match(conversionRoute, /removeTransientReference\(storagePath\)/);
  assert.match(conversionRoute, /mimeType: "image\/jpeg"/);
  assert.doesNotMatch(conversionRoute, /\.from\("pro_media_library"\)/);
});
