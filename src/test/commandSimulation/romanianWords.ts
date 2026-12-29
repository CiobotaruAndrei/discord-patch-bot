const ROMANIAN_WORDS = /[ăâîșț]|\b(?:Eroare|serverul|pentru|nicio|canalul|comanda|sau|este|sunt|fost|ruleaza|trebuie|nu|din|cu|fara|niciun|niciuna|jocul|mesajul|ultima|acum|poate|motiv|rolul|membrul|reducerile|verificarea|esuat|dupa|setat|oprit|pornit|gasit|invalida|invalide|necunoscut)\b/i;

export function romanianText(texts: readonly string[]): string | undefined {
  return texts.find(text => ROMANIAN_WORDS.test(text.replace(/`[^`]*`/g, "")));
}
