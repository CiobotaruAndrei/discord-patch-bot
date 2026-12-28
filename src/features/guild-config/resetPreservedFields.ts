export const RESET_PRESERVED_FIELDS = {
  moderationTimeouts: "timeout-uri active pe Discord; fara ele /timeout remove si /timeout list nu le mai cunosc",
  moderationMutes: "mute-uri active pe Discord; fara ele /mute remove si /mute list nu le mai cunosc",
  moderationWarnings: "istoricul avertismentelor membrilor, nu o setare; doar /warn remove elimina un avertisment",
  lockedChannelIds: "canale blocate pe Discord; fara ele /unlock-channel raspunde ca nu sunt blocate",
  lockedChannelPermissions: "permisiunea Send Messages de dinainte de blocare, restaurata exact de /unlock-channel",
  updatesBaselinedGames: "descrie guildSeenUpdate, pe care resetarea nu o sterge; /start updates reface oricum lista",
  discountsBaselinedStores: "descrie guildSeenDiscount, pe care resetarea nu o sterge; /start reduceri reface oricum lista",
  dlcBaselinedGames: "descrie guildSeenDlc, pe care resetarea nu o sterge; /start dlc reface oricum lista",
  dlcBaselineSeeded: "descrie guildSeenDlc, pe care resetarea nu o sterge; /start dlc reface oricum linia de start"
} as const;

export type ResetPreservedField = keyof typeof RESET_PRESERVED_FIELDS;
