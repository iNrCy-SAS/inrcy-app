import type { SiteGeneratedPageId, SiteGeneratedProject } from "./generationContracts";
import type { SiteSocialLink } from "./siteSocialLinks";
import { staticSiteEscape as e, staticSiteMetadata, staticSiteRouteLabel, type StaticSitePage } from "./siteStaticRenderer";

const json = (value: unknown) => JSON.stringify(value).replace(/</gu, "\\u003c").replace(/>/gu, "\\u003e").replace(/&/gu, "\\u0026").replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029");

type PageContext = {
  project: SiteGeneratedProject;
  page: StaticSitePage;
  baseUrl: string;
  body: string;
  socials: SiteSocialLink[];
  indexable: boolean;
};

function tags(values: Record<string, string>, attribute: "name" | "property"): string {
  return Object.entries(values).map(([name, value]) => `<meta ${attribute}="${name}" content="${e(value)}">`).join("");
}

/** Search and sharing data come only from the public page, the verified domain and approved profiles. */
export function staticSitePageHead({ project, page, baseUrl, body, socials, indexable }: PageContext) {
  const native = project.artDirection?.version === 2 && Boolean(project.designSystem);
  const meta = staticSiteMetadata(project, page.key);
  const robots = indexable ? "index, follow" : "noindex, nofollow";
  const pageLabel = (key: SiteGeneratedPageId) => project.pages.find(item => item.id === key)?.navLabel || staticSiteRouteLabel(project.language, key);
  // A local replacement or removal can change a section's photograph. Use the actual rendered figure
  // and resolve its URL back to the parsed media collection, which excludes logo-only assets.
  const source = native ? /<figure\b[^>]*\bdata-image-source="(?:ai|upload)"[^>]*><img src="([^"]+)"/u.exec(body)?.[1] : undefined;
  const photos = [project.visuals?.hero, ...(project.visuals?.gallery ?? [])];
  const photo = native ? photos.find(image => image && e(image.url) === source) : project.visuals?.hero;
  const breadcrumb = native && page.key !== "home" ? {
    "@type": "BreadcrumbList", "@id": page.url + "#breadcrumb",
    itemListElement: [{ "@type": "ListItem", position: 1, name: pageLabel("home"), item: baseUrl },
      { "@type": "ListItem", position: 2, name: pageLabel(page.key), item: page.url }],
  } : undefined;
  const organization = { "@type": "Organization", "@id": baseUrl + "#organization", name: project.title, url: baseUrl,
    ...(socials.length ? { sameAs: socials.map(link => link.url) } : {}),
    ...(project.contact.email ? { email: project.contact.email } : {}), ...(project.contact.phone ? { telephone: project.contact.phone } : {}) };
  const website = { "@type": "WebSite", "@id": baseUrl + "#website", name: project.title, url: baseUrl, inLanguage: project.language, publisher: { "@id": organization["@id"] } };
  const webpage = { "@type": page.key === "about" ? "AboutPage" : page.key === "contact" ? "ContactPage" : "WebPage", "@id": page.url + "#webpage",
    url: page.url, name: meta.title, description: meta.description, inLanguage: project.language, isPartOf: { "@id": website["@id"] },
    ...(breadcrumb ? { breadcrumb: { "@id": breadcrumb["@id"] } } : {}),
    ...(native && photo ? { primaryImageOfPage: { "@type": "ImageObject", contentUrl: photo.url, width: photo.width, height: photo.height } } : {}) };
  const schema = { "@context": "https://schema.org", "@graph": [organization, website, webpage, ...(breadcrumb ? [breadcrumb] : [])] };
  const openGraph = tags({ "og:type": "website", "og:title": meta.title, "og:description": meta.description, "og:url": page.url, "og:site_name": project.title,
    ...(photo ? { "og:image": photo.url, "og:image:alt": photo.alt, "og:image:width": String(photo.width), "og:image:height": String(photo.height) } : {}) }, "property");
  const twitter = native ? tags({ "twitter:card": photo && photo.width >= 300 && photo.height >= 157 && photo.width > photo.height ? "summary_large_image" : "summary",
    "twitter:title": meta.title, "twitter:description": meta.description, ...(photo ? { "twitter:image": photo.url, "twitter:image:alt": photo.alt } : {}) }, "name") : "";
  return {
    listing: `<title>${e(meta.title)}</title><meta name="description" content="${e(meta.description)}"><meta name="robots" content="${robots}"><link rel="canonical" href="${e(page.url)}">`,
    sharing: openGraph + twitter + `<script type="application/ld+json">${json(schema)}</script>`,
  };
}
