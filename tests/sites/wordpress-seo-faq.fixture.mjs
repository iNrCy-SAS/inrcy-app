import { modules } from './page-selection.fixture.mjs';

const load = modules();
const {sanitizeWordPressPreview} = load('lib/sites/wordpressPreviewDocument.ts');
const {auditWordPressSeo} = load('lib/sites/wordpressSeo.ts');
export const url = 'https://owned.example/faq/';
export const title = 'Questions fréquentes avant de commencer avec iNrCy';
export const publicTitle = 'Questions sur la plateforme iNrCy';
export const h1 = 'Les réponses avant de commencer';
export const intro = 'La plateforme iNrCy accompagne les professionnels dans la préparation des contenus et le choix de leurs canaux.';
export const improved = 'Pour commencer, choisissez les canaux adaptés à votre activité. La plateforme iNrCy vous aide à préparer les contenus.';
export const raw = '<!-- wp:html --><div class="inrcy-site-sections"><section class="inrcy-project-section" data-section="faq"><h2>Par où débuter ?</h2>'
  + '<p>'+intro+'</p>'
  + '<p>Présentez votre entreprise, vos produits et vos prestations. Indiquez les zones desservies, le ton souhaité et les coordonnées de votre équipe. Ces informations guident la rédaction des textes, le choix des sujets et la présentation de votre savoir-faire. Vous pouvez relire chaque message, le corriger et décider du moment opportun pour sa diffusion.</p>'
  + '<p>Le tableau de bord regroupe les outils de création et de suivi. Vous pouvez sélectionner les réseaux qui correspondent aux habitudes de vos clients et adapter les publications aux particularités de chaque support. Pour préparer vos prochaines campagnes, conservez vos visuels, classez vos idées et définissez un calendrier éditorial adapté à votre rythme.</p>'
  + '<a href="/contact/" class="inrcy-site-cta" data-site-page="contact">Contacter notre équipe<span aria-hidden="true">↗</span></a></section></div><!-- /wp:html -->'
  + '<!-- wp:group {"lock":{"move":true}} --><div class="wp-block-group"><p>Texte protégé.</p></div><!-- /wp:group -->';
export const metadata = (content=raw) => sanitizeWordPressPreview('<html lang="fr"><head><title>'+publicTitle+'</title>'
  + '<meta name="viewport" content="width=device-width, initial-scale=1">'
  + '<meta name="description" content="Préparez vos contenus, sélectionnez les réseaux adaptés à vos clients et suivez le calendrier de vos publications.">'
  + '<meta name="robots" content="noindex"><link rel="canonical" href="'+url+'"><script type="application/ld+json">{"@type":"WebPage"}</script></head>'
  + '<body><main><div class="inrcy-site-intro-copy"><h1>'+h1+'</h1></div>'+content+'</main></body></html>',url).metadata;
export const inspect = (document,content=raw) => auditWordPressSeo(document,metadata(content));
