const ROMANIAN_WORDS = /[ăâîșț]|\b(?:Eroare|serverul|pentru|nicio|canalul|comanda|sau|este|sunt|fost|ruleaza|trebuie)\b/i;

export function romanianText(texts: readonly string[]): string | undefined {
  return texts.find(text => ROMANIAN_WORDS.test(text.replace(/`[^`]*`/g, "")));
}
