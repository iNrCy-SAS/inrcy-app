# Routage et secours des médias iNrAgent

Les nouvelles préparations utilisent la version 2 du routage. Les instantanés
antérieurs conservent leur moteur et leur empreinte pour reprendre leurs médias
sans seconde génération ni conflit de devis.

Le routeur utilise le catalogue public d’iNrStudio et les accès configurés sur le
serveur. Il élimine les moteurs incompatibles avec la durée, les références, les
autorisations et le budget disponible. Une sélection déterministe répartit les
publications entre les moteurs restants. Le moteur retenu est enregistré dans
le job ; un changement d’accès ou de solde ne change pas un job existant.

Pour une vidéo accompagnée de références, la route cinématique HeyGen est
prioritaire lorsqu’elle est compatible et disponible. Les autorisations liées
aux groupes de personnages ne sont jamais déduites d’une autorisation pour un
autre moteur. Les réglages proposent deux choix explicites, Google Veo Lite et
HeyGen ; un ancien accord Google reste valable sans être converti en accord
HeyGen. Une personne seule conserve l’autorisation générale existante. Les
parcours qui composent les références en une première image gardent leur limite
de fournisseur sur cette image transmise, sans perdre les références originales.
Un rendu asynchrone accepté conserve son identifiant et sa réservation ; les
reprises interrogent ce rendu, sans en commander un second.

Les images et vidéos disposent d’un secours technique compatible avec le devis,
le format et les sources. Une publication vidéo dont les moteurs ont échoué
avant tout rendu facturable peut ensuite recevoir une image avec son propre
devis et sa clé de reprise stable. Chaque format image nécessaire est préparé
nativement : Portrait pour le fil, Story pour le plein écran, sans substitution
de ratio. YouTube est exclu de ce repli image. Une
variante de format d’un film existant conserve son type vidéo.

Un refus de modération reste bloquant. Les autorisations manquantes, les limites
de crédits et les soumissions au résultat incertain ne déclenchent pas de
nouvelle commande payante. Les médias déjà obtenus sont conservés. L’interface
affiche les échecs terminaux dans « Bloquée » avec une raison publique autorisée.

La validation repose sur les matrices de capacités et les tests de reprises
concurrentes, de crédits, de secours et de rendu asynchrone. Ces tests simulent
les pannes sans appeler de fournisseur ni publier sur les réseaux.
