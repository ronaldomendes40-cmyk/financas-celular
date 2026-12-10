// Mascaramento de dados sensíveis em textos de extrato.
// Mascara: CPF, agência, número de conta, número de cartão (mantém só o final).
// Mantém: CNPJ, nome de estabelecimento, nome de destinatário/remetente de PIX.
// Determinística e idempotente (usada na chave de deduplicação).

const CNPJ = /(?<!\d)\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)|(?<!\d)\d{14}(?!\d)/g;
const CPF_FMT = /(?<![\d.])\d{3}\.(\d{3})\.(\d{3})-\d{2}(?!\d)/g;
const CPF_PURO = /(?<!\d)\d{3}(\d{6})\d{2}(?!\d)/g;
const CARTAO_COMPLETO = /(?<![\w*•])(?:[\dXx*•]{4}[ .-]?){3}(\d{4})(?!\d)/g;
const CARTAO_ROTULO = /\b(VISA|MASTERCARD|MASTER|MC|ELO|AMEX|HIPERCARD|CART[AÃ]O|CARD|FINAL)(\s*[:-]?\s*)(?:[\dXx*•]{2,4}[\s.-])*(\d{4})(?!\d)/gi;
const AGENCIA = /(?<![A-Za-zÀ-ÿ])(AG[EÊ]NCIA|AGENCIA|AGE|AG)(\.?\s*:?\s*)\d{3,5}(?:-[\dXx])?(?!\d)/gi;
const CONTA = /(?<![A-Za-zÀ-ÿ])(C\/C|C\.C\.|CONTA CORRENTE|CONTA|CTA|CC)(\.?\s*:?\s*)\d[\d.]{2,13}(?:-[\dXx])?(?!\d)/gi;

export function mascarar(texto) {
  if (!texto) return texto;
  const guardados = [];
  let t = texto.replace(CNPJ, (m) => { guardados.push(m); return `\u0000${guardados.length - 1}\u0000`; });
  t = t.replace(CARTAO_COMPLETO, (_m, fim) => `••${fim}`);
  t = t.replace(CARTAO_ROTULO, (_m, rot, sep, fim) => `${rot}${sep || ' '}••${fim}`);
  t = t.replace(AGENCIA, (_m, rot, sep) => `${rot}${sep}••••`);
  t = t.replace(CONTA, (_m, rot, sep) => `${rot}${sep}••••`);
  t = t.replace(CPF_FMT, (_m, a, b) => `***.${a}.${b}-**`);
  t = t.replace(CPF_PURO, (_m, meio) => `***${meio}**`);
  return t.replace(/\u0000(\d+)\u0000/g, (_m, i) => guardados[Number(i)]);
}
