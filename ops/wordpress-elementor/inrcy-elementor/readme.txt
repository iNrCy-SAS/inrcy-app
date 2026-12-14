=== iNrCy Site Companion ===
Tags: elementor, editor, styles, typography, seo
Requires at least: 6.5
Tested up to: 7.2
Requires PHP: 8.0
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Connect WordPress to iNrCy for supported Elementor text, reversible page or site styles and optional native Rank Math SEO editing.

== Description ==

iNrCy Site Companion provides authenticated REST endpoints for use with iNrCy. It does not create an account, send background requests, or install other plugins.

* Review and edit static texts in supported Elementor widgets while preserving the original layout and markup. Elementor is optional for visual styles.
* Set typography, spacing, colors and button appearance for a published page, post or the front end of the site. Local styles take precedence over site styles. The WordPress admin area, feeds, embedded views, Customizer previews and recognized WooCommerce checkout and cart pages are excluded.
* Undo the last design change in either scope. Disable the plugin to stop applying its styles. Text corrections already saved in Elementor remain in place.
* If Rank Math SEO is active, review and edit its native per-document SEO title and description, or undo the last companion SEO change. Other Rank Math settings, content, status and templates are preserved.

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

= Who can change the design? =

An authenticated user needs editing and publishing rights for the selected published document. Site-wide changes additionally require permission to edit theme options. The site-wide style is independent of page-specific overrides.

= Can I use a different client? =

Yes. Use authenticated WordPress REST requests over HTTPS. The edit context for pages and posts exposes inrcy_elementor and inrcy_design. The companion routes under inrcy-elementor/v1 check permissions, input and revision before writing. There is no API key or separate login in the plugin.

= How does Rank Math editing work? =

Rank Math is optional. The private edit-context field inrcy_rank_math returns its raw native title and description, an opaque revision and canUndo. Empty values use Rank Math's normal defaults. POST /inrcy-elementor/v1/rank-math/{id} accepts a revision, operation apply and one or both plain-text fields (title up to 200 Unicode characters, description up to 500), or operation undo without text fields. Rank Math replacement variables are preserved. HTML and shortcodes are refused. The authenticated user must have edit_post and edit_post_meta rights for both native keys, plus publishing rights for an already published document. No draft is published. Changes require transactional storage, compare a fresh revision, save the previous exact pair and verify the result before commit. An external metadata edit invalidates undo. Only the most recent companion SEO change can be undone.

== Changelog ==

= 1.0.0 =
* Initial version with protected Elementor text changes and reversible design settings.
* Optional native Rank Math SEO title/description editing and guarded undo.
