import { readFileSync as readSubmissionSource } from "node:fs";
const submission = readSubmissionSource(new URL("../../app/dashboard/booster/publier/publicationSubmission.ts", import.meta.url), "utf8");
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(path, "utf8");
const shellFr = JSON.parse(read("messages/fr-FR/shell.json"));

function sourceSection(source: string, startToken: string, endToken: string) {
  const start = source.indexOf(startToken);
  assert.ok(start >= 0, `${startToken} doit être présent`);
  const end = source.indexOf(endToken, start + startToken.length);
  assert.ok(end > start, `${endToken} doit suivre ${startToken}`);
  return source.slice(start, end);
}

function assertOrdered(source: string, tokens: string[]) {
  let previousIndex = -1;
  for (const token of tokens) {
    const index = source.indexOf(token, previousIndex + 1);
    assert.ok(
      index > previousIndex,
      `${token} doit rester dans l'ordre attendu`
    );
    previousIndex = index;
  }
}

test("Booster délègue les actions média à iNrStudio et réinsère le résultat", () => {
  const hook = read("app/dashboard/_hooks/useMediaGeneration.ts");
  const publishModal = read("app/dashboard/booster/publier/PublishModal.tsx");
  const intentPanel = read(
    "app/dashboard/booster/publier/components/PublishIntentPanel.tsx"
  );
  const mediaPanel = read(
    "app/dashboard/booster/publier/components/PublishMediaPoolPanel.tsx"
  );

  assert.match(hook, /\/api\/media-generation\/quota/);
  assert.match(hook, /\/api\/media-generation\/generate/);
  assert.match(hook, /ACTIVE_INRCY_ACCOUNT_EVENT/);
  assert.match(hook, /MediaGenerationAccountChangedError/);
  for (const field of [
    "requestId",
    "kind",
    "subjectSource",
    "idea",
    "withText",
    "textKeywords",
    "withMusic",
    "withNarration",
    "narrationVoice",
    "narrationVoiceVariant",
    "format",
    "typology",
    "visualStyle",
    "imageStyle",
    "shotType",
    "peopleMode",
    "creativity",
    "useBrandColors",
    "logoMode",
    "videoEngine",
    "durationSeconds",
    "source",
  ]) {
    assert.ok(
      hook.includes(field),
      `${field} doit rester dans le contrat client`
    );
  }
  assert.doesNotMatch(hook, /\binstruction\b/);
  assert.match(hook, /const textMode = resolveMediaGenerationTextMode\(request\)/);
  assert.match(hook, /withText: textMode !== "none"/);
  assert.match(hook, /textKeywords: textMode === "ai" \? request\.textKeywords : \[\]/);
  assert.doesNotMatch(hook, /withText: request\.kind === "image"/);

  assert.match(publishModal, /from "@\/lib\/inrStudioNavigation"/);
  assert.match(publishModal, /createInrStudioHandoff\(\{/);
  assert.match(publishModal, /tab: "generate"[\s\S]*?origin: "booster-publish"/);
  assert.match(publishModal, /openInrStudioImageTool = async \([\s\S]*?tab: "modify" \| "retouch"/);
  assert.match(publishModal, /let studioFile = sourceFile \|\| null/);
  assert.match(publishModal, /if \(recoveredImage\) \{[\s\S]*?fetch\(recoveredImage\.canonicalUrl/);
  assert.match(publishModal, /source: \{[\s\S]*?file: studioFile,[\s\S]*?url: recoveredImage\?\.canonicalUrl \|\| sourceUrl/);
  assert.match(publishModal, /context: \{[\s\S]*?channel,[\s\S]*?imageKey,/);
  assert.match(
    publishModal,
    /pendingStudioReturn\.action === "retouch"[\s\S]*?pendingStudioReturn\.action === "modify"/,
  );
  assert.match(
    publishModal,
    /loadedPublicationDraftId !== expectedDraftId[\s\S]*?return;/,
  );
  assert.match(
    publishModal,
    /replaceImageFile\(imageKey, file, returnedItem\)/,
  );
  assert.match(publishModal, /addMediaLibrarySelection\(/);
  assert.match(publishModal, /\[returnedItem\]/);
  assert.match(publishModal, /\{ kind: "publication" \}/);
  assert.doesNotMatch([publishModal, submission].join("\n"), /<MediaGeneratorModal/);
  assert.match(intentPanel, /onGenerateMedia/);
  assert.match(mediaPanel, /onClick=\{\(\) => paidActionsLocked \? openSubscription\(\) : onGenerate\(kind\)\}/);
  assert.match(publishModal, /onGenerate=\{\(kind\) => void openInrStudioGenerator\(kind\)\}/);
  assert.doesNotMatch(intentPanel, /onGenerateImage|onGenerateVideo/);
  assert.doesNotMatch(mediaPanel, /onGenerateImage|onGenerateVideo/);
  assert.equal(
    existsSync(
      "app/dashboard/booster/publier/components/PublishMediaGeneratorModal.tsx"
    ),
    false
  );
});

test("les nouvelles tentatives réutilisent un identifiant seulement quand le résultat serveur reste incertain", () => {
  const hook = read("app/dashboard/_hooks/useMediaGeneration.ts");

  assert.match(hook, /pendingGenerationAttemptRef/);
  assert.match(hook, /previousAttempt\?\.key === attemptKey/);
  assert.match(hook, /\? previousAttempt\.requestId\s*: createRequestId\(\)/);
  assert.match(hook, /AI_MEDIA_GENERATION_IN_PROGRESS/);
  assert.match(hook, /AI_MEDIA_FINALIZATION_PENDING/);
  assert.match(hook, /clearCurrentAttempt\(\);/);
  assert.match(
    hook,
    /const reset = useCallback\(\(\) => \{[\s\S]*?pendingGenerationAttemptRef\.current = null/
  );
  assert.match(hook, /function estimateGenerationProgress/);
  assert.match(hook, /renderTimeConstant = kind === "video" \? 55 : 35/);
  assert.match(hook, /Math\.max\(current, Math\.min\(94, estimated\)\)/);
  assert.doesNotMatch(hook, /Math\.min\(94, Math\.max\(current, estimated\)\)/);
});

test("une génération peut être arrêtée avec confirmation et propagation serveur", () => {
  const hook = read("app/dashboard/_hooks/useMediaGeneration.ts");
  const generator = read("app/dashboard/_components/MediaGenerator.tsx");
  const route = read("app/api/media-generation/generate/route.ts");
  const freeGenerator = read("app/dashboard/_components/MediaFreeGenerator.tsx");
  const creationWorkspace = read("app/dashboard/_components/MediaGenerationCreationWorkspace.tsx");
  const provider = read("lib/aiVideoProviderGoogleVeo.ts");
  const omniProvider = read("lib/aiVideoProviderGoogleOmni.ts");
  const composer = read("lib/aiMediaGeneratedVideo.ts");

  assert.match(hook, /new AbortController\(\)/);
  assert.match(hook, /signal: controller\.signal/);
  assert.match(hook, /const cancelGeneration = useCallback/);
  assert.match(creationWorkspace, /role="alertdialog"/);
  assert.match(creationWorkspace, /ai_generator_stop_confirm_cost_warning/);
  for (const parent of [generator, freeGenerator]) {
    assert.match(parent, /<MediaGenerationCreationWorkspace/);
    assert.match(parent, /handleConfirmGenerationStop=\{handleConfirmGenerationStop\}/);
    assert.match(parent, /cancelGeneration\(\)/);
  }
  assert.match(route, /classifyAiMediaGenerationError/);
  assert.match(read("lib/aiMediaGenerationPublicErrors.ts"), /AI_MEDIA_GENERATION_CANCELLED/);
  assert.match(route, /createAiMediaBillingGate\(request\.signal/);
  assert.equal((route.match(/signal: gate\.signal, deadlineAt, onBillingStarted: \(\) => gate\.lock\(\)/g) || []).length, 2,
    "JSON and streaming both retain the caller billing gate and the original deadline");
  assert.match(route, /gate\.disconnect\(\)/);
  assert.match(provider, /args\.signal\?\.addEventListener\("abort"/);
  assert.match(
    omniProvider,
    /args\.generationArgs\.signal\?\.addEventListener\("abort"/
  );
  assert.match(composer, /signal: args\.signal/);
});

test("iNrStudio conserve ses quatre réglages en onglets avec l'aperçu sur la même page", () => {
  const hook = read("app/dashboard/_hooks/useMediaGeneration.ts");
  const generator = read("app/dashboard/_components/MediaGenerator.tsx");
  const generatorStyles = read(
    "app/dashboard/_components/MediaGenerator.module.css"
  );
  const editorStyles = read("app/dashboard/_components/MediaGenerationCreationWorkspace.module.css");
  const engineControls = read("app/dashboard/_components/MediaEngineCreditControls.tsx");

  assert.deepEqual(
    [...generator.matchAll(/data-generator-block="([^"]+)"/g)].map(
      (match) => match[1]
    ),
    ["subject", "selection", "direction", "finish"]
  );
  assert.match(generator, /className=\{`\$\{styles\.essentialGrid\} \$\{editorStyles\.settingsPanels\}`\}/);
  assert.match(generator, /<MediaGenerationSettingsTabs/);
  for (const id of ["subject", "selection", "direction", "finish"]) {
    assert.match(generator, new RegExp(`hidden=\\{activeSettingsTab !== "${id}"\\}`));
  }
  assert.match(generator, /className=\{editorStyles\.previewPane\}>\{preview\}/);
  assert.doesNotMatch(generator, /expandedStep|footerEnginePicker/);
  assert.equal(
    (generator.match(/<RememberPreferenceControl/g) || []).length,
    3
  );
  assert.match(generator, /handleRememberPreferenceGroup/);
  assert.match(generator, /savePreferenceBlock\(1, checked, block1\)/);
  assert.match(generator, /savePreferenceBlock\(2, checked, block2\)/);
  assert.match(generator, /savePreferenceBlock\(3, checked, block3\)/);
  assert.match(generator, /savePreferenceBlock\(4, checked, block4\)/);
  assert.match(generator, /savePreferenceBlock\(5, checked, block5\)/);
  assert.match(generator, /savePreferenceBlock\(6, checked, block6\)/);
  assert.match(generator, /id: "publication"/);
  assert.match(generator, /id: "custom"/);
  assert.match(generator, /id: "profile"/);
  assert.match(generator, /<MediaSubjectVoiceButton/);
  assert.match(
    generator,
    /\(\["ai", "criteria", "real"\] as const\)\.map/
  );
  assert.match(generator, /data-testid="ai-media-criteria-panel"/);
  assert.match(generator, /AI_PEOPLE_CRITERIA\.map/);
  assert.match(generator, /AI_SETTING_CRITERIA\.map/);
  assert.match(generator, /AI_FOCUS_CRITERIA\.map/);
  assert.match(generator, /kind === "image" \? \([\s\S]*?<span>\{i18nT\("type_de_creation_0e332577"\)\}<\/span>/);
  assert.equal(shellFr.type_de_creation_0e332577, "Type de création");
  assert.match(generator, /value=\{imagePurpose\}[\s\S]*?IMAGE_PURPOSES\.map/);
  assert.match(generator, /getMediaVideoDurationChoices\(videoMaxDurationSeconds\)/);
  assert.match(generator, /onDurationSceneChange=\{\(seconds, mode\) => \{ setDurationSeconds\(seconds\); setVideoSceneMode\(mode\); \}\}/);
  assert.match(engineControls, /availableDurationOptions\(props\.videoEngine, selectedResolution, maximumDuration, props\.automaticSceneMode, props\.referenceCount, props\.heygenVideoMode\)/);
  assert.match(engineControls, /\.filter\(\(option\) => option\.durationSeconds <= maximumDuration &&/);
  assert.doesNotMatch(generator, /setDurationSeconds\(\(current\)/);
  assert.doesNotMatch(generator, /\(\["single", "multi"\] as const\)\.map/);
  assert.match(engineControls, /durationSceneOptions\.map/);
  assert.match(generator, /\["none", "ai_generator_redesign_text_none"\]/);
  assert.match(generator, /\["ai", "ai_generator_redesign_text_ai"\]/);
  assert.match(generator, /\["exact", "ai_generator_redesign_text_exact"\]/);
  assert.match(generator, /ai_generator_brand_colors/);
  assert.match(generator, /ai_generator_logo_label/);
  assert.match(generator, /\(\["voiceover", "characters"\] as const\)\.map/);
  assert.match(generator, /teamVideoSpeechMode === "voiceover" \? \(/);

  const generation = sourceSection(
    generator,
    "const performGeneration",
    "const handleGenerate"
  );
  assert.match(generation, /inputMode: "essential"/);
  assert.match(
    generation,
    /inspirationImages: mediaSourceMode === "real" \? inspirationImages : \[\]/
  );
  assert.match(generation, /generationMode:/);
  assert.match(generation, /peopleCriterion:/);
  assert.match(generation, /settingCriterion:/);
  assert.match(generation, /focusCriterion:/);
  assert.match(generation, /textMode: textMode/);
  assert.match(generation, /exactText: exactText/);
  assert.match(generation, /sceneMode: kind === "video" \? videoSceneMode/);
  assert.match(generation, /connectScenes:/);
  assert.match(hook, /request\.inputMode === "essential"/);

  assert.match(editorStyles, /\.editorBody\s*\{[^}]*grid-template-columns:var\(--studio-editor-columns,/);
  const layoutTokens = read("app/dashboard/_components/MediaGeneratorModal.module.css");
  assert.match(layoutTokens, /--studio-editor-columns:\s*minmax\(0,\s*44fr\) minmax\(0,\s*56fr\)/);
  for (const file of ["MediaModifier", "MediaRetoucher", "MediaVideoRetoucher"]) {
    const layout = read(`app/dashboard/_components/${file}.module.css`);
    assert.match(layout, /grid-template-columns:\s*var\(--studio-editor-columns,/);
    assert.match(layout, /gap:\s*var\(--studio-editor-gap,/);
  }
  const selectStyles = generatorStyles.match(/\.studioSelect[^{}]*\{([^}]+)\}/)?.[1];
  assert.ok(selectStyles, "Studio select style block is present");
  assert.match(selectStyles, /background-color:\s*#10244a/);
  assert.match(selectStyles, /background-image:\s*url\(/);
  assert.match(generatorStyles, /\.essentialCardHeader \.rememberPreference/);
  assert.match(editorStyles, /@media\s*\(max-width:760px\)\s*\{\s*\.editorBody\s*\{[^}]*flex-direction:column/);
});

test("les références s’ajoutent immédiatement avec leur rôle, leur utilisation et une voix optionnelle en vidéo", () => {
  const generator = read("app/dashboard/_components/MediaGenerator.tsx");
  const styles = read("app/dashboard/_components/MediaGenerator.module.css");

  assert.doesNotMatch(generator, /detect-reference|classifyAppendedReference/);
  assert.equal(
    existsSync("app/api/media-generation/detect-reference/route.ts"),
    false
  );
  assert.match(generator, /insertion === "append" \? "character" : role/);
  assert.match(generator, /usage: insertion === "append"\s*\? "required"/);
  const indexing = sourceSection(
    read("lib/mediaGenerationReferenceCollection.ts"),
    "function normalizeCharacterReferenceIndexes",
    "function orderReferences"
  );
  assert.doesNotMatch(indexing, /role: "inspiration"/);
  assert.match(generator, /referenceRoleLimitError/);
  assertOrdered(generator, [
    "className={styles.referenceTileHeader}",
    "className={styles.referenceTileControls}",
    "type_de_la_reference_value_eae7d30a",
    "utilisation_de_la_reference_value_41ca8a07",
  ]);
  for (const [key, label] of [["personne_6691d67a", "Personne"], ["decor_97d1aaca", "Décor"], ["produit_ff673dc2", "Produit"], ["obligatoire_389b678a", "Obligatoire"], ["inspiration_2868202f", "Inspiration"]]) {
    assert.ok(generator.includes(key), key);
    assert.equal(shellFr[key], label);
  }
  assert.match(generator, /i18nT\(role\.labelKey\)/);
  assert.match(generator, /className=\{styles\.referenceInfo\}/);
  assert.match(styles, /\.referenceInfo p \{[\s\S]*?position: absolute/);
  assert.doesNotMatch(generator, /className=\{styles\.referenceEditor\}/);
});

test("iNrStudio garde toutes les consignes accessibles sur un PC compact", () => {
  const generatorStyles = read(
    "app/dashboard/_components/MediaGenerator.module.css"
  );
  const modalStyles = read(
    "app/dashboard/_components/MediaGeneratorModal.module.css"
  );
  const compactGenerator = sourceSection(
    generatorStyles,
    "@media (min-width: 1101px) and (max-height: 839px)",
    "@media (min-width: 1101px) and (max-height: 760px)"
  );
  const compactModal = sourceSection(
    modalStyles,
    "@media (min-width: 1101px) and (max-height: 839px)",
    "@media (max-width: 620px)"
  );

  assert.match(
    compactGenerator,
    /\.generator\s*\{[\s\S]*?height:\s*auto;[\s\S]*?overflow:\s*visible;/
  );
  assert.match(
    compactGenerator,
    /\.essentialGrid\s*\{[\s\S]*?grid-template-rows:\s*auto auto;[\s\S]*?overflow:\s*visible;/
  );
  assert.match(
    generatorStyles,
    /\.generator \.creationCard,\s*\.generator \.mediaCard,\s*\.generator \.directionCard,\s*\.generator \.finishCard\s*\{[\s\S]*?height:\s*auto;[\s\S]*?overflow:\s*visible;/
  );
  assert.match(compactModal, /\.body\s*\{[\s\S]*?overflow-y:\s*auto;/);
});

test("le header mobile sépare l'action et le type de média sur deux lignes", () => {
  const modalStyles = read(
    "app/dashboard/_components/MediaGeneratorModal.module.css"
  );

  assert.match(
    modalStyles,
    /@media \(max-width: 620px\)[\s\S]*?\.heading\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\);[\s\S]*?grid-template-rows:\s*auto auto;/
  );
  assert.match(
    modalStyles,
    /@media \(max-width: 620px\)[\s\S]*?\.heading \.studioTabs\s*\{[\s\S]*?grid-row:\s*1;/
  );
  assert.match(
    modalStyles,
    /@media \(max-width: 620px\)[\s\S]*?\.mediaTypeTabs\s*\{[\s\S]*?grid-row:\s*2;/
  );
});

test("la revue vidéo reste entière dans l'aperçu et en plein écran mobile", () => {
  const creationWorkspace = read("app/dashboard/_components/MediaGenerationCreationWorkspace.tsx");
  const generatorStyles = read(
    "app/dashboard/_components/MediaGenerator.module.css"
  );

  assert.match(creationWorkspace, /resolveAiMediaPreviewFormat\(\{/);
  assert.match(creationWorkspace, /fallback:\s*generationResult\.format/);
  assert.match(creationWorkspace, /data-format=\{resultPreviewFormat\}/);
  assert.match(
    generatorStyles,
    /\.previewFrame\s*\{[\s\S]*?position:\s*relative;/
  );
  assert.match(
    generatorStyles,
    /\.previewFrame video\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?inset:\s*0;[\s\S]*?min-width:\s*0;[\s\S]*?min-height:\s*0;[\s\S]*?object-fit:\s*contain\s*!important;[\s\S]*?object-position:\s*50% 50%;/
  );
  assert.match(creationWorkspace, /<MediaLibraryVideo[^>]*objectFit:\s*"contain"/);
  assert.doesNotMatch(creationWorkspace, /<(?:video|MediaLibraryVideo)[^>]*objectFit:\s*"cover"/);
  assert.match(read("app/dashboard/mediatheque/MediaLibraryVideo.tsx"), /<video \{\.\.\.props\}/);
  assert.match(
    generatorStyles,
    /\.previewFrame video:fullscreen,\s*\.previewFrame video:-webkit-full-screen,\s*\.previewFrame:fullscreen video,\s*\.previewFrame:-webkit-full-screen video\s*\{[\s\S]*?width:\s*100vw\s*!important;[\s\S]*?height:\s*100vh\s*!important;[\s\S]*?min-width:\s*0\s*!important;[\s\S]*?min-height:\s*0\s*!important;[\s\S]*?object-fit:\s*contain\s*!important;[\s\S]*?object-position:\s*50% 50%\s*!important;[\s\S]*?background:\s*#000\s*!important;/
  );
  assert.match(
    generatorStyles,
    /@media \(max-width: 900px\)[\s\S]*?\.previewViewport\s*\{[\s\S]*?grid-column:\s*1;[\s\S]*?grid-row:\s*2;/
  );
});

test("fermer toute revue exige une confirmation, y compris depuis le Menu", () => {
  const modal = read("app/dashboard/_components/MediaGeneratorModal.tsx");
  const requestClose = sourceSection(
    modal,
    "const requestClose",
    "const cancelClose"
  );

  assert.match(requestClose, /if \(requiresCloseConfirmation\)/);
  assert.doesNotMatch(requestClose, /acceptMode/);
  assert.doesNotMatch(requestClose, /onAccepted/);
  assert.match(modal, /role="alertdialog"/);
  assert.match(modal, /onResultChange=\{handleResultChange\}/);
  assert.match(modal, /beforeunload/);
  for (const key of [
    "ai_generator_close_confirm_title",
    "ai_generator_close_confirm_description",
    "ai_generator_close_confirm_cancel",
    "ai_generator_close_confirm_leave",
    "ai_generator_close_library_title",
    "ai_generator_close_library_description",
    "ai_generator_close_library_leave",
  ]) {
    assert.ok(modal.includes(key), `${key} doit protéger la fermeture`);
  }
});

test("iNrStudio reçoit le handoff et retourne le média avec son contexte", () => {
  const studio = read(
    "app/dashboard/generer-media/MediaGeneratorStudioClient.tsx"
  );
  const studioStyles = read(
    "app/dashboard/generer-media/mediaGeneratorStudio.module.css"
  );
  const edition = read("lib/dashboardEdition.ts");
  const desktopMenu = read("app/dashboard/_components/DashboardTopbar.tsx");
  const mobileMenu = read("app/dashboard/_components/ResponsiveBottomNav.tsx");
  const dashboardFr = JSON.parse(read("messages/fr-FR/dashboard.json"));

  assert.match(studio, /<MediaGeneratorModal/);
  assert.match(studio, /source="studio"/);
  assert.match(studio, /readInrStudioHandoff/);
  assert.match(studio, /loadInrStudioHandoffSourceFile/);
  assert.match(studio, /const scopedAssistantDraft = !handoff && !embeddedHandoff && assistantDraft\?\.actorUserId === actorUserId && assistantDraft\.accountId === activeAccountId \? assistantDraft : null/);
  assert.match(studio, /initialTab=\{scopedAssistantDraft \? "generate" : initialTab\}/);
  assert.match(studio, /initialFreePrompt=\{scopedAssistantDraft\?\.draft\.prompt \|\| ""\}/);
  assert.match(studio, /initialMediaType=\{scopedAssistantDraft\?\.draft\.mediaType \|\| handoff\?\.source\?\.mediaType \|\| \(handoff\?\.context\.mediaType === "video" \? "video" : standaloneMediaType\)\}/);
  assert.match(studio, /setInitialTab\(nextHandoff\?\.tab \|\| fallbackTab\)/);
  assert.match(studio, /initialSource=\{initialSource\}/);
  assert.match(studio, /acceptMode=\{handoff \? "insert" : "library"\}/);
  assert.match(studio, /context: handoff\.context/);
  assert.match(studio, /buildInrStudioReturnHref\(handoff\)/);
  assert.match(studio, /buildInrStudioAbandonHref\(handoff\)/);
  assert.match(studio, /handoffOriginLabel=\{getInrStudioOriginLabel\(handoff\?\.origin\)\}/);
  assert.match(studio, /onAbandonHandoff=\{abandonStudio\}/);
  assert.doesNotMatch(studio, /router\.replace\("\/dashboard\/mediatheque"\)/);
  assert.match(read("app/dashboard/_components/MediaGeneratorModal.tsx"), /href="\/dashboard\/mediatheque"/);
  assert.doesNotMatch(studio, /heroTop|heroBottom|ai_studio_quota_badge/);
  assert.doesNotMatch(studioStyles, /\.heroTop|\.heroBottom|\.sideCard/);
  assert.doesNotMatch(edition, /dashboard\/generer-media/);
  assert.match(read("lib/mobileShortcutPolicy.ts"), /id: "media_studio", href: "\/dashboard\/generer-media"/);
  assert.equal(existsSync("lib/dashboardRequiredSetupAccess.ts"), false);
  assert.equal(existsSync("app/dashboard/generer-media/layout.tsx"), false);
  assert.doesNotMatch(desktopMenu, /onNavigateCta\("\/dashboard\/generer-media"\)/);
  assert.doesNotMatch(mobileMenu, /label=\{t\.userMenu\.mediaGenerator\}/);
  assert.equal(
    dashboardFr.userMenu.mediaGenerator,
    "Studio Médias",
    "l’entrée du menu global doit utiliser le nom du studio"
  );
});

test("un handoff iNrStudio protège la sortie et utilise un CTA média unique", () => {
  const modal = read("app/dashboard/_components/MediaGeneratorModal.tsx");
  const imageRetoucher = read(
    "app/dashboard/_components/MediaRetoucher.tsx"
  );
  const videoRetoucher = read(
    "app/dashboard/_components/MediaVideoRetoucher.tsx"
  );
  const navigation = read("lib/inrStudioNavigation.ts");

  assert.match(modal, /const requiresCloseConfirmation = hasEditableDraft \|\| hasPendingWork \|\| hasExternalHandoff/);
  assert.match(modal, /requestStudioTab/);
  assert.match(modal, /requestMediaType/);
  assert.match(modal, /ai_studio_origin_return/);
  assert.match(modal, /ai_studio_origin_abandon/);
  assert.match(modal, /onAbandonHandoff/);
  assert.match(imageRetoucher, /\? i18nT\("utiliser_ce_media_5cc61021"\)/);
  assert.match(videoRetoucher, /\? i18nT\("utiliser_ce_media_5cc61021"\)/);
  assert.equal(shellFr.utiliser_ce_media_5cc61021, "Utiliser ce média");
  assert.match(navigation, /buildInrStudioAbandonHref/);
  assert.match(navigation, /getInrStudioOriginLabel/);
});

test("Booster conserve les outils de Médias dans son sélecteur de références", () => {
  const intentPanel = read("app/dashboard/booster/publier/components/PublishIntentPanel.tsx");
  const picker = read("app/dashboard/booster/publier/components/PublishReferencePicker.tsx");
  const mediaPanel = read("app/dashboard/booster/publier/components/PublishMediaPoolPanel.tsx");
  const topActions = sourceSection(intentPanel, "<PublishReferencePicker", "<div className={css.referenceThumbnails}");
  for (const callback of ["onPickImagesClick", "onPickVideoClick", "onGenerateMedia", "onOpenMediaLibrary", "onTakePhotoClick"]) {
    assert.ok(topActions.includes(callback), callback + " reste accessible dans Idée");
  }
  assertOrdered(picker, ['t("wizard_step_media")', 't("wizard_generate_media")', 't("wizard_media_library")', 't("wizard_file")']);
  assert.match(picker, /data-testid="booster-reference-add"/);
  assert.match(picker, /data-testid="booster-pdf-context-control"/);
  const lowerActions = sourceSection(mediaPanel, "const actions =", "return <>");
  assertOrdered(lowerActions, ["onPickImages : onPickVideo", "onGenerate(kind)", "onLibrary(kind)", "onClick={onCamera}"]);
  assert.match(mediaPanel, /actions\("image"\)/);
  assert.match(mediaPanel, /actions\("video"\)/);
  assert.match(lowerActions, /isMobile && kind === "image"/);
});

test("iNrSend délègue génération, modification et retouche à iNrStudio", () => {
  const details = read(
    "app/dashboard/mails/_components/MailboxDetailsModal.tsx"
  );
  const mailbox = read("app/dashboard/mails/MailboxClient.tsx");

  assert.match(mailbox, /createInrStudioHandoff\(\{/);
  assert.match(mailbox, /tab: "generate"[\s\S]*?origin: "inrsend-publish"/);
  assert.match(
    details,
    /launchPublicationMediaGenerator\(publicationMediaGeneratorBrief, stillCurrent\)/,
  );
  assert.match(mailbox, /openPublicationImageInStudio\([\s\S]*?tab: "modify" \| "retouch"/);
  assert.match(mailbox, /origin: "inrsend-publish"/);
  assert.match(mailbox, /context: \{[\s\S]*?channel,[\s\S]*?imageKey,/);
  assert.match(mailbox, /openPublicationVideoRetoucher/);
  assert.match(mailbox, /mediaType: "video"/);
  assert.match(mailbox, /videoTransformedVariants: video\.transformedVariants/);
  assert.match(details, /openPublicationVideoRetoucher\(activePublicationEntry\.key\)/);
  assert.doesNotMatch(details, /<BoosterVideoFormatManager/);
  assert.match(details, /studioReturn\.action === "retouch" \|\| studioReturn\.action === "modify"/);
  assert.match(details, /imageKey: String\(studioReturn\.context\.imageKey/);
  assert.doesNotMatch(details, /<MediaGeneratorModal/);
  assert.doesNotMatch(mailbox, /MailboxPublicationImageAdapterModal/);
  assert.match(details, /ai_generator_replace_title/);
  assert.match(details, /markPublicationEditDirty/);
  assert.match(
    details,
    /publicationMediaGeneratorBrief[\s\S]*?publicationEditForm\.title[\s\S]*?publicationEditForm\.content/
  );
  assert.match(mailbox, /publicationBrief,/);
});

test("toutes les langues contiennent la copie complète de la modale", () => {
  const requiredKeys = [
    "ai_generator_modal_title",
    "ai_generator_modal_subtitle",
    "ai_generator_group_creation_title",
    "ai_generator_group_creation_hint",
    "ai_generator_group_content_title",
    "ai_generator_group_content_hint",
    "ai_generator_group_art_title",
    "ai_generator_group_art_hint",
    "ai_generator_group_composition_title",
    "ai_generator_group_composition_hint",
    "ai_generator_group_identity_title",
    "ai_generator_group_identity_hint",
    "ai_generator_group_finish_title",
    "ai_generator_group_finish_hint",
    "ai_generator_instruction_label",
    "ai_generator_instruction_optional",
    "ai_generator_instruction_placeholder",
    "ai_generator_instruction_hint",
    "ai_generator_remember_settings",
    "ai_generator_preferences_saving",
    "ai_generator_preferences_load_error",
    "ai_generator_preferences_save_error",
    "ai_generator_step_subject",
    "ai_generator_subject_publication",
    "ai_generator_subject_publication_unavailable",
    "ai_generator_subject_profile",
    "ai_generator_subject_custom",
    "ai_generator_step_kind",
    "ai_generator_typology_title",
    "ai_generator_format_title",
    "ai_generator_style_title",
    "ai_generator_render_title",
    "ai_generator_render_label",
    "ai_generator_shot_label",
    "ai_generator_identity_title",
    "ai_generator_people_label",
    "ai_generator_creativity_label",
    "ai_generator_brand_colors",
    "ai_generator_logo_label",
    "ai_generator_finish_title",
    "ai_generator_generate_media",
    "ai_generator_with_text",
    "ai_generator_text_on_media",
    "ai_generator_text_inspiration_hint",
    "ai_generator_text_keywords_label",
    "ai_generator_text_keywords_hint",
    "ai_generator_text_keywords_placeholder",
    "ai_generator_text_keywords_counter",
    "ai_generator_text_keyword_add",
    "ai_generator_text_keyword_remove",
    "ai_generator_options_summary_text_keywords",
    "ai_generator_with_music",
    "ai_generator_inspiration_rules_title",
    "ai_generator_inspiration_rules_body",
    "ai_generator_video_character_label",
    "ai_generator_video_character_auto",
    "ai_generator_video_character_professional",
    "ai_generator_video_character_brand_avatar",
    "ai_generator_video_character_professional_photo_required",
    "ai_generator_video_character_avatar_reference_required",
    "ai_generator_video_character_consent_label",
    "ai_generator_video_character_consent_hint",
    "ai_generator_video_character_consent_required",
    "ai_generator_footer_consent_title",
    "ai_generator_final_authorization_short",
    "ai_generator_final_authorization_details",
    "ai_generator_footer_consent_confirmed",
    "ai_generator_reference_summary",
    "ai_generator_media_to_animate_title",
    "ai_generator_professional_photos_title",
    "ai_generator_avatar_reference_title",
    "ai_generator_reference_generic_hint",
    "ai_generator_reference_professional_hint",
    "ai_generator_reference_avatar_hint",
    "ai_generator_unlimited",
    "ai_generator_duration_8",
    "ai_generator_duration_16",
    "ai_generator_duration_24",
    "ai_generator_video_engine_title",
    "ai_generator_video_engine_omni",
    "ai_generator_video_engine_omni_hint",
    "ai_generator_video_engine_veo",
    "ai_generator_video_engine_veo_hint",
    "ai_generator_video_engine_result_omni",
    "ai_generator_video_engine_result_veo",
    "ai_generator_video_engine_result_omni_veo_fallback",
    "ai_generator_video_engine_result_veo_omni_fallback",
    "ai_generator_video_engine_result_local_fallback",
    "ai_generator_stage_profile",
    "ai_generator_stage_brand",
    "ai_generator_stage_storyboard",
    "ai_generator_stage_render",
    "ai_generator_edit_criteria",
    "ai_generator_confirm_insert",
    "ai_generator_regenerate",
    "ai_generator_image_timing_hint",
    "ai_generator_video_timing_hint",
    "ai_generator_saved_automatically",
    "ai_generator_stop_generation",
    "ai_generator_stop_confirm_title",
    "ai_generator_stop_confirm_description",
    "ai_generator_stop_confirm_cost_warning",
    "ai_generator_stop_confirm_continue",
    "ai_generator_stop_confirm_action",
    "ai_generator_open_library",
    "ai_generator_close_confirm_title",
    "ai_generator_close_confirm_description",
    "ai_generator_close_library_title",
    "ai_generator_close_library_description",
    "ai_generator_close_library_leave",
    "ai_studio_origin_exit_title",
    "ai_studio_origin_exit_description",
    "ai_studio_origin_stay",
    "ai_studio_origin_return",
    "ai_studio_origin_abandon",
    "ai_generator_replace_title",
    "ai_generator_replace_description",
  ];

  for (const locale of [
    "fr-FR",
    "en-GB",
    "es-ES",
    "it-IT",
    "de-DE",
    "nl-NL",
    "pt-PT",
    "th-TH",
    "zh-CN",
    "tr-TR",
  ]) {
    const media = JSON.parse(read(`messages/${locale}/media.json`)) as Record<
      string,
      unknown
    >;
    for (const key of requiredKeys) {
      assert.equal(typeof media[key], "string", `${locale}: ${key}`);
    }
  }
});

test("les temps indicatifs français restent courts et explicites", () => {
  const media = JSON.parse(read("messages/fr-FR/media.json")) as Record<
    string,
    unknown
  >;

  assert.equal(
    media.ai_generator_image_timing_hint,
    "Temps indicatif : la création d'une image peut prendre entre 30 secondes et 2 minutes"
  );
  assert.equal(
    media.ai_generator_video_timing_hint,
    "Temps indicatif : iNrCy lit l’ADN de votre entreprise, construit les scènes puis réalise le montage. La durée dépend du format choisi."
  );
  assert.equal(
    media.ai_generator_custom_placeholder,
    "Expliquez ici votre idée et détaillez-la le plus possible pour obtenir un contenu de qualité…"
  );
});

test("les dix langues distinguent Modifier et Retoucher dans les cartes image", () => {
  for (const locale of [
    "fr-FR",
    "en-GB",
    "es-ES",
    "it-IT",
    "de-DE",
    "nl-NL",
    "pt-PT",
    "th-TH",
    "zh-CN",
    "tr-TR",
  ]) {
    const shell = JSON.parse(read(`messages/${locale}/shell.json`)) as Record<
      string,
      unknown
    >;
    const agent = JSON.parse(read(`messages/${locale}/agent.json`)) as Record<
      string,
      unknown
    >;
    assert.equal(typeof shell.modifier_image_3f1a7c90, "string", `${locale}: Modifier`);
    assert.equal(typeof shell.adapter_e6b4616c, "string", `${locale}: Retoucher`);
    assert.equal(typeof agent.modifier_f260e757, "string", `${locale}: Modifier Agent`);
    assert.equal(typeof agent.adapt_image, "string", `${locale}: Retoucher Agent`);
  }
});
