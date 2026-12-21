=== iNrCy Site Companion ===
Tags: elementor, editor, styles, typography, seo
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 8.0
Stable tag: 1.3.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Connect WordPress to iNrCy for supported Elementor text, reversible styles and SEO titles and descriptions with or without Rank Math.

== Description ==

iNrCy Site Companion provides authenticated REST endpoints for use with iNrCy. It does not create an account, send background requests, or install other plugins.

* Review and edit static texts in supported Elementor widgets while preserving the original layout and markup. Elementor is optional for visual styles.
* Set typography, spacing, colors and button appearance for a published page, post or the front end of the site. Local styles take precedence over site styles. The WordPress admin area, feeds, embedded views, Customizer previews and recognized WooCommerce checkout and cart pages are excluded.
* Undo the last design change in either scope. Disable the plugin to stop applying its styles. Text corrections already saved in Elementor remain in place.
* If Rank Math SEO is active, review and edit its native per-document SEO title and description, or undo the last companion SEO change. Other Rank Math settings, content, status and templates are preserved.
* Without a recognized SEO plugin, set a title and description for a public page or post in the companion. An existing theme description detected in wp_head takes precedence.
* Review individual fixes for heading levels in supported static Elementor and WordPress headings, missing image alternatives from the Media Library and internal links with an exact HTTPS permalink. Existing image alternatives, including intentionally empty alternatives, are preserved.
* Adjust the space below supported static Elementor widgets on a published page or post. The companion stores these overrides separately and leaves Elementor settings, text, SEO metadata and theme styles intact.
* Change the text and background colors, size, alignment or line height of a supported static Elementor widget. Review the result on desktop and mobile, including text contrast and links.

Styles are limited to supported theme and builder selectors. They do not replace templates. Custom themes, caching and dynamic components may affect the final appearance. Test on a staging site first.
The plugin is developed by iNrCy and is independent of Elementor.

= External services and privacy =

The companion itself makes no outgoing requests. The iNrCy site workspace at https://app.inrcy.com/ requires an iNrCy account and may require a subscription. You authorize access from the workspace using a WordPress application password. Use only a trusted account with the appropriate permissions. Revoke that password in your WordPress user profile to end access.

When you open a document in iNrCy, the authenticated client reads WordPress content, supported editable widget texts and style settings. It submits approved text corrections or appearance settings to this site. When you request AI assistance in iNrCy, the app processes relevant page content, your instructions and your business profile. AI processing occurs in the app, outside this plugin. Before connecting, read the [iNrCy privacy policy](https://inrcy.com/politique-de-confidentialite/) and [subscription terms](https://inrcy.com/cga-conditions-generales-dabonnement/).

== Installation ==

1. Upload the ZIP under Plugins > Add New Plugin > Upload Plugin and activate it.
2. Connect your site over HTTPS in the iNrCy Site Web workspace using a WordPress application password. If already connected, refresh your page in iNrCy.
3. Review the proposed changes, then confirm the intended scope before saving.

== Frequently Asked Questions ==

= Do I need Elementor Pro? =

No. The text editor requires Elementor and a supported static text field. Dynamic fields, template references and unsupported widgets remain in the native editor.

= Can I change a single list item? =

Yes. The companion identifies each supported row by its saved ID. Select a label and review the change before saving. Supported controls include icon list labels, tab and accordion headings and text, nested tab and accordion labels, testimonial and review slides, slideshow text, price list labels and price table features. Only explicitly stored text is available. The companion skips rows without a unique ID and preserves links, image settings, ratings and price controls.

The edit-context field inrcy_elementor includes the widget type and a display position for repeating rows. A POST to /inrcy-elementor/v1/{pages|posts}/{id} accepts a revision and a list of changes with exact keys and replacement text. If a widget or row changed in WordPress, reload the page before reviewing the edit again.

= Who can change the design? =

An authenticated user needs editing and publishing rights for the selected published document. Site-wide changes additionally require permission to edit theme options. The site-wide style is independent of page-specific overrides.

= Can I use a different client? =

Yes. Use authenticated WordPress REST requests over HTTPS. The edit context for pages and posts exposes inrcy_elementor and inrcy_design. The companion routes under inrcy-elementor/v1 check permissions, input and revision before writing. There is no API key or separate login in the plugin.

= How does Rank Math editing work? =

Rank Math is optional. The private edit-context field inrcy_rank_math returns its raw native title and description, an opaque revision and canUndo. When unavailable, an editor of the document may receive a reason without any metadata. Empty values use Rank Math's normal defaults. POST /inrcy-elementor/v1/rank-math/{id} accepts a revision, operation apply and one or both plain-text fields (title up to 200 Unicode characters, description up to 500), or operation undo without text fields. Rank Math replacement variables are preserved. HTML and shortcodes are refused.

The authenticated user needs permission to edit the document and its Rank Math General settings. Both keys require edit_post_meta. When Rank Math itself hides the keys from generic editing, only an administrator with manage_options, publishing rights and Rank Math permission for both keys can use the dedicated route. Additional restrictions can prevent editing. Updating published content always requires publishing rights. No draft is published. Changes require transactional storage, compare a fresh revision, save the previous exact pair and verify the result before commit. An external metadata edit invalidates undo. Only the most recent companion SEO change can be undone.

= Can I edit SEO without a plugin? =

On public pages and posts without a password, the companion can store an approved title and description in its own protected field. The connected user must be able to edit and publish the document. The edit-context field inrcy_native_seo and POST /inrcy-elementor/v1/native-seo/{id} support revision checks and undo of the last change. The visible page title and body are preserved.

The title requires a theme with WordPress title-tag support. A description already detected in wp_head takes priority. Check the public result after saving, especially with a custom theme or cache. Activating a recognized SEO provider or disabling the companion stops this output without deleting the saved values.

= How do I review and undo a structure change? =

The private GET /inrcy-site/v1/{pages|posts}/{id}/structure route returns supported corrections for the current public document. Review the visible heading hierarchy and confirm that a Media Library description fits the image in context. The first page heading is assumed to be H1 when the theme supplies it. Hidden, dynamic or theme-generated sections may affect the final page. Check its appearance after saving.

An authenticated editor with publishing rights can POST the current revision and a selection of keys to the same route. The server computes the replacements. The last change can be reversed with its revision and undo token while the source remains unchanged. This works only on transactional storage. The plugin does not fetch link targets.

= How do I adjust spacing below a widget? =

GET /inrcy-site/v1/{pages|posts}/{id}/spacing returns the current revision, overrides and undo availability to an authorized editor with publishing rights. A confirmed POST accepts the current revision and a widget ID belonging to the selected document. Choose 8, 16, 24, 32, 48 or 64 pixels, or choose 0 to remove that override. A separate confirmed request can undo the last change while the source remains unchanged.

The generated CSS sets the bottom margin and allows that widget to grow with its text. It resets the top margin of the immediately following Elementor widget to avoid overlap. It never saves settings on the following widget. A fixed-height parent can still require a layout adjustment in Elementor.

= Can I change the appearance of one widget? =

GET /inrcy-site/v1/{pages|posts}/{id}/appearance returns the current overrides, revision and undo availability to an editor with publishing rights. A confirmed POST with the revision and widget ID replaces its complete style. Supply one or more of color and background (six-digit hex), fontSize (12–96 pixels), align (left, center or right) and lineHeight (100–220 percent). Send an explicit null style to remove the override. Arbitrary CSS is rejected.

Style overrides and spacing have separate revision checks and undo histories. The companion generates CSS for the selected widget and its text elements, including links. For an icon box or image box, the same style applies to both the title and description. Both must be static. Appearance and spacing changes apply to the whole widget, including supported labels in other rows. A new combination of text and background colors must have a contrast ratio of at least 4.5 to 1. Disabling the companion stops this output without modifying Elementor content.

== Changelog ==

= 1.3.0 =
* Edit supported static text in repeating Elementor widgets using stable row IDs and revision checks. Preserve surrounding markup and protect locked widgets and inherited fields.
* Add custom image captions, divider text, progress labels and star rating titles.
* Extend spacing and appearance controls to more static Elementor widgets. Check contrast when saving both text and background colors.

= 1.2.0 =
* Verify the companion and page editing access on the signed-in WordPress user's own REST profile before opening the iNrCy workspace.
* Extend page and site design rules to recognizable layouts in Divi, Beaver Builder, WPBakery, Avada, Bricks, Oxygen, Brizy, Breakdance, Themify and common WordPress themes. This applies presentation styles only. Existing designs keep their original stylesheet until a new design is confirmed.
* Choose a font family for compatible Elementor widgets. Check links in native buttons and lists, and eligible headings and images in native container blocks.
* Move eligible pages to the WordPress trash and restore a verified removal as an unpublished draft. No permanent deletion or automatic publication.

= 1.1.0 =
* Add server-verified heading, image and internal link corrections with revision checks and undo.
* Add reversible bottom spacing for individual static Elementor widgets.
* Add independent color and typography overrides for individual static Elementor widgets.

= 1.0.1 =
* Recognize Rank Math's own protection of title and description for authorized administrators. Report unavailable metadata privately to document editors.
* Add reversible titles and descriptions for public pages and posts without a recognized SEO provider.

= 1.0.0 =
* Initial version with protected Elementor text changes and reversible design settings.
* Optional native Rank Math SEO title/description editing and guarded undo.
