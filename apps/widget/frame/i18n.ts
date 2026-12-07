export type Lang = "fr" | "en";
export const T = {
  fr: { placeholder: "Écrivez votre message…", send: "Envoyer", close: "Fermer", aiNotice: "Assistant virtuel (IA) — pas un courtier", privacy: "Confidentialité",
    typing: "L’assistant écrit…", sending: "Envoi au courtier en cours…", sent: "Vos coordonnées ont été transmises", failed: "La transmission n’a pas abouti. Vous pouvez joindre le courtier directement :",
    errBusy: "Un instant, je termine la réponse précédente.", errRate: "Trop de messages. Réessayez dans un moment.", errGeneric: "Une erreur est survenue.", retry: "Réessayer",
    unavailable: "L’assistant n’est pas disponible pour le moment.", required: "Obligatoire pour être recontacté", optional: "Facultatif", newConv: "Nouvelle conversation", preview: "Aperçu — conversation de test" },
  en: { placeholder: "Type your message…", send: "Send", close: "Close", aiNotice: "Virtual assistant (AI) — not a broker", privacy: "Privacy",
    typing: "The assistant is typing…", sending: "Sending to the broker…", sent: "Your details have been sent", failed: "We could not send your details. You can reach the broker directly:",
    errBusy: "One moment, I’m finishing the previous reply.", errRate: "Too many messages. Please try again shortly.", errGeneric: "Something went wrong.", retry: "Retry",
    unavailable: "The assistant is not available right now.", required: "Required to be contacted", optional: "Optional", newConv: "New conversation", preview: "Preview — test conversation" },
} as const;
