# Nombre de destinataires et cadence des campagnes

La création d’une campagne iNr’Send accepte désormais plus de 300 destinataires. Le plafond fixe de taille de campagne et la lecture de l’ancienne variable CRM_CAMPAIGN_MAX_RECIPIENTS sont supprimés.

Le nombre de contacts et la cadence d’envoi sont gérés séparément. Les destinataires restent placés dans la file et préparés en lots de 500 lignes au maximum pour la base de données. Le traitement en arrière-plan applique les paramètres de débit et les pauses par boîte dans mailCampaignPacing et mailboxReputation.

Le plafond quotidien des boîtes établies et saines est désormais de 400 envois par boîte sur 24 heures glissantes, Gmail, Microsoft et IMAP compris. INRSEND_CAMPAIGN_DAILY_LIMIT peut imposer une valeur plus basse et reste bornée à 400 au maximum. Les protections des boîtes en démarrage, sous surveillance ou avec une alerte DNS conservent leurs plafonds réduits de 200, 150 et 180 envois respectivement.

La validation des adresses, la déduplication, les désinscriptions, les exclusions, l’idempotence et la reprise des campagnes restent actives. Une campagne plus grande peut donc se poursuivre sur plusieurs fenêtres d’envoi.

Les délais entre messages, les pauses entre lots, les plafonds horaires et la sérialisation des campagnes par boîte sont conservés. Le plafond horaire IMAP reste de 100 envois. Les limites de caractères des publications sociales sont inchangées.
